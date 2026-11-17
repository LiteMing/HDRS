// Register once; the implementation in client_scripts can be reloaded independently.
(() => {
  var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS');
  if (!KubeJS.getStartupScriptManager().firstLoad) return;
  function dispatch(method, event) {
    var bridge = global.windcutPhoton;
    if (!bridge || bridge.failed) return;
    try { bridge[method](event); }
    catch (error) {
      bridge.failed = true;
      try { bridge.clear(); } catch (cleanupError) { console.error('[Windcut Trail] Cleanup: ' + cleanupError); }
      console.error('[Windcut Trail] Disabled after an error; reload client scripts to retry: ' + error);
    }
  }
  ForgeEvents.onEvent('net.minecraftforge.event.TickEvent$RenderTickEvent', event => {
    if (String(event.phase) === 'START') dispatch('beginFrame', event);
  });
  ForgeEvents.onEvent('net.minecraftforge.client.event.RenderLevelStageEvent', event => dispatch('view', event));
  ForgeEvents.onEvent('net.minecraftforge.client.event.RenderLivingEvent$Post', event => dispatch('post', event));
  ForgeEvents.onEvent('net.minecraftforge.event.TickEvent$ClientTickEvent', event => {
    if (String(event.phase) === 'END') dispatch('tick', event);
  });
})();
