// priority: -20
// requires: mmdskin
;(function () {
    var needle = 'kubejs:sewing_needle'
    var Sounds = Java.loadClass('net.minecraft.sounds.SoundEvents')
    var Particles = Java.loadClass('net.minecraft.core.particles.ParticleTypes')
    var UUID = Java.loadClass('java.util.UUID')
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var settings = config.mending
    var skinMaterials = ['肌', '身体', 'Body', '肌1', '肌2']
    var lastPrick = Object.create(null)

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
    function damagedPart(part) { return part.hiddenByDamage || part.durability < part.maxDurability }
    function damaged(state) {
        return !!state && (state.stage > 0 || state.holes.length > 0 || Object.keys(state.parts).some(function (id) {
            return damagedPart(state.parts[id])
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
    function canMendPart(state, id) {
        var row = state.parts[id]
        return row && (row.hiddenByDamage || (damagedPart(row) &&
            !state.holes.some(function (hole) { return hole.part === id })))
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
        npc.level.sendParticles(prick ? Particles.CRIT : Particles.WAX_ON, world[0], world[1], world[2],
            prick ? 4 : 2, 0.025, 0.025, 0.025, 0.012)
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
    function contact(player, npc, drag, m, now) {
        var target = String(npc.uuid), actor = String(player.uuid)
        if (drag.item !== needle || m.target !== target) {
            drag.path = null
            return
        }
        var bodyState = actor !== target && global.bodyContactState ? global.bodyContactState(npc, player) : null
        var unaware = !!bodyState && (bodyState.sleeping === true || bodyState.hypnotized === true)
        var permitted = actor === target || unaware || (!!global.restMassagePermitted && global.restMassagePermitted(actor, target))
        if (!permitted) {
            drag.path = null
            if (drag.mendDenyTick == null || now - drag.mendDenyTick >= 20) {
                drag.mendDenyTick = now
                feedback(player, drag, m, 'denied', '对方清醒着，请先获得触摸许可再缝补', null)
            }
            return
        }
        var battle = global.restBattleDamage, state = battle && battle.getState(npc)
        var model = state && state.model === m.model && config.models[state.model]
        var selected = model && pick(state, model, m)
        if (!selected) { drag.path = null; return }
        var hole = selected.hole, part = selected.part, row = state.parts[part], region = row.label
        var kind = hole ? 'hole' : 'part', id = hole ? hole.id : part
        var path = drag.path
        var prev = path && path.target === target && path.model === state.model && path.mend
        var dt = prev ? now - prev.tick : 0
        if (prev && dt <= 0) return
        var continuous = prev && dt <= 3
        var same = continuous && prev.id === id && prev.kind === kind
        var mend = {kind: kind, id: id, tick: now, point: selected.rest, travel: same ? prev.travel : 0}
        drag.path = {target: target, model: state.model, last: now, mend: mend}
        if (!continuous) return
        var step = Math.sqrt(distanceSquared(selected.rest, prev.point))
        var skin = skinMaterials.indexOf(m.materialName) >= 0 || (model.skinMaterials || []).indexOf(m.materialName) >= 0
        if (skin && step / dt >= 1.15) {
            if (lastPrick[actor] == null || now - lastPrick[actor] >= 16) {
                lastPrick[actor] = now
                effect(npc, selected.world, true)
                feedback(player, drag, m, 'prick', '针尖碰到皮肤了，放慢些', part)
                report(player, npc, drag, 'SEWING_PRICK', region, part)
            }
            return
        }
        if (!same || step < 0.025 || step > 1.85) return
        mend.travel += step
        var next = null, label, percent, milestone
        if (row.hiddenByDamage && mend.travel < settings.restoreTravel) {
            percent = Math.floor(100 * mend.travel / settings.restoreTravel)
            label = region + ' · 复原 ' + percent + '%'
        } else {
            next = hole ? battle.mendHole(npc, id, step * settings.holeMendPerPmxUnit) :
                battle.mendPart(npc, part, (row.hiddenByDamage ? mend.travel : step) * settings.partMendPerPmxUnit)
            if (!next) return
            var updated = next.parts[part]
            var remaining = hole && next.holes.filter(function (candidate) { return candidate.id === id })[0]
            if (hole && !remaining) milestone = 'closed'
            else if (row.hiddenByDamage && !updated.hiddenByDamage) milestone = 'restored'
            else if (!damagedPart(updated)) milestone = 'repaired'
            if (remaining) {
                percent = Math.max(1, Math.round(remaining.strength * 100))
                label = region + ' · 破口 ' + percent + '%'
            } else {
                percent = Math.min(99, Math.round(100 * updated.durability / updated.maxDurability))
                label = region + ' · 受损 ' + percent + '%'
            }
        }
        if (!milestone && drag.mendEffect != null && now - drag.mendEffect < 5) return
        drag.mendEffect = now
        effect(npc, selected.world, false)
        if (milestone) {
            var restoredAll = !damaged(next)
            label = restoredAll ? '衣物已全部修好' : region + (milestone === 'restored' ? ' · 已复原，继续缝合破口' :
                milestone === 'closed' ? ' · 破口已缝合' : ' · 已修好')
            feedback(player, drag, m, milestone, label, part, milestone === 'restored' ? percent : 100)
            report(player, npc, drag, 'CLOTHES_MENDED', region, part, milestone, restoredAll)
        } else feedback(player, drag, m, 'progress', label, part, percent)
    }

    var api = global.restClothesMending = {contact: contact}
    PlayerEvents.loggedOut(function (event) { delete lastPrick[String(event.player.uuid)] })
    ServerEvents.unloaded(function () { lastPrick = Object.create(null) })
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (global.restClothesMending === api) delete global.restClothesMending
        lastPrick = Object.create(null)
    })
    // The wish runtime loads first and owns both registries for the lifetime of that script generation.
    var wishes = global.cchatWishes
    if (wishes && !wishes.clothesMendingRegistered) {
        wishes.registerStateProvider('battle_damage', function (npc) {
            return {clothesDamaged: damaged(global.restBattleDamage && global.restBattleDamage.getState(npc))}
        })
        wishes.registerNpcWish({id: 'rest:npc_mend_clothes', title: '缝补破损的衣裳', scope: 'global', npcFilter: '*',
            triggerCondition: 'CLOTHES_DAMAGED', completeActions: ['CLOTHES_MENDED'],
            reward: {metrics: {'rest:affection': 5, 'rest:trust': 5, 'rest:mood': 24}, points: 22},
            perception: '刚才战斗把衣服弄破了，有点不自在，真希望能有信任的人拿裁缝针线帮忙缝补一下。'})
        wishes.clothesMendingRegistered = true
    }
})()
