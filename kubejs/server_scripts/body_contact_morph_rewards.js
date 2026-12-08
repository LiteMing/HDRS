;(function () {
    var Transitions = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    var UUID = Java.loadClass('java.util.UUID')
    var rewards = JsonIO.read('kubejs/config/body_morph_rewards.json') || {}
    var clothing = JsonIO.read('kubejs/config/reimu_clothing_items.json') || {}
    var owner = 'rest:body_morph_rewards'

    function clothingNbt(variantId, variant) {
        var nameJson = JSON.stringify({text: String(variant.displayName)})
        return '{' + String(clothing.variantTag) + ':' + JSON.stringify(String(variantId))
            + ',CustomModelData:' + Number(variant.customModelData)
            + ',display:{Name:' + JSON.stringify(nameJson) + '}}'
    }

    function grantReward(rule, player, targetId, transitionId) {
        if (!rule || !Object.prototype.hasOwnProperty.call(rewards, rule)) return false
        var reward = rewards[rule]
        if (!player || !reward || !reward.item) return false
        var count = Number(reward.count) || 1
        var stack
        if (reward.variant) {
            var variantId = String(reward.variant)
            var variant = clothing.variants && clothing.variants[variantId]
            if (String(reward.item) !== String(clothing.item) || !variant || !variant.displayName
                    || !Number.isInteger(Number(variant.customModelData)) || Number(variant.customModelData) <= 0) return false
            stack = Item.of(String(reward.item), clothingNbt(variantId, variant))
            stack.count = count
        } else {
            stack = Item.of(String(reward.item), count)
        }
        player.give(stack)
        console.info('[BodyMorphRewards] rule=' + rule + ' player=' + player.uuid + ' target=' + targetId
            + ' transition=' + transitionId)
        return true
    }

    Transitions.register(owner, function (fact) {
        var rule = String(fact.get('ruleId'))
        if (!Object.prototype.hasOwnProperty.call(rewards, rule)) return
        if (typeof global.restBodyMorphRequiresApproval === 'function' && global.restBodyMorphRequiresApproval(fact)) return
        var player = Utils.server.getPlayerList().getPlayer(UUID.fromString(String(fact.get('player'))))
        if (player == null) return
        grantReward(rule, player, String(fact.get('target')), String(fact.get('transitionId')))
    })

    global.restGrantBodyMorphReward = grantReward
    if (typeof CreatureChatEvents !== 'undefined' && typeof CreatureChatEvents.onScriptUnload === 'function') {
        CreatureChatEvents.onScriptUnload(function () {
            Transitions.unregister(owner)
            if (global.restGrantBodyMorphReward === grantReward) delete global.restGrantBodyMorphReward
        })
    }
})()
