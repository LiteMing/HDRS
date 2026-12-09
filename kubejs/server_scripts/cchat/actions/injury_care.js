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
    var careRadius = Number(config.wounds && config.wounds.contactRadius) || 0.72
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
        var state = battle.getState(npc), model = state && state.model === sample.model && config.models[state.model]
        if (!state || !model) return false
        if (!toolAllowed(player, npc, drag, now)) return false
        var touched = point(sample.rest) ? sample.rest : null
        if (tool === 'bandage') {
            var matches = battle.findInjuries(npc, touched, careRadius)
            if (!matches.length) return false
            var injury = matches[0].injury
            if (injury.bandaged || (drag.bandagedInjuries && drag.bandagedInjuries[injury.id])) return false
            if (!battle.bandageInjury(npc, injury.id)) return false
            if (!drag.bandagedInjuries) drag.bandagedInjuries = Object.create(null)
            drag.bandagedInjuries[injury.id] = true
            removeOne(player)
            show(player, '已为' + state.parts[injury.part].label + '的伤处缠上绷带。')
            report(player,npc,drag,bandage,'WOUND_BANDAGED',state.parts[injury.part].label,Number(npc.level.getTime()))
            return true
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
