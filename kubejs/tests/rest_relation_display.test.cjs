// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const actions = 'server_scripts/cchat/actions/'
const ok = {isSuccess: () => true}

function run(file, globals) {
    vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), globals, {filename: file})
}

test('registers only the three relation metrics for client display', () => {
    const metrics = {}
    run(actions + 'bridge_feeding_relationship.js', {
        Java: {loadClass() {}},
        global: {},
        CreatureChatEvents: {registerRelationMetric(namespace, name, options) {
            metrics[namespace + ':' + name] = JSON.parse(options)
            return ok
        }}
    })
    assert.deepEqual(Object.keys(metrics), ['rest:affection', 'rest:trust', 'rest:mood'])
    for (const metric of Object.values(metrics)) {
        assert.equal(metric.clientVisible, true)
        assert.equal(metric.promptVisible, false)
    }
})

test('interaction care eligibility accepts only integer levels within the threshold table', () => {
    const global = {}
    run(actions + 'bridge_feeding_relationship.js', {
        global, Java: {loadClass() {}}, CreatureChatEvents: {registerRelationMetric: () => ok}
    })
    const {eligible} = global.restRelationship
    for (const level of [-1, -.5, 1.5, 4, Infinity, NaN, undefined, null, '1']) {
        assert.equal(eligible({affection: 100, trust: 100}, level), false, String(level))
    }
    for (const [level, affection, trust] of [[0, 0, 0], [1, 10, 5], [2, 30, 20], [3, 60, 40]]) {
        assert.equal(eligible({affection, trust}, level), true)
        assert.equal(eligible({affection: affection - .01, trust}, level), false)
        assert.equal(eligible({affection, trust: trust - .01}, level), false)
    }
})

test('interaction care uses wish-only metrics offline and projects legacy NBT when loaded', () => {
    const global = {}, evaluators = {}
    let entity = null, hasState = false
    const metrics = {'rest:affection': 30, 'rest:trust': 20}
    const globals = {
        global, Java: {loadClass: () => ({fromString: id => id})},
        Utils: {server: {getAllLevels: () => [{getEntity: () => entity}]}},
        CreatureChatEvents: {
            registerRelationMetric: () => ok,
            registerPromotionAlternative(namespace, id, label, evaluator) {
                assert.equal(namespace, 'rest')
                evaluators[id] = evaluator
                return ok
            },
            onFriendshipChanged() {},
            hasPlayerExtension: (npc, player, key) => hasState && key === 'rest:feeding_state',
            getRelationMetric: (npc, player, key) => metrics[key]
        }
    }
    run(actions + 'bridge_feeding_relationship.js', globals)
    run(actions + 'bridge_relationship_promotion.js', globals)
    const evaluate = level => JSON.parse(evaluators.interaction_care({npcId: () => 'npc',
        playerId: () => 'alice', targetLevel: () => level}))
    const satisfied = {current: 1, required: 1, satisfied: true}
    const unmet = {current: 0, required: 1, satisfied: false}
    assert.deepEqual(evaluate(2), satisfied)
    assert.deepEqual(evaluate(3), unmet)
    for (const invalid of [null, undefined, NaN, Infinity, -Infinity]) {
        metrics['rest:trust'] = invalid
        assert.deepEqual(evaluate(0), unmet, String(invalid))
    }
    metrics['rest:trust'] = 0
    metrics['rest:affection'] = null
    assert.deepEqual(evaluate(0), unmet)
    entity = {uuid: 'npc', level: {getTime: () => 200}, persistentData: {getString(key) {
        assert.equal(key, 'bridge_feeding_era_alice')
        return JSON.stringify({affection: 60, trust: 40})
    }}}
    assert.deepEqual(evaluate(3), satisfied)
    hasState = true
    metrics['rest:affection'] = 30
    metrics['rest:trust'] = 20
    assert.deepEqual(evaluate(2), satisfied)
    assert.deepEqual(evaluate(3), unmet)
})

