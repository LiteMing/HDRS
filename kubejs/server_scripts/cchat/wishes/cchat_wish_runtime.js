// priority: -10
// requires: creaturechat
;(function () {
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/cchat_wishes.json')))
    var engine = global.createCchatWishEngine(config)
    var UUID = Java.loadClass('java.util.UUID')
    var ChatData = Java.loadClass('com.owlmaddie.chat.ChatDataManager')
    var ResourceLocation = safely(function () { return Java.loadClass('net.minecraft.resources.ResourceLocation') })
    var Stats = safely(function () { return Java.loadClass('net.minecraft.stats.Stats') })
    var BuiltInRegistries = safely(function () { return Java.loadClass('net.minecraft.core.registries.BuiltInRegistries') })
    var ForgeRegistries = safely(function () { return Java.loadClass('net.minecraftforge.registries.ForgeRegistries') })
    var JavaString = safely(function () { return Java.loadClass('java.lang.String') })
    var AttributeModifier = safely(function () { return Java.loadClass('net.minecraft.world.entity.ai.attributes.AttributeModifier') })
    var AttributeOperation = safely(function () { return Java.loadClass('net.minecraft.world.entity.ai.attributes.AttributeModifier$Operation') })
    var ServerPlayer = safely(function () { return Java.loadClass('net.minecraft.server.level.ServerPlayer') })
    var ISpellItem = safely(function () { return Java.loadClass('dev.xkmc.youkaishomecoming.content.item.danmaku.ISpellItem') })
    var YHStg = safely(function () { return Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStg') })
    var YHEffects = safely(function () { return Java.loadClass('dev.xkmc.youkaishomecoming.init.registrate.YHEffects') })
    var Animal = safely(function () { return Java.loadClass('net.minecraft.world.entity.animal.Animal') })
    var Villager = safely(function () { return Java.loadClass('net.minecraft.world.entity.npc.AbstractVillager') })
    var producer = 'cchat:wishes', authority = 'P1_LOCAL_ENHANCED', ttl = 600000
    var storageKey = 'cchat_wishes_v1', radiusSquared = 24 * 24
    var daily = !!config.settings.dailySlotCount, smallFlowerTag = 'minecraft:small_flowers'
    var upgrades = config.permanent_upgrades || [], unlockPools = config.unlock_pools || {}
    var modifierIds = Object.create(null)
    var attributeUpgrades = upgrades.filter(function (entry) { return !!entry.effect.attribute })
    var smallFlowers = [], observedAnimals = Object.create(null)
    config.player_wishes.forEach(function (wish) {
        if (wish.blockTag === smallFlowerTag) smallFlowers = wish.fallbackBlocks || []
        if (wish.kind === 'feed_animal') observedAnimals[wish.entity] = true
    })
    var registration = CreatureChatEvents.registerPerceptionProducer(producer, authority, ttl)
    if (!registration.isSuccess()) throw Error(producer + ' registration failed: ' + registration.getMessage())

    var world = null, savedRevision = 0, nextScan = 0, retired = false
    var npcs = Object.create(null), sentSnapshots = Object.create(null), warned = Object.create(null)
    var stateProviders = Object.create(null), registeredWishes = []
    var sampled = Object.create(null), pots = Object.create(null), withdrawals = Object.create(null), nextSample = 0
    var inDanmakuSession = Object.create(null), walking = Object.create(null)

    function safely(read, fallback) {
        try {
            var value = read()
            return value == null ? fallback : value
        } catch (ignored) { return fallback }
    }
    function member(target, key, fallback) {
        return safely(function () { return target[key] }, fallback)
    }
    function call(target, key, args, fallback) {
        return safely(function () { return target[key].apply(target, args || []) }, fallback)
    }
    function number(value) {
        return value == null ? NaN : safely(function () { return Number(value) }, NaN)
    }
    function numeric(value, fallback) {
        var result = number(value)
        return isFinite(result) ? result : fallback
    }
    function identifier(value) { return safely(function () { return String(value || '') }, '') }
    function levelOf(entity) { return member(entity, 'level') }
    function dimensionId(level) {
        var value = member(level, 'dimension')
        if (typeof value === 'function') value = call(level, 'dimension')
        return identifier(call(value, 'location', [], value))
    }
    function serverHost() { return member(Utils, 'server') }

    function warnOnce(operation, error) {
        if (warned[operation]) return
        warned[operation] = true
        console.warn('[CChat Wishes] ' + operation + ': ' + error)
    }

    function load(server) {
        if (retired || !call(server, 'overworld')) return false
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
        nextScan = nextSample = 0
        npcs = Object.create(null)
        sampled = Object.create(null)
        pots = Object.create(null)
        withdrawals = Object.create(null)
        inDanmakuSession = Object.create(null)
        walking = Object.create(null)
        sentSnapshots = Object.create(null)
        warned = Object.create(null)
    }

    // KubeJS 1.20.1 remaps Level#getGameTime() to getTime(), and Forge Mojmap uses dayTime().
    function levelTime(level) {
        var value = numeric(call(level, 'getTime'), NaN)
        if (isFinite(value)) return value
        value = numeric(member(level, 'time'), NaN)
        if (isFinite(value)) return value
        return numeric(call(level, 'getGameTime'), numeric(member(world, 'tickCount'), 0))
    }
    function levelDayTime(level) {
        var value = numeric(call(level, 'dayTime'), NaN)
        if (isFinite(value)) return value
        return numeric(call(level, 'getDayTime'), numeric(member(level, 'dayTime'), 0))
    }
    function timeOfDay(level) { return ((levelDayTime(level) % 24000) + 24000) % 24000 }
    function tick() { return Math.max(0, Math.floor(levelTime(call(world, 'overworld')))) }
    function idOf(value) { return identifier(member(value, 'uuid', value)) }
    function online(id) {
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return null
        var uuid = call(UUID, 'fromString', [id])
        return uuid ? call(call(world, 'getPlayerList'), 'getPlayer', [uuid]) : null
    }
    function eachList(list, visit) {
        if (Array.isArray(list)) { list.forEach(visit); return }
        var size = numeric(call(list, 'size'), 0)
        for (var i = 0; i < size; i++) {
            var value = call(list, 'get', [i])
            if (value != null) visit(value)
        }
    }
    function isNpc(entity) {
        return /^[a-zA-Z0-9_:-]{1,128}$/.test(idOf(entity)) && call(entity, 'isLiving') === true &&
            identifier(member(entity, 'type')) !== 'minecraft:player' &&
            call(entity, 'isAlive') === true && call(CreatureChatEvents, 'hasCharacterSheet', [idOf(entity)]) === true
    }
    function nearby(player, npc) {
        var dimension = dimensionId(levelOf(player))
        return !!dimension && dimension === dimensionId(levelOf(npc)) && call(npc, 'isRemoved') !== true &&
            call(npc, 'isAlive') === true && distanceSquared(npc, player) <= radiusSquared
    }
    function distanceSquared(npc, player) { return numeric(call(npc, 'distanceToSqr', [player]), Infinity) }
    function isPlayer(entity) {
        return (identifier(member(entity, 'type')) === 'minecraft:player' || call(entity, 'isPlayer') === true) &&
            /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(idOf(entity)) &&
            !!levelOf(entity) && call(entity, 'isFake') !== true && call(entity, 'isSpectator') !== true
    }
    function stackId(stack) {
        if (call(stack, 'isEmpty') === true) return ''
        var id = identifier(member(stack, 'id'))
        return id === 'minecraft:air' ? '' : id
    }
    function coordinates(entity) {
        function coordinate(name, getter) {
            var value = number(member(entity, name))
            return isFinite(value) ? value : number(call(entity, getter))
        }
        var x = coordinate('x', 'getX'), y = coordinate('y', 'getY'), z = coordinate('z', 'getZ')
        return isFinite(x) && isFinite(y) && isFinite(z) ? {x: x, y: y, z: z} : null
    }
    function homeInfo(player, block) {
        var spawn = call(player, 'getSpawnLocation')
        var home = coordinates(spawn), where = coordinates(block || member(player, 'block') || player)
        var respawnDimension = call(player, 'getRespawnDimension')
        var expected = identifier(call(respawnDimension, 'location', [], respawnDimension))
        if (!expected) expected = dimensionId(call(spawn, 'getLevel', [], member(spawn, 'level')))
        var current = dimensionId(block ? call(block, 'getLevel', [], member(block, 'level', levelOf(player))) : levelOf(player))
        var near = false
        if (home && where && (!expected || expected === current)) {
            var x = home.x - where.x, y = home.y - where.y, z = home.z - where.z
            near = x * x + y * y + z * z <= radiusSquared
        }
        return {hasBed: !!spawn, nearHome: near}
    }
    function resource(value) {
        if (!ResourceLocation) return value
        var split = value.split(':')
        return safely(function () { return new ResourceLocation(split[0], split[1]) }, value)
    }
    function hasFloatingEffect(player) {
        var effect = call(member(YHEffects, 'FLOATING'), 'get')
        return (effect && call(player, 'hasEffect', [effect]) === true) ||
            call(member(player, 'potionEffects'), 'isActive', ['youkaishomecoming:floating']) === true
    }
    function isPlayerFlying(player) {
        return hasFloatingEffect(player) || member(call(player, 'getAbilities'), 'flying') === true
    }
    function canPlayerFly(player) {
        return isPlayerFlying(player) || member(call(player, 'getAbilities'), 'mayfly') === true
    }
    function isSpellCardStack(stack) {
        if (!stack || call(stack, 'isEmpty') === true) return false
        return safely(function () { return ISpellItem && stack.getItem() instanceof ISpellItem }) ||
            /^youkaishomecoming:.*spell/.test(stackId(stack))
    }
    function modifierId(id) {
        if (!modifierIds[id]) {
            var name = 'cchat_wishes:' + id
            var uuid = safely(function () { return UUID.nameUUIDFromBytes(JavaString.valueOf(name).getBytes()) })
            if (!uuid) uuid = safely(function () { return UUID.nameUUIDFromBytes(new JavaString(name).getBytes()) })
            if (uuid) modifierIds[id] = uuid
        }
        return modifierIds[id]
    }
    function syncPlayerAttributes(player) {
        if (!attributeUpgrades.length || !AttributeModifier || !AttributeOperation) return
        var levels = engine.getPlayerUpgrades(idOf(player), tick()).upgrades, flying = isPlayerFlying(player)
        attributeUpgrades.forEach(function (entry) {
            var effect = entry.effect, key = resource(effect.attribute), uuid = modifierId(entry.id)
            var attr = call(member(BuiltInRegistries, 'ATTRIBUTE'), 'get', [key]) ||
                call(member(ForgeRegistries, 'ATTRIBUTES'), 'getValue', [key])
            var instance = attr && uuid ? call(player, 'getAttribute', [attr]) : null
            if (!instance) return
            var conditional = effect.conditional === 'flying', level = levels[entry.id] || 0
            var amount = level * effect.perLevel, operation = member(AttributeOperation, effect.operation.toUpperCase())
            var active = level > 0 && (!conditional || flying), current = call(instance, 'getModifier', [uuid])
            safely(function () {
                if (current) instance.removeModifier(uuid)
                if (!active || !operation) return
                var modifier = new AttributeModifier(uuid, 'cchat_wishes:' + entry.id, amount, operation)
                if (conditional) instance.addTransientModifier(modifier)
                else instance.addPermanentModifier(modifier)
            })
        })
    }
    function hasTag(entry, tag) {
        var found = call(entry, 'hasTag', [resource(tag)])
        if (found !== true) found = call(entry, 'hasTag', [tag])
        if (found === true) return true
        var tags = member(entry, 'tags')
        if (Array.isArray(tags)) return tags.some(function (value) { return identifier(value).replace(/^#/, '') === tag })
        if (call(tags, 'contains', [resource(tag)]) === true) return true
        var iterator = call(tags, 'iterator')
        while (call(iterator, 'hasNext') === true) {
            var next = call(iterator, 'next')
            if (next == null) break
            if (identifier(next).replace(/^#/, '') === tag) return true
        }
        return false
    }
    function isSmallFlower(stack) {
        return smallFlowers.indexOf(stackId(stack)) >= 0 || hasTag(stack, smallFlowerTag)
    }
    function isEdibleOrDrink(stack) {
        if (!stack || !stackId(stack)) return false
        if (call(stack, 'isEdible') === true || call(call(stack, 'getItem'), 'isEdible') === true) return true
        var anim = identifier(call(stack, 'getUseAnimation')).toUpperCase()
        if (anim === 'EAT' || anim === 'DRINK') return true
        var id = stackId(stack)
        return /(?:^|:)(?:.*(?:tea|sake|dango|mochi|stew|soup|pie|cake|bread|cookie|bun|ramen|soba|udon|juice|milk))$/.test(id)
    }
    function observeStack(sample, stack) {
        var id = stackId(stack)
        if (!id) return
        sample.seenItems.push(id)
        if (smallFlowers.indexOf(id) < 0 && hasTag(stack, smallFlowerTag)) sample.itemTags[id] = [smallFlowerTag]
    }
    function holdingFlower(player) {
        return isSmallFlower(member(player, 'mainHandItem')) || isSmallFlower(member(player, 'offHandItem'))
    }
    var statFields = {boat_one_cm: 'BOAT_ONE_CM', traded_with_villager: 'TRADED_WITH_VILLAGER'}
    var statCache = Object.create(null)
    function canonicalCustomStat(path) {
        if (path in statCache) return statCache[path]
        var key = statFields[path] ? member(Stats, statFields[path]) : null
        if (!key && BuiltInRegistries) {
            key = call(member(BuiltInRegistries, 'CUSTOM_STAT'), 'get', [resource('minecraft:' + path)])
        }
        var stat = key && Stats ? call(member(Stats, 'CUSTOM'), 'get', [key]) : null
        statCache[path] = stat || key || null
        return statCache[path]
    }
    function customStat(stats, path) {
        if (!stats) return NaN
        if (Stats || BuiltInRegistries) {
            var resolved = canonicalCustomStat(path)
            return resolved ? number(call(stats, 'get', [resolved])) : NaN
        }
        return number(call(stats, 'get', ['minecraft:' + path]))
    }
    function playerStats(player) {
        var stats = call(player, 'getStats', [], member(player, 'stats'))
        return {walk_distance: number(call(stats, 'getWalkDistance')), swim_distance: number(call(stats, 'getSwimDistance')),
            catch_fish: number(call(stats, 'getFishCaught')), boat_distance: customStat(stats, 'boat_one_cm'),
            villager_trade: customStat(stats, 'traded_with_villager')}
    }
    function entitiesNear(player) {
        var box = call(call(player, 'getBoundingBox'), 'inflate', [24])
        return box ? call(levelOf(player), 'getEntitiesWithin', [box]) : null
    }
    function playerObservation(player, seconds, inspect) {
        var home = homeInfo(player), biome = identifier(call(member(player, 'block'), 'getBiomeId'))
        var sample = {seenItems: [], itemTags: Object.create(null), seenCreatures: [], visitedBiomes: biome ? [biome] : [],
            hasBed: home.hasBed, nearHome: home.nearHome, biome: biome, seconds: seconds, stats: playerStats(player)}
        if (inspect) {
            var inventory = call(player, 'getInventory', [], member(player, 'inventory'))
            var stacks = call(inventory, 'getAllItems', [], member(inventory, 'allItems'))
            if (stacks) eachList(stacks, function (stack) { observeStack(sample, stack) })
            else {
                var size = numeric(call(inventory, 'getContainerSize'), 0)
                for (var i = 0; i < size; i++) observeStack(sample, call(inventory, 'getItem', [i]))
            }
            eachList(entitiesNear(player), function (entity) {
                var type = identifier(member(entity, 'type'))
                if (observedAnimals[type] || type === 'minecraft:villager' || safely(function () {
                    return (Animal && entity instanceof Animal) || (Villager && entity instanceof Villager)
                })) sample.seenCreatures.push(type)
            })
        }
        return sample
    }
    function raining(level) {
        var value = call(level, 'isRaining', [], member(level, 'raining'))
        return typeof value === 'boolean' ? value : null
    }
    function outside(entity) {
        var pos = call(entity, 'blockPosition', [], member(member(entity, 'block'), 'pos'))
        return pos != null && call(levelOf(entity), 'canSeeSky', [pos]) === true
    }
    function outdoorsTogether(npc, player) {
        return !!player && distanceSquared(npc, player) <= 64 && outside(npc) && outside(player)
    }
    function clearNight(level, wet) {
        var time = timeOfDay(level)
        return wet === false && dimensionId(level) === 'minecraft:overworld' && time >= 13000 && time < 23000
    }
    function situation(npc, player) {
        var level = levelOf(npc), outdoors = outdoorsTogether(npc, player), wet = raining(level)
        return {outdoors: outdoors, raining: wet === true, clearNight: outdoors && clearNight(level, wet)}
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
                distance: Math.sqrt(distanceSquared(npc, player))})
        })
        return engine.buildClientSnapshot(playerId, entries, now)
    }
    function sync(player, now, force, toast, openJournal) {
        var id = idOf(player), state = snapshot(id, now, player), json = JSON.stringify(state)
        if (!force && sentSnapshots[id] === json) return
        try {
            state.serverTick = now
            if (toast) state.toast = toast
            if (openJournal) state.openJournal = true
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
            if (details && details.part) {
                payload.part = details.part
                payload.restoredAll = details.restoredAll
            }
            var result = CreatureChatEvents.emitPerceptionFixture(npcId, JSON.stringify({
                fixtureId: producer + '/' + event.wish.scope, producer: producer, observerNpcId: npcId, playerId: playerId,
                subject: {type: 'entity', id: playerId || npcId}, observedAt: Date.now(), authority: authority,
                dimension: dimensionId(levelOf(npc)), confidence: 1, summary: event.perception.slice(0, 256),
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
            var keys = Object.keys(metrics), book = global.restRelationship
            var hasRelationReward = keys.some(function (key) {
                return key === 'rest:affection' || key === 'rest:trust' || key === 'rest:mood'
            })
            var feedbackNpc = hasRelationReward && book && typeof book.feedbackSnapshot === 'function'
                ? (npc || book.findNpc(npcId)) : null
            if (feedbackNpc && typeof book.read === 'function' && feedbackNpc.level &&
                    typeof feedbackNpc.level.getTime === 'function' &&
                    !CreatureChatEvents.hasPlayerExtension(npcId,playerId,'rest:feeding_state'))
                book.read(feedbackNpc,playerId,Number(feedbackNpc.level.getTime()),true)
            var before = feedbackNpc && book.feedbackSnapshot(npcId,playerId)
            keys.forEach(function (metric) {
                try {
                    if (CreatureChatEvents.addRelationMetric(npcId, playerId, metric, metrics[metric]) == null)
                        warnOnce('reward ' + metric, 'metric unavailable')
                } catch (error) { warnOnce('reward ' + metric, error) }
            })
            if (before) book.notifyChange(feedbackNpc,playerId,before)
            if (feedbackNpc && (Number(metrics['rest:affection']) > 0 || Number(metrics['rest:trust']) > 0) &&
                    typeof global.restInteractionPromotion === 'function') {
                var after = book.feedbackSnapshot(npcId,playerId)
                if (after) global.restInteractionPromotion(feedbackNpc,playerId,after)
            }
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
            // Use a native bond kind. The source key describes the event; replay evidence checks Origin.SCRIPT.
            var bond = CreatureChatEvents.upsertBond(event.npcId, event.playerId, event.bondSourceKey, 'other',
                '这位伙伴多次留意并帮你实现了日常的小心愿。')
            if (bond && !bond.isSuccess()) warnOnce('upsert Bond', bond.getMessage())
        } catch (error) { warnOnce('upsert Bond', error) }
    }
    function actionbar(player, text) {
        try { player.displayClientMessage(Text.of(text), true) }
        catch (error) { warnOnce('send actionbar', error) }
    }
    function newWishText(wishes) {
        if (!wishes || !wishes.length) return ''
        if (wishes.length === 1) return '新心愿：' + wishes[0].title
        return '获得 ' + wishes.length + ' 条新心愿：' + wishes[0].title + ' 等'
    }
    function notifyNewWishes(player, wishes) {
        var text = newWishText(wishes)
        if (text) actionbar(player, text)
    }
    function notifyNewNpcWish(npc, close, event) {
        if (!event || event.type !== 'npc_active' || !event.wish || !event.wish.title) return
        var text = npcName(npc) + '有了新心愿：' + event.wish.title
        var targetId = event.wish.targetPlayerId
        if (targetId) {
            var target = online(targetId)
            if (target && nearby(target, npc)) actionbar(target, text)
            return
        }
        ;(close || []).forEach(function (player) {
            if (isPlayer(player)) actionbar(player, text)
        })
    }
    function tell(player, text) { call(player, 'tell', [text]) }
    function attemptUnlock(player, poolId, chance, cooldownTicks, now) {
        var before = engine.getRevision()
        var unlocked = engine.tryUnlockUpgradePool(idOf(player), poolId, chance, cooldownTicks, now)
        if (engine.getRevision() !== before) save()
        if (unlocked) {
            actionbar(player, '灵光乍现：心愿兑换已解锁「' + unlocked.title + '」')
            tell(player, '心愿兑换已解锁永久加成：「' + unlocked.title + '」，打开手账即可查看。')
            sync(player, now, true)
        }
        return unlocked
    }
    function discoverUpgrade(player, poolId, now, battle) {
        var pool = member(unlockPools, poolId), rule = battle ? member(pool, 'battle', pool) : pool
        return rule ? attemptUnlock(player, poolId, rule.chance, rule.cooldownTicks, now) : null
    }
    function discoveredByExploring(completed) {
        return completed.indexOf('travel') >= 0 || completed.indexOf('leisure') >= 0
    }
    function scanUpgradeDiscovery(player, now, walkDistance, explored) {
        if (!upgrades.length) return
        syncPlayerAttributes(player)
        var id = idOf(player)
        var session = Boolean(call(YHStg, 'isInDanmakuSession', [player]))
        if (inDanmakuSession[id] && !session) discoverUpgrade(player, 'danmaku', now, true)
        inDanmakuSession[id] = session
        if (canPlayerFly(player)) discoverUpgrade(player, 'mobility_flight', now)
        var walk = walking[id]
        if (isFinite(walkDistance)) {
            if (!walk || walkDistance < walk.previous) walk = walking[id] = {previous: walkDistance, distance: 0}
            walk.distance += walkDistance - walk.previous
            walk.previous = walkDistance
        }
        if (explored || (walk && walk.distance > 15000)) {
            if (walk) walk.distance = 0
            discoverUpgrade(player, 'mobility_walk', now)
        }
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
        if (npcChanged) eachList(call(world, 'getPlayers'), function (viewer) {
            if (nearby(viewer, row.entity)) sync(viewer, now, false)
        })
    }

    function incompleteIds(playerId, now) {
        var map = Object.create(null)
        ;(engine.buildClientSnapshot(playerId, [], now).active || []).forEach(function (wish) {
            if (wish && !wish.completed) map[wish.id] = wish.title
        })
        return map
    }
    function notifyNewlyCompleted(player, playerId, before, now) {
        if (!daily || !player) return
        var completed = []
        ;(engine.buildClientSnapshot(playerId, [], now).active || []).forEach(function (wish) {
            if (wish && wish.completed && before[wish.id]) completed.push(wish.title)
        })
        if (completed.length === 1) actionbar(player, '心愿达成：' + completed[0] + '，打开手账领取奖励。')
        else if (completed.length > 1) actionbar(player, '达成 ' + completed.length + ' 条心愿，打开手账领取奖励。')
    }
    function recordAction(player, npc, kind, playfulAllowed, details) {
        if (!load(serverHost()) || !isNpc(npc)) return []
        var playerId = idOf(player), npcId = idOf(npc), now = tick()
        if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(playerId) || playerId === npcId) return []
        if (kind === 'REPEATED_WITHDRAWAL') withdrawals[playerId] = 0
        var row = track(npc), current = online(playerId)
        var before = daily && current ? incompleteIds(playerId, now) : null
        var meta = situation(npc, current)
        meta.npcId = npcId
        meta.flowerAvailable = kind === 'gift_flower'
        var events = engine.reportPlayerAction(playerId, kind, 1, now, meta)
        events = events.concat(engine.handleNpcAction(npcId, playerId, kind, now, meta).events)
        if (playfulAllowed) events = events.concat(engine.reportPlayerAction(playerId, 'PLAYFUL_ALLOWED', 1, now, meta))
        save()
        applyEvents(row, events, now, current, details)
        if (before && !events.length) notifyNewlyCompleted(current, playerId, before, now)
        return events
    }

    function dirtMax(npc) {
        var raw = identifier(call(member(npc, 'persistentData'), 'getString', ['rest:surface_care']))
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
        if (dimensionId(level) !== 'minecraft:overworld') return false
        var dayTime = timeOfDay(level)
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
    function npcState(npc, ctx, seasonal) {
        var state = {entityType: identifier(member(npc, 'type')), modelId: '', personaId: '', tags: [], hungryOrSeasonal: seasonal,
            dirtMax: 0, inRain: raining(ctx.level) === true && outside(npc)}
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
        var tags = member(npc, 'tags'), iterator = call(tags, 'iterator')
        while (call(iterator, 'hasNext') === true) {
            var tag = call(iterator, 'next')
            if (tag == null) break
            addTag(state.tags, tag)
        }
        if (daily) {
            var wet = raining(ctx.level)
            state.rainWindow = wet === true
            state.raining = state.rainWindow && ctx.nearbyPlayers.length > 0
            state.nightWindow = clearNight(ctx.level, wet)
            state.outdoors = ctx.nearbyPlayers.some(function (player) { return outdoorsTogether(npc, player) })
            state.clearNight = state.nightWindow && state.outdoors
            state.flowerAvailable = ctx.gift || ctx.nearbyPlayers.some(holdingFlower)
        }
        Object.keys(stateProviders).forEach(function (id) {
            try {
                var supplied = stateProviders[id](npc, ctx)
                if (!supplied) return
                ;['hungryOrSeasonal', 'afterEffort', 'rumpled', 'inRain', 'clothesDamaged', 'woundOpen', 'woundSore'].forEach(function (flag) {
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
                affection: number(call(CreatureChatEvents, 'getRelationMetric', [ctx.npcId, id, 'rest:affection'])),
                trust: number(call(CreatureChatEvents, 'getRelationMetric', [ctx.npcId, id, 'rest:trust']))}
        })
        return state
    }
    function scanNpc(npc, players, now, seasonal, gift) {
        var npcId = idOf(npc), row = track(npc)
        var close = players.filter(function (player) { return nearby(player, npc) })
        var state = npcState(npc, {npcId: npcId, nowTick: now, server: world, level: levelOf(npc),
            nearbyPlayers: close, gift: gift}, seasonal)
        engine.evaluateNpcState(npcId, state, now).forEach(function (event) {
            publishEvent(row, event)
            notifyNewNpcWish(npc, close, event)
        })
        publishActive(row, engine.getNpcWishes(npcId, '', now).globalWish)
        close.forEach(function (player) {
            publishActive(row, engine.getNpcWishes(npcId, idOf(player), now).targetedWish)
        })
    }
    function localNpcs(player) {
        var result = []
        eachList(entitiesNear(player), function (npc) {
            if (isNpc(npc) && nearby(player, npc)) result.push(npc)
        })
        return result.sort(function (a, b) { return distanceSquared(a, player) - distanceSquared(b, player) })
    }
    function refreshNearby(player, now) {
        var close = localNpcs(player)
        if (!close.length) return
        var players = [], level = levelOf(player), dimension = dimensionId(level), seasonal = mealSlot(level)
        eachList(call(world, 'getPlayers'), function (candidate) {
            if (isPlayer(candidate) && dimensionId(levelOf(candidate)) === dimension) players.push(candidate)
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
        var now = tick(), seen = Object.create(null), players = call(world, 'getPlayers')
        var meals = Object.create(null), playersByDimension = Object.create(null)
        eachList(players, function (player) {
            if (!isPlayer(player)) return
            var dimension = dimensionId(levelOf(player))
            if (!playersByDimension[dimension]) playersByDimension[dimension] = []
            playersByDimension[dimension].push(player)
        })
        eachList(call(world, 'getEntities'), function (npc) {
            if (!isNpc(npc)) return
            var npcId = idOf(npc), level = levelOf(npc), dimension = dimensionId(level)
            seen[npcId] = true
            if (meals[dimension] == null) meals[dimension] = mealSlot(level)
            scanNpc(npc, playersByDimension[dimension] || [], now, meals[dimension])
        })
        Object.keys(npcs).forEach(function (id) { if (!seen[id]) delete npcs[id] })
        // Drawing also initializes the first deadline and prunes expired wishes.
        eachList(players, function (player) {
            if (!isPlayer(player)) return
            settleExistingMilestones(player, now)
            if (!daily) {
                var drawn = engine.drawPlayerWish(idOf(player), now)
                if (drawn) notifyNewWishes(player, [drawn])
            }
        })
        save()
        eachList(players, function (player) { if (isPlayer(player)) sync(player, now, false) })
        return Object.keys(seen).length
    }

    function tickCompanions(player, now, previous, position, dimension) {
        var id = idOf(player), close = Object.create(null)
        var lastPosition = previous && previous.dimension === dimension ? previous.position : null
        var movement = 0
        if (position && lastPosition) {
            var x = position.x - lastPosition.x, z = position.z - lastPosition.z
            movement = x * x + z * z
        }
        Object.keys(npcs).forEach(function (npcId) {
            var row = npcs[npcId], npc = row.entity
            if (!nearby(player, npc)) return
            if (!outdoorsTogether(npc, player)) return
            close[npcId] = true
            if (!previous || !previous.close[npcId]) return
            var wish = engine.getNpcWishes(npcId, id, now).globalWish
            if (!wish) return
            var state = situation(npc, player)
            var action = null
            if (state.clearNight && wish.completeActions.indexOf('companion_tick') >= 0) action = 'companion_tick'
            if (movement >= 0.25 && movement <= 64 && call(player, 'isPassenger') !== true &&
                    wish.completeActions.indexOf('walk_companion') >= 0) action = 'walk_companion'
            if (!action) return
            var events = engine.handleNpcAction(npcId, id, action, now, state).events
            if (events.length) {
                save()
                applyEvents(row, events, now, player)
            }
        })
        return close
    }
    function updateDaily(player, now, inspect, advance) {
        var id = idOf(player), previous = sampled[id], position = coordinates(player)
        var dimension = dimensionId(levelOf(player))
        var continuous = previous && previous.dimension === dimension && now - previous.tick >= 20 && now - previous.tick <= 40
        var sample = playerObservation(player, advance && continuous ? 1 : 0, inspect)
        sample.resetDuration = advance && !continuous
        var completed = engine.samplePlayer(id, sample, now)
        var nearbyIds = Object.keys(npcs)
        var npcPresent = inspect ? localNpcs(player).length > 0 : nearbyIds.some(function (npcId) {
            return nearby(player, npcs[npcId].entity)
        })
        var rolled = engine.rollDaily(id, now, null, npcPresent, false)
        if (rolled && rolled.length) notifyNewWishes(player, rolled)
        if (advance) {
            var close = tickCompanions(player, now, continuous ? previous : null, position, dimension)
            sampled[id] = {tick: now, position: position, dimension: dimension, close: close}
            scanUpgradeDiscovery(player, now, sample.stats.walk_distance, discoveredByExploring(completed))
        } else if (discoveredByExploring(completed)) discoverUpgrade(player, 'mobility_walk', now)
    }
    function lifeAction(player, kind, details) {
        if (!isPlayer(player) || !details.id || !load(serverHost())) return
        var id = idOf(player), now = tick()
        if (kind === 'eat_food' || kind === 'craft_item') engine.observePlayer(id, {
            seenItems: [details.id], food: kind === 'eat_food' ? details.id : undefined
        }, now)
        if (kind === 'feed_animal') engine.observePlayer(id, {
            seenItems: [details.item], seenCreatures: [details.id]
        }, now)
        var completed = engine.reportLifeAction(id, kind, details, now)
        if (discoveredByExploring(completed)) discoverUpgrade(player, 'mobility_walk', now)
        save()
        sync(player, now, false)
    }
    function placed(player, block) {
        var id = identifier(member(block, 'id'))
        if (!id) return
        lifeAction(player, 'place_block', {id: id, nearHome: homeInfo(player, block).nearHome,
            tags: hasTag(block, smallFlowerTag) ? [smallFlowerTag] : []})
    }
    function settlePots() {
        Object.keys(pots).forEach(function (key) {
            var entry = pots[key]
            delete pots[key]
            if (!isPlayer(entry.player) || dimensionId(levelOf(entry.player)) !== entry.dimension) return
            var block = call(entry.level, 'getBlock', [entry.pos])
            if (identifier(member(block, 'id')) === entry.expected) placed(entry.player, block)
        })
    }
    function bind(group, name, listener) {
        if (typeof member(group, name) !== 'function') return
        try { group[name](listener) }
        catch (error) { warnOnce('bind ' + name, error) }
    }
    if (daily) {
        var itemEvents = typeof ItemEvents === 'undefined' ? null : ItemEvents
        var blockEvents = typeof BlockEvents === 'undefined' ? null : BlockEvents
        bind(itemEvents, 'foodEaten', function (event) {
            lifeAction(member(event, 'entity'), 'eat_food', {id: stackId(member(event, 'item'))})
        })
        bind(itemEvents, 'crafted', function (event) {
            var item = member(event, 'item')
            lifeAction(member(event, 'entity'), 'craft_item', {id: stackId(item), amount: number(member(item, 'count'))})
        })
        bind(blockEvents, 'placed', function (event) {
            var player = member(event, 'entity')
            if (isPlayer(player)) placed(player, member(event, 'block'))
        })
        // Adding a plant to an existing flower pot changes its block state without a BlockItem placement.
        bind(blockEvents, 'rightClicked', function (event) {
            var player = member(event, 'entity'), block = member(event, 'block'), item = stackId(member(event, 'item'))
            if (!isPlayer(player) || identifier(member(block, 'id')) !== 'minecraft:flower_pot' ||
                    item.indexOf('minecraft:') !== 0 || !load(serverHost())) return
            var level = levelOf(player), pos = member(block, 'pos', call(block, 'getPos')), point = coordinates(block)
            if (!pos || !point) return
            var dimension = dimensionId(level), key = [dimension, point.x, point.y, point.z].join('/')
            if (!pots[key]) pots[key] = {player: player, level: level, pos: pos, dimension: dimension,
                expected: 'minecraft:potted_' + item.slice('minecraft:'.length)}
        })
        bind(itemEvents, 'entityInteracted', function (event) {
            var player = member(event, 'entity'), target = member(event, 'target'), item = member(event, 'item')
            if (!isPlayer(player) || !target || !stackId(item) || !load(serverHost())) return
            var type = identifier(member(target, 'type'))
            if (observedAnimals[type] && call(target, 'isAlive') !== false && call(target, 'isFood', [item]) !== false &&
                    (call(target, 'isBaby') === true || (numeric(call(target, 'getAge'), 0) === 0 &&
                    call(target, 'canFallInLove') !== false))) {
                lifeAction(player, 'feed_animal', {id: type, item: stackId(item)})
            }
            if (isNpc(target) && nearby(player, target)) {
                if (isSmallFlower(item)) {
                    scanNpc(target, [player], tick(), mealSlot(levelOf(target)), true)
                    recordAction(player, target, 'gift_flower', false)
                } else if (isEdibleOrDrink(item)) {
                    scanNpc(target, [player], tick(), mealSlot(levelOf(target)), false)
                    recordAction(player, target, 'FEED_COMPLETED', false)
                }
            }
        })
        bind(CreatureChatEvents, 'onPlayerSendMessage', function (event) {
            if (call(event, 'isAutoGenerated') === true || call(event, 'isCancelled') === true) return
            var player = call(event, 'getPlayer'), target = call(event, 'getEntity')
            if (!isPlayer(player) || !load(serverHost())) return
            if (!target) {
                var uuid = call(UUID, 'fromString', [call(event, 'getEntityId')])
                if (uuid) target = call(levelOf(player), 'getEntity', [uuid])
            }
            if (!isNpc(target) || !nearby(player, target)) return
            scanNpc(target, [player], tick(), mealSlot(levelOf(target)))
            recordAction(player, target, 'chat', false)
        })
    }

    if (daily || upgrades.length) bind(PlayerEvents, 'inventoryChanged', function (event) {
        var player = member(event, 'entity'), stack = member(event, 'item')
        if (!isPlayer(player) || !load(serverHost())) return
        var now = tick()
        if (daily) {
            var sample = {seenItems: [], itemTags: Object.create(null)}
            observeStack(sample, stack)
            if (sample.seenItems.length) engine.observePlayer(idOf(player), sample, now)
        }
        if (isSpellCardStack(stack)) discoverUpgrade(player, 'danmaku', now)
    })
    var wishEvents = {
        onSpellCard: function (event) {
            var outcome = call(event, 'getOutcome')
            var result = identifier(call(outcome, 'name', [], outcome))
            if ((result !== 'BROKEN' && result !== 'TIMEOUT') || !ServerPlayer || !load(serverHost())) return
            var caster = call(event, 'getCaster'), opponent = call(event, 'getOpponent'), now = tick()
            if (safely(function () { return caster instanceof ServerPlayer }) && isPlayer(caster))
                discoverUpgrade(caster, 'danmaku', now, true)
            if (safely(function () { return opponent instanceof ServerPlayer }) && isPlayer(opponent) && idOf(opponent) !== idOf(caster))
                discoverUpgrade(opponent, 'danmaku', now, true)
        }
    }
    global.cchatWishesEvents = wishEvents
    function playerSnapshot(player) {
        if (!load(serverHost())) return null
        var id = idOf(player)
        return snapshot(id, tick(), online(id))
    }
    var api = {
        registerStateProvider: registerStateProvider,
        registerNpcWish: registerNpcWish,
        onRelationshipSettled: function (npc, event, stats, delta) {
            if (!event) return []
            if (stats && upgrades.length && load(serverHost())) {
                var player = online(idOf(event.player)), now = tick()
                if (isPlayer(player)) {
                    if (stats.affection >= 40 || (stats.affection <= 5 && delta && delta.a < 0))
                        discoverUpgrade(player, 'bond_affection', now)
                    if (stats.trust >= 30 || (stats.trust <= 5 && delta && delta.t < 0))
                        discoverUpgrade(player, 'bond_trust', now)
                    if (stats.mood >= 45 || stats.mood <= -25) discoverUpgrade(player, 'bond_mood', now)
                }
            }
            var kind = event.outcome
            // Mending reports the milestone directly, including its part and overall damage state.
            if (kind === 'CLOTHES_MENDED' || kind === 'SEWING_PRICK') return []
            if (kind === 'TOUCH_GROOMING' &&
                    (event.careOutcome === 'CARE' || event.careOutcome === 'HELPFUL_BUT_ROUGH') && !event.stop) {
                kind = 'TOUCH_GROOMING_CARE'
            }
            if (kind === 'TOUCH_APPROPRIATE' && (event.stop || event.tier >= 3)) return []
            return recordAction(event.player, npc, kind, delta && delta.allowed === true,
                kind === 'SPONGE_CLEAN' ? {zone:event.region} : null)
        },
        reportAction: function (player, npc, kind, meta) {
            var details = {}
            if (meta && /^[a-zA-Z0-9_]{1,32}$/.test(meta.zone || '')) details.zone = String(meta.zone)
            if (meta && (meta.tool === 'sponge' || meta.tool === 'finger')) details.tool = meta.tool
            if (kind === 'CLOTHES_MENDED' && meta && /^[a-zA-Z0-9_]{1,32}$/.test(meta.part || '')) {
                details.part = String(meta.part)
                details.restoredAll = meta.restoredAll === true
            }
            if (kind === 'FEED_WITHDRAWAL') {
                if (!load(serverHost()) || !isNpc(npc)) return []
                var playerId = idOf(player), npcId = idOf(npc), now = tick()
                if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(playerId) || playerId === npcId) return []
                var count = (withdrawals[playerId] || 0) + 1
                withdrawals[playerId] = count
                if (count >= 3) {
                    withdrawals[playerId] = 0
                    return recordAction(player, npc, 'REPEATED_WITHDRAWAL', false, details)
                }
                var current = online(playerId)
                if (current) {
                    var active = engine.buildClientSnapshot(playerId, [], now).active || []
                    var chasing = active.some(function (wish) {
                        return wish && !wish.completed && wish.id === 'rest:wish_tease_withdraw'
                    })
                    if (chasing) actionbar(current, '欲擒故纵进度：' + count + ' / 3')
                }
                return []
            }
            return recordAction(player, npc, kind, false, details)
        },
        reportNpcSelfClean: function (npc, kind) {
            if (!load(serverHost()) || !isNpc(npc)) return []
            var now = tick(), events = engine.handleNpcSelfComplete(idOf(npc), kind, now).events
            save()
            applyEvents(track(npc), events, now, null)
            return events
        },
        getPoints: function (player) { var state = playerSnapshot(player); return state ? state.points : 0 },
        getTotalPoints: function (player) { var state = playerSnapshot(player); return state ? state.totalPointsEarned : 0 },
        getRelationMultipliers: function (player) {
            return load(serverHost()) ? engine.getRelationMultipliers(idOf(player), tick()) :
                {'rest:affection': 1, 'rest:trust': 1, 'rest:mood': 1}
        },
        attemptUnlockPool: function (player, poolId, chance) {
            if (!load(serverHost())) return null
            var current = online(idOf(player)), pool = member(unlockPools, poolId)
            return isPlayer(current) ? attemptUnlock(current, poolId, chance, member(pool, 'cooldownTicks', 0), tick()) : null
        },
        spendPoints: function (player, amount, reason) {
            if (!load(serverHost())) return false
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
            if (!load(serverHost())) return {globalWish: null, targetedWish: null}
            return engine.getNpcWishes(idOf(npc), idOf(player), tick())
        },
        scanNow: function () { return load(serverHost()) ? scan() : 0 }
    }

    function draw(player, now) {
        var id = idOf(player), state = snapshot(id, now, null)
        var wait = Math.ceil((state.nextDrawTick - now) / 20)
        if (daily) {
            if (state.refreshed) return '今天已经刷新过心愿。'
            if (wait > 0) return '距离下次刷新还有 ' + wait + ' 秒。'
            var drawn = engine.rollDaily(id, now, null, localNpcs(player).length > 0, true)
            return drawn.length ? newWishText(drawn) : '当前没有可刷新的心愿。'
        }
        if (state.active.length >= state.maxActive) return '探索心愿已满。'
        if (wait > 0) return '距离下次抽取还有 ' + wait + ' 秒。'
        var wish = engine.drawPlayerWish(id, now)
        return wish ? '新心愿：' + wish.title + '。' + wish.description : '当前没有可抽取的探索心愿。'
    }
    function claim(player, id, now) {
        var playerId = idOf(player), event = engine.claimPlayerWish(playerId, id, now)
        if (!event) return '这项心愿暂时无法领取。'
        var rolled = daily ? engine.rollDaily(playerId, now, null, localNpcs(player).length > 0, false) : []
        save()
        var row = event.npcId && npcs[event.npcId]
        applyReward(event.reward, player, row && row.entity, event.npcId, playerId)
        applyMilestones(event.newMilestones, player, row && row.entity, event.npcId, playerId)
        var extra = newWishText(rolled)
        return extra ? '已领取 ' + event.points + ' 点心愿点 · ' + extra : '已领取 ' + event.points + ' 点心愿点。'
    }
    function cancel(player, id, now) {
        var playerId = idOf(player), removed = engine.cancelPlayerWish(playerId, id, now)
        if (!removed) return '这项心愿暂时无法取消。'
        if (removed.id === 'rest:wish_tease_withdraw') withdrawals[playerId] = 0
        save()
        return '已取消心愿：' + removed.title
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
            if (event.reward && event.reward.refreshPlayerWishes) {
                var active = snapshot(playerId, now, null).active
                var added = active && active.length ? active[active.length - 1] : null
                if (added && added.title) return '已兑换：' + event.title + ' · 新心愿：' + added.title
            }
            return '已兑换：' + event.title
        }
        var messages = {unknown: '这项兑换已下架。', cooldown: '兑换冷却剩余 ' + result.waitSeconds + ' 秒。',
            points: '可用心愿积分不足。', full: '探索心愿已满。', pool: '当前没有可抽取的探索心愿。',
            npc: '请靠近一位有角色档案的角色再兑换。'}
        return messages[result.reason]
    }

    function command(run) {
        return function (ctx) {
            var player = call(call(ctx, 'getSource'), 'getPlayer')
            if (!isPlayer(player) || !load(serverHost())) return 0
            run(player, tick())
            return 1
        }
    }
    function buildCommand(root, commands) {
        root.then(commands.literal('wishes')
            .executes(command(function (player, now) {
                if (daily) updateDaily(player, now, true, false)
                refreshNearby(player, now)
                save()
                sync(player, now, true, null, true)
            }))
            .then(commands.literal('status').executes(command(function (player, now) {
                var state = snapshot(idOf(player), now, player)
                var wait = Math.max(0, Math.ceil((state.nextDrawTick - now) / 20))
                tell(player, '心愿积分 ' + state.points + '，累计 ' + state.totalPointsEarned +
                    '，当前心愿 ' + state.active.length + ' 个。抽取冷却剩余 ' + wait + ' 秒。')
            })))
            .then(commands.literal('draw').executes(command(function (player, now) {
                var message = draw(player, now)
                save()
                sync(player, now, false)
                if (message.indexOf('新心愿') >= 0) actionbar(player, message)
                tell(player, message)
            })))
            .then(commands.literal('npc_check').executes(command(function (player, now) {
                var wishes = snapshot(idOf(player), now, player).nearbyNpcWishes
                if (!wishes.length) tell(player, '附近没有当前可见的角色心愿。')
                wishes.forEach(function (row) {
                    if (row.globalWish) tell(player, row.globalWish.perception)
                    if (row.targetedWish) tell(player, row.targetedWish.perception)
                })
            })))
            .then(commands.literal('list').executes(command(function (player, now) {
                var active = snapshot(idOf(player), now, player).active
                if (!active.length) tell(player, '当前没有探索心愿。')
                active.forEach(function (wish) {
                    tell(player, wish.title + '（' + wish.progress + '/' + wish.amount + '）' + wish.description)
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
    function upgrade(player, id, now) {
        var result = engine.purchaseUpgrade(idOf(player), id, now), event = result.event
        if (event) {
            syncPlayerAttributes(player)
            return '永久加成已升级：' + event.title + ' Lv.' + event.level + ' / ' + event.maxLevel
        }
        var messages = {unknown: '这项永久加成已下架。', locked: '尚未发现这项永久加成。',
            maxed: '这项永久加成已达到上限。', points: '可用心愿积分不足。'}
        return messages[result.reason]
    }
    NetworkEvents.dataReceived('cchat:wishes_action', function (event) {
        var player = member(event, 'player'), data = call(event, 'getData'), action = identifier(call(data, 'getString', ['action']))
        if (!isPlayer(player) || ['sync', 'draw', 'redeem', 'claim', 'cancel', 'upgrade'].indexOf(action) < 0 || !load(serverHost())) return
        var now = tick()
        if (action !== 'upgrade') {
            settleExistingMilestones(player, now)
            if (daily) updateDaily(player, now, action !== 'claim' && action !== 'cancel', false)
        }
        if (action === 'sync') refreshNearby(player, now)
        var id = identifier(call(data, 'getString', ['id'])), toast
        if (action === 'draw') toast = draw(player, now)
        if (action === 'redeem') toast = redeem(player, id, now)
        if (action === 'claim') toast = claim(player, id, now)
        if (action === 'cancel') toast = cancel(player, id, now)
        if (action === 'upgrade') toast = upgrade(player, id, now)
        if (toast) actionbar(player, toast)
        save()
        sync(player, now, true, toast)
    })
    PlayerEvents.loggedIn(function (event) {
        var player = member(event, 'player')
        if (!isPlayer(player) || !load(serverHost())) return
        var now = tick()
        settleExistingMilestones(player, now)
        if (daily) updateDaily(player, now, true, true)
        else {
            if (upgrades.length) scanUpgradeDiscovery(player, now, playerStats(player).walk_distance, false)
            var drawn = engine.drawPlayerWish(idOf(player), now)
            if (drawn) notifyNewWishes(player, [drawn])
        }
        save()
        sync(player, now, true)
    })
    bind(PlayerEvents, 'respawned', function (event) {
        var player = member(event, 'player')
        if (isPlayer(player) && load(serverHost())) syncPlayerAttributes(player)
    })
    PlayerEvents.loggedOut(function (event) {
        var id = idOf(member(event, 'player'))
        delete sentSnapshots[id]
        delete sampled[id]
        delete withdrawals[id]
        delete walking[id]
        delete inDanmakuSession[id]
        if (engine) engine.forgetSample(id)
    })
    ServerEvents.loaded(function (event) { load(member(event, 'server')) })
    ServerEvents.tick(function (event) {
        var server = member(event, 'server'), counter = numeric(member(server, 'tickCount'), 0)
        if (retired || (counter < nextScan && (!(daily || upgrades.length) ||
                (counter < nextSample && !Object.keys(pots).length))) ||
                !load(server)) return
        if (daily) settlePots()
        if ((daily || upgrades.length) && counter >= nextSample) {
            var now = tick(), inspect = counter >= nextScan
            nextSample = counter + 20
            eachList(call(world, 'getPlayers'), function (player) {
                if (!isPlayer(player)) return
                if (daily) {
                    updateDaily(player, now, inspect, true)
                    sync(player, now, false)
                } else scanUpgradeDiscovery(player, now, playerStats(player).walk_distance, false)
            })
        }
        if (counter >= nextScan) {
            nextScan = counter + config.settings.npcScanIntervalTicks
            scan()
        }
    })
    ServerEvents.unloaded(clearWorld)
    CreatureChatEvents.onScriptUnload(function () {
        clearWorld()
        retired = true
        if (global.cchatWishes === api) delete global.cchatWishes
        if (global.cchatWishesEvents === wishEvents) delete global.cchatWishesEvents
        if (global.cchatScriptSubcommandBuilders) {
            global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (entry) {
                return entry.builder !== buildCommand
            })
        }
    })
})()
