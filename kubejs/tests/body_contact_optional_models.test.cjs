const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

const script = fs.readFileSync(path.join(__dirname, '../server_scripts/touch_dialogue_focus.js'), 'utf8')
const id = n => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
const ordinaryModel = '宝改-靈夢'
const optionalModel = '博麗霊夢 ver3.00 · 触摸与战损'

function setup() {
    class Mob {
        constructor(n, model) { this.uuid = id(n); this.model = model }
    }
    const ordinary = new Mob(1, ordinaryModel)
    const optional = new Mob(2, optionalModel)
    const entities = new Map([ordinary, optional].map(npc => [npc.uuid, npc]))
    const level = {getEntity: uuid => entities.get(uuid)}
    const player = n => ({
        uuid: id(n), level,
        statuses: [],
        sendData(channel, {json}) { this.statuses.push(JSON.parse(json)) }
    })
    const licensed = player(3)
    const standard = player(4)
    const players = new Map([licensed, standard].map(p => [p.uuid, p]))
    const server = {tickCount: 100, getPlayerList: () => ({getPlayer: uuid => players.get(uuid)})}
    const config = {[optionalModel]: [licensed.uuid]}
    const ok = {isSuccess: () => true}
    const classes = {
        UUID: {fromString: value => value}, LivingEntity: Mob, Mob,
        CreatureChatStudioService: {isPersonaEnabled: npc => entities.has(npc),
            resolveActivePersona: () => 'Reimu'},
        ModelStateApi: {getState: npc => ({modelId: () => npc.model})},
        BodyContactMovement: {activelyWalking: () => false},
        BodyInteractionApi: {registerServerContactGuard(owner, fn) { contactAllowed = fn },
            registerServerHeldPoseGuard() {}, unregisterServerHeldPoseGuard() {},
            canReach: () => true, register() {}}
    }
    let contactAllowed, buttonAction, buttonAvailable, receive
    const context = vm.createContext({
        Java: {loadClass: name => classes[name.split('.').pop()]},
        JsonIO: {read: () => config},
        Utils: {server},
        global: {restBodyContactBeaten: () => true},
        console: {info() {}},
        ServerEvents: {tick() {}},
        PlayerEvents: {loggedOut() {}},
        NetworkEvents: {dataReceived(channel, handler) { receive = handler }},
        CreatureChatEvents: {
            registerPerceptionProducer: () => ok,
            registerCustomInteraction(owner, label, handle, available) {
                buttonAction = handle
                buttonAvailable = available
                return ok
            },
            onScriptUnload() {}
        }
    })
    vm.runInContext(script, context)
    return {
        optional, ordinary, licensed, standard, config,
        displayed: (player, npc) => JSON.parse(buttonAvailable(JSON.stringify({playerId: player.uuid, npcId: npc.uuid}))),
        panel: (player, npc) => buttonAction(JSON.stringify({playerId: player.uuid, npcId: npc.uuid, input: id(10)})),
        packet: (player, npc, op, session = id(11)) =>
            receive({player, data: {getString: key => ({op, screen: session, target: npc.uuid})[key]}}),
        allowed: (player, npc) => contactAllowed(player.uuid, npc.uuid)
    }
}

test('ordinary Reimu keeps her entry for both players, and optional Reimu shares one authorization', () => {
    const f = setup()
    for (const player of [f.licensed, f.standard]) assert.equal(f.displayed(player, f.ordinary), true)
    assert.equal(f.displayed(f.licensed, f.optional), true)
    assert.equal(f.displayed(f.standard, f.optional), false)

    f.panel(f.standard, f.optional)
    f.packet(f.standard, f.optional, 'open')
    f.packet(f.standard, f.optional, 'open_stealth')
    assert.deepEqual(f.standard.statuses, [])
    assert.equal(f.allowed(f.standard, f.optional), false)
    f.panel(f.licensed, f.optional)
    assert.equal(f.licensed.statuses.at(-1).status, 'beaten')
    assert.equal(f.allowed(f.licensed, f.optional), false, 'licensed access still cannot touch a beaten NPC')

    f.config[optionalModel].length = 0
    assert.equal(f.displayed(f.licensed, f.optional), false)
    assert.equal(f.allowed(f.licensed, f.optional), false)
})

test('switching from A does not admit B for a player outside the list', () => {
    const f = setup()
    f.packet(f.standard, f.ordinary, 'open')
    assert.equal(f.standard.statuses.at(-1).status, 'beaten')
    assert.equal(f.allowed(f.standard, f.ordinary), false)
    f.packet(f.standard, f.optional, 'target')
    assert.equal(f.standard.statuses.length, 1)
    assert.equal(f.allowed(f.standard, f.optional), false)
    assert.equal(f.allowed(f.standard, f.ordinary), false)
})
