'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

const kubejs = path.resolve(__dirname, '..')
const base = 'server_scripts/cchat/'
const configPath = 'config/cchat_wishes.json'
const corePath = base + 'wishes/cchat_wish_core.js'
const runtimePath = base + 'wishes/cchat_wish_runtime.js'
const clientPath = 'client_scripts/cchat_wishes_client.js'
const keyPath = 'startup_scripts/cchat_wishes_keybind.js'
const spellCardEvent = 'dev.xkmc.youkaishomecoming.compat.stg.event.SpellCardEvent'
const {read} = require('./pack_files.cjs')
const createEngine = require(path.join(kubejs, corePath))
const config = () => JSON.parse(read(configPath))
const plain = value => JSON.parse(JSON.stringify(value))
const player = '20000000-0000-4000-8000-000000000001'
const other = '20000000-0000-4000-8000-000000000002'
const npc = '10000000-0000-4000-8000-000000000001'
const mud = 'rest:npc_clean_mud'
const warm = 'rest:npc_warm_meal'
const companion = 'rest:npc_companion_time'
const milestone = 'rest:milestone_story_investigation'
const tease = 'rest:wish_tease_withdraw'
const help = 'rest:wish_help_npc'
const graze = 'rest:upgrade_graze_efficiency'
const hitbox = 'rest:upgrade_danmaku_hitbox'
const power = 'rest:upgrade_initial_power'
const move = 'rest:upgrade_move_speed'
const flight = 'rest:upgrade_flight_speed'
const affection = 'rest:upgrade_affection_rate'
const trust = 'rest:upgrade_trust_rate'
const mood = 'rest:upgrade_mood_rate'
const emoji = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F|\u20E3/u
const legacyConfig = () => {
    const cfg = config()
    delete cfg.settings.dailySlotCount
    delete cfg.permanent_upgrades
    delete cfg.unlock_pools
    cfg.settings.maxActivePlayerWishes = 3
    cfg.player_wishes = cfg.player_wishes.filter(wish => wish.trigger)
    cfg.player_wishes.forEach(wish => { delete wish.category })
    cfg.npc_wishes = cfg.npc_wishes.slice(0, 6)
    return cfg
}
const startImmediately = () => {
    const cfg = legacyConfig()
    cfg.settings.initialDrawDelayTicks = 0
    return cfg
}
function fundUpgradeState(engine, points, now = 100) {
    engine.observePlayer(player, {}, now)
    const saved = engine.exportState()
    saved.players[player].points = saved.players[player].totalPointsEarned = points
    return saved
}

test('anti-routine drawing favors untried styles, caps active wishes, and respects deadlines', () => {
    const engine = createEngine(legacyConfig())
    assert.equal(engine.drawPlayerWish(player, 0), null)
    assert.equal(engine.drawPlayerWish(player, 2399), null)
    assert.equal(engine.buildClientSnapshot(player, [], 2399).nextDrawTick, 2400)
    const baseline = createEngine(startImmediately())
    assert.equal(baseline.drawPlayerWish(player, 0, () => .2).id, 'rest:wish_gentle_grooming')
    engine.reportPlayerAction(player, 'FEED_COMPLETED', 100, 100)
    assert.equal(engine.drawPlayerWish(player, 2400, () => .2).id, tease)

    const care = createEngine(startImmediately())
    care.reportPlayerAction(player, 'FEED_COMPLETED', 100, 0)
    care.reportPlayerAction(player, 'TOUCH_GROOMING_CARE', 4, 0)
    assert.equal(care.drawPlayerWish(player, 0, () => .27).id, 'rest:wish_massage_shoulder')

    assert.equal(engine.drawPlayerWish(player, 20399, () => 0), null)
    assert.ok(engine.drawPlayerWish(player, 20400, () => 0))
    assert.ok(engine.drawPlayerWish(player, 38400, () => 0))
    assert.equal(engine.drawPlayerWish(player, 56400, () => 0), null)
    assert.equal(engine.buildClientSnapshot(player, [], 56400).active.length, 3)
    assert.deepEqual(engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 74400), [])
    assert.notEqual(engine.drawPlayerWish(player, 74400, () => 0).id, tease)
    assert.equal(engine.exportState().players[player].cooldowns[tease], 110400)
    assert.notEqual(engine.drawPlayerWish(player, 110399, () => 0).id, tease)
    assert.equal(engine.drawPlayerWish(player, 128400, () => 0).id, tease)
})

test('exploration progress earns spendable and cumulative points and spending preserves milestones', () => {
    const cfg = startImmediately()
    cfg.settings.drawCooldownTicks = 0
    cfg.player_wishes[0].amount = 2
    const engine = createEngine(cfg)
    assert.equal(engine.drawPlayerWish(player, 0, () => 0).id, tease)
    assert.deepEqual(engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 1), [])
    assert.equal(engine.buildClientSnapshot(player, [], 1).active[0].progress, 1)
    const completion = engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 2)[0]
    assert.equal(completion.points, 15)
    assert.equal(completion.type, 'player_completed')
    for (let tick = 3; tick <= 5; tick++) {
        const wish = engine.drawPlayerWish(player, tick, () => 0)
        assert.notEqual(wish.id, tease)
        engine.reportPlayerAction(player, wish.trigger, 1, tick)
    }
    const earned = engine.buildClientSnapshot(player, [], 5)
    assert.equal(earned.points, 60)
    assert.equal(earned.totalPointsEarned, 60)
    assert.deepEqual(earned.unlockedMilestones, [milestone])
    assert.equal(engine.spendPoints(player, 61, 'too much', 6), false)
    assert.equal(engine.spendPoints(player, 0, 'zero', 6), false)
    assert.equal(engine.spendPoints(player, 60, 'story', 6), true)
    const spent = engine.buildClientSnapshot(player, [], 6)
    assert.equal(spent.points, 0)
    assert.equal(spent.totalPointsEarned, 60)
    assert.deepEqual(spent.unlockedMilestones, [milestone])
})

test('first global wish helper gets points, exploration credit and every third Bond', () => {
    const engine = createEngine(startImmediately())
    const draw = engine.drawPlayerWish(player, 0, () => .99)
    assert.equal(draw.id, help)
    assert.deepEqual(engine.evaluateNpcState(npc, {dirtMax: .249}, 0), [])
    for (let i = 0; i < 6; i++) {
        const now = i * 12001
        const active = engine.evaluateNpcState(npc, {dirtMax: .25}, now)
        assert.equal(active[0].wish.id, mud)
        const { events } = engine.handleNpcAction(npc, player, 'SPONGE_CLEAN', now + 1)
        assert.deepEqual(events[0].reward, {metrics: {'rest:affection': 1.25, 'rest:trust': 0.48, 'rest:mood': 25}, points: 20})
        assert.equal(events[0].helpedCount, i + 1)
        assert.equal(events[0].bondSourceKey, (i + 1) % 3 ? null : 'rest:pos/care/wish/' + (i + 1) / 3)
        assert.equal(events[1]?.id, i === 0 ? help : undefined)
        const late = engine.handleNpcAction(npc, other, 'SPONGE_CLEAN', now + 2)
        assert.deepEqual(late.events.map(event => event.type), ['npc_latecomer'])
        assert.ok(late.latecomerNote)
        assert.deepEqual(engine.handleNpcAction(npc, player, 'SPONGE_CLEAN', now + 2).events, [])
        assert.deepEqual(engine.evaluateNpcState(npc, {dirtMax: .9}, now + 10), [])
    }
    assert.equal(engine.buildClientSnapshot(player, [], 72010).points, 140)
    assert.equal(engine.buildClientSnapshot(other, [], 72010).points, 0)
})

test('a bath resolves a mud wish with a self-reflection and no player credit', () => {
    const engine = createEngine(config())
    engine.evaluateNpcState(npc, {dirtMax: .9}, 1)
    const result = engine.handleNpcSelfComplete(npc, 'SELF_BATH_CLEAN', 20)
    assert.deepEqual(result.events.map(event => event.type), ['npc_self_completed'])
    assert.match(result.selfCompletePerception, /自己.*洗干净/)
    assert.equal(result.events[0].reward, undefined)
    assert.equal(engine.getNpcWishes(npc, player, 20).globalWish, null)
    assert.deepEqual(engine.exportState().players, {})
    assert.deepEqual(engine.handleNpcAction(npc, player, 'SPONGE_CLEAN', 30).events, [])
})

test('withdrawal adds a contrast without resolving the meal and rewards the later helper', () => {
    const engine = createEngine(startImmediately())
    assert.equal(engine.drawPlayerWish(player, 0, () => 0).id, tease)
    engine.evaluateNpcState(npc, {hungryOrSeasonal: true}, 2)
    assert.equal(engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 3)[0].id, tease)
    const contrast = engine.handleNpcAction(npc, player, 'REPEATED_WITHDRAWAL', 3)
    assert.equal(contrast.events[0].type, 'npc_contrast')
    assert.match(contrast.contrastNote, /仍然想/)
    assert.equal(engine.getNpcWishes(npc, player, 3).globalWish.id, warm)
    assert.deepEqual(engine.handleNpcAction(npc, player, 'REPEATED_WITHDRAWAL', 4).events, [])
    assert.equal(engine.handleNpcAction(npc, player, 'FEED_COMPLETED', 5).events[0].reward.points, 30)
    assert.equal(engine.buildClientSnapshot(player, [], 5).points, 45)
})

test('companion wish uses inclusive thresholds and interaction idle time, and accepts only its target', () => {
    const engine = createEngine(config())
    const state = {relations: [
        {playerId: player, affection: 30, trust: 20},
        {playerId: other, affection: 100, trust: 19.9},
        {playerId: 'below-affection', affection: 29.9, trust: 100}
    ]}
    assert.deepEqual(engine.evaluateNpcState(npc, state, 0), [])
    assert.deepEqual(engine.evaluateNpcState(npc, state, 11999), [])
    const events = engine.evaluateNpcState(npc, state, 12000)
    assert.equal(events[0]?.wish.id, companion)
    assert.equal(events[0].wish.targetPlayerId, player)
    assert.equal(engine.getNpcWishes(npc, other, 12000).targetedWish, null)
    assert.deepEqual(engine.handleNpcAction(npc, other, 'FEED_COMPLETED', 12001).events, [])
    assert.equal(engine.handleNpcAction(npc, player, 'TOUCH_APPROPRIATE', 12002).events[0].reward.points, 25)
    assert.deepEqual(engine.evaluateNpcState(npc, state, 24001), [])
    assert.equal(engine.evaluateNpcState(npc, state, 24002)[0].wish.id, companion)
})

test('engine state round-trips and validates the catalog and persisted version', () => {
    const cfg = startImmediately()
    const engine = createEngine(cfg)
    engine.drawPlayerWish(player, 10, () => 0)
    engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 11)
    engine.evaluateNpcState(npc, {hungryOrSeasonal: true}, 11)
    engine.handleNpcAction(npc, player, 'REPEATED_WITHDRAWAL', 11)
    const exported = plain(engine.exportState())
    const loaded = createEngine(cfg)
    loaded.importState(exported)
    assert.deepEqual(loaded.exportState(), exported)
    assert.deepEqual(loaded.buildClientSnapshot(player, [npc], 12), engine.buildClientSnapshot(player, [npc], 12))
    assert.equal(loaded.handleNpcAction(npc, player, 'FEED_COMPLETED', 12).events[0].reward.points, 30)
    assert.throws(() => loaded.importState({...exported, version: 2}), /saved state version/)
    assert.equal(loaded.buildClientSnapshot(player, [], 12).points, 45)
    assert.throws(() => createEngine({...cfg, settings: {}}), /settings/)
    assert.throws(() => createEngine({...cfg, player_wishes: [cfg.player_wishes[0], cfg.player_wishes[0]]}), /id/)
    cfg.player_wishes[0].title += '\uD83C\uDF1F'
    assert.throws(() => createEngine(cfg), /title/)
})

