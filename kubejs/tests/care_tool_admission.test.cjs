const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {test} = require('node:test')
const vm = require('node:vm')

const {read} = require('./pack_files.cjs')
const id = n => '71790000-0000-4000-8000-' + String(n).padStart(12, '0')
const sponge = 'minecraft:sponge', ball = 'kubejs:massage_ball', needle = 'kubejs:sewing_needle'
const bandage = 'kubejs:bandage', cleaner = 'kubejs:cleaning_brush'
const accept = {allow: true, classification: 'APPROPRIATE', stop: false}

function game(item, config = JSON.parse(read('config/care_tool_thresholds.json'))) {
    const requests = [], reads = [], replies = [], notices = [], receivers = {}, unload = [], ticks = []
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
        isInvisible() { return !!this.hidden }, displayClientMessage: text => notices.push(text),
        sendData: (channel, {json}) => {
            const packet = JSON.parse(json)
            if (channel === 'rest:body_contact')
                (packet.status === 'tool_feedback' ? notices : replies).push(packet)
        }}
    const server = {tickCount: 100, playerList: {getPlayer: () => player}}
    server.getPlayerList = () => server.playerList
    const global = {
        restSurfaceBrush: {matches: id => id === cleaner, mode: player => ({id: player.brushMode || 'clean'})},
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
            registerServerHeldPoseGuard() {}, unregisterServerHeldPoseGuard() {},
            interrupt() {}, register() {}, unregister() {}, unregisterServerContactGuard() {}
        }
    }
    const ok = {isSuccess: () => true}
    const context = vm.createContext({global, Utils: {server}, Text: {of: String},
        console: {info() {}, warn() {}, error() {}},
        JsonIO: {readString: file => file.endsWith('care_tool_thresholds.json') ?
            JSON.stringify(config) : read(file.slice('kubejs/'.length)), read: () => null},
        Java: {loadClass: name => classes[name.split('.').pop()]},
        ServerEvents: {tick: fn => ticks.push(fn)}, PlayerEvents: {loggedOut() {}, loggedIn() {}},
        NetworkEvents: {dataReceived(channel, fn) { receivers[channel] = fn }}, CreatureChatEvents: {
            registerCustomInteraction: () => ok, registerPerceptionProducer: () => ok,
            beginPlayerObservation: () => ({recognizedName: () => 'Tester'}),
            onScriptUnload: fn => unload.push(fn)
        }
    })
    for (const script of ['cchat/actions/bridge_care_tools.js', 'touch_dialogue_focus.js']) {
        vm.runInContext(read('server_scripts/' + script), context, {filename: script})
    }
    function send(op, target = npc) {
        receivers['rest:body_contact']({player, data: {getString: field => ({op, screen, target: target.uuid, attempt: '1'})[field]}})
    }
    const gate = global.restCareTools
    return {global, npc, other, player, requests, reads, notices, replies, send, classes, context, server, level, receivers,
        open(target, op = 'open') { screen = id(++serial); send(op, target) },
        fingers: () => guard(player.uuid, npc.uuid),
        advance(count) {
            for (let i = 0; i < count; i++) {
                server.tickCount++
                if (i % 10 === 0) send('keep')
                ticks.forEach(fn => fn({server}))
            }
        },
        use(drag = {item}, target = npc) { return gate.contact(player, target, drag, server.tickCount) },
        unload() { unload.forEach(fn => fn()) }
    }
}

