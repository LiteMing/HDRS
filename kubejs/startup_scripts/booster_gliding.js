// Keep native class wrappers in the script scope. KubeJS global is a Java Map that unwraps them.
var yhBoosterGlideRuntime;

// Fabric calls its JavaAdapter outside KubeJS event dispatch. Re-enter the owning Context before running script logic.
function yhBoosterGlideHandler(entity) {
  if (!entity) return false;
  try {
    // callSync receives a Java Object[] and unwraps the entity on the way in.
    entity = yhBoosterGlideRuntime.context.toObject(entity, yhBoosterGlideRuntime.scope);
    if (!(entity instanceof yhBoosterGlideRuntime.playerClass)) return false;
    var inventory = yhBoosterGlideRuntime.curios.getCuriosInventory(entity).resolve().orElse(null);
    if (!inventory) return false;
    var slot = inventory.getCurios().get('booster');
    if (!slot) return false;
    var stacks = slot.getStacks();
    for (var i = 0; i < stacks.getSlots(); i++) {
      var stack = stacks.getStackInSlot(i);
      // KJS hasTag resolves the native TagKey overload in Java, without JS overload ambiguity.
      if (!stack.isEmpty() && stack.hasTag(yhBoosterGlideRuntime.tag)) return true;
    }
  } catch (error) {
    if (!yhBoosterGlideRuntime.warned) {
      yhBoosterGlideRuntime.warned = true;
      console.warn('[Booster] 滑翔资格读取失败：' + error);
    }
  }
  return false;
}

// Fabric invokes this adapter outside KubeJS event dispatch, so enter the script through its owning Context.
function yhBoosterCustomElytra(entity, tickElytra) {
  var context = yhBoosterGlideRuntime.context;
  var scope = yhBoosterGlideRuntime.scope;
  return context.toBoolean(context.callSync(yhBoosterGlideRuntime.handler, scope, scope, [entity]));
}

(function registerBoosterGlide(scope) {
  if (global.yhBoosterGlideListener) return;
  try {
    var Events = Java.loadClass('net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents');
    var Custom = Java.loadClass('net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents$Custom');
    var Curios = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
    var Player = Java.loadClass('net.minecraft.world.entity.player.Player');
    var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS');
    var scriptManager = KubeJS.getStartupScriptManager();

    yhBoosterGlideRuntime = {
      context: scriptManager.context,
      scope: scope,
      curios: Curios,
      playerClass: Player,
      tag: new ResourceLocation('kubejs', 'gliding_boosters'),
      warned: false,
      handler: yhBoosterGlideHandler,
    };

    var listener = new Custom({ useCustomElytra: yhBoosterCustomElytra });
    Events.CUSTOM.register(listener);
    global.yhBoosterGlideListener = listener;
  } catch (error) {
    console.warn('[Booster] 自带滑翔接口不可用，需要 Forgified Fabric API entity-events：' + error);
  }
})(this);