test('projects each recipient’s metrics into five fills and three expressions', () => {
    const table = {
        alice: [{'rest:affection': 100, 'rest:trust': 73, 'rest:mood': 15}, 2],
        bob: [{'rest:affection': 51, 'rest:trust': 1, 'rest:mood': -12}, -1],
        newcomer: [{}, 0]
    }
    let project
    const events = {
        registerRelationDisplayProvider(namespace, name, priority, callback) {
            project = callback
            return ok
        },
        registerCustomInteraction(id, name, callback) {
            assert.equal(id, 'rest:relation_details')
            assert.equal(callback(), '')
            return ok
        },
        getRelationMetricsJson(npc, player) {
            assert.equal(npc, 'reimu')
            return JSON.stringify(table[player][0])
        },
        getFriendshipLevel(npc, player) {
            assert.equal(npc, 'reimu')
            return table[player][1]
        }
    }
    function projectWith(version) {
        run(actions + 'bridge_relation_display.js', {
            Platform: {getInfo: () => ({getVersion: () => version})},
            CreatureChatEvents: events
        })
    }
    projectWith('1.4.0-dev+27+1.20.1')
    const examples = [
        ['alice', 'affection_4', 'trust_3', 'mood_relaxed', 2],
        ['bob', 'affection_2', 'trust_1', 'mood_wary', -1],
        ['newcomer', 'affection_0', 'trust_0', 'mood_neutral', 0]
    ]
    for (const [player, heart, shield, face, grade] of examples) {
        const view = JSON.parse(project('reimu', player))
        assert.equal(view.mode, 'CUSTOM_SLOTS')
        assert.deepEqual(view.tags, ['rest:friendship/' + grade])
        assert.equal(view.gauge, undefined)
        assert.deepEqual(view.slots, [heart, shield, face].map(name => 'rest:textures/gui/relations/' + name + '.png'))
        assert.deepEqual(view.slotMetrics, ['rest:affection', 'rest:trust', 'rest:mood'])
    }
    projectWith('1.4.0-dev+26+1.20.1')
    assert.equal(JSON.parse(project('reimu', 'alice')).slotMetrics, undefined)
    projectWith('1.4.0-dev+28+1.20.1')
    for (const [player, expected, moodColor, face] of [
        ['alice', [1, .73, .15], 0xF7D582, 'relaxed'],
        ['bob', [.51, .01, .24], 0xF68F70, 'wary'],
        ['newcomer', [0, 0, 0], 0xF7D582, 'neutral']
    ]) {
        const view = JSON.parse(project('reimu', player))
        assert.deepEqual(view.slotRings.map(ring => ring.progress), expected)
        assert.deepEqual(view.slotRings.map(ring => ring.rgb), [0xF58D9E, 0x7DCAFC, moodColor])
        assert.deepEqual(view.slots.map(texture => texture.split('/').at(-1)),
            ['affection_4.png', 'trust_4.png', 'mood_' + face + '.png'])
        assert.deepEqual(view.slotMetrics, ['rest:affection', 'rest:trust', 'rest:mood'])
        assert.equal(view.gauge, undefined)
    }
    const textures = fs.readdirSync(path.join(root, 'assets/rest/textures/gui/relations'))
    const situationTextures = ['drunk_1', 'drunk_2', 'drunk_3', 'drunk_4', 'drunk_5',
        'lucid_lucid', 'lucid_hazy', 'lucid_unconscious'].map(name => `${name}.png`)
    for (const texture of situationTextures) assert.ok(textures.includes(texture), texture)
    assert.equal(textures.filter(texture => !situationTextures.includes(texture)).length, 13)
    for (const texture of textures) {
        const png = fs.readFileSync(path.join(root, 'assets/rest/textures/gui/relations', texture))
        assert.equal(png.readUInt32BE(16), 8, texture)
        assert.equal(png.readUInt32BE(20), 8, texture)
    }
})

