const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {test} = require('node:test')
const vm = require('node:vm')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const id = n => '71790000-0000-4000-8000-' + String(n).padStart(12, '0')
const sponge = 'minecraft:sponge', ball = 'kubejs:massage_ball', needle = 'kubejs:sewing_needle'
const accept = {allow: true, classification: 'APPROPRIATE', stop: false}

function game(item, config = JSON.parse(read('config/care_tool_thresholds.json'))) {
    const requests = [], reads = [], replies = [], hints = [], receivers = {}, unload = []
    let serial = 20, screen = id(10), guard
    const level = {getEntity: uuid => mobs.find(mob => mob.uuid === uuid), getTime: () => server.tickCount}
    class Mob {
        constructor(uuid) {
            this.uuid = uuid
            this.level = level
            this.body = {visibility: 'seen'}
            this.stats = {affection: 0, trust: 0, mood: 0}
        }
    }
    const npc = new Mob(id(1)), other = new Mob(id(2)), mobs = [npc, other]
    const player = {uuid: id(3), level, mainHandItem: {id: item}, isAlive: () => true, isSpectator: () => false,
        isInvisible() { return !!this.hidden }, displayClientMessage: text => hints.push(text),
        sendData: (channel, {json}) => replies.push(JSON.parse(json))}
    const server = {tickCount: 100, playerList: {getPlayer: () => player}}
    const global = {
        restBodyContactBeaten: mob => !!mob.beaten, bodyContactState: mob => mob.body,
        restRelationship: {read(mob, playerId, tick, persist) {
            assert.equal(playerId, player.uuid)
            assert.equal(tick, server.tickCount)
            assert.equal(persist, false)
            reads.push(mob.uuid)
            return mob.stats
        }},
        bodyContactDecision: (mob, person, kind, text, complete, anonymous, state) => {
            requests.push({mob, person, kind, text, complete, anonymous, tool: state?.tool})
        }
    }
    const classes = {
        UUID: {fromString: value => value, randomUUID: () => id(++serial)}, LivingEntity: Mob, Mob,
        CreatureChatStudioService: {isPersonaEnabled: () => true, resolveActivePersona: () => 'NPC'},
        AttentiveTalkGoal: {holdPosition: () => ({close() {}})},
        ModelStateApi: {getState: () => null}, BodyContactMovement: {activelyWalking: () => false}, BodyInteractionApi: {
            registerServerContactGuard(owner, callback) { guard = callback }, canReach: () => true,
            interrupt() {}, register() {}, unregister() {}, unregisterServerContactGuard() {}
        }
    }
    const ok = {isSuccess: () => true}
    const context = vm.createContext({global, Utils: {server}, Text: {of: String},
        console: {info() {}, warn() {}, error() {}},
        JsonIO: {readString: () => JSON.stringify(config), read: () => null},
        Java: {loadClass: name => classes[name.split('.').pop()]},
        ServerEvents: {tick() {}}, PlayerEvents: {loggedOut() {}},
        NetworkEvents: {dataReceived(channel, fn) { receivers[channel] = fn }}, CreatureChatEvents: {
            registerCustomInteraction: () => ok, registerPerceptionProducer: () => ok,
            beginPlayerObservation: () => ({recognizedName: () => 'Tester'}),
            onScriptUnload: fn => unload.push(fn)
        }
    })
    for (const script of ['cchat/actions/bridge_care_tools.js', 'f8_dialogue_focus.js']) {
        vm.runInContext(read('server_scripts/' + script), context, {filename: script})
    }
    function send(op, target = npc) {
        receivers['rest:body_contact']({player, data: {getString: field => ({op, screen, target: target.uuid, attempt: '1'})[field]}})
    }
    const gate = global.restCareTools
    return {global, npc, other, player, requests, reads, hints, replies, send,
        open(target) { screen = id(++serial); send('open', target) },
        fingers: () => guard(player.uuid, npc.uuid), advance(ticks) { server.tickCount += ticks },
        use(drag = {item}, target = npc) { return gate.contact(player, target, drag, server.tickCount) },
        unload() { unload.forEach(fn => fn()) }
    }
}

test('the normal hotkey opens a care visit and the three tools use their own clear thresholds', () => {
    const f = game(sponge)
    f.open()
    assert.equal(f.replies.at(-1).status, 'tools')
    assert.equal(f.requests.length, 0)
    assert.equal(f.fingers(), false)
    assert.equal(f.use(), true)
    assert.equal(f.use({item: 'minecraft:wet_sponge'}), true)
    assert.equal(f.use({item: ball}), false)
    assert.equal(f.use({item: needle}), false)
    f.npc.stats = {affection: 12, trust: 0, mood: 18}
    assert.equal(f.use({item: ball}), true)
    f.npc.stats = {affection: 20, trust: 0, mood: 22}
    assert.equal(f.use({item: needle}), true)
    f.npc.stats = {affection: 90, trust: 90, mood: -19}
    for (const item of [sponge, ball, needle]) assert.equal(f.use({item}), false)
    assert.equal(f.requests.length, 0)
    f.send('probe')
    assert.equal(f.requests.at(-1).kind, 'request')
    assert.equal(f.replies.at(-1).status, 'pending')
    f.requests.at(-1).complete(accept)
    assert.equal(f.fingers(), true)
})

