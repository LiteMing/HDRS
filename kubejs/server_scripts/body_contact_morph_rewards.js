;(function () {
    var Transitions = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    var UUID = Java.loadClass('java.util.UUID')
    var rewards = JsonIO.read('kubejs/config/body_morph_rewards.json') || {}
    var clothing = JsonIO.read('kubejs/config/reimu_clothing_items.json') || {}
    var owner = 'rest:body_morph_rewards'

    function damageNbt(damage) {
        if (!damage) return ''
        return ',' + String(clothing.damageTag || 'rest_garment_damage') + ':' + JSON.stringify(String(damage))
    }

    function clothingNbt(variantId, variant, damage) {
        var nameJson = JSON.stringify({text: String(variant.displayName)})
        return '{' + String(clothing.variantTag) + ':' + JSON.stringify(String(variantId))
            + ',CustomModelData:' + Number(variant.customModelData)
            + ',display:{Name:' + JSON.stringify(nameJson) + '}' + damageNbt(damage) + '}'
    }

    function grantReward(rule, player, targetId, transitionId, target, requireDamageExport) {
        // null means this rule has no item to deliver. false means a configured reward failed.
        if (!Object.prototype.hasOwnProperty.call(rewards, rule)) return null
        var reward = rewards[rule]
        if (!player || !reward || !reward.item) return false
        var count = Number(reward.count) || 1
        var damage = null, damagePart = String(reward.damagePart || reward.variant || '')
        if (!target && player.level && typeof player.level.getEntity === 'function' && targetId) {
            try { target = player.level.getEntity(UUID.fromString(String(targetId))) }
            catch (error) { target = null }
        }
        if (target && damagePart && global.restBattleDamage
                && typeof global.restBattleDamage.exportGarmentDamage === 'function') {
            try { damage = global.restBattleDamage.exportGarmentDamage(target, damagePart) }
            catch (error) {
                console.warn('[BodyMorphRewards] could not export garment damage for ' + rule + ': ' + error)
                if (requireDamageExport) return false
            }
        }
        var stack
        if (reward.variant) {
            var variantId = String(reward.variant)
            var variant = clothing.variants && clothing.variants[variantId]
            if (String(reward.item) !== String(clothing.item) || !variant || !variant.displayName
                    || !Number.isInteger(Number(variant.customModelData)) || Number(variant.customModelData) <= 0) return false
            stack = Item.of(String(reward.item), clothingNbt(variantId, variant, damage))
            stack.count = count
        } else if (damage) {
            stack = Item.of(String(reward.item), '{' + String(clothing.damageTag || 'rest_garment_damage')
                + ':' + JSON.stringify(String(damage)) + '}')
            stack.count = count
        } else {
            stack = Item.of(String(reward.item), count)
        }
        player.give(stack)
        try { console.info('[BodyMorphRewards] rule=' + rule + ' player=' + player.uuid + ' target=' + targetId
            + ' transition=' + transitionId) } catch (ignored) {}
        return true
    }

    Transitions.register(owner, function (fact) {
        var rule = String(fact.get('ruleId'))
        if (!Object.prototype.hasOwnProperty.call(rewards, rule)) return
        if (typeof global.restBodyMorphRequiresApproval === 'function' && global.restBodyMorphRequiresApproval(fact)) return
        var player = Utils.server.getPlayerList().getPlayer(UUID.fromString(String(fact.get('player'))))
        if (player == null) return
        var targetId = String(fact.get('target'))
        var target = player.level && typeof player.level.getEntity === 'function'
            ? player.level.getEntity(UUID.fromString(targetId)) : null
        grantReward(rule, player, targetId, String(fact.get('transitionId')), target)
    })

    global.restGrantBodyMorphReward = grantReward
    if (typeof CreatureChatEvents !== 'undefined' && typeof CreatureChatEvents.onScriptUnload === 'function') {
        CreatureChatEvents.onScriptUnload(function () {
            Transitions.unregister(owner)
            if (global.restGrantBodyMorphReward === grantReward) delete global.restGrantBodyMorphReward
        })
    }
})()
