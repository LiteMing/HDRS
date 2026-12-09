const assert = require('node:assert/strict')
const {spawnSync} = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const {test} = require('node:test')
const vm = require('node:vm')

const root = path.resolve(__dirname, '../..')
const read = file => fs.readFileSync(path.join(root, 'kubejs', file), 'utf8')
const profiles = JSON.parse(read('config/feeding_mouths.json'))
const reimu = '博麗霊夢 ver3.00 · 触摸与战损'
const referenceReimu = '不思幻式灵梦r18改'
const yuyuko = '宝改-幽々子'
const sanae = '宝改-早苗'
const fields = ['x', 'y', 'z', 'width', 'height', 'depth']
const packet = message => ({data: {getString: () => JSON.stringify(message)}})

test('real PMX mouth measurements match the four profiles in flipped head-local coordinates', () => {
    const result = spawnSync(process.env.PYTHON || 'python3', ['-B', '-c', `
import json
import sys

sys.path.insert(0, 'kubejs/tests')
from surface_geometry import MODELS, ROOT, read_materials

measurements = {}
for name, (file, _, _) in MODELS.items():
    mouth = '口内' if name.startswith('宝改-') else '口'
    meshes, bones = read_materials(ROOT / '3d-skin/EntityPlayer' / name / file, {mouth, '顔'})
    index, head = next((i, pos) for i, (bone, pos, _) in enumerate(bones) if bone == '頭')
    local = [tuple(a - b for a, b in zip(pos, head)) for pos, _, _ in meshes[mouth]]
    front = max((p for p in local if abs(p[0]) < .02), key=lambda p: p[2])
    face = [tuple(a - b for a, b in zip(pos, head)) for pos, _, weights in meshes['顔']
            if any(bone == index and weight >= .5 for bone, weight in weights)]
    measurements[name] = dict(front=front, face=face, span=max(p[0] for p in local) - min(p[0] for p in local))
print(json.dumps(measurements))
`], {cwd: root, encoding: 'utf8', env: {...process.env, PYTHONIOENCODING: 'utf-8'}})
    assert.equal(result.status, 0, result.stderr || result.error)
    const measured = JSON.parse(result.stdout)
    for (const name of [reimu, referenceReimu, yuyuko, sanae]) {
        const p = profiles[name], {front, face, span} = measured[name]
        assert.equal(p.bone, '頭')
        assert.ok(Math.abs(p.x - front[0]) < .025, name)
        assert.ok(Math.abs(p.y - front[1]) < .035, name)
        assert.ok(Math.abs(p.z - front[2]) < .06, name)
        assert.ok(face.some(([x, y, z]) => Math.hypot(x - p.x, y - p.y, z - p.z) < .07), name)
        assert.ok(p.width >= span - .001, name)
        assert.ok(p.height > .5 && p.depth >= p.width - .061, name)
    }
    assert.ok(measured[reimu].front.every((value, i) => Math.abs(value - measured[referenceReimu].front[i]) < .001))
    assert.deepEqual(profiles[reimu], profiles[referenceReimu])
    const calibrated = Object.entries(profiles).filter(([name]) => !name.startsWith('$')).map(([, p]) => p)
    for (const field of fields) {
        const values = calibrated.map(p => p[field]).sort((a, b) => a - b)
        const middle = (values.length - 1) / 2
        assert.ok(Math.abs(profiles.$default[field] - (values[Math.floor(middle)] + values[Math.ceil(middle)]) / 2) < .00001, field)
    }
})

class Vec {
    constructor(x, y, z) { this.values = [x, y, z] }
    x() { return this.values[0] }
    y() { return this.values[1] }
    z() { return this.values[2] }
    distanceToSqr() { return 1 }
}

