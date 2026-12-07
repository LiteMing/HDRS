// requires: mmdskin
;(function () {
    var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS')
    if (!KubeJS.getStartupScriptManager().firstLoad) return

    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var ServerPlayer = Java.loadClass('net.minecraft.server.level.ServerPlayer')
    var WeakHashMap = Java.loadClass('java.util.WeakHashMap')
    var HashSet = Java.loadClass('java.util.HashSet')
    var watchers = new WeakHashMap()
    var key = 'rest:battle_damage'

    // Keep Forge's entity tracking across server-script reloads.
    global.restBattleDamageViewers = function (entity) {
        var players = [], set = watchers.get(entity)
        if (entity instanceof ServerPlayer) players.push(entity)
        if (set) {
            var iterator = set.iterator()
            while (iterator.hasNext()) {
                var viewer = iterator.next()
                if (!viewer.isRemoved() && viewer.level === entity.level && viewer !== entity) players.push(viewer)
            }
        }
        return players
    }
    ForgeEvents.onEvent('net.minecraftforge.event.entity.player.PlayerEvent$StartTracking', function (event) {
        var entity = event.getTarget(), viewer = event.getEntity()
        if (!(entity instanceof Living) || !(viewer instanceof ServerPlayer)) return
        var set = watchers.get(entity)
        if (!set) { set = new HashSet(); watchers.put(entity, set) }
        set.add(viewer)
        if (global.restBattleDamageEvents) global.restBattleDamageEvents.startTracking(entity, viewer)
    })
    ForgeEvents.onEvent('net.minecraftforge.event.entity.player.PlayerEvent$StopTracking', function (event) {
        var entity = event.getTarget(), set = watchers.get(entity)
        if (!set) return
        set.remove(event.getEntity())
        if (set.isEmpty()) watchers.remove(entity)
    })
    ForgeEvents.onEvent('net.minecraftforge.event.entity.player.PlayerEvent$Clone', function (event) {
        var old = event.getOriginal().getPersistentData()
        if (old.contains(key, 10)) event.getEntity().getPersistentData().put(key, old.getCompound(key).copy())
    })
    ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingDamageEvent', function (event) {
        if (!event.getEntity().level.isClientSide() && global.restBattleDamageEvents) global.restBattleDamageEvents.damage(event)
    })
    if (Platform.isClientEnvironment()) {
        ForgeEvents.onEvent('net.minecraftforge.client.event.RenderLevelStageEvent', function (event) {
            if (global.restBattleDamageClient) global.restBattleDamageClient.render(event)
        })
    }
})()
