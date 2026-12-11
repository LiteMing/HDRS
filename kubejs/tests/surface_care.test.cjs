const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {test} = require('node:test')

const {read} = require('./pack_files.cjs')
const config = JSON.parse(read('config/skin_care.json'))
const massage = JSON.parse(read('config/massage_regions.json'))
// By name: a model whose data lives in its own folder is merged after the pack's models (pack_files.cjs).
// original / alternate: two models with their own skin layouts, for rebinding an NPC from one to the other.
const [original, alternate, sanae, yuyuko] = ['宝改-幽々子', '博麗霊夢 ver3.00 -整合包版本', '宝改-早苗', '宝改-幽々子']
for (const name of [alternate, sanae, yuyuko]) if (!config.models[name]) throw new Error('skin_care.json has no ' + name)
const zones = Object.keys(config.models[original].regions)
const dirtZones = model => Object.keys({...config.models[model].regions, ...config.models[model].garments})
const uuid = '137e872d-a64c-4bd2-9616-bb295085e6b2'
const player = {uuid: 'player'}
const dimension = 'minecraft:overworld'
const xyz = [0, 0, 0]
const log = {info() {}, log() {}, warn() {}}
let surfaceCalls = []

function run(file, classes, extra) {
    const surfaceCanvas = classes.SurfaceCanvasApi || {CHANNEL_DIRT:1,CHANNEL_BLOOD:2,CHANNEL_HEAT:4,CHANNEL_PAINT:16,
        BRUSH_SPONGE:4,depositAmbientDirt(...args) { surfaceCalls.push(['depositAmbientDirt',...args]) },
        setAmbientDirt(...args) { surfaceCalls.push(['setAmbientDirt',...args]) },
        clearChannels(...args) { surfaceCalls.push(['clearChannels',...args]) },
        stampHeat(...args) { surfaceCalls.push(['stampHeat',...args]) },channelCoverage() { return 0.1; },
        eraseMask(...args) { surfaceCalls.push(['eraseMask',...args]); return {hitAny:() => true,dirtCoverage:() => 0.04,removedDirt:() => 0.1}; }}
    vm.runInNewContext(read(file), {
        console: log,
        Java: {loadClass(name) {
            const key = name.split('.').pop()
            return key === 'SurfaceCanvasApi' ? surfaceCanvas : classes[key] || {}
        }},
        JsonIO: {readString: file => read(file.replace(/^kubejs\//, ''))},
        ...extra,
    }, {filename: file})
}

function skinServer(saved, cfg = config) {
    surfaceCalls = []
    let update, spawn
    const global = {}, snapshots = [], entities = []
    const viewer = {sendData(channel, {json}) {
        assert.equal(channel, 'rest:surface_care')
        snapshots.push(JSON.parse(json))
    }}
    const position = {below: () => position}
    class LivingEntity {}
    function addEntity({type, model, record, living = true}) {
        let x = 0, ground = 'minecraft:mud', immersed = false, removed = false
        let dirtData = record ? JSON.stringify(record) : ''
        const id = 17 + entities.length
        const npc = Object.assign(living ? new LivingEntity() : {}, {
            uuid: entities.length ? uuid.slice(0, -2) + id.toString(16).padStart(2, '0') : uuid,
            type, binding: model, weights: new Map(), stateReads: 0,
            level: {
                dimension,
                getChunkSource: () => ({chunkMap: {getPlayers: () => ({size: () => 1, get: () => viewer})}}),
                getBlockState: () => ({getFluidState: () => ({isSource: () => false}), getBlock: () => ground}),
            },
            getId: () => id, isRemoved: () => removed, isPassenger: () => false, onGround: () => true,
            getX: () => x, getY: () => 0, getZ: () => 0,
            chunkPosition: () => position, blockPosition: () => position, getOnPos: () => position,
            getFluidHeight: () => immersed ? 1 : 0,
            getPersistentData: () => ({getString: () => dirtData, putString(key, value) { dirtData = value }}),
        })
        entities.push(npc)
        spawn({entity: npc})
        return {
            npc,
            move(value) { x = value },
            bind(value) { npc.binding = value },
            ground(value) { ground = value },
            morph(name, weight) { npc.weights.set(name,weight) },
            immerse(value) { immersed = value },
            remove() { removed = true; entities.splice(entities.indexOf(npc), 1) },
            data: () => dirtData ? JSON.parse(dirtData) : null,
            snapshot: () => snapshots.filter(state => state.target === npc.uuid).at(-1),
            contact(drag, tick, model, zone, offset = 0, gesture, material) {
                const skin = cfg.models[model], region = skin && (skin.regions[zone] || skin.garments[zone])
                const rest = region ? region.center.slice() : [0,1,0]
                rest[0] += offset
                global.restSkinCare.contact(player, npc, drag,
                    {phase: 'sample', model, rest, materialName: material || region && region.material || skin && skin.material || 'any_material'}, tick, gesture)
            },
        }
    }
    run('server_scripts/cchat/actions/skin_care.js', {
        LivingEntity,
        ModelStateApi: {getState(npc) {
            npc.stateReads++
            return npc.binding && {modelId: () => npc.binding}
        }},
        BodyMorphTransitionApi: {getMorphWeights(npc) {
            return {getOrDefault: (name, value) => npc.weights.get(name) ?? value}
        }},
        ForgeMod: {WATER_TYPE: {get: () => ({})}},
        ForgeRegistries: {BLOCKS: {getKey: id => id}},
    }, {global, JsonIO: {readString: () => JSON.stringify(cfg)},
        ServerEvents: {tick: fn => { update = fn }}, EntityEvents: {spawned: fn => { spawn = fn }}})
    const first = addEntity({type: 'youkaishomecoming:shrine_maiden', model: original, record: saved})
    return {
        ...first, global, addEntity,
        surfaceCalls,
        tick(tickCount, nextX) {
            if (nextX !== undefined) first.move(nextX)
            update({server: {tickCount, getEntities: () => ({size: () => entities.length, get: i => entities[i]})}})
        },
    }
}

test('skin care preserves old skin dirt and adds separate garment zones across model bindings', () => {
    const saved = {left: .23, right: .15, back: .27, leftLeg: .51, rightLeg: .37}
    const f = skinServer({version: 1, model: original, seed: 22, dirt: saved})
    f.bind(alternate)
    f.tick(20)
    const expected = Object.fromEntries(dirtZones(alternate).map(zone => [zone, saved[zone] || 0]))
    assert.deepEqual(f.data(), {version: 2, model: alternate, seed: 22, dirt: expected})
    f.tick(40,1)
    assert.equal(f.data().dirt.left,saved.left)
    assert.equal(f.data().dirt.leftLeg,.51157)
    assert.equal(f.data().dirt.shoes,.00422)
    f.bind(original)
    f.tick(45)
    assert.equal(f.data().seed,22)
    assert.equal(f.data().dirt.leftLeg,.51157)
    f.bind(null)
    f.tick(50)
    assert.equal(f.snapshot().model,null)
    assert.deepEqual(f.snapshot().dirt,{})
    assert.equal(f.data().dirt.leftLeg,.51157)
})

test('mud favors outer material and only exposes a region after its covering morph changes', () => {
    const f = skinServer()
    f.bind(alternate)
    f.tick(20,0)
    for (let second=1; second<=60; second++) f.tick(20+20*second,second)
    let dirt = f.data().dirt
    assert.equal(dirt.chest,0)
    assert.equal(dirt.leftArm,0)
    assert.ok(dirt.shoes > .20 && dirt.shoes < .30)
    assert.ok(dirt.redHem > dirt.leftLeg)
    f.morph('隐藏·左袖',1)
    f.morph('隐藏·外褂',1)
    f.tick(1240,61)
    const exposed = f.data().dirt
    assert.ok(exposed.leftArm > 0 && exposed.chest > 0)
    assert.equal(exposed.rightArm,0)
    assert.equal(exposed.leftSleeve,dirt.leftSleeve)
    f.morph('隐藏·外褂',0)
    f.ground('minecraft:farmland')
    f.tick(1260,62)
    dirt = f.data().dirt
    assert.equal(dirt.chest,exposed.chest)
    assert.equal(dirt.leftArm,.00032)
})

test('massage heat prefers the gesture zone and falls back to the contacted skin for finer regions', () => {
    const f = skinServer()
    const drag = {item: massage.ball, path: {}}
    f.contact(drag, 1, original, 'waist', 0, {outcome: 'ITEM_TAP', zone: 'back'})
    assert.equal(f.snapshot().marks[0].zone, 'back')
    assert.equal(f.snapshot().marks[0].amount, .53)
    f.contact(drag, 2, original, 'waist', 0, {outcome: 'MASSAGE_ROLL', zone: 'hips'})
    assert.equal(f.snapshot().marks[1].zone, 'waist')
    assert.equal(f.snapshot().marks[1].amount, .68)
    f.contact(drag, 3, original, 'leftArm', 0, {outcome: 'MASSAGE_ROLL', zone: 'leftHand'}, 'garment')
    f.contact(drag, 4, original, 'chest', 0, {outcome: 'ITEM_CONTACT', zone: 'chest'})
    assert.equal(Object.keys(f.snapshot().marks).length, 2)
    assert.ok(f.surfaceCalls.some(call => call[0] === 'stampHeat'))
    f.bind(alternate)
    f.contact(drag, 5, alternate, 'leftArm', 0, {outcome: 'MASSAGE_ROLL', zone: 'leftHand'})
    assert.equal(f.snapshot().model, alternate)
    assert.deepEqual(Object.values(f.snapshot().marks).map(mark => mark.zone), ['leftArm'])
})

test('surface care rendering is owned by the unified server canvas API', () => {
    const source = read('server_scripts/cchat/actions/skin_care.js')
    assert.match(source, /com\.shiroha\.mmdskin\.api\.SurfaceCanvasApi/)
    assert.match(source, /Canvas\.depositAmbientDirt/)
    assert.match(source, /Canvas\.stampHeat/)
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'client_scripts/skin_care.js')), false)
})