function client(config = profiles) {
    const sent = [], picks = [], tried = [], receivers = {}, global = {}
    const makeId = value => ({toString: () => value, equals: other => String(other) === value})
    const npc = {uuid: makeId('npc'), isSleeping: () => false, isRemoved: () => false}
    class Player { isSleeping() { return false } }
    const stack = {id: 'minecraft:apple', count: 1, isEmpty: () => false, isEdible: () => true, getUseDuration: () => 32}
    const player = Object.assign(new Player(), {uuid: makeId('self'), inventory: {selected: 0}, mainHandItem: stack,
        sendData: (_, data) => sent.push(JSON.parse(data.json))})
    class Body {
        width = 300
        height = 220
        focusEntityId() { return npc.uuid }
        cursorOnly() { return false }
        pickSurface(...args) {
            picks.push(args)
            assert.equal(args.length, 3)
            args[2]({entity: () => npc})
        }
    }
    const screen = new Body()
    const mc = {player, screen, level: {entitiesForRendering: () => ({iterator: () => ({
        hasNext: () => true, next: () => npc
    })})}}
    let tick, folder = 'other', matching = '頭'
    const matrix = {transformPosition: point => point, invert() { return this }}
    const classes = {
        Minecraft: {getInstance: () => mc}, BodyInteractionScreen: Body, Player, DragClient: {checkContainerUse() {}},
        Screen: {hasAltDown: () => false, hasShiftDown: () => false, hasControlDown: () => false},
        ModelMorphPreviewApi: {setOwned() {}, releaseOwned() {}},
        ModelCatalogEntry: {folderNameForId: model => model},
        NearbyMmdEntities: {resolveModelName: () => folder}, Vector3d: Vec, Stage: {AFTER_ENTITIES: 'after'},
        EntityBoneAttachmentApi: {findWorldTransform(entity, model, name) {
            tried.push(name)
            return {orElse: () => name === matching ? matrix : null}
        }}
    }
    vm.runInNewContext(read('client_scripts/touch_tools.js'), {global, console,
        Java: {loadClass: name => classes[name.split(/[.$]/).pop()]},
        Platform: {isLoaded: () => false}, ClientEvents: {tick: fn => { tick = fn }, loggedOut() {}},
        NetworkEvents: {dataReceived: (channel, fn) => { receivers[channel] = fn }}
    })
    receivers['rest:feeding_offer'](packet({epoch: 'test', profiles: config}))
    tick()
    const tool = global.restFeedingClient
    function drag(phase) {
        tool.contact({getAction: () => phase, getSession: () => 1, getStack: () => stack,
            getBlockHit: () => null, getSurface: () => null, getTick: () => 1,
            getProbe: () => ({position: () => new Vec(0, .1, 1), radius: () => 1})})
    }
    return {sent, picks, tried, npc, player, start: () => drag('START'),
        press: (x, y) => tool.press({getScreen: () => screen, getButton: () => 0, getMouseX: () => x, getMouseY: () => y}),
        guide(entity, model, bone = '頭') {
            matching = bone
            let receiver
            tool.guide({getSession: () => 1, getEntity: () => entity, getModelId: () => model,
                setBoneReceiver: (...args) => { receiver = args }})
            return receiver
        },
        sample(model, bone) {
            folder = model
            matching = bone
            drag('TICK')
            tool.world({getStage: () => ({equals: stage => stage === 'after'})})
        }}
}

function receiver(profile, name = profile.bone) {
    return [name, profile.x, profile.y, profile.z, 0, 0, -1, profile.width * 2.5]
}

test('client uses own model profiles and reserves both fallback keys', () => {
    const f = client()
    f.start()
    for (const [model, expected] of [[reimu, profiles[reimu]], ['constructor', profiles.$default],
        ['other', profiles.$default], ['$self', profiles.$default], ['$default', profiles.$default]]) {
        assert.deepEqual(f.guide(f.npc, model), receiver(expected))
    }
    assert.deepEqual(f.guide(f.player, reimu), receiver(profiles[reimu]))
    for (const model of ['other', '$self', '$default']) {
        assert.deepEqual(f.guide(f.player, model), receiver(profiles.$self))
    }
    assert.equal(f.guide(Object.create(Object.getPrototypeOf(f.player)), reimu), undefined)
})

for (const alias of ['Head', 'Bip001 Head', 'J_Bip_C_Head']) {
    test(`client uses the matched ${alias} transform for the guide and mouth contact`, () => {
        const f = client()
        f.start()
        assert.deepEqual(f.guide(f.npc, 'other', alias), receiver(profiles.$default, alias))
        assert.equal(f.tried[0], '頭')
        assert.equal(f.tried.at(-1), alias)
        assert.equal(new Set(f.tried).size, f.tried.length)
        f.sample('other', alias)
        assert.equal(f.sent.at(-1).phase, 'mouth')
        assert.deepEqual(f.sent.at(-1).local, fields.slice(0, 3).map(field => profiles.$default[field]))
    })
}

