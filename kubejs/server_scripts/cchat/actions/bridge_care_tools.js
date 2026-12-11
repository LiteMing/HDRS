// requires: creaturechat
;(function () {
    var rules = JSON.parse(String(JsonIO.readString('kubejs/config/care_tool_thresholds.json')))
    var items = {'minecraft:sponge':'sponge', 'minecraft:wet_sponge':'sponge',
        'kubejs:massage_ball':'massage', 'kubejs:sewing_needle':'mending',
        'kubejs:bandage':'bandage', 'kubejs:ointment':'ointment'}
    // Cold compresses for burns and bruises: the cold items battle_damage.json lists (injury_care.js).
    var cold = ((JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json'))).wounds || {}).cold || {}).items || {}
    Object.keys(cold).forEach(function (item) { items[item] = 'cold' })
    var proposals = {sponge:'用海绵擦拭', massage:'用按摩球按摩', mending:'用裁缝针修补衣物',
        bandage:'包扎伤口', cold:'冷敷烫伤或瘀伤', cleaning:'用身体刷擦拭污渍或血迹', graffiti:'在身上涂鸦',
        ointment:'给伤处涂药膏'}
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

    function kind(item, player) {
        var brush = global.restSurfaceBrush
        if (player && brush && brush.matches(item)) return brush.mode(player).id === 'clean' ? 'cleaning' : 'graffiti'
        if (global.restMassage && item === String(global.restMassage.ball)) return 'massage'
        return Object.prototype.hasOwnProperty.call(items,item) ? items[item] : ''
    }

    function meets(stats, minimum) {
        return stats.affection >= minimum.affection && stats.mood >= minimum.mood
    }

    function ruleFor(npcId, tool) {
        return (npcRules[npcId] && npcRules[npcId][tool]) || rules[tool]
    }

    function feedback(npc, tool, status) {
        var proposal = proposals[tool]
        if (status === 'ask') return '你请求'+proposal+'。'
        if (status === 'pending') return '对方正在考虑是否接受你'+proposal+'。'
        if (status === 'allow') return '对方默许你'+proposal+'。'
        if (status === 'unseen') return '先让对方看见你和手上的工具。'
        if (status === 'low') {
            var minimum = ruleFor(String(npc.uuid),tool).refuseBelow
            return '对方暂时不愿让你'+proposal+'。至少需要 '+minimum.affection+' 好感、'+minimum.mood+' 气氛。'
        }
        if (status === 'unavailable') return '暂时无法读取你和对方的关系数值。'
        if (status === 'impaired') return '她现在没法回应你，等她清醒了再' + proposal + '吧。'
        return '对方暂时不愿让你'+proposal+'。'
    }

    function message(player, npc, drag, tool, status) {
        var notice = String(npc.uuid)+'/'+tool+'/'+status
        if (drag.careNotice !== notice) {
            drag.careNotice = notice
            var text = feedback(npc,tool,status)
            if (!global.restCareToolFeedback || !global.restCareToolFeedback(player,npc,tool,status,text))
                player.displayClientMessage(Text.of(text),true)
        }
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

    function recognizes(player, npc, state) {
        var actor = state.visibility === 'seen' && CreatureChatEvents.beginPlayerObservation(String(npc.uuid),String(player.uuid))
        return actor && !!String(actor.recognizedName() || '')
    }

    function evaluate(player, npc, tool, now, recognized, approved) {
        var book = global.restRelationship
        if (!book) return 'unavailable'
        var npcId = String(npc.uuid), playerId = String(player.uuid)
        var stats = book.read(npc,playerId,Number(npc.level.getTime()),false)
        var rule = ruleFor(npcId,tool), key = playerId+'/'+npcId+'/'+tool
        if (!meets(stats,rule.refuseBelow)) {
            delete reviews[key]
            return 'low'
        }
        if (approved || meets(stats,rule.allowAt)) return 'allow'
        var row = reviews[key]
        if ((!row || row.until <= now) && recognized) row = request(key,npc,player,tool,rule,stats,now)
        return row && row.until > now ? row.result : 'unseen'
    }

    function opening(player, npc, care, state, now) {
        if (!live) return 'unavailable'
        var recognized = recognizes(player,npc,state)
        if (recognized) care.recognized = true
        return care.recognized ? evaluate(player,npc,care.tool,now,recognized,false) : 'unseen'
    }

    // Care a character who is not lucid (asleep, hypnotized, drunk past tipsy, beaten) still gets: it needs no consent.
    // Anything playful or intimate does, so it waits until she is lucid again.
    var careWhileImpaired = {sponge: true, mending: true, bandage: true, cleaning: true, cold: true, ointment: true}
    function contact(player, npc, drag, now) {
        var tool = kind(drag.item, player)
        if (!live || !tool) return false
        if (player === npc) return true
        var visit = global.restCareToolVisit && global.restCareToolVisit(player,npc,tool)
        if (!visit) return false
        var readState = global.bodyContactState
        if (typeof readState !== 'function') return false
        var state = readState(npc,player)
        var impaired = state.impaired === true || state.sleeping === true || state.hypnotized === true || state.beaten === true ||
            (typeof global.restBodyContactBeaten === 'function' && global.restBodyContactBeaten(npc) === true)
        if (impaired) {
            drag.careRecognized = null
            if (careWhileImpaired[tool] === true) return true
            message(player,npc,drag,tool,'impaired')
            if (!drag.lucidityViolation && tool === 'graffiti' && typeof global.restLucidityViolation === 'function')
                drag.lucidityViolation = global.restLucidityViolation(npc,player,'graffiti') || true
            return false
        }
        if (visit === 'free') return true
        if (player.isInvisible()) {
            drag.careRecognized = null
            return tool === 'sponge'
        }
        var approved = visit === 'approved'
        var recognized = !approved && recognizes(player,npc,state)
        if (recognized) drag.careRecognized = npc
        // Opening approval is already bound to this pair and tool. The NPC may turn during use.
        if (!approved && drag.careRecognized !== npc && tool === 'sponge') return true
        var status = approved || drag.careRecognized === npc ?
            evaluate(player,npc,tool,now,recognized,approved) : 'unseen'
        if (status !== 'allow' || !approved) message(player,npc,drag,tool,status)
        else drag.careNotice = null
        return status === 'allow'
    }

    function purpose(tool) {
        return typeof tool === 'string' && Object.prototype.hasOwnProperty.call(proposals,tool) ? proposals[tool] : ''
    }
    var api = global.restCareTools = {kind:kind,contact:contact,opening:opening,feedback:feedback,purpose:purpose}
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
