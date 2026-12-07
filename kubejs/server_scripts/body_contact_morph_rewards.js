;(function () {
    var Transitions = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    var UUID = Java.loadClass('java.util.UUID')
    var rewards = JsonIO.read('kubejs/config/body_morph_rewards.json') || {}
    var owner = 'rest:body_morph_rewards'

    function grantReward(rule, player, targetId, transitionId) {
        if (!rule || !Object.prototype.hasOwnProperty.call(rewards, rule)) return false
        var reward = rewards[rule]
        if (!player || !reward || !reward.item) return false
        player.give(Item.of(String(reward.item), Number(reward.count) || 1))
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
