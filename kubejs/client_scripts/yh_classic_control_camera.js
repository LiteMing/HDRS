// Independent CMDCam follow camera: glide and YH danmaku sessions can start it automatically.
// Shift+F5 toggles the owned camera; /yhstg classiccam on|off controls automatic triggers.
// Hold middle mouse + WASD to pan; hold and drag to look; double-click to reset.
// Hold middle mouse + wheel to change height; Tab + wheel belongs to SKP categories.
// Non-gliding and gliding views keep separate editable settings.
(() => {
  let cameraConsole = (typeof console !== 'undefined' && console) ? console : {
    info: function () {},
    warn: function () {},
    error: function () {}
  };
  try {
    cameraConsole = Java.loadClass('dev.latvian.mods.kubejs.script.ScriptType').CLIENT.console;
  } catch (ignored) {
    // A restricted class filter must not prevent camera control.
  }
  function cameraLog(level, message) {
    try {
      if (level === 'error') cameraConsole.error(message);
      else if (level === 'warn') cameraConsole.warn(message);
      else cameraConsole.info(message);
    } catch (ignored) {
      // Logging is best-effort; camera control must still complete.
    }
  }
  const SCENE_KEY = 'yhClassicControlCameraScene';
  const SESSION_KEY = 'yhFollowCameraSession';
  let session = global[SESSION_KEY];
  if (!session) {
    session = { manual: false, autoSuppressed: false };
    global[SESSION_KEY] = session;
  }
  const SETTINGS_PATH = 'kubejs/config/yh_classic_control_camera.json';
  const SCENE_DURATION_MS = 86400000;
  const ENTER_DURATION_MS = 0;
  const EXIT_DURATION_MS = 450;
  const FOLLOW_DAMPING_MS = 0.0; // Adopt the player's current pose without follow lag.
  const BASE_HEIGHT = 9.0;
  const BASE_DISTANCE = 5.5;
  const BASE_PITCH = Math.atan2(BASE_HEIGHT, BASE_DISTANCE) * 90.0 / Math.atan2(1.0, 0.0);
  const PROFILE_DEFAULTS = {
    normal: { height: BASE_HEIGHT, offset_x: 0.0, offset_z: 0.0, yaw_offset: 0.0, pitch_offset: 0.0 },
    gliding: { height: 0.7, offset_x: 1.1, offset_z: -1.5, yaw_offset: 0.0, pitch_offset: -BASE_PITCH },
    chase: { height: 0.9, offset_x: 0.0, offset_z: -1.5, yaw_offset: 0.0, pitch_offset: 6.0 - BASE_PITCH }
  };
  const MIN_HEIGHT = -2.0; // Relative to the body anchor; permits a low camera.
  const MAX_HEIGHT = 20.0;
  const HEIGHT_STEP = 1.0;
  const PAN_SPEED = 3.0; // Blocks per second, at 20 client ticks per second.
  const PAN_LIMIT = 64.0; // CMDCam's supported local offset range.
  const DOUBLE_CLICK_MS = 300;
  const CLICK_MAX_MS = 250;
  const DRAG_THRESHOLD = 3.0; // Ignore click jitter, measured in raw window pixels.
  const MIN_PITCH_OFFSET = -90.0; // Native TrackingOptions limit.
  // Installed Rhino exposes atan2 but not Math.PI.
  const MAX_PITCH_OFFSET = 85.0 - BASE_PITCH;
  const SCENE_JSON = JSON.stringify({
    format_version: 1,
    duration_ms: SCENE_DURATION_MS,
    coordinate_space: 'target_body',
    anchor: { height_factor: 0.55 },
    interpolation: 'linear',
    mode: 'tracking',
    loop: 0,
    smooth_start: false,
    distance_based_timing: false,
    pitch_mode: 'FIX_KEEP_DIRECTION',
    hide_gui: false,
    keyframes: [
      {
        time_ms: 0,
        position: { x: 0.0, y: BASE_HEIGHT, z: BASE_DISTANCE },
        look_at: { x: 0.0, y: 0.0, z: 0.0 },
        roll: 0.0,
        fov: 70.0
      },
      {
        time_ms: SCENE_DURATION_MS,
        position: { x: 0.0, y: BASE_HEIGHT, z: BASE_DISTANCE },
        look_at: { x: 0.0, y: 0.0, z: 0.0 },
        roll: 0.0,
        fov: 70.0
      }
    ]
  });

  let cmdCamClient = null;
  let cameraSceneDefinition = null;
  let trackingOptions = null;
  let minecraft = null;
  let javaObjects = null;
  let javaUuid = null;
  let transitionStyle = null;
  let inputConstants = null;
  let glfw = null;
  let fadeController = null;
  let followInput = null;
  let apisReady = false;
  let apiFailureLogged = false;

  let classicWanted = false;
  let modeFailureLogged = false;
  let danmakuSession = false;
  let danmakuSessionSynced = false;
  let danmakuSessionUuid = null;
  let danmakuRequestTicks = 0;
  let automaticDemand = false;
  let activeScene = null;
  let bindingEnabled = true;
  let flightRotationSettings = { damping_ms: 120, trigger_degrees_per_second: 360, max_degrees_per_second: 180 };
  let combatCameraPreset = null;
  let cameraType = null;
  let supportsCombatCameraPresets = true;
  let profileName = String(session.cameraProfile);
  if (profileName !== 'gliding' && profileName !== 'chase') profileName = 'normal';
  let cameraProfiles = {
    normal: readProfile(null, PROFILE_DEFAULTS.normal),
    gliding: readProfile(null, PROFILE_DEFAULTS.gliding),
    chase: readProfile(null, PROFILE_DEFAULTS.chase)
  };
  let cameraHeight = BASE_HEIGHT;
  let cameraOffsetX = 0.0;
  let cameraOffsetZ = 0.0;
  let cameraYawOffset = 0.0;
  let cameraPitchOffset = 0.0;
  let middleHeld = false;
  let middleDragged = false;
  let middleReset = false;
  let middleProfileBlocked = false;
  let middlePressAt = 0;
  let lastMiddleClickAt = -1;
  let mouseStartX = 0.0;
  let mouseStartY = 0.0;
  let mouseLastX = 0.0;
  let mouseLastY = 0.0;
  let settingsDirty = false;
  let settingsSaveFailureLogged = false;
  let startRetryTicks = 0;
  let startFailureLogged = false;
  let syncTicks = 0;
  let syncPolls = 0;
  let syncEvents = 0;
  let lastObservedMode = null;
  let lastTickGate = 'not-ticked';
  let stopRequestedScene = null;

  loadSettings();
  loadProfileValues();

  try {
    if (global.hasOwnProperty(SCENE_KEY)) activeScene = global[SCENE_KEY];
    if (activeScene !== null) {
      // Recover even an adjustment that was still being held during a reload.
      var previousOptions = activeScene.trackingOptions;
      cameraOffsetX = numberSetting(previousOptions.offsetX, cameraOffsetX, -PAN_LIMIT, PAN_LIMIT);
      cameraOffsetZ = numberSetting(previousOptions.offsetZ, cameraOffsetZ, -PAN_LIMIT, PAN_LIMIT);
      cameraHeight = numberSetting(
        BASE_HEIGHT + numberSetting(previousOptions.offsetY, cameraHeight - BASE_HEIGHT, -PAN_LIMIT, PAN_LIMIT),
        cameraHeight, MIN_HEIGHT, MAX_HEIGHT
      );
      cameraYawOffset = numberSetting(previousOptions.yawOffset, cameraYawOffset, -180.0, 180.0);
      cameraPitchOffset = numberSetting(previousOptions.pitchOffset, cameraPitchOffset, MIN_PITCH_OFFSET, MAX_PITCH_OFFSET);
      previousOptions.dampingMs = FOLLOW_DAMPING_MS; // Also update the running scene on client reload.
      previousOptions.gameplayControls = true;
      previousOptions.barrelRollFollow = profileName === 'gliding';
      previousOptions.alignToFlight = profileName === 'gliding';
      previousOptions.hidePlayerWhenClose = profileName !== 'gliding';
      settingsDirty = true;
    }
  } catch (error) {
    // Older revisions stored null here, which this Rhino version cannot unwrap.
    activeScene = null;
    delete global[SCENE_KEY];
  }

  function numberSetting(value, fallback, minimum, maximum) {
    if (value === null || typeof value === 'undefined') return fallback;
    var number = Number(value);
    return isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : fallback;
  }

  function loadSettings() {
    try {
      var saved = JsonIO.read(SETTINGS_PATH);
      if (!saved) return;
      // JsonIO returns a Java Map; its booleans can be boxed objects in Rhino.
      var savedEnabled = String(saved.enabled);
      if (savedEnabled === 'true' || savedEnabled === 'false') bindingEnabled = savedEnabled === 'true';
      var rotation = saved.flight_rotation || {};
      flightRotationSettings = {
        damping_ms: numberSetting(rotation.damping_ms, 120, 0, 5000),
        trigger_degrees_per_second: numberSetting(rotation.trigger_degrees_per_second, 360, 1, 10000),
        max_degrees_per_second: numberSetting(rotation.max_degrees_per_second, 180, 1, 10000)
      };
      // Import an existing single view into the overhead profile.
      var singleView = !saved.normal && !saved.gliding;
      cameraProfiles.normal = readProfile(singleView ? saved : saved.normal, PROFILE_DEFAULTS.normal);
      cameraProfiles.gliding = readProfile(saved.gliding, PROFILE_DEFAULTS.gliding);
      cameraProfiles.chase = readProfile(saved.chase, PROFILE_DEFAULTS.chase);
    } catch (error) {
      cameraLog('warn', `[YH Classic Camera] Could not read camera settings: ${error}`);
    }
  }

  function readProfile(saved, defaults) {
    saved = saved || {};
    return {
      height: numberSetting(saved.height, defaults.height, MIN_HEIGHT, MAX_HEIGHT),
      offset_x: numberSetting(saved.offset_x, defaults.offset_x, -PAN_LIMIT, PAN_LIMIT),
      offset_z: numberSetting(saved.offset_z, defaults.offset_z, -PAN_LIMIT, PAN_LIMIT),
      yaw_offset: numberSetting(saved.yaw_offset, defaults.yaw_offset, -180.0, 180.0),
      pitch_offset: numberSetting(saved.pitch_offset, defaults.pitch_offset, MIN_PITCH_OFFSET, MAX_PITCH_OFFSET)
    };
  }

  function captureProfileValues() {
    cameraProfiles[profileName] = {
      height: cameraHeight, offset_x: cameraOffsetX, offset_z: cameraOffsetZ,
      yaw_offset: cameraYawOffset, pitch_offset: cameraPitchOffset
    };
  }

  function loadProfileValues() {
    var profile = cameraProfiles[profileName];
    cameraHeight = profile.height;
    cameraOffsetX = profile.offset_x;
    cameraOffsetZ = profile.offset_z;
    cameraYawOffset = profile.yaw_offset;
    cameraPitchOffset = profile.pitch_offset;
  }

  function applyProfileOptions(options) {
    options.offsetX = cameraOffsetX;
    options.offsetY = cameraHeight - BASE_HEIGHT;
    options.offsetZ = cameraOffsetZ;
    options.yawOffset = cameraYawOffset;
    options.pitchOffset = cameraPitchOffset;
    options.pitchFollow = 0.0;
    options.barrelRollFollow = profileName === 'gliding';
    options.alignToFlight = profileName === 'gliding';
    options.blockCollision = true;
    options.hidePlayerWhenClose = profileName !== 'gliding';
    applyFlightRotationOptions(options);
  }

  function applyFlightRotationOptions(options) {
    options.flightRotationDampingMs = profileName === 'gliding' ? flightRotationSettings.damping_ms : 0;
    options.flightRotationTriggerSpeed = flightRotationSettings.trigger_degrees_per_second;
    options.flightRotationMaxSpeed = flightRotationSettings.max_degrees_per_second;
  }

  function syncCameraProfile(player) {
    if (!player || !player.isAlive()) return;
    var next = player.isFallFlying() ? 'gliding' : combatCameraPreset === 'chase' ? 'chase' : 'normal';
    if (next === profileName) return;
    // Finish/save the old gesture before loading the other view. A held button
    // must be pressed again, so a drag/double-click never spills between profiles.
    clearMiddleGesture();
    if (minecraft) {
      var window = minecraft.getInstance().getWindow().getWindow();
      middleProfileBlocked = glfw.glfwGetMouseButton(window, glfw.GLFW_MOUSE_BUTTON_MIDDLE) === glfw.GLFW_PRESS;
    }
    captureProfileValues();
    profileName = next;
    session.cameraProfile = next;
    loadProfileValues();
    if (isOwnedScenePlaying() && stopRequestedScene === null) {
      applyProfileOptions(activeScene.trackingOptions);
    }
  }

  function saveSettings() {
    if (!settingsDirty) return true;
    // Save once after an adjustment, not on every tick while a key is held.
    settingsDirty = false;
    try {
      captureProfileValues();
      JsonIO.write(SETTINGS_PATH, {
        enabled: bindingEnabled,
        flight_rotation: flightRotationSettings,
        normal: cameraProfiles.normal,
        gliding: cameraProfiles.gliding,
        chase: cameraProfiles.chase
      });
      settingsSaveFailureLogged = false;
      return true;
    } catch (error) {
      if (!settingsSaveFailureLogged) {
        cameraLog('error', `[YH Classic Camera] Could not save camera settings: ${error}`);
        settingsSaveFailureLogged = true;
      }
      return false;
    }
  }

  function loadApis() {
    if (apisReady) return true;
    try {
      cmdCamClient = Java.loadClass('team.creative.cmdcam.client.CMDCamClient');
      cameraSceneDefinition = Java.loadClass(
        'team.creative.cmdcam.common.scene.definition.CameraSceneDefinition'
      );
      trackingOptions = Java.loadClass(
        'team.creative.cmdcam.common.scene.tracking.TrackingOptions'
      );
      if (typeof (new trackingOptions('tracking')).flightRotationDampingMs === 'undefined') {
        throw new Error('飞行镜头滤波需要 CMDCam 0.2.4+，更新模组后请完整重启客户端');
      }
      if (typeof (new trackingOptions('tracking')).blockCollision === 'undefined') {
        throw new Error('镜头方块避让需要 CMDCam 0.2.5+，更新模组后请完整重启客户端');
      }
      if (typeof (new trackingOptions('tracking')).hidePlayerWhenClose === 'undefined') {
        throw new Error('近身隐藏需要 CMDCam 0.2.5 的最新修订，更新模组后请完整重启客户端');
      }
      minecraft = Java.loadClass('net.minecraft.client.Minecraft');
      javaObjects = Java.loadClass('java.util.Objects');
      javaUuid = Java.loadClass('java.util.UUID');
      transitionStyle = Java.loadClass(
        'team.creative.cmdcam.common.scene.tracking.CamTransitionStyle'
      );
      inputConstants = Java.loadClass('com.mojang.blaze3d.platform.InputConstants');
      glfw = Java.loadClass('org.lwjgl.glfw.GLFW');
      fadeController = Java.loadClass('team.creative.cmdcam.client.CamFadeController');
      followInput = Java.loadClass('team.creative.cmdcam.client.FollowCameraInput');
      if (activeScene !== null && javaObjects.equals(cmdCamClient.getScene(), activeScene)) {
        activeScene.trackingOptions.blockCollision = true;
        activeScene.trackingOptions.hidePlayerWhenClose = profileName !== 'gliding';
        applyFlightRotationOptions(activeScene.trackingOptions);
      }
      apisReady = true;
      return true;
    } catch (error) {
      if (!apiFailureLogged) {
        cameraLog('error', `[YH Classic Camera] CMDCam API unavailable: ${error}`);
        apiFailureLogged = true;
      }
      return false;
    }
  }

  function isOwnedScenePlaying() {
    if (!apisReady || !cmdCamClient.isPlaying()) return false;
    var currentScene = cmdCamClient.getScene();
    if (activeScene !== null) {
      return javaObjects.equals(currentScene, activeScene);
    }
    return false;
  }

  // Read-only integration gate; an exiting or foreign camera is not gameplay.
  function isClassicCameraActive() {
    if (!isFollowCameraActive() || modeFailureLogged) return false;
    try {
      return String(YHStgClient.isClassicControlEnabled()) === 'true' && isOwnedScenePlaying();
    } catch (ignored) {
      return false;
    }
  }

  function cameraWanted() {
    return combatCameraPreset !== 'first_person' && combatCameraPreset !== 'default'
      && !!(session.manual || automaticDemand && (bindingEnabled || combatCameraPreset) && !session.autoSuppressed);
  }

  function hasDanmakuSession(player) {
    return danmakuSessionSynced && danmakuSession
      && danmakuSessionUuid === String(player.uuid);
  }

  function syncAutomaticDemand(player, currentClassic) {
    var next = !!player && (player.isFallFlying() || (combatCameraPreset !== null
      ? combatCameraPreset !== 'first_person' && combatCameraPreset !== 'default'
      : currentClassic === true && hasDanmakuSession(player)));
    if (automaticDemand && !next) session.autoSuppressed = false;
    automaticDemand = next;
  }

  function readCombatCameraPreset() {
    if (!supportsCombatCameraPresets) return null;
    try {
      var id = String(YHStgClient.getCombatFlightCameraPreset());
      if (id === 'youkaishomecoming:first_person') {
        // The wheel center shares this ID with the vertical mouse-movement preset.
        return String(YHStgClient.getCombatFlightMouseMode()) === 'off' ? 'default' : 'first_person';
      }
      if (id === 'youkaishomecoming:overhead') return 'overhead';
      if (id === 'youkaishomecoming:chase') return 'chase';
    } catch (ignored) {
      supportsCombatCameraPresets = false;
    }
    return null;
  }

  function syncFirstPerson(requested) {
    if (isCameraBusy()) return;
    var options = minecraft.getInstance().options;
    if (requested) {
      if (cameraType === null) cameraType = Java.loadClass('net.minecraft.client.CameraType');
      if (session.flightPerspective == null) {
        session.flightPerspective = options.getCameraType();
        options.setCameraType(cameraType.FIRST_PERSON);
      }
    } else if (session.flightPerspective != null) {
      options.setCameraType(session.flightPerspective);
      delete session.flightPerspective;
    }
  }

  function isFollowCameraActive() {
    return apisReady && cameraWanted() && stopRequestedScene === null && isOwnedScenePlaying();
  }

  function toggleFollowCamera() {
    if (!loadApis() || !Client.player || !Client.player.isAlive()) return false;
    if (cameraWanted()) {
      session.manual = false;
      session.autoSuppressed = automaticDemand;
      clearMiddleGesture();
      stopOwnedScene();
    } else {
      session.manual = true;
      session.autoSuppressed = false;
      startRetryTicks = 0;
      if (!isCameraBusy()) startClassicScene(Client.player);
    }
    return true;
  }

  function isCameraBusy() {
    return cmdCamClient.isPlaying() || cmdCamClient.hasPendingTrackingStart() || fadeController.isActive();
  }

  function readClassicMode() {
    try {
      var result = YHStgClient.isClassicControlEnabled();
      modeFailureLogged = false;
      var classic = String(result) === 'true';
      if (lastObservedMode !== classic) {
        cameraLog('info', '[YH Classic Camera] YH state=' + (classic ? 'classic' : 'modern')
          + ' binding=' + bindingEnabled + ' ticks=' + syncTicks + ' events=' + syncEvents);
        lastObservedMode = classic;
      }
      return classic;
    } catch (error) {
      if (!modeFailureLogged) {
        cameraLog('error', `[YH Follow Camera] Cannot read YH control mode; classic-only integration is unavailable: ${error}`);
        modeFailureLogged = true;
      }
      return null;
    }
  }

  function stopOwnedScene(immediate) {
    if (isOwnedScenePlaying()) {
      if (immediate) activeScene.trackingOptions.exitStyle = transitionStyle.CUT;
      if (!javaObjects.equals(stopRequestedScene, activeScene)) {
        stopRequestedScene = activeScene;
        cameraLog('info', '[YH Follow Camera] Requesting owned camera stop; YH=' + classicWanted
          + ' auto=' + bindingEnabled + ' trigger=' + automaticDemand);
      }
      cmdCamClient.stop();
    }
    // A stop can take several frames. A pending start is not exposed by identity
    // in CMDCam 0.2.0: retain the reference and stop it when it becomes playing.
    // Never cancel an unidentified pending camera belonging to another caller.
    if (isOwnedScenePlaying() || cmdCamClient.hasPendingTrackingStart()) return;
    if (stopRequestedScene !== null) {
      cameraLog('info', '[YH Classic Camera] Owned camera released');
      stopRequestedScene = null;
    }
    activeScene = null;
    delete global[SCENE_KEY];
  }

  function handleCameraScroll(scrollDelta) {
    if (minecraft) syncCameraProfile(minecraft.getInstance().player);
    if (scrollDelta === 0 || !canAdjustCamera()) return false;
    var window = minecraft.getInstance().getWindow().getWindow();
    if (glfw.glfwGetMouseButton(window, glfw.GLFW_MOUSE_BUTTON_MIDDLE) !== glfw.GLFW_PRESS) return false;
    middleDragged = true; // A wheel gesture, even at the height limit, is not a reset tap.
    lastMiddleClickAt = -1;
    // Tab wins even when both modifiers are held, independent of listener order.
    if (inputConstants.isKeyDown(window, glfw.GLFW_KEY_TAB) || middleProfileBlocked) return false;

    cameraHeight = Math.max(
      MIN_HEIGHT,
      Math.min(MAX_HEIGHT, cameraHeight - Math.sign(scrollDelta) * HEIGHT_STEP)
    );
    activeScene.trackingOptions.offsetY = cameraHeight - BASE_HEIGHT;
    settingsDirty = true;
    saveSettings();
    return true;
  }

  function canAdjustCamera() {
    return adjustmentBlockReason() === null;
  }

  function adjustmentBlockReason() {
    if (!cameraWanted()) return '自动触发未满足或镜头未手动开启（Shift+F5）';
    if (stopRequestedScene !== null) return '跟随镜头正在退出';
    if (Client.paused) return '游戏已暂停';
    if (!loadApis()) return 'CMDCam 接口不可用';
    if (!isOwnedScenePlaying()) {
      if (cmdCamClient.hasPendingTrackingStart()) return '镜头正在等待目标';
      if (isCameraBusy()) return '其他镜头正在占用相机';
      return '经典镜头尚未启动';
    }
    var client = minecraft.getInstance();
    if (client.player === null || !client.player.isAlive()) return '玩家不可用';
    if (client.screen !== null) return '请关闭聊天栏或菜单后操作';
    if (!client.isWindowActive()) return '游戏窗口未激活';
    if (!client.mouseHandler.isMouseGrabbed()) return '鼠标未捕获';
    return null;
  }

  function getPanInput() {
    if (!canAdjustCamera()) return null;
    var window = minecraft.getInstance().getWindow().getWindow();
    if (middleProfileBlocked) {
      if (glfw.glfwGetMouseButton(window, glfw.GLFW_MOUSE_BUTTON_MIDDLE) !== glfw.GLFW_PRESS) middleProfileBlocked = false;
      return null;
    }
    if (glfw.glfwGetMouseButton(window, glfw.GLFW_MOUSE_BUTTON_MIDDLE) !== glfw.GLFW_PRESS) return null;
    var forward = inputConstants.isKeyDown(window, glfw.GLFW_KEY_W);
    var backward = inputConstants.isKeyDown(window, glfw.GLFW_KEY_S);
    var left = inputConstants.isKeyDown(window, glfw.GLFW_KEY_A);
    var right = inputConstants.isKeyDown(window, glfw.GLFW_KEY_D);
    if (!forward && !backward && !left && !right) return null;
    return { x: (right ? 1 : 0) - (left ? 1 : 0), z: (backward ? 1 : 0) - (forward ? 1 : 0) };
  }

  function updateCameraPan() {
    if (middleReset) return; // Keep absorbing WASD until the reset click is released.
    var pan = getPanInput();
    if (pan === null || (pan.x === 0 && pan.z === 0)) {
      // A mouse-only drag may still be changing the camera this frame.
      if (!middleHeld) saveSettings();
      return;
    }
    var step = PAN_SPEED / 20.0 / Math.sqrt(pan.x * pan.x + pan.z * pan.z);
    middleDragged = true; // Even a pan at the limit is not a double-click tap.
    var nextX = Math.max(-PAN_LIMIT, Math.min(PAN_LIMIT, cameraOffsetX + pan.x * step));
    var nextZ = Math.max(-PAN_LIMIT, Math.min(PAN_LIMIT, cameraOffsetZ + pan.z * step));
    if (nextX === cameraOffsetX && nextZ === cameraOffsetZ) return;
    cameraOffsetX = nextX;
    cameraOffsetZ = nextZ;
    activeScene.trackingOptions.offsetX = cameraOffsetX;
    activeScene.trackingOptions.offsetZ = cameraOffsetZ;
    settingsDirty = true;
  }

  function clearMiddleGesture() {
    middleHeld = false;
    middleDragged = false;
    middleReset = false;
    lastMiddleClickAt = -1;
    saveSettings();
  }

  function resetCameraView() {
    cameraProfiles[profileName] = readProfile(null, PROFILE_DEFAULTS[profileName]);
    loadProfileValues();
    applyProfileOptions(activeScene.trackingOptions);
    settingsDirty = true;
    saveSettings();
  }

  function handleCameraMouseButton(button, action) {
    if (!loadApis() || button !== glfw.GLFW_MOUSE_BUTTON_MIDDLE) return false;
    syncCameraProfile(minecraft.getInstance().player);
    if (action === glfw.GLFW_RELEASE) {
      if (middleProfileBlocked) {
        middleProfileBlocked = false;
        return canAdjustCamera();
      }
      if (!middleHeld) return false;
      // Include the final movement even when a short drag ends between frames.
      handleCameraMouseFrame(true);
      if (!middleHeld) return true;
      var elapsed = glfw.glfwGetTime() * 1000.0 - middlePressAt;
      var tap = !middleDragged && !middleReset && elapsed >= 0 && elapsed <= CLICK_MAX_MS;
      var clickAt = middlePressAt;
      clearMiddleGesture();
      lastMiddleClickAt = tap ? clickAt : -1;
      return true;
    }
    if (action !== glfw.GLFW_PRESS || !canAdjustCamera()) return false;
    middleProfileBlocked = false;
    var mouse = minecraft.getInstance().mouseHandler;
    if (!mouse.isMouseGrabbed()) return false;
    var now = glfw.glfwGetTime() * 1000.0;
    var doubleClick = lastMiddleClickAt >= 0 && now >= lastMiddleClickAt
      && now - lastMiddleClickAt <= DOUBLE_CLICK_MS;
    middleHeld = true;
    middleDragged = false;
    middleReset = doubleClick;
    middlePressAt = now;
    lastMiddleClickAt = -1;
    mouseStartX = mouseLastX = Number(mouse.xpos());
    mouseStartY = mouseLastY = Number(mouse.ypos());
    if (doubleClick) resetCameraView();
    return true; // Consume vanilla pick-block only for this owned gameplay camera.
  }

  function handleCameraMouseFrame(releasing) {
    // Also observe takeoff before the next client tick, including Booster starts.
    if (minecraft) syncCameraProfile(minecraft.getInstance().player);
    if (!middleHeld) return;
    if (!canAdjustCamera()) { clearMiddleGesture(); return; }
    var client = minecraft.getInstance();
    var mouse = client.mouseHandler;
    if (!mouse.isMouseGrabbed()) { clearMiddleGesture(); return; }
    if (!releasing && glfw.glfwGetMouseButton(client.getWindow().getWindow(), glfw.GLFW_MOUSE_BUTTON_MIDDLE) !== glfw.GLFW_PRESS) {
      clearMiddleGesture();
      return;
    }
    if (middleReset) return;
    var x = Number(mouse.xpos()), y = Number(mouse.ypos());
    if (!isFinite(x) || !isFinite(y)) return;
    var totalX = x - mouseStartX, totalY = y - mouseStartY;
    if (!middleDragged && totalX * totalX + totalY * totalY <= DRAG_THRESHOLD * DRAG_THRESHOLD) return;
    middleDragged = true;
    var dx = x - mouseLastX, dy = y - mouseLastY;
    mouseLastX = x;
    mouseLastY = y;
    if (dx === 0 && dy === 0) return;
    var speed = Number(client.options.sensitivity().get()) * 0.6 + 0.2;
    speed = speed * speed * speed * 8.0 * 0.15;
    if (String(client.options.invertYMouse().get()) === 'true') dy = -dy;
    cameraYawOffset = ((cameraYawOffset + dx * speed + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;
    cameraPitchOffset = Math.max(MIN_PITCH_OFFSET, Math.min(MAX_PITCH_OFFSET, cameraPitchOffset + dy * speed));
    activeScene.trackingOptions.yawOffset = cameraYawOffset;
    activeScene.trackingOptions.pitchOffset = cameraPitchOffset;
    settingsDirty = true;
  }

  function handleMovementInput(event) {
    if (getPanInput() === null
        || !javaObjects.equals(event.getEntity(), minecraft.getInstance().player)) return;
    // HIGHEST priority: remove vanilla WASD before YH adds its direction keys.
    // Keep jumping/sneaking and the physical Shift state for ascend/descend/focus.
    var input = event.getInput();
    input.forwardImpulse = 0.0;
    input.leftImpulse = 0.0;
    input.up = false;
    input.down = false;
    input.left = false;
    input.right = false;
  }

  function handleCameraCommand(action, source) {
    if (action === 'on' && !loadApis()) {
      source.sendFailure(Text.of('无法启用自动跟随镜头：请检查 CMDCam 客户端接口。'));
      return 0;
    }
    var actualMode = readClassicMode();
    syncAutomaticDemand(Client.player, actualMode);
    var saved = true;
    if (action === 'on' || action === 'off') {
      bindingEnabled = action === 'on';
      settingsDirty = true;
      saved = saveSettings();
      startRetryTicks = 0;
      if (!bindingEnabled && !session.manual) {
        clearMiddleGesture();
        if (loadApis()) stopOwnedScene();
      } else if (Client.player && cameraWanted() && !isCameraBusy()) {
        startClassicScene(Client.player);
      }
    }

    var message;
    if (action === 'on') {
      message = '已启用自动跟随：滑翔，或经典模式下的弹幕战斗；按住中键+WASD 平移，按住中键拖动转向，双击中键复位；中键+滚轮调高度。';
    } else if (action === 'off') {
      message = '自动跟随镜头已关闭；仍可用 Shift+F5 手动开关。';
    } else {
      message = '自动跟随：' + (bindingEnabled ? 'on' : 'off')
        + '；X=' + cameraOffsetX.toFixed(2) + '，Z=' + cameraOffsetZ.toFixed(2)
        + '，高度=' + cameraHeight.toFixed(2) + '。用 /yhstg classiccam on|off 切换自动触发。';
    }
    message += ' YH=' + (actualMode === null ? '读取失败' : actualMode ? 'classic' : 'modern');
    if (loadApis()) {
      message += '；镜头=' + (isOwnedScenePlaying() ? '跟随脚本持有'
        : cmdCamClient.hasPendingTrackingStart() ? '等待目标'
        : isCameraBusy() ? '其他调用方持有' : '空闲');
    }
    message += '；输入：' + (adjustmentBlockReason() || '可调整') + '。';
    message += ' 自动触发=' + (automaticDemand ? (Client.player && Client.player.isFallFlying() ? '滑翔' : '弹幕战斗') : '无') + '。';
    message += ' 当前视角：' + (profileName === 'gliding' ? '滑翔' : profileName === 'chase' ? '背视' : '俯视') + '（分别保存）。';
    message += ' 快速转动滤波：' + flightRotationSettings.damping_ms + 'ms / '
      + flightRotationSettings.trigger_degrees_per_second + '°/s 触发 / '
      + flightRotationSettings.max_degrees_per_second + '°/s 镜头限速。';
    message += ' 同步诊断：tick=' + syncTicks + '，poll=' + syncPolls
      + '，event=' + syncEvents + '，gate=' + lastTickGate + '。';
    if (!saved) message += ' 设置保存失败，本次运行仍然生效。';
    // KubeJS hides vanilla's Supplier overload: sendSuccess takes Component.
    // Passing an arrow function here prints its source instead of invoking it.
    source.sendSuccess(Text.of(message), false);
    cameraLog('info', '[YH Classic Camera] command=' + action + ' ' + message);
    return 1;
  }

  function startClassicScene(player) {
    if (!cameraWanted() || !player || !player.isAlive()
        || isCameraBusy() || startRetryTicks > 0) return;
    syncCameraProfile(player);

    try {
      // Native gameplayControls captures/restores the original perspective before using first person.

      var yhClassicSceneInstance = cameraSceneDefinition.fromJson(SCENE_JSON).toScene();
      var yhClassicTrackingOptions = new trackingOptions('tracking');
      yhClassicTrackingOptions.dampingMs = FOLLOW_DAMPING_MS;
      yhClassicTrackingOptions.gameplayControls = true;
      yhClassicTrackingOptions.yawFollow = 1.0;
      yhClassicTrackingOptions.targetHeightFactor = 0.55;
      applyProfileOptions(yhClassicTrackingOptions);
      yhClassicTrackingOptions.enterStyle = transitionStyle.CUT;
      yhClassicTrackingOptions.exitStyle = transitionStyle.SMOOTH;
      yhClassicTrackingOptions.enterDurationMs = ENTER_DURATION_MS;
      yhClassicTrackingOptions.returnDurationMs = EXIT_DURATION_MS;
      yhClassicTrackingOptions.noGui = false;

      var yhClassicPlayerUuid = javaUuid.fromString(String(player.uuid));
      yhClassicSceneInstance.bindTracking(yhClassicPlayerUuid, yhClassicTrackingOptions);
      cmdCamClient.startCloseup(yhClassicSceneInstance);
      activeScene = yhClassicSceneInstance;
      stopRequestedScene = null; // A previous smooth return has finished before this start.
      global[SCENE_KEY] = yhClassicSceneInstance;
      startFailureLogged = false;
    } catch (error) {
      if (!startFailureLogged) {
        cameraLog('error', `[YH Classic Camera] Could not start top-down camera: ${error}`);
        startFailureLogged = true;
      }
      startRetryTicks = 100;
      activeScene = null;
      delete global[SCENE_KEY];
      return;
    }
    cameraLog('info', '[YH Classic Camera] Requested classic camera');
  }

  try {
    YHStgEvents.classicControlChanged(event => {
      syncEvents++;
      cameraLog('info', '[YH Classic Camera] YH event=' + String(event.classic)
        + ' binding=' + bindingEnabled + ' ticks=' + syncTicks);
      classicWanted = String(event.classic) === 'true';
    });
  } catch (error) {
    cameraLog('warn', '[YH Classic Camera] Mode event unavailable; polling YH mode instead: ' + error);
  }

  global.yhClassicCameraHandleScroll = handleCameraScroll;
  global.yhClassicCameraHandleMovement = handleMovementInput;
  global.yhClassicCameraHandleCommand = handleCameraCommand;
  global.yhClassicCameraIsActive = isClassicCameraActive;
  global.yhFollowCameraIsActive = isFollowCameraActive;
  global.yhFollowCameraToggle = toggleFollowCamera;
  global.yhClassicCameraHandleMouseButton = handleCameraMouseButton;
  global.yhClassicCameraHandleMouseFrame = handleCameraMouseFrame;

  NetworkEvents.dataReceived('yh_follow_camera:session', event => {
    var player = Client.player;
    if (!player) return;
    try {
      var data = JSON.parse(String(event.getData().getString('json')));
      if (String(data.uuid) !== String(player.uuid) || typeof data.active !== 'boolean') return;
      danmakuSessionUuid = String(data.uuid);
      danmakuSession = data.active;
      danmakuSessionSynced = true;
    } catch (ignored) {}
  });

  ClientEvents.tick(event => {
    syncTicks++;
    lastTickGate = 'api';
    if (!loadApis()) return;
    if (!event.player || !event.player.isAlive()) {
      clearMiddleGesture();
      lastTickGate = 'player';
      stopOwnedScene();
      combatCameraPreset = null;
      syncFirstPerson(false);
      classicWanted = false;
      session.manual = false;
      session.autoSuppressed = false;
      danmakuSession = false;
      danmakuSessionSynced = false;
      danmakuSessionUuid = null;
      danmakuRequestTicks = 0;
      automaticDemand = false;
      followInput.clear();
      saveSettings();
      return;
    }
    if (Client.paused) {
      lastTickGate = 'paused';
      clearMiddleGesture();
      return;
    }
    var preset = readCombatCameraPreset();
    if (preset !== combatCameraPreset) session.autoSuppressed = false;
    combatCameraPreset = preset;
    syncCameraProfile(event.player);
    if (danmakuSessionUuid !== String(event.player.uuid)) {
      danmakuSession = false;
      danmakuSessionSynced = false;
      danmakuSessionUuid = String(event.player.uuid);
      danmakuRequestTicks = 0;
    }
    if (!danmakuSessionSynced && danmakuRequestTicks-- <= 0) {
      danmakuRequestTicks = 20;
      try { event.player.sendData('yh_follow_camera:request', {}); } catch (ignored) {}
    }
    if (startRetryTicks > 0) startRetryTicks--;

    syncPolls++;
    lastTickGate = 'poll';
    var currentClassic = readClassicMode();
    classicWanted = currentClassic === true;
    syncAutomaticDemand(event.player, currentClassic);

    while (followInput.consumeToggle()) toggleFollowCamera();

    if (!cameraWanted()) {
      lastTickGate = !bindingEnabled ? 'auto-off' : session.autoSuppressed ? 'auto-suppressed' : 'no-trigger';
      stopOwnedScene(combatCameraPreset === 'default');
      syncFirstPerson(combatCameraPreset === 'first_person');
    } else {
      lastTickGate = session.manual ? 'manual' : automaticDemand ? 'auto-trigger' : 'manual';
      syncFirstPerson(false);
      // Let other CMDCam scenes finish, then restore the gameplay camera.
      if (!isCameraBusy()) startClassicScene(event.player);
    }
    if (!canAdjustCamera()) clearMiddleGesture();
    updateCameraPan();
  });

  ClientEvents.loggedOut(() => {
    clearMiddleGesture();
    if (loadApis()) {
      stopOwnedScene();
      syncFirstPerson(false);
    }
    combatCameraPreset = null;
    classicWanted = false;
    session.manual = false;
    session.autoSuppressed = false;
    danmakuSession = false;
    danmakuSessionSynced = false;
    danmakuSessionUuid = null;
    danmakuRequestTicks = 0;
    automaticDemand = false;
    if (followInput) followInput.clear();
    startRetryTicks = 0;
    startFailureLogged = false;
  });

  cameraLog('info', '[YH Follow Camera] Script loaded (glide/classic danmaku auto-entry; CMDCam 0.2.5 amended)');
})();
