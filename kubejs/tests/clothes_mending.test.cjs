const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');
const {readPmx} = require('./battle_damage_pmx.cjs');

const root = path.resolve(__dirname, '../..');
const {read} = require('./pack_files.cjs');
// Cases written against the original wear rule (durabilityPerReference per reference damage, hole size from
// severity) pin it by dropping the optional wear block; realConfig keeps the shipped wear model.
const realConfig = JSON.parse(read('config/battle_damage.json'));
const config = JSON.parse(JSON.stringify(realConfig));
delete config.wear; delete config.exitHoles; delete config.blastSoot; delete config.tatter;
const [model] = Object.keys(config.models);
const {parts, materialNames} = config.models[model];
const needle = 'kubejs:sewing_needle';
const wishId = 'rest:npc_mend_clothes';
const action = 'server_scripts/cchat/actions/';
const wish = 'server_scripts/cchat/wishes/';
const clean = value => JSON.parse(JSON.stringify(value));
const near = (a, b) => assert.ok(a.every((n, i) => Math.abs(n - b[i]) < 1e-8), `${a} vs ${b}`);
const offset = (center, delta) => center.map((v, i) => v + delta[i]);
const packet = value => ({data: {getString: () => JSON.stringify(value)}});
const ok = {isSuccess: () => true};

function run(file, context) {
    vm.runInContext(read(file), context, {filename: file});
}

test('needle registers a modeled singleton with a fitted tip and a valid wool recipe', () => {
    const item = {};
    const builder = {
        displayName(name) { item.name = name; return this; },
        maxStackSize(size) { item.size = size; return this; },
        modelJson(json) { item.model = clean(json); return this; }
    };
    run('startup_scripts/sewing_kit.js', vm.createContext({StartupEvents: {
        registry(type, fn) {
            assert.equal(type, 'item');
            fn({create(id) { assert.equal('kubejs:' + id, needle); return builder; }});
        }
    }}));
    assert.equal(item.name, '裁缝针线');
    assert.equal(item.size, 1);
    const {elements, textures} = item.model;
    assert.ok(elements.length >= 5);
    for (const {from, to, faces} of elements) {
        assert.ok(from.every((n, i) => n >= 0 && n < to[i] && to[i] <= 16));
        assert.equal(Object.keys(faces).length, 6);
        assert.ok(Object.values(faces).every(face => textures[face.texture.slice(1)].startsWith('minecraft:block/')));
    }
    const end = JSON.parse(read('assets/kubejs/itemdrag/work_ends/sewing_needle.json'));
    assert.deepEqual(end.tip, [8, elements[0].from[1], 8]);
    assert.ok(end.base[1] > end.tip[1]);
    assert.deepEqual(JSON.parse(read('data/kubejs/recipes/sewing_needle.json')), {
        type: 'minecraft:crafting_shapeless', ingredients: [
            {item: 'minecraft:iron_nugget'}, {item: 'minecraft:string'}, {tag: 'minecraft:wool'}
        ], result: {item: needle}
    });
});

test('all mending anchors match installed PMX bone origins in MmdSkin rest coordinates', () => {
    for (const entry of Object.values(config.models)) {
        const pmx = readPmx(path.join(root, entry.pmx));
        for (const part of Object.values(entry.parts)) {
            if (part.label === '领巾') {
                assert.deepEqual(part.bone, part.weightedBones.filter(name => name.indexOf('スカーフ') === 0), part.label);
            }
            assert.deepEqual(part.boneRestPos, part.bone.map(name => {
                const matches = pmx.bones.filter(bone => bone.name === name);
                assert.equal(matches.length, 1, name);
                const [x, y, z] = matches[0].position;
                return [x, y, -z];
            }), part.label);
        }
    }
});

class Vec {
    constructor(x, y, z) { this.values = [x, y, z]; }
    x() { return this.values[0]; }
    y() { return this.values[1]; }
    z() { return this.values[2]; }
    distanceToSqr(other) { return this.values.reduce((sum, n, i) => sum + (n - other.values[i]) ** 2, 0); }
    isFinite() { return this.values.every(Number.isFinite); }
}
class Compound extends Map {
    copy() { return new Compound(this); }
    put(key, value) { this.set(key, value); }
    putLong(key, value) { this.put(key, value); }
    putDouble(key, value) { this.put(key, value); }
    putInt(key, value) { this.put(key, value); }
    putBoolean(key, value) { this.put(key, value); }
    putString(key, value) { this.put(key, value); }
    getCompound(key) { return this.get(key) || new Compound(); }
    getList(key) { return this.get(key) || new ListTag(); }
    getInt(key) { return this.get(key) || 0; }
    getLong(key) { return this.get(key) || 0; }
    getDouble(key) { return this.getInt(key); }
    getBoolean(key) { return !!this.get(key); }
    getString(key) { return this.get(key) || ''; }
    contains(key) { return this.has(key); }
    isEmpty() { return !this.size; }
    remove(key) { this.delete(key); }
}
class ListTag extends Array {
    add(value) { this.push(value); }
    size() { return this.length; }
    getDouble(i) { return this[i]; }
    getCompound(i) { return this[i]; }
}
class Living {}
// Server tools gate on the entity box, widened for sleeping NPCs; these fixtures accept every point.
const anyBox = {inflate: () => anyBox, expandTowards: () => anyBox, contains: () => true};
class Player extends Living {}