test('unlisted bound models deposit ambient dirt and sponge samples form a continuous canvas stroke', () => {
    const f = skinServer()
    const ghost = f.addEntity({type: 'custom:ghost', model: 'unlisted:model'})
    f.tick(0)
    ghost.move(1)
    f.tick(20)
    assert.ok(f.surfaceCalls.some(call => call[0] === 'depositAmbientDirt' && call[2] === 'unlisted:model'))
    const drag = {sponge: true, path: {}}
    ghost.contact(drag, 21, 'unlisted:model', 'back', 0, undefined, 'any_material')
    ghost.contact(drag, 22, 'unlisted:model', 'back', .2, undefined, 'any_material')
    const strokes = f.surfaceCalls.filter(call => call[0] === 'eraseMask')
    assert.equal(strokes.length, 2)
    assert.equal(strokes[1][2], 'unlisted:model')
    assert.equal(strokes[1][3], 'any_material')
    assert.deepEqual(strokes[1].slice(6,9), strokes[0].slice(9,12))
})

test('massage marks stamp the unified heat channel on the sampled surface', () => {
    const f = skinServer()
    f.contact({item: massage.ball, path: {}}, 1, original, 'waist', 0, {outcome: 'ITEM_TAP', zone: 'back'})
    const heat = f.surfaceCalls.filter(call => call[0] === 'stampHeat')
    assert.equal(heat.length, 1)
    // The stamp lands on one of the model's skin materials (幽々子 has two).
    const skin = config.models[original]
    assert.ok((skin.materials || [skin.material]).includes(heat[0][3]), heat[0][3])
    assert.equal(heat[0][4], config.models[original].regions.back.center[0])
})
function massageServer(model, cfg = massage) {
    const global = {}
    run('server_scripts/cchat/actions/massage_contact.js', {ModelStateApi: {getState: () => ({modelId: () => model})}},
        {global, JsonIO: {readString: () => JSON.stringify(cfg)}})
    return global
}