function runtime({seed = .99, stored = '', cfg = legacyConfig(), yh = false} = {}) {
    const fixtures = [], packets = [], metrics = [], bonds = [], bars = [], tells = [], warnings = []
    const tags = [], items = [], effects = [], stories = [], extraMobs = []
    const uuidRequests = [], floatingEffect = {}, forgeListeners = new Map()
    const serverEvents = {}, playerEvents = {}, networkEvents = {}, itemEvents = {}, blockEvents = {}, relationships = new Map()
    const list = values => ({size: () => values.length, get: index => values[index]})
    let now = 20000, scans = 0, writes = 0, fixtureTime = 0
    let raining = false, sky = true, dayTime = 0, festival = false, dirt = .25, spirit = 50
    let metricUnavailable = false, saveUnavailable = false, unload, chat, freshBlock
    const tag = 'cchat_wishes_v1'
    const persistentData = {
        getString(key) { assert.equal(key, tag); return stored },
        putString(key, value) {
            assert.equal(key, tag)
            if (saveUnavailable) throw Error('test save unavailable')
            stored = value
            writes++
        }
    }
    const level = {
        dimension: 'minecraft:overworld', getTime: () => now, dayTime: () => dayTime,
        isRaining: () => raining, canSeeSky: () => sky,
        getEntitiesWithin: () => list([mob, ...extraMobs, ...players]),
        getBlock: () => freshBlock
    }
    const mob = {
        type: 'youkaishomecoming:shrine_maiden', level, uuid: npc, isLiving: () => true, isAlive: () => true,
        isRemoved: () => false, distanceToSqr: () => 16, blockPosition: () => 'npc-position',
        getDisplayName: () => ({getString: () => '博丽灵梦'}),
        potionEffects: {add: (...args) => effects.push([npc, ...args])},
        persistentData: {
            getString(key) { assert.equal(key, 'rest:surface_care'); return JSON.stringify({dirt: {a: .01, b: dirt}}) },
            contains(key, type) { return key === 'cchat_reimu_spirit' && type === 99 },
            getInt(key) { assert.equal(key, 'cchat_reimu_spirit'); return spirit }
        }
    }
    class ServerPlayer {}
    class SpellItem {}
    class AttributeModifier {
        constructor(id, name, amount, operation) { Object.assign(this, {id, name, amount, operation}) }
    }
    function addModifier(modifiers, modifier, permanent) {
        assert.ok(!modifiers.has(modifier.id), 'duplicate attribute UUID')
        modifiers.set(modifier.id, {...modifier, permanent})
    }
    const attributes = new Set((cfg.permanent_upgrades || []).map(wish => wish.effect.attribute).filter(Boolean))
    const players = [player, other].map(uuid => Object.assign(new ServerPlayer(), {
        uuid, level, type: 'minecraft:player', isLiving: () => true,
        x: 0, y: 64, z: 0, blockPosition: () => 'player-position',
        abilities: {mayfly: false, flying: false}, modifiers: new Map(),
        getAbilities() { return this.abilities },
        hasEffect(effect) { return effect === floatingEffect && this.floating === true },
        getAttribute(attribute) {
            assert.ok(attributes.has(attribute))
            const modifiers = this.modifiers
            return {getModifier: id => modifiers.get(id), removeModifier: id => modifiers.delete(id),
                addPermanentModifier: modifier => addModifier(modifiers, modifier, true),
                addTransientModifier: modifier => addModifier(modifiers, modifier, false)}
        },
        getBoundingBox: () => ({inflate: () => ({})}),
        give: stack => items.push([uuid, stack]),
        potionEffects: {add: (...args) => effects.push([uuid, ...args])},
        sendData(channel, {json}) { packets.push({uuid, channel, state: JSON.parse(json)}) },
        displayClientMessage(text, actionbar) { bars.push({uuid, text, actionbar}) },
        tell(text) { tells.push(text) }
    }))
    const server = {
        persistentData, tickCount: 0, overworld: () => level,
        getPlayerList: () => ({getPlayer: uuid => players.find(person => person.uuid === uuid)}),
        getPlayers: () => list(players),
        getEntities() { scans++; return list([mob, ...extraMobs, ...players]) }
    }
    const ok = {isSuccess: () => true}
    const globals = {
        cchatStoryHooks: {trigger: (...args) => stories.push(plain(args))},
        cchatScriptSubcommandBuilders: [],
        registerCchatScriptSubcommand(name, builder) { globals.cchatScriptSubcommandBuilders.push({name, builder}) },
        cchatEnvironmentSources: {seasons: {
            available: () => true,
            read(requested, host) {
                assert.equal(requested, level)
                assert.equal(host, server)
                return {values: {is_festival: festival}}
            }
        }}
    }
    const canonicalBoat = {id: 'minecraft:boat_one_cm', toString() { return this.id }}
    const canonicalTrade = {id: 'minecraft:traded_with_villager', toString() { return this.id }}
    const canonicalStats = new Map([[canonicalBoat, {stat: canonicalBoat, toString() { return canonicalBoat.id }}],
        [canonicalTrade, {stat: canonicalTrade, toString() { return canonicalTrade.id }}]])
    const context = vm.createContext({
        global: globals, Utils: {server}, JsonIO: {readString(file) {
            assert.equal(file, 'kubejs/' + configPath)
            return JSON.stringify(cfg)
        }},
        Math: Object.assign(Object.create(Math), {random: () => seed}),
        Date: {now: () => fixtureTime},
        Platform: {isLoaded: name => yh && name === 'youkaishomecoming', isClientEnvironment: () => false},
        ForgeEvents: {onEvent(name, listener) {
            assert.ok(!forgeListeners.has(name))
            forgeListeners.set(name, listener)
        }},
        Java: {loadClass(name) {
            if (name === 'dev.latvian.mods.kubejs.KubeJS') return {getStartupScriptManager: () => ({firstLoad: true})}
            if (yh) {
                if (name.endsWith('.ServerPlayer')) return ServerPlayer
                if (name.endsWith('.ISpellItem')) return SpellItem
                if (name.endsWith('.YHStg')) return {isInDanmakuSession: person => person.inDanmaku === true}
                if (name.endsWith('.YHEffects')) return {FLOATING: {get: () => floatingEffect}}
                if (name.endsWith('.AttributeModifier')) return AttributeModifier
                if (name.endsWith('.AttributeModifier$Operation')) return {ADDITION: 'addition', MULTIPLY_BASE: 'multiply_base'}
                if (name.endsWith('.ForgeRegistries')) return {ATTRIBUTES: {getValue: key => String(key) === 'youkaishomecoming:hit_box' ? String(key) : null}}
                if (name === 'java.lang.String') return {valueOf: name => ({getBytes: () => Buffer.from(name)})}
            }
            if (name.endsWith('.ResourceLocation')) return class {
                constructor(namespace, path) { this.id = namespace + ':' + path }
                toString() { return this.id }
            }
            if (name.endsWith('.Stats')) return {
                BOAT_ONE_CM: canonicalBoat,
                TRADED_WITH_VILLAGER: canonicalTrade,
                CUSTOM: {get(key) {
                    const entry = canonicalStats.get(key)
                    if (!entry) throw Error('NullPointerException: p_12866_ is null (non-canonical ResourceLocation)')
                    return entry
                }}
            }
            if (name.endsWith('.BuiltInRegistries')) return {
                ATTRIBUTE: {get(key) {
                    const id = String(key)
                    return attributes.has(id) && id !== 'youkaishomecoming:hit_box' ? id : null
                }},
                CUSTOM_STAT: {get(rl) {
                    return String(rl) === 'minecraft:boat_one_cm' ? canonicalBoat :
                        String(rl) === 'minecraft:traded_with_villager' ? canonicalTrade : null
                }}
            }
            if (name.endsWith('.ChatDataManager')) return {getServerInstance: () => ({
                entityChatDataMap: {get: id => {
                    const entity = extraMobs.find(entry => entry.uuid === id)
                    return entity?.personaId ? {getStudioPersonaSnapshot: () => ({
                        usable: () => true, identityKey: () => entity.personaId
                    })} : null
                }}
            })}
            assert.equal(name, 'java.util.UUID')
            return {fromString: uuid => uuid, nameUUIDFromBytes(bytes) {
                const id = String(bytes)
                uuidRequests.push(id)
                return id
            }}
        }},
        Text: {of: text => text}, Item: {of: (id, count) => ({id, count})}, console: {warn: text => warnings.push(text)},
        NetworkEvents: {dataReceived: (channel, fn) => { networkEvents[channel] = fn }},
        ServerEvents: Object.fromEntries(['tick', 'loaded', 'unloaded'].map(name => [name, fn => { serverEvents[name] = fn }])),
        PlayerEvents: Object.fromEntries(['loggedIn', 'loggedOut', 'respawned', 'inventoryChanged'].map(name => [name, fn => { playerEvents[name] = fn }])),
        ItemEvents: Object.fromEntries(['foodEaten', 'crafted', 'entityInteracted'].map(name => [name, fn => { itemEvents[name] = fn }])),
        BlockEvents: Object.fromEntries(['placed', 'rightClicked'].map(name => [name, fn => { blockEvents[name] = fn }])),
        CreatureChatEvents: {
            onPlayerSendMessage(fn) { chat = fn },
            registerPerceptionProducer(...args) {
                assert.deepEqual(args, ['cchat:wishes', 'P1_LOCAL_ENHANCED', 600000])
                return ok
            },
            emitPerceptionFixture(observer, json) {
                const fixture = JSON.parse(json)
                assert.ok([npc, ...extraMobs.map(entry => entry.uuid)].includes(observer))
                assert.deepEqual(Object.keys(fixture).sort(), [
                    'authority', 'confidence', 'dimension', 'fixtureId', 'observedAt', 'observerNpcId',
                    'payload', 'playerId', 'producer', 'subject', 'summary'
                ].sort())
                assert.equal(fixture.observerNpcId, observer)
                assert.equal(fixture.producer, 'cchat:wishes')
                assert.equal(fixture.authority, 'P1_LOCAL_ENHANCED')
                assert.equal(fixture.dimension, level.dimension)
                assert.equal(fixture.confidence, 1)
                assert.equal(fixture.subject.id, fixture.playerId || observer)
                assert.equal(fixture.summary.length <= 256, true)
                fixtures.push(fixture)
                return ok
            },
            hasCharacterSheet: uuid => uuid === npc || extraMobs.some(entry => entry.uuid === uuid),
            getNpcIdentity: uuid => ({modelId: () => extraMobs.find(entry => entry.uuid === uuid)?.modelId || ''}),
            getRelationMetric: (observer, uuid, metric) => relationships.get(uuid)?.[metric] ?? null,
            addRelationMetric(...args) {
                metrics.push(args)
                return metricUnavailable ? null : args[3]
            },
            addRelationTag(...args) { tags.push(args); return true },
            upsertBond(...args) { bonds.push(args); return ok },
            onScriptUnload(fn) { unload = fn }
        }
    })
    vm.runInContext(read(corePath), context, {filename: corePath})
    vm.runInContext(read(runtimePath), context, {filename: runtimePath})
    vm.runInContext(read(keyPath), context, {filename: keyPath})
    const api = globals.cchatWishes
    const node = name => ({
        name, children: [], then(child) { this.children.push(child); return this },
        executes(run) { this.run = run; return this }
    })
    const root = node('cchat_script')
    assert.deepEqual(globals.cchatScriptSubcommandBuilders.map(entry => entry.name), ['wishes'])
    globals.cchatScriptSubcommandBuilders[0].builder(root, {literal: node})
    assert.deepEqual(root.children.map(child => child.name), ['wishes'])
    const commands = root.children[0].children
    assert.deepEqual(commands.map(command => command.name), ['status', 'draw', 'npc_check', 'list'])
    return {
        api, globals, mob, extraMobs, players, fixtures, packets, metrics, bonds, bars, tells, warnings, relationships,
        tags, items, effects, stories, level, server, itemEvents, blockEvents, playerEvents, uuidRequests, SpellItem,
        creatureChatEvents: context.CreatureChatEvents,
        spellCard(outcome, caster, opponent) {
            forgeListeners.get(spellCardEvent)({getOutcome: () => ({name: () => outcome}),
                getCaster: () => caster, getOpponent: () => opponent})
        },
        chat(options = {}) {
            chat({getPlayer: () => players[0], getEntity: () => mob, ...options})
        },
        request(action, id, person = players[0]) {
            networkEvents['cchat:wishes_action']({player: person, getData: () => ({getString: key => ({action, id})[key] || ''})})
        },
        login: (person = players[0]) => playerEvents.loggedIn({player: person}),
        update(values) {
            if ('now' in values) now = values.now
            if ('seed' in values) seed = values.seed
            if ('counter' in values) server.tickCount = values.counter
            if ('fixtureTime' in values) fixtureTime = values.fixtureTime
            if ('dirt' in values) dirt = values.dirt
            if ('raining' in values) raining = values.raining
            if ('sky' in values) sky = values.sky
            if ('dayTime' in values) dayTime = values.dayTime
            if ('festival' in values) festival = values.festival
            if ('spirit' in values) spirit = values.spirit
            if ('metricUnavailable' in values) metricUnavailable = values.metricUnavailable
            if ('saveUnavailable' in values) saveUnavailable = values.saveUnavailable
            if ('freshBlock' in values) freshBlock = values.freshBlock
        },
        start: () => serverEvents.loaded({server}),
        step: () => serverEvents.tick({server}),
        stop: () => serverEvents.unloaded({server}),
        unload,
        get scans() { return scans },
        get writes() { return writes },
        get stored() { return stored },
        command: (name, person = players[0]) => commands.find(command => command.name === name)
            .run({getSource: () => ({getPlayer: () => person})})
    }
}

test('runtime scans every 200 ticks, syncs login and nearby changes, and mounts four commands', () => {
    const game = runtime()
    game.start()
    game.login()
    assert.equal(game.packets.length, 1)
    assert.equal(game.packets[0].channel, 'cchat:wishes_sync')
    assert.equal(game.packets[0].state.nextDrawTick, 22400)
    game.step()
    assert.equal(game.scans, 1)
    assert.equal(game.fixtures[0].payload.event, 'npc_active')
    assert.equal(game.fixtures[0].payload.wishId, mud)
    assert.equal(game.fixtures[0].playerId, '')
    const writes = game.writes, packets = game.packets.length
    game.update({now: 20199, counter: 199})
    game.step()
    assert.equal(game.scans, 1)
    game.update({now: 20200, counter: 200})
    game.step()
    assert.equal(game.scans, 2)
    assert.equal(game.writes, writes)
    assert.equal(game.packets.length, packets)
    game.update({fixtureTime: 300000, now: 22400, counter: 2400})
    game.step()
    assert.equal(game.api.getPlayerSnapshot(player).active[0].id, help)
    assert.equal(game.fixtures.length, 2)
    for (const command of ['status', 'draw', 'npc_check', 'list']) assert.equal(game.command(command), 1)
    assert.equal(game.command('status', null), 0)
    assert.equal(game.tells.length, 4)
    assert.doesNotMatch(JSON.stringify([game.tells, game.packets, game.fixtures]), emoji)
    assert.deepEqual(game.warnings, [])
})

test('runtime pays full rewards and a third-help Bond, publishes latecomer and self-clean, and restores state', () => {
    const game = runtime({cfg: startImmediately()})
    game.login()
    game.step()
    for (let i = 0; i < 3; i++) {
        const now = 20000 + i * 12001
        game.update({now, metricUnavailable: i === 2})
        game.api.scanNow()
        const events = game.api.reportAction(game.players[0], game.mob, 'SPONGE_CLEAN', {zone: 'leftLeg'})
        assert.equal(events[0].reward.points, 20)
        assert.equal(events[1]?.id, i === 0 ? help : undefined)
        game.api.reportAction(game.players[1], game.mob, 'SPONGE_CLEAN', {zone: 'leftLeg'})
        assert.equal(game.fixtures.at(-1).payload.event, 'npc_latecomer')
        assert.equal(game.fixtures.at(-1).playerId, other)
    }
    assert.deepEqual(game.metrics, Array.from({length: 3}, () => [
        [npc, player, 'rest:affection', 1.25], [npc, player, 'rest:trust', 0.48], [npc, player, 'rest:mood', 25]
    ]).flat())
    assert.deepEqual(game.bonds[0].slice(0, 4), [npc, player, 'rest:pos/care/wish/1', 'other'])
    assert.equal(game.bonds.length, 1)
    assert.ok(game.bars.every(bar => bar.actionbar))
    const rewardBars = game.bars.filter(bar => bar.uuid === player && bar.text.includes('积分'))
    assert.deepEqual(rewardBars.map(bar => Number(bar.text.match(/\d+/)[0])), [40, 20, 20])
    assert.ok(game.bars.some(bar => bar.uuid === player && bar.text.includes('新心愿')))
    assert.equal(game.api.getPoints(other), 0)
    assert.equal(game.api.getTotalPoints(player), 80)
    assert.equal(game.api.hasMilestone(player, milestone), true)
    assert.equal(game.api.spendPoints(player, 80, 'story'), true)
    assert.equal(game.packets.at(-1).state.points, 0)
    game.update({now: 56003, saveUnavailable: true})
    game.api.scanNow()
    game.api.reportNpcSelfClean(game.mob, 'SELF_BATH_CLEAN')
    assert.equal(game.fixtures.at(-1).payload.event, 'npc_self_completed')
    assert.equal(game.fixtures.at(-1).playerId, '')
    assert.match(game.fixtures.at(-1).summary, /自己/)
    assert.equal(game.metrics.length, 9)
    assert.equal(game.api.getNpcWishes(npc, player).globalWish, null)
    game.update({saveUnavailable: false})
    game.stop()
    const saved = JSON.parse(game.stored)
    assert.equal(saved.npcs[npc].cooldowns[mud], 68003)
    const restored = runtime({cfg: startImmediately(), stored: game.stored})
    restored.update({now: 56004})
    restored.login()
    assert.equal(restored.api.getTotalPoints(player), 80)
    assert.equal(restored.api.getPoints(player), 0)
    restored.unload()
    assert.equal(restored.globals.cchatWishes, undefined)
    assert.equal(restored.globals.cchatScriptSubcommandBuilders.length, 0)
    assert.equal(restored.api.scanNow(), 0)
    assert.doesNotMatch(JSON.stringify([game.bars, game.fixtures, game.bonds]), emoji)
})

test('runtime separates exposed rain, low spirit, afternoon, festivals and targeted companion state', () => {
    const sheltered = runtime()
    sheltered.update({dirt: .249, raining: true, sky: false})
    sheltered.step()
    assert.equal(sheltered.fixtures.length, 0)
    sheltered.update({sky: true})
    sheltered.api.scanNow()
    assert.equal(sheltered.fixtures[0].payload.wishId, 'rest:npc_weather_dry')
    sheltered.api.reportAction(player, sheltered.mob, 'WEATHER_WIPE', {tool: 'sponge'})
    assert.equal(sheltered.fixtures.at(-1).payload.tool, 'sponge')
    for (const values of [{spirit: 49}, {dayTime: 7500}, {festival: true}]) {
        const game = runtime()
        game.update({dirt: 0, ...values})
        game.step()
        assert.equal(game.fixtures[0].payload.wishId, warm)
    }
    const game = runtime({seed: 0, cfg: startImmediately(), stored: 'invalid'})
    game.update({dirt: 0, spirit: 49})
    game.login()
    game.relationships.set(player, {'rest:affection': 30, 'rest:trust': 20})
    game.step()
    const settle = (uuid, outcome, extra = {}, allowed = false) =>
        game.api.onRelationshipSettled(game.mob, {player: uuid, outcome, ...extra}, {}, {allowed})
    settle(player, 'REPEATED_WITHDRAWAL', {}, true)
    assert.equal(game.fixtures.at(-1).payload.event, 'npc_contrast')
    assert.equal(game.api.getPoints(player), 15)
    settle(player, 'FEED_COMPLETED', {consumed: true})
    assert.equal(game.api.getPoints(player), 45)
    game.update({now: 31999})
    game.api.scanNow()
    assert.equal(game.api.getNpcWishes(npc, player).targetedWish, null)
    game.update({now: 32000, spirit: 50})
    game.api.scanNow()
    assert.equal(game.api.getNpcWishes(npc, player).targetedWish.id, companion)
    assert.equal(game.fixtures.at(-1).playerId, player)
    assert.equal(game.api.getNpcWishes(npc, other).targetedWish, null)
    settle(other, 'TOUCH_GROOMING', {careOutcome: 'CARE'})
    settle(player, 'TOUCH_GROOMING', {careOutcome: 'ROUGH'})
    assert.equal(game.api.getPoints(other), 0)
    assert.equal(game.api.getPoints(player), 45)
    settle(player, 'TOUCH_GROOMING', {careOutcome: 'CARE'})
    assert.equal(game.api.getPoints(player), 70)
    assert.match(game.warnings[0], /invalid saved state/)
})

