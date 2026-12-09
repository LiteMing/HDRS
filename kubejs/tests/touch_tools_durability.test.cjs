const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const script = fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/touch_tools.js'), 'utf8');
const profileConfig = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/feeding_mouths.json'), 'utf8'));
const npcId = '71790000-0000-4000-8000-000000000002';

class Tag {
    constructor(values) { this.values = {...values}; }
    copy() { return new Tag(this.values); }
    remove(key) { delete this.values[key]; }
    isEmpty() { return Object.keys(this.values).length === 0; }
    equals(other) { return JSON.stringify(this.values) === JSON.stringify(other.values); }
}
class Living {}
class Vec {
    constructor(x, y, z) { Object.assign(this, {xValue:x, yValue:y, zValue:z}); }
    x() { return this.xValue; } y() { return this.yValue; } z() { return this.zValue; }
    distanceToSqr(other) { return (this.xValue-other.xValue)**2 + (this.yValue-other.yValue)**2 + (this.zValue-other.zValue)**2; }
}

function stack(id, values, damageable) {
    return {id, count:1, empty:false, values, isEmpty() { return this.empty; },
        isDamageableItem() { return damageable; }, getMaxDamage() { return damageable ? 100 : 0; },
        getTag() { return Object.keys(this.values).length ? new Tag(this.values) : null; },
        copyWithCount() { return stack(this.id, {...this.values}, damageable); },
        getHoverName() { return {getString: () => id}; }, getUseDuration: () => 0,
        isEdible: () => false};
}

function setup(item, tags, damageable = true) {
    const contacts = [], receivers = {}, tickHandlers = {};
    const held = stack(item, tags, damageable);
    const npc = Object.assign(Object.create(Living.prototype), {uuid:npcId, type:'minecraft:villager',
        isSleeping:() => false, getBoundingBox:() => ({inflate:() => ({contains:() => true})})});
    const player = Object.assign(Object.create(Living.prototype), {uuid:'71790000-0000-4000-8000-000000000001',
        type:'minecraft:player', username:'Tester', inventory:{selected:0}, mainHandItem:held,
        isAlive:() => true, isSpectator:() => false, isUsingItem:() => false,
        getEyePosition:() => new Vec(0,0,0), sendData() {}});
    const level = {dimension:'overworld', getEntity:id => String(id) === npcId ? npc : player,
        clip:() => ({getType:() => 'MISS'}), getTime:() => 1};
    player.level = level; npc.level = level;
    const tool = {id:'injury_care',exclusive:true,containerRefill:true,allowSleeping:true,
        canRefill() { return true; },refill() { return true; },onSample() { contacts.push(true); }};
    const global = {restSurfaceToolBus:{resolve:id => id === item ? tool : null}};
    const classes = {UUID:{randomUUID:() => 'drag-token', fromString:String}, LivingEntity:Living,
        BodyInteractionApi:{canReach:() => true, entityReach:() => 4}, Vec3:Vec,
        ClipContext:class {}, Block:{}, Fluid:{}, ParticleTypes:{}, SoundEvents:{},
        ItemParticleOption:class {}, ItemStack:{isSameItemSameTags(a,b) {
            return a.id === b.id && JSON.stringify(a.values) === JSON.stringify(b.values);
        }}, ForgeEventFactory:{}};
    vm.runInNewContext(script, {global, console:{info() {}, warn() {}, error() {}}, JsonIO:{read:() => profileConfig},
        Java:{loadClass:name => classes[name.split(/[.$]/).pop()]},
        NetworkEvents:{dataReceived:(channel, handler) => { receivers[channel] = handler; }},
        PlayerEvents:{loggedIn() {}, loggedOut() {}}, ServerEvents:{tick:handler => { tickHandlers.tick = handler; }}});
    const server = {tickCount:1, players:[player]};
    receivers['rest:feeding_hello']({player});
    const epoch = JSON.parse(player.sent || '{}').epoch || 'unknown';
    function input(seq, phase, extra = {}) {
        receivers['rest:feeding_input']({server, player, data:{getString:() => JSON.stringify({epoch:actualEpoch, id:1, seq, slot:0,
            phase, target:npcId, model:'model', materialName:'skin', material:0, rest:[0,0,0], pmx:[0,0,0], world:[0,0,0], ...extra})}});
    }
    let actualEpoch;
    // The hello offer exposes the generated epoch through sendData.
    player.sendData = (_channel, data) => { actualEpoch = JSON.parse(data.json).epoch; };
    receivers['rest:feeding_hello']({player});
    input(0, 'begin');
    return {contacts, held, player, server, tick:() => tickHandlers.tick({server}), input};
}

function assertContinues(f) {
    f.input(1, 'sample');
    assert.equal(f.contacts.length, 1);
    f.input(2, 'sample');
    assert.equal(f.contacts.length, 2);
}

