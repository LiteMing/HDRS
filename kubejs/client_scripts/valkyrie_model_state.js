// Supply explicit visual signals; native YSM controllers own pose and equipment visibility.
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
  var profiles = JsonIO.read('kubejs/config/valkyrie_trails.json').profiles;
  var owner = 'hcdrs_valkyrie';
  Presentations.unregisterSignalProvider(owner);
  var empty = Collections.emptyList();
  function state(profile, flying, active) {
    var values = new HashMap();
    values.put(String(profile.boostParameter), Float.valueOf(String(active)));
    values.put(String(profile.enabledParameter), Float.valueOf(String(flying)));
    return new Snapshot(empty, empty, values, Constraints.NONE);
  }
  profiles.forEach(function(profile) {
    profile.idle = state(profile, 0, 0);
    profile.glide = state(profile, 1, 0);
    profile.boost = state(profile, 1, 1);
  });
  Signals.register(owner, empty);
  Presentations.registerSignalProvider(owner, function(entity, model) {
    if (!(entity instanceof Player)) return null;
    var profile = null;
    for (var p = 0; p < profiles.length; p++) {
      if (String(model) === String(profiles[p].model)) { profile = profiles[p]; break; }
    }
    if (!profile) return null;
    if (!entity.isFallFlying()) return profile.idle;
    var inventory = Curios.getCuriosInventory(entity).resolve().orElse(null);
    var slot = inventory && inventory.getCurios().get('booster');
    if (!slot) return profile.idle;
    var stacks = slot.getStacks();
    for (var i = 0; i < stacks.getSlots(); i++) {
      var stack = stacks.getStackInSlot(i);
      if (!stack.isEmpty() && String(stack.id) === String(profile.item)) {
        var nbt = stack.getNbt();
        return nbt && Number(nbt.Active) === 1 ? profile.boost : profile.glide;
      }
    }
    return profile.idle;
  });
})();
