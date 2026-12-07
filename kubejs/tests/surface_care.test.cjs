const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {test} = require('node:test')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const config = JSON.parse(read('config/skin_care.json'))
const massage = JSON.parse(read('config/massage_regions.json'))
const [original, alternate, sanae, yuyuko] = Object.keys(config.models)
const zones = Object.keys(config.models[original].regions)
const dirtZones = model => Object.keys({...config.models[model].regions, ...config.models[model].garments})
const uuid = '137e872d-a64c-4bd2-9616-bb295085e6b2'
const player = {uuid: 'player'}
const dimension = 'minecraft:overworld'
const xyz = [0, 0, 0]
const log = {info() {}, log() {}, warn() {}}

function run(file, classes, extra) {
    vm.runInNewContext(read(file), {
        console: log,
        Java: {loadClass(name) {
            const key = name.split('.').pop()
            return classes[key] || {}
        }},
        JsonIO: {readString: file => read(file.replace(/^kubejs\//, ''))},
        ...extra,
    }, {filename: file})
}

function skinServer(saved, cfg = config) {
    let update, spawn
    const global = {restMassagePermitted: () => true}, snapshots = [], entities = []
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
                const skin = cfg.models[model], region = skin.regions[zone] || skin.garments[zone], rest = region.center.slice()
                rest[0] += offset
                global.restSkinCare.contact(player, npc, drag,
                    {phase: 'sample', model, rest, materialName: material || region.material || skin.material}, tick, gesture)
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

test('Reimu sponge routes all seven updated PMX garment materials to their own dirt zones', () => {
    const garments = {coat: '外褂', leftSleeve: '左袖', leftSleeveInset: '左袖·内侧',
        rightSleeve: '右袖', whiteHem: '白内裙', redHem: '红外裙', shoes: '靴'}
    const f = skinServer()
    const entity = f.addEntity({type: 'youkaishomecoming:shrine_maiden', model: alternate,
        record: {version: 2, model: alternate, seed: 22,
            dirt: Object.fromEntries(dirtZones(alternate).map(zone => [zone, .3]))}})
    f.tick(5)
    const dirt = {...entity.data().dirt}
    for (const [zone, material] of Object.entries(garments)) {
        const drag = {sponge: true, path: {}}
        entity.contact(drag, 6, alternate, zone, 0, undefined, material)
        entity.contact(drag, 7, alternate, zone, .2, undefined, material)
        dirt[zone] = .262
        assert.deepEqual(entity.data().dirt, dirt)
    }
})

test('sponge samples only wipe the current model, material and zone; a bath washes every zone', () => {
    let dirt = Object.fromEntries(dirtZones(original).map(zone => [zone, .3]))
    const f = skinServer({version: 2, model: original, seed: 22, dirt})
    const drag = {sponge: true, path: {}}
    f.tick(5)
    f.contact(drag, 6, original, 'chest')
    f.contact(drag, 7, original, 'back', .2)
    f.contact(drag, 8, original, 'back', .4, undefined, 'garment')
    f.contact(drag, 9, alternate, 'back', .4)
    f.contact(drag, 10, original, 'back', .4)
    assert.deepEqual(f.data().dirt, dirt)
    f.contact(drag, 11, original, 'back', .6)
    dirt.back = .262
    assert.deepEqual(f.data().dirt, dirt)
    f.contact(drag, 12, original, 'shoes')
    f.contact(drag, 13, original, 'shoes', .2)
    dirt.shoes = .262
    assert.deepEqual(f.data().dirt, dirt)
    f.bind(alternate)
    dirt = Object.fromEntries(dirtZones(alternate).map(zone => [zone, dirt[zone] || 0]))
    f.contact(drag, 14, alternate, 'back', .4)
    assert.deepEqual(f.data().dirt, dirt)
    f.contact(drag, 15, alternate, 'back', .5)
    dirt.back = .243
    assert.deepEqual(f.data().dirt, dirt)
    f.immerse(true)
    f.tick(20)
    f.tick(75)
    assert.deepEqual(f.data().dirt, dirt)
    for (const tick of [80, 100, 120, 140, 160, 180]) f.tick(tick)
    assert.deepEqual(f.data().dirt, Object.fromEntries(dirtZones(alternate).map(zone => [zone, 0])))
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
    f.bind(alternate)
    f.contact(drag, 5, alternate, 'leftArm', 0, {outcome: 'MASSAGE_ROLL', zone: 'leftHand'})
    assert.equal(f.snapshot().model, alternate)
    assert.deepEqual(Object.values(f.snapshot().marks).map(mark => mark.zone), ['leftArm'])
})

function skinClient() {
    class WeakEntityMap extends WeakMap {
        put(entity, value) { this.set(entity, value) }
        remove(entity) { this.delete(entity) }
    }
    let receive, operations = [], peak = 0
    const patches = new Map(), npc = {uuid}
    const overlay = {
        clear(entity, model, key) {
            operations.push('clear')
            patches.delete(model + '/' + key)
        },
        put(entity, model, key, material) {
            assert.equal(entity, npc)
            operations.push('put')
            patches.set(model + '/' + key, {key, material})
            peak = Math.max(peak, patches.size)
            assert.ok(patches.size <= 16, 'transient patch overflow')
            return true
        },
    }
    run('client_scripts/skin_care.js', {
        SurfaceOverlayApi: overlay, Minecraft: {getInstance: () => ({level: {dimension, getEntity: () => npc}})},
        WeakHashMap: WeakEntityMap,
    }, {NetworkEvents: {dataReceived(channel, fn) { receive = fn }}})
    function receiveState(state) {
        operations = []
        npc.uuid = state.target
        receive({data: {getString: () => JSON.stringify(state)}})
        assert.ok(operations.lastIndexOf('clear') < operations.indexOf('put') || !operations.includes('put'))
    }
    return {patches, receiveState, operations: () => operations, peak: () => peak}
}

test('client clears first and gives the newest heat patches the slots left by dirt', () => {
    const {patches, receiveState, operations, peak} = skinClient()
    function send(model, dirt, marks, tick) {
        receiveState({target: uuid, id: 17, dimension, model, seed: 3, dirt, marks, tick})
        if (model) assert.ok([...patches.values()].every(p => p.material === config.models[model].material))
    }
    const fullDirt = Object.fromEntries(zones.map(zone => [zone, .5]))
    const allMarks = Object.fromEntries(Array.from({length: 16}, (_, slot) => [
        slot, {serial: slot, zone: 'left', center: xyz, amount: .5, start: slot + 1},
    ]))
    const heatSlots = () => [...patches.values()].filter(p => p.key.includes('/mark/')).map(p => +p.key.split('/').pop())
    patches.set(alternate + '/rest:dirt/back', {key: 'rest:dirt/back', material: config.models[alternate].material})
    send(original, {}, allMarks, 25)
    assert.equal(patches.size, 16)
    send(original, fullDirt, allMarks, 26)
    assert.equal(patches.size, 16)
    assert.deepEqual(heatSlots().sort((a,b) => a - b), [12, 13, 14, 15])
    assert.equal(operations().filter(op => op === 'put').length, 12)
    const next = {...allMarks, 0: {...allMarks[0], serial: 16, start: 27}}
    send(original, fullDirt, next, 27)
    assert.deepEqual(heatSlots().sort((a,b) => a - b), [0, 13, 14, 15])
    send(original, {...fullDirt, chest: 0, abdomen: 0}, next, 28)
    assert.deepEqual(heatSlots().sort((a,b) => a - b), [0, 11, 12, 13, 14, 15])
    send(original, fullDirt, next, 177)
    assert.deepEqual(heatSlots(), [0])
    const newMarks = Object.fromEntries(Object.entries(allMarks).map(([slot, mark]) => [slot, {...mark, start: 178}]))
    send(alternate, fullDirt, newMarks, 178)
    assert.equal(patches.size, 16)
    assert.ok([...patches.keys()].every(key => key.startsWith(alternate+'/')))
    send(null, {}, {}, 180)
    assert.equal(patches.size, 0)
    assert.equal(peak(), 16)
})

test('only eligible bound NPCs enter the frequent update loop, including bindings assigned after spawn', () => {
    const cfg = structuredClone(config)
    cfg.models[sanae].entities = ['touhou_little_maid:maid']
    const f = skinServer(null, cfg)
    const maid = f.addEntity({type: 'touhou_little_maid:maid'})
    const ghost = f.addEntity({type: 'custom:ghost'})
    const pig = f.addEntity({type: 'minecraft:pig'})
    const wrongType = f.addEntity({type: 'custom:npc', model: sanae})
    const playerModel = f.addEntity({type: 'minecraft:player', model: yuyuko})
    const display = f.addEntity({type: 'minecraft:block_display', model: yuyuko, living: false})
    f.tick(0)
    const reads = pig.npc.stateReads
    maid.bind(sanae)
    ghost.bind(yuyuko)
    for (const tick of [5, 10, 15]) f.tick(tick)
    assert.equal(pig.npc.stateReads, reads)
    assert.equal(maid.data(), null)
    assert.equal(ghost.data(), null)
    f.tick(20)
    assert.equal(maid.data().model, sanae)
    assert.equal(ghost.data().model, yuyuko)
    assert.equal(pig.npc.stateReads, reads + 1)
    maid.move(1)
    ghost.move(1)
    pig.move(1)
    f.tick(40)
    assert.equal(maid.data().dirt.leftLeg,.00157)
    assert.equal(ghost.data().dirt.leftLeg,0)
    assert.equal(ghost.data().dirt.shoes,.00422)
    const sponge = {sponge: true, path: {}}
    for (const entity of [wrongType, pig, playerModel, display]) {
        entity.contact(sponge, 41, entity.npc.binding || sanae, 'chest')
        assert.equal(entity.data(), null)
        assert.equal(entity.snapshot(), undefined)
    }
    assert.equal(playerModel.npc.stateReads, 0)
    assert.equal(display.npc.stateReads, 0)
    ghost.bind(sanae)
    f.tick(45)
    assert.equal(ghost.snapshot().model, null)
    const untrackedReads = ghost.npc.stateReads
    f.tick(50)
    assert.equal(ghost.npc.stateReads, untrackedReads)
    maid.remove()
    const removedReads = maid.npc.stateReads
    f.tick(55)
    f.tick(60)
    assert.equal(maid.npc.stateReads, removedReads)
})

test('a late-bound NPC can be cleaned as soon as its first contact arrives', () => {
    const f = skinServer()
    f.tick(0)
    const record = {version: 2, model: yuyuko, seed: 22, dirt: {back: .3}}
    const ghost = f.addEntity({type: 'custom:ghost', record})
    ghost.bind(yuyuko)
    const sponge = {sponge: true, path: {}}
    ghost.contact(sponge, 1, yuyuko, 'back')
    ghost.contact(sponge, 2, yuyuko, 'back', .2)
    assert.equal(ghost.data().dirt.back, .262)
})

test('overlapping ellipsoids on separate materials keep independent sponge strokes', () => {
    const cfg = structuredClone(config)
    cfg.models[yuyuko].regions.waist.center = cfg.models[yuyuko].regions.back.center.slice()
    const f = skinServer(null, cfg)
    const record = {version: 2, model: yuyuko, seed: 22, dirt: {back: .3, waist: .3}}
    const ghost = f.addEntity({type: 'custom:ghost', model: yuyuko, record})
    const sponge = {sponge: true, path: {}}
    ghost.contact(sponge, 1, yuyuko, 'back')
    ghost.contact(sponge, 2, yuyuko, 'waist', .2)
    assert.equal(ghost.data().dirt.back, .3)
    assert.equal(ghost.data().dirt.waist, .3)
    ghost.contact(sponge, 3, yuyuko, 'waist', .4)
    assert.equal(ghost.data().dirt.back, .3)
    assert.equal(ghost.data().dirt.waist, .262)
    ghost.contact(sponge, 4, yuyuko, 'back')
    ghost.contact(sponge, 5, yuyuko, 'back', .2)
    assert.equal(ghost.data().dirt.back, .262)
    assert.equal(ghost.data().dirt.waist, .262)
})

test('new models wash, receive material-specific massage patches and clear old patches on model switches', () => {
    const f = skinServer()
    const fullDirt = Object.fromEntries(dirtZones(yuyuko).map(zone => [zone, zones.includes(zone) ? .1 : 0]))
    const ghost = f.addEntity({type: 'custom:ghost', model: yuyuko, record: {
        version: 2, model: yuyuko, seed: 22, dirt: fullDirt,
    }})
    const {patches, receiveState, peak} = skinClient()
    const massageGlobal = massageServer(yuyuko)
    f.tick(0)
    const sponge = {sponge: true, path: {}}
    ghost.contact(sponge, 1, yuyuko, 'back', 0, undefined, '肌2')
    ghost.contact(sponge, 2, yuyuko, 'back', .2, undefined, '肌2')
    assert.deepEqual(ghost.data().dirt, fullDirt)
    ghost.contact(sponge, 3, yuyuko, 'back')
    ghost.contact(sponge, 4, yuyuko, 'back', .2)
    ghost.contact(sponge, 5, yuyuko, 'waist')
    ghost.contact(sponge, 6, yuyuko, 'waist', .2)
    assert.deepEqual(ghost.data().dirt, {...fullDirt, back: .062, waist: .062})
    for (let i = 0; i < 8; i++) {
        const [zone, dirtZone] = i % 2 ? ['lowerBack', 'waist'] : ['back', 'back']
        const region = massage.models[yuyuko].regions[zone]
        const drag = {item: massage.ball, path: {}}
        const tick = i + 7, hit = region.offset
        const gesture = massageGlobal.restMassage.contact(player, ghost.npc, drag, {
            model: yuyuko, materialName: region.material, world: xyz,
            massage: {zone, hit, local: hit, before: hit.map((x, j) => x + .65 * region.normal[j]),
                world: xyz, beforeWorld: [.08, 0, 0], dt: 1, radius: .15},
        }, tick)
        assert.equal(gesture.outcome, 'ITEM_TAP')
        ghost.contact(drag, tick, yuyuko, dirtZone, 0, gesture)
        assert.equal(ghost.snapshot().marks[i].material, region.material)
    }
    receiveState(ghost.snapshot())
    assert.equal(patches.size, 16)
    for (const zone of zones) {
        assert.equal(patches.get(yuyuko + '/rest:dirt/' + zone).material, config.models[yuyuko].regions[zone].material)
    }
    assert.deepEqual([...patches.values()].filter(p => p.key.includes('/mark/')).map(p => [p.key, p.material]), [
        ['rest:massage/mark/7', '肌2'], ['rest:massage/mark/6', '肌1'],
        ['rest:massage/mark/5', '肌2'], ['rest:massage/mark/4', '肌1'],
    ])
    // The sample material remains authoritative when heat uses the radius of another named zone.
    ghost.contact({item: massage.ball, path: {}}, 15, yuyuko, 'waist', 0, {outcome: 'ITEM_TAP', zone: 'back'})
    receiveState(ghost.snapshot())
    assert.equal(ghost.snapshot().marks[8].zone, 'back')
    assert.equal(patches.get(yuyuko + '/rest:massage/mark/8').material, '肌2')
    ghost.immerse(true)
    f.tick(20)
    f.tick(80)
    assert.equal(ghost.data().dirt.chest, .045)
    assert.equal(ghost.data().dirt.waist, .007)
    ghost.immerse(false)
    ghost.bind(sanae)
    f.tick(85)
    receiveState(ghost.snapshot())
    assert.deepEqual(ghost.snapshot().marks, {})
    assert.equal(patches.size, 10)
    assert.ok([...patches.keys()].every(key => key.startsWith(sanae + '/')))
    ghost.contact(sponge, 86, sanae, 'leftLeg')
    ghost.contact(sponge, 87, sanae, 'leftLeg', .2)
    assert.equal(ghost.data().dirt.leftLeg, .007)
    ghost.contact({item: massage.ball, path: {}}, 88, sanae, 'chest', 0, {outcome: 'ITEM_TAP', zone: 'chest'})
    receiveState(ghost.snapshot())
    assert.equal(patches.get(sanae + '/rest:massage/mark/9').material, 'Body')
    ghost.immerse(true)
    f.tick(90)
    f.tick(150)
    receiveState(ghost.snapshot())
    assert.ok(Object.values(ghost.data().dirt).every(amount => amount === 0))
    assert.deepEqual([...patches.keys()], [sanae + '/rest:massage/mark/9'])
    assert.equal(peak(), 16)
})

function massageServer(model, cfg = massage) {
    const global = {restMassagePermitted: () => true}
    run('server_scripts/cchat/actions/massage_contact.js', {ModelStateApi: {getState: () => ({modelId: () => model})}},
        {global, JsonIO: {readString: () => JSON.stringify(cfg)}})
    return global
}

test('server classifies taps on all configured bones and rejects invalid geometry, materials, bindings and permission', () => {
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
            global.restMassagePermitted = () => false
            assert.equal(global.restMassage.contact(player, {uuid}, drag, m, 4), null)
            global.restMassagePermitted = () => true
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