test('details are read-only, refresh with the current projection and return to the NPC panel', () => {
    class Widget {
        constructor(x, y, w, h, click) { this.click = click }
        setClientSideWidget() {}
        setSelfPosition(x, y) { this.y = y }
        setTextColor() {}
        setButtonTexture() {}
        setText(text) { this.text = text }
        setImage(image) { this.image = image }
        setVisible(visible) { this.visible = visible }
    }
    class Panel { targets(id) { return id === 'reimu' } }
    class UI {
        constructor() { this.mainGroup = {widgets: [], addWidget(widget) { this.widgets.push(widget) }} }
        background() {}
        initWidgets() {}
    }
    class Container {
        constructor(ui) { this.widgets = ui.mainGroup.widgets }
        equals(other) { return this === other }
    }
    const parent = new Panel()
    const mc = {screen: parent, player: {tickCount: 10}, setScreen(screen) { this.screen = screen }}
    const classes = {Minecraft: {getInstance: () => mc}, InteractionScreen: Panel, ModularUI: UI,
        ModularUIGuiContainer: Container, IUIHolder: {EMPTY: {}},
        LabelWidget: Widget, ButtonWidget: Widget, ImageWidget: Widget}
    let open, tick, projection
    run('client_scripts/cchat_relation_details.js', {
        Java: {loadClass: name => classes[name.split('.').at(-1)] || class {}},
        CreatureChatClient: {
            registerButtonPress(id, callback) {
                assert.equal(id, 'rest:relation_details')
                open = callback
                return ok
            },
            getRelationDisplayJson(npc) {
                assert.equal(npc, 'reimu')
                return projection == null ? null : JSON.stringify(projection)
            }
        },
        ClientEvents: {tick(callback) { tick = callback }}
    })
    const labels = () => mc.screen.widgets.filter(widget => widget.text != null).map(widget => widget.text)
    assert.equal(open('other-npc'), null)
    assert.equal(mc.screen, parent)
    assert.equal(open('reimu'), null)
    assert.equal(labels().filter(text => text === '—').length, 4)
    projection = {
        tags: ['rest:friendship/-1'],
        metrics: {'rest:affection': 18.5, 'rest:trust': 9, 'rest:mood': -12},
        slots: ['a', 't', 'm']
    }
    tick()
    for (const label of ['-1', '18.5 / 100', '9 / 100', '-12 · 戒备']) assert.ok(labels().includes(label), label)
    projection.metrics['rest:mood'] = 0
    projection.slots.push('rest:textures/gui/relations/drunk_3.png', 'rest:textures/gui/relations/lucid_hazy.png')
    tick()
    assert.ok(labels().includes('0 · 平常'))
    assert.ok(labels().includes('醉意 3 / 5 · 恍惚'))
    projection = null
    tick()
    assert.equal(labels().filter(text => text === '—').length, 4)
    assert.ok(!labels().includes('状态'))
    mc.screen.widgets.find(widget => widget.click).click()
    assert.equal(mc.screen, parent)
    tick()
})