function game(damageConfig = config) {
    const outbox = [], fixtures = [], sounds = [], particles = [], unload = [];
    const hiddenMaterials = new WeakMap();
    const callbacks = {}, receives = {}, metrics = new Map(), extensions = new Map();
    let serial = 0, dragId = 0, seq, epoch, permit = true, hypnotized = false, blocked = false;
    const handlers = (...names) => Object.fromEntries(names.map(name => [name, fn => (callbacks[name] ||= []).push(fn)]));
    const surfaceTools = Object.create(null);
    const globals = {restSurfaceToolBus:{register(id,descriptor) { surfaceTools[id]=descriptor; },
        unregister(id) { delete surfaceTools[id]; },resolve(itemId) {
            return Object.keys(surfaceTools).map(id => surfaceTools[id]).find(tool => tool.match(itemId)) || null;
        }},restCareTools: {contact(person, target, drag) {
        assert.equal(person, player);
        assert.equal(target, npc);
        assert.equal(drag.item, needle);
        return permit || target.isSleeping() || hypnotized;
    }}, registerCchatScriptSubcommand() {}, restBattleDamageViewers: () => [player]};
    const server = {tickCount: 0, get players() { return [player]; }, persistentData: new Compound(),
        overworld: () => level, getAllLevels: () => [level],
        getPlayerList: () => ({getPlayer: id => id === player.uuid ? player : null}),
        getEntities: () => [npc, player], getPlayers: () => [player]};
    const level = {dimension: 'minecraft:overworld', server, getTime: () => 1800 + server.tickCount, dayTime: () => 1800,
        isClientSide: () => false, isRaining: () => false, getEntity: id => [npc, player].find(entity => entity.uuid === id),
        clip: () => ({getType: () => blocked ? 'BLOCK' : 'MISS'}), playSound: (...args) => sounds.push(args),
        sendParticles: (...args) => particles.push(args)};
    const stack = {id: needle, count: 1, isEmpty: () => false, isEdible: () => false, copyWithCount: () => stack,
        getHoverName: () => ({getString: () => '裁缝针线'}), getUseDuration: () => 0};
    function living(entity, id, type, boundModel) {
        const persistentData = new Compound();
        return Object.assign(entity, {uuid: '10000000-0000-4000-8000-00000000000' + id, type, level, model: boundModel,
            persistentData, weights: new Map(), getId: () => id, getUUID: () => entity.uuid, getPersistentData: () => persistentData,
            isRemoved: () => false, isAlive: () => true, isLiving: () => true, isSleeping: () => false, isSpectator: () => false,
            getX: () => 0, getY: () => 64, getZ: () => 0, getBbHeight: () => 1.8, distanceToSqr: () => 1,
            getEyePosition: () => new Vec(0, 65, 1), getBoundingBox: () => anyBox,
            getSoundSource: () => 'player', sendData: (channel, {json}) => outbox.push({channel, value: JSON.parse(json)})});
    }
    const npc = living(new Living(), 1, 'youkaishomecoming:shrine_maiden', model);
    const player = Object.assign(living(new Player(), 2, 'minecraft:player', model), {
        inventory: {selected: 0}, mainHandItem: stack, isUsingItem: () => false, displayClientMessage() {}
    });
    const classes = {
        KubeJS: {getStartupScriptManager: () => ({firstLoad: false})},
        UUID: {randomUUID: () => 'id-' + ++serial, fromString: id => id},
        LivingEntity: Living, ServerPlayer: Player, Vec3: Vec, ClipContext: class {}, Block: {}, Fluid: {},
        ChatDataManager: {getServerInstance: () => ({entityChatDataMap: new Map()})},
        ItemStack: {isSameItemSameTags: (a, b) => a.id === b.id},
        BodyInteractionApi: {canReach: () => true, entityReach: () => 4},
        ModelStateApi: {getState: e => ({modelId: () => e.model})},
        SurfaceCanvasApi: {CHANNEL_BLOOD:2,CHANNEL_DIRT:1,CHANNEL_PAINT:16,BRUSH_DRIP:2,BRUSH_SPONGE:4,
            DECAL_CUT:1,DECAL_BRUISE:2,DECAL_BURN:3,DECAL_PUNCTURE:4,DECAL_BANDAGE:5,
            setDecalsJson() {},stampMask() {},clearChannels() {},channelCoverage() { return 0; }},
        BodyMorphTransitionApi: {
            register() {}, unregister() {},
            getMorphWeights: e => e.weights,
            getHiddenMaterials: e => hiddenMaterials.get(e) || new Set(),
            setMaterialsHidden(e, model, updates) {
                let hidden = hiddenMaterials.get(e);
                if (!hidden) { hidden = new Set(); hiddenMaterials.set(e, hidden); }
                updates.forEach((value, material) => value ? hidden.add(material) : hidden.delete(material));
                return true;
            },
            setMorphWeights(e, model, updates) { for (const [k,v] of updates) e.weights.set(k, v); return true; },
            clearMorphWeight(e, model, name) { e.weights.delete(name); return true; }
        },
        CompoundTag: Compound, ListTag,
        HashMap: class extends Compound { containsKey(key) { return this.has(key); } }, Boolean: {TRUE: true, FALSE: false},
        DoubleTag: {valueOf: Number}, StringTag: {valueOf: String}, Float: {valueOf: Number},
        SoundEvents: {WOOL_BREAK: 'tear', WOOL_PLACE: 'thread', EXPERIENCE_ORB_PICKUP: 'prick'},
        ParticleTypes: {CLOUD: 'cloud'}
    };
    const context = vm.createContext({
        global: globals, console, Utils: {server}, Text: {of: String},
        Java: {loadClass: name => classes[name.split(/[.$]/).at(-1)] || {}},
        JsonIO: {readString: file => file === 'kubejs/config/battle_damage.json' ? JSON.stringify(damageConfig) :
            read(file.slice('kubejs/'.length)), read: () => ({})},
        NetworkEvents: {dataReceived: (channel, fn) => { receives[channel] = fn; }},
        ServerEvents: handlers('tick', 'loaded', 'unloaded', 'commandRegistry'),
        PlayerEvents: handlers('respawned', 'loggedIn', 'loggedOut', 'inventoryChanged'),
        EntityEvents: handlers('spawned'), ItemEvents: handlers('foodEaten', 'crafted', 'entityInteracted'),
        BlockEvents: handlers('placed', 'rightClicked'),
        CreatureChatEvents: {
            onScriptUnload: fn => unload.push(fn), onPlayerSendMessage() {},
            registerPerceptionProducer: () => ok, registerRelationMetric: () => ok,
            emitPerceptionFixture: (id, json) => { fixtures.push(JSON.parse(json)); return ok; },
            hasCharacterSheet: id => id === npc.uuid,
            getNpcIdentity: () => ({modelId: () => model}),
            beginPlayerObservation: () => ({recognizedName: () => '裁缝'}),
            hasPlayerExtension: (n, p, k) => extensions.has(k),
            getPlayerExtensionJson: (n, p, k) => extensions.get(k),
            setPlayerExtensionJson: (n, p, k, v) => { extensions.set(k, v); return true; },
            getRelationMetric: (n,p,k) => metrics.get(k) || 0,
            addRelationMetric(n,p,k,delta) {
                const value = (metrics.get(k) || 0) + delta;
                metrics.set(k, value);
                return value;
            }
        }
    });
    run('startup_scripts/battle_damage_events.js', context);
    run('startup_scripts/skin_paths.js', context);
    function load() {
        for (const file of [action + 'battle_damage.js', action + 'touch_tools.js',
            action + 'bridge_feeding_relationship.js', action + 'bridge_feeding_fact.js',
            wish + 'cchat_wish_core.js', wish + 'cchat_wish_runtime.js', action + 'clothes_mending.js']) run(file, context);
        receives['rest:feeding_hello']({player});
        epoch = outbox.findLast(p => p.channel === 'rest:feeding_offer').value.epoch;
    }
    load();
    function send(phase, detail = {}) {
        receives['rest:feeding_input']({...packet({phase, epoch, id: dragId, seq: ++seq, slot: 0, ...detail}), player, server});
    }
    function sample(entity, rest, {material = '肌', dt = 1, guide, selected = model} = {}) {
        server.tickCount += dt;
        const world = [0, 65, 0];
        const names = damageConfig.models[selected]?.materialNames || materialNames;
        send('sample', {target: entity.uuid, model: selected,
            ...(rest && {material: names.indexOf(material), materialName: material, rest, pmx: rest, world}),
            ...(guide && {mendGuide: {...guide, world: guide.world || world}})});
    }
    return {globals, npc, player, metrics, sounds, particles, fixtures, sample,
        outbox, send, begin() { seq = -1; dragId++; send('begin'); },
        permit: value => { permit = value; }, block: value => { blocked = value; },
        hypnotize: () => { hypnotized = true; },
        state: (entity = npc) => globals.restBattleDamage.getState(entity),
        isMaterialHidden: (entity, material) => !!hiddenMaterials.get(entity) && hiddenMaterials.get(entity).has(material),
        hit(part, damage, options = {}, entity = npc) {
            return globals.restBattleDamage.applyDamage(entity, {part, damage, ...options});
        },
        reload() {
            callbacks.unloaded.forEach(fn => fn({server}));
            unload.splice(0).forEach(fn => fn());
            assert.equal(globals.restClothesMending, undefined);
            load();
        },
        reloadMending() {
            unload.pop()();
            run(action + 'clothes_mending.js', context);
        },
        changes: () => outbox.filter(p => p.channel === 'rest:feeding_mend').map(p => p.value),
        facts: () => fixtures.filter(f => f.producer === 'bridge:apple_feeding')
    };
}

