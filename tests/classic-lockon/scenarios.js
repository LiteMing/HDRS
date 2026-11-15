var global, Client, ClientEvents, Java, ForgeEvents, console, state;
var count = 0;
function assert(value, message) { if (!value) throw new Error(message); }
function key() {
  return { clicks: 0, consumeClick: function() {
    if (!this.clicks) return false;
    this.clicks--; return true;
  } };
}
function reset(initialMouse, missingMod) {
  state = {
    camera: true, alive: true, spectator: false, focus: true,
    mouse: initialMouse !== false, locked: null, failures: [], infos: [],
    ticks: [], logouts: [], listeners: {}, registrations: 0, firstLoad: true,
    classAttempts: 0, missingMod: !!missingMod,
    spellAimRequests: [], missingSpellAim: false, rejectSpellAim: false
  };
  global = {};
  global.yhClassicCameraIsActive = function() { return state.camera; };
  console = { info: function(x) { state.infos.push(x); }, warn: function(x) { state.failures.push(x); } };
  Client = { paused: false };
  var player = {
    isAlive: function() { return state.alive; },
    isSpectator: function() { return state.spectator; },
    getYRot: function() { throw new Error('Camera glue must not select by player yaw'); }
  };
  state.mc = {
    player: player, level: {}, screen: null,
    isPaused: function() { return Client.paused; },
    isWindowActive: function() { return state.focus; }
  };
  state.handler = {
    LOCK_ON: key(), TAB: key(), TOGGLE_MOUSE_MOVEMENT: key(), TOGGLE_DIRECT_MOUSE_FLIGHT: key(),
    isLockedOn: function() { return state.locked !== null; },
    getLockedTarget: function() { return state.locked; },
    forceUnlock: function() { throw new Error('Only native LockOn may release targets'); },
    getMouseMovementTempEnabled: function() { return state.mouse; },
    setMouseMovementTempEnabled: function(x) { state.mouse = x; },
    tryLockOnEntity: function() { throw new Error('Only native LockOn may select targets'); },
    findNearby: function() { throw new Error('Only native LockOn may discover targets'); }

  };
  var classes = {
    'dev.latvian.mods.kubejs.script.ScriptType': { CLIENT: { console: console } },
    'net.minecraft.client.Minecraft': { getInstance: function() { return state.mc; } },
    'java.util.Objects': { equals: function(a, b) { return a === b; } },
    'dev.xkmc.youkaishomecoming.compat.stg.YHStgClient': { setSpellAimTarget: function(target) {
      if (state.rejectSpellAim) return false;
      state.spellAimRequests.push(target); return true;
    } },
    'tfar.lockon.LockOnHandler': state.handler,
    'dev.latvian.mods.kubejs.KubeJS': { getStartupScriptManager: function() { return { firstLoad: state.firstLoad }; } },
    'net.minecraftforge.eventbus.api.EventPriority': { HIGHEST: 'HIGHEST' },
    'net.minecraftforge.event.TickEvent$ClientTickEvent': { kind: 'client' },
    'net.minecraftforge.event.TickEvent$RenderTickEvent': { kind: 'render' }
  };
  Java = { loadClass: function(name) {
    if (name === 'dev.xkmc.youkaishomecoming.compat.stg.YHStgClient' && state.missingSpellAim) throw new Error('Old YH without spell aim API');
    if (name === 'tfar.lockon.LockOnHandler') {
      state.classAttempts++;
      if (state.missingMod) throw new Error('Optional LockOn missing');
    }
    assert(!!classes[name], 'Unexpected class ' + name); return classes[name];
  } };
  ClientEvents = {
    tick: function(fn) { state.ticks.push(fn); },
    loggedOut: function(fn) { state.logouts.push(fn); }
  };
  ForgeEvents = { eventBus: function() { return { addListener: function(priority, canceled, eventClass, fn) {
    assert(priority === 'HIGHEST' && canceled === false, 'Guard must run before native NORMAL');
    state.listeners[eventClass.kind] = fn; state.registrations++;
  } }; } };
  eval(BRIDGE_SCRIPT); eval(AIM_SCRIPT);
}
function reload() { state.ticks = []; state.logouts = []; eval(AIM_SCRIPT); }
function guard(phase) { state.listeners.client({ phase: phase }); }
// Relevant native ordering: hotkeys at START, mouse movement at END, camera at render.
function cycle() {
  guard('START'); guard('END');
  state.ticks.forEach(function(fn) { fn({ player: state.mc.player }); });
}
function render() { state.listeners.render({ phase: 'START' }); }
function scenario(name, fn, expectedFailures) {
  fn();
  assert(state.failures.length === (expectedFailures || 0), name + ': ' + state.failures.join('; '));
  count++;
}


