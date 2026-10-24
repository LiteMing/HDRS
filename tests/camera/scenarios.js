var global, Client, ClientEvents, YHStgEvents, YHStgClient, JsonIO, Java, ForgeEvents, Text, console;
var state;
var scenarioCount = 0;
function assert(value, message) { if (!value) throw new Error(message); }
function near(actual, expected, message) { assert(Math.abs(actual - expected) < 1e-8, message + ': ' + actual + ' != ' + expected); }
function clone(value) { return value === null ? null : JSON.parse(JSON.stringify(value)); }
function literal(name) {
  return {
    name: name, children: {}, command: null,
    then: function(child) { this.children[child.name] = child; return this; },
    executes: function(command) { this.command = command; return this; }
  };
}
function reset(settings) {
  state = {
    settings: settings ? clone(settings) : null, writes: 0, keys: {},
    classic: true, playing: null, pending: false, starts: 0, stops: 0,
    firstLoad: true, listeners: {}, messages: [], errors: [], infos: [], cameraTypes: [],
    windowActive: true, alive: true, deferStop: false, failSave: false, failApi: false,
    fade: false, deferStart: false, pendingScene: null
  };
  global = {};
  Client = { player: { uuid: 'player-uuid', isAlive: function() { return state.alive; } }, paused: false };
  state.mc = {
    player: Client.player, screen: null,
    isWindowActive: function() { return state.windowActive; },
    getWindow: function() { return { getWindow: function() { return 1; } }; },
    options: { setCameraType: function(type) { state.cameraTypes.push(type); } }
  };
  console = { info: function(x) { state.infos.push(x); }, warn: function(x) { state.errors.push(x); }, error: function(x) { state.errors.push(x); } };
  Text = { of: function(x) { return x; } };
  JsonIO = {
    read: function(path) { assert(path === 'kubejs/config/yh_classic_control_camera.json', 'settings path'); return clone(state.settings); },
    write: function(path, settings) { if (state.failSave) throw new Error('read-only config'); state.settings = clone(settings); state.writes++; }
  };
  ClientEvents = {
    tick: function(callback) { state.tick = callback; },
    loggedOut: function(callback) { state.logout = callback; }
  };
  YHStgClient = { isClassicControlEnabled: function() { return state.classic; } };
  YHStgEvents = { classicControlChanged: function(callback) { state.modeChanged = callback; } };
  var api = {
    isPlaying: function() { return state.playing !== null; },
    getScene: function() { return state.playing; },
    hasPendingTrackingStart: function() { return state.pending; },
    startCloseup: function(scene) {
      if (state.deferStart) { state.pending = true; state.pendingScene = scene; }
      else state.playing = scene;
      state.starts++;
    },
    stop: function() { state.stops++; if (!state.deferStop) state.playing = null; }
  };
  function Options(mode) { this.mode = mode; }
  var classes = {
    'dev.latvian.mods.kubejs.script.ScriptType': { CLIENT: { console: console } },
    'team.creative.cmdcam.client.CMDCamClient': api,
    'team.creative.cmdcam.client.CamFadeController': { isActive: function() { return state.fade; } },
    'team.creative.cmdcam.common.scene.definition.CameraSceneDefinition': {
      fromJson: function(json) { return { toScene: function() { return {
        definition: JSON.parse(json),
        bindTracking: function(uuid, options) { this.target = uuid; this.trackingOptions = options; }
      }; } }; }
    },
    'team.creative.cmdcam.common.scene.tracking.TrackingOptions': Options,
    'team.creative.cmdcam.common.scene.tracking.CamTransitionStyle': { SMOOTH: 'smooth' },
    'net.minecraft.client.Minecraft': { getInstance: function() { return state.mc; } },
    'net.minecraft.client.CameraType': { FIRST_PERSON: 'first-person' },
    'java.util.Objects': { equals: function(a, b) { return a === b; } },
    'java.util.UUID': { fromString: function(x) { return x; } },
    'com.mojang.blaze3d.platform.InputConstants': { isKeyDown: function(window, key) { return !!state.keys[key]; } },
    'org.lwjgl.glfw.GLFW': { GLFW_KEY_LEFT_SHIFT: 'shift', GLFW_KEY_W: 'w', GLFW_KEY_A: 'a', GLFW_KEY_S: 's', GLFW_KEY_D: 'd' },
    'dev.latvian.mods.kubejs.KubeJS': { getStartupScriptManager: function() { return { firstLoad: state.firstLoad }; } },
    'net.minecraft.commands.Commands': { literal: literal },
    'net.minecraftforge.eventbus.api.EventPriority': { HIGHEST: 'HIGHEST' },
    'net.minecraftforge.client.event.MovementInputUpdateEvent': { eventName: 'movement' }
  };
  Java = { loadClass: function(name) { if (state.failApi && name === 'team.creative.cmdcam.client.CMDCamClient') throw new Error('missing mod'); assert(!!classes[name], 'unmocked class: ' + name); return classes[name]; } };
  ForgeEvents = {
    onEvent: function(name, callback) { state.listeners[name] = callback; },
    eventBus: function() { return { addListener: function(priority, canceled, eventClass, callback) {
      assert(priority === 'HIGHEST' && canceled === false && eventClass.eventName === 'movement', 'movement priority');
      state.movement = callback;
      state.movementRegistrations = (state.movementRegistrations || 0) + 1;
    } }; }
  };
  loadStartup();
  loadClient();
  state.listeners['net.minecraftforge.client.event.RegisterClientCommandsEvent']({
    getDispatcher: function() { return { register: function(root) { state.root = root; } }; }
  });
}
function loadStartup() { eval(STARTUP_SCRIPT); }
function loadClient() { eval(CLIENT_SCRIPT); }
function tick(count) { for (var i = 0; i < (count || 1); i++) state.tick({ player: Client.player }); }
function keys() { state.keys = {}; for (var i = 0; i < arguments.length; i++) state.keys[arguments[i]] = true; }
function command(action) {
  var source = {
    sendSuccess: function(component) {
      assert(typeof component !== 'function', 'KubeJS sendSuccess expects a Component, not a Supplier');
      state.messages.push(component);
    },
    sendFailure: function(message) { state.messages.push(message); }
  };
  var node = state.root.children.classiccam;
  if (action) node = node.children[action];
  return node.command({ getSource: function() { return source; } });
}
function movement(entity) {
  var input = { forwardImpulse: 0.3, leftImpulse: 0.3, up: true, down: false, left: true, right: false, shiftKeyDown: true, jumping: true };
  state.movement({ getEntity: function() { return entity || Client.player; }, getInput: function() { return input; } });
  return input;
}
function scroll(delta) {
  var canceled = false;
  state.listeners['net.minecraftforge.client.event.InputEvent$MouseScrollingEvent']({
    getScrollDelta: function() { return delta; }, setCanceled: function(value) { canceled = value; }
  });
  return canceled;
}
function mode(classic) { state.classic = classic; state.modeChanged({ classic: classic }); }
function scenario(name, run) { run(); assert(state.errors.length === 0, name + ' logged errors: ' + state.errors.join('; ')); scenarioCount++; }

