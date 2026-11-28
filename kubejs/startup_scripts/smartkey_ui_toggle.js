// Register once; handlers remain replaceable by client_scripts reloads.
(() => {
  const kubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS');
  if (!kubeJS.getStartupScriptManager().firstLoad) return;
  ForgeEvents.onEvent('net.minecraftforge.client.event.InputEvent$Key', event => {
    if (typeof global.skpUiHandleKey === 'function') {
      global.skpUiHandleKey(event.getKey(), event.getScanCode(), event.getAction());
    }
  });
  ForgeEvents.onEvent('net.minecraftforge.client.event.InputEvent$MouseScrollingEvent', event => {
    if (typeof global.skpUiHandleScroll === 'function'
        && global.skpUiHandleScroll(event.getScrollDelta())) {
      event.setCanceled(true);
    }
  });
})();
