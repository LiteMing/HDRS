// requires: creaturechat
;(function () {
    var UUID = Java.loadClass('java.util.UUID')
    var stateKey = 'rest:feeding_state'
    var careRestTicks = 400
    var careRewardFactors = [1,.5,.25,0]
    var careRegionLimit = 32
    registerMetric('affection',{label:'好感',minValue:0,maxValue:100,defaultValue:0,promptVisible:false,clientVisible:true})
    registerMetric('trust',{label:'信赖',minValue:0,maxValue:100,defaultValue:0,promptVisible:false,clientVisible:true})
    registerMetric('mood',{label:'气氛',minValue:-50,maxValue:100,defaultValue:0,promptVisible:false,clientVisible:true,
        decayIntervalTicks:400,decayStep:1,decayBaseline:0})
    var thresholds = [[0,0],[10,5],[30,20],[60,40]]
    var playful = ['REPEATED_WITHDRAWAL','PERIPHERAL_RUB','TOUCH_INAPPROPRIATE','ITEM_TAP']
    function findNpc(id) {
        var uuid = UUID.fromString(id)
        var levels = Utils.server.getAllLevels()
        var iterator = levels.iterator ? levels.iterator() : null
        var i = 0
        while (iterator ? iterator.hasNext() : i < levels.length) {
            var level = iterator ? iterator.next() : levels[i++]
            var npc = level.getEntity(uuid)
            if (npc) return npc
        }
        return null
    }
    function clamp(n, min, max) { return Math.max(min, Math.min(max, Number(n) || 0)) }
    function registerMetric(id, options) {
        var result = CreatureChatEvents.registerRelationMetric('rest',id,JSON.stringify(options))
        if (!result.isSuccess()) throw Error('rest:' + id + ' registration failed: ' + result.getMessage())
    }
    function key(player) { return 'bridge_feeding_era_' + player }
    function adminKey(npc, player) { return 'rest_relation_admin_' + npc + '_' + player }
    function stateForTick(old, tick) {
        var day = tick == null ? null : Math.floor(tick / 24000)
        var recentCare = Array.isArray(old.recentCare) ? old.recentCare : []
        return {day:day,
            affectionToday:old.day === day ? clamp(old.affectionToday,0,15) : 0,
            trustToday:old.day === day ? clamp(old.trustToday,0,10) : 0,
            recentFoods:(old.recentFoods || []).slice(-6),
            recentCare:recentCare.filter(function (contact) {
                return tick != null && Array.isArray(contact) && contact[1] <= tick && tick - contact[1] < careRestTicks
            }).slice(-careRegionLimit),
            recentReceipts:(old.recentReceipts || (old.receipt ? [String(old.receipt)] : [])).slice(-16)}
    }
    function saveState(npcId, player, s) {
        var state = {day:s.day, affectionToday:s.affectionToday, trustToday:s.trustToday,
            recentFoods:s.recentFoods, recentCare:s.recentCare, recentReceipts:s.recentReceipts}
        if (!CreatureChatEvents.setPlayerExtensionJson(npcId,player,stateKey,JSON.stringify(state)))
            throw Error('Could not write ' + stateKey)
    }
    function metric(npcId, player, id) {
        return Number(CreatureChatEvents.getRelationMetric(npcId,player,'rest:' + id))
    }
    function setMetric(npcId, player, id, value) {
        if (CreatureChatEvents.setRelationMetric(npcId,player,'rest:' + id,value) == null)
            throw Error('Could not write rest:' + id)
    }
    function addMetric(npcId, player, id, delta) {
        var value = CreatureChatEvents.addRelationMetric(npcId,player,'rest:' + id,delta)
        if (value == null) throw Error('Could not update rest:' + id)
        return Number(value)
    }
    function readMetrics(npcId, player, s) {
        s.affection = metric(npcId,player,'affection')
        s.trust = metric(npcId,player,'trust')
        s.mood = metric(npcId,player,'mood')
        return s
    }
    function feedbackSnapshot(npcId, player) {
        try { return readMetrics(npcId,player,{}) }
        catch (error) { return null }
    }
    function notifyChange(npc, player, before, after) {
        if (!npc || !before) return
        try {
            var server = Utils.server
            if (!server || !server.playerList) return
            if (!after) after = feedbackSnapshot(String(npc.uuid),player)
            if (!after) return
            var changes = [after.affection-before.affection, after.trust-before.trust, after.mood-before.mood]
            if (!changes.some(function (delta) { return delta !== 0 })) return
            var recipient = server.playerList.getPlayer(UUID.fromString(player))
            if (!recipient) return
            recipient.sendData('rest:relation_feedback',{json:JSON.stringify({
                npc:String(npc.uuid), name:String(npc.getDisplayName().getString()).replace(/§./g,'').slice(0,64),
                changes:changes, mood:after.mood
            })})
        } catch (error) { console.warn('[ReSt Relations] Could not send change feedback: '+error) }
    }
    function projectLegacyMood(old, tick) {
        var anchor = old.tick == null ? tick : Math.min(tick,Number(old.tick))
        var steps = Math.floor((tick - anchor) / 400)
        var mood = clamp(global.restLegacyRelationshipMood(old),-50,100)
        return mood - (mood < 0 ? -1 : 1) * Math.min(Math.abs(mood),steps)
    }
    function read(npc, player, tick, persist) {
        var npcId = String(npc.uuid)
        if (CreatureChatEvents.hasPlayerExtension(npcId,player,stateKey)) {
            var state = JSON.parse(String(CreatureChatEvents.getPlayerExtensionJson(npcId,player,stateKey)))
            return readMetrics(npcId,player,stateForTick(state,tick))
        }

        var data = npc.persistentData
        var legacyKey = key(player)
        var raw = String(data.getString(legacyKey) || '')
        var old = raw ? JSON.parse(raw) : {}
        var s = stateForTick(old,tick)
        if (raw) {
            s.affection = clamp(old.affection,0,100)
            s.trust = clamp(old.trust,0,100)
            s.mood = projectLegacyMood(old,tick)
        } else {
            readMetrics(npcId,player,s)
        }

        var deferred = Utils.server.persistentData
        var pendingKey = adminKey(npcId,player)
        var pending = deferred && String(deferred.getString(pendingKey) || '')
        if (pending) {
            var override = JSON.parse(pending)
            var baseline = thresholds[Math.floor(clamp(override.floor,0,3))]
            if (override.reset) s.mood = 0
            if (override.reset || override.exact) {
                s.affection = baseline[0]
                s.trust = baseline[1]
            } else {
                s.affection = Math.max(s.affection,baseline[0])
                s.trust = Math.max(s.trust,baseline[1])
            }
        }
        if (persist && (raw || pending)) {
            setMetric(npcId,player,'affection',s.affection)
            setMetric(npcId,player,'trust',s.trust)
            setMetric(npcId,player,'mood',s.mood)
            saveState(npcId,player,s)
            if (raw) data.remove(legacyKey)
            if (pending) deferred.remove(pendingKey)
        }
        return s
    }
    function administrative(npcId, player, level, previous) {
        var npc = findNpc(npcId)
        var hasState = CreatureChatEvents.hasPlayerExtension(npcId,player,stateKey)
        var tick = npc ? Number(npc.level.getTime()) : null
        if (npc && !hasState) read(npc,player,tick,true)
        var before = npc ? feedbackSnapshot(npcId,player) : null

        var target = Math.floor(clamp(level,0,3))
        var baseline = thresholds[target]
        if (target === 0 || target < previous) {
            setMetric(npcId,player,'affection',baseline[0])
            setMetric(npcId,player,'trust',baseline[1])
            if (target === 0) setMetric(npcId,player,'mood',0)
        } else if (target > previous) {
            setMetric(npcId,player,'affection',Math.max(metric(npcId,player,'affection'),baseline[0]))
            setMetric(npcId,player,'trust',Math.max(metric(npcId,player,'trust'),baseline[1]))
        }
        if (!hasState && !CreatureChatEvents.hasPlayerExtension(npcId,player,stateKey)) {
            saveState(npcId,player,stateForTick({},tick))
        }

        // An offline override still claims the ledger, so stale entity NBT cannot win on load.
        if (npc) npc.persistentData.remove(key(player))
        var deferred = Utils.server.persistentData
        if (deferred) deferred.remove(adminKey(npcId,player))
        notifyChange(npc,player,before)
    }
    function eligible(stats, level) {
        if (level < 0 || level >= thresholds.length || Math.floor(level) !== level) return false
        return stats.affection >= thresholds[level][0] && stats.trust >= thresholds[level][1]
    }
    function receptive(s) { return s.mood + .3*s.affection + .4*s.trust >= 25 }
    function attitude(allowed) {
        return allowed ? '你觉得这次玩笑有些好笑' : '你对这次逗弄有些不悦'
    }
    function gain(s, field, amount, limit) {
        var daily = field + 'Today'
        if (amount > 0) {
            amount = Math.min(amount,limit-s[daily],100-s[field])
            s[daily] += amount
        }
        s[field] = clamp(s[field]+amount,0,100)
    }
    function careFactor(s, region, tick) {
        // Merge the shoulder names used by massage profiles and finger observations.
        var part = String(region || '').trim().replace(/肩膀$/,'肩').slice(0,20) || '身体'
        var recent = s.recentCare
        var index = recent.findIndex(function (contact) { return contact[0] === part })
        var repeats = index < 0 ? 0 : Math.floor(clamp(recent.splice(index,1)[0][2],0,careRewardFactors.length-1))
        recent.push([part,tick,Math.min(repeats+1,careRewardFactors.length-1)])
        if (recent.length > careRegionLimit) recent.shift()
        return careRewardFactors[repeats]
    }
    function settle(e) {
        if (!e.recognizedName || !e.receipt || e.npc === e.player) return ''
        var kind = e.outcome
        if (kind === 'FEED_COMPLETED' && !e.consumed) return ''
        if (['FEED_COMPLETED','MASSAGE_ROLL','SPONGE_CLEAN','TOUCH_APPROPRIATE','TOUCH_GROOMING','BOUNDARY_VIOLATION',
                'CLOTHES_MENDED','SEWING_PRICK','WOUND_BANDAGED','WOUND_COOLED','BLOOD_CLEANED','WOUND_SALVED',
                'WOUND_MISCARE'].indexOf(kind) < 0
                && playful.indexOf(kind) < 0) return ''
        var npc = findNpc(e.npc)
        if (!npc) return ''
        var tick = Number(npc.level.getTime()), s = read(npc,e.player,tick,true)
        if (s.recentReceipts.indexOf(e.receipt) >= 0) return ''
        var a = 0, t = 0, m = 0, note = '', allowed = false
        if (kind === 'FEED_COMPLETED') {
            var repeats = s.recentFoods.filter(function (id) { return id === e.item }).length
            var factor = repeats >= 3 ? 0 : Math.pow(.5,repeats)
            a = 2*factor; t = 1.5*factor; m = 15
            s.recentFoods.push(e.item)
            s.recentFoods = s.recentFoods.slice(-6)
            note = e.withdrew ? '你先前落了空，现在终于吃到了' : '这次顺利的投喂让你感到放松'
        } else if (kind === 'MASSAGE_ROLL') {
            a = 1.5; t = 2; m = 12
        } else if (kind === 'SPONGE_CLEAN') {
            a = 1; t = 1.5
        } else if (kind === 'CLOTHES_MENDED') {
            a = 2; t = 2.5; m = 14
        } else if (kind === 'SEWING_PRICK') {
            m = -4
            note = '你轻轻提醒对方把针放慢些'
        } else if (kind === 'WOUND_BANDAGED') {
            // The first time a wound is bandaged in full (injury_care.js reports it once per wound).
            a = 2; t = 3; m = 10
        } else if (kind === 'WOUND_COOLED') {
            a = 1; t = 1.5; m = 8
        } else if (kind === 'BLOOD_CLEANED') {
            a = 1; t = 1.5
        } else if (kind === 'WOUND_SALVED') {
            a = 1.5; t = 2; m = 10
        } else if (kind === 'WOUND_MISCARE') {
            // A wrap over a burn, a brush scrubbing a wound, a bandage taken off a wound still healing.
            m = -Math.max(3, Math.min(5, Number(e.penalty) || 4))
            note = '你皱了皱眉，提醒对方处理伤口时轻一点'
        } else if (kind === 'TOUCH_APPROPRIATE') {
            if (e.tier >= 3) m = -5
            else { a = 1.5; t = 1; m = 8 }
        } else if (kind === 'TOUCH_GROOMING') {
            if (e.careOutcome === 'CARE') { a = 1.5; t = 1.5; m = 10 }
            else if (e.careOutcome === 'HELPFUL_BUT_ROUGH') { a = 1.5; m = -5 }
            else if (e.careOutcome === 'ROUGH') m = -5
            else if (e.careOutcome === 'NEUTRAL') m = 4
        } else if (kind === 'BOUNDARY_VIOLATION') {
            a = -8; t = -5; m = -40
        } else if (playful.indexOf(kind) >= 0) {
            allowed = !e.stop && (e.receptive == null ? receptive(s) : e.receptive)
            if (allowed) { a = 1; t = -.5; m = 10 }
            else { a = -3; m = -25 }
            note = attitude(allowed)
        } else return ''
        if (!e.stop && (a > 0 || t > 0 || m > 0) &&
                (kind === 'MASSAGE_ROLL' || kind === 'SPONGE_CLEAN' || kind === 'TOUCH_APPROPRIATE' || kind === 'TOUCH_GROOMING' ||
                    kind === 'BLOOD_CLEANED')) {
            var careScale = careFactor(s,e.region,tick)
            if (a > 0) a *= careScale
            if (t > 0) t *= careScale
            if (m > 0) m *= careScale
        }
        // Care settled after she came round (lucidity defer): only part of it when she only half remembers.
        var recall = typeof e.scale === 'number' && isFinite(e.scale) ? clamp(e.scale, 0, 1) : 1
        if (recall < 1) {
            if (a > 0) a *= recall
            if (t > 0) t *= recall
            if (m > 0) m *= recall
        }
        a *= a > 0 ? .25 + .005 * s.trust : .25
        t *= t > 0 ? .12 : .2
        if (global.cchatWishes && typeof global.cchatWishes.getRelationMultipliers === 'function') {
            var mult = global.cchatWishes.getRelationMultipliers(e.player)
            if (mult) {
                if (a > 0 && mult['rest:affection'] > 1) a = Math.round(a * mult['rest:affection'] * 100) / 100
                if (t > 0 && mult['rest:trust'] > 1) t = Math.round(t * mult['rest:trust'] * 100) / 100
                if (m > 0 && mult['rest:mood'] > 1) m = Math.round(m * mult['rest:mood'] * 100) / 100
            }
        }
        var before = {affection:s.affection,trust:s.trust,mood:s.mood}
        gain(s,'affection',a,15)
        gain(s,'trust',t,10)
        if (s.affection !== before.affection) s.affection = addMetric(e.npc,e.player,'affection',s.affection-before.affection)
        if (s.trust !== before.trust) s.trust = addMetric(e.npc,e.player,'trust',s.trust-before.trust)
        if (m !== 0) s.mood = addMetric(e.npc,e.player,'mood',m)
        s.recentReceipts.push(e.receipt)
        s.recentReceipts = s.recentReceipts.slice(-16)
        saveState(e.npc,e.player,s)
        notifyChange(npc,e.player,before,s)
        if (kind === 'BOUNDARY_VIOLATION')
            CreatureChatEvents.recordFriendshipDecreaseSignal(e.npc,e.player,'boundary_violation')
        if ((a > 0 || t > 0) && global.restInteractionPromotion) global.restInteractionPromotion(npc,e.player,s)
        if (!e.wishReported && global.cchatWishes && typeof global.cchatWishes.onRelationshipSettled === 'function')
            global.cchatWishes.onRelationshipSettled(npc, e, s, {a: a, t: t, m: m, allowed: allowed})
        return note
    }
    global.restRelationship = {findNpc:findNpc, read:read, eligible:eligible, receptive:receptive,
        attitude:attitude, settle:settle, administrative:administrative,
        feedbackSnapshot:feedbackSnapshot, notifyChange:notifyChange}
})()
