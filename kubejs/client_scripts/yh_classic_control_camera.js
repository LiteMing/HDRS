// Switch CMDCam with YH's server-confirmed classic control mode.
// /yhstg classiccam on|off controls this binding; no argument shows its status.
// Left Shift + WASD pans the camera; the mouse wheel changes its height.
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
  const SETTINGS_PATH = 'kubejs/config/yh_classic_control_camera.json';
  const SCENE_DURATION_MS = 86400000;
  const ENTER_DURATION_MS = 450;
  const EXIT_DURATION_MS = 450;
  const BASE_HEIGHT = 9.0;
  const MIN_HEIGHT = 4.0;
  const MAX_HEIGHT = 20.0;
  const HEIGHT_STEP = 1.0;
  const PAN_SPEED = 3.0; // Blocks per second, at 20 client ticks per second.
  const PAN_LIMIT = 64.0; // CMDCam's supported local offset range.
  const SCENE_JSON = JSON.stringify({
    format_version: 1,
    duration_ms: SCENE_DURATION_MS,
    coordinate_space: 'target_body',
    anchor: { height_factor: 0.55 },
    interpolation: 'linear',
    mode: 'tracking',
    loop: 0,
    smooth_start: true,
    distance_based_timing: false,
    pitch_mode: 'FIX_KEEP_DIRECTION',
    hide_gui: false,
    keyframes: [
      {
        time_ms: 0,
        position: { x: 0.0, y: BASE_HEIGHT, z: 5.5 },
        look_at: { x: 0.0, y: 0.0, z: 0.0 },
        roll: 0.0,
        fov: 70.0
      },
      {
        time_ms: SCENE_DURATION_MS,
        position: { x: 0.0, y: BASE_HEIGHT, z: 5.5 },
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
  let cameraType = null;
  let javaObjects = null;
  let javaUuid = null;
  let transitionStyle = null;
  let inputConstants = null;
  let glfw = null;
  let fadeController = null;
  let apisReady = false;
  let apiFailureLogged = false;

  let initialized = false;
  let classicWanted = false;
  let modeFailureLogged = false;
  let activeScene = null;
  let bindingEnabled = true;
  let cameraHeight = BASE_HEIGHT;
  let cameraOffsetX = 0.0;
  let cameraOffsetZ = 0.0;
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
      cameraHeight = numberSetting(saved.height, BASE_HEIGHT, MIN_HEIGHT, MAX_HEIGHT);
      cameraOffsetX = numberSetting(saved.offset_x, 0.0, -PAN_LIMIT, PAN_LIMIT);
      cameraOffsetZ = numberSetting(saved.offset_z, 0.0, -PAN_LIMIT, PAN_LIMIT);
    } catch (error) {
      cameraLog('warn', `[YH Classic Camera] Could not read camera settings: ${error}`);
    }
  }

  function saveSettings() {
    if (!settingsDirty) return true;
    // Save once after an adjustment, not on every tick while a key is held.
    settingsDirty = false;
    try {
      JsonIO.write(SETTINGS_PATH, {
        enabled: bindingEnabled,
        height: cameraHeight,
        offset_x: cameraOffsetX,
        offset_z: cameraOffsetZ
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
      minecraft = Java.loadClass('net.minecraft.client.Minecraft');
      cameraType = Java.loadClass('net.minecraft.client.CameraType');
      javaObjects = Java.loadClass('java.util.Objects');
      javaUuid = Java.loadClass('java.util.UUID');
      transitionStyle = Java.loadClass(
        'team.creative.cmdcam.common.scene.tracking.CamTransitionStyle'
      );
      inputConstants = Java.loadClass('com.mojang.blaze3d.platform.InputConstants');
      glfw = Java.loadClass('org.lwjgl.glfw.GLFW');
      fadeController = Java.loadClass('team.creative.cmdcam.client.CamFadeController');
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
    if (!apisReady || !bindingEnabled || !classicWanted || modeFailureLogged
        || stopRequestedScene !== null) return false;
    try {
      return String(YHStgClient.isClassicControlEnabled()) === 'true' && isOwnedScenePlaying();
    } catch (ignored) {
      return false;
    }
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
        cameraLog('error', `[YH Classic Camera] Cannot read YH control mode; releasing owned camera: ${error}`);
        modeFailureLogged = true;
      }
      return null;
    }
  }

  function setFirstPerson() {
    const client = minecraft.getInstance();
    if (client && client.options) {
      client.options.setCameraType(cameraType.FIRST_PERSON);
    }
  }

  function stopOwnedScene() {
    if (isOwnedScenePlaying()) {
      if (!javaObjects.equals(stopRequestedScene, activeScene)) {
        stopRequestedScene = activeScene;
        cameraLog('info', '[YH Classic Camera] Requesting owned camera stop; YH=' + classicWanted
          + ' binding=' + bindingEnabled);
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
    if (scrollDelta === 0 || !canAdjustCamera()) return false;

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
    if (!bindingEnabled) return '绑定已关闭';
    if (modeFailureLogged) return 'YH 模式读取失败，见客户端日志';
    if (!classicWanted) return 'YH 当前为现代操作模式';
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
    return null;
  }

  function getPanInput() {
    if (!canAdjustCamera()) return null;
    var window = minecraft.getInstance().getWindow().getWindow();
    // Right Shift is YH's ascend key; leave it available for player movement.
    if (!inputConstants.isKeyDown(window, glfw.GLFW_KEY_LEFT_SHIFT)) return null;
    var forward = inputConstants.isKeyDown(window, glfw.GLFW_KEY_W);
    var backward = inputConstants.isKeyDown(window, glfw.GLFW_KEY_S);
    var left = inputConstants.isKeyDown(window, glfw.GLFW_KEY_A);
    var right = inputConstants.isKeyDown(window, glfw.GLFW_KEY_D);
    if (!forward && !backward && !left && !right) return null;
    return { x: (right ? 1 : 0) - (left ? 1 : 0), z: (backward ? 1 : 0) - (forward ? 1 : 0) };
  }

  function updateCameraPan() {
    var pan = getPanInput();
    if (pan === null || (pan.x === 0 && pan.z === 0)) {
      saveSettings();
      return;
    }
    var step = PAN_SPEED / 20.0 / Math.sqrt(pan.x * pan.x + pan.z * pan.z);
    var nextX = Math.max(-PAN_LIMIT, Math.min(PAN_LIMIT, cameraOffsetX + pan.x * step));
    var nextZ = Math.max(-PAN_LIMIT, Math.min(PAN_LIMIT, cameraOffsetZ + pan.z * step));
    if (nextX === cameraOffsetX && nextZ === cameraOffsetZ) return;
    cameraOffsetX = nextX;
    cameraOffsetZ = nextZ;
    activeScene.trackingOptions.offsetX = cameraOffsetX;
    activeScene.trackingOptions.offsetZ = cameraOffsetZ;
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
    if (action === 'on' && (!loadApis() || readClassicMode() === null)) {
      source.sendFailure(Text.of('无法启用经典镜头：请检查 CMDCam 和 YH 客户端接口是否可用。'));
      return 0;
    }
    var saved = true;
    if (action === 'on' || action === 'off') {
      bindingEnabled = action === 'on';
      settingsDirty = true;
      saved = saveSettings();
      startRetryTicks = 0;
      if (!bindingEnabled) {
        if (loadApis()) stopOwnedScene();
      } else if (Client.player) {
        applyMode(readClassicMode() === true, Client.player);
        initialized = true;
      }
    }

    var message;
    if (action === 'on') {
      message = '经典镜头绑定已启用：随经典操作模式自动切换。左 Shift+WASD 调整水平偏移，滚轮调整高度。';
    } else if (action === 'off') {
      message = '经典镜头绑定已关闭。';
    } else {
      message = '经典镜头绑定：' + (bindingEnabled ? 'on' : 'off')
        + '；X=' + cameraOffsetX.toFixed(2) + '，Z=' + cameraOffsetZ.toFixed(2)
        + '，高度=' + cameraHeight.toFixed(2) + '。用 /yhstg classiccam on|off 切换。';
    }
    var actualMode = readClassicMode();
    message += ' YH=' + (actualMode === null ? '读取失败' : actualMode ? 'classic' : 'modern');
    if (loadApis()) {
      message += '；镜头=' + (isOwnedScenePlaying() ? '经典脚本持有'
        : cmdCamClient.hasPendingTrackingStart() ? '等待目标'
        : isCameraBusy() ? '其他调用方持有' : '空闲');
    }
    message += '；输入：' + (adjustmentBlockReason() || '可调整') + '。';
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
    if (!bindingEnabled || !classicWanted || !player || !player.isAlive()
        || isCameraBusy() || startRetryTicks > 0) return;

    try {
      // CMDCam restores the camera type captured here when the scene stops.
      setFirstPerson();

      var yhClassicSceneInstance = cameraSceneDefinition.fromJson(SCENE_JSON).toScene();
      var yhClassicTrackingOptions = new trackingOptions('tracking');
      yhClassicTrackingOptions.dampingMs = 90.0;
      yhClassicTrackingOptions.pitchFollow = 0.0;
      yhClassicTrackingOptions.yawFollow = 1.0;
      yhClassicTrackingOptions.targetHeightFactor = 0.55;
      yhClassicTrackingOptions.offsetX = cameraOffsetX;
      yhClassicTrackingOptions.offsetY = cameraHeight - BASE_HEIGHT;
      yhClassicTrackingOptions.offsetZ = cameraOffsetZ;
      yhClassicTrackingOptions.enterStyle = transitionStyle.SMOOTH;
      yhClassicTrackingOptions.exitStyle = transitionStyle.SMOOTH;
      yhClassicTrackingOptions.enterDurationMs = ENTER_DURATION_MS;
      yhClassicTrackingOptions.returnDurationMs = EXIT_DURATION_MS;
      yhClassicTrackingOptions.noGui = false;

      var yhClassicPlayerUuid = javaUuid.fromString(String(player.uuid));
      yhClassicSceneInstance.bindTracking(yhClassicPlayerUuid, yhClassicTrackingOptions);
      cmdCamClient.startCloseup(yhClassicSceneInstance);
      activeScene = yhClassicSceneInstance;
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

  function applyMode(classic, player) {
    classicWanted = !!classic;
    if (!bindingEnabled) {
      stopOwnedScene();
      return;
    }
    if (classicWanted) {
      if (!isCameraBusy()) startClassicScene(player);
      return;
    }

    saveSettings();
    stopOwnedScene();
    // CMDCam restores the first-person type captured at start after its return
    // transition. Do not override a camera that another caller starts meanwhile.
  }

  try {
    YHStgEvents.classicControlChanged(event => {
      syncEvents++;
      cameraLog('info', '[YH Classic Camera] YH event=' + String(event.classic)
        + ' binding=' + bindingEnabled + ' ticks=' + syncTicks);
      if (!loadApis()) return;
      applyMode(String(event.classic) === 'true', Client.player);
    });
  } catch (error) {
    cameraLog('warn', '[YH Classic Camera] Mode event unavailable; polling YH mode instead: ' + error);
  }

  global.yhClassicCameraHandleScroll = handleCameraScroll;
  global.yhClassicCameraHandleMovement = handleMovementInput;
  global.yhClassicCameraHandleCommand = handleCameraCommand;
  global.yhClassicCameraIsActive = isClassicCameraActive;

  ClientEvents.tick(event => {
    syncTicks++;
    lastTickGate = 'api';
    if (!loadApis()) return;
    if (!event.player || !event.player.isAlive()) {
      lastTickGate = 'player';
      stopOwnedScene();
      initialized = false;
      classicWanted = false;
      saveSettings();
      return;
    }
    if (Client.paused) {
      lastTickGate = 'paused';
      saveSettings();
      return;
    }
    if (startRetryTicks > 0) startRetryTicks--;

    syncPolls++;
    lastTickGate = 'poll';
    var currentClassic = readClassicMode();
    if (currentClassic === null) {
      classicWanted = false;
      initialized = false;
      stopOwnedScene();
      return;
    }

    if (!initialized || currentClassic !== classicWanted) {
      initialized = true;
      applyMode(currentClassic, event.player);
    }

    if (!bindingEnabled || !classicWanted) {
      lastTickGate = bindingEnabled ? 'modern' : 'binding-off';
      // Includes late pending starts, missed mode events and asynchronous exit.
      stopOwnedScene();
    } else {
      lastTickGate = 'classic';
      // Let other CMDCam scenes finish, then restore the gameplay camera.
      if (!isCameraBusy()) startClassicScene(event.player);
    }
    updateCameraPan();
  });

  ClientEvents.loggedOut(() => {
    saveSettings();
    if (loadApis()) stopOwnedScene();
    initialized = false;
    classicWanted = false;
    startRetryTicks = 0;
    startFailureLogged = false;
  });

  cameraLog('info', '[YH Classic Camera] Script loaded (2026-10-12 lockon-gate-v6)');
})();