test('client skips mouth contact with no recognized head or no default profile', () => {
    for (const config of [profiles, {}]) {
        const f = client(config)
        f.start()
        assert.equal(f.guide(f.npc, 'other', null), undefined)
        f.sample('other', null)
        assert.equal(f.sent.some(message => message.phase === 'mouth'), false)
    }
})

test('client seating calls the bone-free overload and sends the surface entity', () => {
    const f = client()
    assert.equal(f.press(170, 179), true)
    assert.equal(f.press(50, 90), true)
    assert.deepEqual(f.picks[0].slice(0, 2), [50, 90])
    assert.equal(f.sent.at(-1).phase, 'seat')
    assert.equal(f.sent.at(-1).target, 'npc')
    assert.deepEqual(f.tried, [])
})

function serverDistance(config, folder, self, profile) {
    const sent = [], logs = [], receivers = {}
    class Living {
        constructor(id, type) {
            this.uuid = '71790000-0000-4000-8000-00000000000' + id
            this.type = type
        }
        isSleeping() { return false }
        getBoundingBox() { return {inflate: () => ({contains: () => true})} }
    }
    const held = {id: 'minecraft:apple', count: 1, isEmpty: () => false, isEdible: () => true,
        copyWithCount: () => held, getUseDuration: () => 32, getHoverName: () => ({getString: () => 'Apple'}),
        getFoodProperties: () => ({canAlwaysEat: () => false})}
    const player = Object.assign(new Living(1, 'minecraft:player'), {inventory: {selected: 0}, mainHandItem: held,
        isAlive: () => true, isUsingItem: () => false, isSpectator: () => false, canEat: () => true,
        getEyePosition: () => new Vec(0, 0, 0), sendData: (_, data) => sent.push(JSON.parse(data.json))})
    const npc = new Living(2, 'minecraft:villager')
    player.level = {getEntity: id => id === player.uuid ? player : npc, clip: () => ({getType: () => 'MISS'})}
    const server = {players: [], tickCount: 0}
    const classes = {UUID: {randomUUID: () => 'test', fromString: String}, LivingEntity: Living,
        BodyInteractionApi: {canReach: () => true, entityReach: () => 3}, Vec3: Vec, ClipContext: class {},
        Block: {}, Fluid: {}, ItemStack: {isSameItemSameTags: (a, b) => a === b}}
    vm.runInNewContext(read('server_scripts/cchat/actions/touch_tools.js'), {global: {},
        console: {info: message => logs.push(message)}, JsonIO: {read: () => config},
        Java: {loadClass: name => classes[name.split(/[.$]/).pop()]},
        PlayerEvents: {loggedIn() {}, loggedOut() {}}, ServerEvents: {tick() {}},
        NetworkEvents: {dataReceived: (channel, fn) => { receivers[channel] = fn }}
    })
    receivers['rest:feeding_hello']({player})
    const {epoch} = sent[0]
    const target = self ? player.uuid : npc.uuid
    function send(seq, phase, extra = {}) {
        receivers['rest:feeding_input']({server, player, ...packet({seq, phase, epoch, id: 1, slot: 0, target, ...extra})})
    }
    send(0, 'begin')
    send(1, 'mouth', {model: 'model', folder, local: [profile.x, profile.y, profile.z], mouthWorld: [0, 0, 0]})
    send(2, 'release')
    return logs.at(-1).split(' last=').at(-1)
}

test('server uses explicit, NPC and player profiles through the normal packet handler', () => {
    for (const [folder, self, p] of [
        [reimu, false, profiles[reimu]], [reimu, true, profiles[reimu]],
        ['constructor', false, profiles.$default], ['other', false, profiles.$default],
        ['other', true, profiles.$self], ['$self', false, profiles.$default],
        ['$self', true, profiles.$self], ['$default', false, profiles.$default], ['$default', true, profiles.$self]
    ]) assert.equal(serverDistance(profiles, folder, self, p), 'distance=0.00', `${folder}, self=${self}`)
    for (const self of [false, true]) {
        assert.equal(serverDistance({}, 'other', self, profiles.$default), 'no_mouth_profile')
    }
})