test('F8 stitches a 3D hole through skin, enforces permission and model identity, and skips generic contact', () => {
    const f = game();
    const [hole] = f.hit('left_sleeve', 4).holes;
    const a = hole.center, b = offset(a, [.18, .16, -.09]);
    f.begin();
    f.permit(false);
    f.sample(f.npc, a);
    f.sample(f.npc, b);
    assert.equal(f.state().holes[0].strength, hole.strength);
    f.sample(f.npc, a, {dt: 19});
    assert.deepEqual(f.changes(), []);
    assert.equal(f.state().holes[0].strength, hole.strength);
    f.permit(true);
    f.sample(f.npc, a);
    f.sample(f.npc, b, {selected: 'other-model'});
    f.sample(f.npc, b);
    assert.equal(f.state().holes[0].strength, hole.strength);
    f.sample(f.npc, a, {dt: 4});
    assert.equal(f.state().holes[0].strength, hole.strength);
    f.sample(f.npc, b);
    assert.ok(f.state().holes[0].strength < hole.strength);
    assert.ok(f.state().holes[0].strength > 0);
    for (let i = 0; i < 12; i++) f.sample(f.npc, i % 2 ? b : a);
    f.send('surface', {target: f.npc.uuid, model});
    f.send('release');
    assert.equal(f.state().holes.length, 0);
    assert.equal(f.state().parts.left_sleeve.durability, 80);
    assert.deepEqual(f.facts().map(fact => fact.payload.latest), ['CLOTHES_MENDED']);
    assert.equal(f.changes().at(-1).kind, 'closed');
    assert.equal(f.particles.length, 0);

    f.permit(false);
    const own = f.hit('left_sleeve', 4, {}, f.player).holes[0];
    f.begin();
    for (let i = 0; i < 13; i++) f.sample(f.player, i % 2 ? offset(own.center, [.2, .15, -.1]) : own.center);
    assert.equal(f.state(f.player).holes.length, 0);
    assert.equal(f.facts().length, 1);
});