scenario('No script acquisition or native hotkey interception remains', function() {
  reset(); state.handler.LOCK_ON.clicks = 2; state.handler.TAB.clicks = 1;
  global.yhClassicLockOnSelectTarget = function() { throw new Error('Removed selector must not run'); };
  for (var i = 0; i < 20; i++) { cycle(); render(); }
  assert(!state.locked && state.handler.LOCK_ON.clicks === 2 && state.handler.TAB.clicks === 1, 'Native keys untouched');
  assert(typeof global.yhClassicLockOnTryTarget === 'undefined', 'No script targeting wrapper');
});
scenario('Mouse ownership covers both phases and render', function() {
  reset(); state.handler.TOGGLE_MOUSE_MOVEMENT.clicks = 1; state.handler.TOGGLE_DIRECT_MOUSE_FLIGHT.clicks = 1;
  cycle(); assert(!state.mouse, 'Camera reserves mouse');
  assert(!state.handler.TOGGLE_MOUSE_MOVEMENT.clicks && !state.handler.TOGGLE_DIRECT_MOUSE_FLIGHT.clicks, 'Only steering toggles drained');
  state.mouse = true; render(); assert(!state.mouse, 'Before-render ownership');
});
scenario('Camera exit and logout restore preferences without cancelling native locks', function() {
  [true, false].forEach(function(initial) {
    reset(initial); state.locked = {}; cycle(); var target = state.locked;
    state.camera = false; cycle(); assert(state.mouse === initial && state.locked === target, 'Exit releases own resource only');
    reset(initial); state.locked = {}; cycle(); state.logouts[0](); assert(state.mouse === initial, 'Logout restores preference');
  });
});
scenario('Missing camera cannot claim native locks', function() {
  reset(); delete global.yhClassicCameraIsActive; state.locked = {}; var target = state.locked;
  cycle(); assert(state.mouse && state.locked === target && !state.spellAimRequests.length, 'No implicit mode fallback');
});
scenario('Reload preserves preference and updates dynamic startup handler', function() {
  reset(); state.locked = {}; cycle(); var old = global.yhClassicLockOnGuardInput;
  reload(); cycle(); assert(global.yhClassicLockOnGuardInput !== old && !state.mouse, 'Dynamic handler replaced');
  state.camera = false; cycle(); assert(state.mouse, 'Original preference recovered');
  state.firstLoad = false; eval(BRIDGE_SCRIPT); assert(state.registrations === 2, 'No duplicate listeners');
});
scenario('Java global map preserves reload identity', function() {
  reset(); REAL_GLOBAL.clear(); global = REAL_GLOBAL;
  global.yhClassicCameraIsActive = function() { return state.camera; };
  var load = Java.loadClass;
  Java.loadClass = function(name) { return name === 'java.util.Objects' ? REAL_OBJECTS : load(name); };
  reload(); cycle(); reload(); state.logouts[0](); assert(state.mouse, 'Installed Rhino Java map session restored');
});
scenario('Native changes forward once with tick/render/reload deduplication', function() {
  reset(); state.locked = {}; cycle(); var first = state.locked;
  assert(state.spellAimRequests.length === 1 && state.spellAimRequests[0] === first, 'Forward native target');
  for (var i = 0; i < 10; i++) { cycle(); render(); }
  reload(); cycle(); assert(state.spellAimRequests.length === 1, 'No duplicate focus');
  state.locked = {}; cycle(); assert(state.spellAimRequests.length === 2 && state.spellAimRequests[1] === state.locked, 'Retarget forwarded');
  state.locked = null; render(); cycle(); assert(state.spellAimRequests.length === 3 && state.spellAimRequests[2] === null, 'Release forwarded once');
});
scenario('Blocked contexts clear spell focus without writing lock state', function() {
  [function() { state.mc.screen = {}; }, function() { Client.paused = true; },
   function() { state.focus = false; }, function() { state.alive = false; },
   function() { state.spectator = true; }].forEach(function(change) {
    reset(); state.locked = {}; cycle(); var target = state.locked; change(); render(); cycle();
    assert(state.locked === target, 'Native target ownership');
    assert(state.spellAimRequests.length === 2 && state.spellAimRequests[1] === null, 'Focus cleared once');
  });
});
scenario('Same target in a replaced world/player is sent again', function() {
  reset(); state.locked = {}; cycle(); state.mc.level = {}; cycle();
  assert(state.spellAimRequests.length === 2, 'World identity changed');
  state.mc.player = { isAlive: function() { return true; }, isSpectator: function() { return false; } }; cycle();
  assert(state.spellAimRequests.length === 3, 'Player identity changed');
});
scenario('Rejected focus send is retried', function() {
  reset(); state.rejectSpellAim = true; state.locked = {}; cycle();
  assert(!state.spellAimRequests.length && state.locked, 'Rejected send does not change lock');
  state.rejectSpellAim = false; cycle(); assert(state.spellAimRequests.length === 1, 'Retry pending target');
});
scenario('Missing optional LockOn warns only once', function() {
  reset(true, true); for (var i = 0; i < 10; i++) cycle();
  assert(state.classAttempts === 1 && state.mouse, 'No repeated loading or ownership');
}, 1);
scenario('Missing YH API leaves native lock intact and restores mouse', function() {
  reset(); state.missingSpellAim = true; state.locked = {}; for (var i = 0; i < 10; i++) cycle();
  state.camera = false; cycle(); assert(state.mouse && state.locked, 'Independent optional API cleanup');
}, 1);
scenario('Standalone camera does not activate spell focus', function() {
  reset(); state.camera = false; global.yhFollowCameraIsActive = function() { return true; }; state.locked = {}; cycle();
  assert(!state.mouse && !state.spellAimRequests.length, 'Only camera mouse resource');
  global.yhFollowCameraIsActive = function() { return false; }; cycle(); assert(state.mouse && state.locked, 'Native lock persists');
});
scenario('Classic to standalone clears spell focus once', function() {
  reset(); global.yhFollowCameraIsActive = function() { return true; }; state.locked = {}; cycle();
  state.camera = false; cycle(); cycle();
  assert(state.locked && state.spellAimRequests.length === 2 && state.spellAimRequests[1] === null, 'Local lock preserved, STG focus released');
});
scenario('SKP always uses the current native key, including follow-camera mode', function() {
  reset(); var entries = [], binding = 'remapped-lock-key', load = Java.loadClass;
  state.mc.mouseHandler = { isMouseGrabbed: function() { return true; } };
  var prompts = {
    addDesc: function() {
      var builder = { forKey: function() { return this; }, withKeyAlias: function() { return this; },
        withCustom: function() { return this; }, toGroup: function() { return this; } };
      return builder;
    },
    custom: function(group, key, description) { entries.push({ key: key, description: description }); }
  };
  Java.loadClass = function(name) {
    if (name === 'com.mafuyu404.smartkeyprompts.SmartKeyPrompts') return prompts;
    if (name === 'com.mafuyu404.smartkeyprompts.init.Utils') return { getKeyByDesc: function() { return binding; } };
    return load(name);
  };
  eval(PROMPTS_SCRIPT); cycle();
  assert(entries.length === 1 && entries[0].key === binding, 'Camera hint follows remapping');
  assert(entries[0].description.indexOf('长按连续锁定') >= 0, 'Hint explains continuous locking');
  state.camera = false; binding = 'another-mouse-or-key-binding'; entries = []; cycle();
  assert(entries.length === 1 && entries[0].key === binding, 'Ordinary hint follows live remapping too');
  state.mc.screen = {}; entries = []; cycle(); assert(!entries.length, 'Menus hide the shared hint');
});
var TEST_RESULT = count + ' camera/LockOn glue and prompt scenarios passed (installed Rhino, native target ownership)';
