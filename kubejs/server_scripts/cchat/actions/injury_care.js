// priority: -15
// requires: mmdskin
;(function () {
    var FluidTags = Java.loadClass('net.minecraft.tags.FluidTags')
    var Fluids = Java.loadClass('net.minecraftforge.registries.ForgeRegistries').FLUIDS
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var ClipContext = Java.loadClass('net.minecraft.world.level.ClipContext')
    var ClipBlock = Java.loadClass('net.minecraft.world.level.ClipContext$Block')
    var ClipFluid = Java.loadClass('net.minecraft.world.level.ClipContext$Fluid')
    var Hand = Java.loadClass('net.minecraft.world.InteractionHand')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var UUID = Java.loadClass('java.util.UUID')
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var bandage = 'kubejs:bandage'
    var brush = global.restSurfaceBrush
    // The bandage is a roll: left click marks where a wrap starts, right click where it ends; it wears by the length
    // laid (wounds.bandage.perUnit per PMX unit) and is used up when its durability runs out.
    var bandageCfg = config.wounds && config.wounds.bandage || {}
    var perUnit = Math.max(0.1, Number(bandageCfg.perUnit) || 4)
    var maxLength = Math.max(0.5, Number(bandageCfg.maxLength) || 8)
    // Brush wetness gained per PMX unit of water wiped off a wet NPC: about two body-length strokes reach the
    // wet threshold, after which the brush wets instead of drying.
    var absorbPerUnit = .03
    // Brush wetness gained per unit of doused water it soaks up (a fully wet capsule gives up half per pass).
    var absorbPerWater = .12

    function kind(item) {
        if (item === bandage) return 'bandage'
        if (brush.matches(item)) return 'cleaning'
        return ''
    }
    function point(value) {
        return Array.isArray(value) && value.length === 3 && value.every(function (n) {
            return typeof n === 'number' && isFinite(n)
        })
    }
    function show(player, text) {
        player.displayClientMessage(Component.literal(text), true)
    }
    function toolAllowed(player, npc, drag, now) {
        if (player === npc) return true
        return !!global.restCareTools && global.restCareTools.contact(player, npc, drag, now)
    }
    function removeOne(player) {
        player.inventory.removeItem(Number(player.inventory.selected), 1)
        player.inventoryMenu.broadcastChanges()
    }
    function damageCleaner(player) {
        var held = player.mainHandItem
        var next = Number(held.getDamageValue()) + 1
        held.setDamageValue(Math.min(next, Number(held.getMaxDamage()) - 1))
        if (brush.saturated(held)) show(player,'刷毛已饱和，将用擦下来的混色上色。右键水源冲洗。')
    }
    // Creative players lay wraps without wearing the roll.
    function creative(player) {
        try { return typeof player.isCreative === 'function' && !!player.isCreative() } catch (ignored) { return false }
    }
    // Bandage left on the held roll, in durability points (unlimited in creative).
    function rollLeft(held, player) {
        if (player && creative(player)) return Infinity
        return Math.max(0, Number(held.getMaxDamage()) - Number(held.getDamageValue()))
    }
    // Wears the roll by `cost`; a roll worn through is used up. Returns true when it was.
    function useRoll(player, drag, cost) {
        if (creative(player)) return false
        var held = player.mainHandItem, next = Number(held.getDamageValue()) + cost
        if (next >= Number(held.getMaxDamage())) {
            removeOne(player)
            return true
        }
        held.setDamageValue(next)
        drag.stack = held.copyWithCount(1)
        player.inventoryMenu.broadcastChanges()
        return false
    }
    function wrapContact(player, npc, drag, sample, now, battle, state, model) {
        var action = sample.wrap, touched = point(sample.rest) ? sample.rest : null
        if (action === 'remove') {
            var off = touched && battle.removeWrapAt(npc, touched)
            if (!off) { show(player, '这里没有缠着的绷带。'); return declined(drag, 'no_wrap') }
            show(player, '拆下了一段绷带。')
            return true
        }
        if (action === 'cancel') {
            if (drag.wrapStart) show(player, '已取消起点。')
            drag.wrapStart = null
            return true
        }
        if (action !== 'start' && action !== 'end') return declined(drag, 'no_wrap_action')
        if (!touched || (model.skinMaterials || []).indexOf(String(sample.materialName)) < 0) {
            show(player, '绷带只能缠在皮肤上。')
            return declined(drag, 'not_skin')
        }
        if (action === 'start') {
            drag.wrapStart = {target: String(npc.uuid), model: String(sample.model), rest: touched.slice(),
                where: bodyWord(sample)}
            show(player, '已选起点，再次左键选择终点，右键取消。')
            return true
        }
        var start = drag.wrapStart, held = player.mainHandItem, left = rollLeft(held, player)
        if (!start || start.target !== String(npc.uuid) || start.model !== String(sample.model)) {
            show(player, '先左键选择起点。')
            return declined(drag, 'no_start')
        }
        if (left <= 0) return declined(drag, 'roll_empty')
        // A roll with little left lays a shorter wrap, cut where it runs out.
        var band = battle.wrapPath(npc, start.rest, touched, Math.min(maxLength, left / perUnit))
        if (!band) {
            show(player, '两处之间没有连着的皮肤，缠不过去。')
            return declined(drag, 'no_path')
        }
        var laid = battle.addWrap(npc, band)
        if (!laid) return declined(drag, 'not_laid')
        drag.wrapStart = null
        var usedUp = useRoll(player, drag, Math.max(1, Math.min(left, Math.ceil(band.length * perUnit - 1e-6))))
        var covered = laid.covered.length
        var where = covered ? state.injuries.filter(function (injury) { return injury.id === laid.covered[0] })[0] : null
        // Where the wrap lies on the body (the bones under its two ends), not the garment the wound was hit through.
        var from = start.where, to = bodyWord(sample)
        var label = from && to && from !== to ? from + '到' + to : from || to ||
            (where && state.parts[where.part] ? state.parts[where.part].label : '')
        show(player, (covered ? '用绷带缠住了' + (label ? label + '的' : '') + covered + '处伤口。' : '缠上了一段绷带。') +
            (usedUp ? '绷带用完了。' : ''))
        if (covered) report(player, npc, drag, bandage, 'WOUND_BANDAGED', label, Number(npc.level.getTime()))
        return true
    }
    // Body-part word of a skin sample from the bone its triangle is weighted to (cchat_pmx_touch_urge.js), '' if none.
    function bodyWord(sample) {
        var name = global.cchatPmxBodyPart
        if (typeof name !== 'function' || !sample || typeof sample.bone !== 'string' || !sample.bone) return ''
        try {
            var word = String(name(String(sample.materialName || ''), sample.bone, '', String(sample.model || '')) || '')
            return /^(?:左|右)?$/.test(word) ? '' : word
        } catch (ignored) { return '' }
    }
    function report(player, npc, drag, item, outcome, part, gameTick, itemName) {
        if (player === npc || !global.bridgeFeedingFact) return
        try {
            global.bridgeFeedingFact({npc: String(npc.uuid), player: String(player.uuid), playerName: String(player.username),
                dimension: String(npc.level.dimension), gameTick: gameTick, item: item, count: 0, drag: String(drag.id),
                receipt: String(UUID.randomUUID()), outcome: outcome, region: part, itemName: itemName})
        } catch (error) { console.error('[Injury Care] perception failed: ' + error) }
    }
    function note(message) { if (typeof console.info === 'function') console.info(message) }
    // Logs why a care tool did nothing, once per drag and reason, so a "brush stopped working" report is traceable.
    function declined(drag, reason) {
        if (!drag.careDeclines) drag.careDeclines = Object.create(null)
        if (!drag.careDeclines[reason]) note('[Injury Care] sample declined drag=' + drag.id + ' item=' + drag.item + ' reason=' + reason)
        drag.careDeclines[reason] = true
        return false
    }
    function contact(player, npc, drag, sample, now) {
        var tool = kind(drag.item), battle = global.restBattleDamage
        if (!tool || !point(sample.rest) || !sample.model || !sample.materialName ||
                String(npc.uuid) !== String(sample.target) || drag.item !== String(player.mainHandItem.id)) return false
        if (tool === 'cleaning') {
            if (!toolAllowed(player,npc,drag,now)) return declined(drag, 'consent')
            var mode = brush.mode(player), touchedPoint = sample.rest
            if (mode.key === 'bristles' && !drag.saturationLogged) {
                drag.saturationLogged = true
                note('[Injury Care] brush saturated drag=' + drag.id + ' paints its collected pigment until rinsed')
            }
            var start = strokeStart(drag,sample,mode)
            var seed = (Number(drag.id)*1103515245)|0
            if (mode.id === 'paint') {
                var painted = Canvas.stampPaint(npc,sample.model,sample.materialName,Canvas.BRUSH_PEN,
                    start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],.14,.92,mode.rgb,seed)
                return !!painted && painted.hitAny() || declined(drag, 'paint_missed')
            }
            if (mode.id === 'liquid') {
                // Lava and other liquids leave their own film and residue; water is handled below.
                if (wetStroke(drag,sample,mode,now))
                    Canvas.stampFluid(npc,sample.model,sample.materialName,mode.key,
                        start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                        .36,mode.rgb,mode.residue || 0,seed)
                return true
            }
            // Water renders as the rain material on the client: a wet brush soaks, a dry one wipes and soaks it up.
            var water = global.restSurfaceWater, wet = mode.key === 'wet' || mode.key === 'soaked', wiped = 0
            if (wet) {
                if (water && wetStroke(drag,sample,mode,now))
                    water.douse(npc,sample,start,touchedPoint,.42,mode.key === 'soaked' ? 1 : .35 + .55 * mode.wet,
                        'brush/' + drag.id + '/' + (sample.stroke || ''),now)
            } else if (water) {
                // Only water that is really there wets the brush: rain on this NPC, or doused water it soaks up.
                var wipe = water.wipe(player,npc,drag,sample,now)
                wiped = wipe ? wipe.length : 0
                var gained = wipe ? wipe.length * absorbPerUnit * water.rainWetness(npc,now) + wipe.absorbed * absorbPerWater : 0
                if (gained > 0) {
                    brush.absorb(player.mainHandItem,gained,Number(player.level.getTime()))
                    drag.stack = player.mainHandItem.copyWithCount(1)
                    player.inventoryMenu.broadcastChanges()
                }
            }
            // Wet grime comes off more easily: up to 0.9 strength where the surface is soaked.
            var soaked = water ? Math.max(water.waterAt(npc,sample.model,sample.material,touchedPoint,now),
                water.rainWetness(npc,now)) : 0
            var channels = Canvas.CHANNEL_DIRT | Canvas.CHANNEL_BLOOD | Canvas.CHANNEL_PAINT
            var erased = Canvas.eraseMask(npc,sample.model,sample.materialName,channels,
                Canvas.BRUSH_SPONGE,start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                0.42,0.55 + 0.35 * Math.max(0, Math.min(1, soaked)),seed)
            if (!erased || !erased.hitAny()) return wet || wiped > 0 || declined(drag, 'nothing_to_erase')
            var held = player.mainHandItem
            brush.addPigment(held,erased)
            if (drag.lastCleanerWear == null || now - drag.lastCleanerWear >= 10) {
                damageCleaner(player)
                drag.lastCleanerWear = now
            }
            if (!drag.cleanReported) drag.cleanReported = Object.create(null)
            var outcome = Number(erased.removedDirt()) > 0 ? 'SPONGE_CLEAN' :
                Number(erased.removedBlood()) > 0 ? 'BLOOD_CLEANED' : ''
            if (outcome && !drag.cleanReported[outcome]) {
                report(player,npc,drag,String(drag.item),outcome,'表面',Number(npc.level.getTime()),'清洁刷')
                drag.cleanReported[outcome] = true
            }
            drag.stack = held.copyWithCount(1)
            player.inventoryMenu.broadcastChanges()
            return true
        }
        if (!battle) return false
        // The model's parts as battle_damage sees them (pack entry, its folder's sidecar, or derived from semantics).
        var state = battle.getState(npc)
        var model = state && state.model === sample.model && (typeof battle.modelConfig === 'function' ?
            battle.modelConfig(state.model) : config.models[state.model])
        if (!state || !model) return declined(drag, !state ? 'no_damage_state' : 'model ' + sample.model + ' vs ' + state.model)
        if (!toolAllowed(player, npc, drag, now)) return false
        if (tool === 'bandage') {
            return wrapContact(player, npc, drag, sample, now, battle, state, model)
        }
        return false
    }
    function wetStroke(drag,sample,mode,now) {
        var previous = drag.wetStroke
        if (previous && previous.target === sample.target && previous.model === sample.model &&
                previous.material === sample.materialName && previous.mode === mode.key && previous.stroke === sample.stroke &&
                distance(previous.rest,sample.rest) < .10 && (mode.residue || now - previous.tick < 12)) return false
        drag.wetStroke = {target:sample.target,model:sample.model,material:sample.materialName,
            mode:mode.key,stroke:sample.stroke,rest:sample.rest.slice(),tick:now}
        return true
    }
    function strokeStart(drag,sample,mode) {
        var previous = drag.prevStroke, rest = sample.rest
        var stroke = typeof sample.stroke === 'string' && sample.stroke.length <= 40 ? sample.stroke : null
        var key = mode.id+'/'+mode.key+'/'+(mode.rgb || 0)
        var start = previous && previous.target === sample.target && previous.model === sample.model &&
            previous.material === sample.materialName && previous.mode === key && previous.stroke === stroke &&
            distance(previous.rest,rest) < (stroke ? 3 : 1.2) ? previous.rest : rest
        drag.prevStroke = {target:sample.target,model:sample.model,material:sample.materialName,mode:key,rest:rest.slice(),stroke:stroke}
        return start
    }
    function distance(a,b) { var x=a[0]-b[0], y=a[1]-b[1], z=a[2]-b[2]; return Math.sqrt(x*x+y*y+z*z) }
    function canRefill(player, pos, world) {
        if (!player || !brush.matches(String(player.mainHandItem.id)) || !global.restResolveDraggedBlock) return false
        var hit = global.restResolveDraggedBlock(player,pos,world)
        return !!hit && isWaterSource(player.level,hit.getBlockPos())
    }
    function isWaterSource(level, pos) {
        var fluid = level.getFluidState(pos)
        return fluid.isSource() && Fluids.tags().getTag(FluidTags.WATER).contains(fluid.getType())
    }
    function refill(player, pos, world, drag) {
        if (!canRefill(player, pos, world)) return false
        rinse(player,drag)
        return true
    }
    function rinse(player, drag) {
        var held = player.mainHandItem
        brush.rinse(held, Number(player.level.getTime()))
        if (drag) drag.stack = held.copyWithCount(1)
        player.inventoryMenu.broadcastChanges()
        show(player, '表面刷已洗净并蘸水。')
    }
    function rinseAtLookedAtWater(event) {
        var player = event.player
        if (!player || !brush.matches(String(player.mainHandItem.id)) || (event.hand && event.hand !== Hand.MAIN_HAND)) return
        var eye = player.getEyePosition(), level = player.level
        var end = eye.add(player.getLookAngle().scale(player.getBlockReach()))
        var hit = level.clip(new ClipContext(eye,end,ClipBlock.OUTLINE,ClipFluid.SOURCE_ONLY,player))
        if (String(hit.getType()) !== 'BLOCK') return
        var pos = hit.getBlockPos()
        if (!level.mayInteract(player,pos) || !isWaterSource(level,pos)) return
        rinse(player,null)
        event.cancel()
    }

    global.restInjuryCare = {kind: kind, contact: contact, canRefill: canRefill, refill: refill}
    if (typeof BlockEvents !== 'undefined') BlockEvents.rightClicked(rinseAtLookedAtWater)
    if (typeof ItemEvents !== 'undefined') ItemEvents.rightClicked('kubejs:cleaning_brush',rinseAtLookedAtWater)
    var bus = global.restSurfaceToolBus
    if (bus) {
        bus.register('bandage', {id:'injury_care',careTool:true,exclusive:true,match:function (id) { return id === bandage },allowSleeping:true,
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
        bus.register('cleaning_brush', {id:'surface_brush',careTool:true,exclusive:true,match:brush.matches,allowSleeping:true,
            containerRefill:true,canRefill:canRefill,refill:refill,
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
    }
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (global.restInjuryCare && global.restInjuryCare.contact === contact) delete global.restInjuryCare
        if (bus) { bus.unregister('bandage'); bus.unregister('cleaning_brush') }
    })
})()
