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
const read = file => fs.readFileSync(path.join(kubejs, file), 'utf8')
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
const emoji = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F|\u20E3/u
const startImmediately = () => {
    const cfg = config()
    cfg.settings.initialDrawDelayTicks = 0
    return cfg
}

test('anti-routine drawing favors untried styles, caps active wishes, and respects deadlines', () => {
    const engine = createEngine(config())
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
        assert.deepEqual(events[0].reward, {affection: 5, trust: 4, mood: 25, points: 20})
        assert.equal(events[0].helpedCount, i + 1)
        assert.equal(events[0].bondSourceKey, (i + 1) % 3 ? null : 'rest:wish_care_' + (i + 1) / 3)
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

function runtime({seed = .99, stored = '', cfg = config()} = {}) {
    const fixtures = [], packets = [], metrics = [], bonds = [], bars = [], tells = [], warnings = []
    const serverEvents = {}, playerEvents = {}, relationships = new Map()
    const list = values => ({size: () => values.length, get: index => values[index]})
    let now = 20000, scans = 0, writes = 0, fixtureTime = 0
    let raining = false, sky = true, dayTime = 0, festival = false, dirt = .25, spirit = 50
    let metricUnavailable = false, saveUnavailable = false, unload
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
        dimension: 'minecraft:overworld', getGameTime: () => now, getDayTime: () => dayTime,
        isRaining: () => raining, canSeeSky: () => sky
    }
    const mob = {
        type: 'youkaishomecoming:shrine_maiden', level, uuid: npc, isLiving: () => true, isAlive: () => true,
        distanceToSqr: () => 16, blockPosition: () => 'npc-position',
        persistentData: {
            getString(key) { assert.equal(key, 'rest:surface_care'); return JSON.stringify({dirt: {a: .01, b: dirt}}) },
            getInt(key) { assert.equal(key, 'cchat_reimu_spirit'); return spirit }
        }
    }
    const players = [player, other].map(uuid => ({
        uuid, level, type: 'minecraft:player', isLiving: () => true,
        sendData(channel, {json}) { packets.push({uuid, channel, state: JSON.parse(json)}) },
        displayClientMessage(text, actionbar) { bars.push({uuid, text, actionbar}) },
        tell(text) { tells.push(text) }
    }))
    const server = {
        persistentData, tickCount: 0, overworld: () => level,
        getPlayerList: () => ({getPlayer: uuid => players.find(person => person.uuid === uuid)}),
        getPlayers: () => list(players),
        getEntities() { scans++; return list([mob, ...players]) }
    }
    const ok = {isSuccess: () => true}
    const globals = {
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
    const context = vm.createContext({
        global: globals, Utils: {server}, JsonIO: {readString(file) {
            assert.equal(file, 'kubejs/' + configPath)
            return JSON.stringify(cfg)
        }},
        Math: Object.assign(Object.create(Math), {random: () => seed}),
        Date: {now: () => fixtureTime},
        Java: {loadClass(name) {
            assert.equal(name, 'java.util.UUID')
            return {fromString: uuid => uuid}
        }},
        Text: {of: text => text}, console: {warn: text => warnings.push(text)},
        ServerEvents: Object.fromEntries(['tick', 'loaded', 'unloaded'].map(name => [name, fn => { serverEvents[name] = fn }])),
        PlayerEvents: Object.fromEntries(['loggedIn', 'loggedOut'].map(name => [name, fn => { playerEvents[name] = fn }])),
        CreatureChatEvents: {
            registerPerceptionProducer(...args) {
                assert.deepEqual(args, ['cchat:wishes', 'P1_LOCAL_ENHANCED', 600000])
                return ok
            },
            emitPerceptionFixture(observer, json) {
                const fixture = JSON.parse(json)
                assert.equal(observer, npc)
                assert.deepEqual(Object.keys(fixture).sort(), [
                    'authority', 'confidence', 'dimension', 'fixtureId', 'observedAt', 'observerNpcId',
                    'payload', 'playerId', 'producer', 'subject', 'summary'
                ].sort())
                assert.equal(fixture.observerNpcId, npc)
                assert.equal(fixture.producer, 'cchat:wishes')
                assert.equal(fixture.authority, 'P1_LOCAL_ENHANCED')
                assert.equal(fixture.dimension, level.dimension)
                assert.equal(fixture.confidence, 1)
                assert.equal(fixture.subject.id, fixture.playerId || npc)
                assert.equal(fixture.summary.length <= 256, true)
                fixtures.push(fixture)
                return ok
            },
            hasCharacterSheet: uuid => uuid === npc,
            getRelationMetric: (observer, uuid, metric) => relationships.get(uuid)?.[metric] ?? null,
            addRelationMetric(...args) {
                metrics.push(args)
                return metricUnavailable ? null : args[3]
            },
            upsertBond(...args) { bonds.push(args); return ok },
            onScriptUnload(fn) { unload = fn }
        }
    })
    vm.runInContext(read(corePath), context, {filename: corePath})
    vm.runInContext(read(runtimePath), context, {filename: runtimePath})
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
        api, globals, mob, players, fixtures, packets, metrics, bonds, bars, tells, warnings, relationships,
        login: (person = players[0]) => playerEvents.loggedIn({player: person}),
        update(values) {
            if ('now' in values) now = values.now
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
        [npc, player, 'rest:affection', 5], [npc, player, 'rest:trust', 4], [npc, player, 'rest:mood', 25]
    ]).flat())
    assert.deepEqual(game.bonds[0].slice(0, 4), [npc, player, 'rest:wish_care_1', 'CARE'])
    assert.equal(game.bonds.length, 1)
    assert.ok(game.bars.every(bar => bar.actionbar && bar.uuid === player))
    assert.deepEqual(game.bars.map(bar => Number(bar.text.match(/\d+/)[0])), [40, 20, 20])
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

test('relationship bridge emits one post-settlement signal with the grooming deltas', () => {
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
        const signal = {...event, careOutcome, receipt: careOutcome}
        scripts.restRelationship.settle(signal)
        scripts.restRelationship.settle(signal)
    }
    assert.deepEqual(signals, [
        {a: 1.5, t: 1.5, m: 10, allowed: false}, {a: 0, t: 0, m: -5, allowed: false},
        {a: 0, t: 0, m: 4, allowed: false}, {a: 1.5, t: 0, m: -5, allowed: false}
    ])
})