test('dynamic definitions and isolated providers filter by NPC identity and publish player-specific cards', () => {
    const game = runtime()
    const sanae = {...game.mob, uuid: '10000000-0000-4000-8000-000000000002',
        type: 'minecraft:villager', modelId: 'rest:sanae', personaId: 'rest:wind_priestess',
        getDisplayName: () => ({getString: () => '§a东风谷早苗\uD83C\uDF1F'}), distanceToSqr: () => 77}
    const generic = {...sanae, uuid: '10000000-0000-4000-8000-000000000003',
        modelId: 'rest:other', getDisplayName: () => null, distanceToSqr: () => 25}
    game.extraMobs.push(sanae, generic)
    game.update({dirt: 0, spirit: 49})
    const definition = {
        id: 'rest:npc_sanae_rest', scope: 'global', triggerCondition: 'AFTER_EFFORT',
        npcFilter: {entityTypes: ['minecraft:villager'], modelIds: ['rest:sanae'],
            personaIds: ['rest:wind_priestess'], tags: ['rest:trained']},
        completeActions: ['MASSAGE_ROLL'], perception: '想放松一下肩膀。'
    }
    game.api.registerNpcWish(definition)
    assert.throws(() => game.api.registerNpcWish(definition), /NPC wish id/)
    assert.throws(() => game.api.registerNpcWish({...definition, id: 'rest:bad', npcFilter: {tags: 'bad'}}), /npcFilter/)
    game.api.registerStateProvider('broken', () => { throw Error('provider isolated') })
    game.api.registerStateProvider('training', (entity, ctx) => {
        assert.equal(ctx.npcId, entity.uuid)
        assert.equal(ctx.nowTick, 20000)
        assert.equal(ctx.nearbyPlayers.length, 2)
        return {afterEffort: true, tags: ['rest:trained']}
    })
    game.api.registerStateProvider('quiet', () => ({afterEffort: false}))
    game.request('sync')
    const rows = game.packets.at(-1).state.nearbyNpcWishes
    assert.deepEqual(rows.map(row => [row.npcName, row.distance, row.globalWish.id]), [
        ['博丽灵梦', 4, warm],
        [generic.uuid.slice(0, 8), 5, 'rest:npc_massage_relief'],
        ['东风谷早苗', 9, definition.id]
    ])
    assert.equal(game.warnings.length, 1)
    assert.match(game.warnings[0], /broken.*isolated/)
    game.api.reportAction(player, game.mob, 'REPEATED_WITHDRAWAL')
    assert.equal(game.api.getPlayerSnapshot(player).nearbyNpcWishes[0].globalWish.teased, true)
    assert.equal(game.api.getPlayerSnapshot(other).nearbyNpcWishes[0].globalWish.teased, false)
    game.stop()
    const restored = runtime({stored: game.stored})
    restored.start()
    assert.equal(restored.api.getNpcWishes(sanae, player).globalWish, null)
    restored.api.registerNpcWish(definition)
    assert.equal(restored.api.getNpcWishes(sanae, player).globalWish.id, definition.id)
})

test('all wish reward sources settle ledger points and deliver contextual rewards with once-only milestones', () => {
    const cfg = startImmediately()
    const authority = {creator_id: 'server:wishes'}
    const speed = {id: 'minecraft:speed', durationTicks: 40, amplifier: 0, target: 'npc'}
    cfg.npc_wishes[0].reward = {
        points: 45, affection: 9, trust: 4, metrics: {'rest:affection': 5, 'rest:mood': -2.5},
        relationTags: ['rest:was_helpful'], items: [{id: 'minecraft:apple', count: 2}], effects: [speed],
        storyTrigger: {triggerId: 'helped', eventId: 'wish_1', authority}
    }
    cfg.player_wishes.at(-1).reward = {points: 5, items: [{id: 'minecraft:bread', count: 1}]}
    cfg.milestones[0].reward = {points: 70, effects: [{...speed, target: 'player'}]}
    cfg.milestones[1].reward = {relationTags: ['rest:milestone_friend']}
    const game = runtime({cfg})
    const feedback = []
    game.globals.restRelationship = {
        feedbackSnapshot(npcId, playerId) {
            assert.equal(npcId, npc)
            assert.equal(playerId, player)
            return {offset:game.metrics.length}
        },
        notifyChange(target, playerId, before) {
            assert.equal(target, game.mob)
            assert.equal(playerId, player)
            feedback.push(game.metrics.slice(before.offset))
        }
    }
    game.login()
    game.request('sync')
    const card = game.packets.at(-1).state.nearbyNpcWishes[0].globalWish
    assert.deepEqual(card.reward.metrics, {'rest:affection': 5, 'rest:mood': -2.5, 'rest:trust': 4})
    assert.equal(card.reward.storyTrigger, true)
    game.api.reportAction(player, game.mob, 'SPONGE_CLEAN')
    assert.deepEqual(game.metrics, [[npc, player, 'rest:affection', 5], [npc, player, 'rest:mood', -2.5], [npc, player, 'rest:trust', 4]])
    assert.deepEqual(feedback, [game.metrics])
    assert.deepEqual(game.tags, [[npc, player, 'rest:was_helpful'], [npc, player, 'rest:milestone_friend']])
    assert.deepEqual(game.items, [[player, {id: 'minecraft:apple', count: 2}], [player, {id: 'minecraft:bread', count: 1}]])
    assert.deepEqual(game.effects, [[npc, 'minecraft:speed', 40, 0], [player, 'minecraft:speed', 40, 0]])
    assert.deepEqual(game.stories, [['helped', 'wish_1', authority]])
    assert.deepEqual(game.tells, ['里程碑达成：异变同行邀约', '里程碑达成：日常默契羁绊'])
    const snapshot = game.packets.findLast(packet => packet.uuid === player).state
    assert.equal(snapshot.totalPointsEarned, 120)
    assert.deepEqual(snapshot.milestones.map(entry => [entry.requiredTotalPoints, entry.unlocked, entry.remainingPoints]), [
        [50, true, 0], [120, true, 0], [250, false, 130]
    ])
    assert.deepEqual(snapshot.memories.map(entry => entry.type), ['npc_completed', 'player_completed', 'milestone', 'milestone'])
    const restored = runtime({cfg, stored: game.stored})
    restored.login()
    restored.request('sync')
    assert.deepEqual(restored.tells, [])
    assert.deepEqual(restored.effects, [])
    assert.deepEqual(restored.tags, [])
})

for (const [scenario, reward, before, after, promotes, hasState] of [
    ['affection and trust cross the thresholds', {affection: 1, trust: 1}, [9, 4, 0], [10, 5, 0], true, false],
    ['affection increases', {affection: 1}, [9, 5, 0], [10, 5, 0], true, true],
    ['trust increases', {trust: 1}, [10, 4, 0], [10, 5, 0], true, true],
    ['only mood increases', {mood: 4}, [12, 7, 0], [12, 7, 4], false, true],
    ['affection and trust decrease', {affection: -1, trust: -2}, [12, 7, 0], [11, 5, 0], false, true]
]) {
    test(`wish reward checks interaction promotion when ${scenario}`, () => {
        const cfg = startImmediately()
        cfg.npc_wishes[0].reward = reward
        const game = runtime({cfg}), calls = []
        const keys = ['affection', 'trust', 'mood']
        const stats = values => Object.fromEntries(keys.map((key, index) => [key, values[index]]))
        let saved = hasState ? stats(before) : stats([0, 0, 0])
        let migrated = hasState
        game.creatureChatEvents.hasPlayerExtension = (...args) => {
            assert.deepEqual(args, [npc, player, 'rest:feeding_state'])
            return migrated
        }
        game.creatureChatEvents.addRelationMetric = (npcId, playerId, metric, delta) => {
            assert.deepEqual([npcId, playerId], [npc, player])
            assert.equal(migrated, true)
            calls.push(metric)
            return saved[metric.slice(5)] += delta
        }
        game.globals.restRelationship = {
            read(target, playerId, time, persist) {
                assert.deepEqual([target, playerId, time, persist], [game.mob, player, game.level.getTime(), true])
                calls.push('migrate')
                saved = stats(before)
                migrated = true
            },
            feedbackSnapshot(npcId, playerId) {
                assert.deepEqual([npcId, playerId], [npc, player])
                return {...saved}
            },
            notifyChange(target, playerId, previous) {
                assert.deepEqual([target, playerId, previous], [game.mob, player, stats(before)])
                calls.push('notify')
            }
        }
        game.globals.restInteractionPromotion = (target, playerId, updated) => {
            assert.deepEqual([target, playerId, updated], [game.mob, player, stats(after)])
            calls.push('promote')
        }
        game.login()
        game.request('sync')
        game.api.reportAction(player, game.mob, 'SPONGE_CLEAN')
        assert.deepEqual(saved, stats(after))
        assert.deepEqual(calls, [...(hasState ? [] : ['migrate']), ...Object.keys(reward).map(key => 'rest:' + key),
            'notify', ...(promotes ? ['promote'] : [])])
    })
}

test('redemption debits only spendable points and preserves per-item cooldowns through reload', () => {
    const swift = 'rest:redeem_swift_mood', sponge = 'rest:redeem_wet_sponge'
    const cfg = startImmediately()
    cfg.npc_wishes[0].reward = {points: 65}
    const game = runtime({cfg})
    game.login()
    game.request('redeem', swift)
    assert.match(game.bars.at(-1).text, /积分不足/)
    game.request('redeem', '__proto__')
    assert.match(game.bars.at(-1).text, /下架/)
    game.request('sync')
    game.api.reportAction(player, game.mob, 'SPONGE_CLEAN')
    game.request('redeem', swift)
    assert.match(game.bars.at(-1).text, /已兑换：轻盈心境/)
    assert.deepEqual(game.effects, [[player, 'minecraft:speed', 6000, 0], [player, 'minecraft:haste', 6000, 0]])
    game.request('redeem', swift)
    assert.match(game.bars.at(-1).text, /300 秒/)
    game.request('redeem', sponge)
    const rewardItem = config().redemptions.find(entry => entry.id === 'rest:redeem_wet_sponge').reward.items[0]
    assert.deepEqual(game.items, [[player, rewardItem]])
    const snapshot = game.packets.at(-1).state
    assert.equal(snapshot.points, 40)
    assert.equal(snapshot.totalPointsEarned, 85)
    assert.deepEqual(snapshot.unlockedMilestones, [milestone])
    assert.deepEqual(snapshot.memories.slice(-2).map(entry => [entry.type, entry.points]), [['redeemed', -25], ['redeemed', -20]])
    assert.equal(snapshot.redemptions[0].id, 'rest:redeem_fresh_wish')
    const swiftCfg = cfg.redemptions.find(entry => entry.id === swift)
    assert.deepEqual(snapshot.redemptions.find(entry => entry.id === swift), {id: swift, title: '轻盈心境', description: swiftCfg.description,
        cost: 25, affordable: true, requiresWishSlot: false, cooldownRemainingSeconds: 300})
    const restored = runtime({cfg, stored: game.stored})
    restored.update({now: 25999})
    restored.request('redeem', swift)
    assert.match(restored.bars.at(-1).text, /1 秒/)
    restored.update({now: 26000})
    restored.request('redeem', swift)
    assert.equal(restored.api.getPoints(player), 15)
    assert.equal(restored.api.getTotalPoints(player), 85)
    assert.equal(restored.api.hasMilestone(player, milestone), true)
})

test('manual draw waits for its deadline while fresh-wish redemption fills only free slots', () => {
    const fresh = 'rest:redeem_fresh_wish'
    const cfg = legacyConfig()
    cfg.npc_wishes[0].reward = {points: 80}
    const game = runtime({cfg})
    game.login()
    game.request('sync')
    game.api.reportAction(player, game.mob, 'SPONGE_CLEAN')
    game.request('draw')
    assert.match(game.bars.at(-1).text, /120 秒/)
    game.request('redeem', fresh)
    assert.equal(game.packets.at(-1).state.active.length, 1)
    assert.equal(game.packets.at(-1).state.nextDrawTick, 22400)
    game.update({now: 22400})
    game.request('draw')
    assert.equal(game.packets.at(-1).state.active.length, 2)
    game.request('redeem', fresh)
    assert.equal(game.packets.at(-1).state.active.length, 3)
    game.update({now: 24800})
    game.request('redeem', fresh)
    assert.match(game.bars.at(-1).text, /心愿已满/)
    assert.equal(game.api.getPoints(player), 50)
})

