// requires: mmdskin
;(function () {
    // Shared by the immediate client cut and the authoritative wear calculation.
    global.restBattleDamageHoleShape = function (style, severity, radiusScale, sizing) {
        function clamp(value, min, max) { return Math.min(max, Math.max(min, value)) }
        var strengthBase = typeof style.strengthBase === 'number' ? style.strengthBase : 0.28
        var strengthPerSeverity = typeof style.strengthPerSeverity === 'number' ? style.strengthPerSeverity : 0.64
        var strength = clamp(strengthBase + strengthPerSeverity * severity, 0.1, 0.98)
        var scale = (0.9 + 1.35 * severity) * radiusScale
        if (sizing) {
            var axes = style.radii.slice().sort(function (a, b) { return b-a })
            var area = 3.141592653589793 * axes[0] * axes[1] * strength
            var low = sizing.minScale * radiusScale
            var high = Math.min(sizing.maxScale * radiusScale, sizing.maxRadius / axes[0])
            if (sizing.area < area * low * low * 0.5) return null
            scale = clamp(Math.sqrt(sizing.area / area), low, Math.max(low, high))
        }
        return {strength:strength,radii:style.radii.map(function (radius) { return radius * scale })}
    }

    global.restBattleDamageMergedHole = function (previous, center, shape, maxRadius, wearSized) {
        return {
            radii:previous.radii.map(function (r,i) {
                var cap = wearSized ? Math.max(maxRadius,r) : maxRadius
                return Math.min(cap,Math.max(r,shape.radii[i])+0.18*shape.radii[i])
            }),
            center:previous.center.map(function (v,i) { return v+(center[i]-v)*0.25 }),
            strength:Math.min(0.92,Math.max(previous.strength,shape.strength)+shape.strength*0.17)
        }
    }

    var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS')
    if (!KubeJS.getStartupScriptManager().firstLoad) return

    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var ServerPlayer = Java.loadClass('net.minecraft.server.level.ServerPlayer')
    var ThrownPotion = Java.loadClass('net.minecraft.world.entity.projectile.ThrownPotion')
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
    function healingPotion(stack) {
        if (!stack || String(stack.id) === 'minecraft:air' || typeof stack.getTag !== 'function') return false
        var tag = stack.getTag(), potion = tag && String(tag.getString('Potion') || '')
        return potion === 'minecraft:healing' || potion === 'minecraft:strong_healing'
    }
    ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingEntityUseItemEvent$Finish', function (event) {
        if (!event.getEntity().level.isClientSide() && String(event.getItem().id) === 'minecraft:potion' &&
                healingPotion(event.getItem()) && global.restBattleDamageEvents)
            global.restBattleDamageEvents.healingPotion(event.getEntity())
    })
    ForgeEvents.onEvent('net.minecraftforge.event.entity.ProjectileImpactEvent', function (event) {
        var projectile = event.getProjectile()
        if (event.isCanceled() || !(projectile instanceof ThrownPotion) || projectile.level.isClientSide() ||
                !healingPotion(projectile.getItem()) || !global.restBattleDamageEvents) return
        var affected = projectile.level.getEntitiesOfClass(Living, projectile.getBoundingBox().inflate(4))
        for (var i = 0; i < affected.size(); i++) global.restBattleDamageEvents.healingPotion(affected.get(i))
    })
    if (Platform.isClientEnvironment()) {
        ForgeEvents.onEvent('net.minecraftforge.client.event.RenderLevelStageEvent', function (event) {
            if (global.restBattleDamageClient) global.restBattleDamageClient.render(event)
        })
    }
})()