test('damage 0 to 1 with a null tag keeps both sample and server-tick cleaning-brush drag paths alive', () => {
    const sample = setup('kubejs:cleaning_brush', {}, true);
    sample.held.values = {Damage:1};
    assertContinues(sample);
    const tick = setup('kubejs:cleaning_brush', {}, true);
    tick.held.values = {Damage:1};
    tick.tick();
    assertContinues(tick);
});

test('water rinse damage 1 to 0 keeps the cleaning-brush drag alive', () => {
    const f = setup('kubejs:cleaning_brush', {Damage:1}, true);
    f.held.values = {};
    assertContinues(f);
});

test('broken tools and non-Damage tag changes cancel the drag', () => {
    const broken = setup('kubejs:cleaning_brush', {}, true);
    broken.held.empty = true;
    broken.input(1, 'sample');
    assert.equal(broken.contacts.length, 0);

    const tagged = setup('minecraft:stick', {custom:1}, false);
    tagged.held.values = {custom:2};
    tagged.input(1, 'sample');
    assert.equal(tagged.contacts.length, 0);
});

test('brush work ends and F8 guidance align both brushes inward on the hovered surface', () => {
    const cleaningEnd = JSON.parse(fs.readFileSync(path.join(root,
        'kubejs/assets/kubejs/itemdrag/work_ends/cleaning_brush.json'), 'utf8'));
    const graffitiEnd = JSON.parse(fs.readFileSync(path.join(root,
        'kubejs/assets/kubejs/itemdrag/work_ends/graffiti_brush.json'), 'utf8'));
    assert.deepEqual(cleaningEnd, {tip: [8, 1, 8], base: [8, 14, 8]});
    assert.deepEqual(graffitiEnd, {tip: [8, 16, 8], base: [8, 1, 8]});

    function guideFor(item) {
        const receivers = {}, guides = [], eye = new Vec(0, 0, 0)
        const mc = {player: {inventory: {selected: 0}, sendData() {}}, gameRenderer: {
            getMainCamera: () => ({getPosition: () => eye})
        }}
        const descriptor = {id: item === 'kubejs:cleaning_brush' ? 'injury_care' : 'graffiti_brush',
            containerRefill: item === 'kubejs:cleaning_brush', needsProbe: true, match: id => id === item,
            onFrame() {}, onClear() {}}
        const classes = {DragClient: {checkContainerUse() {}}, Minecraft: {getInstance: () => mc},
            BodyInteractionScreen: class {}, ModelMorphPreviewApi: {releaseOwned() {}, setOwned() {}},
            Player: class {}, Screen: {hasAltDown: () => false, hasShiftDown: () => false, hasControlDown: () => false},
            EntityBoneAttachmentApi: {findWorldTransform() { return {orElse: () => null} }} ,
            NearbyMmdEntities: {}, ModelCatalogEntry: {folderNameForId: String}, Vector3d: class {},
            Stage: {AFTER_ENTITIES: 'after'}}
        const context = vm.createContext({global: {restSurfaceToolBusClient: {resolve: () => descriptor}}, console,
            Java: {loadClass: name => classes[name.split(/[.$]/).pop()]}, Platform: {isLoaded: () => false},
            ClientEvents: {loggedOut() {}, tick() {}},
            NetworkEvents: {dataReceived: (channel, fn) => { receivers[channel] = fn }}})
        vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/touch_tools.js'), 'utf8'), context)
        receivers['rest:feeding_offer']({data: {getString: () => JSON.stringify({epoch: 'test-epoch', containers: [],
            profiles: {}, mouthGrace: 5, mouthEdge: 1.2})}})
        context.global.restFeedingClient.contact({getAction: () => 'START', getSession: () => 21,
            getStack: () => ({id: item, isEmpty: () => false, isEdible: () => false,
                getUseDuration: () => 0, count: 1})})
        const surf = {worldPosition: () => new Vec(2, 3, 4)}
        context.global.restFeedingClient.guide({getSession: () => 21, getSurface: () => surf,
            setWorldReceiver: (...args) => guides.push(args)})
        return guides
    }
    for (const [item, bias] of [['kubejs:cleaning_brush', 0.35], ['kubejs:graffiti_brush', 0.15]]) {
        const calls = guideFor(item)
        assert.equal(calls.length, 1)
        const [x, y, z, nx, ny, nz, radius] = calls[0]
        assert.deepEqual([x, y, z, radius], [2, 3, 4, 0.95])
        const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
        assert.ok(Math.abs(length - 1) < 1e-9)
        assert.ok(Math.abs(ny - (3 - bias) / Math.sqrt(4 + (3 - bias) ** 2 + 16)) < 1e-9)
    }
});