test('confirmed relationship events send clamped deltas to the acting player only', () => {
    const packets = [], ledger = new Map(), receipts = new Map(), player = 'player'
    const mob = {uuid: 'reimu', level: {getTime: () => 200}, persistentData: {getString: () => ''},
        getDisplayName: () => ({getString: () => '博丽灵梦 §7巫女'})}
    const server = {getAllLevels: () => [{getEntity: () => mob}], persistentData: {getString: () => ''},
        playerList: {getPlayer: id => ({sendData: (channel, data) => {
            packets.push({id, channel, ...JSON.parse(data.json)})
        }})}}
    const global = {}
    run(actions + 'bridge_feeding_relationship.js', {
        global, Utils: {server}, Java: {loadClass: () => ({fromString: id => id})},
        CreatureChatEvents: {
            registerRelationMetric: () => ok,
            getRelationMetric: (npc, id, key) => ledger.get(key) || 0,
            addRelationMetric(npc, id, key, change) {
                const value = Math.min(100, Math.max(key === 'rest:mood' ? -50 : 0, (ledger.get(key) || 0) + change))
                ledger.set(key, value)
                return value
            },
            hasPlayerExtension: (npc, id) => receipts.has(id),
            getPlayerExtensionJson: (npc, id) => receipts.get(id),
            setPlayerExtensionJson(npc, id, key, value) { receipts.set(id, value); return true },
            recordFriendshipDecreaseSignal() {}
        }
    })
    const book = global.restRelationship
    const meal = {npc: mob.uuid, player, receipt: 'apple/1', recognizedName: 'Player',
        outcome: 'FEED_COMPLETED', item: 'minecraft:apple', consumed: true}
    book.read(mob, player, 100, false)
    book.settle({...meal, recognizedName:''})
    book.settle({...meal, consumed:false})
    assert.equal(packets.length, 0)
    book.settle(meal)
    book.settle(meal)
    assert.deepEqual(packets, [{id: player, channel:'rest:relation_feedback', npc:mob.uuid,
        name:'博丽灵梦 巫女', changes:[.5,.18,15], mood:15}])

    ledger.set('rest:affection', 100)
    ledger.set('rest:trust', 100)
    ledger.set('rest:mood', 96)
    book.settle({...meal, receipt:'apple/2'})
    assert.deepEqual(packets.at(-1).changes, [0,0,4])
    book.settle({...meal, receipt:'apple/3'})
    assert.equal(packets.length, 2)
    book.settle({...meal, receipt:'boundary', outcome:'BOUNDARY_VIOLATION'})
    assert.deepEqual(packets.at(-1).changes, [-2,-1,-40])
})

