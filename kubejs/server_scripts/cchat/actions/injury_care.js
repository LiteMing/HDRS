// priority: -15
// requires: mmdskin
;(function () {
    var BlockPos = Java.loadClass('net.minecraft.core.BlockPos')
    var FluidTags = Java.loadClass('net.minecraft.tags.FluidTags')
    var Reach = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var UUID = Java.loadClass('java.util.UUID')
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var bandage = 'kubejs:bandage'
    var cleaner = 'kubejs:cleaning_brush'
    var legacyCleaner = 'kubejs:blood_cleaner'
    var careRadius = Number(config.wounds && config.wounds.contactRadius) || 0.72

    function kind(item) {
        if (item === bandage) return 'bandage'
        if (isCleaner(item)) return 'cleaning'
        return ''
    }
    function isCleaner(item) { return item === cleaner || item === legacyCleaner }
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
    function damageCleaner(player, drag) {
        var held = player.mainHandItem
        var next = Number(held.getDamageValue()) + 1
        var maximum = Number(held.getMaxDamage())
        if (!(maximum > 0) || next >= maximum) removeOne(player)
        else {
            held.setDamageValue(next)
            if (drag && !held.isEmpty()) drag.stack = held.copyWithCount(1)
            player.inventoryMenu.broadcastChanges()
        }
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
            var previous = drag.prevStroke, touchedPoint = sample.rest
            var start = previous && previous.model === sample.model && previous.material === sample.materialName &&
                distance(previous.rest,touchedPoint) < 1.2 ? previous.rest : touchedPoint
            drag.prevStroke = {model:sample.model,material:sample.materialName,rest:touchedPoint.slice()}
            var channels = drag.item === legacyCleaner ? Canvas.CHANNEL_BLOOD | Canvas.CHANNEL_PAINT :
                Canvas.CHANNEL_DIRT | Canvas.CHANNEL_BLOOD | Canvas.CHANNEL_PAINT
            var erased = Canvas.eraseMask(npc,sample.model,sample.materialName,channels,
                Canvas.BRUSH_SPONGE,start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                0.42,0.55,(Number(drag.id)*1103515245)|0)
            if (!erased || !erased.hitAny()) return false
            if (drag.lastCleanerWear == null || now - drag.lastCleanerWear >= 10) {
                damageCleaner(player,drag)
                drag.lastCleanerWear = now
            }
            if (!drag.cleanReported) drag.cleanReported = Object.create(null)
            var outcome = erased.removedDirt && Number(erased.removedDirt()) > 0 ? 'SPONGE_CLEAN' : 'BLOOD_CLEANED'
            if (!drag.cleanReported[outcome]) {
                report(player,npc,drag,String(drag.item),outcome,'表面',Number(npc.level.getTime()),'清洁刷')
                drag.cleanReported[outcome] = true
                show(player,'正在擦拭表面污渍或血迹。清洁刷需要在水中冲洗。')
            }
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
    function distance(a,b) { var x=a[0]-b[0], y=a[1]-b[1], z=a[2]-b[2]; return Math.sqrt(x*x+y*y+z*z) }
    function canRefill(player, pos, world) {
        if (!player || !isCleaner(String(player.mainHandItem.id)) || !Array.isArray(pos) || pos.length !== 3 ||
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
        if (Number(held.getDamageValue()) <= 0) return false
        held.setDamageValue(0)
        if (drag && !held.isEmpty()) drag.stack = held.copyWithCount(1)
        player.inventoryMenu.broadcastChanges()
        show(player, '清洁刷已在水源中洗净。')
        return true
    }
    function rinseAtRightClickedBlock(event) {
        var player = event.player, held = player && player.mainHandItem
        if (!player || !held || !isCleaner(String(held.id))) return
        var pos = event.block && event.block.pos
        if (!pos) return
        var fluid = player.level.getFluidState(pos)
        if (!fluid.isSource() || !fluid.is(FluidTags.WATER)) return
        if (Number(held.getDamageValue()) > 0) {
            held.setDamageValue(0)
            player.inventoryMenu.broadcastChanges()
            show(player,'清洁刷已在水源中洗净。')
        } else show(player,'清洁刷是干净的，无需冲洗。')
        event.cancel()
    }

    global.restInjuryCare = {kind: kind, contact: contact, canRefill: canRefill, refill: refill}
    if (typeof BlockEvents !== 'undefined') BlockEvents.rightClicked(rinseAtRightClickedBlock)
    var bus = global.restSurfaceToolBus
    if (bus) {
        bus.register('bandage', {id:'injury_care',careTool:true,exclusive:true,match:function (id) { return id === bandage },allowSleeping:true,
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
        bus.register('cleaning_brush', {id:'injury_care',careTool:true,exclusive:true,match:isCleaner,allowSleeping:true,
            containerRefill:true,canRefill:canRefill,refill:refill,
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
    }
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (global.restInjuryCare && global.restInjuryCare.contact === contact) delete global.restInjuryCare
        if (bus) { bus.unregister('bandage'); bus.unregister('cleaning_brush'); bus.unregister('blood_cleaner') }
    })
})()
