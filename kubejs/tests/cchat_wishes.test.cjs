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
        assert.deepEqual(events[0].reward, {metrics: {'rest:affection': 5, 'rest:trust': 4, 'rest:mood': 25}, points: 20})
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
    const tags = [], items = [], effects = [], stories = [], extraMobs = []
    const serverEvents = {}, playerEvents = {}, networkEvents = {}, relationships = new Map()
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
        isRaining: () => raining, canSeeSky: () => sky,
        getEntitiesWithin: () => list([mob, ...extraMobs, ...players])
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
    const players = [player, other].map(uuid => ({
        uuid, level, type: 'minecraft:player', isLiving: () => true,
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
    const context = vm.createContext({
        global: globals, Utils: {server}, JsonIO: {readString(file) {
            assert.equal(file, 'kubejs/' + configPath)
            return JSON.stringify(cfg)
        }},
        Math: Object.assign(Object.create(Math), {random: () => seed}),
        Date: {now: () => fixtureTime},
        Java: {loadClass(name) {
            if (name.endsWith('.ChatDataManager')) return {getServerInstance: () => ({
                entityChatDataMap: {get: id => {
                    const entity = extraMobs.find(entry => entry.uuid === id)
                    return entity?.personaId ? {getStudioPersonaSnapshot: () => ({
                        usable: () => true, identityKey: () => entity.personaId
                    })} : null
                }}
            })}
            assert.equal(name, 'java.util.UUID')
            return {fromString: uuid => uuid}
        }},
        Text: {of: text => text}, Item: {of: (id, count) => ({id, count})}, console: {warn: text => warnings.push(text)},
        NetworkEvents: {dataReceived: (channel, fn) => { networkEvents[channel] = fn }},
        ServerEvents: Object.fromEntries(['tick', 'loaded', 'unloaded'].map(name => [name, fn => { serverEvents[name] = fn }])),
        PlayerEvents: Object.fromEntries(['loggedIn', 'loggedOut'].map(name => [name, fn => { playerEvents[name] = fn }])),
        CreatureChatEvents: {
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
        tags, items, effects, stories,
        request(action, id, person = players[0]) {
            networkEvents['cchat:wishes_action']({player: person, getData: () => ({getString: key => ({action, id})[key] || ''})})
        },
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
    game.login()
    game.request('sync')
    const card = game.packets.at(-1).state.nearbyNpcWishes[0].globalWish
    assert.deepEqual(card.reward.metrics, {'rest:affection': 5, 'rest:mood': -2.5, 'rest:trust': 4})
    assert.equal(card.reward.storyTrigger, true)
    game.api.reportAction(player, game.mob, 'SPONGE_CLEAN')
    assert.deepEqual(game.metrics, [[npc, player, 'rest:affection', 5], [npc, player, 'rest:mood', -2.5], [npc, player, 'rest:trust', 4]])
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
    assert.deepEqual(game.items, [[player, {id: 'minecraft:wet_sponge', count: 1}]])
    const snapshot = game.packets.at(-1).state
    assert.equal(snapshot.points, 40)
    assert.equal(snapshot.totalPointsEarned, 85)
    assert.deepEqual(snapshot.unlockedMilestones, [milestone])
    assert.deepEqual(snapshot.memories.slice(-2).map(entry => [entry.type, entry.points]), [['redeemed', -25], ['redeemed', -20]])
    assert.deepEqual(snapshot.redemptions[0], {id: swift, title: '轻盈心境', description: cfg.redemptions[0].description,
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
    const cfg = config()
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

test('journal defers clicks to client ticks, preserves tab scroll on sync, and clears its cache on disconnect', () => {
    let tick, receive, clicked = false, held = false, scaledWidth = 534, scaledHeight = 300
    const scope = {}, sent = [], errors = [], registrations = []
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
        setButtonTexture(texture) { this.caption = texture.values[0][1].values[0] }
        getWidgetBottomHeight() { return Math.max(0, ...this.children.map(child => child.y + child.height)) }
        setScrollYOffset(offset) { this.offset = offset }
        getScrollYOffset() { return this.offset }
    }
    for (const method of ['setTextColor', 'setDropShadow', 'setFontColor', 'setSpace', 'setBackground',
        'setHoverTexture', 'setScrollable', 'setDraggable', 'setYBarStyle', 'setYScrollBarWidth', 'computeMax']) {
        Widget.prototype[method] = function () {}
    }
    class Texture {
        constructor(...values) { this.values = values }
        setDropShadow() { return this }
    }
    class Key {
        constructor(...args) { this.args = args }
        consumeClick() { const result = clicked; clicked = false; return result }
        getKey() { return {getValue: () => 91, getType: () => ({name: () => 'KEYSYM'})} }
        isConflictContextAndModifierActive() { return true }
    }
    const client = {player: {sendData: (channel, data) => sent.push([channel, plain(data)])}}
    const mc = {player: {}, screen: null, isWindowActive: () => true, setScreen(screen) { this.screen = screen },
        font: {width: textWidth, plainSubstrByWidth: (text, width) => text.slice(0, Math.floor(width / 7))},
        getWindow: () => ({getGuiScaledWidth: () => scaledWidth, getGuiScaledHeight: () => scaledHeight, getWindow: () => 1})}
    const classes = {
        Minecraft: {getInstance: () => mc}, GLFW: {GLFW_KEY_LEFT_BRACKET: 91, GLFW_PRESS: 1, glfwGetKey: () => Number(held)},
        KeyMapping: Key, KeyMappingRegistry: {register: key => registrations.push(key)},
        IUIHolder: {EMPTY: {}},
        ModularUI: class {
            constructor(width, height) { Object.assign(this, {width, height, mainGroup: new Widget()}) }
            background() {}
            initWidgets() { this.initialized = true }
        },
        ModularUIGuiContainer: class {
            constructor(ui) { assert.ok(ui.initialized); this.ui = ui }
            equals(screen) { return this === screen }
        },
        ArrayList: class extends Array { add(value) { this.push(value) } }
    }
    const context = vm.createContext({
        global: scope, Client: client, console: {warn: error => errors.push(error), error: error => errors.push(error)},
        Java: {loadClass: qualified => classes[qualified.split('.').at(-1)] ||
            (qualified.includes('.gui.texture.') ? Texture : Widget)},
        ClientEvents: {tick: fn => { tick = fn }},
        NetworkEvents: {dataReceived: (channel, fn) => { assert.equal(channel, 'cchat:wishes_sync'); receive = fn }}
    })
    vm.runInContext(read(keyPath), context)
    vm.runInContext(read(clientPath), context)
    assert.equal(registrations[0], scope.cchatWishesKey)
    assert.deepEqual(registrations[0].args, ['key.cchat_wishes.open', 91, 'key.categories.cchat_wishes'])
    const gameConfig = startImmediately()
    gameConfig.player_wishes[0].description = '进度 50%'
    const engine = createEngine(gameConfig)
    engine.drawPlayerWish(player, 100, () => 0)
    const snapshot = {...engine.buildClientSnapshot(player, [], 100), serverTick: 100}
    snapshot.points = 30
    snapshot.redemptions[0].affordable = true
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
    assert.deepEqual([mc.screen.ui.width, mc.screen.ui.height], [392, 244])
    assert.ok(all().some(widget => widget.lines?.includes('进度 50%%')))
    held = false
    tick()
    const exploration = mc.screen
    press('里程碑与兑换')
    assert.equal(mc.screen, exploration)
    tick()
    const shop = mc.screen
    const scroll = () => all().find(widget => widget.y === 68 && widget.x === 6)
    scroll().offset = 42
    press('兑换')
    assert.equal(sent.length, 1)
    tick()
    assert.deepEqual(sent[1], ['cchat:wishes_action', {action: 'redeem', id: 'rest:redeem_swift_mood'}])
    push({...snapshot, points: 5})
    assert.equal(mc.screen, shop)
    tick()
    assert.equal(scroll().offset, 42)
    scaledWidth = 320
    scaledHeight = 200
    tick()
    assert.deepEqual([mc.screen.ui.width, mc.screen.ui.height], [308, 188])
    held = true
    tick()
    assert.equal(mc.screen, null)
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
    assert.deepEqual(errors, [])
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

test('wish scripts use ES5 and wish display and language sources are emoji-free', () => {
    const sources = [corePath, runtimePath, clientPath, keyPath, ...['bridge_feeding_relationship', 'skin_care', 'weather_wipe']
        .map(name => base + 'actions/' + name + '.js')]
    for (const file of sources) {
        const code = read(file)
        const uncommented = code.replace(/\/\/[^\r\n]*/g, '')
        assert.doesNotMatch(uncommented, /\b(?:let|const)\s+\w|=>|`|\bfor\s*\([^)]*\bof\b/, file)
        assert.doesNotMatch(code, /cn\.eugene\.dailywishes/, file)
    }
    for (const file of [configPath, corePath, runtimePath, clientPath, keyPath,
        'assets/cchat_wishes/lang/zh_cn.json', 'assets/cchat_wishes/lang/en_us.json']) {
        assert.doesNotMatch(read(file), emoji, file)
    }
})