test('care rewards fade for one region across massage and touch, and recover after 400 idle ticks', () => {
    const saved = new Map(), values = new Map(), feedback = [], perceptions = [], urges = [], signals = []
    let tick = 23990
    const level = {getTime: () => tick, getEntity: id => mobs.get(id)}
    const mobs = new Map(['reimu', 'sanae'].map(uuid => [uuid, {uuid, level,
        persistentData: {getString: () => ''}, getDisplayName: () => ({getString: () => uuid})}]))
    const pair = (npc, player) => `${npc}/${player}`
    const metricKey = (npc, player, metric) => `${pair(npc, player)}/${metric}`
    const server = {get tickCount() { return tick }, getAllLevels: () => [level], persistentData: {getString: () => ''},
        playerList: {getPlayer: player => ({sendData(channel, {json}) { feedback.push({player, ...JSON.parse(json)}) }})}}
    const globals = {global: {}, Utils: {server}, Java: {loadClass: () => ({fromString: id => id})},
        ServerEvents: {tick() {}}, CreatureChatEvents: {
            registerRelationMetric: () => ok, registerPerceptionProducer: () => ok, onScriptUnload() {},
            emitPerceptionFixture(npc, json) { perceptions.push(JSON.parse(json)); return ok },
            beginPlayerObservation(npc, player) {
                return {recognizedName: () => player === 'anonymous' ? '' : player,
                    record(...args) { urges.push(args); return true }, recordAnonymous() { return true }}
            },
            hasPlayerExtension: (npc, player) => saved.has(pair(npc, player)),
            getPlayerExtensionJson: (npc, player) => saved.get(pair(npc, player)),
            setPlayerExtensionJson(npc, player, key, json) { saved.set(pair(npc, player), json); return true },
            getRelationMetric: (npc, player, metric) => values.get(metricKey(npc, player, metric)) || 0,
            addRelationMetric(npc, player, metric, delta) {
                const key = metricKey(npc, player, metric)
                const next = (values.get(key) || 0) + delta
                values.set(key, next)
                return next
            },
            recordFriendshipDecreaseSignal(...args) { signals.push(args) }
        }}
    function load() {
        run(actions + 'bridge_feeding_relationship.js', globals)
        run(actions + 'bridge_feeding_fact.js', globals)
    }
    const rounded = value => Math.round(value*1e8)/1e8
    const stats = (npc, player) => ['affection', 'trust', 'mood'].map(metric =>
        rounded(globals.CreatureChatEvents.getRelationMetric(npc, player, 'rest:' + metric)))
    const delta = () => feedback.at(-1).changes.map(rounded)
    const base = {npc: 'reimu', player: 'alice', dimension: 'minecraft:overworld', region: '左肩',
        item: 'kubejs:massage_ball', itemName: '按摩球', outcome: 'MASSAGE_ROLL'}
    function roll(receipt, options = {}) {
        globals.global.bridgeFeedingFact({...base, receipt, drag: receipt, gameTick: tick, ...options})
    }
    const savedAlice = () => JSON.parse(saved.get('reimu/alice'))
    saved.set('reimu/alice', JSON.stringify({day: 0, affectionToday: 0, trustToday: 0, recentReceipts: ['legacy']}))
    load()
    roll('unrecognized', {player: 'anonymous'})
    assert.equal(saved.has('reimu/anonymous'), false)
    roll('roll-1')
    assert.deepEqual(delta(), [.375, .24, 12])
    roll('visual-refresh', {drag: 'roll-1', refreshPath: true})
    assert.equal(feedback.length, 1)

    tick = 23996
    globals.global.restRelationship.settle({...base, receipt: 'stroke-1', recognizedName: 'alice',
        region: '左肩膀', outcome: 'TOUCH_APPROPRIATE', tier: 1})
    assert.deepEqual(delta(), [.1884, .06, 4])
    tick = 24003
    roll('roll-2')
    assert.deepEqual(delta(), [.0943125, .06, 3])
    assert.deepEqual(stats('reimu', 'alice'), [.6577125, .36, 19])

    tick = 24010
    load()
    roll('roll-2')
    assert.equal(savedAlice().recentCare[0][1], 24003)
    roll('roll-3')
    assert.deepEqual(stats('reimu', 'alice'), [.6577125, .36, 19])
    assert.equal(feedback.length, 3)
    assert.equal(perceptions.at(-1).payload.region, '左肩')
    assert.equal(urges.at(-1)[0], 'itemUse')
    assert.deepEqual(savedAlice().recentCare, [['左肩', 24010, 3]])

    roll('other-shoulder', {region: '右肩'})
    roll('other-player', {player: 'bob'})
    roll('other-npc', {npc: 'sanae'})
    assert.deepEqual(feedback.slice(-3).map(packet => packet.changes.map(rounded)), [[.3777, .24, 12], [.375, .24, 12], [.375, .24, 12]])
    assert.deepEqual(stats('reimu', 'alice'), [1.0354125, .6, 31])
    assert.deepEqual(stats('reimu', 'bob'), [.375, .24, 12])
    assert.deepEqual(stats('sanae', 'alice'), [.375, .24, 12])

    values.set(metricKey('reimu', 'advanced', 'rest:trust'), 50)
    roll('established', {player: 'advanced'})
    assert.deepEqual(delta(), [.75, .24, 12])
    const clean = {player: 'bob', region: 'rightLeg', item: 'minecraft:sponge', outcome: 'SPONGE_CLEAN'}
    roll('clean', clean)
    assert.deepEqual(delta(), [.2512, .18, 0])
    roll('clean', clean)
    assert.deepEqual(stats('reimu', 'bob'), [.6262, .42, 12])

    tick = 24409
    roll('too-soon')
    assert.deepEqual(stats('reimu', 'alice'), [1.0354125, .6, 31])
    tick = 24809
    roll('rested')
    assert.deepEqual(delta(), [.3795, .24, 12])
    assert.deepEqual(savedAlice().recentCare, [['左肩', 24809, 1]])
    globals.global.restRelationship.settle({...base, receipt: 'rough', recognizedName: 'alice',
        region: '左肩膀', outcome: 'TOUCH_GROOMING', careOutcome: 'HELPFUL_BUT_ROUGH'})
    assert.deepEqual(delta(), [.19065, 0, -5])
    globals.global.restRelationship.settle({...base, receipt: 'boundary', recognizedName: 'alice', outcome: 'BOUNDARY_VIOLATION'})
    assert.deepEqual(signals, [['reimu', 'alice', 'boundary_violation']])
    assert.deepEqual(stats('reimu', 'alice'), [0, 0, -2])
})

