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
    camera: true, z: false, alive: true, spectator: false, focus: true,
    mouse: initialMouse !== false, locked: null, unlocks: 0, attempts: 0,
    nativeScans: 0, moves: 0, cameraTurns: 0, failures: [], infos: [],
    ticks: [], logouts: [], listeners: {}, registrations: 0, firstLoad: true,
    classAttempts: 0, missingMod: !!missingMod, reject: false,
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
    isWindowActive: function() { return state.focus; },
    getWindow: function() { return { getWindow: function() { return 1; } }; },
    options: { keyAttack: { isDown: function() { throw new Error('Attack is not Z'); } } }
  };
  state.candidate = { id: 'native-candidate' };
  state.handler = {
    LOCK_ON: key(), TAB: key(), TOGGLE_MOUSE_MOVEMENT: key(), TOGGLE_DIRECT_MOUSE_FLIGHT: key(),
    isLockedOn: function() { return state.locked !== null; },
    getLockedTarget: function() { return state.locked; },
    forceUnlock: function() { state.locked = null; state.unlocks++; },
    getMouseMovementTempEnabled: function() { return state.mouse; },
    setMouseMovementTempEnabled: function(x) { state.mouse = x; },
    tryLockOnEntity: function(entity) {
      state.attempts++;
      if (state.reject || entity === null) return false;
      state.locked = entity; return true;
    },
    findNearby: function(player) { state.nativeScans++; return state.candidate; }
  };
  var classes = {
    'dev.latvian.mods.kubejs.script.ScriptType': { CLIENT: { console: console } },
    'net.minecraft.client.Minecraft': { getInstance: function() { return state.mc; } },
    'com.mojang.blaze3d.platform.InputConstants': { isKeyDown: function(window, code) {
      assert(code === 90, 'Only physical Z allowed'); return state.z;
    } },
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
function nativeStart() {
  var h = state.handler;
  while (h.LOCK_ON.consumeClick()) state.locked = state.locked ? null : state.candidate;
  while (h.TAB.consumeClick()) if (state.locked) state.locked = { id: 'manual-tab-target' };
  while (h.TOGGLE_MOUSE_MOVEMENT.consumeClick()) state.mouse = !state.mouse;
  while (h.TOGGLE_DIRECT_MOUSE_FLIGHT.consumeClick()) state.mouse = true;
}
function cycle() {
  guard('START'); nativeStart(); guard('END');
  if (state.mouse && state.locked) state.moves++;
  state.ticks.forEach(function(fn) { fn({ player: state.mc.player }); });
}
function render() {
  state.listeners.render({ phase: 'START' });
  if (state.locked) state.cameraTurns++;
}
function scenario(name, fn, expectedFailures) {
  fn();
  assert(state.failures.length === (expectedFailures || 0), name + ': ' + state.failures.join('; '));
  count++;
}

scenario('Z gate, native acquisition and release before the next render', function() {
  reset(); cycle(); assert(!state.locked && state.nativeScans === 0, 'No Z means no lock');
  state.z = true; cycle(); assert(state.locked === state.candidate, 'Z acquires with native strategy: ' + state.failures.join('; '));
  cycle(); assert(state.nativeScans === 1 && state.attempts === 1, 'Do not override maintained lock');
  render(); assert(state.cameraTurns === 1 && state.moves === 0, 'Native aim without mouse movement');
  state.z = false; render(); assert(!state.locked && state.cameraTurns === 1, 'Release precedes native camera');
  assert(state.mouse === false, 'Mouse guard remains until camera exit');
  state.camera = false; cycle(); assert(state.mouse === true, 'Original preference restored');
});
scenario('Attack does not enable lock and queued O/Tab are blocked without Z', function() {
  reset(); state.handler.LOCK_ON.clicks = 1; state.handler.TAB.clicks = 1; cycle();
  assert(!state.locked && state.nativeScans === 0, 'Manual keys cannot bypass firing gate');
  state.locked = state.candidate; cycle(); assert(!state.locked, 'Pre-existing lock cannot remain without Z');
});
scenario('T and direct flight cannot reopen mouse movement in either phase', function() {
  reset(); state.z = true; cycle();
  state.handler.TOGGLE_MOUSE_MOVEMENT.clicks = 1;
  state.handler.TOGGLE_DIRECT_MOUSE_FLIGHT.clicks = 1;
  cycle(); assert(!state.mouse && state.moves === 0, 'Suppression before native hotkeys/movement');
  state.mouse = true; guard('END'); assert(!state.mouse, 'Other code cannot reopen mouse movement before END');
});
scenario('Manual Tab target remains under Z and is released on Z up', function() {
  reset(); state.z = true; cycle(); state.handler.TAB.clicks = 1; cycle();
  assert(state.locked.id === 'manual-tab-target' && state.nativeScans === 1, 'Manual choice retained');
  state.z = false; cycle(); assert(!state.locked, 'Manual lock obeys camera firing gate');
});
scenario('Menus, pause, focus loss, death and spectator stop aiming', function() {
  var changes = [
    function() { state.mc.screen = {}; }, function() { Client.paused = true; },
    function() { state.focus = false; }, function() { state.alive = false; },
    function() { state.spectator = true; }
  ];
  changes.forEach(function(change) {
    reset(); state.z = true; cycle(); change(); render(); assert(!state.locked, 'Blocked input releases lock');
  });
});
scenario('Leaving camera and logout restore both original mouse states', function() {
  [true, false].forEach(function(initial) {
    reset(initial); state.z = true; cycle(); state.camera = false; cycle();
    assert(!state.locked && state.mouse === initial, 'Exit restores original state');
    reset(initial); state.z = true; cycle(); state.logouts[0]();
    assert(!state.locked && state.mouse === initial, 'Logout restores original state');
  });
});
scenario('No camera gate or foreign camera cannot acquire or release an external lock', function() {
  reset(); state.camera = false; state.z = true; var external = { id: 'external' }; state.locked = external;
  cycle(); assert(state.locked === external && state.mouse && state.attempts === 0, 'Foreign context untouched');
  delete global.yhClassicCameraIsActive; cycle();
  assert(state.locked === external && state.mouse, 'Missing camera gate is not a fallback to YH mode');
});
scenario('A lock installed outside the session is retained on exit', function() {
  reset(); state.z = true; cycle(); state.camera = false;
  var external = { id: 'external-replacement' }; state.locked = external; cycle();
  assert(state.locked === external && state.mouse, 'Only adopted target is released outside camera');
});
scenario('Reload retains saved preference and uses a dynamic startup handler', function() {
  reset(); state.z = true; cycle(); var target = state.locked; var oldGuard = global.yhClassicLockOnGuardInput;
  console = { info: function() { throw new Error('UI logger'); } };
  reload(); assert(global.yhClassicLockOnGuardInput !== oldGuard, 'New reload handler');
  cycle(); assert(state.locked === target && state.attempts === 1, 'Reload maintains target');
  state.camera = false; cycle(); assert(state.mouse && !state.locked, 'Reload does not snapshot suppressed false');
  state.firstLoad = false; eval(BRIDGE_SCRIPT); assert(state.registrations === 2, 'No duplicate listeners');
});
scenario('Client reload followed directly by logout still restores preference', function() {
  reset(); state.z = true; cycle(); reload(); state.logouts[0]();
  assert(state.mouse && !state.locked, 'Logout recovers persisted session before first new tick');
});
scenario('Creator selector overrides native strategy including null and undefined', function() {
  reset(); state.z = true; var chosen = { id: 'creator-high-altitude' };
  global.yhClassicLockOnSelectTarget = function(context) {
    assert(context.player === state.mc.player && context.currentTarget === state.locked, 'Creator context');
    return chosen;
  };
  cycle(); assert(state.locked === chosen && state.nativeScans === 0, 'Independent creator selection');
  chosen = undefined; cycle(); assert(state.locked.id === 'creator-high-altitude', 'Undefined retains target');
  chosen = null; cycle(); assert(!state.locked && state.nativeScans === 0, 'Null releases without fallback');
  cycle(); assert(!state.locked, 'Explicit opt-out remains unlocked');
});
scenario('Creator direct target API cannot bypass Z and preserves native validation', function() {
  reset(); var chosen = { id: 'creator' };
  assert(!global.yhClassicLockOnTryTarget(chosen) && state.attempts === 0, 'API gated without Z');
  state.z = true; state.reject = true;
  assert(!global.yhClassicLockOnTryTarget(chosen) && !state.locked, 'Native distance/LOS rejection respected');
  state.reject = false; assert(global.yhClassicLockOnTryTarget(chosen), 'Valid choice allowed under Z');
  state.camera = false; assert(!global.yhClassicLockOnTryTarget(chosen) && state.mouse, 'API gated outside camera');
});
scenario('Dead-target native unlock allows the next target to be acquired', function() {
  reset(); state.z = true; cycle(); state.locked = null; state.candidate = { id: 'next' }; cycle();
  assert(state.locked.id === 'next' && state.nativeScans === 2, 'Independent native reacquisition');
});
scenario('Missing optional LockOn warns once without repeated classloading or input mutations', function() {
  reset(true, true); state.z = true; for (var i = 0; i < 20; i++) { cycle(); render(); }
  assert(state.classAttempts === 1 && state.mouse && !state.locked, 'Optional integration fails independently');
}, 1);
scenario('Selector exceptions unlock and do not flood logs', function() {
  reset(); state.z = true; cycle(); global.yhClassicLockOnSelectTarget = function() { throw new Error('selector'); };
  cycle(); cycle(); assert(!state.locked && !state.mouse, 'Failed strategy cannot keep a stale lock');
  state.camera = false; cycle(); assert(state.mouse, 'Failure does not lose preference');
}, 1);
scenario('Camera gate exceptions clean up managed state', function() {
  reset(); state.z = true; cycle();
  global.yhClassicCameraIsActive = function() { throw new Error('camera'); };
  cycle(); cycle(); assert(!state.locked && state.mouse, 'Gate failure releases managed resources');
}, 1);
scenario('Java global map and Objects support reload identity', function() {
  reset(); REAL_GLOBAL.clear(); global = REAL_GLOBAL;
  global.yhClassicCameraIsActive = function() { return state.camera; };
  var original = Java.loadClass;
  Java.loadClass = function(name) { return name === 'java.util.Objects' ? REAL_OBJECTS : original(name); };
  reload(); state.z = true; cycle(); reload(); cycle();
  state.camera = false; cycle(); assert(state.mouse && !state.locked, 'Real Java global map retains session');
});
scenario('Spell aim follows acquisition and deduplicates ticks, renders and reload', function() {
  reset(); state.z = true; cycle();
  assert(state.spellAimRequests.length === 1 && state.spellAimRequests[0] === state.locked, 'Forward acquired entity');
  for (var i = 0; i < 10; i++) { cycle(); render(); }
  reload(); cycle();
  assert(state.spellAimRequests.length === 1, 'Unchanged lock must not flood packets, including reload');
  state.z = false; render(); cycle();
  assert(state.spellAimRequests.length === 2 && state.spellAimRequests[1] === null, 'Release exactly once before render');
});
scenario('Manual and creator retargeting update the server aim target', function() {
  reset(); state.z = true; cycle(); state.handler.TAB.clicks = 1; cycle();
  assert(state.spellAimRequests.length === 2 && state.spellAimRequests[1] === state.locked, 'Tab forwards new entity');
  var chosen = { id: 'creator-aim' };
  global.yhClassicLockOnSelectTarget = function() { return chosen; }; cycle();
  assert(state.spellAimRequests[2] === chosen, 'Creator forwards new entity');
  chosen = null; cycle();
  assert(state.spellAimRequests[3] === null, 'Creator null clears native spell focus');
});
scenario('All input and session exits release the spell aim target', function() {
  var changes = [
    function() { state.mc.screen = {}; }, function() { Client.paused = true; },
    function() { state.focus = false; }, function() { state.alive = false; },
    function() { state.spectator = true; }, function() { state.camera = false; }
  ];
  changes.forEach(function(change) {
    reset(); state.z = true; cycle(); change(); render();
    assert(state.spellAimRequests.length === 2 && state.spellAimRequests[1] === null, 'Blocked context clears native focus');
  });
  reset(); state.z = true; cycle(); reload(); state.logouts[0]();
  assert(state.spellAimRequests.length === 2 && state.spellAimRequests[1] === null, 'Logout after reload clears focus');
});
scenario('World or player replacement invalidates the spell aim send cache', function() {
  reset(); state.z = true; cycle(); state.mc.level = {}; cycle();
  assert(state.spellAimRequests.length === 2, 'New level resends even if entity wrapper is retained');
  var oldPlayer = state.mc.player;
  state.mc.player = { isAlive: oldPlayer.isAlive, isSpectator: oldPlayer.isSpectator }; cycle();
  assert(state.spellAimRequests.length === 3, 'New player resends');
});
scenario('Equivalent Java wrappers do not resend an unchanged spell aim', function() {
  reset(); var original = Java.loadClass;
  Java.loadClass = function(name) {
    return name === 'java.util.Objects' ? { equals: function(a, b) {
      return a === b || !!(a && b && a.javaIdentity && a.javaIdentity === b.javaIdentity);
    } } : original(name);
  };
  state.candidate = { javaIdentity: 'same-entity' }; state.z = true; cycle();
  state.locked = { javaIdentity: 'same-entity' }; cycle(); render();
  assert(state.spellAimRequests.length === 1, 'Java identity survives wrapper replacement');
});
scenario('Rejected client send retries without poisoning the cache', function() {
  reset(); state.rejectSpellAim = true; state.z = true; cycle();
  assert(state.locked && state.spellAimRequests.length === 0, 'Lock is independent of send availability');
  state.rejectSpellAim = false; cycle();
  assert(state.spellAimRequests.length === 1 && state.spellAimRequests[0] === state.locked, 'Retry once connection is available');
});
scenario('Old YH API warns once and preserves client lock and cleanup', function() {
  reset(); state.missingSpellAim = true; state.z = true;
  for (var i = 0; i < 10; i++) { cycle(); render(); }
  assert(state.locked && state.spellAimRequests.length === 0, 'Optional API degrades independently');
  state.camera = false; cycle();
  assert(!state.locked && state.mouse, 'Old API still releases client resources');
}, 1);
var TEST_RESULT = count + ' classic LockOn scenarios passed (installed Rhino, Java global map/Objects, native tick ordering fixture)';
