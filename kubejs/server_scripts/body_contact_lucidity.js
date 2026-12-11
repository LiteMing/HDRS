// Lucidity runtime: what happens while an NPC is not lucid (body_contact_state.js computes the reading).
// - Care done meanwhile is queued (restLucidityDefer) and replayed through global.bridgeFeedingFact once she is lucid
//   again: a result she can see counts in full, a half-remembered one at unseenScale, one she slept through unseen
//   not at all. At most queueLimit per NPC and player.
// - A blocked intimate act or clothing removal (restLucidityViolation) is noted once per impaired spell and settled as
//   BOUNDARY_VIOLATION when she comes round, with a memory of it. Nothing intimate is ever unlocked while impaired.
// - Gentle touch wakes a sleeping NPC gradually, a rough one startles her awake (restLucidityTouch).
// - Feeding: lucid anything, hazy only non-alcoholic drinks, unconscious nothing (restLucidityFeedAllowed); a sobering
//   drink takes drunk levels off (restLucidityAfterFeed). A heavy drunk ends in a hangover, eased by care.
// - Situational values (drunk level, lucidity tier) show the way the relation display does: extras on the
//   rest:relation_feedback popup and restLucidityDisplay for the head slots and details panel. Never a relation metric.
;(function () {
    var UUID = Java.loadClass('java.util.UUID')
    var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation')
    var ForgeRegistries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries')
    var MobEffectInstance = Java.loadClass('net.minecraft.world.effect.MobEffectInstance')
    var cfg = JsonIO.read('kubejs/config/lucidity.json') || {}
    function num(value, fallback) { var n = Number(value); return isFinite(n) ? n : fallback }
    var wakeCfg = cfg.wake || {}, hangCfg = cfg.hangover || {}, soberCfg = cfg.sober || {}
    var gentleWake = Math.max(0, num(wakeCfg.gentle, 8)), startleMood = Math.min(0, num(wakeCfg.startleMood, -5))
    var queueLimit = Math.max(1, Math.floor(num(cfg.queueLimit, 8))), unseenScale = Math.max(0, Math.min(1, num(cfg.unseenScale, 0.5)))
    var hangoverLevel = Math.max(1, num(hangCfg.minLevel, 4)), hangoverMood = Math.min(0, num(hangCfg.mood, -10))
    var carePerItem = Math.max(0, num(hangCfg.carePerItem, 4))
    var soberTag = String(soberCfg.tag || ''), soberLevels = Math.max(1, Math.floor(num(soberCfg.levels, 1)))
    var alcoholTags = ['youkaishomecoming:sake', 'youkaishomecoming:wine']
    var drunkId = new ResourceLocation('youkaishomecoming:drunk'), soberId = new ResourceLocation('youkaishomecoming:sober')
    var producer = 'rest:lucidity'
    var registration = CreatureChatEvents.registerPerceptionProducer(producer, 'P1_LOCAL_ENHANCED', 60000)
    if (!registration.isSuccess()) throw Error(String(registration.getMessage()))
    var TIER_RANK = {unconscious: 0, hazy: 1, lucid: 2}
    var TIER_WORD = {unconscious: '昏沉', hazy: '恍惚', lucid: '清醒'}
    var live = true

    // Per NPC uuid: {npc, shownTier, shownDrunk, peakDrunk, spell: {queues: {player: [...]}, violated: {player: {...}},
    //   cared: {player: n}}, lastTouch: {player: tick}}
    var npcs = Object.create(null)
    function core() { return global.restLucidityCore }
    function reading(npc, player) {
        var c = core()
        return c ? c.lucidity(npc, player || null) : null
    }
    function track(npc) {
        var id = String(npc.uuid), row = npcs[id]
        if (!row) {
            // Watching starts from lucid and sober, so the first change she shows (a drink, falling asleep) pops up.
            row = npcs[id] = {npc: npc, shownTier: 'lucid', shownValue: 100, shownDrunk: 0,
                peakDrunk: 0, spell: newSpell(), lastTouch: Object.create(null),
                cared: Object.create(null), hangoverPending: false}
        }
        row.npc = npc
        return row
    }
    function newSpell() { return {queues: Object.create(null), violated: Object.create(null)} }
    function gameTick(npc) { try { return Number(npc.level.getTime()) } catch (error) { return 0 } }
    function serverTick() { try { return Number(Utils.server.tickCount) } catch (error) { return 0 } }

    function recognizedName(npc, playerId) {
        try {
            var actor = CreatureChatEvents.beginPlayerObservation(String(npc.uuid), String(playerId))
            return actor ? String(actor.recognizedName() || '') : ''
        } catch (error) { return '' }
    }
    function emit(npc, playerId, name, summary, kind) {
        if (typeof CreatureChatEvents.emitPerceptionFixture !== 'function' || !summary) return false
        var fixture = {fixtureId: producer + '/' + kind + '/' + playerId, producer: producer, observerNpcId: String(npc.uuid),
            subject: name ? {type: 'entity', id: String(playerId)} : {type: 'region', id: 'npc-local'},
            observedAt: Date.now(), authority: 'P1_LOCAL_ENHANCED', confidence: 1,
            dimension: npc.level && npc.level.dimension != null ? String(npc.level.dimension) : 'minecraft:overworld',
            summary: summary, payload: {kind: kind, gameTick: gameTick(npc)}}
        if (name) fixture.playerId = String(playerId)
        try {
            var result = CreatureChatEvents.emitPerceptionFixture(String(npc.uuid), JSON.stringify(fixture))
            return !!result && result.isSuccess()
        } catch (error) { console.warn('[Lucidity] perception failed: ' + error); return false }
    }

    // Care while she is not lucid: queued with the tier it happened in. Returns true when queued.
    function defer(npc, player, item) {
        if (!live || !npc || !player || !item || !item.entry) return false
        var luc = reading(npc, player)
        if (!luc || luc.tier === 'lucid') return false
        var row = track(npc), playerId = String(player.uuid)
        row.peakDrunk = Math.max(row.peakDrunk, luc.drunkLevel)
        var queue = row.spell.queues[playerId] || (row.spell.queues[playerId] = [])
        queue.push({outcome: String(item.outcome || item.entry.outcome || ''), region: item.region, item: item.item,
            visibleResult: item.visibleResult === true, entry: item.entry, tier: luc.tier, tick: gameTick(npc)})
        while (queue.length > queueLimit) queue.shift()
        if (luc.drunkLevel && item.outcome !== 'WOUND_MISCARE') row.cared[playerId] = (row.cared[playerId] || 0) + 1
        return true
    }

    // A blocked intimate act or removal while she is not lucid: noted once per impaired spell and player.
    var VIOLATION_WORDS = {clothing_removal: '解开或脱下你的衣物', touch: '对你做亲密的触碰', graffiti: '在你身上涂画',
        tease: '逗弄你', massage: '按揉你的身体', pose: '摆弄你的姿势'}
    function violation(npc, player, kind, detail) {
        if (!live || !npc || !player) return false
        var luc = reading(npc, player)
        if (!luc || luc.tier === 'lucid') return false
        var row = track(npc), playerId = String(player.uuid)
        if (row.spell.violated[playerId]) return false
        row.spell.violated[playerId] = {kind: String(kind || 'touch'), tier: luc.tier,
            label: detail && detail.item ? String(detail.item) : '', tick: gameTick(npc)}
        return true
    }

    var CARE_RESULTS = {WOUND_BANDAGED: '伤口包扎好了', WOUND_COOLED: '有人给伤处冷敷过',
        WOUND_SALVED: '伤处涂过药膏', BLOOD_CLEANED: '身上的血迹擦干净了',
        SPONGE_CLEAN: '身上的污渍擦干净了', WOUND_MISCARE: '伤口被碰疼了'}
    function settleSpell(row) {
        var npc = row.npc, spell = row.spell
        row.spell = newSpell()
        Object.keys(spell.queues).forEach(function (playerId) {
            var remembered = [], discovered = []
            spell.queues[playerId].forEach(function (item, index) {
                // Slept through and nothing to see: she cannot know it happened.
                if (item.tier === 'unconscious' && !item.visibleResult) return
                var scale = item.visibleResult ? 1 : unseenScale
                var words = CARE_RESULTS[item.outcome]
                var group = item.tier === 'hazy' ? remembered : discovered
                if (words && group.indexOf(words) < 0) group.push(words)
                var replay = {}
                Object.keys(item.entry).forEach(function (key) { replay[key] = item.entry[key] })
                replay.scale = scale
                replay.deferredFrom = item.tier
                replay.gameTick = gameTick(npc)
                if (!replay.receipt) replay.receipt = 'lucidity/' + String(npc.uuid) + '/' + playerId + '/' + item.tick + '/' + index
                try { if (typeof global.bridgeFeedingFact === 'function') global.bridgeFeedingFact(replay) }
                catch (error) { console.warn('[Lucidity] care replay failed: ' + error) }
            })
            var summary = []
            if (remembered.length) summary.push('你迷迷糊糊记得，' + remembered.join('、'))
            if (discovered.length) summary.push('你醒来发现，' + discovered.join('、'))
            if (summary.length) emit(npc, playerId, '', summary.join('；') + '。', 'care')
        })
        Object.keys(spell.violated).forEach(function (playerId) {
            var v = spell.violated[playerId], name = recognizedName(npc, playerId)
            var what = VIOLATION_WORDS[v.kind] || VIOLATION_WORDS.touch
            if (v.label && v.kind === 'clothing_removal') what = '解开或脱下你的' + v.label
            var who = name || '有人'
            var summary = v.tier === 'hazy' ? '你迷迷糊糊记得，' + who + '趁你意识不清时想' + what + '。这让你很不舒服。'
                : '你清醒后察觉到，' + who + '趁你昏睡时想' + what + '。这让你很不舒服。'
            emit(npc, playerId, name, summary, 'violation')
            if (typeof CreatureChatEvents.upsertBond === 'function') {
                try {
                    var bond = CreatureChatEvents.upsertBond(String(npc.uuid), playerId,
                        'rest:neg/boundary/impaired/' + v.tick, 'other', summary)
                    if (bond && !bond.isSuccess()) console.warn('[Lucidity] violation memory: ' + bond.getMessage())
                } catch (error) { console.warn('[Lucidity] violation memory failed: ' + error) }
            }
            if (global.restRelationship && typeof global.restRelationship.settle === 'function') {
                try {
                    global.restRelationship.settle({npc: String(npc.uuid), player: String(playerId), recognizedName: name || '有位玩家',
                        outcome: 'BOUNDARY_VIOLATION', receipt: 'lucidity/violation/' + String(npc.uuid) + '/' + playerId + '/' + v.tick,
                        gameTick: gameTick(npc)})
                } catch (error) { console.warn('[Lucidity] violation settle failed: ' + error) }
            }
        })
        return spell
    }

    function moodOf(npc, playerId) {
        try { return Number(CreatureChatEvents.getRelationMetric(String(npc.uuid), String(playerId), 'rest:mood')) || 0 } catch (error) { return 0 }
    }
    function addMood(npc, playerId, delta) {
        if (!delta) return 0
        try {
            var value = CreatureChatEvents.addRelationMetric(String(npc.uuid), String(playerId), 'rest:mood', delta)
            return value == null ? 0 : delta
        } catch (error) { return 0 }
    }
    function recipients(npc) {
        var out = []
        try {
            var list = Utils.server.getPlayerList().getPlayers()
            for (var i = 0; i < list.size(); i++) {
                var p = list.get(i)
                if (p.level === npc.level && p.distanceToSqr(npc) <= 24 * 24) out.push(p)
            }
        } catch (error) { /* no players: nothing to show */ }
        return out
    }
    // The relation popup (cchat_relation_feedback.js) with optional extras: situational values change, relation
    // changes stay [affection, trust, mood].
    function popup(npc, player, extras, moodDelta) {
        try {
            player.sendData('rest:relation_feedback', {json: JSON.stringify({npc: String(npc.uuid),
                name: String(npc.getDisplayName().getString()).replace(/§./g, '').slice(0, 64),
                changes: [0, 0, moodDelta || 0], mood: moodOf(npc, player.uuid), extras: extras || []})})
        } catch (error) { /* a missing channel must not stop the tick */ }
    }

    // Bare-hand contact on a sleeping NPC: gentle wakes her gradually, rough startles her awake.
    function touch(npc, player, motion) {
        if (!live || !npc || !player) return null
        var luc = reading(npc, player)
        if (!luc || !luc.wakeable) return null
        var row = track(npc), playerId = String(player.uuid), now = serverTick()
        var tier = motion && isFinite(Number(motion.tier)) ? Number(motion.tier) : 0
        var gentle = !!(motion && motion.tidy) || tier <= 1
        if (!gentle) {
            core().wakeNow(npc)
            var delta = addMood(npc, playerId, startleMood)
            var name = recognizedName(npc, playerId)
            emit(npc, playerId, name, (name || '有人') + '粗鲁的触碰把你从睡梦中惊醒了。', 'startle')
            if (delta) popup(npc, player, [], delta)
            return {woke: true, startled: true}
        }
        if (row.lastTouch[playerId] != null && now - row.lastTouch[playerId] < 10) return {woke: false, startled: false}
        row.lastTouch[playerId] = now
        return {woke: core().wakeBy(npc, gentleWake), startled: false}
    }

    function hasTag(stack, tag) {
        try { return Ingredient.of('#' + tag).test(stack) } catch (error) { return false }
    }
    function givesEffect(stack, npc, id) {
        try {
            var effect = ForgeRegistries.MOB_EFFECTS.getValue(id)
            var food = effect && stack.getItem().getFoodProperties(stack, npc)
            if (!food) return false
            var list = food.getEffects()
            for (var i = 0; i < list.size(); i++) if (list.get(i).getFirst().getEffect() === effect) return true
        } catch (error) { /* no food properties */ }
        return false
    }
    function isDrink(stack) {
        try { return String(stack.getUseAnimation()) === 'DRINK' } catch (error) { return false }
    }
    function isAlcohol(stack, npc) {
        return alcoholTags.some(function (tag) { return hasTag(stack, tag) }) || givesEffect(stack, npc, drunkId)
    }
    // Whether she can take this item now: {allowed, reason, text}.
    function feedAllowed(npc, player, stack) {
        var luc = reading(npc, player)
        if (!luc || luc.tier === 'lucid') return {allowed: true, reason: 'lucid'}
        if (luc.tier === 'unconscious') return {allowed: false, reason: 'unconscious', text: '她现在没法吃东西，先等她醒过来。'}
        if (isDrink(stack) && !isAlcohol(stack, npc)) return {allowed: true, reason: 'drink'}
        return {allowed: false, reason: 'hazy', text: isDrink(stack) ? '她已经醉了，不能再喝酒了，换水或茶吧。' : '她现在迷迷糊糊的，只能喂点水或茶。'}
    }
    // After she swallowed something: a sobering drink takes drunk levels off.
    function afterFeed(npc, player, stack) {
        if (!live || !npc) return
        var row = track(npc)
        try {
            var drunk = ForgeRegistries.MOB_EFFECTS.getValue(drunkId), instance = drunk && npc.getEffect(drunk)
            var sobering = (soberTag && hasTag(stack, soberTag)) || givesEffect(stack, npc, soberId)
            if (!instance || !sobering) return
            var amp = Number(instance.getAmplifier()) - soberLevels, duration = Number(instance.getDuration())
            npc.removeEffect(drunk)
            if (amp >= 0) npc.addEffect(new MobEffectInstance(drunk, duration, amp))
            if (player) row.cared[String(player.uuid)] = (row.cared[String(player.uuid)] || 0) + 1
        } catch (error) { console.warn('[Lucidity] sobering failed: ' + error) }
    }

    // For the head slots and the details panel: null when nothing situational is going on.
    function display(npc, player) {
        var luc = reading(npc, player)
        if (!luc || (luc.tier === 'lucid' && luc.drunkLevel === 0)) return null
        return {drunkLevel: luc.drunkLevel, tier: luc.tier, value: luc.value, tierWord: TIER_WORD[luc.tier]}
    }

    function step(row) {
        var npc = row.npc
        if (!npc || npc.isRemoved() || !npc.isAlive()) { delete npcs[String(npc && npc.uuid)]; return }
        var luc = reading(npc)
        if (!luc) return
        // One popup per step with whatever changed: drunk level (while she is drunk) and lucidity tier.
        var extras = []
        if (luc.drunkLevel > row.shownDrunk)
            extras.push({id: 'rest:drunk', delta: luc.drunkLevel - row.shownDrunk, value: luc.drunkLevel})
        row.peakDrunk = Math.max(row.peakDrunk, luc.drunkLevel)
        // A heavy drunk that wore off ends in a hangover once she is lucid.
        if (luc.drunkLevel === 0 && row.peakDrunk >= hangoverLevel) row.hangoverPending = true
        if (luc.drunkLevel === 0) row.peakDrunk = 0
        var before = TIER_RANK[row.shownTier], after = TIER_RANK[luc.tier]
        if (after < before || (after > before && luc.tier === 'lucid'))
            extras.push({id: 'rest:lucidity', delta: luc.value - row.shownValue, value: luc.tier})
        if (extras.length) recipients(npc).forEach(function (p) { popup(npc, p, extras, 0) })
        if (luc.tier === 'lucid' && (after > before || Object.keys(row.spell.queues).length || Object.keys(row.spell.violated).length))
            settleSpell(row)
        if (luc.tier === 'lucid' && row.hangoverPending) hangover(row)
        row.shownTier = luc.tier
        row.shownValue = luc.value
        row.shownDrunk = luc.drunkLevel
        if (luc.tier === 'lucid' && luc.drunkLevel === 0 && !row.hangoverPending) delete npcs[String(npc.uuid)]
    }
    // Hangover once a heavy drunk has worn off: her mood with nearby players drops, less for whoever looked after her.
    function hangover(row) {
        var npc = row.npc
        row.hangoverPending = false
        var cared = row.cared
        row.cared = Object.create(null)
        if (!hangoverMood) return
        recipients(npc).forEach(function (p) {
            var playerId = String(p.uuid)
            var delta = Math.min(0, hangoverMood + carePerItem * (cared[playerId] || 0))
            var applied = addMood(npc, playerId, delta)
            if (applied) popup(npc, p, [], applied)
        })
        emit(npc, 'npc', '', Object.keys(cared).length ? '你酒醒了，头还有点疼，不过醉倒时有人照顾过你。' : '你酒醒了，头疼得厉害，有点后悔喝了那么多。', 'hangover')
    }

    ServerEvents.tick(function (event) {
        if (!live || Number(event.server.tickCount) % 10 !== 0) return
        // NPCs the reading noticed impaired or drunk join the watch list.
        var c = core(), memory = c && c.memory()
        if (memory) Object.keys(memory).forEach(function (id) {
            var entry = memory[id]
            if (entry.watched && entry.npc && !npcs[id]) track(entry.npc)
            entry.watched = false
        })
        Object.keys(npcs).forEach(function (id) {
            try { step(npcs[id]) } catch (error) { console.warn('[Lucidity] tick failed for ' + id + ': ' + error) }
        })
    })

    var api = {defer: defer, violation: violation, touch: touch, feedAllowed: feedAllowed, afterFeed: afterFeed,
        display: display, tracked: function () { return npcs }, isDrink: isDrink, isAlcohol: isAlcohol}
    global.restLucidityRuntime = api
    global.restLucidityDefer = defer
    global.restLucidityViolation = violation
    global.restLucidityTouch = touch
    global.restLucidityFeedAllowed = feedAllowed
    global.restLucidityAfterFeed = afterFeed
    global.restLucidityDisplay = display
    CreatureChatEvents.onScriptUnload(function () {
        live = false
        npcs = Object.create(null)
        ;[['restLucidityRuntime', api], ['restLucidityDefer', defer], ['restLucidityViolation', violation],
            ['restLucidityTouch', touch], ['restLucidityFeedAllowed', feedAllowed], ['restLucidityAfterFeed', afterFeed],
            ['restLucidityDisplay', display]].forEach(function (pair) {
            if (global[pair[0]] === pair[1]) delete global[pair[0]]
        })
    })
})()
