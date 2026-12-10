// priority: -20
// requires: mmdskin
;(function () {
    var needle = 'kubejs:sewing_needle'
    var Sounds = Java.loadClass('net.minecraft.sounds.SoundEvents')
    var UUID = Java.loadClass('java.util.UUID')
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var settings = config.mending
    var lastPrick = Object.create(null)
    // Touching holes of one garment are one tear (startup battle_damage_events.js). Sewing it takes
    // members^groupSlowdown times as long as a single hole: 0 = as fast as one hole, 1 = as slow as each in turn.
    var groupTouch = typeof settings.groupTouch === 'number' && settings.groupTouch > 0 ? settings.groupTouch : 1
    var groupSlowdown = typeof settings.groupSlowdown === 'number' && settings.groupSlowdown >= 0 ? settings.groupSlowdown : 0.5
    function groups(state) {
        return global.restBattleDamageHoleGroups ? global.restBattleDamageHoleGroups(state.holes, groupTouch) :
            state.holes.map(function (hole) { return {id: hole.id, part: hole.part, holes: [hole], strength: hole.strength} })
    }
    function groupOf(state, hole) {
        var all = groups(state)
        for (var i = 0; i < all.length; i++) if (all[i].holes.indexOf(hole) >= 0) return all[i]
        return {id: hole.id, part: hole.part, holes: [hole], strength: hole.strength}
    }
    function tearLabel(region, group) {
        var count = group.holes.length
        return region + ' · 破口 ' + Math.max(1, Math.round(group.strength * 100)) + '%' + (count > 1 ? '（' + count + ' 处相连）' : '')
    }

    function point(value) {
        return Array.isArray(value) && value.length === 3 && value.every(function (n) {
            return typeof n === 'number' && isFinite(n)
        })
    }
    function distanceSquared(a, b) {
        var x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]
        return x*x + y*y + z*z
    }
    function distanceToBounds(p, bounds) {
        var sum = 0
        for (var i = 0; i < 3; i++) {
            var delta = Math.max(bounds.min[i] - p[i], p[i] - bounds.max[i], 0)
            sum += delta * delta
        }
        return sum
    }
    function mendablePart(part) {
        return !!part && !part.hiddenByDamage && !part.hidden && part.durability < part.maxDurability
    }
    function mendable(state) {
        return !!state && (state.holes.length > 0 || Object.keys(state.parts).some(function (id) {
            return mendablePart(state.parts[id])
        }))
    }
    function nearestHole(state, p, id) {
        var best = null, least = Infinity
        state.holes.forEach(function (hole) {
            if (id != null && hole.id !== id) return
            var reach = Math.max(settings.holeMinimumReach, Math.max.apply(null, hole.radii) * settings.holeReachScale)
            var d = distanceSquared(hole.center, p)
            if (d <= reach * reach && d < least) { best = hole; least = d }
        })
        return best
    }
    // Sewing over cut-off cloth closes the hole that severed it; the cloth comes back as that hole closes.
    function fillOwner(state, p) {
        var best = null, least = Infinity
        ;(state.fills || []).forEach(function (fill) {
            var reach = fill.radii[0] + settings.holeMinimumReach * 0.5, d = distanceSquared(fill.center, p)
            if (d <= reach * reach && d < least) { best = fill; least = d }
        })
        if (!best) return null
        for (var i = 0; i < state.holes.length; i++) if (state.holes[i].id === best.hole) return state.holes[i]
        return null
    }
    function canMendPart(state, id) {
        var row = state.parts[id]
        return mendablePart(row) && !state.holes.some(function (hole) { return hole.part === id })
    }
    function nearestPart(state, model, p) {
        var best = null, edge = settings.partReach * settings.partReach, center = Infinity
        Object.keys(model.parts).forEach(function (id) {
            if (!canMendPart(state, id)) return
            var part = model.parts[id], d = distanceToBounds(p, part.restBounds), c = distanceSquared(p, part.fallbackCenter)
            if (d < edge || (d === edge && c < center)) { best = id; edge = d; center = c }
        })
        return best
    }
    function pick(state, model, m) {
        var onMesh = point(m.rest) && point(m.world) && distanceToBounds(m.rest, model.restBounds) <= 0.01
        var hole = onMesh && nearestHole(state, m.rest)
        if (!hole && onMesh) hole = fillOwner(state, m.rest)
        if (hole) return {hole: hole, part: hole.part, rest: m.rest, world: m.world}
        var guide = m.mendGuide
        if (guide && typeof guide.id === 'string' && point(guide.rest) && point(guide.world)) {
            hole = nearestHole(state, guide.rest, guide.id)
            if (hole) return {hole: hole, part: hole.part, rest: guide.rest, world: guide.world}
            var part = Object.prototype.hasOwnProperty.call(model.parts, guide.id) && model.parts[guide.id]
            if (part && canMendPart(state, guide.id) &&
                    distanceSquared(guide.rest, part.fallbackCenter) <= settings.partReach * settings.partReach)
                return {part: guide.id, rest: guide.rest, world: guide.world}
        }
        var id = onMesh && nearestPart(state, model, m.rest)
        return id ? {part: id, rest: m.rest, world: m.world} : null
    }
    function feedback(player, drag, m, kind, label, part, percent) {
        player.sendData('rest:feeding_mend', {json: JSON.stringify({epoch: m.epoch, id: drag.id,
            target: m.target, model: m.model, kind: kind, label: label, part: part, percent: percent})})
    }
    function effect(npc, world, prick) {
        npc.level.playSound(null, world[0], world[1], world[2], prick ? Sounds.EXPERIENCE_ORB_PICKUP : Sounds.WOOL_PLACE,
            npc.getSoundSource(), prick ? 0.25 : 0.30, prick ? 1.65 : 1.15)
    }
    function report(player, npc, drag, kind, region, part, milestone, restoredAll) {
        if (player === npc) return
        if (global.bridgeFeedingFact) {
            try {
                global.bridgeFeedingFact({npc: String(npc.uuid), player: String(player.uuid),
                    dimension: String(npc.level.dimension), gameTick: Number(npc.level.getTime()),
                    item: needle, count: 0, drag: drag.id, receipt: String(UUID.randomUUID()),
                    outcome: kind, region: region, part: part, milestone: milestone, restoredAll: restoredAll})
            } catch (error) { console.error('[Clothes Mending] perception failed: ' + error) }
        }
        if (kind === 'CLOTHES_MENDED' && global.cchatWishes) {
            try { global.cchatWishes.reportAction(player, npc, kind, {part: part, restoredAll: restoredAll}) }
            catch (error) { console.error('[Clothes Mending] wish action failed: ' + error) }
        }
    }
    // Logs each silent miss once per drag so an in-game "the needle does nothing" can be traced.
    function miss(drag, reason) {
        if (!drag.mendMisses) drag.mendMisses = Object.create(null)
        if (drag.mendMisses[reason]) return
        drag.mendMisses[reason] = true
        console.info('[Clothes Mending] sample ignored drag=' + drag.id + ' reason=' + reason)
    }
    function contact(player, npc, drag, m, now) {
        var target = String(npc.uuid), actor = String(player.uuid)
        if (drag.item !== needle || m.target !== target) {
            miss(drag, 'target')
            drag.path = null
            return
        }
        var battle = global.restBattleDamage, state = battle && battle.getState(npc)
        var model = state && state.model === m.model && (typeof battle.modelConfig === 'function' ?
            battle.modelConfig(state.model) : config.models[state.model])
        var selected = model && pick(state, model, m)
        if (!selected) {
            miss(drag, !state ? 'no_damage_state' : !model ? 'model ' + m.model + ' vs ' + state.model :
                !mendable(state) ? 'nothing_to_mend' : 'no_hole_or_part_near')
            drag.path = null
            return
        }
        if (actor !== target && (!global.restCareTools || !global.restCareTools.contact(player,npc,drag,now))) {
            miss(drag, 'consent')
            drag.path = null
            return
        }
        var hole = selected.hole, part = selected.part, row = state.parts[part], region = row.label
        var tear = hole && groupOf(state, hole)
        var members = tear ? tear.holes.map(function (h) { return h.id }) : [part]
        var kind = hole ? 'hole' : 'part', id = hole ? hole.id : part
        var path = drag.path
        var prev = path && path.target === target && path.model === state.model && path.mend
        var dt = prev ? now - prev.tick : 0
        if (prev && dt <= 0) return
        var continuous = prev && dt <= 3
        // Moving across the holes of one tear keeps sewing the same tear.
        var same = continuous && prev.kind === kind && members.some(function (member) { return (prev.members || [prev.id]).indexOf(member) >= 0 })
        var mend = {kind: kind, id: id, members: members, tick: now, point: selected.rest}
        drag.path = {target: target, model: state.model, last: now, mend: mend}
        if (!continuous) return
        var step = Math.sqrt(distanceSquared(selected.rest, prev.point))
        var skin = Array.isArray(model.skinMaterials) && model.skinMaterials.indexOf(m.materialName) >= 0
        if (skin && step / dt >= 1.15) {
            if (lastPrick[actor] == null || now - lastPrick[actor] >= 16) {
                lastPrick[actor] = now
                effect(npc, selected.world, true)
                feedback(player, drag, m, 'prick', '针尖碰到皮肤了，放慢些', part)
                report(player, npc, drag, 'SEWING_PRICK', region, part)
            }
            return
        }
        if (!same || step < 0.025 || step > 1.85) {
            miss(drag, !same ? 'switched_target' : step < 0.025 ? 'not_moving' : 'jumped')
            return
        }
        var slow = hole ? Math.pow(members.length, groupSlowdown) : 1
        var next = !hole ? battle.mendPart(npc, part, step * settings.partMendPerPmxUnit) :
            members.length > 1 && battle.mendHoles ? battle.mendHoles(npc, members, step * settings.holeMendPerPmxUnit / slow) :
            battle.mendHole(npc, id, step * settings.holeMendPerPmxUnit)
        if (!next) return
        var updated = next.parts[part]
        var left = hole ? next.holes.filter(function (candidate) { return members.indexOf(candidate.id) >= 0 }) : []
        var remaining = left.length ? groupOf(next, left[0]) : null
        var label, percent, milestone
        if (hole && !remaining) milestone = 'closed'
        else if (!mendablePart(updated)) milestone = 'repaired'
        if (remaining) {
            percent = Math.max(1, Math.round(remaining.strength * 100))
            label = tearLabel(region, remaining)
        } else {
            percent = Math.min(99, Math.round(100 * updated.durability / updated.maxDurability))
            label = region + ' · 受损 ' + percent + '%'
        }
        if (!milestone && drag.mendEffect != null && now - drag.mendEffect < 5) return
        drag.mendEffect = now
        effect(npc, selected.world, false)
        if (milestone) {
            var restoredAll = !mendable(next)
            var hasDestroyed = Object.keys(next.parts).some(function (id) { return next.parts[id].hiddenByDamage })
            if (restoredAll) label = hasDestroyed ? '可修补衣物已全部修好（损毁部件需重制穿戴）' : '衣物已全部修好'
            else label = region + (milestone === 'closed' ? ' · 破口已缝合' : ' · 已修好')
            feedback(player, drag, m, milestone, label, part, 100)
            report(player, npc, drag, 'CLOTHES_MENDED', region, part, milestone, restoredAll)
        } else feedback(player, drag, m, 'progress', label, part, percent)
    }

    var api = global.restClothesMending = {contact: contact}
    var toolBus = global.restSurfaceToolBus
    if (toolBus) toolBus.register('sewing_needle',{id:'sewing_needle',exclusive:true,guidedSamples:true,match:function (id) { return id === needle },allowSleeping:true,
        onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
    PlayerEvents.loggedOut(function (event) { delete lastPrick[String(event.player.uuid)] })
    ServerEvents.unloaded(function () { lastPrick = Object.create(null) })
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (global.restClothesMending === api) delete global.restClothesMending
        if (toolBus) toolBus.unregister('sewing_needle')
        lastPrick = Object.create(null)
    })
    // The wish runtime loads first and owns both registries for the lifetime of that script generation.
    var wishes = global.cchatWishes
    if (wishes && !wishes.clothesMendingRegistered) {
        wishes.registerStateProvider('battle_damage', function (npc) {
            return {clothesDamaged: mendable(global.restBattleDamage && global.restBattleDamage.getState(npc))}
        })
        wishes.registerNpcWish({id: 'rest:npc_mend_clothes', title: '缝补破损的衣裳', scope: 'global', npcFilter: '*',
            triggerCondition: 'CLOTHES_DAMAGED', completeActions: ['CLOTHES_MENDED'],
            reward: {metrics: {'rest:affection': 1.25, 'rest:trust': 0.6, 'rest:mood': 24}, points: 22},
            perception: '刚才战斗把衣服弄破了，有点不自在，真希望能有信任的人拿裁缝针线帮忙缝补一下。'})
        wishes.clothesMendingRegistered = true
    }
})()
