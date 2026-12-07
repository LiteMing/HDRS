(() => {
    const Transitions = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    const UUID = Java.loadClass('java.util.UUID')
    const rewards = JsonIO.read('kubejs/config/body_morph_rewards.json') || {}

    Transitions.register('rest:body_morph_rewards', fact => {
        const rule = String(fact.get('ruleId'))
        if (!Object.prototype.hasOwnProperty.call(rewards, rule)) return
        const reward = rewards[rule]
        const player = Utils.server.getPlayerList().getPlayer(UUID.fromString(String(fact.get('player'))))
        if (player == null) return
        player.give(Item.of(String(reward.item), Number(reward.count)))
        console.info('[BodyMorphRewards] rule=' + rule + ' player=' + player.uuid + ' target=' + fact.get('target')
            + ' transition=' + fact.get('transitionId'))
    })
})()
