;(function () {
    var settingsKeys = ['maxActivePlayerWishes', 'drawCooldownTicks', 'initialDrawDelayTicks',
        'wishLifetimeTicks', 'wishCooldownTicks', 'npcScanIntervalTicks', 'npcWishCooldownTicks',
        'npcCompanionIdleTicks', 'bondEveryNWishes']
    var careActions = ['FEED_COMPLETED', 'TOUCH_APPROPRIATE', 'TOUCH_GROOMING_CARE',
        'MASSAGE_ROLL', 'SPONGE_CLEAN', 'WEATHER_WIPE']
    var playfulActions = ['REPEATED_WITHDRAWAL', 'PERIPHERAL_RUB', 'TOUCH_INAPPROPRIATE', 'ITEM_TAP']
    var actions = careActions.concat(playfulActions, ['PLAYFUL_ALLOWED', 'NPC_WISH_HELPED',
        'TOUCH_GROOMING', 'BOUNDARY_VIOLATION'])
    var conditions = ['DIRT_HIGH', 'RAIN_EXPOSED', 'HUNGRY_OR_SEASONAL', 'AFTER_EFFORT', 'RUMPLED_AFTER_REST']
    var metrics = ['affection', 'trust', 'mood', 'points']
    var latecomerTicks = 6000
    var emoji = /[\u231a-\u231b\u23e9-\u23fa\u25aa-\u25ab\u25b6\u25c0\u25fb-\u25fe\u2600-\u27bf\u2934-\u2935\u2b05-\u2b07\u2b1b-\u2b1c\u2b50\u2b55\u3030\u303d\u3297\u3299\ufe0f\u20e3]|\ud83c[\udd00-\udfff]|\ud83d[\udc00-\udfff]|\ud83e[\udc00-\udfff]/

    function copy(value) { return JSON.parse(JSON.stringify(value)) }
    function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key) }
    function record(value) { return !!value && typeof value === 'object' && !Array.isArray(value) }
    function integer(value, min) {
        return typeof value === 'number' && isFinite(value) && value % 1 === 0 && value >= min && value <= 9007199254740991
    }
    function actorId(value) {
        return typeof value === 'string' && /^[a-zA-Z0-9_:-]{1,128}$/.test(value)
    }
    function requireValue(valid, field) {
        if (!valid) throw Error('Invalid CChat Wishes ' + field)
    }
    function fields(obj, required, optional, path) {
        requireValue(record(obj), path)
        required.forEach(function (key) { requireValue(has(obj, key), path + '.' + key) })
        Object.keys(obj).forEach(function (key) {
            requireValue(required.indexOf(key) >= 0 || optional.indexOf(key) >= 0, path + '.' + key)
        })
    }
    function checkText(value, path) {
        requireValue(typeof value === 'string' && value.trim() && !emoji.test(value), path)
    }
    function indexConfig(config) {
        fields(config, ['settings', 'player_wishes', 'npc_wishes', 'milestones'], [], 'catalog')
        fields(config.settings, settingsKeys, [], 'settings')
        settingsKeys.forEach(function (key) {
            var minimum = ['maxActivePlayerWishes', 'wishLifetimeTicks', 'npcScanIntervalTicks',
                'bondEveryNWishes'].indexOf(key) >= 0 ? 1 : 0
            requireValue(integer(config.settings[key], minimum), 'settings.' + key)
        })
        var ids = Object.create(null)
        function validateList(key, validate) {
            requireValue(Array.isArray(config[key]) && config[key].length, key)
            config[key].forEach(function (entry) {
                var id = entry && entry.id
                requireValue(typeof id === 'string' && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(id) && !has(ids, id), key + ' id')
                validate(entry, id)
                ids[id] = entry
            })
        }
        validateList('player_wishes', function (wish, id) {
            fields(wish, ['id', 'style', 'trigger', 'amount', 'points', 'title', 'description'], [], id)
            requireValue(['playful', 'care', 'social'].indexOf(wish.style) >= 0, id + '.style')
            requireValue(actions.indexOf(wish.trigger) >= 0, id + '.trigger')
            requireValue(integer(wish.amount, 1), id + '.amount')
            requireValue(integer(wish.points, 0), id + '.points')
            checkText(wish.title, id + '.title')
            checkText(wish.description, id + '.description')
        })
        validateList('npc_wishes', function (wish, id) {
            var required = ['id', 'scope', 'completeActions', 'reward', 'perception']
            var optional = []
            requireValue(wish.scope === 'global' || wish.scope === 'targeted', id + '.scope')
            if (wish.scope === 'global') {
                required.push('triggerCondition')
                optional = ['selfCompleteAction', 'selfCompletePerception', 'contrastAction', 'contrastBonusPoints']
                requireValue(conditions.indexOf(wish.triggerCondition) >= 0, id + '.triggerCondition')
            }
            fields(wish, required, optional, id)
            requireValue(Array.isArray(wish.completeActions) && wish.completeActions.length, id + '.completeActions')
            wish.completeActions.forEach(function (action, index) {
                requireValue(actions.indexOf(action) >= 0 && action !== 'NPC_WISH_HELPED' &&
                    wish.completeActions.indexOf(action) === index, id + '.completeActions')
            })
            if (has(wish, 'selfCompleteAction') || has(wish, 'selfCompletePerception')) {
                requireValue(wish.selfCompleteAction === 'SELF_BATH_CLEAN', id + '.selfCompleteAction')
                checkText(wish.selfCompletePerception, id + '.selfCompletePerception')
            }
            if (has(wish, 'contrastAction') || has(wish, 'contrastBonusPoints')) {
                requireValue(playfulActions.indexOf(wish.contrastAction) >= 0 &&
                    wish.completeActions.indexOf(wish.contrastAction) < 0, id + '.contrastAction')
                requireValue(integer(wish.contrastBonusPoints, 0), id + '.contrastBonusPoints')
            }
            fields(wish.reward, metrics, [], id + '.reward')
            metrics.forEach(function (key) { requireValue(integer(wish.reward[key], 0), id + '.reward.' + key) })
            checkText(wish.perception, id + '.perception')
        })
        validateList('milestones', function (milestone, id) {
            fields(milestone, ['id', 'label', 'requiredTotalPoints'], [], id)
            requireValue(integer(milestone.requiredTotalPoints, 1), id + '.requiredTotalPoints')
            checkText(milestone.label, id + '.label')
        })
        return ids
    }

    function createCchatWishEngine(source) {
        var config = copy(source), definitions = indexConfig(config), settings = config.settings
        var players = Object.create(null), npcs = Object.create(null), helpedCounts = Object.create(null)
        var revision = 0

        function newLedger(nowTick) {
            return {points: 0, totalPointsEarned: 0, completedCount: 0, nextDrawTick: nowTick + settings.initialDrawDelayTicks,
                active: [], cooldowns: Object.create(null), telemetry: Object.create(null), memories: [], unlockedMilestones: []}
        }
        function ledger(playerId, nowTick) {
            requireValue(actorId(playerId) && integer(nowTick, 0), 'player or tick')
            if (!players[playerId]) {
                players[playerId] = newLedger(nowTick)
                revision++
            }
            return players[playerId]
        }
        function npcLedger(npcId, nowTick) {
            requireValue(actorId(npcId) && integer(nowTick, 0), 'NPC or tick')
            if (!npcs[npcId]) {
                npcs[npcId] = {globalWish: null, targetedWish: null, cooldowns: Object.create(null),
                    recentCompleted: Object.create(null), lastContact: Object.create(null)}
                revision++
            }
            return npcs[npcId]
        }
        function clearExpiredPlayerWishes(player, nowTick) {
            player.active = player.active.filter(function (wish) {
                if (wish.expiresAt > nowTick) return true
                player.cooldowns[wish.id] = wish.expiresAt + settings.wishCooldownTicks
                revision++
                return false
            })
        }
        function countActions(telemetry, kinds) {
            return kinds.reduce(function (sum, kind) { return sum + (telemetry[kind] || 0) }, 0)
        }
        function availablePlayerWishes(player, nowTick) {
            var care = countActions(player.telemetry, careActions)
            // PLAYFUL_ALLOWED can be recorded alongside the underlying gesture.
            var playful = Math.max(player.telemetry.PLAYFUL_ALLOWED || 0, countActions(player.telemetry, playfulActions))
            return config.player_wishes.filter(function (wish) {
                return (player.cooldowns[wish.id] || 0) <= nowTick &&
                    !player.active.some(function (active) { return active.id === wish.id })
            }).map(function (wish) {
                var count = player.telemetry[wish.trigger] || 0
                var weight = count === 0 ? 3 : 1 / Math.sqrt(count)
                if ((wish.style === 'playful' && care >= 3 && playful === 0) ||
                        (wish.style === 'care' && playful >= 3 && care === 0)) weight *= 2
                return {id: wish.id, weight: weight}
            })
        }
        function playerWishView(active) {
            var wish = definitions[active.id]
            return {id: wish.id, style: wish.style, trigger: wish.trigger, title: wish.title, description: wish.description,
                progress: active.progress, amount: wish.amount, points: wish.points, expiresAt: active.expiresAt}
        }
        function drawPlayerWish(playerId, nowTick, rng) {
            var player = ledger(playerId, nowTick)
            clearExpiredPlayerWishes(player, nowTick)
            if (nowTick < player.nextDrawTick || player.active.length >= settings.maxActivePlayerWishes) return null
            var candidates = availablePlayerWishes(player, nowTick)
            if (!candidates.length) return null
            var total = candidates.reduce(function (sum, candidate) { return sum + candidate.weight }, 0)
            var roll = (rng || Math.random)()
            requireValue(typeof roll === 'number' && roll >= 0 && roll < 1, 'random draw')
            var remaining = roll * total
            var selected = candidates[0]
            for (var i = 0; i < candidates.length; i++) {
                selected = candidates[i]
                remaining -= selected.weight
                if (remaining < 0) break
            }
            var active = {id: selected.id, progress: 0, expiresAt: nowTick + settings.wishLifetimeTicks}
            player.active.push(active)
            player.nextDrawTick = nowTick + settings.drawCooldownTicks
            revision++
            return playerWishView(active)
        }
        function remember(player, event) {
            player.memories.push(copy(event))
            if (player.memories.length > 64) player.memories.shift()
        }
        function unlock(player) {
            var unlocked = []
            config.milestones.forEach(function (milestone) {
                if (player.totalPointsEarned >= milestone.requiredTotalPoints &&
                        player.unlockedMilestones.indexOf(milestone.id) < 0) {
                    player.unlockedMilestones.push(milestone.id)
                    unlocked.push(copy(milestone))
                }
            })
            return unlocked
        }
        function award(player, points) {
            player.points += points
            player.totalPointsEarned += points
            return unlock(player)
        }
        function reportPlayerAction(playerId, actionKind, amount, nowTick, meta) {
            if (actions.indexOf(actionKind) < 0 || !integer(amount, 1)) return []
            var player = ledger(playerId, nowTick), events = []
            clearExpiredPlayerWishes(player, nowTick)
            player.telemetry[actionKind] = (player.telemetry[actionKind] || 0) + amount
            player.active = player.active.filter(function (active) {
                var wish = definitions[active.id]
                if (wish.trigger !== actionKind) return true
                active.progress += amount
                if (active.progress < wish.amount) return true
                player.completedCount++
                player.cooldowns[wish.id] = nowTick + settings.wishCooldownTicks
                var event = {type: 'player_completed', id: wish.id, playerId: playerId, title: wish.title, tick: nowTick,
                    actionKind: actionKind, points: wish.points, newMilestones: award(player, wish.points)}
                if (meta && actorId(meta.npcId)) event.npcId = meta.npcId
                remember(player, event)
                events.push(event)
                return false
            })
            revision++
            return events
        }
        function spendPoints(playerId, amount, reason, nowTick) {
            if (!actorId(playerId) || !integer(amount, 1) || !integer(nowTick, 0)) return false
            var player = players[playerId]
            if (!player || player.points < amount) return false
            player.points -= amount
            remember(player, {type: 'spent', points: amount, reason: String(reason || '').slice(0, 128), tick: nowTick})
            revision++
            return true
        }

        function conditionMatches(condition, state) {
            if (condition === 'DIRT_HIGH') return state.dirtMax >= 0.25
            if (condition === 'RAIN_EXPOSED') return state.inRain === true
            if (condition === 'HUNGRY_OR_SEASONAL') return state.hungryOrSeasonal === true
            if (condition === 'AFTER_EFFORT') return state.afterEffort === true
            return state.rumpled === true
        }
        function npcWishView(active) {
            if (!active) return null
            var wish = definitions[active.id]
            return {id: active.id, scope: wish.scope, targetPlayerId: active.targetPlayerId, expiresAt: active.expiresAt,
                perception: wish.perception, completeActions: wish.completeActions.slice()}
        }
        function endNpcWish(npc, slot, tick) {
            var active = npc[slot]
            npc.cooldowns[active.id] = tick + settings.npcWishCooldownTicks
            npc[slot] = null
            revision++
        }
        function clearExpiredNpcWishes(npcId, npc, nowTick) {
            var events = []
            ;['globalWish', 'targetedWish'].forEach(function (slot) {
                var active = npc[slot]
                if (!active || active.expiresAt > nowTick) return
                events.push({type: 'npc_expired', npcId: npcId, wish: npcWishView(active),
                    perception: '你先前的那个小心愿已经过去了。'})
                endNpcWish(npc, slot, active.expiresAt)
            })
            Object.keys(npc.recentCompleted).forEach(function (action) {
                if (npc.recentCompleted[action].expiresAt <= nowTick) {
                    delete npc.recentCompleted[action]
                    revision++
                }
            })
            return events
        }
        function contact(npc, playerId, nowTick) {
            if (npc.lastContact[playerId] === nowTick) return
            npc.lastContact[playerId] = nowTick
            revision++
        }
        function evaluateNpcState(npcId, state, nowTick) {
            var npc = npcLedger(npcId, nowTick)
            var events = clearExpiredNpcWishes(npcId, npc, nowTick)
            function activate(slot, definition, targetPlayerId) {
                var active = {id: definition.id, targetPlayerId: targetPlayerId, teasedBy: Object.create(null),
                    expiresAt: nowTick + settings.wishLifetimeTicks}
                npc[slot] = active
                revision++
                events.push({type: 'npc_active', npcId: npcId, wish: npcWishView(active), perception: definition.perception})
            }
            var globalDefinition = null, targetedDefinition = null
            for (var i = 0; i < config.npc_wishes.length; i++) {
                var definition = config.npc_wishes[i]
                if ((npc.cooldowns[definition.id] || 0) > nowTick) continue
                if (definition.scope === 'global') {
                    if (!globalDefinition && !npc.globalWish && conditionMatches(definition.triggerCondition, state))
                        globalDefinition = definition
                } else if (!targetedDefinition && !npc.targetedWish) targetedDefinition = definition
            }
            if (globalDefinition) activate('globalWish', globalDefinition, null)
            var target = null
            ;(state.relations || []).forEach(function (row) {
                if (!actorId(row.playerId) || !(row.affection >= 30 && row.trust >= 20)) return
                var previous = npc.lastContact[row.playerId]
                var idle = row.idleTicks == null ? (previous == null ? 0 : nowTick - previous) : row.idleTicks
                var score = Number(row.affection) + Number(row.trust)
                if (idle >= settings.npcCompanionIdleTicks &&
                        (!target || score > target.score || (score === target.score && row.playerId < target.id)))
                    target = {id: row.playerId, score: score}
                // First sighting starts the clock. Settled interactions reset it.
                if (previous == null) contact(npc, row.playerId, nowTick)
            })
            if (targetedDefinition && target) activate('targetedWish', targetedDefinition, target.id)
            return events
        }
        function handleNpcAction(npcId, playerId, actionKind, nowTick, meta) {
            requireValue(actorId(playerId), 'player')
            if (actions.indexOf(actionKind) < 0 || actionKind === 'NPC_WISH_HELPED') return {events: []}
            var npc = npcLedger(npcId, nowTick), events = clearExpiredNpcWishes(npcId, npc, nowTick)
            var result = {events: events, contrastNote: '', latecomerNote: ''}
            contact(npc, playerId, nowTick)
            var active = npc.globalWish, targeted = npc.targetedWish
            function settle(slot, current) {
                var wish = definitions[current.id], player = ledger(playerId, nowTick)
                var reward = copy(wish.reward)
                if (current.teasedBy[playerId]) reward.points += wish.contrastBonusPoints
                endNpcWish(npc, slot, nowTick)
                if (slot === 'globalWish') {
                    wish.completeActions.forEach(function (action) {
                        npc.recentCompleted[action] = {id: wish.id, winnerId: playerId, expiresAt: nowTick + latecomerTicks}
                    })
                }
                var key = npcId + '/' + playerId
                var count = helpedCounts[key] = (helpedCounts[key] || 0) + 1
                var bond = count % settings.bondEveryNWishes === 0 ?
                    'rest:wish_care_' + count / settings.bondEveryNWishes : null
                var event = {type: 'npc_completed', tick: nowTick, npcId: npcId, playerId: playerId,
                    wish: npcWishView(current), reward: reward, helpedCount: count, bondSourceKey: bond,
                    perception: '你的这个小心愿刚刚实现了。', newMilestones: award(player, reward.points)}
                remember(player, event)
                events.push(event)
                events.push.apply(events, reportPlayerAction(playerId, 'NPC_WISH_HELPED', 1, nowTick, {npcId: npcId}))
            }
            var definition = active && definitions[active.id]
            if (definition && actionKind === definition.contrastAction) {
                if (!active.teasedBy[playerId]) {
                    active.teasedBy[playerId] = true
                    revision++
                    result.contrastNote = '对方几次把食物递到你嘴边又收回，你仍然想吃点东西。'
                    events.push({type: 'npc_contrast', npcId: npcId, playerId: playerId, wish: npcWishView(active),
                        perception: result.contrastNote})
                }
            } else if (definition && definition.completeActions.indexOf(actionKind) >= 0) {
                settle('globalWish', active)
            } else {
                var recent = npc.recentCompleted[actionKind]
                if (recent && recent.winnerId !== playerId) {
                    result.latecomerNote = '刚才已经有其他人帮过你了'
                    events.push({type: 'npc_latecomer', npcId: npcId, playerId: playerId,
                        wish: {id: recent.id, scope: 'global'}, perception: result.latecomerNote})
                }
            }
            if (targeted && targeted.targetPlayerId === playerId &&
                    definitions[targeted.id].completeActions.indexOf(actionKind) >= 0) settle('targetedWish', targeted)
            return result
        }
        function handleNpcSelfComplete(npcId, actionKind, nowTick) {
            var npc = npcs[npcId]
            if (!npc) return {events: []}
            var events = clearExpiredNpcWishes(npcId, npc, nowTick), active = npc.globalWish
            var definition = active && definitions[active.id]
            var perception = ''
            if (definition && definition.selfCompleteAction === actionKind && actionKind) {
                perception = definition.selfCompletePerception
                endNpcWish(npc, 'globalWish', nowTick)
                events.push({type: 'npc_self_completed', npcId: npcId, wish: npcWishView(active), perception: perception})
            }
            return {events: events, selfCompletePerception: perception}
        }
        function getNpcWishes(npcId, forPlayerId, nowTick) {
            var npc = npcs[npcId]
            var globalWish = npc && npc.globalWish, targetedWish = npc && npc.targetedWish
            return {
                globalWish: globalWish && !(globalWish.expiresAt <= nowTick) ? npcWishView(globalWish) : null,
                targetedWish: targetedWish && targetedWish.targetPlayerId === forPlayerId &&
                    !(targetedWish.expiresAt <= nowTick) ? npcWishView(targetedWish) : null
            }
        }
        function buildPerceptionSummary(npcId, forPlayerId, nowTick) {
            var wishes = getNpcWishes(npcId, forPlayerId, nowTick)
            return [wishes.globalWish, wishes.targetedWish].filter(Boolean).map(function (wish) {
                return wish.perception
            }).join(' ')
        }
        function buildClientSnapshot(playerId, nearbyNpcIds, nowTick) {
            var player = players[playerId] || newLedger(nowTick)
            var nearby = []
            ;(nearbyNpcIds || []).forEach(function (npcId) {
                var wish = getNpcWishes(npcId, playerId, nowTick)
                if (wish.globalWish || wish.targetedWish) nearby.push({npcId: npcId, globalWish: wish.globalWish,
                    targetedWish: wish.targetedWish})
            })
            return {points: player.points, totalPointsEarned: player.totalPointsEarned, completedCount: player.completedCount,
                nextDrawTick: player.nextDrawTick, active: player.active.filter(function (wish) {
                    return wish.expiresAt > nowTick
                }).map(playerWishView), memories: copy(player.memories), unlockedMilestones: player.unlockedMilestones.slice(),
                milestones: copy(config.milestones), nearbyNpcWishes: nearby}
        }

        function readMap(value, path, checkKey, checkValue) {
            requireValue(record(value), path)
            var map = Object.create(null)
            Object.keys(value).forEach(function (key) {
                requireValue(checkKey(key) && checkValue(value[key]), path + '.' + key)
                map[key] = value[key]
            })
            return map
        }
        function tickValue(value) { return integer(value, 0) }
        function anyKey() { return true }
        function readNpcSlot(active, scope) {
            if (active === null) return null
            requireValue(record(active) && tickValue(active.expiresAt) &&
                (scope === 'global' ? active.targetPlayerId === null : actorId(active.targetPlayerId)), 'saved NPC wish')
            var definition = definitions[active.id]
            if (!definition || definition.scope !== scope) return null
            active.teasedBy = readMap(active.teasedBy, 'saved contrast', actorId, function (value) { return value === true })
            return active
        }
        function importState(saved) {
            var state = copy(saved)
            requireValue(record(state) && state.version === 1, 'saved state version')
            var nextPlayers = readMap(state.players, 'saved players', actorId, function (player) {
                requireValue(record(player) && tickValue(player.points) && tickValue(player.totalPointsEarned) &&
                    player.points <= player.totalPointsEarned && tickValue(player.completedCount) && tickValue(player.nextDrawTick) &&
                    Array.isArray(player.active) && Array.isArray(player.memories) &&
                    Array.isArray(player.unlockedMilestones), 'saved player ledger')
                player.cooldowns = readMap(player.cooldowns, 'saved player cooldowns', anyKey, tickValue)
                player.telemetry = readMap(player.telemetry, 'saved telemetry', anyKey, tickValue)
                player.active = player.active.filter(function (active) {
                    requireValue(record(active) && tickValue(active.progress) && tickValue(active.expiresAt), 'saved player wish')
                    return definitions[active.id] && !!definitions[active.id].trigger
                })
                player.memories = player.memories.slice(-64)
                unlock(player)
                return true
            })
            var nextNpcs = readMap(state.npcs, 'saved NPCs', actorId, function (npc) {
                requireValue(record(npc), 'saved NPC ledger')
                npc.globalWish = readNpcSlot(npc.globalWish, 'global')
                npc.targetedWish = readNpcSlot(npc.targetedWish, 'targeted')
                npc.lastContact = readMap(npc.lastContact, 'saved last contact', actorId, tickValue)
                npc.cooldowns = readMap(npc.cooldowns, 'saved NPC cooldowns', anyKey, tickValue)
                npc.recentCompleted = readMap(npc.recentCompleted, 'saved NPC completions', anyKey, function (recent) {
                    return record(recent) && actorId(recent.winnerId) && tickValue(recent.expiresAt)
                })
                return true
            })
            var nextCounts = readMap(state.helpedCounts, 'saved help counts', function (key) {
                var pair = key.split('/')
                return pair.length === 2 && actorId(pair[0]) && actorId(pair[1])
            }, tickValue)
            players = nextPlayers
            npcs = nextNpcs
            helpedCounts = nextCounts
            revision++
        }
        return {drawPlayerWish: drawPlayerWish, reportPlayerAction: reportPlayerAction, evaluateNpcState: evaluateNpcState,
            handleNpcAction: handleNpcAction, handleNpcSelfComplete: handleNpcSelfComplete, spendPoints: spendPoints,
            buildPerceptionSummary: buildPerceptionSummary, buildClientSnapshot: buildClientSnapshot,
            getNpcWishes: getNpcWishes, getRevision: function () { return revision },
            exportState: function () { return copy({version: 1, players: players, npcs: npcs, helpedCounts: helpedCounts}) },
            importState: importState}
    }
    if (typeof module !== 'undefined') {
        module.exports = createCchatWishEngine
        module.exports.createCchatWishEngine = createCchatWishEngine
    } else {
        global.createCchatWishEngine = createCchatWishEngine
    }
})()