test('illustrated journal uses all thirteen assets, switches tabs, and defers claims and redemptions to client ticks', () => {
    let tick, receive, clicked = false, held = false, omitOptional = false
    const scope = {}, sent = [], errors = [], registrations = [], textures = []
    const textWidth = text => text.replace(/§./g, '').length * 7
    class Widget {
        constructor(x = 0, y = 0, width = 0, height = 0, callback) {
            Object.assign(this, {x, y, width, height, callback, children: [], offset: 0})
        }
        setClientSideWidget() { this.clientSide = true }
        setSelfPosition(x, y) { Object.assign(this, {x, y}) }
        setSize(width, height) { Object.assign(this, {width, height}) }
        getSize() { return this }
        setText(text) { this.text = text }
        setContent(lines) { this.lines = lines; this.height = lines.length * 12 }
        addWidget(widget) { this.children.push(widget) }
        setButtonTexture(texture) { this.caption = texture.values[0]?.[1]?.values[0] }
        setTextColor(color) { this.color = color >>> 0 }
        setDropShadow(shadow) { this.shadow = shadow }
        setBackground(texture) { this.background = texture }
        getWidgetBottomHeight() { return Math.max(0, ...this.children.map(child => child.y + child.height)) }
        setScrollYOffset(offset) { this.offset = offset }
        getScrollYOffset() { return this.offset }
    }
    for (const method of ['setHoverTexture', 'setHoverTooltips', 'setScrollable', 'setDraggable',
        'setYBarStyle', 'setYScrollBarWidth', 'computeMax']) {
        Widget.prototype[method] = function () {}
    }
    class Texture {
        constructor(...values) { this.values = values; textures.push(this) }
        setDropShadow(shadow) { this.shadow = shadow; return this }
    }
    class Key {
        constructor(...args) { this.args = args }
        consumeClick() { const result = clicked; clicked = false; return result }
        getKey() { return {getValue: () => 91, getType: () => ({name: () => 'KEYSYM'}), getName: () => 'key.keyboard.left.bracket'} }
        getTranslatedKeyMessage() { return {getString: () => '['} }
        isUnbound() { return false }
        isConflictContextAndModifierActive() { return true }
    }
    const skpPrompts = []
    const client = {player: {sendData: (channel, data) => sent.push([channel, plain(data)])}}
    const mc = {player: {}, level: {}, screen: null, isWindowActive: () => true,
        mouseHandler: {isMouseGrabbed: () => true}, setScreen(screen) { this.screen = screen },
        font: {width: textWidth, plainSubstrByWidth: (text, width) => text.slice(0, Math.floor(width / 7))},
        getWindow: () => ({getWindow: () => 1})}
    const classes = {
        KubeJS: {getStartupScriptManager: () => ({firstLoad: false})},
        Minecraft: {getInstance: () => mc}, GLFW: {GLFW_KEY_LEFT_BRACKET: 91, GLFW_PRESS: 1, glfwGetKey: () => Number(held)},
        KeyMapping: Key, KeyMappingRegistry: {register: key => registrations.push(key)},
        KeyPrompt: class {
            constructor(group, key, desc, custom, alias) {
                Object.assign(this, {group, key, desc, custom, alias})
            }
            toGroup(group) { skpPrompts.push({group, key: this.key, desc: this.desc, custom: this.custom, alias: this.alias}) }
        },
        IUIHolder: {EMPTY: {}},
        ModularUI: class {
            constructor(width, height) { Object.assign(this, {width, height, mainGroup: new Widget()}) }
            background(texture) { this.texture = texture }
            initWidgets() { this.initialized = true }
        },
        ModularUIGuiContainer: class {
            constructor(ui) { assert.ok(ui.initialized); this.ui = ui }
            equals(screen) { return this === screen }
        },
        ResourceLocation: class {
            constructor(namespace, path) { this.id = namespace + ':' + path }
            toString() { return this.id }
        },
        ResourceTexture: class extends Texture {
            constructor(...values) {
                if (values.length === 1 && typeof values[0] === 'string') {
                    throw Error('InternalError: ambiguous ResourceTexture(String) vs ResourceTexture(ResourceLocation)')
                }
                super(String(values[0]), ...values.slice(1))
            }
        },
        I18n: (() => {
            const lang = JSON.parse(read("assets/cchat_wishes/lang/zh_cn.json"))
            return {
                exists: key => key.startsWith("cchat_wishes.ui.") && Object.prototype.hasOwnProperty.call(lang, key),
                get(key, args = []) {
                    let index = 0
                    // Emulate Rhino boxing JS numbers to java.lang.Double inside Java Object... varargs.
                    return lang[key].replace(/%s/g, () => {
                        const value = args[index++]
                        return typeof value === "number" && Number.isInteger(value) ? value.toFixed(1) : String(value)
                    })
                }
            }
        })(),
        ArrayList: class extends Array { add(value) { this.push(value) } }
    }
    const context = vm.createContext({
        global: scope, Client: client, console: {warn: error => errors.push(error), error: error => errors.push(error)},
        Platform: {isClientEnvironment: () => true},
        Java: {loadClass(qualified) {
            const name = qualified.split('.').at(-1)
            if (omitOptional && ['ResourceTexture', 'ResourceBorderTexture', 'GuiTextureGroup', 'ImageWidget', 'KeyPrompt'].includes(name))
                throw Error('unavailable in this mock')
            return classes[name] || (qualified.includes('.gui.texture.') ? Texture : Widget)
        }},
        ClientEvents: {tick: fn => { tick = fn }},
        NetworkEvents: {dataReceived: (channel, fn) => { assert.equal(channel, 'cchat:wishes_sync'); receive = fn }}
    })
    vm.runInContext(read(keyPath), context)
    vm.runInContext(read(clientPath), context)
    assert.equal(registrations[0], scope.cchatWishesKey)
    assert.deepEqual(registrations[0].args, ['key.cchat_wishes.open', 91, 'key.categories.cchat_wishes'])
    const gameConfig = config()
    gameConfig.player_wishes[0].description = '进度 50%'
    const engine = createEngine(gameConfig)
    engine.rollDaily(player, 100, () => 0, true)
    engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 100)
    engine.evaluateNpcState(npc, {dirtMax: .5}, 100)
    engine.evaluateNpcState('sanae', {raining: true}, 100)
    engine.importState(fundUpgradeState(engine, 2000))
    engine.tryUnlockUpgradePool(player, 'mobility_walk', 1, 0, 100, () => 0)
    engine.tryUnlockUpgradePool(player, 'danmaku', 1, 0, 100, () => .8)
    engine.tryUnlockUpgradePool(player, 'mobility_flight', 1, 0, 100, () => 0)
    engine.tryUnlockUpgradePool(player, 'bond_mood', 1, 0, 100, () => 0)
    engine.purchaseUpgrade(player, power, 100)
    engine.purchaseUpgrade(player, power, 100)
    engine.spendPoints(player, 1490, 'shop fixture', 100)
    const snapshot = {...engine.buildClientSnapshot(player, [
        {npcId: npc, npcName: '博丽灵梦', distance: 4}, {npcId: 'sanae', npcName: '东风谷早苗', distance: 8}
    ], 100), serverTick: 100}
    const walk = snapshot.active.find(wish => wish.kind === 'walk_distance')
    walk.progress = 12000
    snapshot.points = 30
    snapshot.redemptions.find(entry => entry.id === 'rest:redeem_swift_mood').affordable = true
    const push = state => receive({getData: () => ({getString: () => JSON.stringify(state)})})
    const widgets = widget => [widget, ...widget.children.flatMap(widgets)]
    const all = () => widgets(mc.screen.ui.mainGroup)
    const press = caption => {
        const button = all().find(widget => widget.caption?.startsWith(caption))
        assert.ok(button?.clientSide, caption)
        button.callback()
    }
    push(snapshot)
    held = clicked = true
    tick()
    assert.deepEqual(sent, [['cchat:wishes_action', {action: 'sync'}]])
    assert.deepEqual([mc.screen.ui.width, mc.screen.ui.height], [408, 252])
    assert.ok(all().some(widget => widget.text === '第 1 日 · 今日完成 1/4 · 博丽灵梦'))
    assert.ok(all().some(widget => widget.text === '进度 50%%' && widget.shadow === false && widget.color === 0xff6b4c35))
    assert.ok(all().some(widget => widget.text === '120 / 300 格'))
    assert.ok(all().some(widget => widget.text === `+${snapshot.active[0].points} 点`))
    assert.ok(all().some(widget => widget.text === '心愿点 30' && widget.shadow === true))
    assert.equal(textures.find(texture => texture.values[0] === '我的心愿').shadow, true)
    assert.equal(textures.find(texture => texture.values[0] === '伙伴心愿').shadow, false)
    const scroll = () => all().find(widget => widget.y === 72 && widget.x === 18)
    assert.deepEqual([scroll().width, scroll().height, scroll().background], [372, 154, undefined])
    assert.deepEqual(scroll().children.slice(0, 4).map(row => [row.width, row.height, row.y]),
        [[364, 52, 0], [364, 52, 58], [364, 52, 116], [364, 52, 174]])
    // Wish memories close the player's own page now.
    assert.ok(scroll().children.some(widget => widget.text === '心愿回忆' && widget.color === 0xffa83228))
    held = false
    tick()
    press('领取奖励')
    assert.equal(sent.length, 1)
    tick()
    assert.deepEqual(sent[1], ['cchat:wishes_action', {action: 'claim', id: tease}])
    press('取消')
    tick()
    assert.equal(sent[2][0], 'cchat:wishes_action')
    assert.equal(sent[2][1].action, 'cancel')
    assert.ok(sent[2][1].id && sent[2][1].id !== tease)
    push({...snapshot, toast: '已领取 15 点心愿点。'})
    tick()
    assert.ok(all().some(widget => widget.text === '已领取 15 点心愿点。' && widget.x >= 44))
    const wishesPage = mc.screen
    press('伙伴心愿')
    assert.equal(mc.screen, wishesPage)
    tick()
    assert.ok(all().some(widget => widget.text === '博丽灵梦 · 4 格'))
    assert.ok(all().some(widget => widget.text?.includes('好感 +1.25') && widget.text?.includes('+20 点')))
    press('下一位伙伴')
    tick()
    assert.ok(all().some(widget => widget.text?.startsWith('东风谷早苗')))
    const companionsPage = mc.screen
    press('心愿兑换')
    assert.equal(mc.screen, companionsPage)
    tick()
    // The shop: a fixed bar (sub-pages, points, the soonest cooldown) above a shorter scroll area.
    const shopScroll = () => all().find(widget => widget.y === 93 && widget.x === 18)
    assert.deepEqual([shopScroll().width, shopScroll().height], [372, 133])
    assert.ok(!all().some(widget => widget.y === 72 && widget.x === 18 && widget.width === 372), 'no full-height scroll in the shop')
    assert.ok(all().some(widget => widget.caption === '常用兑换' && widget.y === 72))
    assert.ok(all().some(widget => widget.text?.startsWith('心愿点 30') && widget.y === 77), 'points stay above the scroll')
    // Common redemptions only: no upgrades, milestones or memories mixed in.
    shopScroll().offset = 42
    let labels = all().filter(widget => widget.text)
    assert.equal(shopScroll().children[0].children[0].text, '灵光一闪')
    assert.ok(!labels.some(widget => ['轻步生风', '心愿回忆', '已发现 4 / 8'].includes(widget.text)))
    press('−25 兑换')
    assert.equal(sent.length, 3)
    tick()
    assert.deepEqual(sent[3], ['cchat:wishes_action', {action: 'redeem', id: 'rest:redeem_swift_mood'}])
    // Upgrades: what is found, then where the rest are found, by unlock pool.
    press('永久加成')
    tick()
    labels = all().filter(widget => widget.text)
    assert.ok(labels.some(widget => widget.text === '已发现 4 / 8'))
    assert.ok(labels.some(widget => widget.text === 'Lv.2 / 2'))
    assert.ok(labels.some(widget => widget.text === '尚未发现' && widget.color === 0xffa83228))
    assert.deepEqual(snapshot.lockedUpgradePools.map(row => row.pool), ['danmaku', 'bond_affection', 'bond_trust'])
    assert.ok(labels.some(widget => widget.text === '弹幕对战结束或使用符卡时随机解锁 · 尚有 2 项'))
    assert.ok(labels.some(widget => widget.text === '与伙伴好感达到 40 后相处时随机解锁 · 尚有 1 项'))
    assert.ok(labels.some(widget => widget.text === '与伙伴信赖达到 30 后相处时随机解锁 · 尚有 1 项'))
    assert.ok(labels.some(widget => widget.text === '轻步生风' && widget.shadow === false && widget.color === 0xff3a1f16))
    assert.ok(labels.some(widget => widget.text === '当前 0%% · 下一级 +3%% · +3%%/级' && widget.color === 0xff6b4c35))
    assert.ok(labels.some(widget => widget.text === '当前 +1.0 · +0.5/级'))
    assert.ok(labels.some(widget => widget.text === '已满级' && widget.color === 0xff2f6b48 && !widget.callback))
    assert.ok(labels.some(widget => widget.text === '已达上限' && widget.color === 0xff2f6b48))
    assert.ok(labels.some(widget => widget.text === '点数不足'))
    assert.ok(!labels.some(widget => ['擦弹领悟', '缩点见微', '心意相通', '言出必行'].includes(widget.text)))
    const upgradeCard = title => shopScroll().children.find(row => row.children.some(widget => widget.text === title))
    assert.match(upgradeCard('弹幕初火').background.values[0], /card_done\.png$/)
    assert.match(upgradeCard('轻步生风').background.values[0], /card_panel\.png$/)
    press('升级')
    assert.equal(sent.length, 4)
    tick()
    assert.deepEqual(sent[4], ['cchat:wishes_action', {action: 'upgrade', id: move}])
    // Each sub-page keeps its own scroll: a resync keeps this one, switching back restores the other.
    shopScroll().offset = 17
    const upgradesPage = mc.screen
    push({...snapshot, points: 5})
    assert.equal(mc.screen, upgradesPage, 'a sync rebuilds on the next tick, not inside the packet')
    tick()
    assert.equal(shopScroll().offset, 17)
    press('累计里程碑')
    tick()
    assert.ok(all().some(widget => widget.text === '异变同行邀约'))
    assert.ok(!all().some(widget => widget.text === '轻步生风'))
    press('常用兑换')
    tick()
    assert.equal(shopScroll().offset, 42)
    const names = ['journal_frame', 'header_emblem', 'card_panel', 'card_done', 'tab_active', 'tab_idle',
        'btn_primary', 'btn_primary_hover', 'btn_gold', 'btn_gold_hover', 'btn_muted', 'progress_track', 'progress_fill']
    const paths = new Set(textures.map(texture => texture.values[0]).filter(value =>
        typeof value === 'string' && value.startsWith('cchat_wishes:textures/gui/')))
    assert.deepEqual(Array.from(paths).sort(), names.map(name => 'cchat_wishes:textures/gui/' + name + '.png').sort())
    assert.deepEqual(textures.find(texture => texture.values[0] === 'cchat_wishes:textures/gui/card_panel.png').values.slice(1), [64, 64, 10, 10])
    assert.deepEqual(textures.find(texture => texture.values[0] === 'cchat_wishes:textures/gui/progress_fill.png').values.slice(1), [32, 6, 2, 2])
    for (const name of names) {
        const png = fs.readFileSync(path.join(kubejs, 'assets/cchat_wishes/textures/gui', name + '.png'))
        assert.equal(png.toString('ascii', 1, 4), 'PNG')
        const size = name === 'journal_frame' ? [816, 504] : name === 'header_emblem' ? [64, 64] :
            name.startsWith('card_') ? [128, 128] : name.startsWith('progress_') ? [64, 12] : [128, 48]
        assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], size, name)
    }
    held = true
    tick()
    assert.equal(mc.screen, null)
    if (!omitOptional) {
        assert.deepEqual(skpPrompts.at(-1), {
            group: 'cchat_wishes',
            key: 'key.keyboard.left.bracket',
            desc: '心愿手账（未完成 3 · 可领 1 · 伙伴 2）',
            custom: true,
            alias: '['
        })
        const beforeClear = skpPrompts.length
        push({...snapshot, active: snapshot.active.map(wish => ({...wish, completed: true, claimed: true})), nearbyNpcWishes: []})
        held = false
        tick()
        assert.equal(skpPrompts.length, beforeClear)
    }
    const person = client.player
    client.player = null
    tick()
    client.player = person
    held = true
    tick()
    assert.ok(all().some(widget => widget.text === '正在翻开心愿手账'))
    press('×')
    assert.ok(mc.screen)
    tick()
    assert.equal(mc.screen, null)
    omitOptional = true
    vm.runInContext(read(clientPath), context)
    clicked = true
    tick()
    assert.ok(mc.screen)
    assert.equal(mc.screen.ui.texture.values[0] >>> 0, 0xFFEED9AF)
    assert.deepEqual(errors, [])
})

