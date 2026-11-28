// Forge listeners live in startup_scripts; their handlers remain client-reloadable.
// Restart the client after changing these listener/command registrations.
(() => {
  const kubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS');
  if (!kubeJS.getStartupScriptManager().firstLoad) return;

  const commands = Java.loadClass('net.minecraft.commands.Commands');
  const eventPriority = Java.loadClass('net.minecraftforge.eventbus.api.EventPriority');
  const movementInputEvent = Java.loadClass('net.minecraftforge.client.event.MovementInputUpdateEvent');
  let scrollFailureLogged = false;
  let movementFailureLogged = false;
  let mouseFailureLogged = false;
  let dragFailureLogged = false;

  ForgeEvents.onEvent('net.minecraftforge.client.event.InputEvent$MouseScrollingEvent', event => {
    try {
      if (typeof global.yhClassicCameraHandleScroll === 'function'
          && global.yhClassicCameraHandleScroll(event.getScrollDelta())) {
        event.setCanceled(true);
      }
    } catch (error) {
      if (!scrollFailureLogged) {
        console.error(`[YH Classic Camera] Could not handle mouse wheel: ${error}`);
        scrollFailureLogged = true;
      }
    }
  });

  ForgeEvents.onEvent('net.minecraftforge.client.event.InputEvent$MouseButton$Pre', event => {
    try {
      if (typeof global.yhClassicCameraHandleMouseButton === 'function'
          && global.yhClassicCameraHandleMouseButton(event.getButton(), event.getAction())) {
        event.setCanceled(true);
      }
    } catch (error) {
      if (!mouseFailureLogged) {
        console.error('[YH Classic Camera] Could not handle middle mouse: ' + error);
        mouseFailureLogged = true;
      }
    }
  });

  ForgeEvents.onEvent('net.minecraftforge.event.TickEvent$RenderTickEvent', event => {
    if (String(event.phase) !== 'START') return;
    try {
      if (typeof global.yhClassicCameraHandleMouseFrame === 'function') {
        global.yhClassicCameraHandleMouseFrame(false);
      }
    } catch (error) {
      if (!dragFailureLogged) {
        console.error('[YH Classic Camera] Could not handle camera drag: ' + error);
        dragFailureLogged = true;
      }
    }
  });

  // ForgeEvents.onEvent uses NORMAL priority in KubeJS 6. Register explicitly
  // before YH's NORMAL listener, which adds its configured arrow-key movement.
  ForgeEvents.eventBus().addListener(eventPriority.HIGHEST, false, movementInputEvent, event => {
    try {
      if (typeof global.yhClassicCameraHandleMovement === 'function') {
        global.yhClassicCameraHandleMovement(event);
      }
    } catch (error) {
      if (!movementFailureLogged) {
        console.error(`[YH Classic Camera] Could not handle camera movement: ${error}`);
        movementFailureLogged = true;
      }
    }
  });

  function runCameraCommand(context, action) {
    var source = context.getSource();
    try {
      if (typeof global.yhClassicCameraHandleCommand === 'function') {
        return global.yhClassicCameraHandleCommand(action, source);
      }
      source.sendFailure(Text.of('经典镜头客户端脚本尚未加载，请检查 yh_classic_control_camera.js。'));
    } catch (error) {
      console.error(`[YH Classic Camera] Could not run camera command: ${error}`);
      source.sendFailure(Text.of('经典镜头指令执行失败，请查看 KubeJS 日志。'));
    }
    return 0;
  }

  ForgeEvents.onEvent('net.minecraftforge.client.event.RegisterClientCommandsEvent', event => {
    event.getDispatcher().register(commands.literal('yhstg')
      .then(commands.literal('classiccam')
        .executes(context => runCameraCommand(context, 'status'))
        .then(commands.literal('on').executes(context => runCameraCommand(context, 'on')))
        .then(commands.literal('off').executes(context => runCameraCommand(context, 'off')))));
  });
})();
