// Restart once to register these guards. Their client handler is reloadable.
// Companion bridge for yh_classic_lockon_aim.js; LockOn 0.3.0 owns lock input.
(() => {
  const kubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS');
  if (!kubeJS.getStartupScriptManager().firstLoad) return;
  const priority = Java.loadClass('net.minecraftforge.eventbus.api.EventPriority');
  const clientTick = Java.loadClass('net.minecraftforge.event.TickEvent$ClientTickEvent');
  const renderTick = Java.loadClass('net.minecraftforge.event.TickEvent$RenderTickEvent');
  let failureLogged = false;
  function guard() {
    try {
      if (typeof global.yhClassicLockOnGuardInput === 'function') {
        global.yhClassicLockOnGuardInput();
      }
    } catch (error) {
      if (!failureLogged) {
        failureLogged = true;
        console.error('[YH Classic LockOn] Startup input bridge failed: ' + error);
      }
    }
  }
  // LockOn uses NORMAL priority. Guard both phases before it consumes hotkeys
  // (START) or applies accumulated mouse movement (END), regardless of mod order.
  ForgeEvents.eventBus().addListener(priority.HIGHEST, false, clientTick, event => guard());
  // Update camera mouse ownership and spell focus before native camera steering.
  ForgeEvents.eventBus().addListener(priority.HIGHEST, false, renderTick, event => guard());
})();