test('relationship bridge multiplies positive gains before daily caps and preserves negative deltas and receipt deduplication', () => {
    const scripts = {}, saved = new Map(), values = new Map(), signals = []
    const mob = {uuid: npc, level: {getTime: () => 200}, persistentData: {getString: () => ''}}
    const event = {npc, player, recognizedName: 'Player', outcome: 'TOUCH_GROOMING'}
    const ok = {isSuccess: () => true}
    vm.runInNewContext(read(base + 'actions/bridge_feeding_relationship.js'), {
        global: scripts, Java: {loadClass: () => ({fromString: id => id})},
        Utils: {server: {getAllLevels: () => [{getEntity: () => mob}], persistentData: {getString: () => ''}}},
        CreatureChatEvents: {
            registerRelationMetric: () => ok,
            hasPlayerExtension: (npcId, id) => saved.has(id),
            getPlayerExtensionJson: (npcId, id) => saved.get(id),
            setPlayerExtensionJson(npcId, id, key, json) { saved.set(id, json); return true },
            getRelationMetric: (npcId, id, key) => values.get(key) || 0,
            recordFriendshipDecreaseSignal() {},
            addRelationMetric(npcId, id, key, delta) {
                const next = (values.get(key) || 0) + delta
                values.set(key, next)
                return next
            }
        }
    })
    scripts.restRelationship.settle({...event, careOutcome: 'NEUTRAL', receipt: 'without-wishes'})
    assert.equal(values.get('rest:mood'), 4)
    scripts.cchatWishes = {onRelationshipSettled(target, signal, stats, delta) {
        assert.equal(target, mob)
        assert.equal(JSON.parse(saved.get(player)).recentReceipts.at(-1), signal.receipt)
        assert.equal(stats.mood, values.get('rest:mood'))
        signals.push(plain(delta))
    }}
    for (const careOutcome of ['CARE', 'ROUGH', 'NEUTRAL', 'HELPFUL_BUT_ROUGH']) {
        const signal = {...event, careOutcome, receipt: careOutcome, region: careOutcome}
        scripts.restRelationship.settle(signal)
        scripts.restRelationship.settle(signal)
    }
    assert.deepEqual(signals, [
        {a: .375, t: .18, m: 10, allowed: false}, {a: 0, t: 0, m: -5, allowed: false},
        {a: 0, t: 0, m: 4, allowed: false}, {a: .37635, t: 0, m: -5, allowed: false}
    ])
    const cfg = config(), engine = createEngine(cfg)
    const game = runtime({cfg, seed: 0, stored: JSON.stringify(fundUpgradeState(engine, 500))})
    for (const [pool, id, level] of [['bond_affection', affection, 2], ['bond_trust', trust, 1], ['bond_mood', mood, 3]]) {
        assert.equal(game.api.attemptUnlockPool(player, pool, 1).id, id)
        for (let i = 0; i < level; i++) game.request('upgrade', id)
    }
    scripts.cchatWishes.getRelationMultipliers = game.api.getRelationMultipliers
    assert.deepEqual(plain(game.api.getRelationMultipliers(player)),
        {'rest:affection': 1.2, 'rest:trust': 1.1, 'rest:mood': 1.45})
    scripts.restRelationship.settle({...event, careOutcome: 'CARE', receipt: 'upgraded', region: '上背'})
    assert.deepEqual(signals.at(-1), {a: .45, t: .2, m: 14.5, allowed: false})
    const stats = () => ['affection', 'trust', 'mood'].map(metric => Math.round(values.get('rest:' + metric)*1e5)/1e5)
    assert.deepEqual(stats(), [1.20135, .38, 22.5])
    for (let i = 0; i < 60; i++) {
        scripts.restRelationship.settle({...event, careOutcome: 'CARE', receipt: 'cap-' + i, region: 'region-' + i})
    }
    assert.equal(values.get('rest:affection'), 15)
    assert.equal(values.get('rest:trust'), 10)
    const savedMood = values.get('rest:mood')
    scripts.restRelationship.settle({...event, outcome: 'BOUNDARY_VIOLATION', receipt: 'boundary'})
    assert.deepEqual(signals.at(-1), {a: -2, t: -1, m: -40, allowed: false})
    assert.deepEqual(stats(), [13, 9, savedMood - 40])
})

test('surface hooks report the final dirt zone crossing and autonomous bath cleaning', () => {
    const cfg = JSON.parse(read('config/skin_care.json'))
    const model = '博麗霊夢 ver3.00 -整合包版本'
    const skin = cfg.models[model]
    const global = {}, actions = [], self = []
    let update, immersed = false
    let rightWipes = 0
    const surfaceCanvas = {CHANNEL_DIRT:1, CHANNEL_BLOOD:2, CHANNEL_PAINT:16, BRUSH_SPONGE:4,
        channelCoverage: function () { return 0.1 }, clearChannels: function () {}, setAmbientDirt: function () {},
        depositAmbientDirt: function () {},
        eraseMask: function (npcEntity, modelId, materialName, channels, brush, x0, y0, z0, x1) {
            const coverage = x1 > 0 ? 0.08 : [0.1, 0.08, 0.04][rightWipes++] || 0.04
            return {hitAny: function () { return true }, dirtCoverage: function () { return coverage }}
        }}
    let dirtData = JSON.stringify({version: 1, model, seed: 1, dirt: {left: .11, right: .11}})
    const empty = {size: () => 0}
    const level = {dimension: 'minecraft:overworld', getTime: () => 1200,
        getChunkSource: () => ({chunkMap: {getPlayers: () => empty}}),
        getBlockState: () => ({getFluidState: () => ({isSource: () => false})})
    }
    const position = {below: () => position}
    const mob = {uuid: npc, type: 'youkaishomecoming:shrine_maiden', level, getId: () => 1,
        chunkPosition: () => position, blockPosition: () => position, isRemoved: () => false,
        getFluidHeight: () => immersed ? 1 : 0, isPassenger: () => false, getX: () => 0, getZ: () => 0, getY: () => 0,
        getPersistentData: () => ({getString: () => dirtData, putString(key, value) { dirtData = value }})
    }
    vm.runInNewContext(read(base + 'actions/skin_care.js'), {
        global, JsonIO: {readString: () => JSON.stringify(cfg)}, EntityEvents: {spawned() {}},
        ServerEvents: {tick: fn => { update = fn }}, console: {info() {}, warn() {}},
        Java: {loadClass(name) {
            if (name.endsWith('UUID')) return {randomUUID: () => 'clean-1'}
            if (name.endsWith('SurfaceCanvasApi')) return surfaceCanvas
            if (name.endsWith('ModelStateApi')) return {getState: () => ({modelId: () => model})}
            if (name.endsWith('ForgeMod')) return {WATER_TYPE: {get: () => ({})}}
            return {}
        }}
    })
    global.bridgeFeedingFact = event => actions.push([event.player, event.npc, event.outcome, event.region, event.item])
    global.cchatWishes = {reportNpcSelfClean(target, type) { self.push([target.uuid, type]) }}
    const drag = {sponge: true, item: 'minecraft:sponge', path: {}}
    const wipe = (zone, amount, tick) => {
        const rest = skin.regions[zone].center.slice()
        rest[0] += amount
        global.restSkinCare.contact({uuid: player}, mob, drag,
            {phase: 'sample', model, materialName: skin.material, rest}, tick)
    }
    wipe('left', 0, 1)
    wipe('left', .2, 2)
    assert.deepEqual(actions, [])
    wipe('right', 0, 3)
    wipe('right', .2, 4)
    wipe('right', .3, 5)
    assert.deepEqual(actions, [[player, npc, 'SPONGE_CLEAN', undefined, 'minecraft:sponge']])
    assert.deepEqual(self, [])

    const bathMob = {...mob}
    dirtData = JSON.stringify({version: 1, model, seed: 1, dirt: {left: .11, right: .11}})
    immersed = true
    for (const tickCount of [20, 75, 80, 100]) {
        update({server: {tickCount, getEntities: () => ({size: () => 1, get: () => bathMob})}})
    }
    assert.deepEqual(self, [[npc, 'SELF_BATH_CLEAN']])
})

test('weather hooks report once per emitted sponge or finger gesture', () => {
    const global = {}, signals = [], packets = []
    let finger, serial = 0
    const person = {uuid: player, sendData: (...data) => packets.push(data), level: {getEntity: () => mob}}
    const viewers = {size: () => 1, get: () => person}
    const mob = {uuid: npc, getId: () => 1, chunkPosition: () => ({}), level: {
        dimension: 'minecraft:overworld', getChunkSource: () => ({chunkMap: {getPlayers: () => viewers}})
    }}
    vm.runInNewContext(read(base + 'actions/weather_wipe.js'), {
        global, Utils: {server: {getPlayerList: () => ({getPlayer: () => person})}},
        Java: {loadClass(name) {
            return name.endsWith('BodyInteractionApi') ? {register: (id, signal) => { finger = signal }} :
                {fromString: value => value, randomUUID: () => ++serial}
        }}
    })
    global.cchatWishes = {reportAction(source, target, kind, details) {
        signals.push([source.uuid, target.uuid, kind, details.tool])
    }}
    const drag = {path: {}}
    for (const [tick, x, material] of [[0, 0, 0], [1, .1, 0], [2, .2, 0], [3, .3, 1], [4, .4, 1]]) {
        global.restWeatherSponge(person, mob, drag, {model: 'model', material, rest: [x, 0, 0]}, tick)
    }
    const touch = (phase, tick, x) => finger(new Map(Object.entries({
        phase, sampleTick: tick, restX: x, restY: 0, restZ: 0, materialIndex: 0,
        player, npc, fresh: true, gestureId: 'finger', gesture: 'stroke', model: 'model'
    })))
    touch('start', 10, 0)
    touch('update', 11, .1)
    touch('end', 12, .2)
    assert.equal(packets.length, 5)
    assert.deepEqual(signals, [[player, npc, 'WEATHER_WIPE', 'sponge'], [player, npc, 'WEATHER_WIPE', 'finger']])
})

