(() => {
    const Transitions = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    const UUID = Java.loadClass('java.util.UUID')
    const model = '博麗霊夢 ver3.00 · 触摸与战损'
    const bowRule = 'rest:reimu_remove_bow'
    const bow = 'youkaishomecoming:reimu_hairband'

    Transitions.registerPull(bowRule, model, 'でかいリボン|头饰·.*', '.*', 1, 1.6,
        '隐藏·头饰', '', false)

    Transitions.registerAdjust('rest:reimu_loosen_left_sleeve', model, '衣装·左袖放宽', 0.65)
    Transitions.registerAdjust('rest:reimu_loosen_right_sleeve', model, '衣装·右袖放宽', 0.65)
    Transitions.registerPull('rest:reimu_remove_left_sleeve', model, '袖２?|左袖·.*', '.*', -1, 2.0,
        '隐藏·左袖', '衣装·左袖放宽', false)
    Transitions.registerPull('rest:reimu_remove_right_sleeve', model, '右袖(?:·.*)?', '.*', -1, 2.0,
        '隐藏·右袖', '衣装·右袖放宽', false)

    function registerArm(side) {
        const armBones = side + '(?:腕.*|ひじ.*|手首.*|親指.*|人指.*|中指.*|薬指.*|小指.*)'
        Transitions.registerArm('rest:reimu_raise_arm_' + side, model, '肌', armBones, 4.5,
            side + '腕', side + 'ひじ', side + '手首')
    }
    registerArm('左')
    registerArm('右')
    Transitions.registerPull('rest:reimu_remove_coat', model, '巫女服|外褂·.*', '.*', 1, 2.5,
        '隐藏·外褂', '', true)

    Transitions.register('rest:reimu_bow_reward', fact => {
        if (String(fact.get('ruleId')) !== bowRule || String(fact.get('morph')) !== '隐藏·头饰') return
        const player = Utils.server.getPlayerList().getPlayer(UUID.fromString(String(fact.get('player'))))
        if (player == null) return
        player.give(Item.of(bow, 1))
        console.info('[ReimuClothes] bow granted player=' + player.uuid + ' target=' + fact.get('target')
            + ' transition=' + fact.get('transitionId'))
    })
})()