for (const condition of ['sleeping', 'hypnotized']) {
    test(`F8 stitches a ${condition} NPC without a touch permission provider`, () => {
        const f = game(), [hole] = f.hit('left_sleeve', 4).holes;
        f.permit(false);
        if (condition === 'sleeping') f.npc.isSleeping = () => true;
        else f.hypnotize();
        f.begin();
        for (let i = 0; i < 12; i++)
            f.sample(f.npc, i % 2 ? offset(hole.center, [.3, .08, 0]) : hole.center);
        assert.equal(f.state().holes.length, 0);
        assert.equal(f.changes().at(-1).kind, 'closed');
        assert.ok(f.changes().every(packet => packet.kind !== 'denied'));
    });
}

test('steadier skin strokes and brisk cloth strokes both advance stitching', () => {
    const f = game(), {center, strength} = f.hit('right_sleeve', 7).holes[0];
    f.begin();
    f.sample(f.npc, offset(center, [-.5, 0, 0]));
    f.sample(f.npc, offset(center, [.5, 0, 0]));
    const afterSkin = f.state().holes[0].strength;
    assert.ok(afterSkin < strength);
    f.send('release');
    f.begin();
    f.sample(f.npc, offset(center, [-.8, 0, 0]), {material: '右袖'});
    f.sample(f.npc, offset(center, [.8, 0, 0]), {material: '右袖'});
    assert.ok(f.state().holes[0].strength < afterSkin);
    assert.ok(f.changes().every(packet => packet.kind !== 'prick'));
});

test('fast skin contact skips work and is rate limited across regrabs, with mood-only feedback', () => {
    const f = game(), {center, strength} = f.hit('right_sleeve', 5).holes[0];
    const a = offset(center, [-.6, 0, 0]), b = offset(center, [.6, 0, 0]);
    f.begin();
    f.sample(f.npc, a);
    f.sample(f.npc, b);
    f.sample(f.npc, a);
    f.send('release');
    f.begin();
    f.sample(f.npc, b);
    f.sample(f.npc, a);
    assert.equal(f.state().holes[0].strength, strength);
    assert.deepEqual(f.changes().map(m => m.kind), ['prick']);
    assert.deepEqual(f.facts().map(fact => fact.payload.latest), ['SEWING_PRICK']);
    assert.equal(f.metrics.get('rest:mood'), -4);
    assert.equal(f.metrics.get('rest:affection') || 0, 0);
    assert.equal(f.sounds.at(-1)[4], 'prick');
    f.sample(f.npc, offset(a, [.13, 0, 0]));
    assert.ok(f.state().holes[0].strength < strength);
});

test('fast sewing on a second model pricks BodySkin and works normally on cloth named 肌', () => {
    const selected = 'Kirisame Marisa (fixture)';
    const otherModel = {...config.models[model], garmentVariantParts: {}, skinMaterials: ['BodySkin'],
        woundMaterials: ['BodySkin'], woundSurfaces: {}, materialNames: ['BodySkin', '肌'],
        parts: {hat: {...parts.right_sleeve, label: 'Hat', materials: ['肌'], penetrateTo: undefined}}};
    const f = game({...config, models: {...config.models, [selected]: otherModel}});
    f.npc.model = selected;
    const {center, strength} = f.hit('hat', 5).holes[0];
    function stroke(material) {
        f.begin();
        f.sample(f.npc, offset(center, [-.6, 0, 0]), {material, selected});
        f.sample(f.npc, offset(center, [.6, 0, 0]), {material, selected});
        f.send('release');
    }
    stroke('BodySkin');
    assert.equal(f.state().holes[0].strength, strength);
    assert.deepEqual(f.changes().map(packet => packet.kind), ['prick']);
    assert.deepEqual(f.facts().map(fact => fact.payload.latest), ['SEWING_PRICK']);
    assert.equal(f.particles.length, 0);
    stroke('肌');
    assert.ok(f.state().holes[0].strength < strength);
    assert.equal(f.changes().filter(packet => packet.kind === 'prick').length, 1);
});

test('needle repairs worn parts whose older holes have fallen out of the cutout budget', () => {
    const f = game({...config, maxHoles: 1});
    f.hit('left_sleeve', 4);
    f.hit('right_sleeve', 4);
    assert.deepEqual(Array.from(f.state().holes, h => h.part), ['right_sleeve']);
    const a = parts.left_sleeve.fallbackCenter, b = offset(a, [.25, .1, 0]);
    f.begin();
    for (let i = 0; i < 6; i++) f.sample(f.npc, i % 2 ? b : a, {material: '左袖'});
    assert.equal(f.state().parts.left_sleeve.durability, 80);
    assert.equal(f.changes().at(-1).kind, 'repaired');
    assert.equal(f.facts().at(-1).payload.restoredAll, false);
    assert.deepEqual(Array.from(f.state().holes, h => h.part), ['right_sleeve']);
});