test('wish scripts use ES5 and wish display and language sources are emoji-free', () => {
    const sources = [corePath, runtimePath, clientPath, keyPath, ...['bridge_feeding_relationship', 'skin_care', 'weather_wipe']
        .map(name => base + 'actions/' + name + '.js')]
    for (const file of sources) {
        const code = read(file)
        const uncommented = code.replace(/\/\/[^\r\n]*/g, '')
        assert.doesNotMatch(uncommented, /\b(?:let|const)\s+\w|=>|`|\bfor\s*\([^)]*\bof\b/, file)
        assert.doesNotMatch(uncommented, /\?\.|\?\?|\bvar\s*[[{]|\bfunction\s*(?:\w+)?\s*\([^)]*=/, file)
        assert.doesNotMatch(code, /cn\.eugene\.dailywishes/, file)
    }
    for (const file of [configPath, corePath, runtimePath, clientPath, keyPath, base + 'actions/bridge_feeding_relationship.js',
        'assets/cchat_wishes/lang/zh_cn.json', 'assets/cchat_wishes/lang/en_us.json']) {
        assert.doesNotMatch(read(file), emoji, file)
    }
})

function focusedConfig(ids) {
    const cfg = config()
    cfg.settings.dailySlotCount = ids.length
    cfg.settings.drawCooldownTicks = 20
    cfg.player_wishes = ids.map(id => cfg.player_wishes.find(wish => wish.id === 'rest:' + id))
    return cfg
}

test('catalog loads 42 unique player wishes in seven categories and ten generic NPC wishes', () => {
    const cfg = config()
    assert.doesNotThrow(() => createEngine(cfg))
    assert.equal(cfg.settings.dailySlotCount, 4)
    assert.equal(cfg.player_wishes.length, 42)
    assert.equal(cfg.npc_wishes.length, 10)
    const ids = [...cfg.player_wishes, ...cfg.npc_wishes].map(wish => wish.id)
    assert.equal(new Set(ids).size, 52)
    const counts = {}
    cfg.player_wishes.forEach(wish => { counts[wish.category] = (counts[wish.category] || 0) + 1 })
    assert.deepEqual(counts, {bond: 9, food: 8, travel: 5, home: 5, craft: 5, leisure: 5, social: 5})
    assert.deepEqual(cfg.player_wishes.filter(wish => wish.category === 'bond').map(wish => [wish.id, wish.trigger]), [
        [tease, 'REPEATED_WITHDRAWAL'], ['rest:wish_gentle_grooming', 'TOUCH_GROOMING_CARE'],
        ['rest:wish_massage_shoulder', 'MASSAGE_ROLL'], ['rest:wish_sponge_clean', 'SPONGE_CLEAN'],
        ['rest:wish_weather_wipe', 'WEATHER_WIPE'], ['rest:wish_playful_poke', 'PLAYFUL_ALLOWED'],
        ['rest:wish_skilled_bandage', 'WOUND_BANDAGED'], ['rest:wish_cold_compress', 'WOUND_COOLED'], [help, 'NPC_WISH_HELPED']
    ])
    assert.ok(cfg.npc_wishes.every(wish => wish.npcFilter === '*'))
    assert.doesNotMatch(JSON.stringify(cfg), emoji)
    for (const locale of ['zh_cn', 'en_us']) {
        const messages = JSON.parse(read('assets/cchat_wishes/lang/' + locale + '.json'))
        for (const id of ids) {
            const key = id.replace('rest:', 'cchat_wishes.')
            assert.ok(messages[key] && messages[key + '.description'], id + ' ' + locale)
        }
    }
})

test('observations are bounded and persist inventory, creatures, biomes, foods and home and away streaks', () => {
    const engine = createEngine(config())
    const ids = (prefix, count) => Array.from({length: count}, (_, i) => 'minecraft:' + prefix + i)
    engine.observePlayer(player, {seenItems: ids('item', 260), seenCreatures: ids('creature', 70),
        visitedBiomes: ids('biome', 65), hasBed: true, nearHome: true, seconds: 601}, 0)
    for (const food of ids('food', 10)) engine.observePlayer(player, {food}, 0)
    const current = () => engine.exportState().players[player].observations
    assert.deepEqual(Object.keys(current().seenItems), ids('item', 260).slice(-256))
    assert.deepEqual(Object.keys(current().seenCreatures), ids('creature', 70).slice(-64))
    assert.deepEqual(Object.keys(current().visitedBiomes), ids('biome', 65).slice(-64))
    assert.deepEqual(current().recentFoods, ids('food', 10).slice(-8))
    assert.deepEqual([current().hasBed, current().homeSeconds, current().awaySeconds], [true, 601, 0])
    engine.observePlayer(player, {hasBed: false, nearHome: false, seconds: 7}, 20)
    assert.deepEqual([current().hasBed, current().homeSeconds, current().awaySeconds], [false, 0, 7])
    const saved = engine.exportState(), loaded = createEngine(config())
    loaded.importState(saved)
    assert.deepEqual(loaded.exportState(), saved)
    delete saved.players[player].observations
    loaded.importState(saved)
    assert.deepEqual(loaded.exportState().players[player].observations, {
        seenItems: {}, seenCreatures: {}, visitedBiomes: {}, recentFoods: [], homeSeconds: 0,
        awaySeconds: 0, hasBed: false, lastCategory: ''
    })
})

test('eligibility gates material, biome, bed, fishing rod, watercraft, and entity plus feed item', () => {
    const checks = [
        ['food_cooked_salmon', {seenItems: ['minecraft:salmon']}],
        ['food_yh_green_tea', {seenItems: ['youkaishomecoming:green_tea_bag']}],
        ['craft_compass', {seenItems: ['minecraft:redstone']}],
        ['travel_flower_forest', {visitedBiomes: ['minecraft:flower_forest']}],
        ['home_flower_pot', {seenItems: ['minecraft:brick'], hasBed: true}, {seenItems: ['minecraft:brick']}],
        ['home_small_flower', {seenItems: ['minecraft:dandelion'], hasBed: true}, {hasBed: true}],
        ['home_small_flower', {seenItems: ['mod:little_flower'], itemTags: {'mod:little_flower': ['minecraft:small_flowers']},
            hasBed: true}, {seenItems: ['mod:little_flower'], hasBed: true}],
        ['leisure_home_rest', {hasBed: true}],
        ['leisure_fish', {seenItems: ['minecraft:fishing_rod']}],
        ['leisure_boat', {seenItems: ['minecraft:bamboo_raft']}, {seenItems: ['minecraft:oak_chest_boat_extra']}],
        ['leisure_boat', {seenItems: ['minecraft:oak_boat']}],
        ['social_feed_chicken', {seenCreatures: ['minecraft:chicken'], seenItems: ['minecraft:torchflower_seeds']},
            {seenCreatures: ['minecraft:chicken'], seenItems: ['minecraft:wheat']}],
        ['social_feed_cow', {seenCreatures: ['minecraft:cow'], seenItems: ['minecraft:wheat']}, {seenItems: ['minecraft:wheat']}],
        ['social_feed_pig', {seenCreatures: ['minecraft:pig'], seenItems: ['minecraft:beetroot']}, {seenCreatures: ['minecraft:pig']}],
        ['social_feed_sheep', {seenCreatures: ['minecraft:sheep'], seenItems: ['minecraft:wheat']}]
    ]
    for (const [id, eligible, ineligible] of checks) {
        const engine = createEngine(focusedConfig([id]))
        engine.observePlayer(player, ineligible || {}, 0)
        assert.deepEqual(engine.rollDaily(player, 0, () => 0, false), [], id)
        engine.observePlayer(player, eligible, 1)
        assert.equal(engine.rollDaily(player, 1, () => 0, false)[0].id, 'rest:' + id)
    }
})

test('daily rolls favor four different categories, refresh only unfinished wishes once, and fall back on empty observations', () => {
    const engine = createEngine(config())
    engine.observePlayer(player, {seenItems: ['minecraft:potato', 'minecraft:iron_ingot', 'minecraft:poppy'],
        visitedBiomes: ['minecraft:plains'], hasBed: true}, 0)
    const first = engine.rollDaily(player, 0, () => 0, true)
    assert.equal(first.length, 4)
    assert.equal(new Set(first.map(wish => wish.category)).size, 4)
    assert.deepEqual(engine.rollDaily(player, 1, () => 0, true, true), [])
    engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 1)
    assert.equal(engine.buildClientSnapshot(player, [], 1).points, 0)
    assert.equal(engine.buildClientSnapshot(player, [], 1).dailyCompleted, 1)
    assert.equal(engine.rollDaily(player, 18000, () => 0, true, true).length, 3)
    const refreshed = engine.buildClientSnapshot(player, [], 18000)
    assert.equal(refreshed.refreshed, true)
    assert.equal(refreshed.active.filter(wish => wish.completed).length, 1)
    assert.deepEqual(engine.rollDaily(player, 18001, () => 0, true, true), [])
    engine.rollDaily(player, 24000, () => 0, true, false)
    assert.equal(engine.buildClientSnapshot(player, [], 24000).day, 2)
    assert.equal(engine.buildClientSnapshot(player, [], 24000).dailyCompleted, 0)
    assert.equal(engine.claimPlayerWish(player, tease, 24000).points, 15)
    assert.equal(engine.claimPlayerWish(player, tease, 24001), null)
    engine.rollDaily(player, 24001, () => 0, true, false)
    assert.equal(engine.buildClientSnapshot(player, [], 24001).active.length, 4)
    for (const now of [0, 24000, 48000, 72000]) {
        engine.rollDaily(other, now, () => 0, false)
        const active = engine.buildClientSnapshot(other, [], now).active
        assert.equal(active.length, 4)
        assert.deepEqual(active.map(wish => wish.id).sort(), [
            'rest:food_baked_potato', 'rest:leisure_swim', 'rest:leisure_walk', 'rest:social_villager_trade'
        ])
    }
})

test('the 600-second streak threshold, recent food, and last category change weighted selection', () => {
    function choose(ids, observation, rng, previousCategory) {
        const cfg = focusedConfig(ids)
        cfg.settings.dailySlotCount = 1
        const engine = createEngine(cfg)
        engine.observePlayer(player, observation, 0)
        if (previousCategory) {
            const saved = engine.exportState()
            saved.players[player].observations.lastCategory = previousCategory
            engine.importState(saved)
        }
        return engine.rollDaily(player, 0, () => rng, false)[0].id
    }
    const travelHome = ['travel_plains', 'home_flower_pot']
    const home = {seenItems: ['minecraft:brick'], visitedBiomes: ['minecraft:plains'], hasBed: true}
    assert.equal(choose(travelHome, {...home, nearHome: true, seconds: 600}, .55), 'rest:home_flower_pot')
    assert.equal(choose(travelHome, {...home, nearHome: true, seconds: 601}, .55), 'rest:travel_plains')
    assert.equal(choose(travelHome, {...home, nearHome: false, seconds: 601}, .45), 'rest:home_flower_pot')
    assert.equal(choose(travelHome, home, .45, 'travel'), 'rest:home_flower_pot')
    const foods = ['food_baked_potato', 'food_cooked_salmon']
    const food = {seenItems: ['minecraft:potato', 'minecraft:salmon']}
    assert.equal(choose(foods, food, .4), 'rest:food_baked_potato')
    assert.equal(choose(foods, {...food, food: 'minecraft:baked_potato'}, .4), 'rest:food_cooked_salmon')
})

test('KubeJS inventory, eating, crafting and animal interactions advance matching active wishes and claim rewards once', () => {
    const game = runtime({cfg: focusedConfig(['food_yh_mitarashi_dango', 'craft_lantern', 'social_feed_chicken'])})
    const person = game.players[0], inventory = [{id: 'youkaishomecoming:mochi'}, {id: 'minecraft:iron_ingot'}]
    person.getInventory = () => ({getAllItems: () => inventory})
    const chicken = {type: 'minecraft:chicken', isAlive: () => true, isFood: ({id}) => id === 'minecraft:wheat_seeds',
        canFallInLove: () => true, getAge: () => 0}
    game.extraMobs.push(chicken)
    game.update({dirt: 0, sky: false})
    game.playerEvents.inventoryChanged({entity: person, item: {id: 'minecraft:wheat_seeds'}})
    game.login()
    const get = () => game.api.getPlayerSnapshot(player)
    const completed = () => plain(get().active).filter(wish => wish.completed).map(wish => wish.id).sort()
    assert.equal(get().active.length, 3)
    assert.deepEqual(completed(), [])
    for (const [hook, payload] of Object.entries({
        foodEaten: {entity: person, item: {id: 'youkaishomecoming:mochi'}},
        crafted: {entity: person, item: {id: 'minecraft:torch', count: 16}},
        entityInteracted: {entity: person, target: chicken, item: {id: 'minecraft:beetroot_seeds'}}
    })) {
        assert.doesNotThrow(() => game.itemEvents[hook](null))
        game.itemEvents[hook](payload)
    }
    assert.deepEqual(completed(), [])
    game.itemEvents.foodEaten({entity: {...person, isFake: () => true}, item: {id: 'youkaishomecoming:mitarashi_dango'}})
    assert.deepEqual(completed(), [])
    game.itemEvents.foodEaten({entity: person, item: {id: 'youkaishomecoming:mitarashi_dango'}})
    game.itemEvents.crafted({entity: person, item: {id: 'minecraft:lantern', count: 4}})
    game.itemEvents.entityInteracted({entity: person, target: chicken, item: {id: 'minecraft:wheat_seeds'}})
    assert.deepEqual(completed(), ['rest:craft_lantern', 'rest:food_yh_mitarashi_dango', 'rest:social_feed_chicken'])
    assert.equal(get().points, 0)
    const observations = JSON.parse(game.stored).players[player].observations
    assert.deepEqual(observations.recentFoods, ['youkaishomecoming:mochi', 'youkaishomecoming:mitarashi_dango'])
    assert.equal(observations.seenCreatures['minecraft:chicken'], true)
    assert.equal(observations.seenItems['minecraft:wheat_seeds'], true)
    game.request('claim', 'rest:craft_lantern')
    assert.equal(get().points, 14)
    assert.equal(get().active.find(wish => wish.id === 'rest:craft_lantern').claimed, true)
    assert.match(game.packets.at(-1).state.toast, /14/)
    game.request('claim', 'rest:craft_lantern')
    assert.equal(get().points, 14)
    const restored = runtime({cfg: focusedConfig(['food_yh_mitarashi_dango', 'craft_lantern', 'social_feed_chicken']), stored: game.stored})
    restored.request('claim', 'rest:craft_lantern')
    assert.equal(restored.api.getPoints(player), 14)
    assert.deepEqual(game.warnings, [])
})

test('placement counts exact blocks, tagged and vanilla small flowers, and confirmed potted changes near the respawn bed', () => {
    function setup(flowerId) {
        const game = runtime({cfg: focusedConfig(['home_flower_pot', 'home_potted_flower', 'home_small_flower'])})
        const person = game.players[0], bed = {x: 0, y: 64, z: 0}
        let respawnDimension = 'minecraft:overworld'
        person.getSpawnLocation = () => bed
        person.getRespawnDimension = () => ({location: () => respawnDimension})
        person.getInventory = () => ({getAllItems: () => ['brick', 'flower_pot', 'poppy'].map(id => ({id: 'minecraft:' + id}))})
        game.update({dirt: 0, sky: false})
        game.login()
        const completed = () => plain(game.api.getPlayerSnapshot(player).active).filter(wish => wish.completed).map(wish => wish.id).sort()
        const place = (id, x, hasTag) => game.blockEvents.placed({entity: person, block: {id, x, y: 64, z: 0, hasTag}})
        place('minecraft:flower_pot', 25)
        place('minecraft:potted_poppy', 25)
        place(flowerId, 25, () => true)
        assert.deepEqual(completed(), [])
        respawnDimension = 'minecraft:the_nether'
        place('minecraft:flower_pot', 0)
        assert.deepEqual(completed(), [])
        respawnDimension = 'minecraft:overworld'
        place('minecraft:flower_pot', 24)
        assert.deepEqual(completed(), ['rest:home_flower_pot'])
        place(flowerId, 1, flowerId === 'mod:small_flower' ? tag => String(tag) === 'minecraft:small_flowers' : undefined)
        assert.deepEqual(completed(), ['rest:home_flower_pot', 'rest:home_small_flower'])
        return {game, person, completed, place}
    }
    const tagged = setup('mod:small_flower')
    const pot = {id: 'minecraft:flower_pot', pos: 'pot-position', x: 2, y: 64, z: 0}
    tagged.game.blockEvents.rightClicked({entity: tagged.person, block: pot, item: {id: 'minecraft:poppy'}})
    tagged.game.update({freshBlock: pot, counter: 1, now: 20001})
    tagged.game.step()
    assert.deepEqual(tagged.completed(), ['rest:home_flower_pot', 'rest:home_small_flower'])
    tagged.game.blockEvents.rightClicked({entity: tagged.person, block: pot, item: {id: 'minecraft:poppy'}})
    tagged.game.update({freshBlock: {...pot, id: 'minecraft:potted_poppy'}, counter: 2, now: 20002})
    tagged.game.step()
    assert.deepEqual(tagged.completed(), ['rest:home_flower_pot', 'rest:home_potted_flower', 'rest:home_small_flower'])
    const vanilla = setup('minecraft:poppy')
    vanilla.place('minecraft:potted_oak_sapling', 1)
    assert.equal(vanilla.completed().length, 3)
})

test('runtime samples biome and respawn-bed stays once per second and resets progress when the player leaves', () => {
    const game = runtime({cfg: focusedConfig(['travel_plains', 'leisure_home_rest'])})
    const person = game.players[0]
    let biome = 'minecraft:plains'
    person.getSpawnLocation = () => ({x: 0, y: 64, z: 0})
    person.block = {get x() { return person.x }, y: 64, z: 0, getBiomeId: () => biome}
    game.update({dirt: 0, sky: false})
    game.login()
    const step = counter => { game.update({counter, now: 20000 + counter}); game.step() }
    const progress = () => Array.from(game.api.getPlayerSnapshot(player).active, wish => wish.progress)
    for (let second = 1; second <= 10; second++) step(second * 20)
    assert.deepEqual(progress(), [10, 10])
    biome = 'minecraft:forest'
    person.x = 25
    step(220)
    assert.deepEqual(progress(), [0, 0])
    let observations = JSON.parse(game.stored).players[player].observations
    assert.equal(observations.hasBed, true)
    biome = 'minecraft:plains'
    person.x = 24
    for (let second = 12; second <= 40; second++) step(second * 20)
    assert.deepEqual(progress(), [29, 29])
    step(820)
    assert.deepEqual(progress(), [30, 30])
    game.request('sync')
    observations = JSON.parse(game.stored).players[player].observations
    assert.deepEqual(Object.keys(observations.visitedBiomes), ['minecraft:plains', 'minecraft:forest'])
    assert.deepEqual([observations.homeSeconds, observations.awaySeconds], [30, 0])
})

test('all five stats use assignment baselines, skip missing values, and retain progress across reloads', () => {
    for (const [id, getter, key, initial, target] of [
        ['leisure_walk', 'getWalkDistance', '', 90000, 30000],
        ['leisure_swim', 'getSwimDistance', '', 21000, 10000],
        ['leisure_boat', 'get', 'minecraft:boat_one_cm', 50000, 20000],
        ['leisure_fish', 'getFishCaught', '', 8, 1],
        ['social_villager_trade', 'get', 'minecraft:traded_with_villager', 9, 1]
    ]) {
        const cfg = focusedConfig([id]), game = runtime({cfg})
        const person = game.players[0]
        let current = initial
        person.getInventory = () => ({getAllItems: () => [{id: 'minecraft:fishing_rod'}, {id: 'minecraft:bamboo_raft'}]})
        person.getStats = () => ({[getter](resource) {
            if (key) {
                assert.equal(typeof resource, 'object')
                assert.ok(resource && resource.stat, 'custom stat must be resolved to canonical Stat object')
                assert.equal(String(resource), key)
            }
            if (current === undefined) throw Error('stat temporarily unavailable')
            return current
        }})
        game.update({dirt: 0, sky: false})
        game.login()
        const first = () => game.api.getPlayerSnapshot(player).active[0]
        assert.equal(first().progress, 0, id)
        assert.equal(JSON.parse(game.stored).players[player].active[0].baseline, initial)
        if (target > 1) {
            current += target / 2
            game.update({now: 20020, counter: 20})
            game.step()
            assert.equal(first().progress, target / 2, id)
        }
        current = undefined
        game.update({now: 20040, counter: 40})
        game.step()
        assert.equal(first().completed, false, id)
        game.request('sync')
        const restored = runtime({cfg, stored: game.stored})
        const stats = person.getStats
        restored.players[0].getStats = stats
        current = initial + target
        restored.update({now: 20060, counter: 60, dirt: 0, sky: false})
        restored.login()
        assert.equal(restored.api.getPlayerSnapshot(player).active[0].progress, target, id)
        assert.equal(restored.api.getPlayerSnapshot(player).active[0].completed, true, id)
    }
})

test('a stat wish assigns its baseline on the first readable tick if assignment had no stats', () => {
    const engine = createEngine(focusedConfig(['leisure_walk']))
    engine.rollDaily(player, 0, () => 0, false)
    engine.samplePlayer(player, {stats: {walk_distance: 50000}}, 20)
    assert.equal(engine.buildClientSnapshot(player, [], 20).active[0].progress, 0)
    engine.samplePlayer(player, {stats: {walk_distance: 50123}}, 40)
    assert.equal(engine.buildClientSnapshot(player, [], 40).active[0].progress, 123)
    engine.samplePlayer(player, {stats: {walk_distance: 0}}, 60)
    engine.samplePlayer(player, {stats: {walk_distance: 100}}, 80)
    assert.equal(engine.buildClientSnapshot(player, [], 80).active[0].progress, 223)
})

test('fresh-wish redemption uses a claimed slot on a full daily board and keeps the daily completion count', () => {
    const engine = createEngine(config()), fresh = 'rest:redeem_fresh_wish'
    engine.rollDaily(player, 0, () => 0, true)
    engine.evaluateNpcState(npc, {dirtMax: .5}, 1)
    engine.handleNpcAction(npc, player, 'SPONGE_CLEAN', 2)
    assert.equal(engine.redeem(player, fresh, 3).reason, 'full')
    engine.reportPlayerAction(player, 'REPEATED_WITHDRAWAL', 1, 4)
    assert.equal(engine.redeem(player, fresh, 5).reason, 'full')
    engine.claimPlayerWish(player, tease, 6)
    assert.equal(engine.redeem(player, fresh, 7).event.id, fresh)
    const state = engine.buildClientSnapshot(player, [npc], 7)
    assert.equal(state.active.length, 4)
    assert.ok(state.active.every(wish => wish.id !== tease))
    assert.equal(state.dailyCompleted, 1)
    assert.equal(state.points, 20)
    assert.equal(state.nearbyNpcWishes[0].completedWishes[0].id, mud)
})

test('stargazing accepts clear outdoor chat or close companionship only within the nightly time window', () => {
    const id = 'rest:npc_stargaze'
    function setup(dayTime, sky = true) {
        const game = runtime({cfg: config()})
        game.update({dirt: 0, sky, dayTime})
        game.login()
        return game
    }
    const daytime = setup(12999)
    daytime.chat()
    assert.equal(daytime.api.getPoints(player), 0)
    const sheltered = setup(13000, false)
    sheltered.chat()
    assert.equal(sheltered.api.getPoints(player), 0)
    const late = setup(23000)
    late.chat()
    assert.equal(late.api.getPoints(player), 0)
    const switched = setup(22999)
    switched.api.scanNow()
    assert.equal(switched.api.getNpcWishes(npc, player).globalWish.id, id)
    switched.update({dayTime: 23000})
    switched.chat()
    assert.equal(switched.api.getPoints(player), 0)

    const chatting = setup(12999)
    chatting.api.scanNow()
    assert.equal(chatting.api.getNpcWishes(npc, player).globalWish.id, 'rest:npc_walk_together')
    chatting.level.dayTime = () => { throw TypeError('the alias is unavailable') }
    chatting.level.getDayTime = () => 37000
    chatting.chat({isAutoGenerated: () => true})
    assert.equal(chatting.api.getPoints(player), 0)
    chatting.chat()
    assert.equal(chatting.api.getPoints(player), 16)
    assert.equal(chatting.api.getPlayerSnapshot(player).nearbyNpcWishes[0].completedWishes[0].id, id)
    const staying = setup(13000)
    staying.api.scanNow()
    staying.update({now: 20020, counter: 20})
    staying.step()
    assert.equal(staying.api.getPoints(player), 0)
    staying.update({now: 20040, counter: 40})
    staying.step()
    assert.equal(staying.api.getPoints(player), 16)
})

test('rainy chat confirms rain at the time of a real conversation and small flowers work with generic NPCs', () => {
    const rain = runtime({cfg: config()})
    rain.update({dirt: 0, sky: false, raining: true})
    rain.login()
    rain.api.scanNow()
    assert.equal(rain.api.getNpcWishes(npc, player).globalWish.id, 'rest:npc_rainy_chat')
    rain.chat({isCancelled: () => true})
    assert.equal(rain.api.getPoints(player), 0)
    rain.chat()
    assert.equal(rain.api.getPoints(player), 14)
    assert.ok(rain.metrics.some(entry => entry[2] === 'rest:affection' && entry[3] === 0.75))

    const changing = runtime({cfg: config()})
    changing.update({dirt: 0, sky: false, raining: true})
    changing.api.scanNow()
    changing.update({raining: false})
    changing.chat()
    assert.equal(changing.api.getPoints(player), 0)

    const flowers = runtime({cfg: config()})
    flowers.mob.type = 'youkaishomecoming:youkai'
    flowers.update({dirt: 0, sky: false})
    flowers.login()
    const interact = item => flowers.itemEvents.entityInteracted({entity: flowers.players[0], target: flowers.mob, item})
    interact({id: 'minecraft:rose_bush'})
    assert.equal(flowers.api.getPoints(player), 0)
    interact({id: 'mod:little_flower', hasTag: tag => String(tag) === 'minecraft:small_flowers'})
    assert.equal(flowers.api.getPoints(player), 12)
    assert.equal(flowers.api.getPlayerSnapshot(player).nearbyNpcWishes[0].completedWishes[0].id, 'rest:npc_small_flower')

    const meal = runtime({cfg: config()})
    meal.update({dirt: 0, sky: false, spirit: 30})
    meal.login()
    meal.api.scanNow()
    assert.equal(meal.api.getNpcWishes(npc, player).globalWish.id, 'rest:npc_warm_meal')
    meal.itemEvents.entityInteracted({entity: meal.players[0], target: meal.mob, item: {id: 'minecraft:stick', isEdible: () => false}})
    assert.equal(meal.api.getPoints(player), 0)
    meal.itemEvents.entityInteracted({entity: meal.players[0], target: meal.mob, item: {id: 'youkaishomecoming:green_tea', isEdible: () => true}})
    assert.equal(meal.api.getPoints(player), 20)
    assert.equal(meal.api.getPlayerSnapshot(player).nearbyNpcWishes[0].completedWishes[0].id, 'rest:npc_warm_meal')

    const grooming = runtime({cfg: focusedConfig(['wish_gentle_grooming'])})
    grooming.update({dirt: 0, sky: false})
    grooming.login()
    grooming.api.onRelationshipSettled(grooming.mob, {player, outcome: 'TOUCH_APPROPRIATE', tier: 3, stop: false})
    grooming.api.onRelationshipSettled(grooming.mob, {player, outcome: 'TOUCH_APPROPRIATE', tier: 1, stop: true})
    assert.equal(grooming.api.getPlayerSnapshot(player).active[0].completed, false)
    grooming.api.onRelationshipSettled(grooming.mob, {player, outcome: 'TOUCH_APPROPRIATE', tier: 1, stop: false})
    assert.equal(grooming.api.getPlayerSnapshot(player).active[0].completed, true)
})

test('walking together tracks twenty outdoor moving samples per player near the same NPC', () => {
    const game = runtime({cfg: config()}), person = game.players[0]
    let distance = 16
    game.mob.distanceToSqr = () => distance
    game.update({dirt: 0})
    game.login()
    game.api.scanNow()
    const current = uuid => game.api.getPlayerSnapshot(uuid).nearbyNpcWishes[0].globalWish
    const step = second => { game.update({now: 20000 + second * 20, counter: second * 20}); game.step() }
    assert.equal(current(player).id, 'rest:npc_walk_together')
    step(1)
    step(2)
    assert.equal(current(player).progress, 0)
    person.x++
    distance = 81
    step(3)
    assert.equal(current(player).progress, 0)
    distance = 16
    person.x++
    step(4)
    assert.equal(current(player).progress, 0)
    for (let second = 5; second <= 23; second++) { person.x++; step(second) }
    assert.equal(current(player).progress, 19)
    assert.equal(current(other).progress, 0)
    assert.equal(game.api.getPoints(player), 0)
    person.x++
    step(24)
    assert.equal(game.api.getPoints(player), 18)
    assert.equal(game.api.getPoints(other), 0)
    assert.equal(game.api.getPlayerSnapshot(player).nearbyNpcWishes[0].completedWishes[0].id, 'rest:npc_walk_together')
})

test('runtime reads the safe time aliases when Java accessors are missing or throw', () => {
    const game = runtime({cfg: config()})
    game.level.getTime = () => { throw TypeError('no remapped accessor') }
    game.level.time = 1234
    game.login()
    assert.equal(game.packets.at(-1).state.serverTick, 1234)
    delete game.level.time
    game.level.getGameTime = () => 4321
    game.request('sync')
    assert.equal(game.packets.at(-1).state.serverTick, 4321)
})

test('acquiring new player or nearby NPC wishes sends one actionbar reminder without repeating on idle scans', () => {
    const game = runtime({cfg: config()})
    game.update({now: 24000, dirt: 0.5, sky: false})
    game.login()
    const initialNewBars = game.bars.filter(bar => bar.uuid === player && bar.actionbar && bar.text.includes('新心愿'))
    assert.equal(initialNewBars.length, 1)
    assert.match(initialNewBars[0].text, /^获得 4 条新心愿：/)

    const beforeNpcScan = game.bars.length
    game.api.scanNow()
    const npcBars = game.bars.slice(beforeNpcScan).filter(bar => bar.uuid === player && bar.actionbar && bar.text.includes('有了新心愿：'))
    assert.equal(npcBars.length, 1)
    assert.match(npcBars[0].text, /博丽灵梦有了新心愿：洗去泥渍/)

    const afterFirstScan = game.bars.length
    game.api.scanNow()
    assert.equal(game.bars.length, afterFirstScan)

    game.update({now: 42000})
    game.request('draw')
    const refreshBar = game.bars.at(-1)
    assert.equal(refreshBar.actionbar, true)
    assert.match(refreshBar.text, /^获得 4 条新心愿：/)
})

test('three individual feeding withdrawals complete wish_tease_withdraw with live actionbar progress even across long gaps', () => {
    const game = runtime({cfg: focusedConfig(['wish_tease_withdraw'])})
    game.update({now: 24000, dirt: 0, sky: false})
    game.login()
    assert.equal(game.api.getPlayerSnapshot(player).active[0].id, tease)
    assert.equal(game.api.getPlayerSnapshot(player).active[0].completed, false)

    game.api.reportAction(game.players[0], game.mob, 'FEED_WITHDRAWAL')
    assert.equal(game.bars.at(-1).text, '欲擒故纵进度：1 / 3')
    assert.equal(game.api.getPlayerSnapshot(player).active[0].completed, false)

    // Exceeds bridge_feeding_fact's 400-tick window; wish progress still carries over.
    game.update({now: 25200})
    game.api.reportAction(game.players[0], game.mob, 'FEED_WITHDRAWAL')
    assert.equal(game.bars.at(-1).text, '欲擒故纵进度：2 / 3')
    assert.equal(game.api.getPlayerSnapshot(player).active[0].completed, false)

    game.update({now: 26400})
    game.api.reportAction(game.players[0], game.mob, 'FEED_WITHDRAWAL')
    assert.equal(game.api.getPlayerSnapshot(player).active[0].completed, true)
    assert.match(game.bars.at(-1).text, /心愿达成：欲擒故纵/)
})

test('players can cancel unfinished personal wishes without auto-refilling today, while completed wishes stay protected', () => {
    const game = runtime({cfg: config()})
    game.update({now: 24000, dirt: 0, sky: false})
    game.login()
    const initial = game.api.getPlayerSnapshot(player).active
    assert.equal(initial.length, 4)

    // Complete one wish first; canceling a completed wish must be rejected.
    const toComplete = initial.find(wish => wish.id === 'rest:food_baked_potato')
    const toCancel = initial.filter(wish => wish.id !== toComplete?.id)
    if (toComplete) {
        game.itemEvents.foodEaten({entity: game.players[0], item: {id: 'minecraft:baked_potato'}})
        game.request('cancel', toComplete.id)
        assert.match(game.packets.at(-1).state.toast, /无法取消/)
        assert.ok(game.api.getPlayerSnapshot(player).active.some(wish => wish.id === toComplete.id))
    }

    // Cancel all unfinished wishes; same-day ticks must NOT auto-refill them.
    for (const wish of toCancel) {
        game.request('cancel', wish.id)
        assert.match(game.packets.at(-1).state.toast, /已取消心愿：/)
    }
    const afterCancel = game.api.getPlayerSnapshot(player).active
    assert.equal(afterCancel.length, toComplete ? 1 : 0)
    game.update({now: 24020, counter: 20})
    game.step()
    assert.equal(game.api.getPlayerSnapshot(player).active.length, toComplete ? 1 : 0)

    // Next day rolls a fresh 4-wish board cleanly.
    game.update({now: 48000, counter: 40})
    game.step()
    assert.equal(game.api.getPlayerSnapshot(player).active.length, 4)
})

test('permanent upgrade costs, effects, pool rules and translations validate, with eight upgrades initially hidden', () => {
    const cfg = config(), engine = createEngine(cfg)
    assert.deepEqual(cfg.permanent_upgrades.map(entry => [entry.id, entry.group, entry.unlockPool,
        entry.costs, entry.effect.perLevel]), [
        [graze, 'danmaku', 'danmaku', [80, 120, 170, 230, 300], .08],
        [hitbox, 'danmaku', 'danmaku', [100, 150, 210, 280, 360], -.04],
        [power, 'danmaku', 'danmaku', [180, 300], .5],
        [affection, 'bond', 'bond_affection', [50, 75, 105, 140, 180], .10],
        [trust, 'bond', 'bond_trust', [50, 75, 105, 140, 180], .10],
        [mood, 'bond', 'bond_mood', [40, 60, 85, 115, 150], .15],
        [move, 'mobility', 'mobility_walk', [25, 40, 60, 85, 115], .03],
        [flight, 'mobility', 'mobility_flight', [30, 45, 65, 90, 120], .06]
    ])
    assert.equal(cfg.redemptions[0].id, 'rest:redeem_fresh_wish')
    const snapshot = engine.buildClientSnapshot(player, [], 0)
    assert.deepEqual(snapshot.permanentUpgrades, [])
    assert.equal(snapshot.lockedUpgradeCount, 8)
    // Undiscovered upgrades by where they unlock, in config order, so the shop can say where to look.
    assert.deepEqual(plain(snapshot.lockedUpgradePools), [{pool: 'danmaku', count: 3}, {pool: 'bond_affection', count: 1},
        {pool: 'bond_trust', count: 1}, {pool: 'bond_mood', count: 1}, {pool: 'mobility_walk', count: 1}, {pool: 'mobility_flight', count: 1}])
    const unlocking = createEngine(config())
    assert.ok(unlocking.tryUnlockUpgradePool(player, 'danmaku', 1, 0, 1, () => 0))
    const afterUnlock = unlocking.buildClientSnapshot(player, [], 1)
    assert.equal(afterUnlock.lockedUpgradeCount, 7, 'the old count stays alongside the pools')
    assert.deepEqual(plain(afterUnlock.lockedUpgradePools[0]), {pool: 'danmaku', count: 2})
    assert.equal(afterUnlock.lockedUpgradePools.reduce((sum, row) => sum + row.count, 0), afterUnlock.lockedUpgradeCount)
    assert.deepEqual(engine.getPlayerUpgrades(player, 0), {upgrades: {}, unlockedUpgrades: {}})
    for (const locale of ['zh_cn', 'en_us']) {
        const messages = JSON.parse(read('assets/cchat_wishes/lang/' + locale + '.json'))
        for (const entry of cfg.permanent_upgrades) {
            const key = entry.id.replace('rest:', 'cchat_wishes.')
            assert.ok(messages[key] && messages[key + '.description'], entry.id + ' ' + locale)
            assert.doesNotMatch(messages[key] + messages[key + '.description'], emoji)
        }
        for (const label of ['section_common', 'section_upgrades', 'upgrade', 'maxed', 'undiscovered', 'redeem_cost', 'wait_minutes',
            'wait_seconds', 'bar_points', 'section_undiscovered', 'pool_line', ...cfg.permanent_upgrades.map(entry => 'pool_' + entry.unlockPool)]) {
            assert.ok(messages['cchat_wishes.ui.' + label], locale + ' ' + label)
        }
    }
    cfg.permanent_upgrades[0].costs.pop()
    assert.throws(() => createEngine(cfg), /upgrade_graze_efficiency.costs/)
    cfg.permanent_upgrades[0].costs.push(300)
    cfg.permanent_upgrades[0].effect.operation = 'invalid'
    assert.throws(() => createEngine(cfg), /effect.operation/)
    const invalidPool = config()
    invalidPool.unlock_pools.danmaku.battle.chance = 2
    assert.throws(() => createEngine(invalidPool), /danmaku.battle.chance/)
    assert.equal(createEngine(legacyConfig()).buildClientSnapshot(player, [], 0).lockedUpgradeCount, 0)
    assert.deepEqual(plain(createEngine(legacyConfig()).buildClientSnapshot(player, [], 0).lockedUpgradePools), [])
})

test('pool misses persist cooldowns, successes draw only from locked entries, and purchases round-trip without raising lifetime points', () => {
    const cfg = config(), engine = createEngine(cfg)
    const olderSave = fundUpgradeState(engine, 535)
    for (const key of ['upgrades', 'unlockedUpgrades', 'unlockPoolCooldowns']) delete olderSave.players[player][key]
    engine.importState(olderSave)
    assert.equal(engine.purchaseUpgrade(player, graze, 100).reason, 'locked')
    assert.equal(engine.purchaseUpgrade(player, tease, 100).reason, 'unknown')
    assert.equal(engine.tryUnlockUpgradePool(player, 'danmaku', .5, 200, 100, () => .5), null)
    assert.equal(engine.exportState().players[player].unlockPoolCooldowns.danmaku, 300)
    const restored = createEngine(cfg)
    restored.importState(engine.exportState())
    const noRoll = () => { assert.fail('the pool should skip its roll') }
    assert.equal(restored.tryUnlockUpgradePool(player, 'danmaku', 1, 200, 299, noRoll), null)
    const rolls = [.49, .99]
    assert.deepEqual(restored.tryUnlockUpgradePool(player, 'danmaku', .5, 200, 300, () => rolls.shift()),
        {id: power, title: '弹幕初火', group: 'danmaku'})
    assert.equal(restored.tryUnlockUpgradePool(player, 'danmaku', 1, 200, 500, () => 0).id, graze)
    assert.equal(restored.tryUnlockUpgradePool(player, 'danmaku', 1, 200, 700, () => 0).id, hitbox)
    assert.equal(restored.tryUnlockUpgradePool(player, 'danmaku', 1, 200, 900, noRoll), null)
    assert.equal(restored.exportState().players[player].unlockPoolCooldowns.danmaku, 900)
    assert.equal(restored.buildClientSnapshot(other, [], 900).lockedUpgradeCount, 8)
    assert.deepEqual(restored.purchaseUpgrade(player, power, 901).event,
        {type: 'upgraded', id: power, title: '弹幕初火', level: 1, maxLevel: 2, cost: 180, newMilestones: []})
    assert.equal(restored.purchaseUpgrade(player, power, 902).event.level, 2)
    assert.equal(restored.purchaseUpgrade(player, power, 903).reason, 'maxed')
    assert.equal(restored.purchaseUpgrade(player, graze, 903).reason, 'points')
    const saved = restored.exportState()
    assert.deepEqual(saved.players[player].memories.at(-1),
        {type: 'upgraded', id: power, title: '弹幕初火', level: 2, points: -300, tick: 902})
    const reloaded = createEngine(cfg)
    reloaded.importState(saved)
    assert.deepEqual(reloaded.exportState(), saved)
    const playerUpgrades = reloaded.getPlayerUpgrades(player, 904)
    playerUpgrades.upgrades[power] = 0
    delete playerUpgrades.unlockedUpgrades[hitbox]
    const snapshot = reloaded.buildClientSnapshot(player, [], 904)
    assert.deepEqual([snapshot.points, snapshot.totalPointsEarned, snapshot.lockedUpgradeCount], [55, 535, 5])
    assert.deepEqual(snapshot.permanentUpgrades.find(entry => entry.id === power), {
        id: power, title: '弹幕初火', description: '提高弹幕对战的初始火力。', group: 'danmaku',
        level: 2, maxLevel: 2, nextCost: null, affordable: false, maxed: true, perLevel: .5, unit: 'flat'
    })
    assert.equal(snapshot.permanentUpgrades.find(entry => entry.id === graze).nextCost, 80)
    assert.equal(snapshot.permanentUpgrades.find(entry => entry.id === graze).affordable, false)
})

function assertDiscoveries(game, person, ids) {
    const snapshot = game.api.getPlayerSnapshot(person)
    assert.deepEqual(Array.from(snapshot.permanentUpgrades, entry => entry.id).sort(), [...ids].sort())
    assert.equal(snapshot.lockedUpgradeCount, 8 - ids.length)
    for (const entry of snapshot.permanentUpgrades) {
        assert.equal(game.bars.filter(bar => bar.uuid === person.uuid && bar.actionbar &&
            bar.text === '灵光乍现：心愿兑换已解锁「' + entry.title + '」').length, 1)
        assert.ok(game.tells.includes('心愿兑换已解锁永久加成：「' + entry.title + '」，打开手账即可查看。'))
        assert.ok(game.packets.some(packet => packet.uuid === person.uuid &&
            packet.state.permanentUpgrades.some(upgrade => upgrade.id === entry.id)))
    }
}

test('spell pickup and both Forge battle outcomes discover danmaku upgrades with a shared cooldown', () => {
    const cfg = config(), game = runtime({cfg, seed: .45, yh: true})
    const [first, second] = game.players
    const inventory = item => game.playerEvents.inventoryChanged({entity: first, item})
    inventory({id: 'minecraft:stick'})
    inventory({id: 'youkaishomecoming:spell_card', isEmpty: () => true})
    assertDiscoveries(game, first, [])
    const card = {id: 'youkaishomecoming:custom_card', getItem: () => new game.SpellItem()}
    inventory(card)
    assert.equal(JSON.parse(game.stored).players[player].unlockPoolCooldowns.danmaku, 20600)
    game.update({now: 20599, seed: 0})
    inventory(card)
    game.spellCard('BROKEN', first, game.mob)
    assertDiscoveries(game, first, [])
    game.update({now: 20600})
    inventory(card)
    inventory({id: 'youkaishomecoming:spell_card'})
    assertDiscoveries(game, first, [graze])
    game.update({now: 21200})
    inventory({id: 'youkaishomecoming:spell_card'})
    assertDiscoveries(game, first, [graze, hitbox])
    game.update({now: 21800})
    game.spellCard('OTHER', first, second)
    assertDiscoveries(game, first, [graze, hitbox])
    assertDiscoveries(game, second, [])
    game.spellCard('BROKEN', first, second)
    assertDiscoveries(game, first, [graze, hitbox, power])
    assertDiscoveries(game, second, [graze])
    game.update({now: 22000})
    game.spellCard('TIMEOUT', game.mob, second)
    assertDiscoveries(game, second, [graze, hitbox])
    game.update({now: 22200})
    game.spellCard('TIMEOUT', second, second)
    assertDiscoveries(game, second, [graze, hitbox, power])
    game.update({now: 22400})
    inventory(card)
    assertDiscoveries(game, first, [graze, hitbox, power])
})

test('the periodic scan discovers danmaku upgrades on session exit and shares Forge battle cooldowns', () => {
    const game = runtime({cfg: config(), seed: 0, yh: true}), person = game.players[0]
    const step = (counter, inDanmaku) => {
        person.inDanmaku = inDanmaku
        game.update({counter, now: 20000 + counter})
        game.step()
    }
    step(20, true)
    assertDiscoveries(game, person, [])
    step(40, false)
    assertDiscoveries(game, person, [graze])
    step(240, false)
    assertDiscoveries(game, person, [graze])
    step(260, true)
    game.spellCard('TIMEOUT', game.mob, person)
    step(280, false)
    assertDiscoveries(game, person, [graze, hitbox])
    step(460, true)
    step(480, false)
    assertDiscoveries(game, person, [graze, hitbox, power])
})

test('floating and mayfly discover flight upgrades after a failed roll and its cooldown', () => {
    const game = runtime({cfg: config(), seed: .35, yh: true}), [first, second] = game.players
    first.floating = true
    second.abilities.mayfly = true
    game.step()
    for (const person of [first, second]) {
        assertDiscoveries(game, person, [])
        assert.equal(JSON.parse(game.stored).players[person.uuid].unlockPoolCooldowns.mobility_flight, 21200)
    }
    game.update({now: 21199, counter: 1180, seed: 0})
    game.step()
    assertDiscoveries(game, first, [])
    assertDiscoveries(game, second, [])
    game.update({now: 21200, counter: 1200})
    game.step()
    assertDiscoveries(game, first, [flight])
    assertDiscoveries(game, second, [flight])
    game.update({now: 22400, counter: 2400})
    game.step()
    assertDiscoveries(game, first, [flight])
    assertDiscoveries(game, second, [flight])
})

test('travel and leisure wish completion, and more than 150 meters of observed walking, can discover a mobility upgrade', () => {
    for (const wish of ['travel_plains', 'leisure_swim']) {
        const game = runtime({cfg: focusedConfig([wish]), seed: 0}), person = game.players[0]
        let swimming = 0
        person.block = {getBiomeId: () => 'minecraft:plains'}
        person.getStats = () => ({getSwimDistance: () => swimming})
        game.login()
        assertDiscoveries(game, person, [])
        for (let seconds = 1; seconds <= 30; seconds++) {
            swimming = seconds === 30 ? 10000 : 0
            game.update({now: 20000 + seconds * 20, counter: seconds * 20})
            game.step()
        }
        assert.equal(game.api.getPlayerSnapshot(person).active[0].completed, true)
        assertDiscoveries(game, person, [move])
    }
    const game = runtime({cfg: focusedConfig(['travel_plains']), seed: 0})
    const person = game.players[0]
    let walking = 93000
    person.getStats = () => ({getWalkDistance: () => walking})
    game.login()
    walking += 15000
    game.update({counter: 20, now: 20020})
    game.step()
    assertDiscoveries(game, person, [])
    walking++
    game.update({counter: 40, now: 20040})
    game.step()
    assertDiscoveries(game, person, [move])
})

test('bond discovery handles high affinity, low stats with negative deltas, mood extremes and offline players', () => {
    const game = runtime({cfg: config(), seed: 0}), [first, second] = game.players
    const settle = (person, stats, delta) => game.api.onRelationshipSettled(game.mob,
        {player: person, outcome: 'CLOTHES_MENDED'}, stats, delta)
    settle('20000000-0000-4000-8000-000000000003', {affection: 40, trust: 30, mood: 45})
    assert.deepEqual(game.tells, [])
    settle(first, {affection: 39, trust: 29, mood: 44}, {a: -1, t: -1})
    settle(second, {affection: 5, trust: 5, mood: -24}, {a: 1, t: 1})
    settle(second, {affection: 5, trust: 5, mood: -24})
    assertDiscoveries(game, first, [])
    assertDiscoveries(game, second, [])
    settle(first, {affection: 40, trust: 30, mood: 45})
    settle(second, {affection: 5, trust: 5, mood: -25}, {a: -1, t: -1})
    settle(first, {affection: 50, trust: 50, mood: 50})
    for (const person of [first, second]) assertDiscoveries(game, person, [affection, trust, mood])
})

test('purchases apply permanent attributes, restore them at login and respawn, and only apply the flight modifier while flying', () => {
    const cfg = config(), engine = createEngine(cfg)
    const game = runtime({cfg, stored: JSON.stringify(fundUpgradeState(engine, 750)), seed: 0, yh: true})
    const person = game.players[0]
    const modifier = (target, id) => target.modifiers.get('cchat_wishes:' + id)
    const check = (target, id, amount, operation, permanent) => {
        const entry = modifier(target, id)
        assert.ok(entry, id)
        assert.deepEqual([entry.amount, entry.operation, entry.permanent], [amount, operation, permanent])
    }
    game.login()
    game.request('upgrade', move)
    assert.match(game.packets.at(-1).state.toast, /尚未发现/)
    for (const [index, id] of [graze, hitbox, power].entries()) {
        game.update({now: 20000 + index * 600})
        assert.equal(game.api.attemptUnlockPool(person, 'danmaku', 1).id, id)
        game.request('upgrade', id)
    }
    assert.equal(game.api.attemptUnlockPool(person, 'mobility_walk', 1).id, move)
    assert.equal(game.api.attemptUnlockPool(person, 'mobility_flight', 1).id, flight)
    game.request('upgrade', move)
    game.request('upgrade', move)
    game.request('upgrade', flight)
    assert.match(game.bars.at(-1).text, /永久加成已升级：御风浮行 Lv.1/)
    assert.equal(game.api.getPoints(person), 295)
    assert.equal(game.api.getTotalPoints(person), 750)
    check(person, graze, .08, 'addition', true)
    check(person, hitbox, -.04, 'addition', true)
    check(person, power, .5, 'addition', true)
    check(person, move, .06, 'multiply_base', true)
    assert.equal(person.modifiers.size, 4)
    assert.equal(new Set(game.uuidRequests).size, game.uuidRequests.length)
    person.abilities.mayfly = true
    game.step()
    assert.equal(modifier(person, flight), undefined)
    person.abilities.flying = true
    game.update({counter: 20, now: 21220})
    game.step()
    check(person, flight, .06, 'multiply_base', false)
    person.abilities.flying = false
    game.update({counter: 40, now: 21240})
    game.step()
    assert.equal(modifier(person, flight), undefined)
    person.floating = true
    game.update({counter: 60, now: 21260})
    game.step()
    check(person, flight, .06, 'multiply_base', false)
    const respawned = Object.assign(Object.create(Object.getPrototypeOf(person)), person,
        {modifiers: new Map(), floating: false})
    game.players[0] = respawned
    game.playerEvents.respawned({player: respawned})
    assert.equal(respawned.modifiers.size, 4)
    check(respawned, move, .06, 'multiply_base', true)
    const restored = runtime({cfg, stored: game.stored, yh: true})
    restored.login()
    assert.equal(restored.players[0].modifiers.size, 4)
    check(restored.players[0], hitbox, -.04, 'addition', true)
    assert.equal(restored.api.getPoints(player), 295)
    assert.equal(restored.api.getTotalPoints(player), 750)
    assert.deepEqual(game.warnings, [])
    assert.deepEqual(restored.warnings, [])
})

test('wound wishes: an open cut asks for a bandage, healing ends the wish, and it comes before an untouched mud wish', () => {
    const engine = createEngine(config())
    const bandage = {id: 'rest:npc_bandage_wound', title: '包扎伤口', scope: 'global', npcFilter: '*',
        triggerCondition: 'WOUND_OPEN', completeActions: ['WOUND_BANDAGED'],
        reward: {metrics: {'rest:affection': 1.25, 'rest:trust': 0.6, 'rest:mood': 22}, points: 22}, perception: '伤口在渗血'}
    const soothe = {id: 'rest:npc_soothe_wound', title: '敷一敷伤处', scope: 'global', npcFilter: '*',
        triggerCondition: 'WOUND_SORE', completeActions: ['WOUND_COOLED', 'WOUND_SALVED'],
        reward: {metrics: {'rest:affection': 1, 'rest:trust': 0.48, 'rest:mood': 20}, points: 18}, perception: '伤处在疼'}
    engine.registerNpcWish(bandage)
    engine.registerNpcWish(soothe)
    // Mud first; a fresh cut nobody has started on takes over.
    assert.equal(engine.evaluateNpcState(npc, {dirtMax: .9}, 1)[0].wish.id, mud)
    const cut = engine.evaluateNpcState(npc, {dirtMax: .9, woundOpen: true}, 2)
    assert.deepEqual(cut.map(event => [event.type, event.wish.id]), [['npc_expired', mud], ['npc_active', bandage.id]])
    // Bandaged by the player: done, with its reward.
    const done = engine.handleNpcAction(npc, player, 'WOUND_BANDAGED', 3)
    assert.equal(done.events[0].reward.points, 22)
    // A burn wants cooling or salve; it heals on its own first: the wish goes.
    const other = '10000000-0000-4000-8000-000000000009'
    assert.equal(engine.evaluateNpcState(other, {woundSore: true}, 10)[0].wish.id, soothe.id)
    const healed = engine.evaluateNpcState(other, {}, 20)
    assert.equal(healed[0].type, 'npc_expired')
    assert.match(healed[0].perception, /不碍事/)
    assert.equal(engine.getNpcWishes(other, player, 21).globalWish, null)
    // Salve counts too.
    const third = '10000000-0000-4000-8000-000000000008'
    engine.evaluateNpcState(third, {woundSore: true}, 30)
    assert.equal(engine.handleNpcAction(third, player, 'WOUND_SALVED', 31).events[0].reward.points, 18)
})

test('player bond wishes for bandaging and cooling, and bandage / ointment redemptions are configured', () => {
    const cfg = config()
    const byId = Object.fromEntries(cfg.player_wishes.map(wish => [wish.id, wish]))
    assert.equal(byId['rest:wish_skilled_bandage'].trigger, 'WOUND_BANDAGED')
    assert.equal(byId['rest:wish_cold_compress'].trigger, 'WOUND_COOLED')
    const redeem = Object.fromEntries(cfg.redemptions.map(entry => [entry.id, entry]))
    assert.equal(redeem['rest:redeem_bandage'].cost, 15)
    assert.equal(redeem['rest:redeem_bandage'].reward.items[0].id, 'kubejs:bandage')
    assert.equal(redeem['rest:redeem_ointment'].cost, 20)
    assert.equal(redeem['rest:redeem_ointment'].reward.items[0].id, 'kubejs:ointment')
    const engine = createEngine(startImmediately())
    assert.doesNotThrow(() => engine.reportPlayerAction(player, 'WOUND_BANDAGED', 1, 5))
    // They are drawn only once the player has had the tool: a bandage, or something cold.
    const drawable = observation => {
        const cfg = config()
        cfg.player_wishes = cfg.player_wishes.filter(wish => wish.id === 'rest:wish_skilled_bandage' || wish.id === 'rest:wish_cold_compress')
        cfg.settings.dailySlotCount = 2
        const e = createEngine(cfg)
        e.observePlayer(player, observation, 0)
        return e.rollDaily(player, 0, () => 0, true).map(wish => wish.id).sort()
    }
    assert.deepEqual(drawable({}), [])
    assert.deepEqual(drawable({seenItems: ['kubejs:bandage']}), ['rest:wish_skilled_bandage'])
    assert.deepEqual(drawable({seenItems: ['kubejs:bandage', 'minecraft:snowball']}), ['rest:wish_cold_compress', 'rest:wish_skilled_bandage'])
})