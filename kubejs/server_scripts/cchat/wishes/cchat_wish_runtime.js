// priority: -10
// requires: creaturechat
;(function () {
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/cchat_wishes.json')))
    var engine = global.createCchatWishEngine(config)
    var UUID = Java.loadClass('java.util.UUID')
    var ChatData = Java.loadClass('com.owlmaddie.chat.ChatDataManager')
    var producer = 'cchat:wishes', authority = 'P1_LOCAL_ENHANCED', ttl = 600000
    var storageKey = 'cchat_wishes_v1', radiusSquared = 24 * 24
    var registration = CreatureChatEvents.registerPerceptionProducer(producer, authority, ttl)
    if (!registration.isSuccess()) throw Error(producer + ' registration failed: ' + registration.getMessage())

    var world = null, savedRevision = 0, nextScan = 0, retired = false
    var npcs = Object.create(null), sentSnapshots = Object.create(null), warned = Object.create(null)
    var stateProviders = Object.create(null), registeredWishes = []

    function warnOnce(operation, error) {
        if (warned[operation]) return
        warned[operation] = true
        console.warn('[CChat Wishes] ' + operation + ': ' + error)
    }

    function load(server) {
        if (retired || !server || !server.overworld()) return false
        if (world) return true
        var stored
        try {
            stored = String(server.persistentData.getString(storageKey) || '')
        } catch (error) {
            warnOnce('read state', error)
            return false
        }
        if (!engine) {
            engine = global.createCchatWishEngine(config)
            registeredWishes.forEach(engine.registerNpcWish)
        }
        if (stored) {
            try { engine.importState(JSON.parse(stored)) }
            catch (error) { warnOnce('invalid saved state', error) }
        }
        world = server
        savedRevision = engine.getRevision()
        return true
    }

    function save() {
        if (!world || engine.getRevision() === savedRevision) return
        try {
            world.persistentData.putString(storageKey, JSON.stringify(engine.exportState()))
            savedRevision = engine.getRevision()
        } catch (error) { warnOnce('save state', error) }
    }

    function clearWorld() {
        save()
        world = null
        engine = null
        nextScan = 0
        npcs = Object.create(null)
        sentSnapshots = Object.create(null)
        warned = Object.create(null)
    }

    // KubeJS 1.20.1 remaps Level#getGameTime() to getTime(), and Forge Mojmap uses dayTime().
    function levelTime(level) {
        if (!level) return Number(world.tickCount)
        if (typeof level.getTime === 'function') return Number(level.getTime())
        if (typeof level.time === 'number') return Number(level.time)
        if (typeof level.getGameTime === 'function') return Number(level.getGameTime())
        return Number(world.tickCount)
    }
    function levelDayTime(level) {
        if (!level) return 0
        if (typeof level.dayTime === 'function') return Number(level.dayTime())
        if (typeof level.getDayTime === 'function') return Number(level.getDayTime())
        return Number(level.dayTime || 0)
    }
    function tick() { return levelTime(world.overworld()) }
    function idOf(value) { return value == null ? '' : String(value.uuid || value) }
    function online(id) {
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return null
        return world.getPlayerList().getPlayer(UUID.fromString(id))
    }
    function eachList(list, visit) {
        for (var i = 0; i < list.size(); i++) visit(list.get(i))
    }
    function isNpc(entity) {
        return !!entity && entity.isLiving() && String(entity.type) !== 'minecraft:player' &&
            entity.isAlive() && CreatureChatEvents.hasCharacterSheet(idOf(entity))
    }
    function nearby(player, npc) {
        return !npc.isRemoved() && npc.isAlive() && String(player.level.dimension) === String(npc.level.dimension) &&
            npc.distanceToSqr(player) <= radiusSquared
    }
    function track(npc) {
        var id = idOf(npc)
        var row = npcs[id] || (npcs[id] = {published: Object.create(null)})
        row.entity = npc
        return row
    }

    function npcName(npc) {
        try {
            var display = npc.getDisplayName()
            if (display && String(display.getString()).trim()) return String(display.getString())
        } catch (ignored) {}
        try {
            var custom = npc.customName
            if (custom) return typeof custom.getString === 'function' ? String(custom.getString()) : String(custom)
        } catch (ignored) {}
        return ''
    }
    function snapshot(playerId, now, player) {
        var entries = []
        if (player) Object.keys(npcs).forEach(function (id) {
            var npc = npcs[id].entity
            if (nearby(player, npc)) entries.push({npcId: id, npcName: npcName(npc),
                distance: Math.sqrt(npc.distanceToSqr(player))})
        })
        return engine.buildClientSnapshot(playerId, entries, now)
    }
    function sync(player, now, force) {
        var id = idOf(player), state = snapshot(id, now, player), json = JSON.stringify(state)
        if (!force && sentSnapshots[id] === json) return
        try {
            state.serverTick = now
            player.sendData('cchat:wishes_sync', {json: JSON.stringify(state)})
            sentSnapshots[id] = json
        } catch (error) { warnOnce('sync snapshot', error) }
    }

    function emit(npc, event, playerId, details) {
        try {
            var npcId = idOf(npc)
            var payload = {event: event.type, wishId: event.wish.id, scope: event.wish.scope}
            if (details && details.zone) payload.zone = details.zone
            if (details && details.tool) payload.tool = details.tool
            var result = CreatureChatEvents.emitPerceptionFixture(npcId, JSON.stringify({
                fixtureId: producer + '/' + event.wish.scope, producer: producer, observerNpcId: npcId, playerId: playerId,
                subject: {type: 'entity', id: playerId || npcId}, observedAt: Date.now(), authority: authority,
                dimension: String(npc.level.dimension), confidence: 1, summary: event.perception.slice(0, 256),
                payload: payload
            }))
            if (!result.isSuccess()) throw Error(result.getMessage())
            return true
        } catch (error) { warnOnce('emit perception', error) }
        return false
    }
    function publishActive(row, wish) {
        if (!wish) return
        var playerId = wish.targetPlayerId || '', previous = row.published[wish.scope], now = Date.now()
        if (previous && previous.id === wish.id && previous.expiresAt === wish.expiresAt &&
                previous.playerId === playerId && now < previous.refreshAt) return
        if (emit(row.entity, {type: 'npc_active', wish: wish, perception: wish.perception}, playerId)) {
            row.published[wish.scope] = {id: wish.id, expiresAt: wish.expiresAt,
                playerId: playerId, refreshAt: now + ttl / 2}
        }
    }
    function publishEvent(row, event, details) {
        if (event.type === 'npc_active') {
            publishActive(row, event.wish)
        } else {
            var playerId = event.playerId || event.wish.targetPlayerId || ''
            if (event.type !== 'npc_latecomer' && event.type !== 'npc_contrast') {
                delete row.published[event.wish.scope]
                // Replace the public activation as well as recording the player's interaction.
                if (event.wish.scope === 'global' && playerId) emit(row.entity, event, '', details)
            }
            emit(row.entity, event, playerId, details)
        }
    }
    function applyReward(reward, player, npc, npcId, playerId) {
        if (!reward) return
        var metrics = engine.rewardMetrics(reward)
        if (npcId) {
            Object.keys(metrics).forEach(function (metric) {
                try {
                    if (CreatureChatEvents.addRelationMetric(npcId, playerId, metric, metrics[metric]) == null)
                        warnOnce('reward ' + metric, 'metric unavailable')
                } catch (error) { warnOnce('reward ' + metric, error) }
            })
            ;(reward.relationTags || []).forEach(function (tag) {
                try { CreatureChatEvents.addRelationTag(npcId, playerId, tag) }
                catch (error) { warnOnce('reward relation tag ' + tag, error) }
            })
        }
        if (player) (reward.items || []).forEach(function (item) {
            try { player.give(Item.of(item.id, item.count)) }
            catch (error) { warnOnce('reward item ' + item.id, error) }
        })
        ;(reward.effects || []).forEach(function (effect) {
            var target = effect.target === 'npc' ? npc : player
            if (!target) return
            try { target.potionEffects.add(effect.id, effect.durationTicks, effect.amplifier) }
            catch (error) { warnOnce('reward effect ' + effect.id, error) }
        })
        var story = reward.storyTrigger
        if (story && global.cchatStoryHooks) {
            try { global.cchatStoryHooks.trigger(story.triggerId, story.eventId, story.authority) }
            catch (error) { warnOnce('reward story ' + story.triggerId, error) }
        }
    }
    function grantBond(event) {
        if (!event.bondSourceKey) return
        try {
            var bond = CreatureChatEvents.upsertBond(event.npcId, event.playerId, event.bondSourceKey, 'CARE',
                '这位伙伴多次留意并帮你实现了日常的小心愿。')
            if (bond && !bond.isSuccess()) warnOnce('upsert Bond', bond.getMessage())
        } catch (error) { warnOnce('upsert Bond', error) }
    }
    function actionbar(player, text) {
        try { player.displayClientMessage(Text.of(text), true) }
        catch (error) { warnOnce('send actionbar', error) }
    }
    function applyMilestones(milestones, player, npc, npcId, playerId) {
        ;(milestones || []).forEach(function (milestone) {
            applyReward(milestone.reward, player, npc, npcId, playerId)
            if (player) {
                try { player.tell('里程碑达成：' + milestone.label) }
                catch (error) { warnOnce('send milestone', error) }
            }
        })
    }
    function applyEvents(row, events, now, player, details) {
        var points = 0, completed = false, npcChanged = false
        events.forEach(function (event) {
            if (event.type !== 'player_completed') {
                publishEvent(row, event, details)
                npcChanged = true
            }
            if (event.type === 'npc_completed' || event.type === 'player_completed') {
                applyReward(event.reward, player, row.entity, event.npcId, event.playerId)
                applyMilestones(event.newMilestones, player, row.entity, event.npcId, event.playerId)
                if (event.type === 'npc_completed') grantBond(event)
                completed = true
                points += event.points
            }
        })
        if (player) {
            if (completed) actionbar(player, points ? '心愿达成，获得 ' + points + ' 点心愿积分。' : '心愿达成。')
            sync(player, now, false)
        }
        if (npcChanged) eachList(world.getPlayers(), function (viewer) {
            if (nearby(viewer, row.entity)) sync(viewer, now, false)
        })
    }

    function recordAction(player, npc, kind, playfulAllowed, details) {
        if (!load(Utils.server) || !isNpc(npc)) return []
        var playerId = idOf(player), npcId = idOf(npc), now = tick()
        if (!playerId || playerId === npcId) return []
        var row = track(npc), meta = {npcId: npcId}
        var events = engine.reportPlayerAction(playerId, kind, 1, now, meta)
        events = events.concat(engine.handleNpcAction(npcId, playerId, kind, now, meta).events)
        if (playfulAllowed) events = events.concat(engine.reportPlayerAction(playerId, 'PLAYFUL_ALLOWED', 1, now, meta))
        save()
        applyEvents(row, events, now, online(playerId), details)
        return events
    }

    function dirtMax(npc) {
        var raw = String(npc.persistentData.getString('rest:surface_care') || '')
        if (!raw) return 0
        try {
            var dirt = JSON.parse(raw).dirt
            return Object.keys(dirt || {}).reduce(function (max, zone) {
                return typeof dirt[zone] === 'number' && isFinite(dirt[zone]) ? Math.max(max, dirt[zone]) : max
            }, 0)
        } catch (error) { warnOnce('read surface care', error) }
        return 0
    }
    function mealSlot(level) {
        if (String(level.dimension) !== 'minecraft:overworld') return false
        var dayTime = ((levelDayTime(level) % 24000) + 24000) % 24000
        if (dayTime >= 7000 && dayTime < 9000) return true
        var source = global.cchatEnvironmentSources && global.cchatEnvironmentSources.seasons
        if (!source) return false
        try { return (!source.available || source.available()) && source.read(level, world).values.is_festival === true }
        catch (error) { warnOnce('read seasons', error) }
        return false
    }
    function registerStateProvider(id, fn) {
        if (typeof id !== 'string' || !/^[a-zA-Z0-9_:-]{1,128}$/.test(id) ||
                typeof fn !== 'function' || stateProviders[id]) throw Error('Invalid CChat Wishes state provider: ' + id)
        stateProviders[id] = fn
    }
    function registerNpcWish(definition) {
        var wish = JSON.parse(JSON.stringify(definition))
        if (!engine) {
            engine = global.createCchatWishEngine(config)
            registeredWishes.forEach(engine.registerNpcWish)
        }
        engine.registerNpcWish(wish)
        registeredWishes.push(wish)
    }
    function addTag(tags, value) {
        var tag = String(value || '')
        if (tag && tags.indexOf(tag) < 0) tags.push(tag)
    }
    function isInRain(npc) {
        try {
            var level = npc.level
            var raining = typeof level.isRaining === 'function' ? level.isRaining() : !!level.raining
            if (!raining) return false
            return typeof level.canSeeSky === 'function' ? level.canSeeSky(npc.blockPosition()) : false
        } catch (error) {
            warnOnce('read NPC rain', error)
            return false
        }
    }
    function npcState(npc, ctx, seasonal) {
        var state = {entityType: String(npc.type), modelId: '', personaId: '', tags: [], hungryOrSeasonal: seasonal,
            dirtMax: 0, inRain: isInRain(npc)}
        try { state.dirtMax = dirtMax(npc) } catch (error) { warnOnce('read NPC dirt', error) }
        try {
            var identity = CreatureChatEvents.getNpcIdentity(ctx.npcId)
            if (identity) state.modelId = String(identity.modelId() || '')
        } catch (error) { warnOnce('read NPC model', error) }
        try {
            var chat = ChatData.getServerInstance().entityChatDataMap.get(ctx.npcId)
            var persona = chat && chat.getStudioPersonaSnapshot()
            if (persona && persona.usable()) state.personaId = String(persona.identityKey() || '')
        } catch (error) { warnOnce('read NPC persona', error) }
        if (npc.tags) {
            var iterator = npc.tags.iterator()
            while (iterator.hasNext()) addTag(state.tags, iterator.next())
        }
        Object.keys(stateProviders).forEach(function (id) {
            try {
                var supplied = stateProviders[id](npc, ctx)
                if (!supplied) return
                ;['hungryOrSeasonal', 'afterEffort', 'rumpled', 'inRain'].forEach(function (flag) {
                    if (supplied[flag] === true) state[flag] = true
                })
                if (typeof supplied.dirtMax === 'number' && isFinite(supplied.dirtMax))
                    state.dirtMax = Math.max(state.dirtMax, supplied.dirtMax)
                if (Array.isArray(supplied.tags)) supplied.tags.forEach(function (tag) { addTag(state.tags, tag) })
            } catch (error) { warnOnce('state provider ' + id, error) }
        })
        state.relations = ctx.nearbyPlayers.map(function (player) {
            var id = idOf(player)
            return {playerId: id,
                affection: Number(CreatureChatEvents.getRelationMetric(ctx.npcId, id, 'rest:affection')),
                trust: Number(CreatureChatEvents.getRelationMetric(ctx.npcId, id, 'rest:trust'))}
        })
        return state
    }
    function scanNpc(npc, players, now, seasonal) {
        var npcId = idOf(npc), row = track(npc)
        var close = players.filter(function (player) { return nearby(player, npc) })
        var state = npcState(npc, {npcId: npcId, nowTick: now, server: world, level: npc.level, nearbyPlayers: close}, seasonal)
        engine.evaluateNpcState(npcId, state, now).forEach(function (event) { publishEvent(row, event) })
        publishActive(row, engine.getNpcWishes(npcId, '', now).globalWish)
        close.forEach(function (player) {
            publishActive(row, engine.getNpcWishes(npcId, idOf(player), now).targetedWish)
        })
    }
    function localNpcs(player) {
        var result = []
        eachList(player.level.getEntitiesWithin(player.getBoundingBox().inflate(24)), function (npc) {
            if (isNpc(npc) && nearby(player, npc)) result.push(npc)
        })
        return result.sort(function (a, b) { return a.distanceToSqr(player) - b.distanceToSqr(player) })
    }
    function refreshNearby(player, now) {
        var close = localNpcs(player)
        if (!close.length) return
        var players = [], dimension = String(player.level.dimension), seasonal = mealSlot(player.level)
        eachList(world.getPlayers(), function (candidate) {
            if (String(candidate.level.dimension) === dimension) players.push(candidate)
        })
        close.forEach(function (npc) { scanNpc(npc, players, now, seasonal) })
    }
    function settleExistingMilestones(player, now) {
        var id = idOf(player), milestones = engine.settleMilestones(id, now)
        if (!milestones.length) return
        save()
        var npc = milestones.some(function (milestone) { return milestone.reward && engine.needsNpc(milestone.reward) })
            ? localNpcs(player)[0] : null
        applyMilestones(milestones, player, npc, idOf(npc), id)
    }
    function scan() {
        var now = tick(), seen = Object.create(null), players = world.getPlayers()
        var meals = Object.create(null), playersByDimension = Object.create(null)
        eachList(players, function (player) {
            var dimension = String(player.level.dimension)
            if (!playersByDimension[dimension]) playersByDimension[dimension] = []
            playersByDimension[dimension].push(player)
        })
        eachList(world.getEntities(), function (npc) {
            if (!isNpc(npc)) return
            var npcId = idOf(npc), level = npc.level, dimension = String(level.dimension)
            seen[npcId] = true
            if (meals[dimension] == null) meals[dimension] = mealSlot(level)
            scanNpc(npc, playersByDimension[dimension] || [], now, meals[dimension])
        })
        Object.keys(npcs).forEach(function (id) { if (!seen[id]) delete npcs[id] })
        // Drawing also initializes the first deadline and prunes expired wishes.
        eachList(players, function (player) {
            settleExistingMilestones(player, now)
            engine.drawPlayerWish(idOf(player), now)
        })
        save()
        eachList(players, function (player) { sync(player, now, false) })
        return Object.keys(seen).length
    }

    function playerSnapshot(player) {
        if (!load(Utils.server)) return null
        var id = idOf(player)
        return snapshot(id, tick(), online(id))
    }
    var api = {
        registerStateProvider: registerStateProvider,
        registerNpcWish: registerNpcWish,
        onRelationshipSettled: function (npc, event, stats, delta) {
            var kind = event.outcome
            if (kind === 'TOUCH_GROOMING' && event.careOutcome === 'CARE' && !event.stop) kind = 'TOUCH_GROOMING_CARE'
            if (kind === 'TOUCH_APPROPRIATE' && (event.stop || event.tier >= 3)) return []
            return recordAction(event.player, npc, kind, delta && delta.allowed === true)
        },
        reportAction: function (player, npc, kind, meta) {
            var details = {}
            if (meta && /^[a-zA-Z0-9_]{1,32}$/.test(meta.zone || '')) details.zone = String(meta.zone)
            if (meta && (meta.tool === 'sponge' || meta.tool === 'finger')) details.tool = meta.tool
            return recordAction(player, npc, kind, false, details)
        },
        reportNpcSelfClean: function (npc, kind) {
            if (!load(Utils.server) || !isNpc(npc)) return []
            var now = tick(), events = engine.handleNpcSelfComplete(idOf(npc), kind, now).events
            save()
            applyEvents(track(npc), events, now, null)
            return events
        },
        getPoints: function (player) { var state = playerSnapshot(player); return state ? state.points : 0 },
        getTotalPoints: function (player) { var state = playerSnapshot(player); return state ? state.totalPointsEarned : 0 },
        spendPoints: function (player, amount, reason) {
            if (!load(Utils.server)) return false
            var id = idOf(player), now = tick()
            if (!engine.spendPoints(id, amount, reason, now)) return false
            save()
            var current = online(id)
            if (current) sync(current, now, false)
            return true
        },
        hasMilestone: function (player, milestone) {
            var state = playerSnapshot(player)
            return !!state && state.unlockedMilestones.indexOf(milestone) >= 0
        },
        getPlayerSnapshot: playerSnapshot,
        getNpcWishes: function (npc, player) {
            if (!load(Utils.server)) return {globalWish: null, targetedWish: null}
            return engine.getNpcWishes(idOf(npc), idOf(player), tick())
        },
        scanNow: function () { return load(Utils.server) ? scan() : 0 }
    }

    function draw(player, now) {
        var id = idOf(player), state = snapshot(id, now, null)
        var wait = Math.ceil((state.nextDrawTick - now) / 20)
        if (state.active.length >= state.maxActive) return '探索心愿已满。'
        if (wait > 0) return '距离下次抽取还有 ' + wait + ' 秒。'
        var wish = engine.drawPlayerWish(id, now)
        return wish ? '新心愿：' + wish.title + '。' + wish.description : '当前没有可抽取的探索心愿。'
    }
    function redeem(player, id, now) {
        var playerId = idOf(player), npc = engine.redemptionNeedsNpc(id) ? localNpcs(player)[0] : null
        var result = engine.redeem(playerId, id, now, idOf(npc)), event = result.event
        if (event) {
            save()
            applyReward(event.reward, player, npc, event.npcId, playerId)
            if (!npc && event.newMilestones.some(function (milestone) { return milestone.reward && engine.needsNpc(milestone.reward) }))
                npc = localNpcs(player)[0]
            applyMilestones(event.newMilestones, player, npc, idOf(npc), playerId)
            return '已兑换：' + event.title
        }
        var messages = {unknown: '这项兑换已下架。', cooldown: '兑换冷却剩余 ' + result.waitSeconds + ' 秒。',
            points: '可用心愿积分不足。', full: '探索心愿已满。', pool: '当前没有可抽取的探索心愿。',
            npc: '请靠近一位有角色档案的角色再兑换。'}
        return messages[result.reason]
    }

    function command(run) {
        return function (ctx) {
            var player = ctx.getSource().getPlayer()
            if (!player || !load(Utils.server)) return 0
            run(player, tick())
            return 1
        }
    }
    function buildCommand(root, commands) {
        root.then(commands.literal('wishes')
            .then(commands.literal('status').executes(command(function (player, now) {
                var state = snapshot(idOf(player), now, player)
                var wait = Math.max(0, Math.ceil((state.nextDrawTick - now) / 20))
                player.tell('心愿积分 ' + state.points + '，累计 ' + state.totalPointsEarned +
                    '，当前心愿 ' + state.active.length + ' 个。抽取冷却剩余 ' + wait + ' 秒。')
            })))
            .then(commands.literal('draw').executes(command(function (player, now) {
                var message = draw(player, now)
                save()
                sync(player, now, false)
                player.tell(message)
            })))
            .then(commands.literal('npc_check').executes(command(function (player, now) {
                var wishes = snapshot(idOf(player), now, player).nearbyNpcWishes
                if (!wishes.length) player.tell('附近没有当前可见的角色心愿。')
                wishes.forEach(function (row) {
                    if (row.globalWish) player.tell(row.globalWish.perception)
                    if (row.targetedWish) player.tell(row.targetedWish.perception)
                })
            })))
            .then(commands.literal('list').executes(command(function (player, now) {
                var active = snapshot(idOf(player), now, player).active
                if (!active.length) player.tell('当前没有探索心愿。')
                active.forEach(function (wish) {
                    player.tell(wish.title + '（' + wish.progress + '/' + wish.amount + '）' + wish.description)
                })
            }))))
    }

    global.registerCchatScriptSubcommand('wishes', buildCommand)
    global.cchatWishes = api
    if ((config.stateProviders || []).indexOf('reimu_spirit') >= 0) {
        api.registerStateProvider('reimu_spirit', function (npc) {
            if (String(npc.type) === 'youkaishomecoming:shrine_maiden' &&
                    npc.persistentData.contains('cchat_reimu_spirit', 99)) {
                return {hungryOrSeasonal: npc.persistentData.getInt('cchat_reimu_spirit') < 50}
            }
        })
    }
    NetworkEvents.dataReceived('cchat:wishes_action', function (event) {
        var player = event.player, data = event.getData(), action = String(data.getString('action'))
        if (!player || ['sync', 'draw', 'redeem'].indexOf(action) < 0 || !load(Utils.server)) return
        var now = tick()
        settleExistingMilestones(player, now)
        if (action === 'sync') refreshNearby(player, now)
        if (action === 'draw') actionbar(player, draw(player, now))
        if (action === 'redeem') actionbar(player, redeem(player, String(data.getString('id')), now))
        save()
        sync(player, now, true)
    })
    PlayerEvents.loggedIn(function (event) {
        if (!load(Utils.server)) return
        var now = tick()
        settleExistingMilestones(event.player, now)
        engine.drawPlayerWish(idOf(event.player), now)
        save()
        sync(event.player, now, true)
    })
    PlayerEvents.loggedOut(function (event) { delete sentSnapshots[idOf(event.player)] })
    ServerEvents.loaded(function (event) { load(event.server) })
    ServerEvents.tick(function (event) {
        var counter = Number(event.server.tickCount)
        if (retired || counter < nextScan || !load(event.server)) return
        nextScan = counter + config.settings.npcScanIntervalTicks
        scan()
    })
    ServerEvents.unloaded(clearWorld)
    CreatureChatEvents.onScriptUnload(function () {
        clearWorld()
        retired = true
        if (global.cchatWishes === api) delete global.cchatWishes
        if (global.cchatScriptSubcommandBuilders) {
            global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (entry) {
                return entry.builder !== buildCommand
            })
        }
    })
})()