test('air sewing cannot restore destroyed parts and only remaining mendable damage offers a wish', () => {
    const f = game();
    const missing = ['left_sleeve', 'right_sleeve', 'bow'];
    for (const id of missing) f.hit(id, 50, {rest: parts[id].fallbackCenter});
    assert.equal(f.state().stage, 1);
    const wishes = f.globals.cchatWishes;
    wishes.scanNow();
    assert.notEqual(wishes.getNpcWishes(f.npc, f.player).globalWish?.id, wishId);
    f.begin();
    for (const id of missing) {
        const center = parts[id].fallbackCenter;
        const a = offset(center, [-.27, .02, 0]), b = offset(center, [.27, -.02, .04]);
        const guide = rest => f.sample(f.npc, null, {guide: {id, rest}});
        for (let i = 0; i < 15; i++) guide(i % 2 ? b : a);
        assert.equal(f.state().parts[id].hiddenByDamage, true);
        assert.equal(f.state().parts[id].durability, 0);
        assert.equal(f.npc.weights.get(parts[id].hideMorph), 1);
    }
    assert.equal(f.state().holes.length, 0);
    assert.deepEqual(f.changes(), []);
    assert.deepEqual(f.facts(), []);
    const {center} = f.hit('scarf', 4).holes[0];
    wishes.scanNow();
    assert.equal(wishes.getNpcWishes(f.npc, f.player).globalWish.id, wishId);
    for (let i = 0; i < 14; i++) f.sample(f.npc, i % 2 ? offset(center, [.24, .12, 0]) : center);
    assert.equal(f.state().holes.length, 0);
    assert.equal(f.state().stage, 1);
    assert.equal(f.facts().at(-1).payload.restoredAll, true);
    assert.equal(f.changes().at(-1).label, '可修补衣物已全部修好（损毁部件需重制穿戴）');
    wishes.scanNow();
    assert.notEqual(wishes.getNpcWishes(f.npc, f.player).globalWish?.id, wishId);
});

test('touching holes sew as one tear, more slowly the more holes it joins', () => {
    const f = game(), groups = () => f.globals.restBattleDamageHoleGroups(f.state().holes, config.mending.groupTouch);
    const center = f.hit('left_sleeve', 4).holes[0].center;
    f.hit('left_sleeve', 4, {count: 3, rest: offset(center, [.5, .3, 0])});
    const tear = groups().find(g => g.holes.length > 1);
    assert.ok(tear, 'holes: ' + JSON.stringify(f.state().holes.map(h => [h.id, h.center, h.radii])));
    const [a, b] = tear.holes, ids = tear.holes.map(h => h.id), before = tear.holes.map(h => h.strength);
    f.begin();
    f.sample(f.npc, a.center, {material: '左袖'});
    f.sample(f.npc, b.center, {material: '左袖'});
    const after = f.state().holes.filter(h => ids.includes(h.id));
    assert.equal(after.length, ids.length, 'the whole tear is still open after one stroke');
    const step = Math.hypot(...a.center.map((v, i) => v - b.center[i]));
    const strongest = Math.max(...before), lost = strongest - Math.max(...after.map(h => h.strength));
    const slow = ids.length ** config.mending.groupSlowdown;
    assert.ok(Math.abs(lost - step * config.mending.holeMendPerPmxUnit / slow) < 1e-6, 'lost ' + lost);
    // Every hole shrinks by the same share, so the tear closes as one.
    after.forEach((h, i) => assert.ok(Math.abs(h.strength / before[i] - (strongest - lost) / strongest) < 1e-6));
    assert.match(f.changes().at(-1).label, new RegExp(`（${ids.length} 处相连）`));
    for (let i = 0; i < 80 && f.state().holes.some(h => ids.includes(h.id)); i++)
        f.sample(f.npc, i % 2 ? a.center : b.center, {material: '左袖'});
    assert.ok(!f.state().holes.some(h => ids.includes(h.id)));
    assert.equal(f.changes().at(-1).kind, 'closed');
});

test('needle stitches a Yuyuko kimono cutout without stage morphs', () => {
    const f = game(), selected = '宝改-幽々子';
    f.npc.model = selected;
    f.npc.type = 'minecraft:villager';
    const {center} = f.hit('kimono', 4).holes[0];
    f.begin();
    for (let i = 0; i < 14; i++)
        f.sample(f.npc, i % 2 ? offset(center, [.24, .12, 0]) : center, {selected, material: '着物'});
    assert.equal(f.state().holes.length, 0);
    assert.equal(f.state().stage, 0);
    assert.equal(f.state().parts.kimono.durability, 110);
    assert.equal(f.changes().at(-1).kind, 'closed');
    assert.equal(f.changes().at(-1).label, '衣物已全部修好');
});

test('needle stitches a Reimu scarf cutout through its guided PMX hole id', () => {
    const f = game();
    const center = [0.05, 14.88, 1.43];
    const hole = f.hit('scarf', 4, {rest: center}).holes.find(candidate => candidate.part === 'scarf');
    assert.ok(hole);
    f.begin();
    for (let i = 0; i < 14; i++) {
        const rest = i % 2 ? offset(center, [.24, .12, 0]) : center;
        f.sample(f.npc, null, {guide: {id: hole.id, rest}});
    }
    assert.equal(f.state().holes.length, 0);
    assert.ok(f.state().parts.scarf.durability > parts.scarf.maxDurability - 4);
    assert.equal(f.changes().at(-1).kind, 'closed');
    assert.equal(f.changes().at(-1).part, 'scarf');
});

test('air sewing skips a destroyed Yuyuko material-hidden hat', () => {
    const f = game(), selected = '宝改-幽々子'
    f.npc.model = selected
    f.npc.type = 'minecraft:villager'
    const part = config.models[selected].parts.hat
    const destroyed = f.hit('hat', 120)
    assert.equal(destroyed.parts.hat.hiddenByDamage, true)
    assert.equal(f.isMaterialHidden(f.npc, 'Dreamcast'), true)
    f.begin()
    for (let i = 0; i < 15; i++) f.sample(f.npc, null, {guide: {id: 'hat', rest: part.fallbackCenter}, selected})
    assert.equal(f.state().parts.hat.hiddenByDamage, true)
    assert.equal(f.state().parts.hat.durability, 0)
    assert.equal(f.isMaterialHidden(f.npc, 'Dreamcast'), true)
    assert.deepEqual(f.changes(), [])
})