test('floating relation icons draw only signs or sneak values', () => {
    let read, draw, logout, now = 0
    let sneaking = false, holdingShift = false
    const labels = [], icons = [], colors = [], fills = []
    class BodyScreen {}
    class ResourceLocation { constructor(namespace, path) { this.path = path } }
    const mc = {player:{isShiftKeyDown:() => sneaking}, level:{}, options:{hideGui:false},
        font:{width:text => text.length*5}}
    const classes = {Minecraft:{getInstance: () => mc}, ResourceLocation,
        Screen:{hasShiftDown:() => holdingShift}, BodyInteractionScreen:BodyScreen}
    run('client_scripts/cchat_relation_feedback.js', {
        Java: {loadClass: name => classes[name.split('.').at(-1)]},
        Platform: {isLoaded: id => id === 'mmdskin'},
        Text: {of: text => ({text})},
        Date: {now: () => now},
        ClientEvents: {paintScreen: callback => { draw = callback }, loggedOut: callback => { logout = callback }},
        NetworkEvents: {dataReceived(channel, callback) {
            assert.equal(channel, 'rest:relation_feedback')
            read = callback
        }}
    })
    const receive = (changes, mood, npc='reimu') => read({data:{getString: () =>
        JSON.stringify({npc,name:npc,changes,mood})}})
    const paint = (screen=null) => {
        labels.length = icons.length = colors.length = fills.length = 0
        draw({screen, width:320, height:200,
            text(component,x,y,color) { labels.push(component.text); colors.push(color & 0xffffff) },
            graphics:{
                fill(x,y,right,bottom,color) {
                    const w = right-x, h = bottom-y
                    assert.ok((w === 5 && h === 1) || (w === 1 && h === 5), 'Only sign strokes may use fill')
                    fills.push({w,h,color:color & 0xffffff})
                },
                setColor() {},
                blit(texture) { icons.push(texture.path.split('/').at(-1)) }
            }
        })
    }
    paint()
    assert.deepEqual(labels, [])
    receive([2,1.5,15],15)
    now = 140
    paint()
    assert.deepEqual(labels, [])
    assert.equal(fills.filter(rect => rect.w === 1 && rect.h === 5 && rect.color === 0xa3e3aa).length,3)
    assert.deepEqual(icons, ['affection_4.png','trust_4.png','mood_relaxed.png'])
    sneaking = true
    paint()
    assert.deepEqual(labels, ['+2','+1.5','+15'])
    assert.deepEqual(fills, [])
    receive([-.5,0,-20],-5)
    sneaking = false
    paint()
    assert.deepEqual(labels, [])
    assert.equal(fills.filter(rect => rect.w === 5 && rect.h === 1 && rect.color === 0xff9a91).length,1)
    assert.equal(fills.filter(rect => rect.w === 1 && rect.h === 5 && rect.color === 0xff9a91).length,0)
    holdingShift = true
    paint()
    assert.deepEqual(labels, [])
    paint(new BodyScreen())
    assert.deepEqual(labels, ['+1.5','+1.5','-5'])
    assert.equal(icons.at(-1),'mood_wary.png')
    assert.equal(colors.at(-1),0xff9a91)
    mc.options.hideGui = true
    paint()
    assert.deepEqual(labels, [])
    mc.options.hideGui = false
    now += 2600
    paint()
    assert.deepEqual(labels, [])
    receive([0,2,0],0,'sanae')
    now += 150
    sneaking = true
    paint()
    assert.deepEqual(labels, ['+2'])
    logout()
    paint()
    assert.deepEqual(icons, [])
})
