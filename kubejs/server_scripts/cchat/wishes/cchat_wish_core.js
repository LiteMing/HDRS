;(function () {
    var settingsKeys = ['maxActivePlayerWishes', 'drawCooldownTicks', 'initialDrawDelayTicks',
        'wishLifetimeTicks', 'wishCooldownTicks', 'npcScanIntervalTicks', 'npcWishCooldownTicks',
        'npcCompanionIdleTicks', 'bondEveryNWishes']
    var careActions = ['FEED_COMPLETED', 'TOUCH_APPROPRIATE', 'TOUCH_GROOMING_CARE',
        'MASSAGE_ROLL', 'SPONGE_CLEAN', 'WEATHER_WIPE', 'CLOTHES_MENDED', 'WOUND_BANDAGED', 'WOUND_COOLED', 'WOUND_SALVED']
    var playfulActions = ['REPEATED_WITHDRAWAL', 'PERIPHERAL_RUB', 'TOUCH_INAPPROPRIATE', 'ITEM_TAP']
    var actions = careActions.concat(playfulActions, ['PLAYFUL_ALLOWED', 'NPC_WISH_HELPED',
        'TOUCH_GROOMING', 'BOUNDARY_VIOLATION', 'chat', 'companion_tick', 'gift_flower', 'walk_companion'])
    var conditions = ['DIRT_HIGH', 'RAIN_EXPOSED', 'HUNGRY_OR_SEASONAL', 'AFTER_EFFORT', 'RUMPLED_AFTER_REST', 'CLOTHES_DAMAGED',
        'WOUND_OPEN', 'WOUND_SORE']
    // Wounds (injury_care.js state provider): their wishes end once the wound heals, and come before other wishes.
    var woundConditions = ['WOUND_OPEN', 'WOUND_SORE']
    var situationFlags = {CLEAR_NIGHT: 'clearNight', RAINING: 'raining',
        FLOWER_AVAILABLE: 'flowerAvailable', OUTDOORS: 'outdoors'}
    var categories = ['food', 'travel', 'home', 'craft', 'leisure', 'social', 'bond']
    var statKinds = ['walk_distance', 'swim_distance', 'boat_distance', 'catch_fish', 'villager_trade']
    var lifeKinds = ['eat_food', 'craft_item', 'place_block', 'visit_biome', 'home_rest', 'feed_animal'].concat(statKinds)
    var observationLimits = {seenItems: 256, seenCreatures: 64, visitedBiomes: 64}
    var dayTicks = 24000
    var legacyMetrics = ['affection', 'trust', 'mood']
    var upgradeMetrics = ['rest:affection', 'rest:trust', 'rest:mood']
    var filterKeys = ['entityTypes', 'modelIds', 'personaIds', 'tags']
    var latecomerTicks = 6000
    var emoji = /[\u231a-\u231b\u23e9-\u23fa\u25aa-\u25ab\u25b6\u25c0\u25fb-\u25fe\u2600-\u27bf\u2934-\u2935\u2b05-\u2b07\u2b1b-\u2b1c\u2b50\u2b55\u3030\u303d\u3297\u3299\ufe0f\u20e3]|\ud83c[\udd00-\udfff]|\ud83d[\udc00-\udfff]|\ud83e[\udc00-\udfff]/
    var displayEmoji = new RegExp(emoji.source, 'g')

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
    function resourceId(value) {
        return typeof value === 'string' && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value)
    }
    function newObservations() {
        return {seenItems: {}, seenCreatures: {}, visitedBiomes: {}, recentFoods: [],
            homeSeconds: 0, awaySeconds: 0, hasBed: false, lastCategory: ''}
    }
    function blockMatches(wish, id, tags) {
        return id === wish.block || (wish.idPrefix && id.indexOf(wish.idPrefix) === 0) ||
            (wish.blockTag && (tags || []).indexOf(wish.blockTag) >= 0) ||
            (wish.fallbackBlocks || []).indexOf(id) >= 0
    }
    function eligible(wish, observations, npcPresent) {
        var known = observations.seenItems
        function any(items) { return (items || []).some(function (id) { return has(known, id) }) }
        switch (wish.kind) {
            case 'eat_food':
            case 'craft_item': return any([wish.item]) || any(wish.ingredients)
            case 'place_block': return observations.hasBed && (any(wish.ingredients) ||
                Object.keys(known).some(function (id) {
                    return blockMatches(wish, id, Array.isArray(known[id]) ? known[id] : null)
                }))
            case 'visit_biome': return has(observations.visitedBiomes, wish.biome)
            case 'home_rest': return observations.hasBed
            case 'catch_fish': return any(['minecraft:fishing_rod'])
            case 'boat_distance': return Object.keys(known).some(function (id) { return /_(boat|raft)$/.test(id) })
            case 'feed_animal': return has(observations.seenCreatures, wish.entity) && any(wish.feedItems)
            // Bond wishes about a tool (bandage, ice) wait until the player has had one in hand.
            default: return (!wish.requiresItems || any(wish.requiresItems)) && (!!wish.kind || npcPresent !== false)
        }
    }
    function universal(wish, npcPresent) {
        return ['walk_distance', 'swim_distance', 'villager_trade'].indexOf(wish.kind) >= 0 ||
            wish.id === 'rest:food_baked_potato' || (!wish.kind && !wish.requiresItems && npcPresent !== false)
    }
    function checkReward(reward, path) {
        fields(reward, [], legacyMetrics.concat(['points', 'metrics', 'relationTags', 'items', 'effects',
            'refreshPlayerWishes', 'storyTrigger']), path)
        if (has(reward, 'points')) requireValue(integer(reward.points, 0), path + '.points')
        legacyMetrics.forEach(function (key) {
            if (has(reward, key)) requireValue(typeof reward[key] === 'number' && isFinite(reward[key]), path + '.' + key)
        })
        if (has(reward, 'metrics')) {
            requireValue(record(reward.metrics), path + '.metrics')
            Object.keys(reward.metrics).forEach(function (key) {
                var delta = reward.metrics[key]
                requireValue(resourceId(key) && typeof delta === 'number' && isFinite(delta), path + '.metrics.' + key)
            })
        }
        if (has(reward, 'relationTags')) requireValue(Array.isArray(reward.relationTags) &&
            reward.relationTags.every(resourceId), path + '.relationTags')
        if (has(reward, 'items')) {
            requireValue(Array.isArray(reward.items), path + '.items')
            reward.items.forEach(function (item) {
                fields(item, ['id', 'count'], [], path + '.items')
                requireValue(resourceId(item.id) && integer(item.count, 1) && item.count <= 64, path + '.items')
            })
        }
        if (has(reward, 'effects')) {
            requireValue(Array.isArray(reward.effects), path + '.effects')
            reward.effects.forEach(function (effect) {
                fields(effect, ['id', 'durationTicks', 'amplifier', 'target'], [], path + '.effects')
                requireValue(resourceId(effect.id) && integer(effect.durationTicks, 1) && effect.durationTicks <= 2147483647 &&
                    integer(effect.amplifier, 0) && effect.amplifier <= 255 &&
                    (effect.target === 'player' || effect.target === 'npc'), path + '.effects')
            })
        }
        if (has(reward, 'refreshPlayerWishes')) requireValue(typeof reward.refreshPlayerWishes === 'boolean', path + '.refreshPlayerWishes')
        if (has(reward, 'storyTrigger')) {
            var story = reward.storyTrigger
            fields(story, ['triggerId', 'eventId', 'authority'], [], path + '.storyTrigger')
            checkText(story.triggerId, path + '.storyTrigger.triggerId')
            checkText(story.eventId, path + '.storyTrigger.eventId')
            requireValue(record(story.authority) || typeof story.authority === 'string', path + '.storyTrigger.authority')
        }
    }
    function rewardFor(entry) {
        var reward = copy(entry.reward || {})
        if (!has(reward, 'points') && has(entry, 'points')) reward.points = entry.points
        return reward
    }
    function rewardMetrics(reward) {
        var result = copy(reward.metrics || {})
        legacyMetrics.forEach(function (metric) {
            var key = 'rest:' + metric
            if (!has(result, key) && has(reward, metric)) result[key] = reward[metric]
        })
        return result
    }
    function needsNpc(reward) {
        return Object.keys(rewardMetrics(reward)).length > 0 || (reward.relationTags || []).length > 0 ||
            (reward.effects || []).some(function (effect) { return effect.target === 'npc' })
    }
    function checkNpcWish(wish, id) {
        var required = ['id', 'scope', 'completeActions', 'perception']
        var optional = ['npcFilter', 'title', 'reward', 'target']
        requireValue(wish.scope === 'global' || wish.scope === 'targeted', id + '.scope')
        if (wish.scope === 'global') {
            required.push('triggerCondition')
            optional = optional.concat(['selfCompleteAction', 'selfCompletePerception', 'contrastAction', 'contrastBonusPoints', 'contrastPerception'])
            requireValue(conditions.indexOf(wish.triggerCondition) >= 0 ||
                has(situationFlags, wish.triggerCondition), id + '.triggerCondition')
        }
        fields(wish, required, optional, id)
        if (has(wish, 'target')) requireValue(integer(wish.target, 1), id + '.target')
        if (has(wish, 'npcFilter') && wish.npcFilter !== '*') {
            fields(wish.npcFilter, [], filterKeys, id + '.npcFilter')
            Object.keys(wish.npcFilter).forEach(function (key) {
                var values = wish.npcFilter[key], path = id + '.npcFilter.' + key
                requireValue(Array.isArray(values) && values.length, path)
                values.forEach(function (value) { checkText(value, path) })
            })
        }
        requireValue(Array.isArray(wish.completeActions) && wish.completeActions.length, id + '.completeActions')
        wish.completeActions.forEach(function (action, index) {
            requireValue(actions.indexOf(action) >= 0 && action !== 'NPC_WISH_HELPED' &&
                wish.completeActions.indexOf(action) === index, id + '.completeActions')
        })
        if (has(wish, 'selfCompleteAction') || has(wish, 'selfCompletePerception')) {
            requireValue(wish.selfCompleteAction === 'SELF_BATH_CLEAN', id + '.selfCompleteAction')
            checkText(wish.selfCompletePerception, id + '.selfCompletePerception')
        }
        if (has(wish, 'contrastAction') || has(wish, 'contrastBonusPoints') || has(wish, 'contrastPerception')) {
            requireValue(playfulActions.indexOf(wish.contrastAction) >= 0 &&
                wish.completeActions.indexOf(wish.contrastAction) < 0, id + '.contrastAction')
            requireValue(integer(wish.contrastBonusPoints, 0), id + '.contrastBonusPoints')
            if (has(wish, 'contrastPerception')) checkText(wish.contrastPerception, id + '.contrastPerception')
        }
        if (has(wish, 'title')) checkText(wish.title, id + '.title')
        if (has(wish, 'reward')) checkReward(wish.reward, id + '.reward')
        checkText(wish.perception, id + '.perception')
    }
    function checkUnlockRule(rule, path, optional) {
        fields(rule, ['chance', 'cooldownTicks'], optional, path)
        requireValue(typeof rule.chance === 'number' && rule.chance >= 0 && rule.chance <= 1, path + '.chance')
        requireValue(integer(rule.cooldownTicks, 0), path + '.cooldownTicks')
    }
    function checkUpgrade(entry, id) {
        fields(entry, ['id', 'title', 'description', 'group', 'unlockPool', 'maxLevel', 'costs', 'effect'], ['unit'], id)
        checkText(entry.title, id + '.title')
        checkText(entry.description, id + '.description')
        requireValue(['danmaku', 'bond', 'mobility'].indexOf(entry.group) >= 0, id + '.group')
        requireValue(actorId(entry.unlockPool), id + '.unlockPool')
        requireValue(integer(entry.maxLevel, 1) && Array.isArray(entry.costs) && entry.costs.length === entry.maxLevel &&
            entry.costs.every(function (cost) { return integer(cost, 1) }), id + '.costs or maxLevel')
        if (has(entry, 'unit')) requireValue(['%', 'flat'].indexOf(entry.unit) >= 0, id + '.unit')
        var effect = entry.effect, path = id + '.effect'
        requireValue(record(effect), path)
        if (has(effect, 'attribute')) {
            fields(effect, ['attribute', 'operation', 'perLevel'], ['conditional'], path)
            requireValue(resourceId(effect.attribute), path + '.attribute')
            requireValue(['addition', 'multiply_base', 'multiply_total'].indexOf(effect.operation) >= 0, path + '.operation')
            if (has(effect, 'conditional')) requireValue(effect.conditional === 'flying', path + '.conditional')
        } else {
            fields(effect, ['relationMetric', 'perLevel'], [], path)
            requireValue(upgradeMetrics.indexOf(effect.relationMetric) >= 0, path + '.relationMetric')
            requireValue(effect.perLevel > 0, path + '.perLevel')
        }
        requireValue(typeof effect.perLevel === 'number' && isFinite(effect.perLevel * entry.maxLevel) &&
            effect.perLevel !== 0, path + '.perLevel')
    }
    function indexConfig(config) {
        fields(config, ['settings', 'player_wishes', 'npc_wishes', 'milestones'],
            ['redemptions', 'stateProviders', 'permanent_upgrades', 'unlock_pools'], 'catalog')
        if (has(config, 'stateProviders')) requireValue(Array.isArray(config.stateProviders) && config.stateProviders.every(actorId), 'stateProviders')
        fields(config.settings, settingsKeys, ['dailySlotCount'], 'settings')
        if (has(config.settings, 'dailySlotCount'))
            requireValue(integer(config.settings.dailySlotCount, 1), 'settings.dailySlotCount')
        settingsKeys.forEach(function (key) {
            var minimum = ['maxActivePlayerWishes', 'wishLifetimeTicks', 'npcScanIntervalTicks',
                'bondEveryNWishes'].indexOf(key) >= 0 ? 1 : 0
            requireValue(integer(config.settings[key], minimum), 'settings.' + key)
        })
        var ids = Object.create(null)
        function validateList(key, validate, allowEmpty) {
            requireValue(Array.isArray(config[key]) && (allowEmpty || config[key].length), key)
            config[key].forEach(function (entry) {
                var id = entry && entry.id
                requireValue(resourceId(id) && !has(ids, id), key + ' id')
                validate(entry, id)
                ids[id] = entry
            })
        }
        validateList('player_wishes', function (wish, id) {
            var common = ['id', 'title', 'description']
            if (has(wish, 'kind')) {
                fields(wish, common.concat(['kind', 'category', 'target']), ['points', 'reward', 'item', 'ingredients',
                    'biome', 'block', 'blockTag', 'fallbackBlocks', 'idPrefix', 'nearHome', 'entity', 'feedItems', 'unit'], id)
                requireValue(lifeKinds.indexOf(wish.kind) >= 0, id + '.kind')
                requireValue(integer(wish.target, 1), id + '.target')
                ;['item', 'biome', 'block', 'blockTag', 'idPrefix', 'entity'].forEach(function (key) {
                    if (has(wish, key)) requireValue(resourceId(wish[key]), id + '.' + key)
                })
                ;['ingredients', 'feedItems', 'fallbackBlocks'].forEach(function (key) {
                    if (has(wish, key)) requireValue(Array.isArray(wish[key]) && wish[key].length &&
                        wish[key].every(resourceId), id + '.' + key)
                })
                if (wish.kind === 'eat_food' || wish.kind === 'craft_item') requireValue(wish.item, id + '.item')
                if (wish.kind === 'visit_biome') requireValue(wish.biome, id + '.biome')
                if (wish.kind === 'place_block') requireValue(wish.block || wish.blockTag || wish.idPrefix, id + '.block')
                if (wish.kind === 'feed_animal') requireValue(wish.entity && wish.feedItems, id + '.feedItems')
                if (has(wish, 'nearHome')) requireValue(typeof wish.nearHome === 'boolean', id + '.nearHome')
                if (has(wish, 'unit')) requireValue(['blocks_from_cm', 'sec'].indexOf(wish.unit) >= 0, id + '.unit')
            } else {
                fields(wish, common.concat(['style', 'trigger', 'amount']), ['points', 'reward', 'category', 'triggers', 'requiresItems'], id)
                requireValue(['playful', 'care', 'social'].indexOf(wish.style) >= 0, id + '.style')
                requireValue(actions.indexOf(wish.trigger) >= 0, id + '.trigger')
                if (has(wish, 'requiresItems')) requireValue(Array.isArray(wish.requiresItems) && wish.requiresItems.length > 0 &&
                    wish.requiresItems.every(function (item) { return typeof item === 'string' && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(item) }),
                    id + '.requiresItems')
                if (has(wish, 'triggers')) {
                    requireValue(Array.isArray(wish.triggers) && wish.triggers.length > 0 &&
                        wish.triggers.every(function (action) { return actions.indexOf(action) >= 0 }), id + '.triggers')
                }
                requireValue(integer(wish.amount, 1), id + '.amount')
            }
            if (has(wish, 'category')) requireValue(categories.indexOf(wish.category) >= 0, id + '.category')
            if (has(wish, 'points')) requireValue(integer(wish.points, 0), id + '.points')
            if (has(wish, 'reward')) checkReward(wish.reward, id + '.reward')
            checkText(wish.title, id + '.title')
            checkText(wish.description, id + '.description')
        })
        validateList('npc_wishes', checkNpcWish, true)
        validateList('milestones', function (milestone, id) {
            fields(milestone, ['id', 'label', 'requiredTotalPoints'], ['reward'], id)
            requireValue(integer(milestone.requiredTotalPoints, 1), id + '.requiredTotalPoints')
            checkText(milestone.label, id + '.label')
            if (has(milestone, 'reward')) checkReward(milestone.reward, id + '.reward')
        }, true)
        if (has(config, 'redemptions')) validateList('redemptions', function (redemption, id) {
            fields(redemption, ['id', 'title', 'description', 'cost', 'cooldownTicks', 'reward'], [], id)
            checkText(redemption.title, id + '.title')
            checkText(redemption.description, id + '.description')
            requireValue(integer(redemption.cost, 1) && integer(redemption.cooldownTicks, 0), id + '.cost or cooldownTicks')
            checkReward(redemption.reward, id + '.reward')
        }, true)
        if (has(config, 'unlock_pools')) {
            requireValue(record(config.unlock_pools), 'unlock_pools')
            Object.keys(config.unlock_pools).forEach(function (poolId) {
                var pool = config.unlock_pools[poolId], path = 'unlock_pools.' + poolId
                requireValue(actorId(poolId), path)
                checkUnlockRule(pool, path, ['battle'])
                if (has(pool, 'battle')) checkUnlockRule(pool.battle, path + '.battle', [])
            })
        }
        if (has(config, 'permanent_upgrades')) validateList('permanent_upgrades', function (entry, id) {
            checkUpgrade(entry, id)
            if (config.unlock_pools) requireValue(has(config.unlock_pools, entry.unlockPool), id + '.unlockPool')
        }, true)
        return ids
    }

    function createCchatWishEngine(source) {
        var config = copy(source), definitions = indexConfig(config), settings = config.settings
        var redemptions = config.redemptions || [], permanentUpgrades = config.permanent_upgrades || [], customNpcWishes = []
        var players = Object.create(null), npcs = Object.create(null), helpedCounts = Object.create(null)
        var samples = Object.create(null), dailySlots = settings.dailySlotCount
        var maxActive = dailySlots || settings.maxActivePlayerWishes
        var revision = 0

        function registerNpcWish(definition) {
            var wish = copy(definition), id = wish && wish.id
            requireValue(resourceId(id) && !has(definitions, id), 'NPC wish id')
            checkNpcWish(wish, id)
            definitions[id] = wish
            customNpcWishes.push(wish)
        }
        function newLedger(nowTick) {
            return {points: 0, totalPointsEarned: 0, completedCount: 0, nextDrawTick: nowTick + settings.initialDrawDelayTicks,
                active: [], cooldowns: Object.create(null), redemptionCooldowns: Object.create(null),
                upgrades: Object.create(null), unlockedUpgrades: Object.create(null), unlockPoolCooldowns: Object.create(null),
                telemetry: Object.create(null), memories: [], unlockedMilestones: [], observations: newObservations()}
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
                if (dailySlots && wish.completed && (!wish.claimed ||
                        Math.floor(wish.completedAt / dayTicks) === Math.floor(nowTick / dayTicks))) return true
                if (wish.expiresAt > nowTick) return true
                if (!wish.completed) player.cooldowns[wish.id] = wish.expiresAt + settings.wishCooldownTicks
                revision++
                return false
            })
        }
        function observePlayer(playerId, input, nowTick) {
            var player = ledger(playerId, nowTick), observations = player.observations
            Object.keys(observationLimits).forEach(function (key) {
                ;(input[key] || []).forEach(function (id) {
                    if (!resourceId(id)) return
                    var tags = key === 'seenItems' && input.itemTags && input.itemTags[id]
                    if (has(observations[key], id)) {
                        if (Array.isArray(tags) && !Array.isArray(observations[key][id])) {
                            observations[key][id] = tags.slice()
                            revision++
                        }
                        return
                    }
                    var entries = Object.keys(observations[key])
                    if (entries.length >= observationLimits[key]) delete observations[key][entries[0]]
                    observations[key][id] = Array.isArray(tags) ? tags.slice() : true
                    revision++
                })
            })
            if (resourceId(input.food)) {
                observations.recentFoods.push(input.food)
                observations.recentFoods = observations.recentFoods.slice(-8)
                revision++
            }
            if (typeof input.hasBed === 'boolean' && observations.hasBed !== input.hasBed) {
                observations.hasBed = input.hasBed
                revision++
            }
            if (integer(input.seconds, 1)) {
                observations.homeSeconds = input.nearHome ? observations.homeSeconds + input.seconds : 0
                observations.awaySeconds = input.nearHome ? 0 : observations.awaySeconds + input.seconds
                revision++
            }
            if (input.stats) samples[playerId] = input.stats
        }
        function countActions(telemetry, kinds) {
            return kinds.reduce(function (sum, kind) { return sum + (telemetry[kind] || 0) }, 0)
        }
        function availablePlayerWishes(player, nowTick, npcPresent, fallback) {
            var care = countActions(player.telemetry, careActions)
            // PLAYFUL_ALLOWED can be recorded alongside the underlying gesture.
            var playful = Math.max(player.telemetry.PLAYFUL_ALLOWED || 0, countActions(player.telemetry, playfulActions))
            return config.player_wishes.filter(function (wish) {
                return (eligible(wish, player.observations, npcPresent) || (fallback && universal(wish, npcPresent))) &&
                    ((player.cooldowns[wish.id] || 0) <= nowTick || (fallback === 'any' && universal(wish, npcPresent))) &&
                    !player.active.some(function (active) { return active.id === wish.id })
            }).map(function (wish) {
                var count = player.telemetry[wish.trigger] || 0
                var weight = count === 0 ? 3 : 1 / Math.sqrt(count)
                if ((wish.style === 'playful' && care >= 3 && playful === 0) ||
                        (wish.style === 'care' && playful >= 3 && care === 0)) weight *= 2
                var observations = player.observations, category = wish.category
                if (category === 'travel' && observations.homeSeconds > 600) weight *= 1.5
                if (category === 'home' && observations.awaySeconds > 600) weight *= 1.5
                if (wish.kind === 'eat_food' && observations.recentFoods.indexOf(wish.item) >= 0) weight *= 0.35
                if (category && category === observations.lastCategory) weight *= 0.65
                return {id: wish.id, category: category, weight: weight}
            })
        }
        function playerWishView(active) {
            var wish = definitions[active.id]
            return {id: wish.id, style: wish.style, trigger: wish.trigger, kind: wish.kind, category: wish.category || 'bond',
                title: wish.title, description: wish.description, progress: active.progress, amount: wish.amount || wish.target,
                unit: wish.unit, points: rewardFor(wish).points || 0, expiresAt: active.expiresAt,
                completed: active.completed === true, claimed: active.claimed === true}
        }
        function addWish(playerId, player, nowTick, rng, npcPresent, refreshing) {
            var candidates = availablePlayerWishes(player, nowTick, npcPresent, false)
            if (!candidates.length && dailySlots) candidates = availablePlayerWishes(player, nowTick, npcPresent, true)
            if (!candidates.length && dailySlots && !refreshing) candidates = availablePlayerWishes(player, nowTick, npcPresent, 'any')
            if (!candidates.length) return null
            if (dailySlots) {
                var diverse = candidates.filter(function (candidate) {
                    return !player.active.some(function (active) { return definitions[active.id].category === candidate.category })
                })
                if (diverse.length) candidates = diverse
            }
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
            var wish = definitions[selected.id]
            var active = {id: selected.id, progress: 0, expiresAt: dailySlots ?
                (player.day + 1) * dayTicks : nowTick + settings.wishLifetimeTicks}
            var stat = (samples[playerId] || {})[wish.kind]
            if (statKinds.indexOf(wish.kind) >= 0 && integer(stat, 0)) active.baseline = stat
            player.active.push(active)
            if (wish.category) player.observations.lastCategory = wish.category
            revision++
            return playerWishView(active)
        }
        function drawPlayerWish(playerId, nowTick, rng, extra, npcPresent) {
            var player = ledger(playerId, nowTick)
            if (dailySlots && !extra) return rollDaily(playerId, nowTick, rng, npcPresent, false)[0] || null
            clearExpiredPlayerWishes(player, nowTick)
            if (dailySlots && player.day == null) player.day = Math.floor(nowTick / dayTicks)
            if ((!extra && nowTick < player.nextDrawTick) || player.active.length >= maxActive) return null
            var wish = addWish(playerId, player, nowTick, rng, npcPresent)
            if (wish && !extra) player.nextDrawTick = nowTick + settings.drawCooldownTicks
            return wish
        }
        function fillDaily(playerId, player, nowTick, rng, npcPresent, refreshing) {
            var drawn = []
            while (player.active.length < maxActive) {
                var wish = addWish(playerId, player, nowTick, rng, npcPresent, refreshing)
                if (!wish) break
                drawn.push(wish)
            }
            return drawn
        }
        function rollDaily(playerId, nowTick, rng, npcPresent, refresh) {
            var player = ledger(playerId, nowTick), day = Math.floor(nowTick / dayTicks), drawn = []
            if (!dailySlots) return drawn
            var countBeforePruning = player.active.length
            clearExpiredPlayerWishes(player, nowTick)
            if (player.day === day) {
                if (!refresh) {
                    if (player.active.length < countBeforePruning || (!player.active.length && !player.canceledToday))
                        return fillDaily(playerId, player, nowTick, rng, npcPresent, false)
                    return drawn
                }
                if (player.refreshed || nowTick < player.nextDrawTick) return drawn
                var previous = player.active.slice()
                player.active = player.active.filter(function (active) {
                    if (active.completed) return true
                    player.cooldowns[active.id] = nowTick + Math.max(1, settings.wishCooldownTicks)
                    return false
                })
                drawn = fillDaily(playerId, player, nowTick, rng, npcPresent, true)
                previous.forEach(function (active) {
                    if (!active.completed && player.active.length < maxActive &&
                            !player.active.some(function (wish) { return wish.id === active.id })) {
                        delete player.cooldowns[active.id]
                        player.active.push(active)
                    }
                })
                if (drawn.length) player.refreshed = true
                revision++
                return drawn
            }
            player.day = day
            player.refreshed = false
            player.canceledToday = false
            player.dayStartCompletedCount = player.completedCount
            player.nextDrawTick = nowTick + settings.drawCooldownTicks
            revision++
            return fillDaily(playerId, player, nowTick, rng, npcPresent, false)
        }
        function remember(player, event) {
            player.memories.push(copy(event))
            if (player.memories.length > 64) player.memories.shift()
        }
        function settleMilestones(playerId, nowTick) {
            var player = ledger(playerId, nowTick)
            var unlocked = []
            var milestone
            while ((milestone = config.milestones.filter(function (entry) {
                return player.totalPointsEarned >= entry.requiredTotalPoints && player.unlockedMilestones.indexOf(entry.id) < 0
            })[0])) {
                player.unlockedMilestones.push(milestone.id)
                var reward = rewardFor(milestone)
                remember(player, {type: 'milestone', id: milestone.id, title: milestone.label, tick: nowTick, points: reward.points || 0})
                applyLedgerReward(playerId, reward, nowTick)
                unlocked.push(milestone)
                revision++
            }
            return unlocked
        }
        function applyLedgerReward(playerId, reward, nowTick) {
            var player = ledger(playerId, nowTick), points = reward.points || 0
            player.points += points
            player.totalPointsEarned += points
            if (reward.refreshPlayerWishes) drawPlayerWish(playerId, nowTick, null, true)
        }
        function settleReward(playerId, event, nowTick) {
            event.points = event.reward.points || 0
            var player = ledger(playerId, nowTick)
            var memory = {type: event.type, id: event.id, title: event.title, tick: nowTick, points: event.points}
            if (event.type === 'npc_completed') memory.npcId = event.npcId
            remember(player, memory)
            applyLedgerReward(playerId, event.reward, nowTick)
            event.newMilestones = copy(settleMilestones(playerId, nowTick))
        }
        function completePlayerWish(playerId, player, active, nowTick, actionKind, meta) {
            var wish = definitions[active.id]
            active.progress = wish.amount || wish.target
            active.completed = true
            active.completedAt = nowTick
            active.actionKind = actionKind
            if (meta && actorId(meta.npcId)) active.npcId = meta.npcId
            player.completedCount++
            player.cooldowns[wish.id] = nowTick + settings.wishCooldownTicks
            revision++
        }
        function payPlayerWish(playerId, active, nowTick) {
            var wish = definitions[active.id]
            active.claimed = true
            var event = {type: 'player_completed', id: wish.id, playerId: playerId, title: wish.title, tick: nowTick,
                actionKind: active.actionKind, reward: rewardFor(wish)}
            if (active.npcId) event.npcId = active.npcId
            settleReward(playerId, event, nowTick)
            revision++
            return event
        }
        function claimPlayerWish(playerId, id, nowTick) {
            var player = ledger(playerId, nowTick)
            var active = player.active.filter(function (wish) { return wish.id === id && wish.completed && !wish.claimed })[0]
            return active ? payPlayerWish(playerId, active, nowTick) : null
        }
        function cancelPlayerWish(playerId, id, nowTick) {
            var player = ledger(playerId, nowTick), removed = null
            player.active = player.active.filter(function (wish) {
                if (removed || wish.id !== id || wish.completed || wish.claimed) return true
                removed = wish
                return false
            })
            if (!removed) return null
            var definition = definitions[removed.id]
            player.cooldowns[removed.id] = nowTick + Math.max(1, settings.wishCooldownTicks)
            player.canceledToday = true
            revision++
            return {id: removed.id, title: definition ? definition.title : removed.id}
        }
        function reportPlayerAction(playerId, actionKind, amount, nowTick, meta) {
            if (actions.indexOf(actionKind) < 0 || !integer(amount, 1)) return []
            var player = ledger(playerId, nowTick), events = []
            clearExpiredPlayerWishes(player, nowTick)
            player.telemetry[actionKind] = (player.telemetry[actionKind] || 0) + amount
            var finished = []
            player.active = player.active.filter(function (active) {
                var wish = definitions[active.id]
                var matches = wish.trigger === actionKind ||
                    (Array.isArray(wish.triggers) && wish.triggers.indexOf(actionKind) >= 0)
                if (active.completed || !matches) return true
                active.progress += amount
                if (active.progress < wish.amount) return true
                completePlayerWish(playerId, player, active, nowTick, actionKind, meta)
                finished.push(active)
                return !!dailySlots
            })
            finished.forEach(function (active) {
                if (!dailySlots) events.push(payPlayerWish(playerId, active, nowTick))
            })
            revision++
            return events
        }
        function reportLifeAction(playerId, kind, details, nowTick) {
            var player = ledger(playerId, nowTick), completed = []
            clearExpiredPlayerWishes(player, nowTick)
            player.active.forEach(function (active) {
                var wish = definitions[active.id]
                if (active.completed || wish.kind !== kind || !resourceId(details.id)) return
                var matches = details.id === wish.item
                if (kind === 'place_block') matches = (!wish.nearHome || details.nearHome === true) &&
                    blockMatches(wish, details.id, details.tags)
                if (kind === 'feed_animal') matches = details.id === wish.entity && wish.feedItems.indexOf(details.item) >= 0
                if (!matches) return
                active.progress += integer(details.amount, 1) ? details.amount : 1
                if (active.progress >= wish.target) {
                    completePlayerWish(playerId, player, active, nowTick, kind)
                    completed.push(wish.category)
                }
                revision++
            })
            return completed
        }
        function samplePlayer(playerId, sample, nowTick) {
            observePlayer(playerId, sample, nowTick)
            var player = players[playerId], completed = []
            player.active.forEach(function (active) {
                if (active.completed || active.expiresAt <= nowTick) return
                var wish = definitions[active.id], kind = wish.kind, progress = active.progress
                if (statKinds.indexOf(kind) >= 0) {
                    var value = (sample.stats || {})[kind]
                    if (!integer(value, 0)) return
                    if (!integer(active.baseline, -9007199254740991) || value - active.baseline < progress) {
                        active.baseline = value - progress
                        revision++
                    }
                    progress = value - active.baseline
                } else if (kind === 'visit_biome' || kind === 'home_rest') {
                    if (!sample.seconds && !sample.resetDuration) return
                    var within = kind === 'visit_biome' ? sample.biome === wish.biome : sample.nearHome
                    progress = within && !sample.resetDuration ? progress + sample.seconds : 0
                }
                if (progress === active.progress) return
                active.progress = progress
                if (progress >= wish.target) {
                    completePlayerWish(playerId, player, active, nowTick, kind)
                    completed.push(wish.category)
                }
                revision++
            })
            return completed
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
        function redeem(playerId, id, nowTick, npcId) {
            var entry = definitions[id]
            if (!entry || redemptions.indexOf(entry) < 0) return {reason: 'unknown'}
            var player = ledger(playerId, nowTick)
            var wait = (player.redemptionCooldowns[id] || 0) - nowTick
            if (wait > 0) return {reason: 'cooldown', waitSeconds: Math.ceil(wait / 20)}
            if (player.points < entry.cost) return {reason: 'points'}
            if (needsNpc(entry.reward) && !actorId(npcId)) return {reason: 'npc'}
            var replace = -1
            if (entry.reward.refreshPlayerWishes) {
                clearExpiredPlayerWishes(player, nowTick)
                if (player.active.length >= maxActive) {
                    if (dailySlots) player.active.some(function (active, index) {
                        if (!active.claimed) return false
                        replace = index
                        return true
                    })
                    if (replace < 0) return {reason: 'full'}
                }
                if (!availablePlayerWishes(player, nowTick, undefined, dailySlots ? 'any' : false).length) return {reason: 'pool'}
            }
            if (replace >= 0) player.active.splice(replace, 1)
            player.points -= entry.cost
            player.redemptionCooldowns[id] = nowTick + entry.cooldownTicks
            remember(player, {type: 'redeemed', id: id, title: entry.title, points: -entry.cost, tick: nowTick})
            applyLedgerReward(playerId, entry.reward, nowTick)
            revision++
            return {event: {type: 'redeemed', id: id, title: entry.title, npcId: npcId, reward: rewardFor(entry),
                newMilestones: copy(settleMilestones(playerId, nowTick))}}
        }
        function tryUnlockUpgradePool(playerId, poolId, chance, cooldownTicks, nowTick, rng) {
            var player = ledger(playerId, nowTick)
            if (nowTick < (player.unlockPoolCooldowns[poolId] || 0)) return null
            var locked = permanentUpgrades.filter(function (entry) {
                return entry.unlockPool === poolId && player.unlockedUpgrades[entry.id] !== true
            })
            if (!locked.length) return null
            player.unlockPoolCooldowns[poolId] = nowTick + Math.max(0, cooldownTicks || 0)
            revision++
            var random = rng || Math.random
            if (!(random() < chance)) return null
            var chosen = locked.length === 1 ? locked[0] : locked[Math.floor(random() * locked.length)]
            player.unlockedUpgrades[chosen.id] = true
            return {id: chosen.id, title: chosen.title, group: chosen.group}
        }
        function purchaseUpgrade(playerId, id, nowTick) {
            var entry = definitions[id]
            if (!entry || permanentUpgrades.indexOf(entry) < 0) return {reason: 'unknown'}
            var player = ledger(playerId, nowTick)
            if (player.unlockedUpgrades[id] !== true) return {reason: 'locked'}
            var level = player.upgrades[id] || 0
            if (level >= entry.maxLevel) return {reason: 'maxed'}
            var cost = entry.costs[level]
            if (player.points < cost) return {reason: 'points'}
            player.points -= cost
            player.upgrades[id] = ++level
            remember(player, {type: 'upgraded', id: id, title: entry.title, level: level, points: -cost, tick: nowTick})
            revision++
            return {event: {type: 'upgraded', id: id, title: entry.title, level: level, maxLevel: entry.maxLevel,
                cost: cost, newMilestones: []}}
        }
        function getPlayerUpgrades(playerId, nowTick) {
            var player = players[playerId] || newLedger(nowTick)
            return copy({upgrades: player.upgrades, unlockedUpgrades: player.unlockedUpgrades})
        }
        function getRelationMultipliers(playerId, nowTick) {
            var player = players[playerId] || newLedger(nowTick)
            var multipliers = {'rest:affection': 1, 'rest:trust': 1, 'rest:mood': 1}
            permanentUpgrades.forEach(function (entry) {
                var metric = entry.effect.relationMetric
                if (metric) multipliers[metric] += (player.upgrades[entry.id] || 0) * entry.effect.perLevel
            })
            return multipliers
        }

        function filterMatches(filter, state) {
            if (!filter || filter === '*') return true
            var identity = {entityTypes: [state.entityType], modelIds: [state.modelId],
                personaIds: [state.personaId], tags: state.tags || []}
            return Object.keys(filter).every(function (key) {
                return filter[key].some(function (value) { return identity[key].indexOf(value) >= 0 })
            })
        }
        function conditionMatches(condition, state) {
            if (has(situationFlags, condition)) return state[situationFlags[condition]] === true
            if (condition === 'DIRT_HIGH') return state.dirtMax >= 0.25
            if (condition === 'RAIN_EXPOSED') return state.inRain === true
            if (condition === 'HUNGRY_OR_SEASONAL') return state.hungryOrSeasonal === true
            if (condition === 'AFTER_EFFORT') return state.afterEffort === true
            if (condition === 'CLOTHES_DAMAGED') return state.clothesDamaged === true
            if (condition === 'WOUND_OPEN') return state.woundOpen === true
            if (condition === 'WOUND_SORE') return state.woundSore === true
            return state.rumpled === true
        }
        function npcWishView(active) {
            if (!active) return null
            var wish = definitions[active.id]
            if (!wish || !wish.scope) return null
            return {id: active.id, scope: wish.scope, targetPlayerId: active.targetPlayerId, expiresAt: active.expiresAt,
                title: wish.title, perception: wish.perception, completeActions: wish.completeActions.slice(), target: wish.target || 1}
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
                var wish = npcWishView(active)
                if (wish) events.push({type: 'npc_expired', npcId: npcId, wish: wish,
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
                    expiresAt: nowTick + settings.wishLifetimeTicks, progressBy: Object.create(null)}
                npc[slot] = active
                revision++
                events.push({type: 'npc_active', npcId: npcId, wish: npcWishView(active), perception: definition.perception})
            }
            var globalDefinition = null, targetedDefinition = null
            var catalog = customNpcWishes.concat(config.npc_wishes)
            var globalActive = npcWishView(npc.globalWish), targetedActive = npcWishView(npc.targetedWish)
            function closeSituation() {
                endNpcWish(npc, 'globalWish', nowTick)
                events.push({type: 'npc_expired', npcId: npcId, wish: globalActive,
                    perception: '刚才适合实现那个心愿的时刻已经过去了。'})
                globalActive = null
            }
            if (globalActive) {
                var activeCondition = definitions[globalActive.id].triggerCondition
                if ((activeCondition === 'CLEAR_NIGHT' && (state.nightWindow === false ||
                        (state.nightWindow == null && !state.clearNight))) ||
                        (activeCondition === 'RAINING' && (state.rainWindow === false ||
                        (state.rainWindow == null && !state.raining)))) closeSituation()
                // Healed (or bandaged) before anyone helped: the wish is gone.
                else if (woundConditions.indexOf(activeCondition) >= 0 && !conditionMatches(activeCondition, state)) {
                    endNpcWish(npc, 'globalWish', nowTick)
                    events.push({type: 'npc_expired', npcId: npcId, wish: globalActive,
                        perception: '伤处已经不碍事了，先前那个小心愿也就算了。'})
                    globalActive = null
                }
            }
            for (var i = 0; i < catalog.length; i++) {
                var definition = catalog[i]
                if ((npc.cooldowns[definition.id] || 0) > nowTick || !filterMatches(definition.npcFilter, state)) continue
                if (definition.scope === 'global') {
                    if (!globalDefinition && conditionMatches(definition.triggerCondition, state))
                        globalDefinition = definition
                } else if (!targetedDefinition && !targetedActive) targetedDefinition = definition
            }
            if (globalDefinition && globalActive && has(situationFlags, definitions[globalActive.id].triggerCondition) &&
                    !Object.keys(npc.globalWish.progressBy || {}).length &&
                    catalog.indexOf(globalDefinition) < catalog.indexOf(definitions[globalActive.id])) closeSituation()
            // A fresh wound comes before a wish about looks or leisure nobody has started on.
            if (globalDefinition && globalActive && woundConditions.indexOf(globalDefinition.triggerCondition) >= 0 &&
                    woundConditions.indexOf(definitions[globalActive.id].triggerCondition) < 0 &&
                    !Object.keys(npc.globalWish.progressBy || {}).length) closeSituation()
            if (globalDefinition && !globalActive) activate('globalWish', globalDefinition, null)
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
            if (actionKind !== 'companion_tick' && actionKind !== 'walk_companion') contact(npc, playerId, nowTick)
            var active = npc.globalWish, targeted = npc.targetedWish
            function advances(current, wish) {
                if (wish.completeActions.indexOf(actionKind) < 0) return false
                if (has(situationFlags, wish.triggerCondition) && !conditionMatches(wish.triggerCondition, meta || {})) return false
                if (!wish.target || wish.target === 1) return true
                current.progressBy[playerId] = (current.progressBy[playerId] || 0) + 1
                revision++
                return current.progressBy[playerId] >= wish.target
            }
            function settle(slot, current) {
                var wish = definitions[current.id]
                var reward = rewardFor(wish)
                if (current.teasedBy[playerId]) reward.points = (reward.points || 0) + wish.contrastBonusPoints
                endNpcWish(npc, slot, nowTick)
                if (slot === 'globalWish') {
                    wish.completeActions.forEach(function (action) {
                        npc.recentCompleted[action] = {id: wish.id, winnerId: playerId, expiresAt: nowTick + latecomerTicks}
                    })
                }
                var key = npcId + '/' + playerId
                var count = helpedCounts[key] = (helpedCounts[key] || 0) + 1
                var bond = count % settings.bondEveryNWishes === 0 ?
                    'rest:pos/care/wish/' + count / settings.bondEveryNWishes : null
                var event = {type: 'npc_completed', id: wish.id, title: wish.title || '角色心愿', tick: nowTick, npcId: npcId, playerId: playerId,
                    wish: npcWishView(current), reward: reward, helpedCount: count, bondSourceKey: bond,
                    perception: '你的这个小心愿刚刚实现了。'}
                settleReward(playerId, event, nowTick)
                events.push(event)
                events.push.apply(events, reportPlayerAction(playerId, 'NPC_WISH_HELPED', 1, nowTick, {npcId: npcId}))
            }
            var definition = active && definitions[active.id]
            if (definition && definition.scope === 'global' && actionKind === definition.contrastAction) {
                if (!active.teasedBy[playerId]) {
                    active.teasedBy[playerId] = true
                    revision++
                    result.contrastNote = definition.contrastPerception || '对方逗弄了你几次，你仍然想实现这个心愿。'
                    events.push({type: 'npc_contrast', npcId: npcId, playerId: playerId, wish: npcWishView(active),
                        perception: result.contrastNote})
                }
            } else if (definition && definition.scope === 'global' && definition.completeActions.indexOf(actionKind) >= 0) {
                if (advances(active, definition)) settle('globalWish', active)
            } else {
                var recent = npc.recentCompleted[actionKind]
                if (recent && recent.winnerId !== playerId && !has(situationFlags, definitions[recent.id] && definitions[recent.id].triggerCondition)) {
                    result.latecomerNote = '刚才已经有其他人帮过你了'
                    events.push({type: 'npc_latecomer', npcId: npcId, playerId: playerId,
                        wish: {id: recent.id, scope: 'global'}, perception: result.latecomerNote})
                }
            }
            var targetedWish = npcWishView(targeted)
            if (targetedWish && targeted.targetPlayerId === playerId &&
                    advances(targeted, definitions[targeted.id])) settle('targetedWish', targeted)
            return result
        }
        function handleNpcSelfComplete(npcId, actionKind, nowTick) {
            var npc = npcs[npcId]
            if (!npc) return {events: []}
            var events = clearExpiredNpcWishes(npcId, npc, nowTick), active = npc.globalWish
            var definition = active && definitions[active.id]
            var perception = ''
            if (definition && definition.scope === 'global' && definition.selfCompleteAction === actionKind && actionKind) {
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
        function clientNpcWish(active, view, playerId) {
            if (!view) return null
            var definition = definitions[view.id], reward = rewardFor(definition)
            view.teased = !!active.teasedBy[playerId]
            view.progress = (active.progressBy || {})[playerId] || 0
            view.contrastBonusPoints = definition.contrastBonusPoints || 0
            view.reward = {points: reward.points || 0, metrics: rewardMetrics(reward),
                relationTags: reward.relationTags || [], items: reward.items || [], effects: reward.effects || [],
                refreshPlayerWishes: reward.refreshPlayerWishes === true, storyTrigger: !!reward.storyTrigger}
            return view
        }
        function memoryView(event) {
            var wish = event.wish || {}, definition = definitions[wish.id]
            var view = {type: event.type, id: event.id || wish.id, title: event.title ||
                (definition && definition.title) || (event.type === 'npc_completed' ? '角色心愿' : '心愿积分支出'),
                tick: event.tick, points: event.type === 'spent' ? -event.points :
                    (event.points || (event.reward && event.reward.points) || 0)}
            if (event.type === 'upgraded') view.level = event.level
            return view
        }
        function buildClientSnapshot(playerId, nearbyNpcs, nowTick) {
            var player = players[playerId] || newLedger(nowTick)
            var nearby = []
            ;(nearbyNpcs || []).forEach(function (entry) {
                var npcId = typeof entry === 'string' ? entry : entry.npcId
                var wish = getNpcWishes(npcId, playerId, nowTick)
                var npc = npcs[npcId]
                if (!npc) return
                var completed = [], completedIds = Object.create(null)
                player.memories.slice().reverse().forEach(function (recent) {
                    if (recent.npcId !== npcId || recent.tick + latecomerTicks <= nowTick || completedIds[recent.id] ||
                            (wish.globalWish && recent.id === wish.globalWish.id) ||
                            (wish.targetedWish && recent.id === wish.targetedWish.id)) return
                    var view = npcWishView({id: recent.id, expiresAt: recent.tick + latecomerTicks})
                    if (!view) return
                    completedIds[recent.id] = true
                    view = clientNpcWish({teasedBy: {}}, view, playerId)
                    view.completed = true
                    view.reward.points = recent.points
                    completed.push(view)
                })
                if (!wish.globalWish && !wish.targetedWish && !completed.length) return
                var name = String(entry.npcName || '').replace(/§.|[\u0000-\u001f\u200d]/g, '').replace(displayEmoji, '').trim()
                nearby.push({npcId: npcId, npcName: name || npcId.slice(0, 8),
                    distance: Math.round(entry.distance || 0), globalWish: clientNpcWish(npcs[npcId].globalWish, wish.globalWish, playerId),
                    targetedWish: clientNpcWish(npcs[npcId].targetedWish, wish.targetedWish, playerId), completedWishes: completed})
            })
            nearby.sort(function (first, second) { return first.distance - second.distance })
            var day = Math.floor(nowTick / dayTicks)
            var active = player.active.filter(function (wish) {
                return wish.expiresAt > nowTick || (dailySlots && wish.completed &&
                    (!wish.claimed || Math.floor(wish.completedAt / dayTicks) === day))
            }).map(playerWishView)
            var unlockedUpgrades = permanentUpgrades.filter(function (entry) {
                return player.unlockedUpgrades[entry.id] === true
            }).map(function (entry) {
                var level = player.upgrades[entry.id] || 0, maxed = level >= entry.maxLevel
                var nextCost = maxed ? null : entry.costs[level]
                return {id: entry.id, title: entry.title, description: entry.description, group: entry.group,
                    level: level, maxLevel: entry.maxLevel, nextCost: nextCost, affordable: !maxed && player.points >= nextCost,
                    maxed: maxed, perLevel: entry.effect.perLevel, unit: entry.unit || '%'}
            })
            return {points: player.points, totalPointsEarned: player.totalPointsEarned, completedCount: player.completedCount,
                maxActive: maxActive, nextDrawTick: player.nextDrawTick, active: active, day: day + 1, refreshed: player.refreshed === true,
                dailyCompleted: player.day === day ? player.completedCount - (player.dayStartCompletedCount || 0) : 0,
                memories: player.memories.map(memoryView), unlockedMilestones: player.unlockedMilestones.slice(),
                milestones: config.milestones.map(function (milestone) {
                    var unlocked = player.unlockedMilestones.indexOf(milestone.id) >= 0
                    return {id: milestone.id, label: milestone.label, requiredTotalPoints: milestone.requiredTotalPoints,
                        unlocked: unlocked, remainingPoints: unlocked ? 0 : Math.max(0, milestone.requiredTotalPoints - player.totalPointsEarned)}
                }),
                redemptions: redemptions.map(function (entry) {
                    return {id: entry.id, title: entry.title, description: entry.description, cost: entry.cost,
                        affordable: player.points >= entry.cost, requiresWishSlot: entry.reward.refreshPlayerWishes === true,
                        cooldownRemainingSeconds: Math.max(0, Math.ceil(((player.redemptionCooldowns[entry.id] || 0) - nowTick) / 20))}
                }), nearbyNpcWishes: nearby, permanentUpgrades: unlockedUpgrades,
                lockedUpgradeCount: permanentUpgrades.length - unlockedUpgrades.length,
                // Undiscovered upgrades by where they unlock (unlockPool), in config order: the shop says where to look.
                lockedUpgradePools: lockedPools(player)}
        }
        function lockedPools(player) {
            var order = [], counts = Object.create(null)
            permanentUpgrades.forEach(function (entry) {
                if (player.unlockedUpgrades[entry.id] === true) return
                if (!counts[entry.unlockPool]) { counts[entry.unlockPool] = 0; order.push(entry.unlockPool) }
                counts[entry.unlockPool]++
            })
            return order.map(function (pool) { return {pool: pool, count: counts[pool]} })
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
            requireValue(record(active) && resourceId(active.id) && tickValue(active.expiresAt) &&
                (scope === 'global' ? active.targetPlayerId === null : actorId(active.targetPlayerId)), 'saved NPC wish')
            var definition = definitions[active.id]
            if (definition && definition.scope !== scope) return null
            active.teasedBy = readMap(active.teasedBy, 'saved contrast', actorId, function (value) { return value === true })
            if (has(active, 'progressBy')) active.progressBy = readMap(active.progressBy, 'saved NPC progress', actorId, tickValue)
            else if (definition && definition.target) active.progressBy = Object.create(null)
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
                player.redemptionCooldowns = readMap(has(player, 'redemptionCooldowns') ? player.redemptionCooldowns : {},
                    'saved redemption cooldowns', resourceId, tickValue)
                player.upgrades = readMap(has(player, 'upgrades') ? player.upgrades : {}, 'saved upgrades', resourceId, tickValue)
                player.unlockedUpgrades = readMap(has(player, 'unlockedUpgrades') ? player.unlockedUpgrades : {},
                    'saved unlocked upgrades', resourceId, function (value) { return value === true })
                player.unlockPoolCooldowns = readMap(has(player, 'unlockPoolCooldowns') ? player.unlockPoolCooldowns : {},
                    'saved unlock pool cooldowns', actorId, tickValue)
                permanentUpgrades.forEach(function (entry) {
                    if (player.upgrades[entry.id] > 0) {
                        player.upgrades[entry.id] = Math.min(player.upgrades[entry.id], entry.maxLevel)
                        player.unlockedUpgrades[entry.id] = true
                    }
                })
                player.telemetry = readMap(player.telemetry, 'saved telemetry', anyKey, tickValue)
                var observations = player.observations || newObservations()
                Object.keys(observationLimits).forEach(function (key) {
                    var stored = observations[key] || {}, limited = {}
                    Object.keys(stored).filter(resourceId).slice(-observationLimits[key]).forEach(function (id) {
                        limited[id] = key === 'seenItems' && Array.isArray(stored[id]) ? stored[id].filter(resourceId) : true
                    })
                    observations[key] = limited
                })
                observations.recentFoods = (observations.recentFoods || []).filter(resourceId).slice(-8)
                player.observations = observations
                player.active = player.active.filter(function (active) {
                    requireValue(record(active) && tickValue(active.progress) && tickValue(active.expiresAt), 'saved player wish')
                    return config.player_wishes.indexOf(definitions[active.id]) >= 0
                })
                player.memories = player.memories.slice(-64)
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
            samples = Object.create(null)
            revision++
        }
        return {drawPlayerWish: drawPlayerWish, reportPlayerAction: reportPlayerAction, evaluateNpcState: evaluateNpcState,
            rollDaily: rollDaily, claimPlayerWish: claimPlayerWish, cancelPlayerWish: cancelPlayerWish,
            observePlayer: observePlayer, samplePlayer: samplePlayer,
            reportLifeAction: reportLifeAction, forgetSample: function (id) { delete samples[id] },
            handleNpcAction: handleNpcAction, handleNpcSelfComplete: handleNpcSelfComplete, spendPoints: spendPoints,
            registerNpcWish: registerNpcWish, redeem: redeem, rewardMetrics: rewardMetrics, needsNpc: needsNpc,
            tryUnlockUpgradePool: tryUnlockUpgradePool, purchaseUpgrade: purchaseUpgrade,
            getPlayerUpgrades: getPlayerUpgrades, getRelationMultipliers: getRelationMultipliers,
            settleMilestones: function (playerId, nowTick) { return copy(settleMilestones(playerId, nowTick)) },
            redemptionNeedsNpc: function (id) {
                var entry = definitions[id]
                return redemptions.indexOf(entry) >= 0 && needsNpc(entry.reward)
            },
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