scenario('client command registration and default camera', function() {
  reset();
  assert(state.root.name === 'yhstg' && state.root.command === null, 'do not consume yhstg root');
  assert(Object.keys(state.root.children).join(',') === 'classiccam', 'only add classiccam');
  assert(!scroll(1), 'scroll before first tick');
  tick();
  assert(state.starts === 1 && state.playing.target === 'player-uuid', 'default enabled');
  assert(state.playing.definition.mode === 'tracking' && state.playing.trackingOptions.noGui === false, 'tracking HUD');
  assert(command() === 1 && state.messages[0].indexOf('on') >= 0, 'status command');
});
scenario('held movement and release persistence', function() {
  reset(); tick(); keys('shift', 'w'); tick(20);
  near(state.playing.trackingOptions.offsetZ, -3, '3 blocks per second');
  assert(state.writes === 0, 'no per-tick disk writes');
  keys(); tick();
  near(state.settings.offset_z, -3, 'save on release');
  var writes = state.writes; tick(5); assert(state.writes === writes, 'idle does not write');
});
scenario('all directions, diagonals and opposing keys', function() {
  reset(); tick(); keys('shift', 'a'); tick(); near(state.playing.trackingOptions.offsetX, -0.15, 'A goes left');
  keys('shift', 'd'); tick(); near(state.playing.trackingOptions.offsetX, 0, 'D goes right');
  keys('shift', 's'); tick(); near(state.playing.trackingOptions.offsetZ, 0.15, 'S goes behind');
  keys('shift', 'w'); tick(); near(state.playing.trackingOptions.offsetZ, 0, 'W goes forward');
  keys('shift', 'w', 'd'); tick();
  var options = state.playing.trackingOptions;
  near(Math.sqrt(options.offsetX * options.offsetX + options.offsetZ * options.offsetZ), 0.15, 'diagonal normalized');
  var x = options.offsetX, z = options.offsetZ;
  keys('shift', 'w', 's', 'a', 'd'); tick(); near(options.offsetX, x, 'opposing X'); near(options.offsetZ, z, 'opposing Z');
});
scenario('WASD interception preserves focus and YH direction input', function() {
  reset(); tick(); keys('shift', 'w');
  var input = movement();
  assert(input.forwardImpulse === 0 && input.leftImpulse === 0 && !input.up && !input.left, 'vanilla movement absorbed');
  assert(input.shiftKeyDown && input.jumping, 'focus and vertical inputs preserved');
  input.forwardImpulse += 1; // YH's later NORMAL listener adds its configured arrow key.
  assert(input.forwardImpulse === 1, 'YH input remains available after interception');
  var foreign = movement({}); near(foreign.forwardImpulse, 0.3, 'foreign player untouched');
  keys('right-shift', 'w'); near(movement().forwardImpulse, 0.3, 'right Shift stays ascend');
  keys('w'); near(movement().forwardImpulse, 0.3, 'unmodified WASD stays movement');
});
scenario('GUI, pause, focus and ownership input guards', function() {
  reset(); tick(); keys('shift', 'w');
  state.mc.screen = {}; tick(); near(movement().forwardImpulse, 0.3, 'menu input'); assert(!scroll(1), 'menu scroll');
  state.mc.screen = null; Client.paused = true; tick(); near(movement().forwardImpulse, 0.3, 'paused input');
  Client.paused = false; state.windowActive = false; tick(); near(movement().forwardImpulse, 0.3, 'unfocused input');
  state.windowActive = true; state.playing = { otherScene: true }; tick(); near(movement().forwardImpulse, 0.3, 'other scene input');
  assert(!scroll(1), 'other scene scroll');
});
scenario('off stays off through ticks, mode changes and reload', function() {
  reset(); tick(); assert(command('off') === 1, 'off succeeds');
  assert(state.playing === null && state.settings.enabled === false, 'off stops and saves');
  tick(3); mode(false); mode(true); tick(3); assert(state.starts === 1, 'off does not restart');
  loadClient(); tick(3); assert(state.starts === 1, 'off survives client reload');
  keys('shift', 'w'); near(movement().forwardImpulse, 0.3, 'off restores input'); assert(!scroll(1), 'off restores wheel');
  command('on'); assert(state.starts === 2 && state.settings.enabled === true, 'on starts immediately in classic mode');
});
scenario('new session restores saved disabled binding and offsets', function() {
  reset({ enabled: false, height: 12, offset_x: 2.5, offset_z: -1.5 }); tick();
  assert(state.starts === 0, 'disabled at startup');
  command('on'); var options = state.playing.trackingOptions;
  near(options.offsetX, 2.5, 'restored X'); near(options.offsetY, 3, 'restored height'); near(options.offsetZ, -1.5, 'restored Z');
});
scenario('on waits for classic mode and does not change YH mode', function() {
  reset({ enabled: false }); state.classic = false; tick(); command('on');
  assert(state.classic === false && state.starts === 0, 'on is a binding toggle');
  mode(true); assert(state.starts === 1, 'classic event starts');
  mode(false); assert(state.playing === null && state.stops === 1, 'modern event exits');
});
scenario('other scenes and pending starts keep ownership', function() {
  reset(); tick(); var foreign = { otherScene: true }; state.playing = foreign;
  command('off'); assert(state.playing === foreign && state.stops === 0, 'off does not stop another scene');
  var restores = state.cameraTypes.length; tick(3); assert(state.cameraTypes.length === restores, 'off does not force another perspective');
  command('on'); tick(3); assert(state.playing === foreign, 'on waits for other scene');
  state.playing = null; state.pending = true; tick(3); assert(state.starts === 1, 'do not overwrite pending scene');
  state.pending = false; tick(); assert(state.starts === 2, 'resume after scene finishes');
});
scenario('rapid off/on waits for smooth exit', function() {
  reset(); tick(); state.deferStop = true; command('off'); command('on'); tick(3);
  assert(state.starts === 1, 'no duplicate during exit');
  state.playing = null; tick(); assert(state.starts === 2, 'restart after smooth exit');
});
scenario('live reload preserves unsaved pan and updates startup callbacks', function() {
  reset(); tick(); keys('shift', 'd'); tick(10); var scene = state.playing;
  loadClient(); keys(); tick();
  assert(state.playing === scene && state.starts === 1, 'no scene restart on reload');
  near(state.settings.offset_x, 1.5, 'recover unsaved live offset');
  command('off'); assert(state.playing === null, 'startup command calls new handler');
  state.firstLoad = false; loadStartup(); assert(state.movementRegistrations === 1, 'no duplicate startup listener');
});
scenario('offset and height bounds', function() {
  reset({ enabled: true, height: 99, offset_x: 100, offset_z: -100 }); tick();
  keys('shift', 'd', 'w'); tick(20);
  near(state.playing.trackingOptions.offsetX, 64, 'X maximum'); near(state.playing.trackingOptions.offsetZ, -64, 'Z minimum');
  for (var i = 0; i < 30; i++) assert(scroll(1), 'own scene captures wheel');
  near(state.playing.trackingOptions.offsetY, -5, 'height minimum');
  for (var j = 0; j < 30; j++) scroll(-1);
  near(state.playing.trackingOptions.offsetY, 11, 'height maximum');
});
scenario('logout flushes held adjustment and releases scene', function() {
  reset(); tick(); keys('shift', 'a'); tick(5); state.logout();
  near(state.settings.offset_x, -0.75, 'logout saves offsets'); assert(state.playing === null, 'logout stops owned camera');
  state.alive = false; tick(3); assert(state.starts === 1, 'dead player does not restart camera');
});