test('surface hooks report the final dirt zone crossing and autonomous bath cleaning', () => {
    const cfg = JSON.parse(read('config/skin_care.json'))
    const global = {}, actions = [], self = []
    let update, immersed = false
    let dirtData = JSON.stringify({version: 1, model: cfg.model, seed: 1, dirt: {left: .11, right: .11}})
    const empty = {size: () => 0}
    const level = {dimension: 'minecraft:overworld',
        getChunkSource: () => ({chunkMap: {getPlayers: () => empty}}),
        getBlockState: () => ({getFluidState: () => ({isSource: () => false})})
    }
    const position = {below: () => position}
    const mob = {uuid: npc, type: cfg.entity, level, getId: () => 1,
        chunkPosition: () => position, blockPosition: () => position, isRemoved: () => false,
        getFluidHeight: () => immersed ? 1 : 0, isPassenger: () => false, getX: () => 0, getZ: () => 0, getY: () => 0,
        getPersistentData: () => ({getString: () => dirtData, putString(key, value) { dirtData = value }})
    }
    vm.runInNewContext(read(base + 'actions/skin_care.js'), {
        global, JsonIO: {readString: () => JSON.stringify(cfg)}, EntityEvents: {spawned() {}},
        ServerEvents: {tick: fn => { update = fn }}, console: {info() {}, warn() {}},
        Java: {loadClass(name) {
            if (name.endsWith('ModelStateApi')) return {getState: () => ({modelId: () => cfg.model})}
            if (name.endsWith('ForgeMod')) return {WATER_TYPE: {get: () => ({})}}
            return {}
        }}
    })
    global.cchatWishes = {
        reportAction(person, target, type, details) { actions.push([person.uuid, target.uuid, type, details.zone]) },
        reportNpcSelfClean(target, type) { self.push([target.uuid, type]) }
    }
    const drag = {sponge: true, path: {}}
    const wipe = (zone, amount, tick) => {
        const rest = cfg.regions[zone].center.slice()
        rest[0] += amount
        global.restSkinCare.contact({uuid: player}, mob, drag,
            {phase: 'sample', model: cfg.model, materialName: cfg.material, rest}, tick)
    }
    wipe('left', 0, 1)
    wipe('left', .2, 2)
    assert.deepEqual(actions, [])
    wipe('right', 0, 3)
    wipe('right', .2, 4)
    wipe('right', .3, 5)
    assert.deepEqual(actions, [[player, npc, 'SPONGE_CLEAN', 'right']])
    assert.deepEqual(self, [])

    const bathMob = {...mob}
    dirtData = JSON.stringify({version: 1, model: cfg.model, seed: 1, dirt: {left: .11, right: .11}})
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

test('wish display sources are emoji-free and touched server scripts use ES5 syntax', () => {
    const sources = [corePath, runtimePath, ...['bridge_feeding_relationship', 'skin_care', 'weather_wipe']
        .map(name => base + 'actions/' + name + '.js')]
    for (const file of sources) {
        const code = read(file)
        const uncommented = code.replace(/\/\/[^\r\n]*/g, '')
        assert.doesNotMatch(uncommented, /\b(?:let|const)\s+\w|=>|`|\bfor\s*\([^)]*\bof\b/, file)
        assert.doesNotMatch(code, /cn\.eugene\.dailywishes/, file)
    }
    for (const file of [configPath, corePath, runtimePath]) assert.doesNotMatch(read(file), emoji, file)
})
