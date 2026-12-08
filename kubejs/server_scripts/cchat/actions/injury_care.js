// priority: -15
// requires: mmdskin
;(function () {
    var BlockPos = Java.loadClass('net.minecraft.core.BlockPos')
    var FluidTags = Java.loadClass('net.minecraft.tags.FluidTags')
    var Reach = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var UUID = Java.loadClass('java.util.UUID')
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var bandage = 'kubejs:bandage'
    var cleaner = 'kubejs:blood_cleaner'
    var careRadius = Number(config.wounds && config.wounds.contactRadius) || 0.72
    var cleanPerUse = Number(config.wounds && config.wounds.cleanerCleanPerUse) || 0.14

    function kind(item) {
        if (item === bandage) return 'bandage'
        if (item === cleaner) return 'cleaning'
        return ''
    }
    function point(value) {
        return Array.isArray(value) && value.length === 3 && value.every(function (n) {
            return typeof n === 'number' && isFinite(n)
        })
    }
    function onSkin(model, material) {
        return Array.isArray(model.skinMaterials) && model.skinMaterials.indexOf(material) >= 0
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
    function report(player, npc, drag, item, outcome, part, gameTick) {
        if (player === npc || !global.bridgeFeedingFact) return
        try {
            global.bridgeFeedingFact({npc: String(npc.uuid), player: String(player.uuid), playerName: String(player.username),
                dimension: String(npc.level.dimension), gameTick: gameTick, item: item, count: 0, drag: String(drag.id),
                receipt: String(UUID.randomUUID()), outcome: outcome, region: part})
        } catch (error) { console.error('[Injury Care] perception failed: ' + error) }
    }
    function contact(player, npc, drag, sample, now) {
        var tool = kind(drag.item), battle = global.restBattleDamage
        if (!tool || !battle || !point(sample.rest) || !sample.model || !sample.materialName ||
                String(npc.uuid) !== String(sample.target) || drag.item !== String(player.mainHandItem.id)) return false
        var state = battle.getState(npc), model = state && state.model === sample.model && config.models[state.model]
        if (!state || !model || !onSkin(model, sample.materialName)) return false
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
        if (!drag.injuryLastClean) drag.injuryLastClean = Object.create(null)
        var stains = battle.findBloodStains(npc, touched, careRadius)
        if (!stains.length) return false
        var stain = stains[0].stain
        var lastClean = drag.injuryLastClean[stain.id]
        if (lastClean !== undefined && now - lastClean < 10) return false
        if (!battle.cleanBlood(npc, stain.id, cleanPerUse)) return false
        drag.injuryLastClean[stain.id] = now
        damageCleaner(player, drag)
        show(player, '正在擦拭' + state.parts[stain.part].label + '的血污。清洁工具需要在水中冲洗。')
        report(player,npc,drag,cleaner,'BLOOD_CLEANED',state.parts[stain.part].label,Number(npc.level.getTime()))
        return true
    }
    function canRefill(player, pos, world) {
        if (!player || String(player.mainHandItem.id) !== cleaner || !Array.isArray(pos) || pos.length !== 3 ||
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
        show(player, '清洁工具已在水中洗净。')
        return true
    }

    global.restInjuryCare = {kind: kind, contact: contact, canRefill: canRefill, refill: refill}
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (global.restInjuryCare && global.restInjuryCare.contact === contact) delete global.restInjuryCare
    })
})()