test('the normal hotkey requests the held tool and displays permission on a clear result', () => {
    const f = game(sponge)
    f.open()
    assert.deepEqual(f.replies.map(r => [r.status, r.feedback]), [
        ['pending', '你请求用海绵擦拭。'], ['tools', '对方默许你用海绵擦拭。']
    ])
    assert.equal(f.requests.length, 0)
    assert.equal(f.fingers(), false)
    assert.equal(f.use(), true)
    assert.equal(f.use({item: 'minecraft:wet_sponge'}), true)
    assert.equal(f.use({item: ball}), false)
    assert.match(f.notices.at(-1).feedback, /至少需要 4 好感/)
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

test('a borderline massage waits before opening and approval lasts through the same visit', () => {
    const f = game(ball)
    f.npc.stats = {affection: 10, trust: 0, mood: 13}
    f.open()
    assert.equal(f.replies.at(-1).status, 'pending')
    assert.match(f.replies.at(-1).feedback, /请求用按摩球按摩/)
    const drag = {item: ball}
    for (let i = 0; i < 5; i++) assert.equal(f.use(drag), false)
    assert.equal(f.requests.length, 1)
    const massage = f.requests[0]
    assert.deepEqual([massage.mob, massage.person, massage.kind, massage.tool, massage.anonymous],
        [f.npc, f.player, 'tool_request', 'massage', false])
    massage.complete(accept)
    f.advance(4)
    assert.equal(f.replies.at(-1).status, 'tools')
    assert.match(f.replies.at(-1).feedback, /默许你用按摩球按摩/)
    f.npc.body.visibility = 'unseen'
    assert.equal(f.use(drag), true)
    f.advance(200)
    assert.equal(f.use({item: ball}), true)
    assert.equal(f.requests.length, 1)
    f.npc.stats.mood = -20
    assert.equal(f.use(drag), false)
    assert.match(f.notices.at(-1).feedback, /至少需要 4 好感、-8 气氛/)
    f.npc.stats.mood = 13
    assert.equal(f.use(drag), false)
    assert.match(f.notices.at(-1).feedback, /先让对方看见/)
    f.npc.body.visibility = 'seen'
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

test('bandage and cleaning brush use dedicated tool-request permissions', () => {
    for (const [item, expectedTool] of [[bandage, 'bandage'], [cleaner, 'cleaning']]) {
        const f = game(item)
        f.npc.stats = {affection: 0, trust: 0, mood: -12}
        f.open()
        assert.equal(f.requests.length, 1)
        assert.equal(f.requests[0].kind, 'tool_request')
        assert.equal(f.requests[0].tool, expectedTool)
        f.requests[0].complete(accept)
        f.advance(4)
        assert.equal(f.use(), true)
    }
})

test('graffiti uses its own consent threshold and waits while the NPC is beaten or asleep; care tools do not', () => {
    const config = JSON.parse(read('config/care_tool_thresholds.json'))
    assert.deepEqual(config.graffiti, {
        refuseBelow: {affection: 0, mood: -28},
        allowAt: {affection: 0, mood: -8}
    })
    const f = game(cleaner, config)
    f.player.brushMode = 'paint'
    f.global.restCareToolVisit = () => 'approved'
    assert.equal(f.use(), true)
    // Out cold she cannot agree to being painted on: refused, with one noted attempt per spell.
    const noted = []
    f.global.restLucidityViolation = (npc, player, kind) => { noted.push(kind); return true }
    const painting = {item: cleaner}
    f.npc.body.beaten = true
    assert.equal(f.use(painting), false)
    f.npc.body.beaten = false
    f.npc.body.impaired = true
    assert.equal(f.use(painting), false)
    assert.deepEqual(noted, ['graffiti'], 'noted once per drag (the lucidity runtime keeps it once per spell)')
    // The same brush cleaning, a bandage or a cold compress still helps her.
    f.player.brushMode = 'clean'
    assert.equal(f.use(), true)
    assert.equal(f.use({item: bandage}), true)
    assert.equal(f.use({item: ball}), false, 'a massage waits until she is lucid')
    assert.equal(f.requests.length, 0)
})

test('changing a surface brush from cleaning to paint rechecks the graffiti permission', () => {
    const f = game(cleaner)
    f.npc.stats.mood = -12
    f.open()
    assert.equal(f.requests[0].tool, 'cleaning')
    f.requests[0].complete(accept)
    f.advance(4)
    assert.equal(f.use(), true)
    f.player.brushMode = 'paint'
    assert.equal(f.use(), false)
    assert.equal(f.requests[1].tool, 'graffiti')
})

test('ordinary touch still asks in front and behind with no care tool equipped', () => {
    for (const visibility of ['seen', 'unseen']) {
        const f = game('minecraft:air')
        f.npc.body.visibility = visibility
        f.open()
        assert.equal(f.replies.at(-1).status, 'pending')
        assert.equal(f.requests[0].kind, 'request')
        assert.equal(f.fingers(), false)
        f.requests[0].complete(accept)
        assert.equal(f.replies.at(-1).status, 'allowed')
        assert.equal(f.fingers(), true)
    }
})

test('a rear request waits for recognition and changing the tool prevents a stale opening', () => {
    const f = game(ball)
    f.npc.body.visibility = 'unseen'
    f.npc.stats = {affection: 10, trust: 0, mood: 13}
    f.open()
    f.advance(4)
    assert.equal(f.replies.at(-1).status, 'pending')
    assert.equal(f.requests.length, 0)
    assert.equal(f.reads.length, 0)
    f.npc.body.visibility = 'seen'
    f.advance(4)
    assert.equal(f.requests.length, 1)
    f.player.mainHandItem = {id: needle}
    f.requests[0].complete(accept)
    f.advance(4)
    assert.equal(f.replies.at(-1).status, 'unavailable')
    assert.match(f.replies.at(-1).feedback, /换了工具/)
    assert.equal(f.use({item: ball}), false)
})

test('a timed-out tool request closes without a second JEV submission or a late grant', () => {
    const f = game(ball)
    f.npc.stats = {affection: 10, trust: 0, mood: 13}
    f.open()
    f.advance(200)
    assert.equal(f.replies.at(-1).status, 'unavailable')
    assert.match(f.replies.at(-1).feedback, /没有及时回应/)
    assert.equal(f.requests.length, 1)
    f.requests[0].complete(accept)
    f.advance(4)
    assert.equal(f.replies.at(-1).status, 'unavailable')
    assert.equal(f.use(), false)
})

test('anonymous sponge use can start without consent and stops after a spoken boundary', () => {
    const f = game(sponge)
    f.player.hidden = true
    f.open()
    assert.equal(f.replies.at(-1).status, 'tools')
    assert.doesNotMatch(f.replies.at(-1).feedback, /默许/)
    assert.equal(f.use(), true)
    assert.equal(f.use({item: needle}), false)
    f.npc.body.sleeping = true
    assert.equal(f.use({item: needle}), true)
    assert.equal(f.use({item: bandage}), true)
    assert.equal(f.use({item: cleaner}), true)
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
    assert.equal(f.replies.at(-1).status, 'denied')
    assert.match(f.replies.at(-1).feedback, /至少需要 4 好感/)
    assert.equal(f.use({item: ball}, f.other), false)
    f.player.mainHandItem.id = sponge
    f.open(f.other)
    assert.equal(f.use({item: sponge}, f.other), true)
    assert.equal(f.requests.length, 0)

    f.player.mainHandItem.id = ball
    f.npc.stats = {affection: 1, trust: 0, mood: 1}
    f.open()
    assert.equal(f.use(), false)
    f.requests[0].complete(null, 'timeout')
    f.advance(4)
    assert.equal(f.use(), true)

    delete config.npcs[id(1)]
    const reloaded = game(ball, config)
    reloaded.npc.stats = {affection: 2, trust: 0, mood: 10}
    reloaded.open()
    assert.equal(reloaded.use(), false)
    assert.equal(reloaded.requests.length, 0)
})

test('opening permission reaches the real drag and upper-back massage settlement', () => {
    const f = game(ball)
    const profiles = JSON.parse(read('config/massage_regions.json'))
    const [model, skin] = Object.entries(profiles.models)[0]
    const back = skin.regions.back
    const sent = [], facts = []
    class Vec {
        constructor(x, y, z) { this.values = [x, y, z] }
        x() { return this.values[0] }
        y() { return this.values[1] }
        z() { return this.values[2] }
        distanceToSqr() { return 1 }
    }
    Object.assign(f.classes, {Vec3: Vec, ClipContext: class {}, 'ClipContext$Block': {}, 'ClipContext$Fluid': {}, ParticleTypes: {},
        SoundEvents: {}, ItemStack: {isSameItemSameTags: (a, b) => a.id === b.id}})
    f.classes.ModelStateApi.getState = () => ({modelId: () => model})
    f.classes.BodyInteractionApi.entityReach = () => 3
    Object.assign(f.level, {dimension: 'minecraft:overworld', clip: () => ({getType: () => 'MISS'}),
        playSound() {}, sendParticles() {}})
    Object.assign(f.npc, {isSleeping: () => false, isPassenger: () => false,
        getSoundSource: () => 'neutral', getBoundingBox: () => ({inflate: () => ({contains: () => true})})})
    const originalSend = f.player.sendData
    const held = {id: ball, count: 1, isEdible: () => false, isEmpty: () => false, copyWithCount: () => held,
        getUseDuration: () => 0, getHoverName: () => ({getString: () => '按摩球'})}
    Object.assign(f.player, {inventory: {selected: 0}, mainHandItem: held, isUsingItem: () => false,
        getEyePosition: () => new Vec(0, 0, 0), sendData(channel, data) {
            if (channel.startsWith('rest:feeding_')) sent.push({channel, value: JSON.parse(data.json)})
            else originalSend(channel, data)
        }})
    f.server.players = [f.player]
    f.context.JsonIO.read = file => file.endsWith('feeding_mouths.json') ? {} : null
    f.global.bridgeFeedingFact = event => facts.push(event)
    for (const script of ['massage_contact.js', 'touch_tools.js'])
        vm.runInContext(read('server_scripts/cchat/actions/' + script), f.context, {filename: script})
    f.advance(1)
    const {epoch} = sent.find(p => p.channel === 'rest:feeding_offer').value
    let seq = -1
    function drag(phase, data = {}) {
        const m = {epoch, id: 1, seq: ++seq, slot: 0, phase, target: f.npc.uuid, ...data}
        f.receivers['rest:feeding_input']({server: f.server, player: f.player,
            data: {getString: () => JSON.stringify(m)}})
    }
    function roll() {
        for (let i = 0; i < 7; i++) {
            const dx = (i % 2) * .22
            const local = [back.offset[0] + dx, back.offset[1], back.offset[2]]
            const world = [dx * .09, 1, 0]
            f.advance(1)
            drag('sample', {model, folder: model, material: 2, materialName: back.material || skin.material || skin.materials[0],
                pmx: back.offset, world, massage: {zone: 'back', hit: local, local, world, radius: .15}})
        }
    }
    f.npc.stats = {affection: 10, trust: 0, mood: 13}
    f.open()
    drag('begin')
    roll()
    assert.equal(facts.length, 0)
    f.requests[0].complete(accept)
    f.advance(4)
    f.npc.body.visibility = 'unseen'
    roll()
    assert.deepEqual(facts.map(fact => [fact.outcome, fact.region]), [['MASSAGE_ROLL', back.label]])
    assert.equal(sent.filter(p => p.channel === 'rest:feeding_massage').length, 1)
    assert.equal(f.requests.length, 1)
})

test('the client shows the tool request, rejection and in-screen permission text', () => {
    const opened = [], notices = [], drawn = [], net = [], hooks = {}
    const global = {}
    class Screen {
        width = 400
        focusEntityId() { return id(1) }
        onClose() { mc.screen = null }
        static open(target) {
            assert.equal(global.bodyContactOpening(target), true)
            opened.push(target)
            mc.screen = new Screen()
            return true
        }
    }
    const mc = {player: {sendData: (channel, packet) => net.push(packet)}, screen: null,
        isWindowActive: () => true, gui: {setOverlayMessage: text => notices.push(text)}}
    const classes = {Minecraft: {getInstance: () => mc}, Screen: {hasShiftDown: () => false},
        BodyInteractionScreen: Screen, UUID: {randomUUID: () => id(7), fromString: value => value}}
    vm.runInNewContext(read('client_scripts/touch_dialogue_focus.js'), {global, Text: {of: String},
        Java: {loadClass: name => classes[name.split('.').pop()]},
        CreatureChatClient: {registerButtonPress: () => ({isSuccess: () => true})},
        ClientEvents: {tick() {}, loggedOut() {}, paintScreen: fn => { hooks.paint = fn }},
        NetworkEvents: {dataReceived: (channel, fn) => { hooks.receive = fn }}
    })
    function reply(status, feedback) {
        hooks.receive({data: {getString: () => JSON.stringify({screen: id(7), target: id(1), status, feedback})}})
    }
    assert.equal(global.bodyContactOpening(id(1)), false)
    assert.equal(net.at(-1).op, 'open')
    reply('pending', '你请求用按摩球按摩。')
    assert.equal(notices.at(-1), '你请求用按摩球按摩。')
    assert.equal(opened.length, 0)
    reply('denied', '对方暂时不愿让你用按摩球按摩。')
    assert.equal(notices.at(-1), '对方暂时不愿让你用按摩球按摩。')
    assert.equal(opened.length, 0)
    global.bodyContactOpening(id(1))
    reply('pending', '你请求用按摩球按摩。')
    reply('tools', '对方默许你用按摩球按摩。')
    const frame = {screen: mc.screen, graphics: {drawWordWrap: (font, text) => drawn.push(text)}}
    assert.deepEqual(opened, [id(1)])
    hooks.paint(frame)
    assert.deepEqual(drawn, ['对方默许你用按摩球按摩。'])
    reply('tool_feedback', '至少需要 4 好感、-8 气氛。')
    hooks.paint(frame)
    assert.equal(drawn.at(-1), '至少需要 4 好感、-8 气氛。')
})
