// requires: creaturechat
;(function () {
    var rules = JSON.parse(String(JsonIO.readString('kubejs/config/care_tool_thresholds.json')))
    var items = {'minecraft:sponge':'sponge', 'minecraft:wet_sponge':'sponge',
        'kubejs:massage_ball':'massage', 'kubejs:sewing_needle':'mending'}
    var proposals = {sponge:'用海绵擦拭', massage:'用按摩球按揉', mending:'用裁缝针修补衣物'}
    var reviewTicks = 200
    var reviews = Object.create(null), live = true
    var npcRules = Object.create(null)

    function validate(rule, key) {
        if (!rule || !rule.refuseBelow || !rule.allowAt) throw Error('Missing care tool thresholds for '+key)
        ;['affection','mood'].forEach(function (metric) {
            var low = rule.refuseBelow[metric], high = rule.allowAt[metric]
            if (typeof low !== 'number' || typeof high !== 'number' || !isFinite(low) || !isFinite(high)
                    || low < (metric === 'mood' ? -50 : 0) || high > 100 || low > high)
                throw Error('Invalid care tool threshold for '+key+'/'+metric)
        })
    }
    Object.keys(proposals).forEach(function (tool) { validate(rules[tool], tool) })
    if (rules.npcs != null && (typeof rules.npcs !== 'object' || Array.isArray(rules.npcs)))
        throw Error('Invalid care tool NPC thresholds')
    Object.keys(rules.npcs || {}).forEach(function (npcId) {
        var settings = rules.npcs[npcId]
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(npcId) ||
                !settings || typeof settings !== 'object' || Array.isArray(settings))
            throw Error('Invalid care tool NPC thresholds for '+npcId)
        Object.keys(settings).forEach(function (tool) {
            if (!Object.prototype.hasOwnProperty.call(proposals,tool)) throw Error('Unknown care tool '+tool)
            validate(settings[tool], npcId+'/'+tool)
        })
        npcRules[npcId] = settings
    })

    function kind(item) {
        if (global.restMassage && item === String(global.restMassage.ball)) return 'massage'
        return Object.prototype.hasOwnProperty.call(items,item) ? items[item] : ''
    }

    function meets(stats, minimum) {
        return stats.affection >= minimum.affection && stats.mood >= minimum.mood
    }

    function message(player, drag, npc, state, proposal, detail) {
        var notice = npc+'/'+state
        if (drag.careNotice !== notice) {
            drag.careNotice = notice
            player.displayClientMessage(Text.of(detail || (state === 'pending' ? '对方正在考虑是否接受你'+proposal+'。' :
                '对方暂时不愿让你'+proposal+'。')), true)
        }
        return false
    }

    function request(key, npc, player, tool, rule, stats, now) {
        var row = reviews[key] = {until:now+reviewTicks, result:'pending'}
        var low = rule.refuseBelow, high = rule.allowAt
        function complete(verdict, failure) {
            if (!live || reviews[key] !== row) return
            // An unavailable service falls back to the midpoint of the two thresholds.
            var accepted = verdict ? verdict.allow && !verdict.stop && verdict.classification === 'APPROPRIATE' :
                failure !== 'cancelled' && stats.affection >= (low.affection+high.affection)/2 && stats.mood >= (low.mood+high.mood)/2
            row.result = accepted ? 'allow' : 'deny'
            row.until = Number(Utils.server.tickCount)+reviewTicks
        }
        var decide = global.bodyContactDecision
        if (typeof decide === 'function') decide(npc,player,'tool_request','玩家提出'+proposals[tool]+'。',complete,false,{tool:tool})
        else complete(null)
        return row
    }

    function contact(player, npc, drag, now) {
        var tool = kind(drag.item)
        if (!live || !tool) return false
        if (player === npc) return true
        var visit = global.restCareToolVisit && global.restCareToolVisit(player,npc)
        if (!visit) return false
        if (visit === 'free') return true
        var state = global.bodyContactState(npc,player)
        var npcId = String(npc.uuid), playerId = String(player.uuid), proposal = proposals[tool]
        var invisible = player.isInvisible()
        if (state.sleeping || state.hypnotized) {
            drag.careRecognized = null
            return tool !== 'massage'
        }
        if (invisible) {
            drag.careRecognized = null
            return tool === 'sponge'
        }
        var seen = state.visibility === 'seen'
        var actor = seen && CreatureChatEvents.beginPlayerObservation(npcId,playerId)
        var recognized = actor && !!String(actor.recognizedName() || '')
        // The NPC can turn away during work after recognizing the player on this drag.
        if (recognized) drag.careRecognized = npc
        else if (drag.careRecognized !== npc) {
            if (tool === 'sponge') return true
            return message(player,drag,npcId,'unseen',proposal,'先让对方看见你和手上的工具。')
        }
        var book = global.restRelationship
        if (!book) return false
        var stats = book.read(npc,playerId,Number(npc.level.getTime()),false)
        var rule = (npcRules[npcId] && npcRules[npcId][tool]) || rules[tool]
        var key = playerId+'/'+npcId+'/'+tool
        if (!meets(stats,rule.refuseBelow)) {
            delete reviews[key]
            return message(player,drag,npcId,'deny',proposal)
        }
        if (!meets(stats,rule.allowAt)) {
            var row = reviews[key]
            if ((!row || row.until <= now) && recognized)
                row = request(key,npc,player,tool,rule,stats,now)
            if (!row || row.until <= now || row.result !== 'allow')
                return message(player,drag,npcId,row && row.until > now ? row.result : 'unseen',proposal,
                    !row || row.until <= now ? '先让对方看见你和手上的工具。' : '')
        }
        drag.careNotice = null
        return true
    }

    var api = global.restCareTools = {kind:kind,contact:contact}
    ServerEvents.tick(function (event) {
        var now = Number(event.server.tickCount)
        if (now % 40 !== 0) return
        Object.keys(reviews).forEach(function (key) { if (reviews[key].until <= now) delete reviews[key] })
    })
    CreatureChatEvents.onScriptUnload(function () {
        live = false
        if (global.restCareTools === api) delete global.restCareTools
        reviews = Object.create(null)
    })
})()
