// priority: 0
(() => {
  if (!Platform.isClientEnvironment()) return;
  var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS');
  if (!KubeJS.getStartupScriptManager().firstLoad) return;
  // Rhino cannot unwrap Java Map entries holding null during a render callback.
  global.yhDodgePose = false;
  var priority = Java.loadClass('net.minecraftforge.eventbus.api.EventPriority');
  var tickEvent = Java.loadClass('net.minecraftforge.event.TickEvent$ClientTickEvent');
  ForgeEvents.eventBus().addListener(priority.LOWEST, false, tickEvent, event => {
    if (String(event.phase) === 'END' && global.yhDodgeRescue) global.yhDodgeRescue();
  });
})();