test('server classifies taps on all configured bones and rejects invalid geometry, materials and bindings', () => {
    for (const model of Object.keys(config.models)) {
        const global = massageServer(model), skin = massage.models[model]
        for (const [zone, region] of Object.entries(skin.regions)) {
            const drag = {item: massage.ball, path: {}}
            const hit = region.offset, before = hit.map((x, i) => x + .65 * region.normal[i])
            const m = {model, materialName: region.material || skin.material, world: xyz, massage: {
                zone, hit, local: hit, before, world: xyz, beforeWorld: [.08, 0, 0], dt: 1, radius: .15,
            }}
            const tap = global.restMassage.contact(player, {uuid}, drag, m, 1)
            assert.equal(tap.outcome, 'ITEM_TAP', zone)
            assert.equal(tap.label, region.label)
            assert.equal(global.restMassage.contact(player, {uuid}, drag, m, 2), null)
            const rejected = [
                {...m, model: model === original ? alternate : original, materialName: config.models[model === original ? alternate : original].material},
                {...m, materialName: 'garment'},
                {...m, world: [NaN, 0, 0]},
                {...m, world: [1, 0, 0]},
                {...m, massage: {...m.massage, hit: [99, 99, 99]}},
            ]
            if (skin.materials) rejected.push({...m, materialName: skin.materials.find(name => name !== m.materialName)})
            for (const bad of rejected) {
                assert.equal(global.restMassage.contact(player, {uuid}, drag, bad, 3), null)
                assert.equal(drag.path.motion, null)
            }
        }
    }
})

