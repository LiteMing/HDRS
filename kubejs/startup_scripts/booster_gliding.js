// 复用本包已安装的 Forgified Fabric API；原生入口和持续滑翔检查共用同一资格。
// 此 listener 在 startup 注册一次；数值/物品 tag 可重载，listener 本身需完整重启。
(() => {
  if (global.yhBoosterGlideListener) return;
  try {
    var Events = Java.loadClass('net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents');
    var Custom = Java.loadClass('net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents$Custom');
    var Curios = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
    var Player = Java.loadClass('net.minecraft.world.entity.player.Player');
    var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    var gliding = new ResourceLocation('kubejs', 'gliding_boosters');
    var warned = false;
    var listener = new Custom({ useCustomElytra: function(entity, tickElytra) {
      if (!entity || !(entity instanceof Player)) return false;
      try {
        var inventory = Curios.getCuriosInventory(entity).resolve().orElse(null);
        if (!inventory) return false;
        var slot = inventory.getCurios().get('booster');
        if (!slot) return false;
        var stacks = slot.getStacks();
        for (var i = 0; i < stacks.getSlots(); i++) {
          var stack = stacks.getStackInSlot(i);
          // KJS hasTag resolves the native TagKey overload in Java, without JS overload ambiguity.
          if (!stack.isEmpty() && stack.hasTag(gliding)) return true;
        }
      } catch (error) {
        if (!warned) { warned = true; console.warn('[Booster] 滑翔资格读取失败：' + error); }
      }
      return false;
    } });
    Events.CUSTOM.register(listener);
    global.yhBoosterGlideListener = listener;
  } catch (error) {
    console.warn('[Booster] 自带滑翔接口不可用，需要 Forgified Fabric API entity-events：' + error);
  }
})();
