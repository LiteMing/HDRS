// 单次注册，客户端重载只替换实际布局处理器。
(() => {
  var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS');
  if (!KubeJS.getStartupScriptManager().firstLoad) return;
  ForgeEvents.onEvent('net.minecraftforge.client.event.RenderGuiEvent$Pre', function() {
    if (typeof global.yhSpiritReserveHud === 'function') global.yhSpiritReserveHud();
  });
})();