test('CChat dynamically offers a mending wish, pays the right NPC relationship and pays the wish once across reload', () => {
    const f = game();
    let api = f.globals.cchatWishes;
    const active = () => api.getNpcWishes(f.npc, f.player).globalWish;
    api.scanNow();
    assert.notEqual(active()?.id, wishId);
    const {center} = f.hit('left_sleeve', 4).holes[0];
    api.scanNow();
    assert.equal(active().id, wishId);
    f.reloadMending();
    f.reload();
    api = f.globals.cchatWishes;
    assert.equal(active().id, wishId);
    f.begin();
    for (let i = 0; i < 14; i++) f.sample(f.npc, i % 2 ? offset(center, [.24, .12, 0]) : center);
    assert.equal(active(), null);
    assert.equal(api.getPoints(f.player), 22);
    assert.equal(f.metrics.get('rest:affection'), 1.75);
    assert.ok(Math.abs(f.metrics.get('rest:trust') - .9) < 1e-9);
    assert.equal(f.metrics.get('rest:mood'), 38);
    assert.match(f.facts().at(-1).summary, /裁缝用裁缝针线帮你缝补好了左袖/);
    const [completed] = f.fixtures.filter(row => row.payload.event === 'npc_completed');
    assert.equal(completed.payload.part, 'left_sleeve');
    assert.equal(completed.payload.restoredAll, true);
    f.reload();
    api = f.globals.cchatWishes;
    api.reportAction(f.player, f.npc, 'CLOTHES_MENDED', {part: 'left_sleeve', restoredAll: true});
    assert.equal(api.getPoints(f.player), 22);
});

