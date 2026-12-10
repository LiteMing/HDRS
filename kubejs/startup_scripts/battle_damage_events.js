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

    // Holes of one garment that touch form one tear to mend: centres within the sum of their longest radii
    // (times touch), on the same cloth wall (normals within 60 degrees). Opposite walls of a sleeve stay apart.
    // Returns groups oldest-first: {id, part, holes, center, strength}; strength is area-weighted.
    global.restBattleDamageHoleGroups = function (holes, touch) {
        var list = Array.isArray(holes) ? holes : [], n = list.length, parent = []
        var reach = typeof touch === 'number' && touch > 0 ? touch : 1
        for (var i = 0; i < n; i++) parent.push(i)
        function root(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
        // Mending shrinks radii by strength^0.25 (battle_damage shrink), so this size, and the tear, hold while sewing.
        function longest(h) { return Math.max(h.radii[0], h.radii[1], h.radii[2]) / Math.pow(Math.max(0.001, h.strength), 0.25) }
        for (var a = 0; a < n; a++) for (var b = a + 1; b < n; b++) {
            var p = list[a], q = list[b]
            if (p.part !== q.part) continue
            var dx = p.center[0] - q.center[0], dy = p.center[1] - q.center[1], dz = p.center[2] - q.center[2]
            var limit = (longest(p) + longest(q)) * reach
            if (dx * dx + dy * dy + dz * dz > limit * limit) continue
            if (p.normal && q.normal && p.normal[0] * q.normal[0] + p.normal[1] * q.normal[1] + p.normal[2] * q.normal[2] < 0.5) continue
            parent[root(b)] = root(a)
        }
        var byRoot = Object.create(null), groups = []
        for (var k = 0; k < n; k++) {
            var r = root(k), g = byRoot[r]
            if (!g) { g = byRoot[r] = {id: list[k].id, part: list[k].part, holes: []}; groups.push(g) }
            g.holes.push(list[k])
        }
        groups.forEach(function (g) {
            var weight = 0, sum = [0, 0, 0], strength = 0
            g.holes.forEach(function (h) {
                var w = Math.max(1e-6, h.radii[0] * h.radii[1])
                weight += w; strength += w * h.strength
                for (var i = 0; i < 3; i++) sum[i] += w * h.center[i]
            })
            g.center = sum.map(function (v) { return v / weight })
            g.strength = strength / weight
        })
        return groups
    }

    // Cutouts are axis-aligned ellipsoids in rest space, so a slash must put its long and thin axes in the cloth's
    // tangent plane: on a side-facing sleeve or hem the old x-long cut showed only its 0.13 x 0.3 end, a round dot.
    // The cut runs horizontally (long along x or z) and thin vertically.
    global.restBattleDamageOrientSlash = function (radii, normal) {
        if (!Array.isArray(normal) || normal.length !== 3) return radii
        var long = Math.max(radii[0], radii[2]), depth = Math.min(radii[0], radii[2]), thin = radii[1]
        var ax = Math.abs(normal[0]), ay = Math.abs(normal[1]), az = Math.abs(normal[2])
        // Upward-facing cloth (a draped scarf, a shoulder) keeps the style's own axes: there the depth axis along the
        // normal clips curved folds, and the 0.3 width still reads as a long cut.
        if (ay >= ax && ay >= az) return radii
        return ax > az ? [depth, thin, long] : [long, thin, depth]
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