test('a massage region without its own material accepts either configured skin material', () => {
    const cfg = structuredClone(massage)
    const region = cfg.models[yuyuko].regions.back
    delete region.material
    const global = massageServer(yuyuko, cfg)
    const hit = region.offset
    const sample = {model: yuyuko, world: xyz, massage: {
        zone: 'back', hit, local: hit, before: hit.map((x, i) => x + .65 * region.normal[i]),
        world: xyz, beforeWorld: [.08, 0, 0], dt: 1, radius: .15,
    }}
    for (const materialName of cfg.models[yuyuko].materials) {
        const drag = {item: massage.ball, path: {}}
        assert.equal(global.restMassage.contact(player, {uuid}, drag, {...sample, materialName}, 1).outcome, 'ITEM_TAP')
    }
})

test('server slow rolls use the neck override and the default travel for the back', () => {
    const skin = massage.models[alternate], global = massageServer(alternate)
    function roll(zone, dx, steps, stack = massage.ball) {
        const drag = {item: stack, path: {}}
        const r = skin.regions[zone], results = []
        for (let tick = 1; tick <= steps; tick++) {
            const offset = (tick % 2) * dx
            const world = [offset / 8, 0, 0]
            const local = [r.offset[0] + offset, r.offset[1], r.offset[2]]
            const m = {model: alternate, materialName: skin.material, world, massage: {
                zone, hit: local, local, world, radius: .1,
            }}
            const result = global.restMassage.contact(player, {uuid}, drag, m, tick)
            if (result) results.push([tick, result.outcome, result.continuation])
        }
        return results
    }
    assert.deepEqual(roll('neck', .13, 5), [[5, 'MASSAGE_ROLL', false]])
    assert.deepEqual(roll('back', .13, 5), [])
    assert.deepEqual(roll('back', .22, 14), [[5, 'MASSAGE_ROLL', false], [13, 'MASSAGE_ROLL', true]])
    assert.deepEqual(roll('back', .22, 14, 'minecraft:stick'), [])
    assert.deepEqual(roll('back', 0, 20), [])
})

class Point {
    constructor(a, b, c) { this.values = a instanceof Point ? a.values.slice() : [a, b, c] }
    x() { return this.values[0] }
    y() { return this.values[1] }
    z() { return this.values[2] }
    dot(other) { return this.values.reduce((sum, value, i) => sum + value * other.values[i], 0) }
    normalize() {
        const length = Math.hypot(...this.values)
        this.values = this.values.map(x => x / length)
        return this
    }
    distanceTo(other) { return Math.hypot(...this.values.map((x, i) => x - other.values[i])) }
    fma(scale, other) {
        this.values = this.values.map((x, i) => x + scale * other.values[i])
        return this
    }
    isFinite() { return this.values.every(Number.isFinite) }
}

class Translation {
    constructor(frame) { this.values = frame instanceof Translation ? frame.values.slice() : frame }
    invert() { this.values = this.values.map(x => -x); return this }
    transformPosition(point) { return point.fma(1, new Point(...this.values)) }
    transformDirection(point) { return point }
}