test('F8 outlines mendable cutouts and worn materials and gives a destroyed garment hint', () => {
    class Bone {
        constructor(value) { this.shift = value instanceof Bone ? value.shift : value; this.inverse = false; }
        invert() { this.inverse = true; return this; }
        transformPosition(point) {
            const [x, y, z] = point.values, [a, b, c] = this.shift;
            return this.inverse ? new Vec((y-b)/.09, (a-x)/.09, (z-c)/.09) :
                new Vec(a-y*.09, b+x*.09, c+z*.09);
        }
    }
    class Projection {
        mul() { return this; }
        transformProject(point) { return point; }
    }
    class Body {
        width = 300;
        height = 220;
        focusEntityId() { return npc.uuid; }
        cursorOnly() { return false; }
    }
    const makeId = value => ({toString: () => value, equals: other => String(other) === value});
    const npc = {uuid: makeId('npc'), isSleeping: () => true, isRemoved: () => false};
    const draws = [], floating = [], packets = [], receives = {}, clientEvents = {}, calls = [];
    let selection, markerCalls = 0, hasGuide = true, guideSetFails = false, guideDrawFails = false;
    let sleeveShift = [-.1, -.2, .5], scarfShifts = Object.create(null), resolved = model, tip = null, hit = null, boneFailure = false;
    const stack = {id: needle, count: 1, isEmpty: () => false, isEdible: () => false, getUseDuration: () => 0};
    const player = {uuid: makeId('self'), inventory: {selected: 0}, mainHandItem: stack,
        sendData: (channel, {json}) => { if (json) packets.push(JSON.parse(json)); }};
    const gameState = game({...config, maxHoles: 1});
    gameState.hit('scarf', 4);
    const [opening] = gameState.hit('left_sleeve', 4).holes;
    let state = gameState.hit('right_sleeve', 50);
    const mc = {player, screen: new Body(), level: {entitiesForRendering: () => ({
        iterator: () => { let found = false; return {hasNext: () => !found, next: () => { found = true; return npc; }}; }
    })}};
    const globals = {
        restSurfaceToolBusClient:{register(id,descriptor) { this.tool=descriptor; },unregister() {},resolve(itemId) {
            return itemId === 'kubejs:sewing_needle' ? this.tool : null;
        }},
        restBattleDamageClient: {getState: () => state, traceBehindCutout(entity, sample) {
            assert.equal(entity, npc);
            if (sample.materialName !== '左袖') return null;
            return {materialIndex: 5, materialName: '肌', rest: opening.center, world: [0,0,.37], pmx: opening.center};
        }},
        restMassageMarker() { markerCalls++; }
    };
    const classes = {
        Minecraft: {getInstance: () => mc}, BodyInteractionScreen: Body, Player, DragClient: {checkContainerUse() {}},
        SurfaceCutoutGuideApi: {
            setGuide(entity, selected, keys, materials, activeKey, activeMaterials) {
                if (guideSetFails) throw new Error('simulated guide selection failure');
                assert.equal(entity, npc);
                assert.equal(selected, model);
                selection = clean({keys, materials, activeKey, activeMaterials});
                calls.push('setGuide');
            },
            drawOverlay() {
                calls.push('drawOverlay');
                if (guideDrawFails) throw new Error('simulated guide draw failure');
            },
            clear() { selection = null; calls.push('clear'); }
        },
        NearbyMmdEntities: {resolveModelName: () => resolved},
        EntityBoneAttachmentApi: {findWorldTransform(entity, selected, name) {
            assert.equal(entity, npc);
            assert.equal(selected, model);
            if (boneFailure) throw new Error('simulated bone matrix failure');
            // Deliberately omit the primary bone for the cutout to verify its fallback anchor.
            if (name === parts.left_sleeve.bone[0]) return {orElse: () => null};
            if (Object.prototype.hasOwnProperty.call(scarfShifts, name))
                return {orElse: () => scarfShifts[name] && new Bone(scarfShifts[name])};
            return {orElse: () => new Bone(name === parts.left_sleeve.bone[1] ? sleeveShift : [.02, .38, .6])};
        }},
        Matrix4d: Bone, Matrix4f: Projection, Vector3d: Vec, Vector3f: Vec, Stage: {AFTER_ENTITIES: 'after'}
    };
    const context = vm.createContext({global: globals, console, Text: {of: String},
        Java: {loadClass(name) {
            assert.doesNotMatch(name, /photon/i);
            if (!hasGuide && name.endsWith('.SurfaceCutoutGuideApi')) throw new Error('guide unavailable');
            return classes[name.split(/[.$]/).at(-1)] || {};
        }},
        JsonIO: {readString: () => JSON.stringify(config)}, Platform: {isLoaded: () => false},
        ClientEvents: {tick: fn => { clientEvents.tick = fn; }, loggedOut: fn => { clientEvents.logout = fn; }},
        NetworkEvents: {dataReceived: (channel, fn) => { receives[channel] = fn; }}
    });
    run('client_scripts/clothes_mending.js', context);
    run('client_scripts/touch_tools.js', context);
    const tool = globals.restFeedingClient;
    const render = {getStage: () => ({equals: id => id === 'after'}), getCamera: () => ({getPosition: () => new Vec(0,0,0)}),
        getProjectionMatrix: () => ({}), getPoseStack: () => ({last: () => ({pose: () => ({})})})};
    function drag(phase) {
        tool.contact({getAction: () => phase, getSession: () => 1, getStack: () => stack, getSurface: () => hit,
            getBlockHit: () => null, getTick: () => 2, getProbe: () => tip && {position: () => tip}});
    }
    function draw() {
        draws.length = 0;
        floating.length = 0;
        const start = calls.length;
        tool.draw({getScreen: () => mc.screen, getGuiGraphics: () => ({drawWordWrap(font, text, x, y, width, color) {
            draws.push(text);
            calls.push('text');
            if (width === 84) floating.push({text, x, y, color: color & 0xffffff});
        }})});
        if (hasGuide && draws.length) assert.equal(calls[start], 'drawOverlay');
    }
    receives['rest:feeding_offer'](packet({epoch: 'test', profiles: {}}));
    clientEvents.tick();
    drag('START');
    tool.world(render);
    draw();
    assert.ok(draws.some(text => text.startsWith('左袖 · 破口')));
    assert.ok(!draws.some(text => text.includes('右袖')));
    assert.ok(draws.some(text => text.startsWith('领巾 · 受损')));
    const leftAnchor = parts.left_sleeve.boneRestPos[1], rightAnchor = parts.right_sleeve.boneRestPos[0];
    function animated(center, anchor, shift) {
        return new Bone(shift).transformPosition(new Vec(...center.map((value, i) => value - anchor[i]))).values;
    }
    const leftKey = 'rest:battle_damage/' + opening.id;
    assert.deepEqual(selection, {keys: [leftKey], materials: ['领巾'],
        activeKey: '', activeMaterials: []});
    function labelAt(text, position, color) {
        const [x, y] = position;
        const label = floating.find(row => row.text.startsWith(text));
        assert.deepEqual(label, {text: label.text, x: Math.floor((1+x)*mc.screen.width/2)+4,
            y: Math.floor((1-y)*mc.screen.height/2)-8, color});
    }
    labelAt('左袖 · 破口', animated(opening.center, leftAnchor, sleeveShift), 0x8ad4ff);
    const right = animated(parts.right_sleeve.fallbackCenter, rightAnchor, [.02, .38, .6]);
    sleeveShift = [.07, -.15, .55];
    tool.world(render);
    draw();
    labelAt('左袖 · 破口', animated(opening.center, leftAnchor, sleeveShift), 0x8ad4ff);
    tip = new Vec(...right.map(x => x / 2));
    drag('TICK');
    tool.world(render);
    assert.ok(!packets.some(packet => packet.mendGuide?.id === 'right_sleeve'));
    const left = animated(opening.center, leftAnchor, sleeveShift);
    tip = new Vec(...left.map(x => x / 2));
    drag('TICK');
    tool.world(render);
    const sampled = packets.at(-1);
    assert.equal(sampled.phase, 'sample');
    assert.equal(sampled.mendGuide.id, opening.id);
    assert.equal(sampled.material, undefined);
    near(sampled.mendGuide.rest, opening.center);
    near(sampled.mendGuide.world, left);
    draw();
    assert.equal(selection.activeKey, leftKey);
    assert.deepEqual(selection.activeMaterials, []);
    labelAt('左袖 · 破口', left, 0xd6f6ff);
    tip = null;
    const meshHit = (material, rest) => ({entityId: () => npc.uuid, modelId: () => model,
        material: () => materialNames.indexOf(material), materialName: () => material,
        restPosition: () => new Vec(...rest), worldPosition: () => new Vec(0,0,.4), modelPosition: () => new Vec(...rest)});
    hit = meshHit('左袖', opening.center);
    drag('TICK');
    tool.world(render);
    assert.equal(packets.at(-1).materialName, '肌');
    assert.deepEqual(packets.at(-1).rest, Array.from(opening.center));
    assert.equal(selection.activeKey, leftKey);
    assert.deepEqual(selection.activeMaterials, []);
    draw();
    labelAt('左袖 · 破口', animated(opening.center, leftAnchor, sleeveShift), 0xd6f6ff);

    const sleeveState = state;
    const scarfRest = [0.05, 14.88, 1.43];
    state = gameState.hit('scarf', 4, {rest: scarfRest});
    const scarfHole = state.holes.find(hole => hole.part === 'scarf');
    assert.ok(scarfHole);
    const scarfBones = parts.scarf.bone;
    scarfShifts = {
        [scarfBones[0]]: [.42, .18, .26],
        [scarfBones[1]]: [-.31, .27, .58],
        [scarfBones[2]]: [.65, -.16, .34]
    };
    const scarfAnchorDistances = parts.scarf.boneRestPos.map(anchor => anchor.reduce((sum, n, i) =>
        sum + Math.pow(n - scarfRest[i], 2), 0));
    const scarfAnchorIndex = scarfAnchorDistances.indexOf(Math.min(...scarfAnchorDistances));
    assert.equal(scarfAnchorIndex, 1);
    const scarfWorld = animated(scarfRest, parts.scarf.boneRestPos[scarfAnchorIndex],
        scarfShifts[scarfBones[scarfAnchorIndex]]);
    hit = meshHit('领巾', scarfRest);
    drag('TICK');
    tool.world(render);
    assert.equal(selection.activeKey, 'rest:battle_damage/' + scarfHole.id);
    assert.deepEqual(selection.activeMaterials, []);
    draw();
    labelAt('领巾 · 破口', scarfWorld, 0xd6f6ff);
    tip = new Vec(...scarfWorld.map(value => value / 2));
    drag('TICK');
    tool.world(render);
    const scarfSample = packets.at(-1);
    assert.equal(scarfSample.mendGuide.id, scarfHole.id);
    near(scarfSample.mendGuide.rest, scarfRest);
    near(scarfSample.mendGuide.world, [0, 0, .4]);
    tip = null;
    scarfShifts = Object.fromEntries(scarfBones.map(name => [name, null]));
    drag('TICK');
    tool.world(render);
    const surfaceFallback = packets.at(-1);
    assert.equal(surfaceFallback.mendGuide.id, scarfHole.id);
    near(surfaceFallback.mendGuide.rest, scarfRest);
    near(surfaceFallback.mendGuide.world, [0, 0, .4]);
    assert.equal(selection.activeKey, 'rest:battle_damage/' + scarfHole.id);
    draw();
    assert.ok(draws.some(text => text.startsWith('领巾 · 破口')));
    labelAt('领巾 · 破口', [0,0,.4], 0xd6f6ff);
    state = sleeveState;

    const damaged = state;
    state = gameState.globals.restBattleDamage.repairDamaged(gameState.npc);
    tool.world(render);
    draw();
    assert.equal(selection, null);
    assert.deepEqual(draws, ['右袖已完全损毁，需重新制作后穿戴']);
    state = gameState.globals.restBattleDamage.repairAll(gameState.npc);
    tool.world(render);
    draw();
    assert.equal(selection, null);
    assert.deepEqual(draws, ['衣物完好，无需修补']);
    const receipt = {epoch: 'test', id: sampled.id, target: 'npc', model, kind: 'closed', label: '左袖 · 破口已缝合'};
    receives['rest:feeding_mend'](packet({...receipt, epoch: 'expired'}));
    draw();
    assert.ok(!draws.includes(receipt.label));
    receives['rest:feeding_mend'](packet(receipt));
    draw();
    assert.equal(draws.at(-1), receipt.label);
    state = damaged;
    tool.world(render);
    assert.ok(selection);
    resolved = 'different';
    tool.world(render);
    draw();
    assert.deepEqual(draws, ['当前模型未配置战损衣物']);
    assert.equal(selection, null);
    resolved = model;
    tool.world(render);
    assert.ok(selection);
    receives['rest:feeding_mend'](packet(receipt));
    drag('RELEASE');
    draw();
    assert.equal(packets.at(-1).phase, 'release');
    assert.equal(draws.at(-1), receipt.label);
    assert.equal(selection, null);
    for (let i = 0; i < 26; i++) clientEvents.tick();
    draw();
    assert.deepEqual(draws, []);

    drag('START');
    tool.world(render);
    assert.ok(selection);
    hasGuide = false;
    run('client_scripts/clothes_mending.js', context);
    assert.equal(selection, null);
    assert.equal(calls.at(-1), 'clear');
    hit = meshHit('左袖', opening.center);
    drag('TICK');
    tool.world(render);
    draw();
    assert.equal(packets.at(-1).materialName, '肌');
    assert.ok(draws.some(text => text.startsWith('左袖 · 破口')));
    assert.equal(markerCalls, 0);

    state = gameState.hit('scarf', 4, {rest: scarfRest});
    guideSetFails = true;
    hit = meshHit('领巾', scarfRest);
    drag('TICK');
    tool.world(render);
    assert.equal(packets.at(-1).phase, 'sample');
    assert.equal(tool.failed, false);
    hasGuide = false;
    draw();
    assert.ok(draws.some(text => text.startsWith('领巾 · 破口')));

    guideSetFails = false;
    hasGuide = true;
    run('client_scripts/clothes_mending.js', context);
    hit = meshHit('领巾', scarfRest);
    drag('TICK');
    tool.world(render);
    assert.ok(selection);
    guideDrawFails = true;
    tool.world(render);
    draw();
    assert.ok(draws.some(text => text.includes('针尖')));
    assert.equal(tool.failed, false);

    guideDrawFails = false;
    hasGuide = true;
    run('client_scripts/clothes_mending.js', context);
    boneFailure = true;
    drag('TICK');
    tool.world(render);
    assert.equal(packets.at(-1).phase, 'sample');
    assert.equal(tool.failed, false);
    draw();
    assert.ok(draws.some(text => text.includes('未对准')));
});
