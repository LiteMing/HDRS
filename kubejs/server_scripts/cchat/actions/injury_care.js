// priority: -15
// requires: mmdskin
;(function () {
    var BlockPos = Java.loadClass('net.minecraft.core.BlockPos')
    var FluidTags = Java.loadClass('net.minecraft.tags.FluidTags')
    var Reach = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3')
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
    function contact(player, npc, drag, sample, now) {
        var tool = kind(drag.item), battle = global.restBattleDamage
        if (!tool || !point(sample.rest) || !sample.model || !sample.materialName ||
                String(npc.uuid) !== String(sample.target) || drag.item !== String(player.mainHandItem.id)) return false
        if (tool === 'cleaning') {
            if (!toolAllowed(player,npc,drag,now)) return false
            var mode = brush.mode(player), touchedPoint = sample.rest
            var start = strokeStart(drag,sample,mode)
            var seed = (Number(drag.id)*1103515245)|0
            if (mode.id === 'paint') {
                var painted = Canvas.stampPaint(npc,sample.model,sample.materialName,Canvas.BRUSH_PEN,
                    start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],.14,.92,mode.rgb,seed)
                return !!painted && painted.hitAny()
            }
            var wet = mode.id === 'liquid' || mode.key === 'wet'
            if (wet && wetStroke(drag,sample,mode,now)) {
                Canvas.stampFluid(npc,sample.model,sample.materialName,mode.id === 'liquid' ? mode.key : 'minecraft:water',
                    start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                    .36,mode.id === 'liquid' ? mode.rgb : 0x5488be,mode.residue || 0,seed)
            }
            if (mode.id === 'liquid') return true
            var channels = Canvas.CHANNEL_DIRT | Canvas.CHANNEL_BLOOD | Canvas.CHANNEL_PAINT
            var erased = Canvas.eraseMask(npc,sample.model,sample.materialName,channels,
                Canvas.BRUSH_SPONGE,start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                0.42,0.55,seed)
            if (!erased || !erased.hitAny()) return wet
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
        if (!player || !brush.matches(String(player.mainHandItem.id)) || !Array.isArray(pos) || pos.length !== 3 ||
                !pos.every(function (n) { return Number.isInteger(n) }) || !point(world)) return false
        var eye = player.getEyePosition(), target = new Vec3(world[0], world[1], world[2])
        var reach = Number(Reach.entityReach(player))
        if (!isFinite(reach) || eye.distanceToSqr(target) > reach * reach) return false
        var fluid = player.level.getFluidState(new BlockPos(pos[0], pos[1], pos[2]))
        return fluid.isSource() && fluid.is(FluidTags.WATER)
    }
    function refill(player, pos, world, drag) {
        if (!canRefill(player, pos, world)) return false
        var held = player.mainHandItem
        brush.rinse(held, Number(player.level.getGameTime()))
        if (drag && !held.isEmpty()) drag.stack = held.copyWithCount(1)
        player.inventoryMenu.broadcastChanges()
        show(player, '表面刷已洗净并蘸水。')
        return true
    }
    function rinseAtRightClickedBlock(event) {
        var player = event.player, held = player && player.mainHandItem
        if (!player || !held || !brush.matches(String(held.id)) || (event.hand && event.hand !== Hand.MAIN_HAND)) return
        var pos = event.block && event.block.pos
        if (!pos) return
        var fluid = player.level.getFluidState(pos)
        if (!fluid.isSource() || !fluid.is(FluidTags.WATER)) return
        brush.rinse(held, Number(player.level.getGameTime()))
        player.inventoryMenu.broadcastChanges()
        show(player,'表面刷已洗净并蘸水。')
        event.cancel()
    }
    function rinseAtLookedAtWater(event) {
        var player = event.player
        if (!player || !brush.matches(String(player.mainHandItem.id)) || (event.hand && event.hand !== Hand.MAIN_HAND)) return
        var eye = player.getEyePosition(), reach = Number(Reach.entityReach(player))
        var hit = player.level.clip(new ClipContext(eye,eye.add(player.getLookAngle().scale(reach)),ClipBlock.OUTLINE,ClipFluid.SOURCE_ONLY,player))
        if (String(hit.getType()) !== 'BLOCK') return
        var pos = hit.getBlockPos(), at = hit.getLocation()
        if (refill(player,[pos.getX(),pos.getY(),pos.getZ()],[at.x(),at.y(),at.z()],null)) event.cancel()
    }

    global.restInjuryCare = {kind: kind, contact: contact, canRefill: canRefill, refill: refill}
    if (typeof BlockEvents !== 'undefined') BlockEvents.rightClicked(rinseAtRightClickedBlock)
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
