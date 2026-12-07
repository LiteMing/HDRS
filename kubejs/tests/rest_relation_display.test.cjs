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
    const textures = fs.readdirSync(path.join(root, 'assets/rest/textures/gui/relations'))
    assert.equal(textures.length, 13)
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
    tick()
    assert.ok(labels().includes('0 · 平常'))
    projection = null
    tick()
    assert.equal(labels().filter(text => text === '—').length, 4)
    mc.screen.widgets.find(widget => widget.click).click()
    assert.equal(mc.screen, parent)
    tick()
})
