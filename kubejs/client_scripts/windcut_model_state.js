// Geometry, visibility and pose transitions belong to Reimu's native model resources.
// Visual inputs only; windcut_photon_trails.js attaches Photon's native TrailEmitter.
(() => {
  var Presentations = Java.loadClass('rip.ysm.api.client.EntityPresentationClientAPI');
  var Signals = Java.loadClass('rip.ysm.api.PresentationSignalAPI');
  var Snapshot = Java.loadClass('rip.ysm.api.PresentationSignalAPI$Snapshot');
  var Constraints = Java.loadClass('rip.ysm.api.PresentationSignalAPI$Constraints');
  var Collections = Java.loadClass('java.util.Collections');
  var HashMap = Java.loadClass('java.util.HashMap');
  var Float = Java.loadClass('java.lang.Float');
  var Player = Java.loadClass('net.minecraft.world.entity.player.Player');
  var Curios = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
  var owner = 'hcdrs_windcut';
  Presentations.unregisterSignalProvider(owner);
  var empty = Collections.emptyList();
  function state(flying, active) {
    var values = new HashMap();
    values.put('v.hcdrs_windcut_boost', Float.valueOf(String(active)));
    values.put('v.hcdrs_windcut_trail', Float.valueOf(String(flying)));
    return new Snapshot(empty, empty, values, Constraints.NONE);
  }
  var idle = state(0, 0), glide = state(1, 0), boost = state(1, 1);
  Signals.register(owner, empty);
  Presentations.registerSignalProvider(owner, function(entity, model) {
    if (String(model) !== 'HCDRS/「博丽灵梦」/main' || !(entity instanceof Player)) return null;
    if (!entity.isFallFlying()) return idle;
    var inventory = Curios.getCuriosInventory(entity).resolve().orElse(null);
    var slot = inventory && inventory.getCurios().get('booster');
    if (!slot) return idle;
    var stacks = slot.getStacks();
    for (var i = 0; i < stacks.getSlots(); i++) {
      var stack = stacks.getStackInSlot(i);
      if (!stack.isEmpty() && String(stack.id) === 'kubejs:windcut') {
        var nbt = stack.getNbt();
        if (nbt && Number(nbt.Active) === 1) return boost;
        return glide;
      }
    }
    return idle;
  });
})();