test('near the boundary each tool asks JEV once and checks the live lower limit after the reply', () => {
    const f = game(ball)
    f.open()
    f.npc.stats = {affection: 10, trust: 0, mood: 13}
    const drag = {item: ball}
    for (let i = 0; i < 5; i++) assert.equal(f.use(drag), false)
    assert.equal(f.hints.length, 1)
    assert.equal(f.requests.length, 1)
    const massage = f.requests[0]
    assert.deepEqual([massage.mob, massage.person, massage.kind, massage.tool, massage.anonymous],
        [f.npc, f.player, 'tool_request', 'massage', false])
    massage.complete(accept)
    assert.equal(f.use(drag), true)
    assert.equal(f.use({item: ball}), true)
    assert.equal(f.requests.length, 1)
    assert.equal(f.use({item: needle}), false)
    const mending = f.requests[1]
    assert.equal(mending.tool, 'mending')
    f.npc.stats.mood = -20
    assert.equal(f.use({item: needle}), false)
    mending.complete(accept)
    f.npc.stats.mood = 13
    assert.equal(f.use({item: needle}), false)
    assert.equal(f.requests.length, 3)
    f.requests[2].complete({...accept, stop:true})
    assert.equal(f.use({item: needle}), false)
    assert.equal(f.requests.length, 3)
    assert.equal(f.use(drag, f.other), false)
    f.advance(200)
    assert.equal(f.use({item: ball}), false)
    assert.equal(f.requests.length, 4)
    f.requests[3].complete(null, 'timeout')
    assert.equal(f.use({item: ball}), true)
})

test('sponge stops in a tool-only visit and anonymous contacts never read the relationship', () => {
    const f = game(sponge)
    f.open()
    f.player.hidden = true
    assert.equal(f.use(), true)
    assert.equal(f.use({item: needle}), false)
    f.npc.body.sleeping = true
    assert.equal(f.use({item: needle}), true)
    assert.equal(f.use({item: ball}), false)
    assert.equal(f.reads.length, 0)
    assert.equal(f.requests.length, 0)
    assert.equal(f.global.restSpongeContact(f.player.uuid, f.npc.uuid, 1), true)
    assert.equal(f.global.bodyContactStopScope(f.npc.uuid, f.player.uuid), '')
    f.npc.body.sleeping = false
    f.player.hidden = false
    const actions = f.global.bodyContactSpongeSpeechActions(f.npc.uuid, f.player.uuid, {})
    assert.equal(actions.apply('EXIT_COOLDOWN'), true)
    assert.equal(actions.apply('EXIT_COOLDOWN'), false)
    assert.equal(f.use(), false)
    f.npc.beaten = true
    f.open()
    assert.equal(f.replies.at(-1).status, 'beaten')
    assert.equal(f.use({item: needle}), true)
    assert.equal(f.use({item: ball}, f.player), true)
    assert.equal(f.global.bodyContactStopScope(f.npc.uuid, f.player.uuid), '')
    f.unload()
    assert.equal(f.use(), false)
})

test('a character override applies only to its UUID and inherits the other tools', () => {
    const config = JSON.parse(read('config/care_tool_thresholds.json'))
    config.npcs = {[id(1)]: {massage: {
        refuseBelow: {affection: 0, mood: -10},
        allowAt: {affection: 2, mood: 10}
    }}}
    const f = game(ball, config)
    f.npc.stats = f.other.stats = {affection: 2, trust: 0, mood: 10}
    f.open()
    assert.equal(f.use(), true)
    assert.equal(f.use({item: sponge}), true)
    assert.equal(f.use({item: needle}), false)
    assert.equal(f.requests.length, 0)
    f.open(f.other)
    assert.equal(f.use({item: ball}, f.other), false)
    assert.equal(f.use({item: sponge}, f.other), true)
    assert.equal(f.requests.length, 0)

    f.open()
    f.npc.stats = {affection: 1, trust: 0, mood: 1}
    assert.equal(f.use(), false)
    f.requests[0].complete(null, 'timeout')
    assert.equal(f.use(), true)

    delete config.npcs[id(1)]
    const reloaded = game(ball, config)
    reloaded.open()
    reloaded.npc.stats = {affection: 2, trust: 0, mood: 10}
    assert.equal(reloaded.use(), false)
    assert.equal(reloaded.requests.length, 0)
})