test('client uses animated bone coordinates, skin material, config color and facing for all massage guides and hits', () => {
    let activeModel = original
    const global = {}, marks = new Map(), guiLabels = new Map()
    const npc = {uuid, isSleeping: () => false}
    const mc = {screen: {width: 800, height: 600}}
    let bones
    class Projection {
        mul() { return this }
        transformProject() { return new Point(0, 0, 0) }
    }
    run('client_scripts/massage_surface.js', {
        Minecraft: {getInstance: () => mc},
        NearbyMmdEntities: {resolveModelName: () => activeModel},
        EntityBoneAttachmentApi: {findWorldTransform(entity, model, name) {
            assert.equal(entity, npc)
            assert.equal(model, activeModel)
            return {orElse: () => bones.get(name)}
        }},
        Vector3d: Point, Vector3f: Point, Matrix4d: Translation, Matrix4f: Projection,
    }, {global, Text: {of: text => text}})
    global.restMassageMarker = (effect, position, id, alpha, color) => {
        const marker = effect || {remove() { marks.delete(id) }}
        Object.assign(marker, {color, alpha, position})
        marks.set(id, marker)
        return marker
    }
    let t = 0
    function frame(cfg, camera, contact, material, ball = massage.ball) {
        const probe = new Point(...(contact || xyz))
        const hit = contact && {
            entityId: () => ({equals: id => id === uuid}), modelId: () => activeModel,
            materialName: () => material, worldPosition: () => new Point(probe),
        }
        const event = {
            getCamera: () => ({getPosition: () => new Point(...camera)}),
            getProjectionMatrix() {},
            getPoseStack: () => ({last: () => ({pose() {}})}),
        }
        t++
        return global.restMassageSurface.frame(event, {
            id: 'drag', item: ball, probeTick: t, sampled: t,
            probe: {position: () => probe, radius: () => .15},
        }, cfg, npc, hit, t, 155)
    }
    for (const [model, skin] of Object.entries(massage.models)) {
        activeModel = model
        bones = new Map([...new Set(Object.values(skin.regions).map(r => r.bone))]
            .map((bone, index) => [bone, new Translation([index * 15, 2, -3])]))
        for (const [zone, region] of Object.entries(skin.regions)) {
            const center = bones.get(region.bone).transformPosition(new Point(...region.offset)).values
            const camera = center.map((x, i) => x + 20 * region.normal[i])
            const result = frame(massage, camera, center, region.material || skin.material)
            assert.equal(result.zone, zone)
            assert.equal(global.restMassageSurface.label(), region.label)
            assert.equal(marks.get(zone).color, Number(region.color))
            guiLabels.clear()
            global.restMassageSurface.draw({drawWordWrap(font, label, x, y, width, color) { guiLabels.set(label, color) }})
            assert.equal(guiLabels.get(region.label) & 0xffffff, Number(region.color))
            assert.equal(frame(massage, camera, center, 'garment'), null)
            assert.equal(global.restMassageSurface.label(), '')
            if (skin.materials) {
                const other = skin.materials.find(name => name !== region.material)
                assert.notEqual(frame(massage, camera, center, other)?.zone, zone)
            }
        }
        const torso = bones.get('上半身2').values
        frame(massage, [torso[0], torso[1] + 1, torso[2] + 40])
        assert.ok(marks.has('chest') && marks.has('frontNeck') && !marks.has('back') && !marks.has('neck') && marks.has('left'))
        frame(massage, [torso[0], torso[1] + 1, torso[2] - 40])
        assert.ok(marks.has('back') && marks.has('neck') && !marks.has('chest') && !marks.has('frontNeck') && marks.has('right'))
        const chest = bones.get('上半身2').transformPosition(new Point(...skin.regions.chest.offset)).values
        assert.notEqual(frame(massage, [torso[0], torso[1], torso[2] - 40], chest, skin.regions.chest.material || skin.material)?.zone, 'chest')
        if (model === alternate) {
            const before = marks.get('left')
            assert.ok(before)
            const changed = {...massage, models: {...massage.models, [alternate]: {
                ...skin, regions: {...skin.regions, left: {...skin.regions.left, color: '0x123456'}},
            }}}
            frame(changed, [0, 2, 40])
            assert.equal(marks.get('left'), before)
            assert.equal(before.color, 0x123456)
            frame(changed, [0, 2, 40], null, null, 'minecraft:stick')
            assert.equal(marks.size, 0)
        }
    }
})

test('Photon recolors an existing marker and falls back when color is missing', () => {
    const global = {}, emitters = []
    class Value {
        constructor(...values) { this.values = values }
        set(...values) { this.values = values }
        setRadius() {}
    }
    class Emitter {
        constructor() {
            const methods = new Proxy({}, {get: () => () => {}})
            this.config = Object.assign(Object.create(methods), {
                shape: methods, emission: methods, physics: methods, material: methods,
                renderer: {setLayer() {}, setBloomEffect() {}, getCull: () => methods},
            })
        }
        setRGBAColor(tint) { this.color = tint.values.slice() }
        setLevel() {}
        transform() { return {position: pos => { this.pos = pos }} }
    }
    run('client_scripts/massage_photon.js', {
        ParticleEmitter: Emitter, 'ParticleConfig$Space': {Local: 1}, 'RendererSetting$Layer': {Translucent: 1},
        Vector3f: Value, Vector4f: Value, ResourceLocation: Value, Constant: Value, NumberFunction3: Value,
        Color: Value, Sphere: Value, TextureMaterial: Value,
        Minecraft: {getInstance: () => ({particleEngine: {add: emitter => emitters.push(emitter)}})},
    }, {global})
    const mark = global.restMassageMarker(null, new Point(1, 2, 3), 'neck', 255, '0xff8000')
    assert.deepEqual(mark.color, [1, 128/255, 0, 1])
    assert.equal(global.restMassageMarker(mark, new Point(4, 5, 6), 'neck', 128, 0x0000ff), mark)
    assert.deepEqual(mark.color, [0, 0, 1, 128/255])
    assert.deepEqual(mark.pos.values, [4, 5, 6])
    global.restMassageMarker(mark, new Point(4, 5, 6), 'neck', 255)
    assert.deepEqual(mark.color, [167/255, 222/255, 238/255, 1])
    assert.equal(emitters.length, 1)
})
