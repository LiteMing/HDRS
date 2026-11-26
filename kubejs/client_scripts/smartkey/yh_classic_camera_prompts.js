// Mode-aware Smart Key Prompts; independent of Curios and player equipment.
// CMDCam owns camera input; YH owns combat target lock and mouse displacement.
(() => {
  let prompts, keyUtils, minecraft;
  try {
    prompts = Java.loadClass('com.mafuyu404.smartkeyprompts.SmartKeyPrompts');
    keyUtils = Java.loadClass('com.mafuyu404.smartkeyprompts.init.Utils');
    minecraft = Java.loadClass('net.minecraft.client.Minecraft');
  } catch (ignored) {
    return; // Optional HUD mod; do not affect the camera when it is absent.
  }

  let promptLog = null;
  try {
    promptLog = Java.loadClass('dev.latvian.mods.kubejs.script.ScriptType').CLIENT.console;
  } catch (ignored) {}
  let failureLogged = false;
  let cameraHints = null;
  let toggleHint = null;

  function makeHint(key, label, description) {
    return prompts.addDesc(description).forKey(key)
      .withKeyAlias(label).withCustom(true);
  }

  function showClassicHints() {
    if (cameraHints === null) {
      // Build once; toGroup refreshes the HUD's per-tick cache without rescanning
      // Minecraft key mappings for every camera hint on every tick.
      cameraHints = [
        makeHint('key.mouse.middle', '中键 + WASD', '按住平移镜头'),
        makeHint('key.mouse.middle', '中键 + 鼠标', '按住转动镜头'),
        makeHint('key.mouse.middle', '双击中键', '恢复当前视角默认值'),
        makeHint('key.mouse.middle', '中键 + 滚轮', '调整镜头高度')
      ];
    }
    for (var i = 0; i < cameraHints.length; i++) {
      cameraHints[i].toGroup('yh_classic_camera');
    }
  }

  ClientEvents.tick(event => {
    if (Client.paused || !event.player || !event.player.isAlive()) return;
    try {
      var mc = minecraft.getInstance();
      if (!mc || mc.player === null || mc.level === null || mc.screen !== null
          || !mc.isWindowActive() || !mc.mouseHandler.isMouseGrabbed()) return;

      if (toggleHint === null) toggleHint = makeHint('key.keyboard.f5', 'Shift + F5', '开关跟随镜头');
      toggleHint.toGroup('yh_follow_camera');
      if (typeof global.yhFollowCameraIsActive === 'function'
          ? global.yhFollowCameraIsActive()
          : typeof global.yhClassicCameraIsActive === 'function' && global.yhClassicCameraIsActive()) {
        showClassicHints();
      }
      // YH owns combat target selection; all three bindings stay configurable in Controls.
      prompts.custom('lock_on', keyUtils.getKeyByDesc('key.youkaishomecoming.target_lock'), '锁定 / 解除战斗目标');
      prompts.custom('lock_on', keyUtils.getKeyByDesc('key.youkaishomecoming.target_cycle'), '切换战斗目标');
      prompts.custom('combat_mouse', keyUtils.getKeyByDesc('key.youkaishomecoming.mouse_move_cycle'), '切换鼠标移动平面');
    } catch (error) {
      if (!failureLogged) {
        failureLogged = true;
        if (promptLog) {
          try { promptLog.warn('[YH Classic Camera Prompts] ' + error); } catch (ignored) {}
        }
      }
    }
  });
})();
