var global, Client, ClientEvents, YHStgEvents, YHStgClient, JsonIO, Java, ForgeEvents, NetworkEvents, Text, console;
var PlayerEvents, ServerEvents, STATE_SERVER_SCRIPT;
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
    classic: true, danmakuSession: true, dropCombatSync: false,
    playing: null, pending: false, starts: 0, stops: 0, toggles: 0,
    firstLoad: true, listeners: {}, messages: [], errors: [], infos: [], cameraTypes: [],
    windowActive: true, alive: true, gliding: false, deferStop: false, failSave: false, failApi: false,
    fade: false, deferStart: false, pendingScene: null, combatCameraPreset: null, cameraType: 'third-person',
    combatMouseMode: 'off',
    now: 1, mouseX: 0, mouseY: 0, mouseGrabbed: true, sensitivity: 0.5, invertY: false
  };
  global = {};
  Client = { player: { uuid: 'player-uuid', isAlive: function() { return state.alive; }, isFallFlying: function() { return state.gliding; },
    sendData: function(channel) {
      if (channel === 'yh_follow_camera:request' && state.cameraSessionCallback && !state.dropCombatSync) {
        state.cameraSessionCallback({ getData: function() { return { getString: function() {
          return JSON.stringify({ uuid: Client.player.uuid, active: state.danmakuSession });
        } }; } });
      }
    } }, paused: false };
  state.mc = {
    player: Client.player, screen: null,
    isWindowActive: function() { return state.windowActive; },
    getWindow: function() { return { getWindow: function() { return 1; } }; },
    mouseHandler: {
      xpos: function() { return state.mouseX; },
      ypos: function() { return state.mouseY; },
      isMouseGrabbed: function() { return state.mouseGrabbed; }
    },
    options: {
      setCameraType: function(type) { state.cameraTypes.push(type); state.cameraType = type; },
      getCameraType: function() { return state.cameraType; },
      sensitivity: function() { return { get: function() { return state.sensitivity; } }; },
      invertYMouse: function() { return { get: function() { return state.invertY; } }; }
    }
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
  NetworkEvents = { dataReceived: function(channel, callback) {
    assert(channel === 'yh_follow_camera:session', 'combat-session client channel');
    state.cameraSessionCallback = callback;
  } };
  YHStgClient = {
    isClassicControlEnabled: function() { return state.classic; },
    getCombatFlightCameraPreset: function() { return state.combatCameraPreset; },
    getCombatFlightMouseMode: function() { return state.combatMouseMode; }
  };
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
    stop: function() {
      state.stops++;
      if (!state.deferStop || state.playing && state.playing.trackingOptions.exitStyle === 'cut') state.playing = null;
    }
  };
  function Options(mode) {
    this.mode = mode; this.alignToFlight = false;
    if (!state.missingFlightFilter) this.flightRotationDampingMs = null;
    if (!state.missingBlockCollision) this.blockCollision = false;
    if (!state.missingNearVisibility) this.hidePlayerWhenClose = false;
  }
  var classes = {
    'dev.latvian.mods.kubejs.script.ScriptType': { CLIENT: { console: console } },
    'team.creative.cmdcam.client.CMDCamClient': api,
    'team.creative.cmdcam.client.FollowCameraInput': {
      consumeToggle: function() { if (!state.toggles) return false; state.toggles--; return true; },
      clear: function() { state.toggles = 0; }
    },
    'team.creative.cmdcam.client.CamFadeController': { isActive: function() { return state.fade; } },
    'team.creative.cmdcam.common.scene.definition.CameraSceneDefinition': {
      fromJson: function(json) { return { toScene: function() { return {
        definition: JSON.parse(json),
        bindTracking: function(uuid, options) { this.target = uuid; this.trackingOptions = options; }
      }; } }; }
    },
    'team.creative.cmdcam.common.scene.tracking.TrackingOptions': Options,
    'team.creative.cmdcam.common.scene.tracking.CamTransitionStyle': { SMOOTH: 'smooth', CUT: 'cut' },
    'net.minecraft.client.Minecraft': { getInstance: function() { return state.mc; } },
    'net.minecraft.client.CameraType': { FIRST_PERSON: 'first-person' },
    'java.util.Objects': { equals: function(a, b) { return a === b; } },
    'java.util.UUID': { fromString: function(x) { return x; } },
    'com.mojang.blaze3d.platform.InputConstants': { isKeyDown: function(window, key) { return !!state.keys[key]; } },
    'org.lwjgl.glfw.GLFW': {
      GLFW_KEY_LEFT_SHIFT: 'shift', GLFW_KEY_TAB: 'tab', GLFW_KEY_W: 'w', GLFW_KEY_A: 'a', GLFW_KEY_S: 's', GLFW_KEY_D: 'd',
      GLFW_MOUSE_BUTTON_MIDDLE: 2, GLFW_PRESS: 1, GLFW_RELEASE: 0,
      glfwGetMouseButton: function(window, button) { assert(button === 2, 'only read middle button'); return state.keys.middle ? 1 : 0; },
      glfwGetTime: function() { return state.now; }
    },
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
function combatSession(active) {
  state.danmakuSession = active;
  state.cameraSessionCallback({ getData: function() { return { getString: function() {
    return JSON.stringify({ uuid: Client.player.uuid, active: active });
  } }; } });
}
function keys() { state.keys = {}; for (var i = 0; i < arguments.length; i++) state.keys[arguments[i]] = true; }
function mouseButton(action, button) {
  button = typeof button === 'undefined' ? 2 : button;
  if (button === 2) state.keys.middle = action === 1;
  var canceled = false;
  state.listeners['net.minecraftforge.client.event.InputEvent$MouseButton$Pre']({
    getButton: function() { return button; }, getAction: function() { return action; },
    setCanceled: function(value) { canceled = value; }
  });
  return canceled;
}
function mouseFrame(dx, dy, milliseconds) {
  state.mouseX += dx || 0; state.mouseY += dy || 0;
  state.now += (milliseconds || 16) / 1000.0;
  state.listeners['net.minecraftforge.event.TickEvent$RenderTickEvent']({ phase: 'START' });
}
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
  keys('middle'); assert(!scroll(1), 'scroll before first tick');
  tick();
  assert(state.starts === 1 && state.playing.target === 'player-uuid', 'default enabled');
  assert(state.playing.definition.mode === 'tracking' && state.playing.trackingOptions.noGui === false, 'tracking HUD');
  near(state.playing.trackingOptions.dampingMs, 0, 'classic camera follows without damping');
  assert(state.playing.definition.smooth_start === false && state.playing.trackingOptions.enterStyle === 'cut'
    && state.playing.trackingOptions.enterDurationMs === 0, 'gameplay camera enters immediately, including takeoff just after entry');
  assert(state.playing.trackingOptions.exitStyle === 'smooth' && state.playing.trackingOptions.returnDurationMs === 450, 'retain original exit transition');
  assert(command() === 1 && state.messages[0].indexOf('on') >= 0, 'status command');
});
scenario('gliding auto-entry works in modern mode and exits on landing', function() {
  reset({ enabled: true }); state.classic = false; combatSession(false); tick();
  assert(state.starts === 0, 'no camera without glide or combat');
  state.gliding = true; tick();
  assert(state.starts === 1 && state.playing !== null, 'gliding starts camera without classic mode');
  assert(!global.yhClassicCameraIsActive(), 'modern mode remains excluded from the classic-only integration gate');
  state.gliding = false; tick();
  assert(state.playing === null && state.stops === 1, 'landing stops the automatically owned camera');
});
scenario('non-gliding danmaku camera requires the polled classic mode', function() {
  reset({ enabled: true }); state.classic = false; combatSession(true);
  state.modeChanged({ classic: true }); tick();
  assert(state.starts === 0, 'a classic event alone does not override a modern mode read');
  state.classic = true; tick();
  assert(state.starts === 1 && global.yhClassicCameraIsActive(), 'confirmed classic starts the camera during the session');
  state.classic = false; tick();
  assert(state.playing === null && state.stops === 1, 'switching to modern releases the auto camera during the session');
  state.classic = true; tick(); combatSession(false); tick();
  assert(state.starts === 2 && state.playing === null && state.stops === 2, 'session end still releases the camera in classic');
});
scenario('overlapping glide and combat triggers stop only after the last trigger ends', function() {
  reset({ enabled: true }); combatSession(false); state.gliding = true; tick();
  var owned = state.playing;
  combatSession(true); tick(); state.gliding = false; tick();
  assert(state.playing === owned && state.starts === 1 && state.stops === 0, 'combat keeps camera after landing');
  state.gliding = true; tick(); combatSession(false); tick();
  assert(state.playing === owned && state.starts === 1 && state.stops === 0, 'glide keeps camera after combat');
  state.gliding = false; tick();
  assert(state.playing === null && state.stops === 1, 'last trigger releases the camera');
});
scenario('modern combat cannot retain a glide camera after exiting glide', function() {
  reset({ enabled: true }); state.gliding = true; tick(); var owned = state.playing;
  mode(false); tick();
  assert(state.playing === owned && state.starts === 1 && state.stops === 0, 'switching mode during glide preserves the scene');
  state.gliding = false; tick();
  assert(state.playing === null && state.stops === 1, 'modern combat does not retain the auto camera after glide');
});
scenario('delayed combat synchronization does not block glide and eventually starts combat camera', function() {
  reset({ enabled: true }); state.dropCombatSync = true; tick();
  assert(state.starts === 0, 'unsynchronized session cannot start camera');
  state.gliding = true; tick();
  assert(state.starts === 1, 'local glide works before server synchronization');
  state.gliding = false; tick();
  assert(state.playing === null, 'local glide exit does not trust an unknown combat state');
  state.dropCombatSync = false; tick(21);
  assert(state.starts === 2 && global.yhFollowCameraIsActive(), 'retried handshake discovers active combat');
});
scenario('combat camera survives client reload through a fresh authoritative handshake', function() {
  reset({ enabled: true }); tick(); var owned = state.playing;
  loadClient(); tick();
  assert(state.playing === owned && state.starts === 1 && state.stops === 0, 'reload synchronizes without restarting active camera');
  combatSession(false); tick();
  assert(state.playing === null && state.stops === 1, 'refreshed session still exits normally');
});
scenario('failed handshake send preserves glide and retries combat synchronization', function() {
  reset({ enabled: true }); state.gliding = true;
  var sendData = Client.player.sendData;
  Client.player.sendData = function() { throw new Error('connection not ready'); };
  tick(); assert(state.starts === 1 && global.yhFollowCameraIsActive(), 'send failure cannot interrupt glide');
  Client.player.sendData = sendData; tick(21); state.gliding = false; tick();
  assert(state.starts === 1 && state.stops === 0 && global.yhFollowCameraIsActive(), 'retried combat snapshot retains camera after glide ends');
});
scenario('held movement and release persistence', function() {
  reset(); tick(); keys('middle', 'w'); tick(20);
  near(state.playing.trackingOptions.offsetZ, -3, '3 blocks per second');
  assert(state.writes === 0, 'no per-tick disk writes');
  keys(); tick();
  near(state.settings.normal.offset_z, -3, 'save on release');
  var writes = state.writes; tick(5); assert(state.writes === writes, 'idle does not write');
});
scenario('all directions, diagonals and opposing keys', function() {
  reset(); tick(); keys('middle', 'a'); tick(); near(state.playing.trackingOptions.offsetX, -0.15, 'A goes left');
  keys('middle', 'd'); tick(); near(state.playing.trackingOptions.offsetX, 0, 'D goes right');
  keys('middle', 's'); tick(); near(state.playing.trackingOptions.offsetZ, 0.15, 'S goes behind');
  keys('middle', 'w'); tick(); near(state.playing.trackingOptions.offsetZ, 0, 'W goes forward');
  keys('middle', 'w', 'd'); tick();
  var options = state.playing.trackingOptions;
  near(Math.sqrt(options.offsetX * options.offsetX + options.offsetZ * options.offsetZ), 0.15, 'diagonal normalized');
  var x = options.offsetX, z = options.offsetZ;
  keys('middle', 'w', 's', 'a', 'd'); tick(); near(options.offsetX, x, 'opposing X'); near(options.offsetZ, z, 'opposing Z');
});
scenario('WASD interception preserves focus and YH direction input', function() {
  reset(); tick(); keys('middle', 'w');
  var input = movement();
  assert(input.forwardImpulse === 0 && input.leftImpulse === 0 && !input.up && !input.left, 'vanilla movement absorbed');
  assert(input.shiftKeyDown && input.jumping, 'focus and vertical inputs preserved');
  input.forwardImpulse += 1; // YH's later NORMAL listener adds its configured arrow key.
  assert(input.forwardImpulse === 1, 'YH input remains available after interception');
  var foreign = movement({}); near(foreign.forwardImpulse, 0.3, 'foreign player untouched');
  keys('right-shift', 'w'); near(movement().forwardImpulse, 0.3, 'right Shift stays ascend');
  keys('shift', 'w'); tick(); near(movement().forwardImpulse, 0.3, 'left Shift is no longer camera modifier');
  near(state.playing.trackingOptions.offsetZ, 0, 'Shift does not pan camera');
  keys('w'); near(movement().forwardImpulse, 0.3, 'unmodified WASD stays movement');
});
scenario('GUI, pause, focus and ownership input guards', function() {
  reset(); tick(); keys('middle', 'w');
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
  keys('middle', 'w'); near(movement().forwardImpulse, 0.3, 'off restores input'); assert(!scroll(1), 'off restores wheel');
  command('on'); assert(state.starts === 2 && state.settings.enabled === true,
    'on starts immediately when a combat trigger is active: ' + JSON.stringify({ starts: state.starts, settings: state.settings, errors: state.errors,
      options: state.playing.trackingOptions }));
});
scenario('new session restores saved disabled binding and offsets', function() {
  reset({ enabled: false, height: 12, offset_x: 2.5, offset_z: -1.5 }); tick();
  assert(state.starts === 0, 'disabled at startup');
  command('on'); var options = state.playing.trackingOptions;
  near(options.offsetX, 2.5, 'restored X'); near(options.offsetY, 3, 'restored height'); near(options.offsetZ, -1.5, 'restored Z');
});
scenario('automatic binding command checks the current mode and trigger', function() {
  reset({ enabled: false }); tick(); // Classic with an active session on the previous tick.
  state.classic = false; command('on');
  assert(state.classic === false && state.starts === 0, 'enabling checks modern mode even before the next tick');
  combatSession(false); mode(true); command('on');
  assert(state.starts === 0, 'classic without glide or a session does not start the camera');
  combatSession(true); command('on');
  assert(state.starts === 1, 'command starts the camera for a confirmed classic session');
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
  keys('middle');
  assert(global.yhClassicCameraIsActive() && scroll(1), 'new camera accepts input after the previous return finishes');
});
scenario('live reload preserves unsaved pan and updates startup callbacks', function() {
  reset(); tick(); keys('middle', 'd'); tick(10); var scene = state.playing;
  scene.trackingOptions.dampingMs = 90; // Emulate a scene already running the previous revision.
  loadClient(); keys(); tick();
  assert(state.playing === scene && state.starts === 1, 'no scene restart on reload');
  near(scene.trackingOptions.dampingMs, 0, 'reload disables damping on the running scene');
  near(state.settings.normal.offset_x, 1.5, 'recover unsaved live offset');
  command('off'); assert(state.playing === null, 'startup command calls new handler');
  state.firstLoad = false; loadStartup(); assert(state.movementRegistrations === 1, 'no duplicate startup listener');
});
scenario('offset and height bounds', function() {
  reset({ enabled: true, height: 99, offset_x: 100, offset_z: -100 }); tick();
  keys('middle', 'd', 'w'); tick(20);
  near(state.playing.trackingOptions.offsetX, 64, 'X maximum'); near(state.playing.trackingOptions.offsetZ, -64, 'Z minimum');
  keys('middle');
  for (var i = 0; i < 30; i++) assert(scroll(1), 'own scene captures wheel');
  near(state.playing.trackingOptions.offsetY, -11, 'height minimum below the body anchor');
  for (var j = 0; j < 30; j++) scroll(-1);
  near(state.playing.trackingOptions.offsetY, 11, 'height maximum');
});
scenario('logout flushes held adjustment and releases scene', function() {
  reset(); tick(); keys('middle', 'a'); tick(5); state.logout();
  near(state.settings.normal.offset_x, -0.75, 'logout saves offsets'); assert(state.playing === null, 'logout stops owned camera');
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
scenario('trigger exit retains ownership through pending target arrival', function() {
  reset(); combatSession(false); state.gliding = true; state.deferStart = true; tick();
  var owned = state.pendingScene;
  state.gliding = false; tick();
  assert(global.yhClassicControlCameraScene === owned, 'pending reference must survive trigger exit');
  state.pending = false; state.playing = owned; tick();
  assert(state.playing === null && state.stops > 0, 'late start must stop after all auto triggers end');
  assert(!global.hasOwnProperty('yhClassicControlCameraScene'), 'clear only after release');
});
scenario('off retains ownership across client reload and pending arrival', function() {
  reset(); state.deferStart = true; tick(); var owned = state.pendingScene;
  command('off'); loadClient();
  state.pending = false; state.playing = owned; tick();
  assert(state.playing === null && state.starts === 1, 'off must stop its late camera after reload');
});
scenario('unavailable YH mode releases combat camera but does not block glide', function() {
  reset({ enabled: true }); tick();
  YHStgClient.isClassicControlEnabled = function() { throw new Error('YH unavailable'); };
  tick(); assert(state.playing === null && state.stops === 1, 'losing mode confirmation releases the auto combat camera');
  tick(); assert(state.starts === 1, 'unconfirmed mode cannot start a combat camera');
  state.gliding = true; tick();
  assert(state.starts === 2 && state.playing.trackingOptions.alignToFlight, 'unconfirmed mode still allows the glide camera');
  state.gliding = false; tick();
  assert(state.playing === null && state.stops === 2, 'leaving glide does not transfer ownership to unconfirmed combat');
  assert(state.errors.length === 1 && state.errors[0].indexOf('YH unavailable') >= 0, 'one actionable failure log'); state.errors = [];
  YHStgClient.isClassicControlEnabled = function() { return true; }; tick();
  assert(state.starts === 3 && global.yhClassicCameraIsActive(), 'a successful read re-enables the combat camera');
});
scenario('missing classic-mode event does not alter glide or battle camera triggers', function() {
  reset();
  YHStgEvents.classicControlChanged = function() { throw new Error('missing event'); };
  loadClient(); assert(state.errors.length === 1, 'log unavailable event'); state.errors = [];
  combatSession(false); tick(); assert(state.playing === null, 'no auto trigger');
  state.gliding = true; tick(); assert(state.starts === 1, 'polling still observes local glide');
  state.gliding = false; tick(); assert(state.playing === null, 'landing exits without the mode event');
  combatSession(true); tick(); assert(state.starts === 2, 'polled classic mode still enables combat entry');
});
scenario('foreign fade retains camera ownership and perspective', function() {
  reset(); state.fade = true; tick();
  assert(state.starts === 0 && state.cameraTypes.length === 0, 'do not interrupt incoming fade');
  state.classic = false; tick(); assert(state.cameraTypes.length === 0, 'mode changes must not force foreign perspective');
  state.fade = false; state.classic = true; tick(); assert(state.starts === 1, 'resume eligible automatic camera once fade completes');
});
scenario('death releases camera even when mode event is missed', function() {
  reset(); tick(); state.alive = false; tick();
  assert(state.playing === null && state.stops === 1, 'death releases owned camera');
});
scenario('diagnostics identify foreign camera and mode separately', function() {
  reset(); state.playing = { otherScene: true }; tick(); command();
  var message = state.messages[state.messages.length - 1];
  assert(message.indexOf('YH=classic') >= 0 && message.indexOf('其他调用方持有') >= 0, 'explain why WASD/wheel do not own camera');
  keys('middle');
  assert(!scroll(1), 'diagnostics never authorize editing foreign camera');
});
scenario('UI replacement of global console cannot orphan a started camera', function() {
  reset();
  console = { log: function() {}, error: function(x) { state.errors.push(x); } };
  tick(); var owned = state.playing;
  assert(owned !== null && global.yhClassicControlCameraScene === owned, 'retain ownership when UI console has no info');
  keys('middle', 'd'); tick(); near(owned.trackingOptions.offsetX, 0.15, 'pan after UI console replacement');
  keys('middle', 'd');
  assert(scroll(1), 'wheel after UI console replacement');
  assert(command() === 1, 'status command succeeds despite replaced console');
  combatSession(false); tick();
  assert(state.playing === null && state.stops === 1, 'combat exit releases owned camera');
  combatSession(true); tick(); assert(state.starts === 2, 'new session starts again');
  assert(command('off') === 1 && state.playing === null, 'off command still succeeds and stops');
});
scenario('throwing logger cannot turn successful start into failure', function() {
  reset();
  console.info = function() { throw new Error('logger unavailable'); };
  tick();
  assert(state.starts === 1 && global.yhClassicControlCameraScene === state.playing, 'logger failure preserves successful start');
  assert(command() === 1, 'logger failure must not fail command');
  combatSession(false); tick(); assert(state.playing === null, 'combat exit survives logger failure');
});
scenario('client reload under a console without info retains owned camera', function() {
  reset(); tick(); var owned = state.playing;
  console = { log: function() {}, error: function(x) { state.errors.push(x); } };
  loadClient(); tick();
  assert(state.playing === owned && state.starts === 1, 'reloading under UI console must preserve ownership');
  combatSession(false); tick(); assert(state.playing === null, 'reloaded script observes combat exit');
});
scenario('reload after UI console replacement keeps native diagnostics', function() {
  reset(); tick();
  console = { log: function() {}, error: function() { throw new Error('UI logger must not receive business logs'); } };
  state.infos = [];
  loadClient();
  assert(state.infos.some(function(line) { return line.indexOf('Script loaded') >= 0; }), 'reload must reach native logger even if shared console lacks info');
  combatSession(false); tick();
  assert(state.playing === null, 'combat exit after polluted reload');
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
  reset(); tick(); state.deferStop = true; mode(false); tick();
  assert(state.playing !== null && !global.yhFollowCameraIsActive() && !global.yhClassicCameraIsActive(), 'modern mode excludes the still-rendering automatic return');
});
scenario('middle mouse drag uses render frames and flushes once on release', function() {
  reset(); tick(); var options = state.playing.trackingOptions;
  assert(!mouseButton(1, 0) && !mouseButton(1, 1), 'other mouse buttons stay available');
  assert(mouseButton(1), 'owned camera consumes vanilla middle pick-block');
  mouseFrame(20, 10);
  near(options.yawOffset, 3, 'right drag yaw with default sensitivity');
  near(options.pitchOffset, 1.5, 'down drag pitch with default sensitivity');
  mouseFrame(-10, -5); tick(3);
  near(options.yawOffset, 1.5, 'frame input independent of client tick');
  near(options.pitchOffset, 0.75, 'up drag pitch');
  assert(state.writes === 0, 'drag does not write settings per frame/tick');
  assert(mouseButton(0), 'owned release consumed');
  assert(state.writes === 1, 'release writes once');
  near(state.settings.normal.yaw_offset, 1.5, 'saved yaw');
  near(state.settings.normal.pitch_offset, 0.75, 'saved pitch');
  mouseFrame(100, 100); tick(3);
  near(options.yawOffset, 1.5, 'released mouse stops drag');
  assert(state.writes === 1, 'idle never rewrites drag settings');
});
scenario('drag honors mouse sensitivity, inversion and native angle ranges', function() {
  reset(); tick(); state.sensitivity = 1; state.invertY = true;
  mouseButton(1); mouseFrame(10, 10);
  var options = state.playing.trackingOptions;
  near(options.yawOffset, 6.144, 'Minecraft sensitivity curve');
  near(options.pitchOffset, -6.144, 'inverted vertical input');
  mouseFrame(100000, 100000);
  assert(options.yawOffset >= -180 && options.yawOffset < 180, 'wrapped yaw');
  near(options.pitchOffset, -90, 'native minimum pitch offset');
  mouseFrame(0, -200000);
  near(options.pitchOffset, 85 - Math.atan2(9, 5.5) * 90 / Math.atan2(1, 0), 'finite maximum below straight down');
  mouseButton(0);
  assert(isFinite(state.settings.normal.pitch_offset), 'persisted angle stays finite in installed Rhino');
});
scenario('release captures a short drag between render frames', function() {
  reset(); tick(); mouseButton(1);
  state.mouseX += 10; state.mouseY -= 10; state.now += 0.02;
  mouseButton(0);
  near(state.settings.normal.yaw_offset, 1.5, 'final horizontal motion');
  near(state.settings.normal.pitch_offset, -1.5, 'final vertical motion');
});
scenario('double middle click resets angle, height, distance and pan', function() {
  reset({ enabled: true, height: 15, offset_x: 3, offset_z: 8, yaw_offset: 40, pitch_offset: -20 });
  tick(); var owned = state.playing, options = owned.trackingOptions;
  mouseButton(1); mouseFrame(0, 0, 60); mouseButton(0);
  mouseFrame(0, 0, 60); assert(mouseButton(1), 'second press consumed');
  near(options.offsetX, 0, 'default X'); near(options.offsetZ, 0, 'default distance/pan');
  near(options.offsetY, 0, 'default height'); near(options.yawOffset, 0, 'default yaw'); near(options.pitchOffset, 0, 'default pitch');
  assert(state.settings.normal.height === 9 && state.settings.normal.offset_z === 0, 'reset persisted immediately');
  keys('middle', 'w'); mouseFrame(40, 40); tick(3);
  near(options.offsetZ, 0, 'second held press cannot pan after reset');
  near(options.yawOffset, 0, 'second held press cannot drag after reset');
  near(movement().forwardImpulse, 0, 'reset hold still absorbs camera WASD');
  mouseButton(0); keys(); tick();
  assert(state.playing === owned && state.starts === 1, 'reset keeps native scene');
});
scenario('small click jitter permits double click without rotating', function() {
  reset({ enabled: true, height: 12, yaw_offset: 25, pitch_offset: -10 }); tick();
  mouseButton(1); mouseFrame(2, 2, 40); mouseButton(0);
  near(state.playing.trackingOptions.yawOffset, 25, 'ignore less than 3px total jitter');
  mouseFrame(0, 0, 40); mouseButton(1);
  near(state.settings.normal.yaw_offset, 0, 'jitter tap still permits reset');
  mouseButton(0);
});
scenario('pan and mouse drag do not count as first double-click tap', function() {
  reset({ enabled: true, height: 12 }); tick();
  mouseButton(1); keys('middle', 'w'); tick(); mouseFrame(0, 0, 40); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1);
  near(state.playing.trackingOptions.offsetY, 3, 'pan then click does not reset');
  mouseFrame(20, 0, 40); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1);
  near(state.playing.trackingOptions.yawOffset, 3, 'drag then click does not reset');
  mouseButton(0);
});
scenario('panning against native limit still disqualifies a tap', function() {
  reset({ enabled: true, height: 12, offset_x: 64 }); tick();
  mouseButton(1); keys('middle', 'd'); tick(); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1);
  near(state.playing.trackingOptions.offsetY, 3, 'blocked pan does not trigger reset');
  mouseButton(0);
});
scenario('long middle hold and expired taps cannot reset', function() {
  reset({ enabled: true, height: 12 }); tick();
  mouseButton(1); mouseFrame(0, 0, 260); mouseButton(0);
  mouseFrame(0, 0, 10); mouseButton(1);
  near(state.playing.trackingOptions.offsetY, 3, 'long hold is not a tap');
  mouseFrame(0, 0, 20); mouseButton(0);
  mouseFrame(0, 0, 310); mouseButton(1);
  near(state.playing.trackingOptions.offsetY, 3, 'late second tap does not reset');
  mouseButton(0);
});
scenario('mouse guards preserve menus, unfocused input and foreign cameras', function() {
  reset(); assert(!mouseButton(1), 'camera not started'); tick();
  state.mc.screen = {}; assert(!mouseButton(1), 'screen receives middle click');
  state.mc.screen = null; Client.paused = true; assert(!mouseButton(1), 'paused click');
  Client.paused = false; state.windowActive = false; assert(!mouseButton(1), 'unfocused click');
  state.windowActive = true; state.mouseGrabbed = false;
  assert(!mouseButton(1), 'ungrabbed click'); keys('middle', 'w'); tick();
  near(movement().forwardImpulse, 0.3, 'ungrabbed WASD available'); assert(!scroll(1), 'ungrabbed wheel available');
  state.mouseGrabbed = true; state.playing = { otherScene: true };
  assert(!mouseButton(1) && !mouseButton(0), 'foreign scene click/release');
  mode(false); assert(!mouseButton(1), 'foreign camera ownership still blocks input in modern YH mode');
  command('off'); assert(!mouseButton(1), 'disabled click');
});
scenario('context loss flushes drag and requires a new press', function() {
  var guards = ['menu', 'pause', 'focus', 'ungrab', 'foreign', 'combat-exit', 'off', 'death'];
  for (var i = 0; i < guards.length; i++) {
    reset(); tick(); var owned = state.playing;
    mouseButton(1); mouseFrame(10, 0);
    if (guards[i] === 'menu') state.mc.screen = {};
    else if (guards[i] === 'pause') Client.paused = true;
    else if (guards[i] === 'focus') state.windowActive = false;
    else if (guards[i] === 'ungrab') state.mouseGrabbed = false;
    else if (guards[i] === 'foreign') state.playing = { otherScene: true };
    else if (guards[i] === 'combat-exit') { combatSession(false); tick(); }
    else if (guards[i] === 'off') command('off');
    else state.alive = false;
    mouseFrame(100, 100);
    near(owned.trackingOptions.yawOffset, 1.5, guards[i] + ' stops mouse rotation');
    near(state.settings.normal.yaw_offset, 1.5, guards[i] + ' saves drag');
    state.mc.screen = null; Client.paused = false; state.windowActive = state.mouseGrabbed = state.alive = true;
    if (guards[i] === 'foreign') state.playing = owned;
    else if (guards[i] === 'combat-exit') { combatSession(true); tick(); }
    else if (guards[i] === 'off') command('on');
    mouseFrame(100, 100);
    near(state.playing.trackingOptions.yawOffset, 1.5, guards[i] + ' cannot jump after resume');
    mouseButton(0);
  }
});
scenario('missing release is detected and cannot produce a phantom double click', function() {
  reset({ enabled: true, height: 12 }); tick();
  mouseButton(1); mouseFrame(10, 0); keys(); mouseFrame(30, 0);
  near(state.settings.normal.yaw_offset, 1.5, 'lost release saves previous render');
  mouseFrame(100, 0); mouseButton(1); mouseFrame(10, 0);
  near(state.playing.trackingOptions.yawOffset, 3, 'new press starts from current mouse position');
  near(state.playing.trackingOptions.offsetY, 3, 'new press cannot phantom-reset');
  mouseButton(0);
});
scenario('guarded release cannot leave a tap for double click', function() {
  reset({ enabled: true, height: 12 }); tick();
  mouseButton(1); state.mc.screen = {}; mouseButton(0);
  state.mc.screen = null; mouseFrame(0, 0, 40); mouseButton(1);
  near(state.playing.trackingOptions.offsetY, 3, 'guard loss clears tap history');
  mouseButton(0);
});
scenario('live client reload recovers unsaved native camera angles', function() {
  reset(); tick(); var owned = state.playing;
  mouseButton(1); mouseFrame(20, -30);
  assert(state.writes === 0, 'adjustment still unsaved');
  loadClient(); keys(); tick();
  assert(state.playing === owned && state.starts === 1, 'reload retains scene');
  near(state.settings.normal.yaw_offset, 3, 'recover live yaw');
  near(state.settings.normal.pitch_offset, -4.5, 'recover live pitch');
  mouseFrame(500, 500);
  near(owned.trackingOptions.yawOffset, 3, 'reload clears active gesture');
  mouseButton(1); mouseFrame(10, 0); mouseButton(0);
  near(state.settings.normal.yaw_offset, 4.5, 'startup listener dispatches to reloaded handler');
});
scenario('saved angles migrate, clamp and survive restarting the binding', function() {
  reset({ enabled: true, height: 9, yaw_offset: 35, pitch_offset: -10 }); tick();
  near(state.playing.trackingOptions.yawOffset, 35, 'saved yaw');
  near(state.playing.trackingOptions.pitchOffset, -10, 'saved pitch');
  command('off'); command('on'); loadClient(); tick();
  near(state.playing.trackingOptions.pitchOffset, -10, 'reload cannot turn zero/bounded pitch into NaN');
  reset({ enabled: true, yaw_offset: 999, pitch_offset: 999 }); tick();
  near(state.playing.trackingOptions.yawOffset, 180, 'persisted native yaw maximum');
  assert(isFinite(state.playing.trackingOptions.pitchOffset) && state.playing.trackingOptions.pitchOffset < 30, 'finite persisted pitch maximum');
  reset({ enabled: true, yaw_offset: 'bad', pitch_offset: 'bad' }); tick();
  near(state.playing.trackingOptions.yawOffset, 0, 'invalid yaw default');
  near(state.playing.trackingOptions.pitchOffset, 0, 'invalid pitch default');
});
scenario('smooth camera return rejects new mouse and pan changes', function() {
  reset(); tick(); state.deferStop = true;
  command('off'); command('on'); keys('middle', 'w');
  assert(!mouseButton(1), 'returning scene does not accept new drag');
  tick(); near(state.playing.trackingOptions.offsetZ, 0, 'returning scene cannot pan');
  near(movement().forwardImpulse, 0.3, 'returning scene releases WASD');
});
scenario('render end phase does not apply mouse delta twice', function() {
  reset(); tick(); mouseButton(1);
  state.mouseX += 10;
  state.listeners['net.minecraftforge.event.TickEvent$RenderTickEvent']({ phase: 'END' });
  near(state.playing.trackingOptions.yawOffset, 0, 'skip END render callback');
  mouseFrame(0, 0); near(state.playing.trackingOptions.yawOffset, 1.5, 'apply once at START');
  mouseButton(0);
});
scenario('only held middle wheel consumes scrolling and Tab has category priority', function() {
  reset(); tick(); var options = state.playing.trackingOptions;
  assert(!scroll(1) && !scroll(-1) && !scroll(0), 'ordinary wheel stays available to hotbar');
  keys('tab'); assert(!scroll(1), 'Tab wheel belongs to SKP');
  keys('middle', 'tab'); assert(!scroll(1), 'Tab wins over held middle');
  keys('shift'); assert(!scroll(1), 'Shift does not capture wheel');
  near(options.offsetY, 0, 'unmodified wheel cannot move camera');
  assert(state.writes === 0, 'unmodified wheel does not save settings');
  keys('middle');
  assert(!scroll(0), 'zero delta never captured');
  assert(scroll(1), 'middle and wheel captures up');
  near(options.offsetY, -1, 'one detent lowers one block');
  assert(scroll(-1), 'middle and wheel captures down');
  near(options.offsetY, 0, 'opposite detent restores height');
  keys(); assert(!scroll(1), 'releasing middle immediately restores ordinary wheel');
  near(options.offsetY, 0, 'release does not change camera');
  assert(state.writes === 2, 'only modified detents write settings');
});
scenario('wheel adjustment and height limit never seed a double click reset', function() {
  reset({ enabled: true, height: 20, yaw_offset: 25 }); tick();
  mouseButton(1); scroll(-1); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1);
  near(state.playing.trackingOptions.yawOffset, 25, 'wheel at height limit is not a tap');
  scroll(1); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1);
  near(state.playing.trackingOptions.offsetY, 10, 'height edit then click does not reset');
  mouseButton(0);
  mouseFrame(0, 0, 400); mouseButton(1); keys('middle', 'tab');
  assert(!scroll(1), 'category wheel is not consumed by camera');
  mouseButton(0); mouseFrame(0, 0, 40); mouseButton(1);
  near(state.playing.trackingOptions.yawOffset, 25, 'Tab plus middle wheel is not a reset tap');
  mouseButton(0);
});
scenario('low camera height survives settings load and native scene reload', function() {
  reset({ enabled: true, height: -1.5, yaw_offset: 25, pitch_offset: -10 }); tick();
  near(state.playing.trackingOptions.offsetY, -10.5, 'saved negative height accepted');
  keys('middle'); assert(scroll(1), 'can lower to negative limit');
  near(state.settings.normal.height, -2, 'negative minimum saved');
  loadClient(); tick();
  near(state.playing.trackingOptions.offsetY, -11, 'live negative height recovered');
  mode(false); mode(true);
  near(state.playing.trackingOptions.offsetY, -11, 'negative height retained on new scene');
  near(state.playing.trackingOptions.yawOffset, 25, 'height does not change yaw');
  near(state.playing.trackingOptions.pitchOffset, -10, 'height does not change pitch');
  reset({ enabled: true, height: -999 }); tick();
  near(state.playing.trackingOptions.offsetY, -11, 'out-of-range saved minimum clamped');
});
scenario('manual camera works outside classic and when automatic binding is disabled', function() {
  reset({ enabled: false }); state.classic = false; combatSession(false); tick();
  state.toggles++; tick();
  assert(state.starts === 1 && !state.classic, 'manual entry does not enable classic');
  assert(global.yhFollowCameraIsActive() && !global.yhClassicCameraIsActive(), 'separate camera and classic gates');
  assert(state.playing.trackingOptions.gameplayControls && !state.playing.trackingOptions.barrelRollFollow && !state.playing.trackingOptions.alignToFlight, 'non-gliding uses native input without flight alignment');
  keys('middle', 'd'); tick(); near(state.playing.trackingOptions.offsetX, .15, 'standalone pan');
  keys('middle'); assert(scroll(1), 'standalone height');
  state.toggles++; tick(3); assert(state.playing === null && state.starts === 1, 'manual toggle exits');
});
scenario('manual camera survives classic transitions and client reload', function() {
  reset(); state.classic = false; combatSession(false); tick(); state.toggles++; tick(); var owned = state.playing;
  mode(true); mode(false); assert(state.playing === owned, 'classic exit preserves manual owner');
  loadClient(); tick(); assert(state.playing === owned && global.yhFollowCameraIsActive(), 'reload preserves manual intent');
  state.logout(); assert(!global.yhFollowCameraIsActive(), 'logout clears manual intent');
  state.danmakuSession = false;
  tick(); assert(state.starts === 1, 'next session in modern mode does not auto-start');
});
scenario('manual off suppresses auto-entry until all triggers end', function() {
  reset(); tick(); state.toggles++; tick(4);
  assert(state.playing === null && state.starts === 1, 'automatic binding does not undo manual off');
  loadClient(); tick(3); assert(state.starts === 1, 'suppression survives client reload');
  combatSession(false); tick();
  combatSession(true); tick(); assert(state.starts === 2, 'fresh combat session re-enables automatic camera');
});
scenario('manual camera waits for foreign scenes and handles asynchronous returns', function() {
  reset(); state.classic = false; state.gliding = true; var foreign = {}; state.playing = foreign; tick();
  state.toggles++; tick(); assert(state.playing === foreign && state.stops === 0, 'manual off does not steal foreign camera');
  state.playing = null; tick(); assert(state.starts === 0, 'suppressed auto trigger waits');
  state.toggles++; tick(); assert(state.starts === 1, 'manual on starts when idle');
  state.deferStop = true; state.toggles++; tick(); state.toggles++; tick(3);
  assert(state.starts === 1, 'no duplicate during return');
  state.playing = null; tick(); assert(state.starts === 2 && global.yhFollowCameraIsActive(), 'new manual camera after return');
});
scenario('independent camera survives unavailable YH API', function() {
  reset(); state.classic = false; combatSession(false); tick(); state.toggles++; tick(); var owned = state.playing;
  YHStgClient.isClassicControlEnabled = function() { throw new Error('YH unavailable'); };
  tick(3); assert(state.playing === owned && global.yhFollowCameraIsActive(), 'manual mode has no YH dependency');
  assert(!global.yhClassicCameraIsActive(), 'failed YH cannot authorize spell aim');
  assert(state.errors.length === 1, 'single YH warning'); state.errors = [];
});
var DEFAULT_FLIGHT_PITCH = -Math.atan2(9, 5.5) * 90 / Math.atan2(1, 0);
scenario('flight profiles switch in place without disk writes or scene restart', function() {
  reset(); tick(); var scene = state.playing, options = scene.trackingOptions;
  assert(!options.alignToFlight && !options.barrelRollFollow, 'ground uses authored top-down rig');
  state.gliding = true; tick();
  near(options.offsetX, 1.1, 'flight shoulder offset'); near(options.offsetY, .7 - 9, 'flight height');
  near(options.offsetZ, -1.5, 'flight back distance'); near(options.pitchOffset, DEFAULT_FLIGHT_PITCH, 'cancel authored top-down pitch');
  assert(options.alignToFlight && options.barrelRollFollow && options.pitchFollow === 0, 'native full attitude, no double pitch');
  state.gliding = false; tick();
  near(options.offsetX, 0, 'ground X restored'); near(options.offsetY, 0, 'ground height restored');
  near(options.pitchOffset, 0, 'ground pitch restored');
  assert(!options.alignToFlight && !options.barrelRollFollow, 'leave flight alignment immediately');
  for (var i = 0; i < 30; i++) { state.gliding = !state.gliding; tick(); }
  assert(state.playing === scene && state.starts === 1 && state.stops === 0, 'no restart during profile changes');
  assert(state.writes === 0, 'unedited changes do not save to disk');
});
scenario('legacy single view imports into normal without overriding flight defaults', function() {
  reset({ enabled: true, height: 3, offset_x: -2, offset_z: -4.35, yaw_offset: -3.3, pitch_offset: .3 }); tick();
  near(state.playing.trackingOptions.offsetY, -6, 'old normal height');
  state.gliding = true; tick(); near(state.playing.trackingOptions.pitchOffset, DEFAULT_FLIGHT_PITCH, 'flight is its own default');
  keys('middle'); scroll(-1);
  near(state.settings.normal.height, 3, 'old height saved in normal');
  near(state.settings.normal.offset_x, -2, 'old pan retained'); near(state.settings.normal.yaw_offset, -3.3, 'old angle retained');
  near(state.settings.gliding.height, 1.7, 'flight edit saved separately');
  assert(typeof state.settings.height === 'undefined', 'only new profile schema is written');
});
scenario('separate customized profiles survive edits reload and a fresh session', function() {
  reset({ enabled: true,
    normal: { height: 4, offset_x: 2, offset_z: -3, yaw_offset: 10, pitch_offset: -4 },
    gliding: { height: 1, offset_x: -1, offset_z: 2, yaw_offset: -20, pitch_offset: -50 }
  }); tick(); var scene = state.playing;
  mouseButton(1); mouseFrame(10, 0); mouseButton(0);
  state.gliding = true; tick();
  near(scene.trackingOptions.yawOffset, -20, 'flight custom yaw');
  mouseButton(1); mouseFrame(20, -10); // Deliberately reload with an unsaved edit.
  loadClient(); keys(); tick();
  near(state.settings.gliding.yaw_offset, -17, 'live flight yaw saved under flight');
  near(state.settings.gliding.pitch_offset, -51.5, 'live flight pitch saved under flight');
  near(state.settings.normal.yaw_offset, 11.5, 'normal edit not overwritten');
  state.gliding = false; tick(); near(scene.trackingOptions.offsetY, -5, 'normal height restored');
  near(scene.trackingOptions.yawOffset, 11.5, 'normal yaw restored');
  var saved = clone(state.settings); reset(saved); tick();
  near(state.playing.trackingOptions.yawOffset, 11.5, 'fresh session normal');
  state.gliding = true; tick(); near(state.playing.trackingOptions.yawOffset, -17, 'fresh session flight');
  near(state.playing.trackingOptions.offsetZ, 2, 'fresh session flight pan');
});
scenario('double click resets only the current profile', function() {
  reset({ enabled: true,
    normal: { height: 3, offset_x: 4, yaw_offset: 10 },
    gliding: { height: 2, offset_x: -3, yaw_offset: -20, pitch_offset: -40 }
  }); tick(); state.gliding = true; tick();
  mouseButton(1); mouseFrame(0, 0, 40); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1); mouseButton(0);
  near(state.settings.gliding.height, .7, 'reset flight height');
  near(state.settings.gliding.pitch_offset, DEFAULT_FLIGHT_PITCH, 'reset flight pitch');
  near(state.settings.normal.height, 3, 'flight reset preserves normal');
  state.gliding = false; tick();
  mouseButton(1); mouseFrame(0, 0, 40); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1); mouseButton(0);
  near(state.settings.normal.height, 9, 'reset normal height');
  near(state.settings.normal.yaw_offset, 0, 'reset normal angle');
  near(state.settings.gliding.offset_x, 1.1, 'normal reset preserves flight');
});
scenario('hover flight is distinct from fall flying', function() {
  reset(); Client.player.flying = true; tick();
  assert(!state.playing.trackingOptions.alignToFlight, 'hover alone keeps normal view');
  state.gliding = true; tick(); assert(state.playing.trackingOptions.alignToFlight, 'fall flying selects flight');
  state.gliding = false; tick(); assert(!state.playing.trackingOptions.alignToFlight, 'hover resumes normal');
});
scenario('manual entry while already gliding starts with flight profile before any tick', function() {
  reset({ enabled: false }); state.classic = false; state.gliding = true;
  global.yhFollowCameraToggle();
  assert(state.starts === 1 && state.playing.trackingOptions.alignToFlight, 'first frame uses flight');
  assert(state.playing.trackingOptions.enterStyle === 'cut' && state.playing.trackingOptions.enterDurationMs === 0, 'no untransformed smooth-entry points');
  near(state.playing.trackingOptions.pitchOffset, DEFAULT_FLIGHT_PITCH, 'first frame rear-facing pitch');
});
if (typeof STATE_SERVER_SCRIPT !== 'undefined') {
  scenario('server bridge syncs authoritative YH session changes and client reload requests', function() {
    reset();
    var player = { uuid: 'server-player', sendData: function(channel, data) {
      state.serverPackets.push({ channel: channel, data: JSON.parse(data.json) });
    } };
    var active = false;
    state.serverPackets = [];
    Java = { loadClass: function(name) {
      assert(name === 'dev.xkmc.youkaishomecoming.compat.stg.YHStgApi', 'Only YH session API is queried');
      return { isInDanmakuSession: function(wearer) { assert(wearer === player, 'Use the authoritative ServerPlayer'); return active; } };
    } };
    PlayerEvents = {
      tick: function(fn) { state.serverPlayerTick = fn; },
      loggedIn: function(fn) { state.serverPlayerLogin = fn; },
      loggedOut: function(fn) { state.serverPlayerLogout = fn; }
    };
    ServerEvents = { loaded: function(fn) { state.serverLoaded = fn; } };
    NetworkEvents = { dataReceived: function(channel, fn) {
      assert(channel === 'yh_follow_camera:request', 'Client state handshake channel');
      state.serverRequest = fn;
    } };
    eval(STATE_SERVER_SCRIPT);
    state.serverPlayerLogin({ player: player });
    assert(state.serverPackets.length === 1 && state.serverPackets[0].data.active === false, 'Login receives current inactive state');
    active = true;
    for (var i = 0; i < 5; i++) state.serverPlayerTick({ player: player });
    assert(state.serverPackets.length === 2 && state.serverPackets[1].data.active === true, 'Session entry syncs after bounded polling');
    for (var j = 0; j < 5; j++) state.serverPlayerTick({ player: player });
    assert(state.serverPackets.length === 2, 'Stable session does not spam packets');
    state.serverRequest({ player: player });
    assert(state.serverPackets.length === 3 && state.serverPackets[2].data.active === true, 'Client reload request gets a fresh snapshot');
    active = false;
    for (var k = 0; k < 5; k++) state.serverPlayerTick({ player: player });
    assert(state.serverPackets.length === 4 && state.serverPackets[3].data.active === false, 'Session exit syncs');
    state.serverLoaded({ server: { players: [player] } });
    assert(state.serverPackets.length === 5 && state.serverPackets[4].data.active === false, 'Server reload refreshes online players');
    state.serverPlayerLogout({ player: player });
  });
}
scenario('render observes takeoff before next client tick', function() {
  reset(); tick(); state.gliding = true; mouseFrame(0, 0);
  assert(state.playing.trackingOptions.alignToFlight, 'takeoff observed without gesture or tick');
  state.gliding = false; mouseFrame(0, 0);
  assert(!state.playing.trackingOptions.alignToFlight, 'landing observed before tick');
});
scenario('held mouse and pan cannot spill across profile changes', function() {
  reset(); tick(); mouseButton(1); mouseFrame(10, 0); keys('middle', 'w'); tick();
  state.gliding = true; mouseFrame(100, 100); tick(4);
  near(state.settings.normal.yaw_offset, 1.5, 'outgoing drag flushed');
  near(state.settings.normal.offset_z, -.15, 'outgoing pan flushed');
  near(state.playing.trackingOptions.offsetZ, -1.5, 'held pan cannot edit flight');
  near(state.playing.trackingOptions.yawOffset, 0, 'held drag cannot edit flight');
  assert(!scroll(1), 'held wheel cannot spill into the new profile');
  near(state.playing.trackingOptions.offsetY, .7 - 9, 'flight height remains unchanged until a new press');
  mouseButton(0); mouseButton(1); mouseFrame(10, 0); mouseButton(0);
  near(state.settings.gliding.yaw_offset, 1.5, 'new press edits flight');
  state.gliding = false; tick(); near(state.playing.trackingOptions.yawOffset, 1.5, 'normal edit still present');
});
scenario('first tap in one profile cannot reset the other profile', function() {
  reset({ enabled: true, gliding: { height: 2, yaw_offset: 15 } }); tick();
  mouseButton(1); mouseFrame(0, 0, 40); mouseButton(0);
  state.gliding = true; mouseFrame(0, 0, 40); mouseButton(1); mouseButton(0);
  near(state.playing.trackingOptions.offsetY, -7, 'no cross-profile reset');
  near(state.playing.trackingOptions.yawOffset, 15, 'no cross-profile angle reset');
});
scenario('profile changes do not mutate foreign or exiting scenes', function() {
  reset(); tick(); var owned = state.playing; var foreign = { trackingOptions: { sentinel: 1 } };
  state.playing = foreign; state.gliding = true; mouseFrame(0, 0); tick();
  assert(Object.keys(foreign.trackingOptions).length === 1 && foreign.trackingOptions.sentinel === 1, 'foreign scene unchanged');
  assert(!owned.trackingOptions.alignToFlight, 'inactive owned scene unchanged');
  state.playing = null; tick(); assert(state.playing.trackingOptions.alignToFlight, 'owned restart uses selected flight');
  state.deferStop = true; command('off'); var options = state.playing.trackingOptions;
  state.gliding = false; mouseFrame(0, 0); tick();
  assert(options.alignToFlight, 'exit animation keeps outgoing options');
});
scenario('profile changes while disabled do not start a camera', function() {
  reset({ enabled: false }); state.gliding = true; tick(); state.gliding = false; tick();
  assert(state.starts === 0 && state.writes === 0, 'state selection has no start or save side effect');
  command('on'); assert(!state.playing.trackingOptions.alignToFlight, 'later entry uses current state');
});
scenario('old live session upgrades into normal and keeps independent flight defaults', function() {
  reset({ enabled: true, height: 3 }); tick();
  delete global.yhFollowCameraSession.cameraProfile;
  state.playing.trackingOptions.yawOffset = 25;
  loadClient(); tick();
  near(state.settings.normal.yaw_offset, 25, 'old live normal edit recovered');
  state.gliding = true; tick(); near(state.playing.trackingOptions.yawOffset, 0, 'old session does not overwrite flight');
});
scenario('fast rotation filter is opt in only for the gliding profile without positional damping', function() {
  reset(); tick(); var scene = state.playing, options = scene.trackingOptions;
  near(options.dampingMs, 0, 'player position follows immediately');
  near(options.flightRotationDampingMs, 0, 'ordinary profile has no flight filter');
  state.gliding = true; tick();
  near(options.flightRotationDampingMs, 120, 'flight recovery default');
  near(options.flightRotationTriggerSpeed, 360, 'fast input threshold');
  near(options.flightRotationMaxSpeed, 180, 'camera angular speed limit');
  near(options.dampingMs, 0, 'no position damping in flight either');
  state.gliding = false; tick(); near(options.flightRotationDampingMs, 0, 'landing disables filter');
  assert(state.playing === scene && state.starts === 1 && state.writes === 0, 'profile switch reuses native scene without disk writes');
});
scenario('custom flight filter parameters survive edits reload and view resets', function() {
  reset({ flight_rotation: { damping_ms: 200, trigger_degrees_per_second: 450, max_degrees_per_second: 150 },
    normal: { height: 14, yaw_offset: 20 }, gliding: { height: -1, offset_x: 3 } });
  state.gliding = true; tick();
  near(state.playing.trackingOptions.flightRotationDampingMs, 200, 'custom damping');
  near(state.playing.trackingOptions.offsetY, -10, 'authored gliding view unchanged');
  keys('middle'); scroll(1); keys(); tick();
  near(state.settings.flight_rotation.max_degrees_per_second, 150, 'filter saved along with view edit');
  loadClient(); tick();
  near(state.playing.trackingOptions.flightRotationTriggerSpeed, 450, 'live scene reload reapplies custom threshold');
  mouseButton(1); mouseFrame(0, 0, 40); mouseButton(0);
  mouseFrame(0, 0, 40); mouseButton(1); mouseButton(0);
  near(state.settings.flight_rotation.damping_ms, 200, 'view reset does not reset filter preference');
  near(state.settings.normal.height, 14, 'normal custom view preserved');
});
scenario('flight filter can be disabled and out of range settings are bounded', function() {
  reset({ flight_rotation: { damping_ms: 0 } }); state.gliding = true; tick();
  near(state.playing.trackingOptions.flightRotationDampingMs, 0, 'explicit zero keeps direct attitude');
  reset({ flight_rotation: { damping_ms: 9000, trigger_degrees_per_second: -1, max_degrees_per_second: 20000 } });
  state.gliding = true; tick();
  near(state.playing.trackingOptions.flightRotationDampingMs, 5000, 'damping bounded');
  near(state.playing.trackingOptions.flightRotationTriggerSpeed, 1, 'threshold bounded');
  near(state.playing.trackingOptions.flightRotationMaxSpeed, 10000, 'speed bounded');
});
scenario('old native flight API reports restart requirement before starting a scene', function() {
  reset(); state.missingFlightFilter = true; tick();
  assert(state.starts === 0 && state.errors.some(function(line) { return String(line).indexOf('0.2.4+') >= 0; }), 'Require matching explicit API');
  state.errors = [];
});
scenario('block collision remains enabled for both profiles and live reload without changing authored settings', function() {
  reset({ normal: { height: 19, offset_x: .53, yaw_offset: 4.5 }, gliding: { height: .7, offset_x: 1.1, pitch_offset: -54.6 } });
  tick(); var scene = state.playing;
  assert(scene.trackingOptions.blockCollision === true, 'ordinary view opts in');
  assert(scene.trackingOptions.hidePlayerWhenClose === true, 'ordinary view opts in to near body hiding');
  near(scene.trackingOptions.offsetY, 10, 'ordinary height retained');
  state.gliding = true; tick();
  assert(scene.trackingOptions.blockCollision === true, 'flight view opts in');
  assert(scene.trackingOptions.hidePlayerWhenClose === false, 'gliding retains third-person body visibility');
  near(scene.trackingOptions.pitchOffset, -54.6, 'flight angle retained');
  assert(state.writes === 0, 'profile switches do not write settings');
  scene.trackingOptions.blockCollision = false;
  scene.trackingOptions.hidePlayerWhenClose = false;
  loadClient(); tick();
  assert(scene.trackingOptions.blockCollision === true && state.playing === scene, 'reload updates the owned scene');
  assert(scene.trackingOptions.hidePlayerWhenClose === false, 'reload preserves gliding body visibility');
  var writesAfterReload = state.writes;
  state.gliding = false; tick();
  assert(scene.trackingOptions.blockCollision === true && state.starts === 1 && state.writes === writesAfterReload, 'no restart or extra settings writes');
  near(scene.trackingOptions.yawOffset, 4.5, 'ordinary framing restored');
  assert(scene.trackingOptions.hidePlayerWhenClose === true, 'landing retains near body hiding');
});
scenario('block collision requires the explicit native API before starting a scene', function() {
  reset(); state.missingBlockCollision = true; tick();
  assert(state.starts === 0 && state.errors.some(function(line) { return String(line).indexOf('0.2.5+') >= 0; }), 'matching collision API required');
  state.errors = [];
});
scenario('near body visibility requires the amended 0.2.5 native API', function() {
  reset(); state.missingNearVisibility = true; tick();
  assert(state.starts === 0 && state.errors.some(function(line) { return String(line).indexOf('近身隐藏') >= 0; }), 'matching amended API required');
  state.errors = [];
});
scenario('combat chase and overhead select distinct camera profiles independently of the keyboard layout', function() {
  reset(); state.classic = false;
  state.combatCameraPreset = 'youkaishomecoming:chase'; tick();
  var scene = state.playing;
  assert(scene !== null && scene.trackingOptions.offsetY < -7, 'chase uses a low trailing camera');
  state.combatCameraPreset = 'youkaishomecoming:overhead'; tick();
  assert(state.playing === scene && scene.trackingOptions.offsetY === 0, 'overhead reuses the owned scene');
  state.combatCameraPreset = null; state.gliding = true; tick();
  assert(scene.trackingOptions.alignToFlight === true, 'gliding retains its own camera profile');
});
scenario('combat first person waits for foreign camera and restores the previous perspective on release', function() {
  reset(); state.classic = false;
  state.playing = { external: true };
  state.combatMouseMode = 'vertical';
  state.combatCameraPreset = 'youkaishomecoming:first_person'; tick();
  assert(state.stops === 0 && state.cameraType === 'third-person', 'foreign scene retains camera ownership');
  state.playing = null; tick();
  assert(state.cameraType === 'first-person', 'first person applies after the scene releases');
  state.combatMouseMode = 'off'; tick();
  assert(state.cameraType === 'third-person', 'selecting default restores the previous view');
});
scenario('default view cuts the owned camera without forcing a perspective', function() {
  reset();
  state.combatCameraPreset = 'youkaishomecoming:overhead'; tick();
  var owned = state.playing;
  state.deferStop = true;
  state.combatMouseMode = 'vertical';
  state.combatCameraPreset = 'youkaishomecoming:first_person'; tick();
  assert(state.playing === owned && owned.trackingOptions.exitStyle === 'smooth', 'vertical preset retains the transition');
  state.combatMouseMode = 'off'; tick();
  assert(state.playing === null && owned.trackingOptions.exitStyle === 'cut' && state.cameraTypes.length === 0,
    'default view immediately releases the owned scene without writing a camera type');
  state.cameraType = 'third-person-front'; tick(3);
  assert(state.playing === null && state.cameraType === 'third-person-front' && state.cameraTypes.length === 0,
    'default leaves subsequent vanilla perspective changes alone');
});
scenario('default view leaves a foreign camera in control', function() {
  reset();
  var foreign = { external: true };
  state.playing = foreign;
  state.combatMouseMode = 'off';
  state.combatCameraPreset = 'youkaishomecoming:first_person'; tick();
  assert(state.playing === foreign && state.stops === 0 && state.cameraTypes.length === 0,
    'default neither stops the foreign scene nor takes over its perspective');
});
var TEST_RESULT = scenarioCount + ' camera script scenarios passed';