reset({ enabled: false }); state.failApi = true;
assert(command('on') === 0 && state.settings.enabled === false, 'missing API reports failure without enabling');
assert(command('off') === 1, 'off remains available without mod API');
scenarioCount++;
reset(); tick(); state.failSave = true;
assert(command('off') === 1 && state.playing === null, 'off works when settings cannot be written');
assert(state.messages[state.messages.length - 1].indexOf('保存失败') >= 0, 'report persistence failure');
scenarioCount++;
scenario('mode exit retains ownership through pending target arrival', function() {
  reset(); state.deferStart = true; tick();
  var owned = state.pendingScene;
  mode(false);
  assert(global.yhClassicControlCameraScene === owned, 'pending reference must survive mode exit');
  state.pending = false; state.playing = owned; tick();
  assert(state.playing === null && state.stops > 0, 'late start must automatically stop in modern mode');
  assert(!global.hasOwnProperty('yhClassicControlCameraScene'), 'clear only after release');
});
scenario('off retains ownership across client reload and pending arrival', function() {
  reset(); state.deferStart = true; tick(); var owned = state.pendingScene;
  command('off'); loadClient();
  state.pending = false; state.playing = owned; tick();
  assert(state.playing === null && state.starts === 1, 'off must stop its late camera after reload');
});
scenario('failed YH polling releases camera and logs once', function() {
  reset(); tick();
  YHStgClient.isClassicControlEnabled = function() { throw new Error('broken binding'); };
  tick(4);
  assert(state.playing === null, 'failed poll must not leave 24h camera active');
  assert(state.errors.length === 1 && state.errors[0].indexOf('broken binding') >= 0, 'one actionable failure log');
  state.errors = [];
  YHStgClient.isClassicControlEnabled = function() { return true; }; tick();
  assert(state.starts === 2, 'recover when polling returns');
});
scenario('missing event hook keeps polling available', function() {
  reset();
  YHStgEvents.classicControlChanged = function() { throw new Error('missing event'); };
  loadClient(); assert(state.errors.length === 1, 'log unavailable event'); state.errors = [];
  tick(); assert(state.starts === 1, 'poll starts camera');
  state.classic = false; tick(); assert(state.playing === null, 'poll exits without event');
});
scenario('foreign fade retains camera ownership and perspective', function() {
  reset(); state.fade = true; tick();
  assert(state.starts === 0 && state.cameraTypes.length === 0, 'do not interrupt incoming fade');
  state.classic = false; tick(); assert(state.cameraTypes.length === 0, 'modern mode must not force foreign perspective');
  state.fade = false; mode(true); assert(state.starts === 1, 'resume gameplay camera once fade completes');
});
scenario('death releases camera even when mode event is missed', function() {
  reset(); tick(); state.alive = false; tick();
  assert(state.playing === null && state.stops === 1, 'death releases owned camera');
});
scenario('diagnostics identify foreign camera and mode separately', function() {
  reset(); state.playing = { otherScene: true }; tick(); command();
  var message = state.messages[state.messages.length - 1];
  assert(message.indexOf('YH=classic') >= 0 && message.indexOf('其他调用方持有') >= 0, 'explain why WASD/wheel do not own camera');
  assert(!scroll(1), 'diagnostics never authorize editing foreign camera');
});
scenario('UI replacement of global console cannot orphan a started camera', function() {
  reset();
  console = { log: function() {}, error: function(x) { state.errors.push(x); } };
  tick(); var owned = state.playing;
  assert(owned !== null && global.yhClassicControlCameraScene === owned, 'retain ownership when UI console has no info');
  keys('shift', 'd'); tick(); near(owned.trackingOptions.offsetX, 0.15, 'pan after UI console replacement');
  assert(scroll(1), 'wheel after UI console replacement');
  assert(command() === 1, 'status command succeeds despite replaced console');
  state.classic = false; tick();
  assert(state.playing === null && state.stops === 1, 'polling modern mode still exits owned camera');
  mode(true); assert(state.starts === 2, 'enter again');
  assert(command('off') === 1 && state.playing === null, 'off command still succeeds and stops');
});
scenario('throwing logger cannot turn successful start into failure', function() {
  reset();
  console.info = function() { throw new Error('logger unavailable'); };
  tick();
  assert(state.starts === 1 && global.yhClassicControlCameraScene === state.playing, 'logger failure preserves successful start');
  assert(command() === 1, 'logger failure must not fail command');
  mode(false); assert(state.playing === null, 'event-driven exit survives logger failure');
});
scenario('client reload under a console without info retains owned camera', function() {
  reset(); tick(); var owned = state.playing;
  console = { log: function() {}, error: function(x) { state.errors.push(x); } };
  loadClient(); tick();
  assert(state.playing === owned && state.starts === 1, 'reloading under UI console must preserve ownership');
  mode(false); assert(state.playing === null, 'reloaded script exits');
});
scenario('reload after UI console replacement keeps native diagnostics', function() {
  reset(); tick();
  console = { log: function() {}, error: function() { throw new Error('UI logger must not receive business logs'); } };
  state.infos = [];
  loadClient();
  assert(state.infos.some(function(line) { return line.indexOf('Script loaded') >= 0; }), 'reload must reach native logger even if shared console lacks info');
  mode(false); tick();
  assert(state.playing === null, 'mode exit after polluted reload');
  assert(state.infos.some(function(line) { return line.indexOf('Owned camera released') >= 0; }), 'release diagnostics remain visible');
});
scenario('integration gate requires owned gameplay camera and current YH mode', function() {
  reset(); assert(!global.yhClassicCameraIsActive(), 'before first camera tick');
  tick(); assert(global.yhClassicCameraIsActive(), 'owned classic camera');
  state.classic = false;
  assert(!global.yhClassicCameraIsActive(), 'mode changed before event/poll');
  state.classic = true;
  state.playing = { otherScene: true };
  assert(!global.yhClassicCameraIsActive(), 'foreign scene');
});
scenario('integration gate excludes a camera during smooth off or modern exit', function() {
  reset(); tick(); state.deferStop = true; command('off');
  assert(state.playing !== null && !global.yhClassicCameraIsActive(), 'off excludes still-rendering return');
  reset(); tick(); state.deferStop = true; mode(false);
  assert(state.playing !== null && !global.yhClassicCameraIsActive(), 'modern excludes smooth return');
});
var TEST_RESULT = scenarioCount + ' camera script scenarios passed';
