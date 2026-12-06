// priority: -10
// requires: creaturechat
;(function () {
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/cchat_wishes.json')))
    var engine = global.createCchatWishEngine(config)
    var UUID = Java.loadClass('java.util.UUID')
    var producer = 'cchat:wishes', authority = 'P1_LOCAL_ENHANCED', ttl = 600000
    var storageKey = 'cchat_wishes_v1', radiusSquared = 24 * 24
    var registration = CreatureChatEvents.registerPerceptionProducer(producer, authority, ttl)
    if (!registration.isSuccess()) throw Error(producer + ' registration failed: ' + registration.getMessage())

    var world = null, savedRevision = 0, nextScan = 0, retired = false
    var npcs = Object.create(null), sentSnapshots = Object.create(null), warned = Object.create(null)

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
        if (!engine) engine = global.createCchatWishEngine(config)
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

    // The server tick counter starts over on restart. World game time is saved.
    function tick() { return Number(world.overworld().getGameTime()) }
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
        return String(player.level.dimension) === String(npc.level.dimension) && npc.distanceToSqr(player) <= radiusSquared
    }
    function track(npc) {
        var id = idOf(npc)
        var row = npcs[id] || (npcs[id] = {published: Object.create(null)})
        row.entity = npc
        return row
    }

    function snapshot(playerId, now, player) {
        var ids = player ? Object.keys(npcs).filter(function (id) {
            var npc = npcs[id].entity
            return npc.isAlive() && nearby(player, npc)
        }) : []
        return engine.buildClientSnapshot(playerId, ids, now)
    }
    function sync(player, now, force) {
        var id = idOf(player), json = JSON.stringify(snapshot(id, now, player))
        if (!force && sentSnapshots[id] === json) return
        try {
            player.sendData('cchat:wishes_sync', {json: json})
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
    function reward(event) {
        ;['affection', 'trust', 'mood'].forEach(function (metric) {
            try {
                var result = CreatureChatEvents.addRelationMetric(event.npcId, event.playerId,
                    'rest:' + metric, event.reward[metric])
                if (result == null) warnOnce('reward ' + metric, 'metric unavailable')
            } catch (error) { warnOnce('reward ' + metric, error) }
        })
        if (!event.bondSourceKey) return
        try {
            var bond = CreatureChatEvents.upsertBond(event.npcId, event.playerId, event.bondSourceKey, 'CARE',
                '这位伙伴多次留意并帮你实现了日常的小心愿。')
            if (bond && !bond.isSuccess()) warnOnce('upsert Bond', bond.getMessage())
        } catch (error) { warnOnce('upsert Bond', error) }
    }
    function applyEvents(row, events, now, player, details) {
        var points = 0, completed = false, npcChanged = false
        events.forEach(function (event) {
            if (event.type !== 'player_completed') {
                publishEvent(row, event, details)
                npcChanged = true
            }
            if (event.type === 'npc_completed') reward(event)
            if (event.type === 'npc_completed' || event.type === 'player_completed') {
                completed = true
                points += event.type === 'npc_completed' ? event.reward.points : event.points
            }
        })
        if (player) {
            if (completed) {
                try { player.displayClientMessage(Text.of('心愿达成，获得 ' + points + ' 点心愿积分。'), true) }
                catch (error) { warnOnce('send completion message', error) }
            }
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
        var dayTime = ((Number(level.getDayTime()) % 24000) + 24000) % 24000
        if (dayTime >= 7000 && dayTime < 9000) return true
        var source = global.cchatEnvironmentSources && global.cchatEnvironmentSources.seasons
        if (!source) return false
        try { return (!source.available || source.available()) && source.read(level, world).values.is_festival === true }
        catch (error) { warnOnce('read seasons', error) }
        return false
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
            var npcId = idOf(npc), row = track(npc), level = npc.level, dimension = String(level.dimension)
            seen[npcId] = true
            if (meals[dimension] == null) meals[dimension] = mealSlot(level)
            var close = (playersByDimension[dimension] || []).filter(function (player) {
                return npc.distanceToSqr(player) <= radiusSquared
            })
            var state = {
                dirtMax: dirtMax(npc),
                inRain: level.isRaining() && level.canSeeSky(npc.blockPosition()),
                hungryOrSeasonal: meals[dimension] || (String(npc.type) === 'youkaishomecoming:shrine_maiden' &&
                    npc.persistentData.getInt('cchat_reimu_spirit') < 50),
                relations: close.map(function (player) {
                    var id = idOf(player)
                    return {playerId: id,
                        affection: Number(CreatureChatEvents.getRelationMetric(npcId, id, 'rest:affection')),
                        trust: Number(CreatureChatEvents.getRelationMetric(npcId, id, 'rest:trust'))}
                })
            }
            engine.evaluateNpcState(npcId, state, now).forEach(function (event) { publishEvent(row, event) })
            publishActive(row, engine.getNpcWishes(npcId, '', now).globalWish)
            close.forEach(function (player) {
                publishActive(row, engine.getNpcWishes(npcId, idOf(player), now).targetedWish)
            })
        })
        Object.keys(npcs).forEach(function (id) { if (!seen[id]) delete npcs[id] })
        // Drawing also initializes the first deadline and prunes expired wishes.
        eachList(players, function (player) { engine.drawPlayerWish(idOf(player), now) })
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
                var wish = engine.drawPlayerWish(idOf(player), now)
                save()
                sync(player, now, false)
                player.tell(wish ? '新心愿：' + wish.title + '。' + wish.description : '当前没有可抽取的心愿。')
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
    PlayerEvents.loggedIn(function (event) {
        if (!load(Utils.server)) return
        var now = tick()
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
