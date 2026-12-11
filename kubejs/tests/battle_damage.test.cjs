const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');
const {readPmx, measure} = require('./battle_damage_pmx.cjs');

const root = path.resolve(__dirname, '../..');
// Configs come through pack_files.cjs: models moved to their own folder (rest.model_data.json) are merged in.
const script = require('./pack_files.cjs').read;
// Cases written against the original wear rule (durabilityPerReference per reference damage, hole size from
// severity) pin it by dropping the optional wear block; realConfig keeps the shipped wear model.
const realConfig = JSON.parse(script('config/battle_damage.json'));
const config = JSON.parse(JSON.stringify(realConfig));
delete config.wear;
// P2 effects (exit holes, blast soot, edge tatter) have their own cases below.
delete config.exitHoles; delete config.blastSoot; delete config.tatter;
delete config.singleCombatHole;
const [model] = Object.keys(config.models);
const baseModel = config.models[model];
const migrated = '博麗霊夢r18-私模';
const yuyuko = '宝改-幽々子';
const {parts, damageStageMorphs, materialNames} = config.models[model];
const channels = type => 'rest:battle_damage_' + type;
const key = 'rest:battle_damage';
const damageEvent = 'net.minecraftforge.event.entity.living.LivingDamageEvent';
const startEvent = 'net.minecraftforge.event.entity.player.PlayerEvent$StartTracking';
const stopEvent = 'net.minecraftforge.event.entity.player.PlayerEvent$StopTracking';
const cloneEvent = 'net.minecraftforge.event.entity.player.PlayerEvent$Clone';
const renderEvent = 'net.minecraftforge.client.event.RenderLevelStageEvent';
const wearListener = 'rest:battle_damage_wear';
const clothesProfile = JSON.parse(script('data/rest/mmd_body_profiles/reimu_clothes.json'));
const profiles = {'rest:reimu_clothes': clothesProfile,
    'rest:reimu_underlayers': JSON.parse(script('data/rest/mmd_body_profiles/reimu_underlayers.json'))};

const reimuMaterials = {coat: ['外褂'], scarf: ['领巾'], obi: ['腰带'],
    left_sleeve: ['左袖', '左袖·内侧'], right_sleeve: ['右袖', '右袖·内侧'],
    red_skirt: ['红外裙'], white_skirt: ['白内裙', '白内裙·腰紐'], bow: ['头饰'], shoes: ['靴'],
    drawers: ['ドロワーズ'], sarashi: ['その他']};
const calibration = {
    '博麗霊夢 ver3.00 -整合包版本': {count: 41, materials: reimuMaterials, profiles: ['rest:reimu_clothes']},
    [migrated]: {count: 47, materials: {...reimuMaterials, red_skirt: ['红外裙', '红外裙·腰扣'], white_skirt: ['白内裙']},
        profiles: ['rest:reimu_clothes', 'rest:reimu_underlayers']},
    [yuyuko]: {count: 47, materials: {kimono: ['着物'], obi: ['帯1', '帯2', '帯フリル2'],
        skirt: ['スカート1', 'スカート2', 'スカート3', 'スカート4', 'スカート5'], hat: ['帽子1', '帽子2', '帽子3', 'Dreamcast']}}
};

// A model moved to its own folder (rest.model_data.json) is merged after the pack's own models.
assert.deepEqual(Object.keys(config.models).sort(), Object.keys(calibration).sort());
for (const [name, expected] of Object.entries(calibration)) {
    test(`real PMX, morph and wear calibration for ${name}`, () => {
        const data = config.models[name];
        const pmx = readPmx(path.join(root, data.pmx));
        const names = new Set(), bones = new Map(pmx.bones.map(b => [b.name, b.position]));
        assert.equal(data.materialNames.length, expected.count);
        assert.deepEqual(data.materialNames, pmx.materials.map(m => m.name));
        assert.deepEqual(data.restBounds, measure(pmx, data.materialNames).restBounds);
        assert.deepEqual(data.clothesProfileIds, expected.profiles);
        assert.equal(Object.hasOwn(data, 'clothesProfileId'), false);
        if (name === model) {
            assert.deepEqual(data.garmentVariantParts, {coat: 'coat', scarf: 'scarf', obi: 'obi',
                left_sleeve: 'left_sleeve', right_sleeve: 'right_sleeve', red_skirt: 'red_skirt',
                white_skirt: 'white_skirt', bow: 'bow', shoes: 'shoes'});
        } else if (name === migrated) {
            assert.deepEqual(data.garmentVariantParts, {coat: 'coat', scarf: 'scarf', obi: 'obi',
                left_sleeve: 'left_sleeve', right_sleeve: 'right_sleeve', red_skirt: 'red_skirt',
                white_skirt: 'white_skirt', bow: 'bow', shoes: 'shoes', drawers: 'bloomers', sarashi: 'chest_wrap'});
            assert.equal(data.parts.drawers.wearRuleId, 'rest:reimu_wear_bloomers');
            assert.equal(data.parts.sarashi.wearRuleId, 'rest:reimu_wear_chest_wrap');
            const coatVertices = new Set(pmx.materials.filter(material => data.parts.coat.materials.includes(material.name))
                .flatMap(material => Array.from(material.ids)));
            for (const morph of data.damageStageMorphs) {
                const affected = new Set(pmx.uvMorphVertexIds.get(morph) || []);
                assert.ok(Array.from(coatVertices).every(vertex => !affected.has(vertex)),
                    `${morph} must leave the standalone coat material unchanged`);
            }
        } else {
            assert.equal(data.garmentVariantParts, undefined);
        }
        const transitions = (expected.profiles || []).flatMap(id => {
            assert.ok(profiles[id].models.includes(name), id);
            return profiles[id].transitions;
        });
        assert.deepEqual(Object.keys(data.parts).sort(), Object.keys(expected.materials).sort());
        for (const [id, part] of Object.entries(data.parts)) {
            assert.deepEqual(part.materials, expected.materials[id], id);
            for (const name of part.materials) {
                assert.ok(name !== '肌' && !data.skinMaterials.includes(name) && !names.has(name), name);
                names.add(name);
            }
            const measured = measure(pmx, part.materials);
            assert.ok(measured.vertexCount > 0);
            assert.deepEqual(part.restBounds, measured.restBounds, id);
            assert.deepEqual(part.fallbackCenter, measured.fallbackCenter, id);
            assert.deepEqual(part.fallbackSections, measured.fallbackSections, id);
            assert.deepEqual(part.weightedBones, measured.weightedBones.slice(0, 4), id);
            assert.deepEqual(part.boneRestPos, part.bone.map(bone => {
                assert.ok(bones.has(bone), bone);
                const [x, y, z] = bones.get(bone);
                return [x, y, -z];
            }), id);
            if (part.hideMorph) {
                assert.equal(pmx.morphs.filter(morph => morph === part.hideMorph).length, 1, id);
                const rule = part.wearRuleId || data.wearRulePrefix + id;
                assert.ok(transitions.some(t => t.id === rule && t.gesture === 'item_use' &&
                    t.set_morph.name === part.hideMorph), rule);
            }
            if (part.penetrateTo) assert.ok(data.parts[part.penetrateTo]);
        }
        assert.equal(data.damageStageMorphs.length, data.damageStageThresholds.length);
        for (const morph of [...data.damageStageMorphs, ...Object.values(data.loosenMorphs || {})])
            assert.ok(pmx.morphs.includes(morph), morph);
        for (const material of data.skinMaterials) assert.ok(data.materialNames.includes(material), material);
        assert.ok(config.maxHoles <= 256);
    });
}


// Sync packets carry holes as positional rows (format 2); materials come from the client's part config.
// The client's view of a snapshot: wounds only as id, kind, rounded shape and bandaged; stains stay server-side.
function clientWounds(value) {
    const q = v => Math.round(v * 1000) / 1000;
    value.injuries = value.injuries.map(w => ({id: w.id, kind: w.kind, center: w.center.map(q), radii: w.radii.map(q), bandaged: !!w.bandaged,
        coverage: Math.round((w.coverage || 0) * 100) / 100,
        heal: (w.peak || w.severity) > 0 ? Math.round(Math.min(1, Math.max(0, 1 - w.severity / (w.peak || w.severity))) * 100) / 100 : 0,
        ...(w.material ? {material: w.material} : {}),
        ...(w.cooledUntil ? {cooledUntil: w.cooledUntil} : {})}));
    value.bloodStains = [];
    return value;
}
function wire(state) {
    const value = clientWounds(plain(state)), q = v => Math.round(v * 1000) / 1000;
    value.holes = value.holes.map(h => [h.id, h.part, ...h.center, ...h.radii, h.strength, h.jagged, h.edgeWidth,
        h.edgeRgb, h.seed, h.wear, ...(h.normal || [0, 0, 0]).map(q), h.normal ? q(h.half) : 0]);
    return value;
}
// Most cases use hand-placed points and run the bounding-box path without cloth samples; a config may pass
// __surface: true for the real file from tools/build_damage_surface.cjs, or an object.
let realSurface;
function surfaceFile(override) {
    if (!override) return '';
    if (override !== true) return JSON.stringify(override);
    if (realSurface === undefined) realSurface = script('config/battle_damage_surface.json');
    return realSurface;
}

test('migrated Reimu skirt and underlayer hide morphs affect the expected PMX indices', () => {
    const pmx = readPmx(path.join(root, config.models[migrated].pmx));
    assert.equal(pmx.materials[46].name, '红外裙·腰扣');
    assert.deepEqual(pmx.morphMaterials.get('隐藏·红外裙'), [39, 46]);
    assert.deepEqual(pmx.morphMaterials.get('隐藏·白内裙'), [38]);
    assert.deepEqual(pmx.morphMaterials.get('隐藏·灯笼裤'), [37]);
    assert.deepEqual(pmx.morphMaterials.get('隐藏·胸前裹布'), [42]);
    assert.equal(config.models[migrated].parts.drawers.wearRuleId, 'rest:reimu_wear_bloomers');
    assert.equal(config.models[migrated].parts.sarashi.wearRuleId, 'rest:reimu_wear_chest_wrap');
});

test('Yuyuko measures both 帯フリル2 slots and includes Dreamcast in the hat', () => {
    const data = config.models[yuyuko], pmx = readPmx(path.join(root, data.pmx));
    assert.deepEqual(pmx.materials.flatMap((m, i) => m.name === '帯フリル2' ? [i] : []), [5, 6]);
    assert.equal(data.materialNames[43], 'Dreamcast');
    const unique = {...pmx, materials: pmx.materials.map((m, i) => i === 6 ? {...m, name: 'second frill'} : m)};
    const combined = measure(pmx, ['帯フリル2']);
    assert.equal(combined.vertexCount, 3012);
    assert.deepEqual(combined, measure(unique, ['帯フリル2', 'second frill']));
    assert.deepEqual(combined, measure(pmx, ['帯フリル2', '帯フリル2']));
    assert.throws(() => measure(pmx, ['missing']), /Missing PMX material/);
    assert.deepEqual(data.damageStageMorphs, []);
    assert.deepEqual(data.damageStageThresholds, []);
    assert.equal(data.fallbackHeight, 21.6);
    assert.equal(+measure(pmx, ['顔']).restBounds.max[1].toFixed(2), 21.47);
    assert.equal(+pmx.bones.find(b => b.name === '頭').position[1].toFixed(2), 19.12);
    assert.equal(data.parts.obi.hideMorph, null);
    assert.equal(data.parts.obi.hideMaterials, true);
    assert.equal(data.parts.skirt.hideMaterials, true);
    assert.equal(data.parts.hat.hideMaterials, true);
    assert.equal(data.parts.kimono.hideMorph, null);
    assert.equal(data.parts.kimono.hideMaterials, undefined);
});

test('Yuyuko destruction owns material hides across reload, repair, and reset while kimono stays visible', () => {
    const f = setup(), npc = new Villager(f.level, 8, yuyuko, 0, 0)
    f.mobs.push(npc)
    const data = config.models[yuyuko]
    for (const id of ['hat', 'obi', 'skirt']) {
        const part = data.parts[id]
        const result = f.api.applyDamage(npc, {part: id, damage: 120})
        assert.equal(result.parts[id].hiddenByDamage, true, id)
        for (const material of part.materials) assert.equal(npc.hiddenMaterials.has(material), true, material)
    }
    const saved = npc.data.getCompound(key)
    assert.deepEqual(Array.from(saved.getList('ownedMorphs')), [])
    assert.deepEqual(new Set(Array.from(saved.getList('ownedHiddenMaterials'), String)),
        new Set(['帽子1', '帽子2', '帽子3', 'Dreamcast', '帯1', '帯2', '帯フリル2',
            'スカート1', 'スカート2', 'スカート3', 'スカート4', 'スカート5']))
    f.api.applyDamage(npc, {part: 'kimono', damage: 120})
    assert.equal(f.api.getState(npc).parts.kimono.durability, 0)
    assert.equal(f.api.getState(npc).parts.kimono.hiddenByDamage, false)
    assert.equal(npc.hiddenMaterials.has('着物'), false)

    f.s.handlers.scriptUnload()
    f.s.reload()
    f.api.getState(npc)
    for (const id of ['hat', 'obi', 'skirt']) assert.equal(f.api.getState(npc).parts[id].hiddenByDamage, true)
    f.api.repairDamaged(npc)
    for (const id of ['hat', 'obi', 'skirt']) {
        assert.equal(f.api.getState(npc).parts[id].hiddenByDamage, true)
        for (const material of data.parts[id].materials) assert.equal(npc.hiddenMaterials.has(material), true)
    }
    f.api.repairAll(npc)
    assert.equal(npc.hiddenMaterials.size, 0)
    assert.ok(Object.values(f.api.getState(npc).parts).every(part => !part.hiddenByDamage))
})

test('battle damage rejects conflicting destruction modes and empty material-hide allowlists', () => {
    const conflict = structuredClone(config)
    conflict.models[yuyuko].parts.hat.hideMorph = '隐藏·帽子'
    assert.throws(() => setup(conflict), /Part cannot set both hideMorph and hideMaterials/)
    const empty = structuredClone(config)
    empty.models[yuyuko].parts.hat.materials = []
    assert.throws(() => setup(empty), /hideMaterials requires non-empty materials/)
})

function vector(x, y, z) { return {x: () => x, y: () => y, z: () => z}; }
class Component {
    constructor(text) { this.text = text; }
    static literal(text) { return new Component(text); }
    getString() { return this.text; }
}
const list = array => ({size: () => array.length, get: i => array[i]});
const nbtPacket = data => ({data: {getString: () => JSON.stringify(data)}});
const plain = value => JSON.parse(JSON.stringify(value));

class Compound {
    constructor() { this.values = new Map(); }
    contains(name, type) { return type === 10 ? this.values.get(name) instanceof Compound : this.values.has(name); }
    copy() {
        const copy = new Compound();
        for (const [key, val] of this.values) copy.put(key, val && val.copy ? val.copy() : val);
        return copy;
    }
    put(k, v) { this.values.set(k, v); }
    putInt(k, v) { this.put(k, v); }
    putLong(k, v) { this.put(k, v); }
    putDouble(k, v) { this.put(k, v); }
    putString(k, v) { this.put(k, v); }
    get(k) { return this.values.get(k); }
    putBoolean(k, v) { this.put(k, v); }
    getInt(k) { return this.values.get(k) || 0; }
    getLong(k) { return this.values.get(k) || 0; }
    getDouble(k) { return this.getInt(k); }
    getString(k) { return this.values.get(k) || ''; }
    getBoolean(k) { return this.values.get(k) || false; }
    getCompound(k) { return this.values.get(k) || new Compound(); }
    getList(k) { return this.values.get(k) || new ListTag(); }
    remove(k) { this.values.delete(k); }
    isEmpty() { return this.values.size === 0; }
}
class ListTag extends Array {
    size() { return this.length; }
    add(v) { this.push(v); }
    getDouble(i) { return this[i]; }
    getString(i) { return String(this[i]); }
    getCompound(i) { return this[i]; }
    copy() { return this.map(v => v && v.copy ? v.copy() : v); }
}
class HashMap extends Map {
    put(k, v) { this.set(k, v); }
    containsKey(k) { return this.has(k); }
    isEmpty() { return this.size === 0; }
}
class ArrayListJava extends Array {
    addAll(values) {
        if (values && typeof values.size === 'function' && typeof values.get === 'function') {
            for (let index = 0; index < values.size(); index++) this.push(values.get(index));
        } else this.push(...values);
    }
    size() { return this.length; }
    get(index) { return this[index]; }
}
class HashSet extends Set {
    remove(v) { this.delete(v); }
    isEmpty() { return this.size === 0; }
    iterator() {
        const it = this.values();
        let next = it.next();
        return {hasNext: () => !next.done, next: () => { const val = next.value; next = it.next(); return val; }};
    }
}
class WeakMapJava extends WeakMap { put(k, v) { this.set(k, v); } remove(k) { this.delete(k); } }
class Living {
    constructor(level, id, model, x, z) {
        Object.assign(this, {id, level, model, x, z, yBodyRot: 0, uuid: 'npc-' + id, weights: new Map(), data: new Compound(), outbox: []});
    }
    getId() { return this.id; }
    getUUID() { return this.uuid; }
    getDisplayName() { return Component.literal(this.name || this.uuid); }
    getX() { return this.x; }
    getY() { return 64; }
    getZ() { return this.z; }
    getBbHeight() { return 1.8; }
    getBbWidth() { return 0.6; }
    getBoundingBox() { return {inflate: radius => ({x: this.x, z: this.z, radius})}; }
    rayTrace(range, fluids) {
        assert.equal(range, 12);
        assert.equal(fluids, false);
        return {entity: this.aimed || null};
    }
    getMaxHealth() { return 20; }
    getSoundSource() { return 'players'; }
    getPersistentData() { return this.data; }
    isRemoved() { return !!this.removed; }
    distanceToSqr(e) { return (this.x - e.x) ** 2 + (this.z - e.z) ** 2; }
    position() { return vector(this.x, this.getY(), this.z); }
    getEyePosition() { return vector(this.x, this.getY() + 1.62, this.z); }
    getLookAngle() { return vector(...(this.look || [0, 0, -1])); }
    getDeltaMovement() { return vector(0, 0, 0); }
    sendData(channel, {json}) { this.outbox.push({channel, value: JSON.parse(json)}); }
}
class Player extends Living {}
class Villager extends Living {}
class Projectile {
    constructor(location, velocity) { this.location = location; this.velocity = velocity; }
    position() { return vector(...this.location); }
    getDeltaMovement() { return vector(...this.velocity); }
}
class Arrow extends Projectile {}
// Item tag lookups for melee classification: a tag key carries its namespaced id, a stack lists its tags.
class ResourceLocation {
    constructor(id) {
        if (!/^([a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(id)) throw new Error('ResourceLocationException: ' + id);
        this.id = id.includes(':') ? id : 'minecraft:' + id;
    }
    toString() { return this.id; }
}
// Like the game's ItemStack: `is` is unusable from this Rhino (overloads), so the script reads getTags().
const heldItem = (...tags) => ({isEmpty: () => tags[0] === undefined, is: () => { throw new Error('ambiguous overload'); },
    getTags: () => ({toArray: () => tags.map(id => ({location: () => id}))})});
class ThrownPotion extends Projectile {
    constructor(level, stack) { super([0, 65, 0], [0, 0, 0]); this.level = level; this.stack = stack; }
    getItem() { return this.stack; }
    getBoundingBox() { return {inflate: radius => ({radius})}; }
}
// Semantics and geometry sidecars (LLM cache, author model.semantics.json, model.geometry.json) a config may pass
// as __sidecars: {path: object}; nothing else exists.
function sidecarFile(sidecars, file) {
    const value = sidecars && Object.hasOwn(sidecars, file) ? sidecars[file] : null;
    return value ? JSON.stringify(value) : null;
}
function setup(configOverride = config, clientConfig = configOverride, modelName = model, materialApi = true,
        styledOverlayApiAvailable = true) {
    let serial = 0;
    const morphWrites = [], cutouts = [], cutoutPatches = new Map(), overlays = [], canvasCalls = [], rayCalls = [], rayHits = [], sounds = [], particles = [];
    const verifyLogs = [];
    const transitionListeners = new Map();
    const mobs = [];
    const server = {tickCount: 0, getEntities: () => list(mobs),
        getPlayerList: () => ({getPlayer: uuid => mobs.find(m => m instanceof Player && m.uuid === uuid && !m.removed)})};
    const level = {dimension: 'overworld', server, getTime: () => server.tickCount, isClientSide: () => false,
        getEntity: id => mobs.find(m => (m.id === id || m.uuid === id) && !m.removed),
        getEntitiesWithin: ({x, z, radius}) => list(mobs.filter(e => Math.abs(e.x - x) <= radius && Math.abs(e.z - z) <= radius)),
        getEntitiesOfClass: () => list(mobs.filter(e => e instanceof Living)),
        playSound: (...args) => sounds.push(args), sendParticles: (...args) => particles.push(args)};
    const npc = new Living(level, 1, modelName, 0, 0);
    const far = new Player(level, 2, null, 2, 0);
    const near = new Player(level, 3, null, 1, 0);
    mobs.push(npc, far, near);
    const clientOutbound = [], fragmentDraws = [], erosionDraws = [];
    const clientPlayer = {sendData: (channel, {json}) => clientOutbound.push({channel, value: JSON.parse(json)})};
    function weights(entity, selected) {
        if (!entity.weights.has(selected)) entity.weights.set(selected, new HashMap());
        return entity.weights.get(selected);
    }
    const morphApi = {
        register: (id, listener) => transitionListeners.set(id, listener),
        unregister: id => transitionListeners.delete(id),
        getMorphWeights: weights,
        getHiddenMaterials(e) { return e.hiddenMaterials || new HashSet(); },
        setMaterialsHidden(e, selected, changes) {
            if (e.rejectMaterials) return false;
            if (!e.hiddenMaterials) e.hiddenMaterials = new HashSet();
            changes.forEach((hidden, material) => hidden ? e.hiddenMaterials.add(material) : e.hiddenMaterials.delete(material));
            return true;
        },
        setMorphWeight(e, selected, name, value) {
            morphWrites.push(['single', selected, name, value]);
            weights(e, selected).set(name, value);
            return true;
        },
        setMorphWeights(e, selected, changes) {
            if (e.rejectMorphs) return false;
            morphWrites.push(['set', selected, Object.fromEntries(changes)]);
            for (const [k, v] of changes) weights(e, selected).set(k, v);
            return true;
        },
        clearMorphWeight(e, selected, name) {
            morphWrites.push(['clear', selected, name]);
            weights(e, selected).delete(name);
            return true;
        }
    };
    const morphApiForRuntime = materialApi ? morphApi : new Proxy(morphApi, {
        get(target, name, receiver) {
            if (name === 'getHiddenMaterials' || name === 'setMaterialsHidden')
                throw new TypeError('Java method not found: ' + String(name));
            return Reflect.get(target, name, receiver);
        }
    });
    const overlayApi = {
        clear: (...args) => overlays.push(['clear', ...args]),
        putDetailed: (...args) => { overlays.push(['putDetailed', ...args]); return true; },
        putStyled: (...args) => { overlays.push(['putStyled', ...args]); return true; }
    };
    const overlayApiForRuntime = styledOverlayApiAvailable ? overlayApi : new Proxy(overlayApi, {
        get(target, name, receiver) {
            if (name === 'putStyled') throw new TypeError('Java method not found: putStyled');
            return Reflect.get(target, name, receiver);
        }
    });
    const classes = new Map(Object.entries({
        KubeJS: {getStartupScriptManager: () => ({firstLoad: true})}, LivingEntity: Living, ServerPlayer: Player,
        Projectile, AbstractArrow: Arrow, ThrownPotion,
        TagKey: {create: (registry, location) => ({registry, id: String(location), location: () => String(location)})}, Registries: {ITEM: 'item'},
        ResourceLocation,
        HashMap, HashSet, ArrayList: ArrayListJava, WeakHashMap: WeakMapJava, Float: {valueOf: Number}, Boolean: {TRUE: true, FALSE: false},
        ThrownPotion,
        CompoundTag: Compound, ListTag, DoubleTag: {valueOf: Number}, StringTag: {valueOf: String},
        UUID: {randomUUID: () => 'token-' + ++serial, fromString: String},
        StringArgumentType: {word: () => 'word', getString: (ctx, name) => ctx.args[name]},
        DoubleArgumentType: {doubleArg: min => min, getDouble: (ctx, name) => ctx.args[name]},
        IntegerArgumentType: {integer: (min, max) => ({min, max}), getInteger: (ctx, name) => ctx.args[name]},
        Component,
        ModelStateApi: {getState: e => e.model ? {modelId: () => e.model} : null},
        ServerModelRegistry: {modelName: id => mobs.find(e => e.uuid === id)?.selected || ''},
        BodyMorphTransitionApi: morphApiForRuntime,
        DamageTypeTags: {IS_PROJECTILE: 'projectile', IS_FIRE: 'fire', IS_EXPLOSION: 'explosion'},
        SoundEvents: {WOOL_BREAK: 'wool'}, ParticleTypes: {CLOUD: 'cloud'},
        Minecraft: {getInstance: () => ({level, player: clientPlayer})}, Stage: {AFTER_SKY:'sky', AFTER_ENTITIES:'after'},
        SurfaceCutoutApi: {
            forDraw(e) {
                const patches = Array.from(cutoutPatches.values()).filter(patch => patch.entity === e);
                return {size: () => patches.length, get: index => patches[index]};
            },
            clearModel(e, selected) {
                cutouts.push(['clearModel', e.id, selected]);
                for (const [key, patch] of cutoutPatches) if (patch.entity === e && patch.modelName === selected) cutoutPatches.delete(key);
            },
            clear(e, selected, id) {
                cutouts.push(['clear', e.id, selected, id]);
                cutoutPatches.delete(String(e.uuid) + '|' + selected + '|' + id);
            },
            setCloth(model, materials, anchors) {
                cutouts.push(['cloth', model, Array.from(materials), Array.from(anchors)]);
                return true;
            },
            clearCloths(model) { cutouts.push(['clearCloths', model]); },
            putMaterials(e, selected, id, materials, ...args) {
                cutouts.push(['put', e.id, selected, id, Array.from(materials), ...args]);
                cutoutPatches.set(String(e.uuid) + '|' + selected + '|' + id, {entity:e,modelName:selected,keyName:id,
                    model() { return this.modelName; },key() { return this.keyName; }});
                return true;
            }
        },
        SurfaceCanvasApi: {CHANNEL_BLOOD:2,CHANNEL_DIRT:1,CHANNEL_PAINT:16,BRUSH_DRIP:2,BRUSH_SPONGE:4,
            DECAL_CUT:1,DECAL_BRUISE:2,DECAL_BURN:3,DECAL_PUNCTURE:4,DECAL_BANDAGE:5,DECAL_STRIP:6,
            stampMask(...args) { canvasCalls.push(['stampMask',...args]); return {hitAny: () => true}; },eraseMask() { return {hitAny: () => true}; },
            stampPaint(...args) { canvasCalls.push(['stampPaint',...args]); return {hitAny: () => true}; },depositAmbientDirt() {},setAmbientDirt() {},
            setDecalsJson(...args) { canvasCalls.push(['setDecalsJson',...args]); },stampHeat() {},clearChannels(...args) { canvasCalls.push(['clearChannels',...args]); },channelCoverage() { return 0.2; },sampleChannel() { return 0; },hasContent() { return false; }},
        ModelRaycastApi: {raycastModel(e, selected, ...ray) {
            rayCalls.push({entity: e, model: selected, ray});
            const hit = rayHits.shift();
            if (!hit) return {orElse: () => null};
            const t = hit.fraction ?? .3;
            return {orElse: () => ({modelId: () => selected, materialName: () => hit.material,
                materialIndex: () => configOverride.models[selected].materialNames.indexOf(hit.material),
                boneName: () => hit.bone || '上半身2',
                restPosition: () => vector(...hit.rest), modelPosition: () => vector(...(hit.pmx || hit.rest)),
                worldPosition: () => vector(...ray.slice(0, 3).map((v, i) => v + t * (ray[i + 3] - v))),
                fraction: () => t})};
        }}
    }));
    if (clientConfig.__renderFragments) classes.set('ClothFragmentApi',{
        emit(entity, model, payload, dx, dy, dz, partial) {
            fragmentDraws.push({entity, model, batches:JSON.parse(payload), motion:[dx,dy,dz], partial,
                installedCutouts:cutoutPatches.size});
            return 1;
        },
        render() {}
    });
    if (clientConfig.__renderFragments) classes.set('ModelMorphPreviewApi',{
        setOwned(e, morph, weight, owner) { morphWrites.push(['preview',e,morph,weight,owner]); return true; },
        releaseOwned(e, owner) { morphWrites.push(['releasePreview',e,owner]); return true; }
    });
    if (configOverride.__erosion) {
        level.getBlockState = pos => ({getBlock: () => ({builtInRegistryHolder: () => ({key: () => ({
            location: () => level.magmaAt?.(pos) ? 'minecraft:magma_block' : 'minecraft:stone'
        })})})});
        level.getFluidState = pos => ({getType: () => ({isSame: fluid => fluid === 'lava' && level.lavaAt?.(pos)}),
            getHeight: () => 1});
        npc.isInWater = () => !!npc.wet;
        classes.set('BlockPos',{containing: (x,y,z) => [x,y,z].map(Math.floor)});
        classes.set('Fluids',{LAVA:'lava'});
        classes.set('SurfaceErosionApi',{
            defineField: () => true,
            set(entity, model, field, materials, progress, rates, active) {
                erosionDraws.push({entity, model, field, materials:plain(materials), progress:plain(progress), rates:plain(rates), active});
                return true;
            },
            clear(entity, model, materials) { erosionDraws.push({entity, model, clear:plain(materials)}); }
        });
    }
    if (configOverride.__classes) for (const [name, value] of Object.entries(configOverride.__classes)) classes.set(name, value);
    function context(client) {
        const handlers = {}, global = {};
        const on = (name, fn) => { handlers[name] = fn; };
        const logger = {...console, info: message => verifyLogs.push(message), error: message => verifyLogs.push(message)};
        const rhinoMath = Object.create(Math);
        Object.defineProperty(rhinoMath, 'PI', {value: undefined});
        const ctx = vm.createContext({global, console: logger, Math: rhinoMath,
            Java: {loadClass(name) { const result = classes.get(name.split(/[.$]/).pop()); assert.ok(result, name); return result; }},
            JsonIO: {readString: file => /model_semantics|model_sidecars|^3d-skin\//.test(String(file))
                ? sidecarFile((client ? clientConfig : configOverride).__sidecars, String(file))
                : String(file).includes('battle_damage_erosion') && configOverride.__erosion
                ? script('config/battle_damage_erosion.json') : String(file).includes('battle_damage_regions')
                ? JSON.stringify((client ? clientConfig : configOverride).__regions || {})
                : String(file).includes('battle_damage_surface')
                    ? surfaceFile((client ? clientConfig : configOverride).__surface)
                    : JSON.stringify(client ? clientConfig : configOverride)},
            Platform: {isClientEnvironment: () => client},
            ForgeEvents: {onEvent: on}, NetworkEvents: {dataReceived: on},
            Utils: {server}, CreatureChatEvents: {onScriptUnload(fn) {
                if (handlers.scriptUnload) throw new Error('Expected a single script unload registration');
                on('scriptUnload', () => { delete handlers.scriptUnload; fn(); });
            }},
            EntityEvents: {spawned: fn => on('spawned', fn)}, PlayerEvents: {respawned: fn => on('respawned', fn)},
            ClientEvents: {tick: fn => on('clientTick', fn)},
            ServerEvents: {tick: fn => on('serverTick', fn), loaded: fn => on('loaded', fn),
                unloaded: fn => on('unloaded', fn), commandRegistry: fn => on('commands', fn)}
        });
        vm.runInContext(script('startup_scripts/battle_damage_events.js'), ctx);
        vm.runInContext(script('startup_scripts/skin_paths.js'), ctx);
        vm.runInContext(script('startup_scripts/model_garments.js'), ctx);
        vm.runInContext(script('startup_scripts/model_sidecars.js'), ctx);
        function reload() {
            vm.runInContext(script(client ? 'client_scripts/battle_damage.js' : 'server_scripts/cchat/actions/battle_damage.js'), ctx);
        }
        reload();
        return {handlers, global, reload, classes};
    }
    const s = context(false), c = context(true);
    function hurt({entity = npc, damage = 1, type = 'arrow', direct = new Arrow([0, 65.39, .3], [0, 0, -1]),
                   source = null, tags = [], canceled = false} = {}) {
        const event = {getAmount: () => event.amount, amount: damage, canceled, isCanceled: () => event.canceled, getEntity: () => entity,
            getSource: () => ({getDirectEntity: () => direct, getEntity: () => direct, is: tag => tags.includes(tag),
                getSourcePosition: () => source && vector(...source), getMsgId: () => 'different_display_name',
                typeHolder: () => ({unwrapKey: () => ({orElse: () => ({location: () => ({getPath: () => type})})})})})};
        s.handlers[damageEvent](event);
        return event;
    }
    function advance(ticks) {
        for (let i = 0; i < ticks; i++) { server.tickCount++; s.handlers.serverTick({server}); c.handlers.clientTick(); }
    }
    function watch(player, entity = npc) { s.handlers[startEvent]({getTarget: () => entity, getEntity: () => player}); }
    function unwatch(player, entity = npc) { s.handlers[stopEvent]({getTarget: () => entity, getEntity: () => player}); }
    function render(after = true) {
        const event = stage => ({getStage: () => ({equals: value => value === stage}), getPartialTick: () => 0.6,
            getCamera: () => ({getPosition: () => vector(0,0,0)}), getPoseStack: () => ({last: () => ({pose: () => ({})})})});
        if (after === 'sky') { c.handlers[renderEvent](event('sky')); return; }
        if (after) c.handlers[renderEvent](event('after'));
    }
    function deliver(player = near) {
        for (const packet of player.outbox.splice(0)) {
            if (c.handlers[packet.channel]) c.handlers[packet.channel](nbtPacket(packet.value));
        }
    }
    function report(packet, player = near) { s.handlers[channels('hit')]({...nbtPacket(packet.value), player}); }
    function wear(part, target = npc, profileId = 'rest:reimu_clothes', damageData = null) {
        const rule = profiles[profileId].transitions.find(r => r.id === 'rest:reimu_wear_' + part);
        const {name, from, to} = rule.set_morph;
        assert.equal(weights(target, target.model).get(name), from);
        weights(target, target.model).set(name, to);
        const fact = new Map(Object.entries({profileId, gesture: rule.gesture, ruleId: rule.id,
            model: target.model, player: near.uuid, target: target.uuid, item: rule.item, morph: name,
            fromWeight: from, weight: to, itemTag: {getString: key => key === 'rest_garment_damage' ? damageData || '' : ''}}));
        for (const listener of transitionListeners.values()) listener(fact);
    }
    return {npc, near, far, mobs, level, s, c, hurt, advance, watch, unwatch, render, deliver, report,
        wear, transitionListeners, morphWrites, weights, cutouts, cutoutPatches, rayCalls, rayHits, clientOutbound, sounds, particles, verifyLogs,
        overlays, canvasCalls, fragmentDraws, erosionDraws, api: s.global.restBattleDamage, state: (e = npc) => s.global.restBattleDamage.getState(e)};
}

test('fire keeps spreading from where it caught, and clients grow the burn with an ember edge before the next tick', () => {
    const f = setup();
    f.watch(f.near); f.advance(1); f.deliver();
    const fire = () => f.hurt({type: 'in_fire', direct: null, tags: ['fire']});
    fire(); f.advance(7); f.deliver();
    const first = f.state().holes.filter(h => h.edgeRgb === config.styles.fire.edgeRgb);
    assert.equal(first.length, 1, 'the fire catches at one spot');
    const caught = first[0], key = 'rest:battle_damage/' + caught.id;
    assert.ok(f.state().fires.some(row => row[0] === caught.id), 'the burn is announced as spreading');
    const puts = () => f.cutouts.filter(c => c[0] === 'put' && c[3] === key);
    f.advance(30);
    const grown = puts().map(c => c[8]);
    assert.ok(grown.length >= 10, 'the burn is redrawn every tick while it spreads: ' + grown.length);
    for (let i = 1; i < grown.length; i++) assert.ok(grown[i] >= grown[i - 1] - 1e-9, 'it only grows');
    assert.ok(grown[0] < caught.radii[0] * 0.5, 'from a spark');
    assert.ok(Math.abs(grown.at(-1) - caught.radii[0]) < 1e-9, 'to the synced size');
    assert.ok(puts().slice(0, 5).some(c => c[14] !== caught.edgeRgb), 'the edge glows while it spreads');
    assert.equal(puts().at(-1)[14], caught.edgeRgb, 'and cools to char');

    // The body turns, so a fresh fire hit would land elsewhere; it spreads the burn that is already there.
    f.npc.yBodyRot = 120;
    fire(); f.advance(7); f.deliver();
    const after = f.state().holes.filter(h => h.edgeRgb === config.styles.fire.edgeRgb);
    assert.equal(after.length, 1, 'still one burn');
    assert.equal(after[0].id, caught.id);
    assert.ok(after[0].radii[0] > caught.radii[0], 'and it is larger');
    const before = puts().length;
    f.advance(20);
    const second = puts().slice(before).map(c => c[8]);
    assert.ok(second.length > 3 && second[0] >= caught.radii[0] - 1e-6, 'it grows on from the earlier size, not from a spark');
    assert.ok(!f.near.outbox.some(p => p.channel === channels('sync') && p.value.fragments), 'a burn that cuts nothing loose throws no cloth');
});

test('with MmdSkin 0.9.52 a burn is put once and animated by the shader, and flames follow its front', () => {
    const flamesOn = structuredClone(config);
    flamesOn.erosion.spread.flames.enabled = true;
    const f = setup(flamesOn);
    const animations = [], flames = [], pointCalls = [];
    f.c.global.restBurnFlames = {update: (key, points, heat) => flames.push({key, points, heat}), stop: key => flames.push({key, stop: true})};
    const api = f.c.classes.get('SurfaceCutoutApi');
    api.animate = (e, model, key, growFrom, growTicks, coolTicks, low, high, glow) => {
        animations.push({key, growFrom, growTicks, coolTicks, low, high, glow});
        return true;
    };
    f.c.classes.set('SurfacePointApi', {worldPoints(e, model, rest, normals) {
        pointCalls.push({rest: Array.from(rest), normals: Array.from(normals)});
        const out = [];
        for (let i = 0; i < rest.length; i += 3) out.push(rest[i] / 10, rest[i + 1] / 10, rest[i + 2] / 10, 0, 0, 1);
        return out;
    }});
    f.c.reload();
    f.watch(f.near); f.advance(1); f.deliver();
    const fire = () => f.hurt({type: 'in_fire', direct: null, tags: ['fire']});
    fire(); f.advance(7); f.deliver();
    const caught = f.state().holes.find(h => h.edgeRgb === config.styles.fire.edgeRgb), key = 'rest:battle_damage/' + caught.id;
    const puts = () => f.cutouts.filter(c => c[0] === 'put' && c[3] === key);
    assert.equal(animations.length, 1, 'one animation per fire step');
    assert.equal(animations[0].key, key);
    assert.ok(animations[0].growFrom > 0 && animations[0].growFrom < 0.5, 'from a spark: ' + animations[0].growFrom);
    assert.ok(animations[0].glow > 0 && animations[0].growTicks >= 1);
    assert.equal(puts().length, 1, 'put once, at the final size');
    assert.ok(Math.abs(puts()[0][8] - caught.radii[0]) < 1e-9);
    for (let i = 0; i < 12; i++) { f.advance(1); f.render(); }
    assert.equal(puts().length, 1, 'no per-tick re-puts while it grows');
    assert.ok(pointCalls.length >= 6, 'front points requested each tick: ' + pointCalls.length);
    // Front points lie on the hole's edge at the shown size, in its cloth plane.
    const n = caught.normal || [0, 0, 1];
    for (let i = 0; i < pointCalls[0].rest.length; i += 3) {
        const d = [0, 1, 2].map(k => pointCalls[0].rest[i + k] - caught.center[k]);
        assert.ok(Math.abs(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) < 1e-6, 'in the cloth plane');
        const e = d.reduce((s, v, k) => s + (v / caught.radii[k]) ** 2, 0);
        assert.ok(e < caught.strength + 1e-6 && e > 0, 'inside the final edge');
    }
    assert.ok(flames.some(row => row.key && row.points && row.points.length && row.heat === 1), 'flames get world points');
    for (let i = 0; i < 40; i++) f.advance(1);
    f.render();
    assert.ok(flames.some(row => row.stop), 'flames stop when the burn has cooled');
});

test('nearest tracking client probes AFTER_ENTITIES and returns an exact rest anchor and grouped material array', () => {
    const f = setup();
    f.watch(f.far);
    f.watch(f.near);
    f.advance(1);
    f.hurt();
    assert.equal(f.far.outbox.filter(p => p.channel === channels('probe')).length, 0);
    const probe = f.near.outbox.find(p => p.channel === channels('probe')).value;
    assert.equal(probe.ray[2], 1.1);
    assert.ok(Math.abs(probe.ray[5] + 1.1) < 1e-10);
    const rest = [0.19, 14.8, 1.1];
    f.rayHits.push({material: '外褂', rest});
    f.deliver(); f.render(false);
    assert.equal(f.rayCalls.length, 0);
    f.render();
    const hit = f.clientOutbound.pop();
    assert.equal(hit.value.token, probe.token);
    f.report(hit, f.far);
    assert.equal(f.state().holes.length, 0);
    f.report({...hit, value: {...hit.value, materialIndex: 5}});
    f.report({...hit, value: {...hit.value, rest: [40, 40, 40]}});
    f.report({...hit, value: {...hit.value, world: [20, 10, 4]}});
    assert.equal(f.state().holes.length, 0);
    f.report(hit); f.report(hit);
    assert.equal(f.state().parts.coat.durability, 95);
    assert.deepEqual(plain(f.state().holes[0].center), rest);
    f.deliver();
    assert.deepEqual(f.cutouts.at(-1).slice(3, 5), ['rest:battle_damage/h1', parts.coat.materials]);
    const visible = f.c.global.restBattleDamageClient.getState(f.npc);
    assert.deepEqual(plain(visible.holes[0].center), rest);
    assert.equal(visible.injuries.length, 0, 'a hit on intact cloth only wears it');
});

test('client battle damage renders cutouts without owning surface decals', () => {
    const f = setup(config, config, model, true, false);
    f.watch(f.near);
    assert.ok(f.api.applyDamage(f.npc, {part: 'coat', damage: 4, rest: [0.19, 14.8, 1.1]}));
    f.deliver();
    assert.equal(f.overlays.length, 0);
});

test('wound materials and skin bounds exactly match each configured base PMX mesh', () => {
    for (const [name, expectedMaterials] of [
        ['博麗霊夢 ver3.00 -整合包版本', ['肌']],
        ['博麗霊夢r18-私模', ['身体']],
        ['宝改-幽々子', ['肌1', '肌2']]
    ]) {
        const configured = config.models[name];
        assert.deepEqual(configured.woundMaterials, expectedMaterials, name);
        assert.ok(configured.woundMaterials.every(material => configured.skinMaterials.includes(material)), name);
        const pmx = readPmx(path.join(root, configured.pmx));
        const bounds = measure(pmx, expectedMaterials).restBounds;
        assert.deepEqual(configured.skinBounds, bounds, name);
    }
    assert.equal(config.wounds.maxSkinDistance, 1.8);
    assert.equal(config.wounds.maxSurfacePatches, 8);
});

test('accessory and footwear hits damage garments without creating skin wounds', () => {
    for (const partId of ['bow', 'shoes']) {
        const f = setup();
        const part = baseModel.parts[partId];
        assert.equal(part.canInjure, false);
        f.api.applyDamage(f.npc, {part: partId, damage: 2, style: 'slash', rest: part.fallbackCenter});
        const state = f.state();
        assert.ok(state.parts[partId].durability < part.maxDurability, partId);
        assert.ok(state.holes.some(hole => hole.part === partId), partId);
        assert.equal(state.injuries.length, 0, partId);
        assert.equal(state.bloodStains.length, 0, partId);
    }

    const yuyukoId = '宝改-幽々子', yuyuko = setup(config, config, yuyukoId);
    const hat = config.models[yuyukoId].parts.hat;
    assert.equal(hat.canInjure, false);
    yuyuko.api.applyDamage(yuyuko.npc, {part: 'hat', damage: 2, style: 'slash', rest: hat.fallbackCenter});
    assert.ok(yuyuko.state().holes.some(hole => hole.part === 'hat'));
    assert.equal(yuyuko.state().injuries.length, 0);
    assert.equal(yuyuko.state().bloodStains.length, 0);
});

test('far skirt hem damage keeps its cutout but drops the unreachable skin wound', () => {
    const f = setup();
    const hem = [0, 8, 4.4];
    const bounds = baseModel.skinBounds;
    const clamped = hem.map((value, axis) => Math.max(bounds.min[axis], Math.min(bounds.max[axis], value)));
    assert.ok(Math.sqrt(hem.reduce((sum, value, axis) => sum + (value - clamped[axis]) ** 2, 0)) > config.wounds.maxSkinDistance);
    f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 2, style: 'slash', rest: hem});
    const state = f.state();
    assert.ok(state.holes.some(hole => hole.part === 'red_skirt'));
    assert.equal(state.injuries.length, 0);
    assert.equal(state.bloodStains.length, 0);
});

// Intact cloth only wears; the skin under it takes the attack's wound once the cloth there is open. The first hit tears
// the hole, the second lands through it.
function throughHole(f, options) {
    f.api.applyDamage(f.npc, options);
    return f.api.applyDamage(f.npc, options);
}

test('torso injury projects onto skin bounds and command status reports injury and blood counts', () => {
    const f = setup();
    throughHole(f, {part: 'coat', damage: 2, style: 'slash', rest: [0, 14.7, 2]});
    const state = f.state();
    assert.equal(state.injuries.length, 1);
    assert.equal(state.bloodStains.length, 1);
    const injury = state.injuries[0].center;
    assert.ok(injury.every((value, axis) => value >= baseModel.skinBounds.min[axis] && value <= baseModel.skinBounds.max[axis]));
    assert.ok(state.bloodStains[0].center.every((value, axis) =>
        value >= baseModel.skinBounds.min[axis] && value <= baseModel.skinBounds.max[axis]));
    const {messages, run} = admin(f, f.near);
    assert.equal(run('status'), 1);
    assert.match(messages.at(-1), /伤痕 1/);
    assert.match(messages.at(-1), /血污 20%/);
    assert.match(messages.at(-1), / · 破洞 1/);
});

test('r18 wounds and bandages are submitted as unified surface decals', () => {
    const modelName = '博麗霊夢r18-私模';
    const f = setup(config, config, modelName);
    f.watch(f.near);
    f.advance(1);
    const xValues = [-1.8, -1.2, -0.6, 0, 0.6, 1.2, 1.8];
    xValues.forEach((x, index) => throughHole(f, {
        part: 'coat', damage: 2, style: 'slash', rest: [x, 13.1 + index * 0.18, 1.4]
    }));
    const injuries = f.state().injuries;
    assert.ok(injuries.length >= 5);
    assert.ok(wrapOver(f, injuries[0]));
    f.deliver();
    const decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    assert.ok(decals.some(decal => decal.style === 6));
    assert.ok(decals.every(decal => config.models[modelName].materialNames.includes(decal.material)));
});

test('hit estimates follow the drawn model scale: player-sized types match it, a giant scales by its hitbox', () => {
    const at = (height, y) => {
        const f = setup();
        f.npc.getType = () => ({getDimensions: () => ({height})});
        f.hurt({direct: new Arrow([0, 64 + y, .3], [0, 0, -1])});
        f.advance(1);
        return f.state().holes[0];
    };
    // A villager-sized type keeps the player proportion: 0.09 blocks per PMX unit, not fallbackHeight over the hitbox.
    const chest = at(1.95, 1.3);
    assert.ok(chest && Math.abs(chest.center[1] - 1.3 / 0.09) < 1.6, 'got ' + chest?.center[1]);
    // minecraft:giant is 12 blocks tall: the same 1.3 blocks is low on its 6.7x model.
    const low = at(12, 1.3);
    assert.ok(low && low.center[1] < 1.3 / 0.09 / 3, 'got ' + low?.center[1]);
});

test('probe timeout and no observer use captured directional and height fallback', () => {
    const f = setup();
    f.watch(f.near);
    f.hurt({direct: new Arrow([0, 64.68, .3], [0, 0, -1])});
    const probe = f.near.outbox.find(p => p.channel === channels('probe')).value;
    assert.equal(probe.fallbackPart, 'red_skirt');
    f.advance(5);
    assert.equal(f.state().holes.length, 0);
    f.advance(1);
    assert.deepEqual(plain(f.state().holes[0].center), probe.fallbackRest);
    f.deliver(); f.render(); f.report(f.clientOutbound.pop());
    assert.equal(f.state().parts.red_skirt.durability, 115);
    f.unwatch(f.near);
    f.npc.yBodyRot = 90;
    f.hurt({direct: new Arrow([-0.3, 65.49, 0], [1, 0, 0])});
    f.advance(1);
    assert.ok(f.state().holes.some(h => h.part === 'coat' && h.center[2] > 0));
});

test('a fast arrow probe crosses the target even when damage fires before its position advances', () => {
    const f = setup();
    f.watch(f.near);
    f.hurt({direct: new Arrow([0, 65.49, 3.6], [0, 0, -4])});
    const probe = f.near.outbox.find(packet => packet.channel === channels('probe')).value;
    assert.deepEqual(probe.ray, [0, 65.49, 0.8, 0, 65.49, -1.4]);
    assert.equal(probe.fallbackPart, 'coat');
});

test('melee probes follow the attacker look ray through the target collision box', () => {
    const f = setup();
    const attacker = new Player(f.level, 9, null, 0, 4);
    attacker.look = [0, -0.12, -1];
    f.mobs.push(attacker);
    f.watch(f.near);
    f.hurt({type: 'player_attack', direct: attacker});
    const probe = f.near.outbox.find(packet => packet.channel === channels('probe')).value;
    assert.equal(probe.ray[0], attacker.x);
    assert.equal(probe.ray[1], attacker.getEyePosition().y());
    assert.equal(probe.ray[2], attacker.z);
    assert.ok(probe.ray[4] < probe.ray[1]);
    assert.ok(probe.ray[5] < 0.5);
    assert.equal(probe.style, 'melee');
});

test('combat damage keeps finite model coordinates when installed Rhino omits Math.PI', () => {
    const f = setup();
    const attacker = new Player(f.level, 10, null, 0, 4);
    attacker.look = [0, -0.12, -1];
    f.mobs.push(attacker);
    f.hurt({type: 'player_attack', direct: attacker, damage: 6});
    f.advance(config.probeTimeoutTicks + 1);
    const holes = f.state().holes;
    assert.ok(holes.length > 0);
    assert.ok(holes.every(hole => hole.center.every(Number.isFinite)));
});

test('selected player binds through the F8 registry, gets self snapshots, and retains NBT across clone', () => {
    const f = setup();
    f.near.selected = model;
    f.advance(1);
    assert.ok(f.near.outbox.some(packet => packet.channel === channels('sync') && packet.value.targetUuid === f.near.uuid));
    f.api.applyDamage(f.near, {part: 'left_sleeve', damage: 30});
    const next = new Player(f.level, f.near.id, null, f.near.x, f.near.z);
    next.selected = model;
    f.s.handlers[cloneEvent]({getOriginal: () => f.near, getEntity: () => next});
    f.near.removed = true;
    f.mobs.push(next);
    f.s.handlers.respawned({player: next});
    f.advance(1);
    assert.ok(f.state(next).parts.left_sleeve.hiddenByDamage);
    assert.equal(f.weights(next, model).get(parts.left_sleeve.hideMorph), 1);
});

test('a hit on bare skin wounds it with the attack\'s own kind and opens no cloth', () => {
    const f = setup();
    f.watch(f.near);
    function skin(rest, type = 'arrow') {
        f.hurt({type}); f.rayHits.push({material: '肌', rest}); f.deliver(); f.render(); f.report(f.clientOutbound.pop());
    }
    skin([1.0, 15.55, 1.35]);
    let state = f.state();
    assert.equal(state.holes.length, 0, 'no cloth was hit');
    assert.equal(state.injuries.length, 1);
    assert.equal(state.injuries[0].kind, 'puncture', 'an arrow punctures bare skin');
    assert.ok(state.bloodStains.length >= 1, 'and it bleeds');
    assert.equal(f.api.applyDamage(f.npc, {part: '肌', damage: 99}), null, 'skin is not a garment');
    f.deliver();
    assert.ok(f.cutouts.filter(op => op[0] === 'put').every(op => !op[4].includes('肌')));
});

test('a blow on intact cloth only wears it: at most a bruise under it, and fire does not burn through', () => {
    const f = setup();
    f.api.applyDamage(f.npc, {part: 'coat', damage: 2, style: 'slash', rest: [0, 14.7, 1]});
    assert.ok(f.state().holes.length >= 1, 'the cloth tears');
    assert.equal(f.state().injuries.length, 0, 'a light blow leaves the skin alone');
    const g = setup();
    g.api.applyDamage(g.npc, {part: 'coat', damage: 8, style: 'slash', rest: [0, 14.7, 1]});
    assert.ok(g.state().injuries.length >= 1);
    assert.ok(g.state().injuries.every(w => w.kind === 'bruise'), 'a hard blow bruises, it does not cut through intact cloth');
    assert.equal(g.state().bloodStains.length, 0, 'a bruise does not bleed');
    const h = setup();
    h.api.applyDamage(h.npc, {part: 'coat', damage: 8, style: 'fire', rest: [0, 14.7, 1]});
    assert.equal(h.state().injuries.length, 0, 'burning cloth burns the skin only once it is open');
    // Through the hole the same blow cuts.
    throughHole(g, {part: 'coat', damage: 8, style: 'slash', rest: [3, 14.7, 1]});
    assert.ok(g.state().injuries.some(w => w.kind === 'cut'));
});

test('where the garment is gone, a hit lands on the skin and wounds it', () => {
    const f = setup();
    f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 999});
    assert.ok(f.state().parts.left_sleeve.hidden, 'the sleeve is destroyed');
    const before = f.state().injuries.length;
    assert.ok(f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 3, style: 'slash'}));
    const after = f.state().injuries;
    assert.equal(after.length, before + 1);
    assert.equal(after.at(-1).kind, 'cut');
    assert.equal(after.at(-1).part, 'left_sleeve', 'filed under the garment that was there');
});

test('protected bloomers block transferred damage and ignore old damage on load', () => {
    const legacy = structuredClone(config);
    delete legacy.models[model].parts.drawers.damageable;
    delete legacy.models[model].woundSurfaces;
    const old = setup(legacy);
    old.api.applyDamage(old.npc, {part: 'drawers', damage: 35, count: 1, rest: [0, 10.9, 1]});
    assert.ok(old.state().holes.some(h => h.part === 'drawers'));

    const f = setup({...config, __surface: true});
    f.npc.data = old.npc.data;
    assert.ok(f.state().holes.every(h => h.part !== 'drawers'));
    const savedInjuries = plain(f.state().injuries.filter(w => w.part === 'drawers'));
    f.api.applyDamage(f.npc, {part: 'white_skirt', damage: 40, rest: [0, 10.9, 1]});
    const state = f.state();
    assert.equal(state.parts.drawers.durability, parts.drawers.maxDurability);
    assert.equal(state.parts.drawers.hiddenByDamage, false);
    assert.ok(state.holes.every(h => h.part !== 'drawers'));
    assert.deepEqual(plain(state.injuries.filter(w => w.part === 'drawers')), savedInjuries);
});

test('an inferred wound checks intervening cloth and sees through existing openings', () => {
    const settings = structuredClone(config);
    settings.singleCombatHole = true;
    const point = z => [0, 14.8, z, 0, 0, 1, 0.18];
    settings.__surface = {version: 1, spacing: 0.3, models: {[model]: {
        parts: {coat: point(1.1), sarashi: point(0.9)}, skin: point(0.7)
    }}};
    const attack = {part: 'coat', damage: 8, style: 'slash', rest: [0, 14.8, 1.1], side: [0, 0, 1]};
    const covered = setup(settings);
    assert.equal(covered.api.applyDamage(covered.npc, {...attack, part: 'sarashi', rest: [0, 14.8, 0.9]}), null,
        'an inferred hit on the wrap is blocked by the coat');
    covered.api.applyDamage(covered.npc, attack);
    covered.api.applyDamage(covered.npc, attack);
    assert.ok(covered.state().holes.some(h => h.part === 'coat'));
    assert.equal(covered.state().injuries.length, 0, 'intact wrap blocks both skin projections');
    assert.ok(covered.api.applyDamage(covered.npc, {...attack, part: 'sarashi', rest: [0, 14.8, 0.9]}));
    assert.equal(covered.state().injuries[0].material, 'その他', 'an aligned hole in the coat exposes the wrap');

    const opened = structuredClone(settings);
    delete opened.models[model].parts.sarashi.damageable;
    delete opened.models[model].woundSurfaces;
    const f = setup(opened);
    f.api.applyDamage(f.npc, {...attack, part: 'sarashi', damage: 6, rest: [0, 14.8, 0.9]});
    assert.ok(f.state().holes.some(h => h.part === 'sarashi'));
    f.api.applyDamage(f.npc, attack);
    f.api.applyDamage(f.npc, attack);
    assert.ok(f.state().injuries.some(w => w.kind === 'cut'), 'an aligned hole in both layers exposes the skin');
});

test('server lays the close ver3 instep picks on the actual face at the clicked coordinates', () => {
    const f = setup({...config, __surface: true});
    const from = [1.1751903057, 0.4812915474, 0.9139867246], to = [1.1849235773, 0.4454933584, 0.9720364988];
    const band = f.api.wrapPath(f.npc, from, to, 24);
    assert.ok(band && Math.abs(band.length - Math.hypot(...from.map((v,k) => v-to[k]))) < 1e-6);
    assert.deepEqual(plain(band.points), [...from, ...to]);
    assert.ok(f.api.addWraps(f.npc, [band]));
});

test('exposed bloomers keep wounds, blood and bandages on their own surface after reload', () => {
    const settings = structuredClone(config), material = 'ドロワーズ', rest = [0, 11, 1];
    const row = (z) => [-0.30, 0, 0.30].flatMap(x => [x, 11, z, 0, 0, 1, 0.18]);
    settings.__surface = {version: 1, spacing: 0.3, models: {[model]: {parts: {drawers: row(1)}, skin: row(0.8)}}};
    const f = setup(settings);
    f.api.applyDamage(f.npc, {part: 'drawers', damage: 6, style: 'arrow', rest});
    const state = f.state(), [wound] = state.injuries;
    assert.equal(wound.kind, 'puncture');
    assert.equal(wound.material, material);
    assert.equal(state.bloodStains[0].material, material);
    assert.equal(state.parts.drawers.durability, parts.drawers.maxDurability);
    assert.equal(state.holes.length, 0);
    const blood = f.canvasCalls.filter(call => call[0] === 'stampMask' && call[4] === 2);
    assert.ok(blood.length > 0 && blood.every(call => call[3] === material));

    const band = f.api.wrapPath(f.npc, [-0.3, 11, 1], [0.3, 11, 1], 2, material);
    assert.ok(band);
    assert.deepEqual([...f.api.addWraps(f.npc, [band]).covered], []);
    assert.deepEqual([...f.api.addWraps(f.npc, [band], material).covered], [wound.id]);

    const loaded = setup(settings);
    loaded.npc.data = f.npc.data.copy();
    const restored = loaded.state();
    assert.equal(restored.injuries[0].material, material);
    assert.equal(restored.bloodStains[0].material, material);
    assert.ok(restored.injuries[0].coverage > 0);
    assert.ok(loaded.api.removeWrapAt(loaded.npc, rest, undefined, material));
    assert.equal(loaded.state().injuries[0].coverage, 0);
});

test('a second model protects its own skin and restores its torn hat through its own wear rule', () => {
    const second = 'Kirisame Marisa (fixture)';
    const hat = {...parts.scarf, label: 'Hat', materials: ['肌'], hideMorph: 'morph_hat_hidden', penetrateTo: undefined};
    const cape = {...parts.right_sleeve, label: 'Cape', materials: ['Cape'], hideMorph: 'morph_cape_hidden',
        penetrateTo: undefined};
    const marisa = {...config.models[model], skinMaterials: ['BodySkin'], woundMaterials: ['BodySkin'], woundSurfaces: {},
        materialNames: ['BodySkin', '肌', 'Cape'],
        clothesProfileIds: ['pack:marisa_clothes'], wearRulePrefix: 'pack:marisa_wear_',
        loosenMorphs: {hat: 'morph_hat_loose'}, parts: {hat, cape}};
    const withModel = row => ({...config, models: {...config.models, [second]: {...row, garmentVariantParts: undefined}}});
    const unsafe = {...marisa, parts: {...marisa.parts, skin: {...hat, materials: ['BodySkin']}}};
    assert.throws(() => setup(withModel(unsafe)), /Unsafe or duplicate clothing material .*\/BodySkin/);
    for (const skinMaterials of [undefined, 'BodySkin', ['BodySkin', 1]]) {
        assert.throws(() => setup(withModel({...marisa, skinMaterials})), /skinMaterials to be an array of strings/);
    }
    for (const woundMaterials of [undefined, [], ['肌'], ['BodySkin', 1]]) {
        assert.throws(() => setup(withModel({...marisa, woundMaterials})), /woundMaterials to be non-empty and contained/);
    }
    for (const skinBounds of [{min:[0,0,0], max:[-1,1,1]}, {min:[0,0], max:[1,1,1]}]) {
        assert.throws(() => setup(withModel({...marisa, skinBounds})), /skinBounds with ordered finite min\/max vectors/);
    }
    for (const clothesProfileIds of ['pack:marisa_clothes', [''], [1]]) {
        assert.throws(() => setup(withModel({...marisa, clothesProfileIds})), /array of non-empty strings/);
    }
    assert.throws(() => setup(withModel({...marisa, clothesProfileId: 'pack:marisa_clothes'})), /Replace clothesProfileId/);
    assert.throws(() => setup(withModel({...marisa, damageStageThresholds: []})), /matching damage stage/);
    assert.throws(() => setup(withModel({...marisa, damageStageMorphs: 'morph'})), /matching damage stage/);
    assert.throws(() => setup(withModel({...marisa, parts: {hat, cape: {...cape, wearRuleId: 'pack:marisa_wear_hat'}}})),
        /Duplicate wear rule/);

    // Give only the client an unsafe allowlist entry to exercise its independent skin guard.
    const f = setup(withModel(marisa), withModel(unsafe));
    f.npc.model = second;
    f.watch(f.near);
    function hit(material, rest) {
        f.hurt({damage: 2});
        f.rayHits.push({material, rest});
        f.deliver();
        f.render();
        f.report(f.clientOutbound.pop());
    }
    hit('BodySkin', [0, 18, 1.2]);
    assert.equal(f.state().holes.length, 0);
    hit('肌', hat.fallbackCenter);
    const [opening] = f.state().holes;
    assert.equal(opening.part, 'hat');
    assert.deepEqual(plain(opening.materials), ['肌']);
    f.c.handlers[channels('sync')](nbtPacket({
        dimension: 'overworld', targetUuid: f.npc.uuid, entityId: f.npc.id, model: second, tick: 0,
        state: {...plain(f.state()), holes: [opening, {...opening, id: 'h99', part: 'skin', materials: ['BodySkin']}]}
    }));
    const client = f.c.global.restBattleDamageClient;
    assert.deepEqual(plain(client.getState(f.npc).holes.map(hole => hole.materials)), [['肌']]);
    assert.ok(f.cutouts.some(op => op[0] === 'put' && op[4].includes('肌')));
    assert.ok(!f.cutouts.some(op => op[0] === 'put' && op[4].includes('BodySkin')));

    const capeHole = f.api.applyDamage(f.npc, {part: 'cape', damage: 2}).holes.find(hole => hole.part === 'cape');
    f.api.applyDamage(f.npc, {part: 'hat', damage: 35});
    assert.equal(f.state().parts.hat.hiddenByDamage, true);
    const weights = f.weights(f.npc, second);
    weights.set('morph_hat_loose', .7);
    const listener = f.transitionListeners.get(wearListener);
    const fact = {profileId: 'pack:marisa_clothes', gesture: 'item_use', ruleId: 'pack:marisa_wear_hat',
        model: second, player: f.near.uuid, target: f.npc.uuid};
    for (const wrong of [{profileId: 'rest:reimu_clothes'}, {ruleId: 'rest:reimu_wear_hat'}, {gesture: 'tap'}]) {
        listener(new Map(Object.entries({...fact, ...wrong})));
        assert.equal(weights.get('morph_hat_loose'), .7);
        assert.equal(f.state().parts.hat.durability, 0);
    }
    weights.set(hat.hideMorph, 0); // The item-use transition runs before the wear listener.
    listener(new Map(Object.entries(fact)));
    assert.equal(weights.get('morph_hat_loose'), 0);
    assert.equal(f.state().parts.hat.durability, hat.maxDurability);
    assert.equal(f.state().parts.hat.hiddenByDamage, false);
    assert.deepEqual(plain(f.state().holes), plain([capeHole]));
    const saved = f.npc.data.getCompound(key);
    assert.equal(saved.getCompound('parts').getCompound('hat').getDouble('durability'), hat.maxDurability);
    assert.deepEqual(Array.from(saved.getList('holes'), row => row.getString('part')), ['cape']);
    f.deliver();
    assert.deepEqual(plain(client.getState(f.npc).holes), plain([capeHole]));
});

test('a Yuyuko-bound villager takes combat cutouts and mends without stage morphs', () => {
    const f = setup(), villager = new Villager(f.level, 4, yuyuko, 0, 0);
    f.mobs.push(villager);
    f.watch(f.near, villager);
    const obi = config.models[yuyuko].parts.obi;
    f.hurt({entity: villager, damage: 2});
    f.rayHits.push({material: '帯フリル2', rest: obi.fallbackCenter});
    f.deliver();
    f.render();
    f.report(f.clientOutbound.pop());
    f.deliver();
    const damaged = f.state(villager), [hole] = damaged.holes;
    assert.equal(hole.part, 'obi');
    assert.ok(damaged.parts.obi.durability < obi.maxDurability);
    assert.equal(damaged.stage, 0);
    assert.deepEqual(plain(damaged.ownedMorphs), []);
    assert.deepEqual(f.cutouts.find(op => op[0] === 'put').slice(1, 5),
        [villager.id, yuyuko, 'rest:battle_damage/' + hole.id, obi.materials]);
    const mended = f.api.mendHole(villager, hole.id, hole.strength);
    assert.equal(mended.parts.obi.durability, obi.maxDurability);
    assert.equal(mended.holes.length, 0);
    const clearStart = f.cutouts.length;
    f.deliver();
    assert.deepEqual(f.cutouts.slice(clearStart), [['clear', villager.id, yuyuko, 'rest:battle_damage/' + hole.id]]);
    assert.equal(f.c.global.restBattleDamageClient.getState(villager).holes.length, 0);
    assert.deepEqual(f.morphWrites, []);
});

test('migrated Reimu can re-equip destroyed underlayers through their item-use rules', () => {
    const f = setup();
    f.npc.model = migrated;
    const migratedParts = config.models[migrated].parts;
    for (const [id, suffix] of [['drawers', 'bloomers'], ['sarashi', 'chest_wrap']]) {
        const destroyed = f.api.applyDamage(f.npc, {part: id, damage: 50});
        const part = migratedParts[id], weights = f.weights(f.npc, migrated);
        assert.equal(destroyed.parts[id].hiddenByDamage, true);
        assert.equal(weights.get(part.hideMorph), 1);
        assert.equal(f.api.mendPart(f.npc, id, part.maxDurability), null);
        f.wear(suffix, f.npc, 'rest:reimu_underlayers');
        const repaired = f.state().parts[id];
        assert.equal(repaired.durability, part.maxDurability);
        assert.equal(repaired.hiddenByDamage, false);
        assert.equal(repaired.hidden, false);
        assert.equal(f.state().holes.length, 0);
    }
});

test('retries ray past a strong cutout core and wounds the protected chest wrap', () => {
    const f = setup();
    f.watch(f.near);
    const rest = [0, 14.9, 1.08];
    f.api.applyDamage(f.npc, {part: 'coat', damage: 7, rest});
    f.api.applyDamage(f.npc, {part: 'coat', damage: 7, rest});
    f.deliver();
    const wounds = plain(f.state().injuries), wrapHit = [0, 14.9, .88];
    f.canvasCalls.length = 0;
    f.hurt({damage: 7});
    f.rayHits.push({material: '外褂', rest}, {material: 'その他', rest: wrapHit});
    f.deliver(); f.render();
    assert.equal(f.rayCalls.length, 2);
    const hit = f.clientOutbound.pop();
    assert.ok(hit.value.fraction > 0.3);
    f.report(hit);
    assert.equal(hit.value.materialName, 'その他');
    assert.ok(f.state().holes.every(h => h.part === 'coat'));
    assert.equal(f.state().parts.sarashi.durability, parts.sarashi.maxDurability);
    const wound = f.state().injuries.at(-1);
    assert.equal(f.state().injuries.length, wounds.length + 1);
    assert.equal(wound.material, 'その他');
    assert.deepEqual(plain(wound.center), wrapHit);
    const decals = JSON.parse(f.canvasCalls.findLast(call => call[0] === 'setDecalsJson')[3]);
    assert.ok(decals.some(d => d.material === 'その他'));
    f.deliver();
    assert.equal(f.c.global.restBattleDamageClient.getState(f.npc).injuries.at(-1).material, 'その他');
});

test('needle picking only traces behind an applied cutout and can return exposed skin', () => {
    const f = setup();
    f.watch(f.near);
    const rest = [0, 14.9, 1.08], skin = [0, 14.85, .86], pmx = [.03, 14.88, .91];
    f.api.applyDamage(f.npc, {part: 'coat', damage: 6, rest});
    f.deliver();
    const client = f.c.global.restBattleDamageClient;
    const eye = vector(0, 65.2, 1), sample = {target: f.npc.uuid, model, rest, world: [0, 65.2, .2], materialName: '外褂'};
    assert.equal(client.traceBehindCutout(f.npc, {...sample, rest: [2, 14.9, 1.08]}, eye), null);
    assert.equal(f.rayCalls.length, 0);
    f.rayHits.push({material: '外褂', rest}, {material: '肌', rest: skin, pmx});
    const behind = client.traceBehindCutout(f.npc, sample, eye);
    assert.equal(f.rayCalls.length, 2);
    assert.ok(f.rayCalls[0].ray[2] < sample.world[2]);
    assert.equal(behind.materialName, '肌');
    assert.deepEqual(plain(behind.rest), skin);
    assert.deepEqual(plain(behind.pmx), pmx);
    assert.equal(client.traceBehindCutout(f.npc, sample, eye), null);
});

test('actual damage classification ignores non-combat and canceled hits', () => {
    const f = setup();
    f.hurt({type: 'in_wall', damage: 18});
    f.hurt({type: 'fall', damage: 18});
    f.hurt({damage: 0});
    const canceled = f.hurt(); canceled.canceled = true;
    const absorbed = f.hurt(); absorbed.amount = 0;
    f.advance(1);
    assert.equal(f.state().holes.length, 0);
    f.hurt({type: 'in_fire', direct: null, tags: ['fire']});
    f.advance(1);
    assert.equal(f.state().holes[0].edgeRgb, config.styles.fire.edgeRgb);
    f.hurt({type: 'abyssal_danmaku', direct: null, source: [0, 65.15, 2]});
    f.advance(1);
    assert.ok(f.state().holes.length >= 2);
});

test('damage styles have distinct cutout profiles and orient slash cuts along the surface', () => {
    const styles = ['projectile', 'arrow', 'danmaku', 'fire', 'explosion', 'magic', 'slash', 'melee'];
    const profiles = styles.map(style => config.styles[style]);
    assert.ok(profiles.every(profile => typeof profile === 'object'));
    assert.equal(new Set(profiles.map(profile => profile.edgeRgb)).size, styles.length);
    assert.equal(new Set(profiles.map(profile => JSON.stringify(profile.radii))).size, styles.length);

    const frontFixture = setup();
    const frontResult = frontFixture.api.applyDamage(frontFixture.npc,
        {part: 'coat', damage: 1, style: 'slash', side: [0, 0, 1]});
    const frontHole = frontResult.holes[0];
    const sideFixture = setup();
    const sideHole = sideFixture.api.applyDamage(sideFixture.npc,
        {part: 'coat', damage: 1, style: 'slash', side: [1, 0, 0]}).holes[0];
    assert.ok(frontResult.holes.length);
    assert.ok(frontHole.radii[0] > frontHole.radii[2]);
    assert.ok(sideHole.radii[2] > sideHole.radii[0]);
});

test('one point of damage creates a visible cutout core and explosions add satellite holes', () => {
    const weak = setup();
    const small = weak.api.applyDamage(weak.npc, {part: 'coat', damage: 1, style: 'arrow'}).holes[0];
    assert.ok(small.strength - 0.475 * small.jagged > 0.25);

    const blast = setup();
    const result = blast.api.applyDamage(blast.npc, {part: 'coat', damage: 1, style: 'explosion'});
    assert.equal(result.holes.length, 3);
    assert.ok(result.holes[1].radii[0] < result.holes[0].radii[0]);
    assert.ok(result.holes[2].radii[0] < result.holes[0].radii[0]);
});

test('high-severity slashes get a second offset cut unless count is explicit', () => {
    const light = setup();
    assert.equal(light.api.applyDamage(light.npc,
        {part: 'left_sleeve', damage: 4, style: 'slash'}).holes.length, 1);

    const heavy = setup();
    const cuts = heavy.api.applyDamage(heavy.npc,
        {part: 'left_sleeve', damage: 13, style: 'slash'}).holes;
    assert.equal(cuts.length, 2);
    assert.ok(Math.abs(cuts[0].center[1] - cuts[1].center[1]) > 0.3);
    assert.ok(Math.abs(cuts[0].center[0] - cuts[1].center[0]) < 0.01);

    const explicit = setup();
    assert.equal(explicit.api.applyDamage(explicit.npc,
        {part: 'left_sleeve', damage: 13, style: 'slash', count: 1}).holes.length, 1);
});

test('count creates separate programmatic holes while durability is charged once', () => {
    const f = setup();
    const result = f.api.applyDamage(f.npc, {part: 'coat', damage: 2, style: 'slash', count: 4});
    assert.equal(result.holes.length, 4);
    assert.equal(result.parts.coat.durability, 90);
    assert.ok(result.holes.every(hole => hole.part === 'coat'));
    assert.ok(result.holes.every(hole => Math.abs(hole.wear - 2.5) < 1e-8));
    assert.ok(result.holes.slice(1).every((hole, index) =>
        Math.sqrt(hole.center.reduce((sum, value, axis) => sum + (value - result.holes[index].center[axis]) ** 2, 0)) > 0.8));
    assert.ok(result.holes.every(hole => hole.center.every(Number.isFinite)));
});

test('nearby rips merge, heavy hits penetrate, destroyed cloth hides and releases slots', () => {
    const f = setup(), rest = [0, 8, 3.4];
    const hit = (damage, point = rest) => f.api.applyDamage(f.npc, {part: 'red_skirt', damage, rest: point, style: 'arrow'});
    const first = hit(2).holes[0];
    const second = hit(3, [.03, 8, 3.38]).holes[0];
    assert.equal(f.state().holes.length, 1);
    assert.equal(first.id, second.id);
    assert.ok(second.radii[0] > first.radii[0] && second.strength > first.strength);
    const third = hit(10);
    assert.deepEqual(plain(third.holes.map(h => h.part)), ['red_skirt', 'white_skirt']);
    assert.ok(third.holes[1].strength < third.holes[0].strength);
    const torn = hit(10);
    assert.ok(torn.parts.red_skirt.hiddenByDamage);
    assert.ok(torn.holes.every(h => h.part !== 'red_skirt'));
    assert.equal(f.weights(f.npc, model).get(parts.red_skirt.hideMorph), 1);
    assert.equal(f.sounds.length, 1); assert.equal(f.particles.length, 1);
    assert.ok(f.npc.data.getCompound(key).getList('ownedMorphs').includes(parts.red_skirt.hideMorph));
});

test('wear-back closes all four loosen morphs and exposes the same mendable holes after manual removal', () => {
    const f = setup(), weights = f.weights(f.npc, model);
    const loosen = {scarf: '衣装·领巾松开', obi: '衣装·腰带松开',
        left_sleeve: '衣装·左袖放宽', right_sleeve: '衣装·右袖放宽'};
    const compareHoles = holes => plain(holes.map(({id, center, ...hole}) => ({
        ...hole, center: center.map(value => Number(value.toFixed(5)))
    })));
    f.watch(f.near);
    for (const [part, morph] of Object.entries(loosen)) {
        const before = f.api.applyDamage(f.npc, {part, damage: 3});
        const carriedDamage = f.api.exportGarmentDamage(f.npc, part);
        assert.ok(carriedDamage);
        const holes = before.holes.filter(h => h.part === part);
        assert.ok(holes.length);
        weights.set(morph, part === 'scarf' ? 0.4 : 1);
        weights.set(parts[part].hideMorph, 1);
        assert.equal(f.state().holes.filter(h => h.part === part).length, 0);
        f.wear(part, f.npc, 'rest:reimu_clothes', carriedDamage);
        assert.equal(weights.get(morph), 0);
        assert.equal(f.state().parts[part].durability, before.parts[part].durability);
        assert.deepEqual(compareHoles(f.state().holes.filter(h => h.part === part)), compareHoles(holes));
        assert.ok(f.api.findHoles(f.npc, holes[0].center, 0.1, part).length);
        f.deliver();
        assert.deepEqual(compareHoles(f.c.global.restBattleDamageClient.getState(f.npc).holes.filter(h => h.part === part)),
            compareHoles(holes));
    }
    assert.deepEqual(f.morphWrites.filter(op => op[0] === 'single'),
        Object.values(loosen).map(morph => ['single', model, morph, 0]));
});

test('garment items preserve per-part durability and holes across removal and wear-back', () => {
    const f = setup();
    const damaged = f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 8, rest: [0, 8, 3.4], style: 'arrow'});
    const exported = f.api.exportGarmentDamage(f.npc, 'red_skirt');
    const itemDamage = JSON.parse(exported);
    assert.equal(itemDamage.version, 1);
    assert.equal(itemDamage.variant, 'red_skirt');
    assert.equal(itemDamage.maxDurability, parts.red_skirt.maxDurability);
    assert.equal(itemDamage.durability, damaged.parts.red_skirt.durability);
    assert.deepEqual(itemDamage.holes.map(hole => hole.center), plain(damaged.holes
        .filter(hole => hole.part === 'red_skirt').map(hole => hole.center)));
    assert.equal(f.api.exportGarmentDamage(f.npc, 'unknown'), null);

    const target = new Living(f.level, 4, model, 0, 1);
    f.mobs.push(target);
    const otherDamage = f.api.applyDamage(target, {part: 'coat', damage: 5});
    f.weights(target, model).set(parts.red_skirt.hideMorph, 1);
    f.wear('red_skirt', target, 'rest:reimu_clothes', exported);

    const restored = f.state(target);
    assert.equal(restored.parts.red_skirt.durability, itemDamage.durability);
    assert.equal(restored.parts.red_skirt.hiddenByDamage, false);
    assert.deepEqual(plain(restored.holes.filter(hole => hole.part === 'red_skirt').map(hole => ({
        center: hole.center, radii: hole.radii, strength: hole.strength, jagged: hole.jagged,
        edgeWidth: hole.edgeWidth, edgeRgb: hole.edgeRgb, wear: hole.wear
    }))), itemDamage.holes.map(hole => ({
        center: hole.center, radii: hole.radii, strength: hole.strength, jagged: hole.jagged,
        edgeWidth: hole.edgeWidth, edgeRgb: hole.edgeRgb, wear: hole.wear
    })));
    assert.deepEqual(plain(restored.holes.filter(hole => hole.part === 'coat')),
        plain(otherDamage.holes.filter(hole => hole.part === 'coat')));
    assert.equal(f.weights(target, model).get(parts.red_skirt.hideMorph), 0);
});

test('an intact garment clears stale worn holes with and without a full NBT damage snapshot', () => {
    const fullDamageSnapshot = '{"version":1.0,"variant":"coat","maxDurability":100.0,"durability":100.0,"holes":[]}';
    for (const carriedDamage of [null, fullDamageSnapshot]) {
        const f = setup();
        f.watch(f.near);
        f.advance(1);
        const damaged = f.api.applyDamage(f.npc, {part: 'coat', damage: 5});
        const coatHole = damaged.holes.find(hole => hole.part === 'coat');
        assert.ok(coatHole);
        f.deliver();
        assert.ok(f.c.global.restBattleDamageClient.getState(f.npc).holes.some(hole => hole.part === 'coat'));
        assert.ok(f.cutouts.some(operation => operation[0] === 'put' && operation[3] === 'rest:battle_damage/' + coatHole.id));
        f.unwatch(f.near);

        f.weights(f.npc, model).set(parts.coat.hideMorph, 1);
        f.wear('coat', f.npc, 'rest:reimu_clothes', carriedDamage);

        const restored = f.state();
        assert.equal(restored.parts.coat.durability, parts.coat.maxDurability);
        assert.equal(restored.parts.coat.hiddenByDamage, false);
        assert.ok(!restored.holes.some(hole => hole.part === 'coat'));
        assert.equal(f.weights(f.npc, model).get(parts.coat.hideMorph), 0);
        f.deliver();
        assert.ok(!f.c.global.restBattleDamageClient.getState(f.npc).holes.some(hole => hole.part === 'coat'));
        assert.ok(f.cutouts.some(operation => operation[0] === 'clear' && operation[3] === 'rest:battle_damage/' + coatHole.id));
        const expectedSnapshotHoles = carriedDamage ? 'snapshotHoles=0' : 'snapshotHoles=none';
        assert.ok(f.verifyLogs.some(line => new RegExp('\\[battle_damage\\]\\[wear\\] rule=rest:reimu_wear_coat part=coat ' +
            expectedSnapshotHoles + ' stateHoles=0 restored=true').test(line)));
    }
});

test('wear-back resets orphaned client cutouts and redraws other parts from current state', () => {
    const f = setup();
    f.watch(f.near);
    const coatDamage = f.api.applyDamage(f.npc, {part: 'coat', damage: 5});
    const scarfDamage = f.api.applyDamage(f.npc, {part: 'scarf', damage: 5});
    const coatHole = coatDamage.holes.find(hole => hole.part === 'coat');
    const scarfHole = scarfDamage.holes.find(hole => hole.part === 'scarf');
    assert.ok(coatHole && scarfHole);
    f.deliver();

    // Model an orphaned API cutout that is no longer represented in the client's applied-key map.
    const orphanKey = 'rest:battle_damage/orphaned';
    f.cutoutPatches.set(f.npc.uuid + '|' + model + '|' + orphanKey, {entity:f.npc,modelName:model,keyName:orphanKey,
        model() { return this.modelName; },key() { return this.keyName; }});
    const fullDamageSnapshot = '{"version":1.0,"variant":"coat","maxDurability":100.0,"durability":100.0,"holes":[]}';
    f.weights(f.npc, model).set(parts.coat.hideMorph, 1);
    f.wear('coat', f.npc, 'rest:reimu_clothes', fullDamageSnapshot);
    f.deliver();

    const orphanClearAt = f.cutouts.findLastIndex(operation => operation[0] === 'clear' && operation[3] === orphanKey);
    assert.notEqual(orphanClearAt, -1);
    assert.ok(f.cutouts.slice(orphanClearAt + 1).some(operation =>
        operation[0] === 'put' && operation[3] === 'rest:battle_damage/' + scarfHole.id));
    assert.ok(!f.cutoutPatches.has(f.npc.uuid + '|' + model + '|' + orphanKey));
    assert.ok(!f.c.global.restBattleDamageClient.getState(f.npc).holes.some(hole => hole.id === coatHole.id));
    assert.ok(f.c.global.restBattleDamageClient.getState(f.npc).holes.some(hole => hole.id === scarfHole.id));
    assert.ok(f.verifyLogs.some(line => /\[battle_damage\]\[wear\].*snapshotHoles=0 stateHoles=0 restored=true/.test(line)));
    assert.ok(f.verifyLogs.some(line => /\[battle_damage\]\[client_sync\].*incoming=1 applied=1/.test(line)));
});

test('legacy underlayer wear rules restore carried garment damage through explicit part mappings', () => {
    const f = setup();
    const target = new Living(f.level, 5, migrated, 0, 1);
    f.mobs.push(target);
    const damaged = f.api.applyDamage(target, {part: 'drawers', damage: 12, rest: [0, 10, 0]});
    const exported = f.api.exportGarmentDamage(target, 'bloomers');
    assert.ok(exported);
    f.weights(target, migrated).set(config.models[migrated].parts.drawers.hideMorph, 1);
    f.wear('bloomers', target, 'rest:reimu_underlayers', exported);
    assert.equal(f.state(target).parts.drawers.durability, damaged.parts.drawers.durability);
    assert.ok(f.state(target).holes.some(hole => hole.part === 'drawers'));
});

test('wear-back restores every torn garment, recomputes stage, saves NBT and keeps other holes', () => {
    const f = setup(), weights = f.weights(f.npc, model);
    f.watch(f.near);
    const garments = ['coat', 'scarf', 'obi', 'left_sleeve', 'right_sleeve', 'red_skirt', 'white_skirt', 'bow'];
    for (const part of garments) f.api.applyDamage(f.npc, {part, damage: 35});
    f.api.applyDamage(f.npc, {part: 'shoes', damage: 4});
    const otherHoles = plain(f.state().holes);
    assert.ok(otherHoles.length && otherHoles.every(h => h.part === 'shoes'));
    assert.equal(f.state().stage, 3);
    for (const part of garments) {
        assert.equal(f.state().parts[part].hiddenByDamage, true, part);
        f.wear(part);
        const saved = f.npc.data.getCompound(key);
        const row = saved.getCompound('parts').getCompound(part);
        assert.equal(row.getBoolean('hiddenByDamage'), false, part);
        assert.equal(row.getDouble('durability'), parts[part].maxDurability, part);
        assert.equal(row.contains('breakCenter'), false, part);
        assert.ok(!saved.getList('ownedMorphs').includes(parts[part].hideMorph));
        assert.ok(!f.state().holes.some(h => h.part === part));
        assert.equal(weights.get(parts[part].hideMorph), 0);
    }
    weights.set(parts.scarf.hideMorph, 1);
    const saved = f.npc.data.getCompound(key);
    f.wear('scarf');
    assert.equal(f.npc.data.getCompound(key), saved);
    assert.equal(weights.get(parts.scarf.hideMorph), 0);
    assert.equal(saved.getInt('stage'), 0);
    assert.ok(damageStageMorphs.every(morph => !weights.get(morph)));
    assert.deepEqual(plain(f.state().holes), otherHoles);
    f.deliver();
    assert.deepEqual(plain(f.c.global.restBattleDamageClient.getState(f.npc)), clientWounds(plain(f.state())));
    f.s.handlers.scriptUnload();
    f.s.reload();
    assert.deepEqual(plain(f.state().holes), otherHoles.map(hole => ({...hole,
        center: hole.center.map((v, axis) => Math.max(parts[hole.part].restBounds.min[axis],
            Math.min(parts[hole.part].restBounds.max[axis], v)))})));
});

test('wear-back listener follows script reload and integrated server lifecycle', () => {
    const f = setup();
    assert.equal(f.transitionListeners.size, 1);
    assert.ok(f.transitionListeners.has(wearListener));
    f.s.handlers.unloaded();
    assert.equal(f.transitionListeners.size, 0);
    f.s.handlers.loaded();
    assert.ok(f.transitionListeners.has(wearListener));
    f.s.handlers.scriptUnload();
    assert.equal(f.transitionListeners.size, 0);
    assert.equal(f.s.global.cchatScriptSubcommandBuilders.length, 0);
    const registered = [];
    f.s.global.registerCchatScriptSubcommand = (name, builder) => {
        registered.push(name);
        f.s.global.cchatScriptSubcommandBuilders.push({name, builder});
    };
    f.s.reload();
    assert.deepEqual(registered, ['battle_damage']);
    assert.equal(f.transitionListeners.size, 1);
    const unrelated = {name: 'relation', builder() {}};
    f.s.global.cchatScriptSubcommandBuilders.push(unrelated);
    f.s.handlers.scriptUnload();
    assert.deepEqual(Array.from(f.s.global.cchatScriptSubcommandBuilders), [unrelated]);
});

test('three mutually exclusive stages advance and reverse with durability repair and preserved manual hides', () => {
    const f = setup();
    const manual = parts.bow.hideMorph;
    f.api.applyDamage(f.npc, {part: 'bow', damage: 1});
    f.weights(f.npc, model).set(manual, 1);
    f.weights(f.npc, model).set('unrelated', .5);
    const outer = ['coat', 'scarf', 'obi', 'left_sleeve', 'right_sleeve', 'red_skirt'];
    function stage(expected) {
        assert.equal(f.state().stage, expected);
        assert.deepEqual(damageStageMorphs.map(name => f.weights(f.npc, model).get(name) || 0),
            damageStageMorphs.map((_, i) => +(i + 1 === expected)));
    }
    outer.forEach((part, i) => {
        f.api.applyDamage(f.npc, {part, damage: 35});
        stage(i < 1 ? 0 : i < 3 ? 1 : i < 5 ? 2 : 3);
    });
    assert.equal(f.api.mendPart(f.npc, 'bow', 99), null);
    assert.equal(f.api.mendPart(f.npc, 'left_sleeve', 200), null);
    stage(3);
    f.wear('left_sleeve');
    stage(2);
    for (const part of ['coat', 'scarf', 'obi', 'right_sleeve', 'red_skirt']) {
        f.wear(part);
        if (part === 'scarf') stage(1);
    }
    stage(0);
    f.api.repairAll(f.npc);
    assert.equal(f.weights(f.npc, model).get(manual), 1);
    assert.equal(f.weights(f.npc, model).get('unrelated'), .5);
    assert.ok(!f.morphWrites.some(op => op[0] === 'clear' && op[2] === manual));
    assert.equal(f.state().holes.length, 0);
});

test('3D hole query and incremental mend close holes, restore wear, and isolate snapshots', () => {
    const f = setup();
    const before = f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 4, rest: [3, 12, 0]});
    const hole = before.holes[0];
    assert.ok(Object.isFrozen(before.holes[0].center));
    assert.equal(f.api.findHoles(f.npc, [3, 12, .3], .2).length, 0);
    const closest = f.api.findHoles(f.npc, [3, 12, .3], .4, 'left_sleeve')[0];
    assert.equal(closest.hole.id, hole.id); assert.equal(closest.distance, .3);
    const half = f.api.mendHole(f.npc, hole.id, hole.strength / 2);
    assert.equal(half.parts.left_sleeve.durability, 70);
    assert.equal(half.holes[0].strength, hole.strength / 2);
    assert.ok(half.holes[0].radii[0] < hole.radii[0]);
    const done = f.api.mendHole(f.npc, hole.id, 1);
    assert.equal(done.holes.length, 0);
    assert.equal(done.parts.left_sleeve.durability, 80);
    assert.equal(f.api.mendHole(f.npc, hole.id, 1), null);
});

test('combat hits stamp blood separately from wound decals, and a wrap lies on top of the wound', () => {
    const f = setup();
    f.watch(f.near);
    f.advance(1);
    throughHole(f, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    f.deliver();
    let state = f.state();
    assert.equal(state.version, 2);
    assert.equal(state.injuries.length, 1);
    assert.equal(state.injuries[0].kind, 'cut');
    assert.equal(state.injuries[0].bandaged, false);
    assert.equal(state.bloodStains.length, 1);
    assert.ok(Math.abs(state.bloodStains[0].center[1] - state.injuries[0].center[1] + 0.10) < 1e-10);
    assert.deepEqual(state.bloodStains[0].radii, state.injuries[0].radii.map((radius, axis) =>
        Math.max(axis === 1 ? 0.16 : 0.14, radius * (axis === 1 ? 1.45 : 1.15))));
    assert.ok(f.canvasCalls.some(call => call[0] === 'stampMask' && call[4] === 2));
    let decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    assert.equal(decals[0].style, 1);

    const injury = state.injuries[0];
    assert.ok(wrapOver(f, injury));
    f.deliver();
    state = f.state();
    assert.equal(state.injuries[0].bandaged, true);
    decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    assert.equal(decals[0].style, 1, 'the wound keeps its own look under the wrap');
    const strip = decals.at(-1);
    assert.equal(strip.style, 6);
    assert.equal(strip.texture, config.wounds.bandage.texture);
    assert.deepEqual(strip.uv, config.wounds.bandage.uv);
    assert.equal(strip.halfWidth, config.wounds.bandage.halfWidth);
    assert.equal(strip.fillGaps, config.wounds.bandage.fillGaps, 'wraps ask MmdSkin to fill the small gaps they enclose');
    assert.ok(strip.fillGaps > 0 && strip.fillGaps <= 0.15);
    assert.equal(strip.points.length, strip.pointNormals.length);
});

test('unified wound decals map cut, bruise, burn and puncture styles', () => {
    const f = setup();
    f.watch(f.near);
    f.advance(1);
    for (const [style, rest, expected] of [
        ['slash', [0, 14.7, 1], 1], ['magic', [1, 14.7, 1], 2],
        ['fire', [2, 14.7, 1], 3], ['projectile', [3, 14.7, 1], 4]
    ]) {
        const isolated = setup();
        throughHole(isolated, {part: 'coat', damage: 2, style, rest});
        const decals = JSON.parse(isolated.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
        assert.equal(decals[0].style, expected, 'decal style ' + style);
    }
});

test('bruises tint their own colour while other wounds keep the blood colour', () => {
    const f = setup();
    assert.ok(f.api.addWound(f.npc, {kind: 'bruise'}));
    let decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    assert.equal(decals.at(-1).style, 2);
    assert.equal(decals.at(-1).rgb, 0x5a3f6a);
    const g = setup();
    assert.ok(g.api.addWound(g.npc, {kind: 'cut'}));
    decals = JSON.parse(g.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    assert.equal(decals.at(-1).rgb, 0x9e1824);
});

test('repeated developer wounds keep adding wounds instead of merging into a few skin points', () => {
    for (const [name, part] of [[model, 'coat'], [model, 'obi'], [yuyuko, 'kimono']]) {
        const f = setup(wearConfig, wearConfig, name), counts = [];
        for (let i = 0; i < 4; i++) {
            f.api.addWound(f.npc, {part, kind: 'cut', count: 12});
            counts.push(f.state().injuries.filter(injury => injury.part === part).length);
        }
        assert.ok(counts[0] >= 11, name + ' ' + part + ' first call ' + counts.join(' '));
        assert.ok(counts[3] >= 36, name + ' ' + part + ' after four calls ' + counts.join(' '));
    }
});

test('every wound is drawn on each skin material, oldest first, on the skin normal under it', () => {
    const surfaced = {...config, __surface: true}, f = setup(surfaced, surfaced, yuyuko);
    const materials = config.models[yuyuko].woundMaterials;
    assert.equal(materials.length, 2);
    for (const part of ['kimono', 'obi', 'skirt', 'hat']) f.api.addWound(f.npc, {part, kind: 'cut', count: 12});
    const injuries = f.state().injuries;
    assert.ok(injuries.length > 24, 'more wounds than the old 24-decal budget, got ' + injuries.length);
    const decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    assert.equal(decals.length, injuries.length * materials.length, 'no wound gives way');
    assert.deepEqual(decals.map(decal => decal.seed), [...decals.map(decal => decal.seed)].sort((a, b) => a - b), 'older wounds paint first');
    const skin = surfaceData.models[yuyuko].skin;
    for (const decal of decals) {
        assert.ok(Array.isArray(decal.normal) && decal.normal.length === 3, 'each wound carries the skin normal');
        // Stored rounded in the surface data; MmdSkin normalizes it.
        assert.ok(Math.abs(Math.hypot(...decal.normal) - 1) < 0.03);
        // It is the normal of the nearest skin sample.
        let best = 0, least = Infinity;
        for (let k = 0; k < skin.length; k += 7) {
            const d = (skin[k] - decal.x) ** 2 + (skin[k + 1] - decal.y) ** 2 + (skin[k + 2] - decal.z) ** 2;
            if (d < least) { least = d; best = k; }
        }
        assert.deepEqual(decal.normal, skin.slice(best + 3, best + 6));
    }
});

test('a cut bleeds along the line its decal is drawn on, in the skin frame', () => {
    const surfaced = {...config, __surface: true}, f = setup(surfaced, surfaced, yuyuko);
    f.api.addWound(f.npc, {part: 'kimono', kind: 'cut', count: 1, withBlood: true});
    const injury = f.state().injuries.at(-1);
    const decal = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]).at(-1);
    const n = decal.normal;
    // The first bleed stroke runs along the cut: its ends lie in the skin plane through the wound centre.
    f.advance(60);
    const stroke = f.canvasCalls.find(call => call[0] === 'stampMask' && call[4] === 2 && (call[6] !== call[9] || call[7] !== call[10]));
    assert.ok(stroke, 'the cut bleeds along a line');
    const a = stroke.slice(6, 9), b = stroke.slice(9, 12), c = injury.center;
    for (const p of [a, b]) assert.ok(Math.abs((p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1] + (p[2] - c[2]) * n[2]) < 0.15, 'bleed stays on the skin plane');
});

test('open wounds close slowly, wrapped ones at full speed, and healing potion treatment removes one wound but leaves blood', () => {
    const woundConfig = JSON.parse(JSON.stringify(config));
    woundConfig.wounds.potionChance = 1;
    const f = setup(woundConfig);
    // The heal clock treats game time 0 as unset: start it first.
    f.advance(5);
    throughHole(f, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const injury = f.state().injuries[0];
    const unbandagedSeverity = injury.severity;
    f.advance(1200);
    assert.ok(Math.abs(unbandagedSeverity - f.state().injuries[0].severity - config.wounds.bandageHealPerInterval * config.wounds.openHealRate) < 3e-4,
        'an unbandaged cut closes at openHealRate');

    wrapOver(f, injury);
    const bandagedSeverity = f.state().injuries[0].severity;
    f.advance(1199);
    assert.equal(f.state().injuries[0].severity, bandagedSeverity);
    f.advance(1);
    assert.equal(f.state().injuries[0].severity, bandagedSeverity - 0.025);
    assert.ok(f.state().injuries[0].radii[0] < injury.radii[0]);

    const saved = f.npc.data.getCompound('rest:battle_damage');
    assert.equal(saved.getInt('version'), 2);
    assert.equal(saved.getList('injuries').getCompound(0).getBoolean('bandaged'), true);
    const removed = f.api.potionTreat(f.npc, 0, 0);
    assert.equal(removed.injuries.length, 0);
    assert.equal(removed.bloodStains.length, 1);
});

test('drinkable and thrown instant-healing potions invoke random wound treatment', () => {
    const woundConfig = JSON.parse(JSON.stringify(config));
    woundConfig.wounds.potionChance = 1;
    const drink = setup(woundConfig);
    drink.api.applyDamage(drink.npc, {part: 'coat', damage: 4, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const drinkStack = {id: 'minecraft:potion', getTag: () => ({getString: key => key === 'Potion' ? 'minecraft:healing' : ''})};
    drink.s.handlers['net.minecraftforge.event.entity.living.LivingEntityUseItemEvent$Finish']({
        getEntity: () => drink.npc, getItem: () => drinkStack
    });
    assert.equal(drink.state().injuries.length, 0);

    const splash = setup(woundConfig);
    splash.api.applyDamage(splash.npc, {part: 'coat', damage: 4, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const splashStack = {id: 'minecraft:splash_potion', getTag: () => ({getString: key => key === 'Potion' ? 'minecraft:strong_healing' : ''})};
    const projectile = new ThrownPotion(splash.level, splashStack);
    splash.s.handlers['net.minecraftforge.event.entity.ProjectileImpactEvent']({
        getProjectile: () => projectile, isCanceled: () => false
    });
    assert.equal(splash.state().injuries.length, 0);
});

test('full hole budget evicts oldest key before writing a replacement and model switch clears and reloads state', () => {
    const alternate = 'test second model';
    const f = setup({...config, maxHoles: 2, models: {...config.models, [alternate]: config.models[model]}});
    f.watch(f.near);
    const hit = (part, damage = 1) => f.api.applyDamage(f.npc, {part, damage});
    hit('coat'); hit('left_sleeve'); f.deliver();
    f.cutouts.length = 0;
    hit('right_sleeve'); f.deliver();
    assert.deepEqual(f.cutouts.map(op => op[0]), ['clear', 'put']);
    assert.deepEqual(f.cutouts.map(op => op[3]), ['rest:battle_damage/h1', 'rest:battle_damage/h3']);
    assert.ok(f.cutoutPatches.has(f.npc.uuid + '|' + model + '|rest:battle_damage/h2'));
    f.npc.model = alternate; f.advance(1); f.deliver();
    assert.ok(f.cutouts.some(op => op[0] === 'clearModel' && op[2] === model));
    hit('scarf'); f.deliver();
    f.npc.model = model; f.advance(1); f.deliver();
    assert.deepEqual(plain(f.state().holes.map(h => h.id)), ['h2', 'h3']);
    f.s.handlers.scriptUnload();
    f.s.reload(); f.advance(1); f.deliver();
    assert.deepEqual(plain(f.state().holes.map(h => h.id)), ['h2', 'h3']);
    assert.equal(f.c.global.restBattleDamageClient.getState(f.npc).holes.length, 2);
    f.s.global.restBattleDamage.repairAll(f.npc); f.deliver();
    assert.equal(f.cutouts.at(-1)[0], 'clear');
});

test('leaving tracking or switching binding invalidates replies, and repair clears pending damage', () => {
    const f = setup();
    f.watch(f.near); f.hurt(); f.deliver(); f.render();
    f.unwatch(f.near);
    f.report(f.clientOutbound.pop());
    assert.equal(f.state().holes.length, 0);
    f.advance(6);
    assert.equal(f.state().holes.length, 1);
    f.watch(f.near); f.hurt(); f.deliver(); f.render();
    f.api.repairAll(f.npc);
    f.report(f.clientOutbound.pop()); f.advance(6);
    assert.equal(f.state().holes.length, 0);
    f.hurt(); f.deliver(); f.render();
    f.npc.model = 'unsupported'; f.advance(1); f.deliver();
    f.report(f.clientOutbound.pop()); f.advance(6);
    assert.equal(f.state(), null);
    assert.equal(f.c.global.restBattleDamageClient.getState(f.npc), null);
});

test('tracking sends a next-tick snapshot and retries every 60 ticks', () => {
    const f = setup();
    f.watch(f.near);
    assert.equal(f.near.outbox.length, 0);
    f.advance(1);
    assert.equal(f.near.outbox.at(-1).channel, channels('sync'));
    f.near.outbox.length = 0;
    f.advance(59);
    assert.equal(f.near.outbox.length, 0);
    f.advance(1);
    assert.equal(f.near.outbox.at(-1).channel, channels('sync'));
});

function admin(f, executor) {
    const messages = [], failures = [], entityType = Symbol('ENTITY');
    class Node {
        constructor(name, type) { this.name = name; this.type = type; this.children = {}; }
        then(node) { this.children[node.name] = node; return this; }
        requires(fn) { this.allowed = fn; return this; }
        executes(fn) { this.run = fn; return this; }
        suggests(fn) { this.suggest = fn; return this; }
    }
    const event = {
        commands: {literal: name => new Node(name), argument: (name, type) => new Node(name, type)},
        arguments: {ENTITY: {
            create(ctx) { assert.equal(ctx, event); return entityType; },
            getResult(ctx, name) {
                assert.equal(name, 'target');
                if (ctx.args.invalidSelector) throw new Error('No matching entity');
                return ctx.args[name];
            }
        }}
    };
    assert.equal(f.s.handlers.commands, undefined, 'battle_damage must not register a root command');
    const root = new Node('cchat_script');
    const [entry] = f.s.global.cchatScriptSubcommandBuilders;
    assert.equal(entry.name, 'battle_damage');
    entry.builder(root, event.commands, event.arguments, event);
    const command = root.children.battle_damage;
    assert.equal(command.name, 'battle_damage');
    const source = {
        getEntity: () => executor, hasPermission: required => required === 2,
        sendSuccess(message, broadcast) {
            assert.ok(message instanceof Component, 'sendSuccess must receive a Component directly');
            assert.equal(broadcast, false);
            messages.push(message.getString());
        },
        sendFailure(message) {
            assert.ok(message instanceof Component);
            failures.push(message.getString());
        }
    };
    const run = (route, args) => (route ? route.split(' ').reduce((node, segment) => node.children[segment], command) :
        command).run(args ? {getSource: () => source, args} : {source});
    return {command, entityType, source, messages, failures, run};
}

test('default status, hit and repair return direct components and prefer a nearby bound NPC over a bound player', () => {
    const f = setup(), {command, source, messages, failures, run} = admin(f, f.near);
    f.npc.name = '博丽灵梦';
    f.near.selected = model; // Binding through F8.
    f.far.selected = model;
    f.far.x = 1.2;
    f.mobs.push(new Living(f.level, 4, null, 1, 0), new Living(f.level, 5, model, 4, 0));
    assert.equal(command.allowed(source), true);
    assert.equal(command.allowed({hasPermission: required => required <= 1}), false);
    assert.equal(run(''), 1);
    assert.match(messages.pop(), /^\/cchat_script battle_damage .*reset/);
    assert.equal(run('status'), 1);
    assert.equal(run('hit part amount', {part: 'left_sleeve', amount: 4}), 1);
    assert.equal(f.state().holes.length, 1);
    assert.equal(f.state(f.near).holes.length, 0);
    assert.equal(run('repair'), 1);
    assert.equal(f.state().holes.length, 0);
    assert.deepEqual(messages.map(message => message.split(' · 破洞 ')[0]), Array(3).fill('[博丽灵梦] ' + model + ' · 战损 0'));
    assert.match(messages[1], /破洞 1/);
    assert.match(messages[2], /破洞 0/);
    assert.equal(run('hit part amount', {part: 'invalid', amount: 4}), 0);
    assert.deepEqual(failures, ['没有可操作的战损目标或部位']);
});

test('default target prefers an aimed NPC within 12 blocks, then the nearest eligible NPC, then self', () => {
    const f = setup(), {messages, run} = admin(f, f.near);
    f.near.selected = model;
    const aimed = new Living(f.level, 4, model, 13, 0);
    f.mobs.push(aimed, new Living(f.level, 5, model, 10, 10));
    f.near.aimed = aimed;
    assert.equal(run('status'), 1);
    assert.ok(messages.at(-1).startsWith('[npc-4]'));
    aimed.x = 13.1;
    assert.equal(run('status'), 1);
    assert.ok(messages.at(-1).startsWith('[npc-1]'));
    f.npc.removed = true;
    assert.equal(run('status'), 1);
    assert.ok(messages.at(-1).startsWith('[npc-3]'));
});

test('native ENTITY branches apply status, hit and repair only to the resolved target', () => {
    const f = setup(), {command, entityType, messages, failures, run} = admin(f, f.near);
    const target = new Living(f.level, 4, model, 26, 0);
    f.mobs.push(target);
    f.near.selected = model;
    for (const name of ['target', 'status', 'repair', 'reset']) assert.equal(command.children[name].children.target.type, entityType);
    const args = {target, part: 'coat', amount: 4};
    for (const route of ['status target', 'target target status', 'target target hit part amount']) {
        assert.equal(run(route, args), 1);
        assert.ok(messages.at(-1).startsWith('[npc-4]'));
    }
    assert.equal(f.state(target).holes.length, 1);
    assert.equal(f.state().holes.length, 0);
    assert.equal(f.state(f.near).holes.length, 0);
    assert.equal(run('target target repair', args), 1);
    assert.equal(f.state(target).holes.length, 0);
    assert.equal(run('target target hit part amount', args), 1);
    assert.equal(run('repair target', args), 1);
    assert.equal(f.state(target).holes.length, 0);
    assert.ok(messages.slice(-3).every(message => message.startsWith('[npc-4]')));
    assert.equal(run('status target', {target: f.near}), 1);
    assert.ok(messages.at(-1).startsWith('[npc-3]'));
    assert.equal(run('status target', {target: f.far}), 0);
    assert.equal(run('status target', {target: {}}), 0);
    assert.equal(failures.length, 2);
});

test('developer blood and wound commands add, clear, suggest parts, and persist pure wounds', () => {
    const f = setup(), {command, entityType, messages, run, source} = admin(f, f.near);
    const target = new Living(f.level, 7, yuyuko, 24, 0);
    f.mobs.push(target);
    f.near.selected = model;
    const suggestions = [], future = {};
    assert.equal(command.children.blood.children.add.children.part.suggest({getSource: () => source, args: {}}, {
        getRemainingLowerCase: () => 'co', suggest: value => suggestions.push(value), buildFuture: () => future
    }), future);
    assert.deepEqual(suggestions, ['coat']);
    const targetSuggestions = [], targetPart = command.children.target.children.target.children.blood.children.add.children.part;
    targetPart.suggest({getSource: () => source, args: {target}}, {
        getRemainingLowerCase: () => '', suggest: value => targetSuggestions.push(value), buildFuture: () => future
    });
    assert.deepEqual(targetSuggestions, Object.keys(config.models[yuyuko].parts).filter(id =>
        config.models[yuyuko].parts[id].canInjure !== false));
    const kinds = [], woundKind = command.children.wound.children.add.children.part.children.kind;
    woundKind.suggest({getSource: () => source, args: {}}, {
        getRemainingLowerCase: () => '', suggest: value => kinds.push(value), buildFuture: () => future
    });
    assert.deepEqual(kinds, ['cut', 'bruise', 'burn', 'puncture']);

    assert.equal(run('blood add part amount count', {part: 'coat', amount: 1.4, count: 2}), 1);
    assert.equal(f.state().bloodStains.length, 2);
    assert.equal(f.state().bloodStains[0].amount, 1);
    assert.equal(run('target target blood add part', {target, part: 'kimono'}), 1);
    assert.equal(f.state(target).bloodStains.length, 1);
    assert.equal(f.npc.data.getCompound(key).getList('bloodStains').size(), 2);
    assert.equal(run('blood clear'), 1);
    assert.equal(f.state().bloodStains.length, 0);
    assert.equal(f.npc.data.getCompound(key).getList('bloodStains').size(), 0);

    assert.equal(run('wound add part kind severity count', {part: 'coat', kind: 'cut', severity: .7, count: 2}), 1);
    const wounds = f.state().injuries;
    assert.equal(wounds.length, 2);
    assert.ok(wounds.every(wound => wound.kind === 'cut'));
    assert.equal(f.state().bloodStains.length, 0, 'developer wounds must remain unobscured');
    const persisted = f.npc.data.getCompound(key);
    assert.equal(persisted.getList('injuries').size(), 2);
    f.s.handlers.scriptUnload(); f.s.reload();
    assert.equal(f.api.getState(f.npc).injuries.length, 2);
    assert.equal(run('target target wound clear', {target: f.npc}), 1);
    assert.equal(f.state().injuries.length, 0);
    assert.match(messages.at(-1), /伤痕 0/);
    assert.equal(run('wound add part kind', {part: 'coat', kind: 'bad'}), 0);
});

test('status explains when a resolved UUID has no battle-damage model binding', () => {
    const f = setup(), {failures, run} = admin(f, f.near);
    const target = new Living(f.level, 6, 'Unconfigured PMX', 30, 0);
    f.mobs.push(target);
    assert.equal(run('status target', {target}), 0);
    assert.deepEqual(failures, ['目标当前模型未登记战损配置：Unconfigured PMX']);
});

test('older MmdSkin keeps UUID status, material damage, holes, and persistence working without optional hide APIs', () => {
    const f = setup(config, config, yuyuko, false);
    const npc = new Villager(f.level, 8, yuyuko, 0, 0);
    npc.uuid = '3a2c6cf8-8433-4638-bca9-f63028d8bb67';
    f.mobs.push(npc);

    const damaged = f.api.applyDamage(npc, {part: 'obi', damage: 120});
    assert.ok(damaged);
    assert.equal(damaged.parts.obi.durability, 0);
    assert.equal(damaged.parts.obi.hiddenByDamage, false);
    assert.equal(damaged.parts.obi.hidden, false);
    assert.ok(damaged.holes.length > 0);
    assert.deepEqual(Array.from(npc.data.getCompound(key).getList('ownedHiddenMaterials')), []);

    f.s.handlers.scriptUnload();
    f.s.reload();
    const reloaded = f.api.getState(npc);
    assert.equal(reloaded.parts.obi.hiddenByDamage, false);
    assert.equal(reloaded.parts.obi.hidden, false);
    assert.equal(reloaded.holes.length, damaged.holes.length);

    const {messages, run} = admin(f, f.near);
    assert.equal(run('status target', {target: npc}), 1);
    assert.match(messages.at(-1), /^\[3a2c6cf8-8433-4638-bca9-f63028d8bb67\]/);
    assert.equal(f.verifyLogs.some(message => String(message).indexOf('getHiddenMaterials') >= 0), false);
});

test('hit command suggests all styles and accepts an optional bounded hole count', () => {
    const f = setup(), {command, source, failures, run} = admin(f, f.near);
    const style = command.children.hit.children.part.children.amount.children.style;
    const values = [];
    const future = {};
    assert.equal(style.suggest({getSource: () => source, args: {}}, {
        getRemainingLowerCase: () => '', suggest: value => values.push(value), buildFuture: () => future
    }), future);
    assert.deepEqual(values, Object.keys(config.styles));

    assert.equal(run('hit part amount style count', {
        part: 'coat', amount: 2, style: 'slash', count: 3
    }), 1);
    assert.equal(f.state().holes.length, 3);
    assert.equal(f.state().parts.coat.durability, 90);
    assert.equal(run('hit part amount style', {part: 'coat', amount: 1, style: 'unknown'}), 0);
    assert.match(failures.at(-1), /没有可操作的战损目标或部位/);
});

test('all verify routes restore prior battle damage, raw NBT and morphs and only sync the restored state', () => {
    const f = setup(), {command, entityType, messages, run} = admin(f, f.near);
    f.watch(f.near);
    f.advance(1);
    f.api.applyDamage(f.npc, {part: 'coat', damage: 20});
    f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 4});
    f.npc.data.getCompound(key).putString('retainedExtraField', 'exact original NBT');
    const before = f.state(), nbt = f.npc.data.copy();
    const weights = new Map(f.weights(f.npc, model));
    const counts = [f.morphWrites.length, f.sounds.length, f.particles.length];
    assert.equal(before.parts.coat.hiddenByDamage, true);
    assert.ok(before.holes.length);
    assert.equal(command.children.verify.children.target.type, entityType);
    for (const route of ['verify', 'verify target', 'target target verify']) {
        f.near.outbox.length = 0;
        assert.equal(run(route, {target: f.npc}), 1);
        assert.match(messages.at(-1), /^\[npc-1\] 战损自检 PASS · coat/);
        assert.deepEqual(f.state(), before);
        assert.deepEqual(f.npc.data, nbt);
        assert.deepEqual(new Map(f.weights(f.npc, model)), weights);
        assert.deepEqual([f.morphWrites.length, f.sounds.length, f.particles.length], counts);
        assert.equal(f.near.outbox.length, 1);
        assert.equal(f.near.outbox[0].channel, channels('sync'));
        assert.deepEqual(f.near.outbox[0].value.state, wire(before));
        const log = f.verifyLogs.at(-1), prefix = '[battle_damage][verify] PASS ';
        assert.ok(log.startsWith(prefix));
        const report = JSON.parse(log.slice(prefix.length));
        assert.equal(report.target, f.npc.uuid);
        assert.equal(report.model, model);
        assert.equal(report.parts, 11);
        assert.equal(report.materials, 14);
        assert.equal(report.bodyMorphTransitionApi, true);
        assert.match(report.clientApis, /SurfaceCutoutApi\/SurfaceCutoutGuideApi/);
    }

    f.far.selected = model;
    assert.equal(run('verify target', {target: f.far}), 1);
    assert.match(messages.at(-1), /^\[npc-2\] 战损自检 PASS/);
    assert.equal(f.far.data.contains(key), false);
    assert.deepEqual(f.state(), before);
});

test('verify reports failure and restores state and absent NBT even if the synthetic write throws', () => {
    const f = setup(), {failures, run} = admin(f, f.near);
    const before = f.state();
    f.watch(f.near);
    f.advance(1);
    f.near.outbox.length = 0;
    const put = f.npc.data.put.bind(f.npc.data);
    f.npc.data.put = (k, value) => {
        put(k, value);
        if (k === key) throw new Error('synthetic write failed');
    };
    assert.equal(run('verify'), 0);
    assert.match(failures.at(-1), /FAIL.*synthetic write failed/);
    assert.match(f.verifyLogs.at(-1), /^\[battle_damage\]\[verify\] FAIL /);
    assert.equal(f.npc.data.contains(key), false);
    assert.deepEqual(f.state(), before);
    assert.deepEqual(f.near.outbox.at(-1).value.state, wire(before));
    assert.equal(run('verify target', {target: f.far}), 0);
    assert.match(failures.at(-1), /未绑定/);
});

test('hit suggestions follow the selected model and omit destroyed or manually hidden parts', () => {
    const f = setup(), {command, source} = admin(f, f.near);
    const villager = new Villager(f.level, 4, yuyuko, 4, 0);
    f.mobs.push(villager);
    f.api.applyDamage(f.npc, {part: 'coat', damage: 35});
    f.weights(f.npc, model).set(parts.bow.hideMorph, 1);
    const aimed = command.children.hit, explicit = command.children.target.children.target.children.hit;
    function suggest(hit, prefix, args = {}) {
        const values = [], future = {};
        const builder = {getRemainingLowerCase: () => prefix, suggest: value => values.push(value), buildFuture: () => future};
        assert.equal(hit.children.part.suggest({getSource: () => source, args}, builder), future);
        return values;
    }
    const reimuParts = Object.keys(parts).filter(id => id !== 'coat' && id !== 'bow');
    assert.deepEqual(suggest(aimed, ''), reimuParts);
    assert.deepEqual(suggest(aimed, 'sa'), ['sarashi']);
    assert.deepEqual(suggest(explicit, '', {target: f.npc}), reimuParts);
    assert.deepEqual(suggest(explicit, '', {target: villager}), ['kimono', 'obi', 'skirt', 'hat']);
    assert.deepEqual(suggest(explicit, 'sk', {target: villager}), ['skirt']);
    assert.deepEqual(suggest(explicit, 'sa', {target: villager}), []);
    assert.deepEqual(suggest(explicit, '', {target: f.far}), []);
    assert.deepEqual(suggest(explicit, ''), []);
    assert.deepEqual(suggest(explicit, '', {invalidSelector: true}), []);
    f.near.aimed = villager;
    assert.deepEqual(suggest(aimed, 'ki'), ['kimono']);
    f.npc.removed = villager.removed = true;
    assert.deepEqual(suggest(aimed, ''), []);
});

test('OP repair preserves destroyed parts and recomputes stage, while reset restores them', () => {
    const f = setup(), {messages, run} = admin(f, f.near);
    const args = {target: f.npc};
    f.api.applyDamage(f.npc, {part: 'coat', damage: 35});
    f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 35});
    for (const part of ['scarf', 'obi', 'right_sleeve', 'red_skirt'])
        f.api.applyDamage(f.npc, {part, damage: 8});
    assert.ok(f.state().stage >= 2);
    assert.ok(f.state().holes.length);
    assert.equal(run('target target repair', args), 1);
    assert.match(messages.at(-1), /已跳过完全损毁部件：coat、left_sleeve/);
    const repaired = f.state();
    assert.equal(repaired.stage, 1);
    assert.equal(repaired.holes.length, 0);
    for (const id of ['coat', 'left_sleeve']) {
        assert.equal(repaired.parts[id].durability, 0);
        assert.equal(repaired.parts[id].hiddenByDamage, true);
        assert.equal(f.weights(f.npc, model).get(parts[id].hideMorph), 1);
    }
    assert.equal(repaired.parts.obi.durability, parts.obi.maxDurability);
    assert.ok(Object.isFrozen(f.api.repairDamaged(f.npc).parts));
    assert.equal(run('target target reset', args), 1);
    assert.equal(f.state().stage, 0);
    assert.ok(Object.values(f.state().parts).every(p => !p.hiddenByDamage && p.durability === p.maxDurability));
    for (const id of ['coat', 'left_sleeve']) assert.equal(f.weights(f.npc, model).has(parts[id].hideMorph), false);
    f.api.applyDamage(f.npc, {part: 'coat', damage: 35});
    assert.equal(run('reset target', args), 1);
    f.api.applyDamage(f.npc, {part: 'coat', damage: 35});
    assert.equal(run('reset'), 1);
    assert.equal(f.state().parts.coat.hiddenByDamage, false);
});

test('a rejected server morph write leaves durable state and effects untouched', () => {
    const f = setup();
    f.npc.rejectMorphs = true;
    assert.equal(f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 40}), null);
    assert.equal(f.state().parts.left_sleeve.durability, parts.left_sleeve.maxDurability);
    assert.ok(!f.npc.data.contains(key));
    assert.equal(f.sounds.length, 0);
});


test('developer blood stains use skin-reaching depth and are not starved by wounds', () => {
    const f = setup();
    f.watch(f.near);
    f.advance(1);
    for (let i = 0; i < 10; i++) f.api.addWound(f.npc, {part: 'coat', kind: 'cut', severity: 0.7, withBlood: false});
    const after = f.api.addBlood(f.npc, {part: 'coat', amount: 0.9, count: 2});
    assert.equal(after.bloodStains.length, 2);
    for (const stain of after.bloodStains) {
        assert.ok(stain.radii[2] >= 0.85, 'expected skin-reaching Z depth, got ' + stain.radii[2]);
    }
    f.deliver();
    const bloodStamps = f.canvasCalls.filter(call => call[0] === 'stampMask' && call[4] === 2);
    assert.ok(bloodStamps.length >= 2);
});

// Per-part stages on the split migrated model (tools/split_damage_stages.py).
const regions = JSON.parse(script('config/battle_damage_regions.json'));
const staged = () => setup({...config, __regions: regions}, config, migrated);
const cellCenter = (partId, stage, index = 0) => {
    const flat = regions[migrated].parts[partId].cells[stage - 1], cell = regions[migrated].cell;
    return [0, 1, 2].map(axis => (flat[index * 3 + axis] + .5) * cell);
};
const inBounds = (partId, p) => config.models[migrated].parts[partId].restBounds.min.every((v, i) => p[i] >= v) &&
    config.models[migrated].parts[partId].restBounds.max.every((v, i) => p[i] <= v);
const stageMorph = (partId, stage) => regions[migrated].parts[partId].morphs[stage - 1];

test('split model drives each part through its own stage morphs and never the whole-body group morphs', () => {
    const f = staged();
    assert.deepEqual(Object.keys(regions[migrated].parts).sort(),
        ['bow', 'left_sleeve', 'obi', 'red_skirt', 'right_sleeve', 'scarf', 'white_skirt']);
    f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 4});
    const state = f.state();
    assert.equal(state.parts.left_sleeve.stage, 1);
    assert.equal(state.parts.red_skirt.stage, 0);
    assert.equal(state.parts.coat.stage, undefined, 'the coat has no painted stages');
    assert.equal(state.stage, 1);
    assert.equal(f.weights(f.npc, migrated).get(stageMorph('left_sleeve', 1)), 1);
    assert.equal(f.weights(f.npc, migrated).get(stageMorph('red_skirt', 1)) || 0, 0);
    for (const name of config.models[migrated].damageStageMorphs)
        assert.ok(!f.morphWrites.some(op => op[0] === 'set' && Object.hasOwn(op[2], name)), name);
});

test('stage morphs left on without a saved stage (a renamed model folder) are cleared on load and by any commit', () => {
    const f = staged();
    const sleeve = stageMorph('left_sleeve', 1), skirt = stageMorph('red_skirt', 2);
    // Weights the old state left on: the entity rebinds (state loads fresh, stage 0) with them still set.
    f.npc.model = 'unsupported'; f.advance(1); f.deliver();
    f.weights(f.npc, migrated).set(sleeve, 1);
    f.weights(f.npc, migrated).set(skirt, 1);
    f.npc.model = migrated; f.advance(1); f.deliver();
    f.api.getState(f.npc); // the server's scan picks the binding up
    assert.equal(f.weights(f.npc, migrated).get(sleeve) || 0, 0, 'cleared when the state loads');
    assert.equal(f.weights(f.npc, migrated).get(skirt) || 0, 0);
    // Out of step again later: the next commit (here a light hit on another part) puts them back in step.
    f.weights(f.npc, migrated).set(sleeve, 1);
    assert.ok(f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 0.1}));
    assert.equal(f.weights(f.npc, migrated).get(sleeve) || 0, 0, 'cleared by a commit at stage 0');
});

test('stages fall only after mending past the hysteresis margin', () => {
    const f = staged();
    f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 4});
    assert.equal(f.api.mendPart(f.npc, 'left_sleeve', 2).parts.left_sleeve.stage, 1, 'loss .225 stays above .19');
    const mended = f.api.mendPart(f.npc, 'left_sleeve', 4);
    assert.equal(mended.parts.left_sleeve.stage, 0);
    assert.equal(f.weights(f.npc, migrated).get(stageMorph('left_sleeve', 1)), 0);
});

test('raising a stage absorbs holes inside the new cut, keeps others, and later hits inside it only wear', () => {
    const f = staged();
    const inside = cellCenter('red_skirt', 1, 3);
    const cells = new Set(regions[migrated].parts.red_skirt.cells[0].reduce((rows, v, i, all) =>
        i % 3 ? rows : rows.concat(all.slice(i, i + 3).join(',')), []));
    const third = regions[migrated].parts.red_skirt.cells[2];
    let outside;
    for (let i = 0; i < third.length / 3 && !outside; i++) {
        const p = cellCenter('red_skirt', 3, i), key = p.map(v => Math.floor(v / .25)).join(',');
        if (!cells.has(key) && inBounds('red_skirt', p) && Math.hypot(...p.map((v, k) => v - inside[k])) > 2) outside = p;
    }
    assert.ok(inBounds('red_skirt', inside) && outside);
    f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 1, rest: outside});
    f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 1, rest: inside});
    assert.equal(f.state().holes.length, 2);
    const sounds = f.sounds.length;
    const raised = f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 4, rest: outside});
    assert.equal(raised.parts.red_skirt.stage, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(raised.holes.map(h => plain(h.center).map(v => Math.round(v * 1e4))))),
        [outside.map(v => Math.round(v * 1e4))], 'only the hole outside the cut remains');
    assert.ok(f.sounds.length > sounds, 'the stage rise tears audibly');
    const worn = f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 1, rest: inside});
    assert.equal(worn.holes.length, 1);
    assert.ok(worn.parts.red_skirt.durability < raised.parts.red_skirt.durability);
});

test('a locked story floor survives mending and reload, and clearing it returns to the durability stage', () => {
    const f = staged();
    f.api.applyDamage(f.npc, {part: 'obi', damage: 1});
    const forced = f.api.forceStage(f.npc, '*', 2, {lock: true});
    for (const id of Object.keys(regions[migrated].parts)) assert.equal(forced.parts[id].stage, 2, id);
    assert.equal(forced.parts.coat.stage, undefined);
    assert.equal(f.api.mendPart(f.npc, 'obi', 99).parts.obi.stage, 2);
    f.s.handlers.scriptUnload();
    f.s.reload();
    const reloaded = f.s.global.restBattleDamage.getState(f.npc);
    assert.equal(reloaded.parts.obi.forced, 2);
    assert.equal(reloaded.parts.obi.forceLock, true);
    assert.equal(reloaded.parts.white_skirt.stage, 2);
    const cleared = f.s.global.restBattleDamage.clearForcedStage(f.npc, '*');
    assert.equal(cleared.parts.obi.stage, 0);
    assert.equal(cleared.parts.obi.forced, 0);
    assert.equal(f.s.global.restBattleDamage.forceStage(f.npc, 'coat', 2), null, 'a part without painted stages refuses');
});

test('an unlocked story floor holds through further damage and lifts on the first mend', () => {
    const f = staged();
    f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 1});
    assert.equal(f.api.forceStage(f.npc, 'red_skirt', 3).parts.red_skirt.stage, 3);
    assert.equal(f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 1}).parts.red_skirt.stage, 3);
    const mended = f.api.mendPart(f.npc, 'red_skirt', 1);
    assert.equal(mended.parts.red_skirt.forced, 0);
    assert.equal(mended.parts.red_skirt.stage, 0);
    assert.equal(f.weights(f.npc, migrated).get(stageMorph('red_skirt', 3)), 0);
});

test('the split PMX keeps the whole-body stage names as group morphs over the per-part morphs', () => {
    const pmx = readPmx(path.join(root, config.models[migrated].pmx));
    for (const [id, row] of Object.entries(regions[migrated].parts)) {
        row.morphs.forEach(name => assert.ok(pmx.uvMorphVertexIds.has(name), name));
        row.cells.forEach((flat, i) => assert.ok(flat.length > 0 && flat.length % 3 === 0, id + ' stage ' + (i + 1)));
    }
    for (const name of config.models[migrated].damageStageMorphs) assert.ok(!pmx.uvMorphVertexIds.has(name), name);
});

test('hundreds of holes sync as compact rows within one NBT string and decode on the client', () => {
    const f = setup({...config, maxHoles: 256, mergeRadius: 1e-4});
    f.watch(f.near);
    for (let i = 0; i < 300; i++) {
        const x = -1.9 + (i % 20) * .2, y = 12.9 + Math.floor(i / 20) * .24;
        f.api.applyDamage(f.npc, {part: 'coat', damage: .001, rest: [x, y, 1.5], style: 'arrow'});
    }
    const holes = f.state().holes;
    assert.equal(holes.length, 256);
    f.near.outbox.length = 0;
    f.advance(config.syncIntervalTicks + 1);
    const packet = f.near.outbox.filter(row => row.channel === channels('sync')).at(-1);
    assert.ok(packet, 'periodic sync sent');
    assert.equal(packet.value.holeFormat, 3);
    assert.ok(packet.value.state.holes.every(row => Array.isArray(row) && row.length === 18));
    assert.ok(Buffer.byteLength(JSON.stringify(packet.value), 'utf8') <= 60000);
    f.near.outbox.length = 0;
    f.near.outbox.push(packet);
    f.deliver();
    const client = f.c.global.restBattleDamageClient.getState(f.npc);
    assert.equal(client.holes.length, packet.value.state.holes.length);
    assert.deepEqual(plain(client.holes.at(-1)), plain(holes.at(-1)));
    const puts = new Set(f.cutouts.filter(op => op[0] === 'put').map(op => op[3]));
    assert.ok(puts.has('rest:battle_damage/' + holes.at(-1).id));
});

// ---- Holes on the real cloth surface (kubejs/config/battle_damage_surface.json) ----
const surfaceData = JSON.parse(script('config/battle_damage_surface.json'));
const withSurface = {...config, __surface: true};
function clothMesh(modelName, partId) {
    const data = config.models[modelName], pmx = readPmx(path.join(root, data.pmx));
    const materials = data.parts[partId].materials, tris = [], vertices = new Map();
    const rest = v => [v[0], v[1], -v[2]];
    for (const m of pmx.materials) {
        if (!materials.includes(m.name)) continue;
        for (let i = 0; i + 2 < m.triangles.length; i += 3) tris.push([0, 1, 2].map(k => rest(pmx.vertices[m.triangles[i + k]].position)));
        for (const id of m.ids) vertices.set(id, {p: rest(pmx.vertices[id].position), n: rest(pmx.vertices[id].normal)});
    }
    return {tris, vertices: Array.from(vertices.values())};
}
const v3 = {
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
};
function triangleDistance(q, [a, b, c]) {
    const {sub, dot} = v3, ab = sub(b, a), ac = sub(c, a), ap = sub(q, a);
    const at = (p) => Math.hypot(...sub(q, p));
    const d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return at(a);
    const bp = sub(q, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return at(b);
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return at(a.map((x, i) => x + ab[i] * v)); }
    const cp = sub(q, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return at(c);
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return at(a.map((x, i) => x + ac[i] * w)); }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
        const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return at(b.map((x, i) => x + (c[i] - x) * w));
    }
    const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
    return at(a.map((x, i) => x + ab[i] * v + ac[i] * w));
}
// Degenerate triangles give NaN and are skipped.
const meshDistance = (q, tris) => tris.reduce((best, t) => { const d = triangleDistance(q, t); return d < best ? d : best; }, Infinity);
// Vertices a hole removes, conservatively (the jagged edge can reach 0.475 * jagged further), and those of them
// on another layer: facing against the hole's cloth and 0.45 or more off its plane, well past any cloth thickness
// (the generator treats surfaces within 0.15 of each other as one piece of cloth).
function cutVertices(hole, vertices, normal = hole.normal, half = hole.half) {
    let cut = 0, far = 0;
    for (const {p, n} of vertices) {
        const d = v3.sub(p, hole.center);
        const e = d.reduce((sum, v, i) => sum + (v / hole.radii[i]) ** 2, 0);
        if (e >= hole.strength + 0.475 * hole.jagged) continue;
        const off = v3.dot(d, normal);
        if (half > 0 && Math.abs(off) >= half) continue;
        cut++;
        if (v3.dot(n, normal) < -0.3 && Math.abs(off) >= 0.45) far++;
    }
    return {cut, far};
}
function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function boxGuesses(f, count, seed, repeat = 1, damage = 0.6) {
    // The off-mesh points the old placement produced: anywhere in a part's rest box, every style, repeated so
    // nearby rips merge and grow.
    const random = seeded(seed), styles = ['explosion', 'slash', 'arrow', 'fire', 'melee'], parts = config.models[model].parts;
    for (let i = 0; i < count; i++) {
        for (const [id, part] of Object.entries(parts)) {
            const b = part.restBounds, rest = [0, 1, 2].map(a => b.min[a] + random() * (b.max[a] - b.min[a]));
            const style = styles[(i + id.length) % styles.length];
            for (let r = 0; r < repeat; r++) {
                const jitter = rest.map(v => v + (random() - 0.5) * 0.3);
                f.api.applyDamage(f.npc, {part: id, damage, rest: jitter, style});
            }
        }
    }
}

test('cloth samples cover every configured part and lie on its mesh with a unit normal', () => {
    for (const [name, data] of Object.entries(config.models)) {
        const sampled = surfaceData.models[name];
        assert.ok(sampled, name);
        for (const id of Object.keys(data.parts)) {
            const flat = sampled.parts[id];
            assert.ok(Array.isArray(flat) && flat.length >= 7 * 40 && flat.length % 7 === 0, name + '/' + id);
            const {tris} = clothMesh(name, id), step = Math.max(1, Math.floor(flat.length / 7 / 48));
            for (let i = 0; i < flat.length / 7; i += step) {
                const s = flat.slice(i * 7, i * 7 + 7);
                assert.ok(meshDistance(s.slice(0, 3), tris) < 0.012, `${name}/${id} sample ${i} off the mesh`);
                assert.ok(Math.abs(Math.hypot(s[3], s[4], s[5]) - 1) < 0.02, `${name}/${id} sample ${i} normal`);
                assert.ok(s[6] >= 0.04 && s[6] <= 0.5, `${name}/${id} sample ${i} half ${s[6]}`);
            }
        }
    }
});

test('box-guess hits land on the real cloth and never cut the far wall of a sleeve or skirt', () => {
    const meshes = Object.fromEntries(Object.keys(config.models[model].parts).map(id => [id, clothMesh(model, id)]));
    const measure = (f, legacy) => {
        let holes = 0, cut = 0, far = 0, off = 0;
        for (const hole of f.state().holes) {
            const mesh = meshes[hole.part];
            holes++;
            off = Math.max(off, meshDistance(hole.center, mesh.tris));
            let normal = hole.normal, half = hole.half;
            if (legacy) {
                // Judge an old ellipsoid against the cloth plane nearest its center.
                const flat = surfaceData.models[model].parts[hole.part];
                let best = 0, least = Infinity;
                for (let k = 0; k < flat.length; k += 7) {
                    const dd = (flat[k] - hole.center[0]) ** 2 + (flat[k + 1] - hole.center[1]) ** 2 + (flat[k + 2] - hole.center[2]) ** 2;
                    if (dd < least) { least = dd; best = k; }
                }
                normal = flat.slice(best + 3, best + 6); half = 0;
            }
            const r = cutVertices(hole, mesh.vertices, normal, half);
            cut += r.cut; far += r.far;
        }
        return {holes, cut, far, off};
    };
    const fresh = setup(withSurface), old = setup();
    boxGuesses(fresh, 4, 7, 8);
    boxGuesses(old, 4, 7, 8);
    const now = measure(fresh, false), before = measure(old, true);
    console.log('surface', JSON.stringify(now), 'legacy', JSON.stringify(before));
    // Real hits repeated on the sleeves and skirts until the rip has merged to its largest.
    const heavy = setup(withSurface), heavyOld = setup();
    for (const id of ['left_sleeve', 'right_sleeve', 'red_skirt', 'white_skirt']) {
        const flat = surfaceData.models[model].parts[id];
        for (let k = 0; k < 3; k++) {
            const at = Math.floor((k + 0.5) / 3 * flat.length / 7) * 7, rest = flat.slice(at, at + 3);
            for (let r = 0; r < 12; r++) for (const f of [heavy, heavyOld])
                f.api.applyDamage(f.npc, {part: id, damage: 0.35, rest, style: 'melee'});
        }
    }
    const big = measure(heavy, false), bigOld = measure(heavyOld, true);
    console.log('heavy surface', JSON.stringify(big), 'legacy', JSON.stringify(bigOld));
    assert.ok(now.holes >= 30 && big.holes >= 10, 'hits still make holes');
    assert.ok(now.off < 0.08, `box guesses land on the cloth (worst ${now.off})`);
    assert.ok(before.off > 1, 'the old box placement floated off the cloth');
    assert.equal(now.far, 0);
    assert.equal(big.far, 0, 'merged rips stay in their own layer');
    assert.ok(bigOld.far > 100, 'without the cloth plane the same rips cut through to the far wall');
    for (const f of [fresh, heavy]) for (const hole of f.state().holes) {
        assert.ok(hole.normal && hole.half > 0 && hole.half <= 0.5, hole.id);
        assert.ok(hole.radii.every(r => r <= (config.mergeMaxRadius || 1.6) + 1e-9), hole.id);
    }
});

test('a hit with no cloth of that garment nearby only wears it', () => {
    const f = setup(withSurface), part = config.models[model].parts.scarf, flat = surfaceData.models[model].parts.scarf;
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => [0, 1, 2].map(a => (i >> a & 1 ? part.restBounds.max : part.restBounds.min)[a]));
    const away = q => Math.sqrt(Math.min(...Array.from({length: flat.length / 7}, (_, k) =>
        (flat[k * 7] - q[0]) ** 2 + (flat[k * 7 + 1] - q[1]) ** 2 + (flat[k * 7 + 2] - q[2]) ** 2)));
    const corner = corners.reduce((best, q) => away(q) > away(best) ? q : best);
    assert.ok(away(corner) > (config.surfaceSnapReach || 0.8), 'a box corner far from the scarf');
    assert.ok(f.api.applyDamage(f.npc, {part: 'scarf', damage: 3, rest: corner, style: 'arrow'}));
    assert.equal(f.state().holes.filter(h => h.part === 'scarf').length, 0);
    assert.ok(f.state().parts.scarf.durability < part.maxDurability);
});

test('rips on opposite walls stay separate holes even when close together', () => {
    const f = setup(withSurface), flat = surfaceData.models[model].parts.left_sleeve, n = flat.length / 7;
    let pair = null;
    for (let i = 0; i < n && !pair; i++) for (let j = i + 1; j < n; j++) {
        const a = flat.slice(i * 7, i * 7 + 7), b = flat.slice(j * 7, j * 7 + 7);
        if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.4 && a[3] * b[3] + a[4] * b[4] + a[5] * b[5] < -0.5) { pair = [a, b]; break; }
    }
    assert.ok(pair, 'facing samples on the sleeve');
    for (const s of pair) f.api.applyDamage(f.npc, {part: 'left_sleeve', damage: 0.3, rest: s.slice(0, 3), style: 'arrow'});
    const holes = f.state().holes.filter(h => h.part === 'left_sleeve');
    assert.equal(holes.length, 2);
    assert.ok(v3.dot(holes[0].normal, holes[1].normal) < 0);
});

test('saved and carried holes keep their cloth plane, older ones move onto the cloth, and the client cuts the layer', () => {
    const f = setup(withSurface), flat = surfaceData.models[model].parts.red_skirt;
    f.watch(f.near);
    const sample = flat.slice(700, 707);
    assert.ok(f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 0.5, rest: sample.slice(0, 3), style: 'arrow'}));
    const made = plain(f.state().holes[0]);
    assert.deepEqual(made.normal, sample.slice(3, 6));
    assert.equal(made.half, sample[6]);
    // The wire row carries the plane and the client passes it to MmdSkin.
    f.deliver();
    const put = f.cutouts.filter(op => op[0] === 'put' && op[3] === 'rest:battle_damage/' + made.id).at(-1);
    assert.equal(put.length, 5 + 15);
    assert.deepEqual(put.slice(-4), [...made.normal, made.half]);
    // A garment taken off carries the plane.
    const carried = JSON.parse(f.api.exportGarmentDamage(f.npc, 'red_skirt'));
    assert.deepEqual(carried.holes[0].normal, made.normal);
    // A save from before planes: the hole floated 0.4 off the cloth along its normal.
    const row = f.npc.data.getCompound(key).getList('holes')[0];
    row.remove('normal'); row.remove('half');
    const center = row.get('center');
    for (let a = 0; a < 3; a++) center[a] = made.center[a] + made.normal[a] * 0.4;
    f.s.handlers.scriptUnload();
    f.s.reload();
    const loaded = f.state().holes[0];
    assert.ok(loaded.normal && loaded.half > 0);
    const {tris} = clothMesh(model, 'red_skirt');
    assert.ok(meshDistance(loaded.center, tris) < 0.08, 'moved back onto the skirt');
});

test('probe timeouts and unobserved hits take the first real cloth along the shot', () => {
    const f = setup(withSurface);
    f.watch(f.near);
    f.hurt({direct: new Arrow([0, 64.68, .3], [0, 0, -1])});
    const probe = f.near.outbox.find(p => p.channel === channels('probe')).value;
    f.advance(6);
    const first = f.state().holes[0];
    assert.ok(first, 'the timed-out probe made a hole');
    assert.equal(first.part, probe.fallbackPart);
    assert.ok(meshDistance(first.center, clothMesh(model, first.part).tris) < 0.08, 'on the cloth');
    f.unwatch(f.near);
    f.npc.yBodyRot = 90;
    f.hurt({direct: new Arrow([-0.3, 65.49, 0], [1, 0, 0])});
    f.advance(1);
    const second = f.state().holes.at(-1);
    assert.notEqual(second, first);
    assert.ok(second.normal && second.half > 0);
    assert.ok(meshDistance(second.center, clothMesh(model, second.part).tris) < 0.08, 'on the cloth');
});

// ---- Wear model 2.0 (P1): cloth × damage kind, and the open share of a garment following its wear ----
const wearConfig = {...realConfig, __surface: true};
function openShare(f, id, modelName = model, withFills = true) {
    // Holes plus the patches that cut away cloth they severed (it falls off), as the client draws them.
    const state = f.state(), flat = surfaceData.models[modelName].parts[id];
    const holes = [...state.holes, ...(withFills ? state.fills || [] : [])].filter(h => h.part === id);
    let open = 0;
    for (let k = 0; k < flat.length; k += 7) {
        const p = flat.slice(k, k + 3);
        if (holes.some(h => {
            const d = v3.sub(p, h.center), e = d.reduce((s, v, i) => s + (v / h.radii[i]) ** 2, 0);
            return e < h.strength && (!h.normal || Math.abs(v3.dot(d, h.normal)) < h.half);
        })) open++;
    }
    return open / (flat.length / 7);
}
const catchUpConfig = {...wearConfig, singleCombatHole: false, wear: {...wearConfig.wear, growNearest: 3, extraTear: true}};
function wearRun(id, style, damage, limit = 60, modelName = model, cfg = wearConfig) {
    const f = setup(cfg), flat = surfaceData.models[modelName].parts[id], random = seeded(id.length * 31 + damage);
    const max = realConfig.models[modelName].parts[id].maxDurability, curve = [];
    let hits = 0;
    while (hits < limit && f.state().parts[id].durability > 0) {
        const k = Math.floor(random() * flat.length / 7) * 7;
        f.api.applyDamage(f.npc, {part: id, damage, rest: flat.slice(k, k + 3), style});
        hits++;
        curve.push([1 - f.state().parts[id].durability / max, openShare(f, id, modelName)]);
    }
    return {f, hits, curve};
}
const at = (run, loss) => (run.curve.find(c => c[0] >= loss) || run.curve.at(-1));

test('cloth and damage kind set how many hits a garment takes, and the legacy rule is unchanged without wear', () => {
    const arrows = wearRun('coat', 'arrow', 4).hits, blows = wearRun('coat', 'melee', 6).hits, cuts = wearRun('coat', 'slash', 6).hits;
    assert.ok(arrows >= 10 && arrows <= 20, `coat takes ${arrows} arrows`);
    assert.ok(blows > arrows, 'blunt blows wear cotton slower than arrows');
    assert.ok(cuts < arrows && cuts >= 5, `blades cut cotton fastest (${cuts})`);
    assert.ok(wearRun('shoes', 'arrow', 4, 120).hits > 2 * arrows, 'wooden clogs shrug off arrows');
    const legacy = setup();
    legacy.api.applyDamage(legacy.npc, {part: 'coat', damage: 1, rest: [0.19, 14.8, 1.1], style: 'arrow'});
    assert.equal(legacy.state().parts.coat.durability, 95);
});

test('the open share of a garment follows its wear on every cloth, size and damage kind', () => {
    // Fire follows its own linear curve (wear.areaCurves.fire); everything else the shared areaCurve.
    const shared = loss => loss <= .25 ? loss / .25 * .08 : loss <= .55 ? .08 + (loss - .25) / .3 * .12 :
        loss <= .82 ? .2 + (loss - .55) / .27 * .15 : .35 + (loss - .82) / .18 * .1;
    const fireCurve = realConfig.wear.areaCurves.fire;
    const target = (loss, style) => style === 'fire' ? fireCurve[0][1] + (fireCurve[1][1] - fireCurve[0][1]) * loss : shared(loss);
    for (const [id, style, dmg] of [['coat', 'arrow', 4], ['coat', 'melee', 6], ['coat', 'slash', 6], ['white_skirt', 'fire', 1],
        ['shoes', 'melee', 6], ['red_skirt', 'arrow', 4], ['scarf', 'slash', 6]]) {
        // Very large garments catch up over more hits; the scarf has only ~50 samples.
        const area = surfaceData.models[model].areas[id], run = wearRun(id, style, dmg, 60, model, catchUpConfig), loose = area > 150 || area < 5;
        for (const [loss, open] of run.curve) {
            if (loss >= 1) continue;
            // A cut across a narrow ribbon (the scarf, ~50 samples) can sever its tail in one hit.
            assert.ok(open <= target(loss, style) + (area < 5 ? 0.15 : 0.1), `${id}/${style}: ${(open * 100).toFixed(1)}% open at ${(loss * 100).toFixed(0)}% wear`);
        }
        const late = at(run, .8);
        if (late[0] < 1) assert.ok(late[1] >= target(late[0], style) * (loose ? 0.6 : 0.7),
            `${id}/${style}: only ${(late[1] * 100).toFixed(1)}% open at ${(late[0] * 100).toFixed(0)}% wear`);
    }
});

test('a hit on a garment already as open as its wear only wears it', () => {
    // A story stage cuts 16% of the fresh skirt, already past what a light hit's wear calls for.
    const regions = JSON.parse(script('config/battle_damage_regions.json'));
    const f = setup({...wearConfig, __regions: regions}, {...wearConfig, __regions: regions}, migrated);
    assert.ok(f.api.forceStage(f.npc, 'red_skirt', 3));
    const row = regions[migrated].parts.red_skirt, cell = regions[migrated].cell, cut = new Set();
    for (let i = 0; i + 2 < row.cells[2].length; i += 3) cut.add(row.cells[2].slice(i, i + 3).join(','));
    const flat = surfaceData.models[migrated].parts.red_skirt;
    let rest = null;
    for (let k = 0; k < flat.length && !rest; k += 7)
        if (!cut.has([0, 1, 2].map(a => Math.floor(flat[k + a] / cell)).join(','))) rest = flat.slice(k, k + 3);
    f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 2, rest, style: 'arrow'});
    assert.equal(f.state().holes.filter(h => h.part === 'red_skirt').length, 0);
    assert.ok(f.state().parts.red_skirt.durability < 120);
});

// ---- Melee classification (wear block): blades cut, other blows stay blunt, plants snag ----
function meleeProbeStyle(cfg, hand, type = 'player_attack') {
    const f = setup(cfg), attacker = new Player(f.level, 9, null, 0, 4);
    attacker.look = [0, -0.12, -1];
    if (hand) attacker.getMainHandItem = () => hand;
    f.mobs.push(attacker);
    f.watch(f.near);
    f.hurt(type === 'player_attack' ? {type, direct: attacker} : {type, direct: null});
    return f.near.outbox.find(packet => packet.channel === channels('probe')).value.style;
}

test('swords and axes cut, fists and other tools stay blunt, and plants snag, only under the wear model', () => {
    for (const tag of realConfig.wear.slashItemTags)
        assert.equal(meleeProbeStyle(wearConfig, heldItem(tag)), 'slash', tag);
    assert.equal(meleeProbeStyle(wearConfig, heldItem('minecraft:pickaxes')), 'melee', 'a pickaxe is blunt');
    assert.equal(meleeProbeStyle(wearConfig, heldItem()), 'melee', 'an empty hand is blunt');
    assert.equal(meleeProbeStyle(wearConfig, null), 'melee', 'a mob without a main hand is blunt');
    assert.equal(meleeProbeStyle(wearConfig, null, 'cactus'), 'snag');
    assert.equal(meleeProbeStyle(wearConfig, null, 'sweet_berry_bush'), 'snag');
    assert.equal(meleeProbeStyle(wearConfig, null, 'stalagmite'), 'slash', 'types not overridden keep the base table');
    // Without the wear block every melee blow is blunt and plants slash, as before.
    assert.equal(meleeProbeStyle(config, heldItem('minecraft:swords')), 'melee');
    assert.equal(meleeProbeStyle(config, null, 'cactus'), 'slash');
    // A malformed tag id is skipped; the others still apply. An unknown override style falls back to the base table.
    const odd = structuredClone(wearConfig);
    odd.wear.slashItemTags = ['Not A Tag', 'minecraft:swords'];
    odd.wear.damageTypes = {cactus: 'no_such_style'};
    assert.equal(meleeProbeStyle(odd, heldItem('minecraft:swords')), 'slash');
    assert.equal(meleeProbeStyle(odd, null, 'cactus'), 'slash');
});

test('a sword still cuts when the installed Rhino cannot resolve its tag check, and cut and puncture decals stay drawable', () => {
    class SwordItem {}
    const settings = {...wearConfig, __classes: {SwordItem}};
    const sword = {isEmpty: () => false, is: () => { throw new Error('ambiguous overload'); }, getItem: () => new SwordItem()};
    assert.equal(meleeProbeStyle(settings, sword), 'slash');
    const fist = {isEmpty: () => false, is: () => { throw new Error('ambiguous overload'); }, getItem: () => ({})};
    assert.equal(meleeProbeStyle(settings, fist), 'melee');

    const f = setup();
    throughHole(f, {part: 'coat', damage: 4, style: 'slash', rest: [0, 14.7, 1]});
    throughHole(f, {part: 'coat', damage: 4, style: 'arrow', rest: [2, 14.7, 1]});
    const decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    const cut = decals.find(d => d.style === 1), hole = decals.find(d => d.style === 4);
    assert.ok(cut && cut.ry >= 0.9 && cut.rx >= 0.45, 'cut ' + JSON.stringify(cut));
    assert.ok(hole && hole.rx >= 0.28 && hole.ry >= 0.28, 'puncture ' + JSON.stringify(hole));
    const stored = f.state().injuries.find(i => i.kind === 'cut');
    assert.ok(stored.radii[1] < 0.9, 'the stored wound keeps its own size');
});

test('slashes lie along the cloth, blunt blows tear ragged, and blood seeps from the wound shape', () => {
    const orient = setup().s.global.restBattleDamageOrientSlash;
    assert.deepEqual([...orient([1.2, 0.13, 0.3], [1, 0, 0])], [0.3, 0.13, 1.2], 'side-facing cloth: long along z');
    assert.deepEqual([...orient([1.2, 0.13, 0.3], [0, 0, 1])], [1.2, 0.13, 0.3], 'front-facing cloth: long along x');
    const slash = realConfig.styles.slash, melee = realConfig.styles.melee;
    assert.ok(slash.radii[0] / slash.radii[1] > 6 && melee.radii[0] / melee.radii[1] < 1.3, 'a cut is long and thin, a burst is round');
    assert.ok(melee.jagged > 2 * slash.jagged && melee.edgeWidth > 2 * slash.edgeWidth, 'blunt edges are ragged and frayed');

    const f = setup();
    f.watch(f.near); f.advance(1);
    f.canvasCalls.length = 0;
    throughHole(f, {part: 'coat', damage: 4, style: 'slash', rest: [0, 14.7, 1]});
    const blood = () => f.canvasCalls.filter(call => call[0] === 'stampMask' && call[4] === 2);
    const first = blood();
    assert.ok(first.length >= 1, 'the wound starts bleeding at once');
    assert.ok(first[0][6] !== first[0][9] || first[0][7] !== first[0][10], 'a cut bleeds along a line, not from one point');
    assert.ok(first.every(call => call[12] <= 0.06), 'it starts thin');
    f.advance(60);
    const all = blood();
    assert.ok(all.length > first.length + 3, 'more blood seeps and trickles over time: ' + all.length);
    assert.ok(Math.min(...all.map(call => Math.min(call[7], call[10]))) < 14.7 - 0.3, 'a trickle runs down from the cut');
    f.advance(60);
    assert.equal(blood().length, all.length, 'and then stops');

    const g = setup();
    g.canvasCalls.length = 0;
    g.api.applyDamage(g.npc, {part: 'coat', damage: 4, style: 'melee', rest: [0, 14.7, 1]});
    assert.equal(g.state().bloodStains.length, 0, 'a bruise does not bleed');
    assert.ok(g.state().injuries.length > 0);
});

test('plants snag a garment far slower than a blade cuts it', () => {
    const snags = wearRun('coat', 'snag', 1, 200).hits, cuts = wearRun('coat', 'slash', 1, 200).hits;
    assert.ok(snags > 2 * cuts, `coat: ${snags} snags vs ${cuts} cuts`);
    assert.ok(wearRun('shoes', 'snag', 1, 400).hits > 200, 'wooden clogs barely notice brambles');
});

// ---- Area fixes: hole size cap, wear carried by rips, tears beside the hit ----
test('a wear-sized slash can open past the merge radius, up to ripMaxRadius', () => {
    // Widening and extra tears off: only the hit's own hole is measured.
    const f = setup(wearConfig), flat = surfaceData.models[model].parts.red_skirt;
    f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 20, rest: flat.slice(0, 3), style: 'slash'});
    const longest = Math.max(...f.state().holes.filter(h => h.part === 'red_skirt').flatMap(h => h.radii));
    assert.ok(longest > realConfig.mergeMaxRadius, `longest radius ${longest.toFixed(2)}`);
    assert.ok(longest <= realConfig.wear.ripMaxRadius + 1e-9);
});

test('every point of durability a garment loses sits in its rips, so mending them all restores it', () => {
    for (const [id, style, dmg] of [['coat', 'arrow', 4], ['coat', 'slash', 6], ['white_skirt', 'fire', 1], ['red_skirt', 'arrow', 4]]) {
        const {f} = wearRun(id, style, dmg, 6), max = realConfig.models[model].parts[id].maxDurability;
        const lost = max - f.state().parts[id].durability, holes = f.state().holes.filter(h => h.part === id);
        const carried = holes.reduce((sum, h) => sum + h.wear, 0);
        assert.ok(lost > 0 && holes.length, id);
        assert.ok(Math.abs(carried - lost) < 1e-6, `${id}/${style}: rips carry ${carried.toFixed(2)} of ${lost.toFixed(2)}`);
        for (const hole of holes) f.api.mendHole(f.npc, hole.id, 1);
        assert.ok(max - f.state().parts[id].durability < 1e-6, `${id}/${style}: ${f.state().parts[id].durability} after mending`);
    }
});

test('hits that open little or nothing still give their wear to the rips', () => {
    const f = setup(wearConfig), flat = surfaceData.models[model].parts.coat, rest = flat.slice(0, 3);
    f.api.applyDamage(f.npc, {part: 'coat', damage: 4, rest, style: 'arrow'});
    // Light hits spread over the coat mostly fall short of a hole of their own; their wear joins existing rips.
    const opened = f.api.applyDamage(f.npc, {part: 'coat', damage: 0.2, rest, style: 'arrow', count: 12});
    const before = opened.holes.filter(h => h.part === 'coat').length;
    const after = f.api.applyDamage(f.npc, {part: 'coat', damage: 1, rest, style: 'arrow'});
    const holes = after.holes.filter(h => h.part === 'coat'), lost = 100 - after.parts.coat.durability;
    assert.ok(holes.length <= before + 1);
    assert.ok(Math.abs(holes.reduce((sum, h) => sum + h.wear, 0) - lost) < 1e-6);
});

test('the garment gives way beside the hit, not across the garment', () => {
    // Default tearReach is 3; a tear placed anywhere on the skirt lands 2-8 away.
    const flat = surfaceData.models[model].parts.red_skirt, reach = 3;
    for (const k of [0, 300, 700, 1100, 1400, 1800, 2100, 2600]) {
        const f = setup(catchUpConfig), rest = flat.slice(k * 7, k * 7 + 3);
        f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 20, rest, style: 'arrow'});
        const holes = f.state().holes.filter(h => h.part === 'red_skirt');
        assert.ok(holes.length >= 2, 'the heavy hit tears a second rip');
        for (const hole of holes)
            assert.ok(Math.hypot(...hole.center.map((v, i) => v - rest[i])) < reach, `rip ${hole.id} far from the hit`);
    }
});
test('the live config changes at most one hole per hit even for strong slashes and explosions', () => {
    for (const [id, style, dmg] of [['coat', 'arrow', 4], ['coat', 'melee', 6], ['red_skirt', 'explosion', 9],
        ['red_skirt', 'slash', 11], ['white_skirt', 'fire', 1]]) {
        const f = setup(wearConfig), flat = surfaceData.models[model].parts[id], random = seeded(7 + dmg);
        const max = realConfig.models[model].parts[id].maxDurability, reach = realConfig.mergeRadius + 1e-6;
        while (1 - f.state().parts[id].durability / max < 0.9) {
            const before = new Map(f.state().holes.map(h => [h.id, JSON.stringify([h.center, h.radii, h.strength])]));
            const k = Math.floor(random() * flat.length / 7) * 7, rest = flat.slice(k, k + 3);
            f.api.applyDamage(f.npc, {part: id, damage: dmg, rest, style});
            const changed = f.state().holes.filter(h => before.get(h.id) !== JSON.stringify([h.center, h.radii, h.strength]));
            assert.ok(changed.length <= 1, `${id}/${style}: one hit changed ${changed.length} holes`);
            for (const h of changed) assert.ok(Math.hypot(...h.center.map((v, i) => v - rest[i])) < reach + 0.5,
                `${id}/${style}: hole ${h.id} changed away from the hit`);
        }
    }
});
// ---- Cloth cut off by holes: derived from the holes, cut like them, back when they are mended ----
function ringDamage() {
    const flat = surfaceData.models[model].parts.red_skirt, n = flat.length / 7, ys = [];
    for (let k = 0; k < n; k++) ys.push(flat[k * 7 + 1]);
    const top = Math.max(...ys), bottom = Math.min(...ys), y0 = top - (top - bottom) * 0.45, holes = [], placed = [];
    for (let k = 0; k < n; k++) {
        const p = flat.slice(k * 7, k * 7 + 3);
        if (Math.abs(p[1] - y0) > 0.35 || placed.some(q => Math.hypot(...q.map((v, i) => v - p[i])) < 0.45)) continue;
        placed.push(p);
        holes.push({center: p, radii: [0.6, 0.6, 0.6], strength: 0.95, jagged: 0.1, edgeWidth: 0.1, edgeRgb: 0, seed: 1, wear: 0.1,
            normal: flat.slice(k * 7 + 3, k * 7 + 6), half: flat[k * 7 + 6]});
    }
    const max = realConfig.models[model].parts.red_skirt.maxDurability;
    return {flat, n, y0, data: JSON.stringify({version: 1, variant: 'red_skirt', maxDurability: max,
        durability: max - holes.length * 0.1, holes})};
}
function wornRing(cfg = wearConfig) {
    const ring = ringDamage(), f = setup(cfg);
    f.weights(f.npc, f.npc.model).set(realConfig.models[model].parts.red_skirt.hideMorph, 1);
    f.wear('red_skirt', f.npc, 'rest:reimu_clothes', ring.data);
    return {...ring, f};
}
const cuts = (h, p) => { const d = p.map((v, i) => v - h.center[i]);
    return d.reduce((s, v, i) => s + (v / h.radii[i]) ** 2, 0) < h.strength && (!h.normal || Math.abs(v3.dot(d, h.normal)) < h.half); };

test('r18 fragments come from newly removed physical cloth and a burst excludes previous damage', () => {
    const settings = {...wearConfig, __regions: regions};
    for (const [id, slots] of [['scarf',[36]], ['left_sleeve',[40,41]], ['right_sleeve',[44,45]], ['red_skirt',[39]]]) {
        const f = setup(settings, settings, migrated);
        f.watch(f.near);
        function hit(damage, k) {
            f.near.outbox.length = 0;
            const flat = surfaceData.models[migrated].parts[id];
            const state = f.api.applyDamage(f.npc,{part:id,damage,rest:flat.slice(k,k+3),style:'slash',motion:[0.26,0.04,0.10]});
            const packet = f.near.outbox.find(p => p.channel === channels('sync') && p.value.fragments)?.value.fragments;
            return {state, packet, batch:packet?.batches.find(b => b.part === id)};
        }
        const flat = surfaceData.models[migrated].parts[id];
        let first;
        for (let i = 0; i < 6 && !first?.batch; i++) first = hit(6,Math.floor((i+.5)*flat.length/42)*7);
        assert.ok(first.batch && !first.batch.after.all, id);
        assert.deepEqual(first.batch.slots,slots);
        assert.deepEqual(first.packet.motion,[0.26,0.04,0.10]);
        const destroyed = hit(300,0);
        assert.ok(destroyed.state.parts[id].hidden && destroyed.batch?.after.all);
        assert.ok(first.batch.after.patches.length || first.batch.after.stage);
        assert.deepEqual(destroyed.batch.before,first.batch.after);
        f.near.outbox.length = 0;
        f.api.repairAll(f.npc);
        assert.ok(!f.near.outbox.some(p => p.value.fragments));
    }
});

test('without an explicit slot list every sampled garment of the all-ages Reimu flies from its own material slots', () => {
    const settings = {...wearConfig, __regions: regions};
    assert.equal(realConfig.fragments.auto, true);
    assert.ok(!realConfig.fragments.models[model], 'the all-ages model relies on derived slots');
    const def = realConfig.models[model];
    const slotsOf = id => def.materialNames.map((name, i) => def.parts[id].materials.includes(name) ? i : -1).filter(i => i >= 0);
    for (const id of ['coat', 'left_sleeve', 'red_skirt']) {
        const f = setup(settings, settings, model);
        f.watch(f.near);
        const flat = surfaceData.models[model].parts[id];
        let batch = null;
        for (let i = 0; i < 6 && !batch; i++) {
            f.near.outbox.length = 0;
            f.api.applyDamage(f.npc, {part: id, damage: 6, rest: flat.slice(Math.floor((i + .5) * flat.length / 42) * 7).slice(0, 3),
                style: 'slash', motion: [0.2, 0, 0.1]});
            batch = f.near.outbox.find(p => p.channel === channels('sync') && p.value.fragments)?.value.fragments.batches.find(b => b.part === id);
        }
        assert.ok(batch, id + ' emits fragments');
        assert.deepEqual(batch.slots, slotsOf(id), id);
    }
    const f = setup(settings, settings, model);
    f.watch(f.near); f.near.outbox.length = 0;
    const shoes = surfaceData.models[model].parts.shoes;
    f.api.applyDamage(f.npc, {part: 'shoes', damage: 300, rest: shoes.slice(0, 3), style: 'slash'});
    assert.ok(!f.near.outbox.some(p => p.value.fragments?.batches.some(b => b.part === 'shoes')), 'wooden clogs never fly as cloth');
});

test('a hit on Yuyuko\'s skirt at leg height wounds the leg behind it, not the chest', () => {
    const settings = {...wearConfig};
    const skirt = surfaceData.models[yuyuko].parts.skirt, skin = surfaceData.models[yuyuko].skin;
    assert.ok(skin.length > 7 * 500, 'skin samples are generated');
    // Front of the skirt over the legs: low, near the middle, and the frontmost cloth there.
    let front = null;
    for (let k = 0; k < skirt.length; k += 7) {
        const [x, y, z] = skirt.slice(k, k + 3);
        if (y > 3 && y < 6 && Math.abs(x) < 1.2 && (!front || z > front[2])) front = [x, y, z];
    }
    const f = setup(settings, settings, yuyuko);
    f.api.applyDamage(f.npc, {part: 'skirt', damage: 4, style: 'arrow', rest: front, side: [0, 0, 1]});
    const wound = f.state().injuries.at(-1);
    assert.ok(wound, 'the leg is wounded');
    assert.ok(wound.center[1] < 7, 'wound at leg height, got y=' + wound.center[1]);
    let onSkin = false;
    for (let k = 0; k < skin.length && !onSkin; k += 7) onSkin = Math.hypot(...skin.slice(k, k + 3).map((v, i) => v - wound.center[i])) < 0.02;
    assert.ok(onSkin, 'wound centre is a skin sample');
    assert.ok(Math.abs(wound.center[0] - front[0]) < 1.5, 'the leg behind the hit, not the far side');

    // The flared hem out at the side covers no skin along the shot or beside it: the cloth tears, the body is unhurt.
    let side = null;
    for (let k = 0; k < skirt.length; k += 7) {
        const [x, y, z] = skirt.slice(k, k + 3);
        if (y < 3 && (!side || Math.abs(x) > Math.abs(side[0]))) side = [x, y, z];
    }
    const g = setup(settings, settings, yuyuko);
    const before = g.state().parts.skirt.durability;
    g.api.applyDamage(g.npc, {part: 'skirt', damage: 4, style: 'arrow', rest: side, side: [0, 0, 1]});
    assert.ok(g.state().parts.skirt.durability < before);
    assert.equal(g.state().injuries.length, 0);
});

test('a combat fragment event follows displacement after the damage event', () => {
    const settings = {...wearConfig, __regions: regions};
    const f = setup(settings,settings,migrated);
    f.watch(f.near);
    const rest = surfaceData.models[migrated].parts.red_skirt.slice(0,3);
    f.hurt({damage:6});
    f.npc.x = 0.5;
    f.npc.z = 0.25;
    f.rayHits.push({material:'红外裙',rest});
    f.deliver(); f.render(); f.report(f.clientOutbound.pop());
    const packet = f.near.outbox.find(p => p.channel === channels('sync') && p.value.fragments)?.value.fragments;
    assert.deepEqual(packet?.motion,[0.5,0,0.25]);
});

test('a combined r18 update installs its cut before entities and emits its cloth in the same pass', () => {
    const server = {...wearConfig, __regions:regions};
    const client = {...server, __renderFragments:true};
    const f = setup(server,client,migrated);
    f.watch(f.near);
    f.api.applyDamage(f.npc,{part:'red_skirt',damage:6,style:'slash',motion:[0.4,0,0.2],
        rest:surfaceData.models[migrated].parts.red_skirt.slice(0,3)});
    f.deliver();
    assert.equal(f.cutoutPatches.size,0);
    f.render('sky');
    assert.ok(f.cutoutPatches.size > 0);
    assert.equal(f.fragmentDraws.length,0);
    f.render();
    assert.equal(f.fragmentDraws.length,1);
    assert.ok(f.fragmentDraws[0].installedCutouts > 0);
    assert.equal(f.fragmentDraws[0].partial,0.6);
    assert.deepEqual(f.fragmentDraws[0].motion,[0.4,0,0.2]);
    f.render();
    assert.equal(f.fragmentDraws.length,1);
});

test('r18 observers cut and emit locally before the server accepts a combat hit', () => {
    const settings = {...wearConfig, __regions:regions, __renderFragments:true};
    for (const [part,sample,damage] of [['scarf',6,6],['left_sleeve',70,6],['right_sleeve',70,6],['red_skirt',200,10]]) {
        const f = setup(settings,settings,migrated);
        f.watch(f.near);
        f.watch(f.far);
        const surface = surfaceData.models[migrated].parts[part];
        const material = settings.models[migrated].parts[part].materials[0];
        const rest = surface.slice(sample*7,sample*7+3);
        f.deliver();
        f.render('sky');
        f.hurt({damage,type:'stalagmite'});
        assert.equal(f.far.outbox.find(p => p.channel === channels('probe')).value.observe,false);
        f.npc.x += 0.3;
        f.npc.z += 0.1;
        f.rayHits.push({material,rest});
        f.deliver();
        f.render();
        f.render('sky');
        assert.equal(f.cutoutPatches.size,1,part);
        f.render();
        const batch = f.fragmentDraws[0].batches[0];
        const patch = batch.after.patches[0];
        assert.equal(batch.part,part);
        assert.equal(patch.length,13);
        assert.deepEqual(f.fragmentDraws[0].motion,[0.3,0,0.1]);
        assert.equal(f.state().holes.length,0);
        f.report(f.clientOutbound.pop());
        f.deliver();
        f.render('sky');
        f.render();
        const confirmed = f.fragmentDraws.at(-1).batches[0];
        assert.deepEqual(confirmed.after.patches,[patch],part);
        if (f.fragmentDraws.length > 1) assert.ok(confirmed.before.patches.some(row => JSON.stringify(row) === JSON.stringify(patch)));
        assert.equal(f.state().holes.length,1);
        assert.ok([...f.cutoutPatches.values()].every(p => !p.keyName.includes('/preview/')));
    }
});

test('a merge uses the existing cutout key and an unconfirmed merge restores it', () => {
    const settings = {...wearConfig, __regions:regions, __renderFragments:true};
    const f = setup(settings,settings,migrated);
    const flat = surfaceData.models[migrated].parts.red_skirt;
    const rest = flat.slice(1400,1403);
    f.watch(f.near);
    f.api.applyDamage(f.npc,{part:'red_skirt',damage:6,style:'slash',rest});
    f.deliver(); f.render('sky'); f.render();
    const key = [...f.cutoutPatches.keys()][0];
    f.hurt({type:'stalagmite',damage:4});
    f.rayHits.push({material:'红外裙',rest});
    f.deliver(); f.render(); f.render('sky'); f.render();
    assert.deepEqual([...f.cutoutPatches.keys()],[key]);
    const delta = f.fragmentDraws.at(-1).batches[0];
    assert.equal(delta.before.patches.length,1);
    assert.equal(delta.after.patches.length,1);
    assert.notDeepEqual(delta.before.patches,delta.after.patches);
    for (let i = 0; i <= settings.probeTimeoutTicks+2; i++) f.c.handlers.clientTick();
    assert.deepEqual([...f.cutoutPatches.keys()],[key]);
    assert.deepEqual(f.cutouts.at(-1).slice(5,8),plain(f.state().holes[0].center));
});

test('an r18 destruction preview hides locally and emits only remaining cloth', () => {
    const settings = {...wearConfig, __regions:regions, __renderFragments:true};
    const f = setup(settings,settings,migrated);
    const flat = surfaceData.models[migrated].parts.scarf;
    const rest = flat.slice(42,45);
    f.watch(f.near);
    f.api.applyDamage(f.npc,{part:'scarf',damage:6,style:'slash',rest});
    f.deliver(); f.render('sky'); f.render();
    const firstCut = f.fragmentDraws.at(-1).batches[0].after.patches;
    f.hurt({type:'stalagmite',damage:100});
    f.rayHits.push({material:'领巾',rest});
    f.deliver(); f.render(); f.render('sky'); f.render();
    const delta = f.fragmentDraws.at(-1).batches[0];
    assert.ok(delta.after.all);
    assert.deepEqual(delta.before.patches,firstCut);
    assert.ok(f.morphWrites.some(op => op[0] === 'preview' && op[2] === '隐藏·领巾' && op[3] === 1));
    assert.ok(!f.state().parts.scarf.hidden);
    f.report(f.clientOutbound.pop());
    f.deliver(); f.render('sky'); f.render();
    assert.ok(f.state().parts.scarf.hidden && f.morphWrites.some(op => op[0] === 'releasePreview'));
});

test('a ring of holes around the skirt cuts away all the cloth below it and none above', () => {
    const {flat, n, y0, f} = wornRing(), state = f.state();
    const fills = state.fills.filter(x => x.part === 'red_skirt'), holes = state.holes.filter(h => h.part === 'red_skirt');
    assert.ok(fills.length > 0 && fills.length <= realConfig.detach.maxPatches);
    assert.ok(fills.every(x => /^f[1-9]\d*$/.test(x.id) && holes.some(h => h.id === x.hole)), 'each patch names the hole that severed it');
    let below = 0, belowCut = 0, aboveCut = 0;
    for (let k = 0; k < n; k++) {
        const p = flat.slice(k * 7, k * 7 + 3);
        if (holes.some(h => cuts(h, p))) continue;
        const cut = fills.some(x => cuts(x, p));
        if (p[1] < y0 - 0.5) { below++; if (cut) belowCut++; } else if (p[1] > y0 + 0.5 && cut) aboveCut++;
    }
    assert.ok(below > 1000);
    assert.equal(belowCut, below, 'every sample below the ring is cut');
    assert.equal(aboveCut, 0, 'nothing that still hangs from the waist is cut');
});

test('cut-off cloth syncs as cutouts and returns once the holes are mended', () => {
    const {f} = wornRing();
    f.watch(f.near);
    f.advance(1);
    f.deliver();
    const keys = () => Array.from(f.cutoutPatches.keys()).filter(k => /rest:battle_damage\/f\d+$/.test(k));
    assert.equal(keys().length, f.state().fills.length);
    for (const hole of f.state().holes) f.api.mendHole(f.npc, hole.id, 1);
    assert.equal(f.state().fills.length, 0);
    f.deliver();
    assert.equal(keys().length, 0);
});

test('a hit on cloth that is already cut off only wears the garment', () => {
    const {flat, n, y0, f} = wornRing();
    let rest = null;
    for (let k = 0; k < n && !rest; k++) if (flat[k * 7 + 1] < y0 - 1.5) rest = flat.slice(k * 7, k * 7 + 3);
    const before = f.state().holes.length, durability = f.state().parts.red_skirt.durability;
    f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 4, rest, style: 'arrow'});
    assert.equal(f.state().holes.length, before);
    assert.ok(f.state().parts.red_skirt.durability < durability);
});

test('without the detach block only the holes are cut', () => {
    const plain = {...wearConfig};
    delete plain.detach;
    assert.equal(wornRing(plain).f.state().fills.length, 0);
});

test('single-shoe ignition displays immediately, and water persists only the burned side', () => {
    const settings = {...wearConfig,__erosion:true};
    const f = setup(settings,settings,migrated);
    f.level.magmaAt = ([x,y]) => x === -1 && y === 63;
    f.watch(f.near); f.advance(1); f.deliver();
    const max = f.state().parts.shoes.maxDurability;
    f.hurt({type:'hot_floor',direct:null,tags:['fire']});
    assert.equal(f.state().parts.shoes.durability,max);
    assert.ok(!f.near.outbox.some(p => p.channel === channels('probe')));
    f.deliver();
    assert.deepEqual(f.erosionDraws.at(-1).progress,[0,-1,-1,-1]);
    assert.equal(f.erosionDraws.at(-1).active,1);
    f.advance(44); f.deliver();
    assert.ok(f.state().parts.shoes.durability < max);
    const before = f.state().parts.shoes.erosion.progress[0];
    f.npc.wet = true;
    f.advance(1); f.deliver();
    const stopped = plain(f.state().parts.shoes.erosion);
    assert.equal(stopped.active,0);
    assert.deepEqual(stopped.progress,[before,-1]);
    assert.equal(f.erosionDraws.at(-1).active,0);
    f.advance(23);
    f.s.handlers.scriptUnload(); f.s.reload(); f.watch(f.near); f.advance(1);
    assert.deepEqual(plain(f.state().parts.shoes.erosion),stopped);
    f.s.global.restBattleDamage.repairAll(f.npc); f.advance(1); f.deliver();
    assert.equal(f.state().parts.shoes.erosion,undefined);
    assert.deepEqual(f.erosionDraws.at(-1).clear,['靴']);
});

test('client battle damage scripts never call console.info/warn/error directly (ApricityUI replaces console)', () => {
    for (const file of ['client_scripts/battle_damage.js', 'client_scripts/battle_damage_fire_photon.js', 'client_scripts/clothes_mending.js']) {
        const src = script(file);
        assert.ok(!/console\.(info|warn|error)\(/.test(src), file + ' calls console directly');
        assert.ok(/function log\(level, message\)/.test(src), file + ' has the guarded log');
    }
});

test('a hot floor burns only what stands on it: the shoes, then the feet, never the clothes above', () => {
    const settings = {...wearConfig,__erosion:true};
    for (const name of [model, migrated, yuyuko]) {
        const f = setup(settings,settings,name);
        f.level.magmaAt = ([x,y]) => y === 63;
        f.watch(f.near); f.advance(1); f.deliver();
        for (let i = 0; i < 60; i++) { f.hurt({type:'hot_floor',direct:null,tags:['fire'],damage:1}); f.advance(20); f.deliver(); }
        const s = f.state(), parts = realConfig.models[name].parts;
        const worn = Object.keys(s.parts).filter(id => s.parts[id].durability < parts[id].maxDurability);
        assert.ok(worn.every(id => id === 'shoes'), name + ': only the shoes wear, got ' + worn.join(','));
        assert.ok(s.holes.every(h => h.part === 'shoes'), name + ': holes only in the shoes');
        const skin = surfaceData.models[name].skin;
        let low = Infinity; for (let i = 1; i < skin.length; i += 7) low = Math.min(low, skin[i]);
        const burns = s.injuries.filter(w => w.kind === 'burn');
        if (name === yuyuko) assert.ok(burns.length > 0, 'bare feet burn');
        if (name === migrated) assert.ok(s.parts.shoes.hidden && burns.length > 0, 'the shoes burn away, then the feet');
        assert.ok(burns.every(w => w.center[1] <= low + 1.2), name + ': burns stay on the feet');
    }
});

test('lava can ignite only the skirt hem beyond the entity and eventually hide it', () => {
    const settings = {...wearConfig,__erosion:true};
    const f = setup(settings,settings,migrated);
    f.level.lavaAt = ([x,y]) => x === -1 && y === 64;
    f.watch(f.near); f.advance(7); f.deliver();
    const row = f.state().parts.red_skirt;
    assert.ok(row.erosion.active > 0 && row.erosion.active < 15);
    assert.ok(f.erosionDraws.at(-1).materials.includes('红外裙'));
    assert.equal(f.state().parts.shoes.erosion,undefined);
    f.advance(170);
    assert.equal(f.state().parts.red_skirt.durability,0);
    assert.ok(f.state().parts.red_skirt.hidden);
    assert.equal(f.state().holes.length,0);
});

test('flames left after stepping out of lava keep burning the hem and open no holes', () => {
    const settings = {...wearConfig,__erosion:true};
    const f = setup(settings,settings,migrated);
    let lava = true;
    f.level.lavaAt = ([x,y]) => lava && x === -1 && y === 64;
    f.watch(f.near); f.advance(7); f.deliver();
    assert.ok(f.state().parts.red_skirt.erosion.active > 0);
    lava = false;
    f.advance(7); f.deliver();
    assert.equal(f.state().parts.red_skirt.erosion.active,0);
    const holes = f.state().holes.length, sent = f.near.outbox.length;
    for (let i = 0; i < 5; i++) { f.hurt({type:'on_fire',direct:null,tags:['fire']}); f.advance(20); }
    assert.equal(f.state().holes.length,holes);
    assert.ok(!f.near.outbox.slice(sent).some(p => p.channel === channels('probe')));
    f.advance(300);
    const later = f.near.outbox.length;
    f.hurt({type:'on_fire',direct:null,tags:['fire']});
    assert.ok(f.near.outbox.slice(later).some(p => p.channel === channels('probe')), 'a later, unrelated fire hits as before');
});

// ---- Battle damage P2: exit holes, blast soot, edge tatter ----
const p2Config = {...config, exitHoles: realConfig.exitHoles, blastSoot: realConfig.blastSoot, tatter: realConfig.tatter, __surface: true};
function sampleWhere(modelName, id, test) {
    const flat = surfaceData.models[modelName].parts[id];
    for (let k = 0; k < flat.length; k += 7) if (test(flat.slice(k, k + 7), k / 7)) return flat.slice(k, k + 7);
    return null;
}

test('a strong arrow through a sleeve leaves an exit hole on the far wall, but not through the torso', () => {
    const sleeve = setup(p2Config);
    // Side wall of the left sleeve facing outward; the archer stands on that side.
    const s = sampleWhere(model, 'left_sleeve', q => Math.abs(q[3]) > 0.85);
    assert.ok(s, 'a side-facing sleeve sample');
    assert.ok(sleeve.api.applyDamage(sleeve.npc, {part: 'left_sleeve', damage: 8, rest: s.slice(0, 3), style: 'arrow', side: s.slice(3, 6)}));
    const holes = sleeve.state().holes.filter(h => h.part === 'left_sleeve');
    assert.equal(holes.length, 2, 'entry and exit');
    const [entry, exit] = holes;
    assert.ok(v3.dot(entry.normal, exit.normal) < -0.3, 'the exit is on the opposite wall');
    assert.ok(Math.hypot(...v3.sub(exit.center, entry.center)) < realConfig.exitHoles.maxDepth + 0.3);
    assert.ok(exit.jagged > entry.jagged, 'the exit tears more raggedly');
    // A weak arrow stops in the cloth.
    const weak = setup(p2Config);
    weak.api.applyDamage(weak.npc, {part: 'left_sleeve', damage: 2, rest: s.slice(0, 3), style: 'arrow', side: s.slice(3, 6)});
    assert.equal(weak.state().holes.filter(h => h.part === 'left_sleeve').length, 1);
    // Chest: the body is in the way.
    const torso = setup(p2Config);
    const c = sampleWhere(model, 'coat', q => q[5] > 0.9 && q[1] > 12.5 && q[1] < 14.5 && Math.abs(q[0]) < 0.6);
    assert.ok(c, 'a front chest sample');
    torso.api.applyDamage(torso.npc, {part: 'coat', damage: 8, rest: c.slice(0, 3), style: 'arrow', side: c.slice(3, 6)});
    assert.equal(torso.state().holes.filter(h => h.part === 'coat').length, 1, 'no exit through the torso');
    // Blades and blows never make one.
    const cut = setup(p2Config);
    cut.api.applyDamage(cut.npc, {part: 'left_sleeve', damage: 8, rest: s.slice(0, 3), style: 'melee', side: s.slice(3, 6)});
    assert.equal(cut.state().holes.filter(h => h.part === 'left_sleeve').length, 1);
});

test('a blast soots every garment and the skin within reach, on the blast side', () => {
    const f = setup(p2Config);
    const c = sampleWhere(model, 'red_skirt', q => q[5] > 0.8);
    f.canvasCalls.length = 0;
    assert.ok(f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 6, rest: c.slice(0, 3), style: 'explosion', side: c.slice(3, 6)}));
    const soot = f.canvasCalls.filter(call => call[0] === 'stampMask' && call[4] === 8);
    assert.ok(soot.length >= 1, 'soot stamped');
    const materials = new Set(soot.map(call => call[3]));
    for (const m of config.models[model].parts.red_skirt.materials) assert.ok(materials.has(m), 'on the skirt: ' + m);
    const center = soot[0].slice(6, 9);
    assert.ok(v3.dot(v3.sub(center, c.slice(0, 3)), c.slice(3, 6)) > 0, 'shifted toward the blast');
    // Other damage leaves no soot; without the block neither does a blast.
    const g = setup(p2Config);
    g.canvasCalls.length = 0;
    g.api.applyDamage(g.npc, {part: 'red_skirt', damage: 6, rest: c.slice(0, 3), style: 'arrow', side: c.slice(3, 6)});
    assert.equal(g.canvasCalls.filter(call => call[0] === 'stampMask' && call[4] === 8).length, 0);
    const h = setup(withSurface);
    h.canvasCalls.length = 0;
    h.api.applyDamage(h.npc, {part: 'red_skirt', damage: 6, rest: c.slice(0, 3), style: 'explosion', side: c.slice(3, 6)});
    assert.equal(h.canvasCalls.filter(call => call[0] === 'stampMask' && call[4] === 8).length, 0);
});

test('a worn garment frays in a row of notches along its free edge, and snags catch the hem', () => {
    // Without one hole per hit: the tear becomes a row of notches. With it (live): the hit's own hole frays.
    const cfgWear = {...realConfig, singleCombatHole: false, __surface: true};
    const f = setup(cfgWear);
    const edges = surfaceData.models[model].edges.red_skirt, band = realConfig.tatter.band;
    const flat = surfaceData.models[model].parts.red_skirt, random = seeded(5);
    for (let i = 0; i < 40 && f.state().parts.red_skirt.durability > 20; i++) {
        const k = Math.floor(random() * flat.length / 7) * 7;
        f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 1.5, rest: flat.slice(k, k + 3), style: 'melee'});
    }
    const holes = f.state().holes.filter(h => h.part === 'red_skirt');
    const nearEdge = h => {
        let best = Infinity, at = -1;
        for (let k = 0; k < flat.length; k += 7) {
            const d = Math.hypot(flat[k] - h.center[0], flat[k + 1] - h.center[1], flat[k + 2] - h.center[2]);
            if (d < best) { best = d; at = k / 7; }
        }
        return edges[at] < band + 0.05;
    };
    const notched = holes.filter(h => h.jagged === realConfig.tatter.shape.jagged && h.edgeRgb === realConfig.tatter.shape.edgeRgb);
    assert.ok(notched.length >= 3, 'notches once worn: ' + notched.length + ' of ' + holes.length);
    assert.ok(notched.every(nearEdge), 'all on the free edge');
    // Without the tatter block the same wear makes no notches.
    const plain = setup({...cfgWear, tatter: undefined});
    const again = seeded(5);
    for (let i = 0; i < 40 && plain.state().parts.red_skirt.durability > 20; i++) {
        const k = Math.floor(again() * flat.length / 7) * 7;
        plain.api.applyDamage(plain.npc, {part: 'red_skirt', damage: 1.5, rest: flat.slice(k, k + 3), style: 'melee'});
    }
    assert.equal(plain.state().holes.filter(h => h.jagged === realConfig.tatter.shape.jagged && h.edgeRgb === realConfig.tatter.shape.edgeRgb).length, 0);
    // Live: hits near the hem of a worn skirt fray it, still one hole per hit.
    const live = setup({...realConfig, __surface: true});
    const rnd = seeded(9);
    let frayedHits = 0;
    for (let i = 0; i < 60 && live.state().parts.red_skirt.durability > 15; i++) {
        let k = Math.floor(rnd() * flat.length / 7) * 7;
        if (i % 2 === 0) for (let j = 0; j < flat.length; j += 7) if (edges[j / 7] < 0.5 && rnd() < 0.02) { k = j; break; }
        const before = live.state().holes.length;
        live.api.applyDamage(live.npc, {part: 'red_skirt', damage: 1.5, rest: flat.slice(k, k + 3), style: 'melee'});
        const after = live.state().holes;
        assert.ok(after.length - before <= 1, 'one new hole per hit at most');
        if (after.length > before && after.at(-1).jagged === realConfig.tatter.shape.jagged) {
            frayedHits++;
            assert.ok(nearEdge(after.at(-1)));
        }
    }
    assert.ok(frayedHits >= 1, 'hem hits on the worn skirt fray it: ' + frayedHits);
    // A snag a little above the hem moves onto it.
    const g = setup(cfgWear);
    let k0 = -1;
    for (let k = 0; k < flat.length; k += 7) if (edges[k / 7] > 0.5 && edges[k / 7] < 0.8) { k0 = k; break; }
    assert.ok(k0 >= 0);
    g.api.applyDamage(g.npc, {part: 'red_skirt', damage: 3, rest: flat.slice(k0, k0 + 3), style: 'snag'});
    const snag = g.state().holes.filter(h => h.part === 'red_skirt')[0];
    assert.ok(snag && nearEdge(snag), 'the snag sits on the hem');
});

test('a spreading burn eats the garment with its wear, lets what it cuts loose fall, never heals, and little is left at the end', () => {
    for (const id of ['coat', 'red_skirt', 'shoes', 'white_skirt']) {
        const f = setup(wearConfig), flat = surfaceData.models[model].parts[id];
        const max = realConfig.models[model].parts[id].maxDurability, curve = [];
        let front = null, last = null, ahead = 0;
        for (let tick = 1; tick < 400 && !f.state().parts[id].hiddenByDamage; tick++) {
            const before = new Map(f.state().holes.map(h => [h.id, JSON.stringify([h.center, h.radii, h.strength])]));
            const rest = front ? front.center : flat.slice(Math.floor(flat.length / 14) * 7, Math.floor(flat.length / 14) * 7 + 3);
            const at = tick * 20;
            f.api.applyDamage(f.npc, {part: id, damage: 1, rest, style: 'fire', burn: {at, duration: 18}});
            const state = f.state();
            if (state.parts[id].hiddenByDamage) break;
            const changed = state.holes.filter(h => before.get(h.id) !== JSON.stringify([h.center, h.radii, h.strength]));
            // Burns skip the instant client cut, so a hit may spread to a few new fronts (burnSpreadPerHit + 1).
            assert.ok(changed.length <= 4, `${id}: one fire hit changed ${changed.length} holes`);
            front = state.holes.find(h => h.part === id && h.burnAt === at) || front;
            last = [1 - state.parts[id].durability / max, openShare(f, id), openShare(f, id, model, false)];
            // The burnt share only grows: no step is taken back, no old burn is dropped.
            if (curve.length) assert.ok(last[1] >= curve.at(-1)[1] - 0.005,
                `${id}: burnt share fell from ${(curve.at(-1)[1] * 100).toFixed(0)}% to ${(last[1] * 100).toFixed(0)}%`);
            curve.push(last);
        }
        assert.ok(f.state().parts[id].hiddenByDamage, `${id} burns away`);
        for (const [loss, open, burnt] of curve) {
            // What the fire opens itself keeps to the wear; cloth it cuts loose falls and may run ahead of it.
            assert.ok(burnt <= 0.95 * loss + 0.12, `${id}: ${(burnt * 100).toFixed(0)}% burnt open at ${(loss * 100).toFixed(0)}% wear`);
            ahead = Math.max(ahead, open - (0.95 * loss + 0.12));
            if (loss >= 0.4) assert.ok(open >= 0.55 * loss, `${id}: only ${(open * 100).toFixed(0)}% burnt at ${(loss * 100).toFixed(0)}% wear`);
        }
        assert.ok(last[1] >= 0.6, `${id}: ${(last[1] * 100).toFixed(0)}% burnt just before it falls`);
        console.log('burn', id, 'hits', curve.length, 'last', last.map(v => v.toFixed(2)).join('/'), 'fell ahead by', ahead.toFixed(2));
    }
});

test('cloth a burn cuts loose falls as fragments; what it burns away does not', () => {
    // Yuyuko's skirt is all physics: it hangs from where its bone chains start (chain-root anchors).
    for (const [name, id] of [[model, 'white_skirt'], [yuyuko, 'skirt']]) {
    assert.ok(surfaceData.models[name].anchors[id]?.length >= 20, name + '/' + id + ' has anchors');
    const f = setup(wearConfig, wearConfig, name);
    const flat = surfaceData.models[name].parts[id];
    f.watch(f.near);
    let front = null, burns = 0, debris = [];
    for (let tick = 1; tick < 400 && !f.state().parts[id].hiddenByDamage; tick++) {
        const rest = front ? front.center : flat.slice(Math.floor(flat.length / 14) * 7, Math.floor(flat.length / 14) * 7 + 3);
        const at = tick * 20, sent = f.near.outbox.length;
        f.api.applyDamage(f.npc, {part: id, damage: 1, rest, style: 'fire', burn: {at, duration: 18}});
        burns++;
        f.near.outbox.slice(sent).filter(p => p.channel === channels('sync') && p.value.fragments)
            .forEach(p => debris.push(...p.value.fragments.batches.filter(b => b.part === id)));
        front = f.state().holes.find(h => h.part === id && h.burnAt === at) || front;
    }
    assert.ok(debris.length > 0 && debris.length < burns, `${name}/${id}: ${debris.length} of ${burns} burns threw fragments`);
    for (const batch of debris) {
        if (batch.after.all) continue;
        // The burn's holes are open on both sides: only the newly severed cloth differs.
        assert.deepEqual(batch.before.patches, batch.after.patches);
        assert.ok(batch.after.detached.length > 0 && JSON.stringify(batch.before.detached) !== JSON.stringify(batch.after.detached));
    }
    }
});

test('Yuyuko\'s kimono hangs from the torso: a sleeve a burn cuts off at the shoulder falls, though it is rigid to the arm', () => {
    // One material covers the torso and both long sleeves; the sleeves are skinned rigidly to the arms near the top.
    const part = config.models[yuyuko].parts.kimono, flat = surfaceData.models[yuyuko].parts.kimono;
    const anchors = surfaceData.models[yuyuko].anchors.kimono;
    assert.deepEqual(part.anchorBones, ['上半身2', '上半身']);
    assert.ok(anchors.length >= 300 && anchors.length < 431, `${anchors.length} torso anchors`);
    assert.ok(anchors.every(k => Math.abs(flat[k * 7]) < 2), 'no anchor on a sleeve');
    // Intact, every sample still hangs through the cloth from the torso.
    const net = surfaceData.models[yuyuko].connectivity.kimono;
    assert.ok(net.piece.filter(p => net.seeded[p]).length >= flat.length / 7 - 2);
    // A fire caught on the chest creeps over the right shoulder within four hits.
    let best = 0, score = -Infinity;
    for (let k = 0; k < flat.length; k += 7) {
        const s = flat[k + 2] - 0.6 * Math.abs(flat[k]) - 0.3 * Math.abs(flat[k + 1] - 12);
        if (s > score) { score = s; best = k; }
    }
    const f = setup(wearConfig, wearConfig, yuyuko);
    let front = null;
    for (let tick = 1; tick <= 4; tick++) {
        const at = tick * 20;
        f.api.applyDamage(f.npc, {part: 'kimono', damage: 1, rest: front ? front.center : flat.slice(best, best + 3), style: 'fire', burn: {at, duration: 18}});
        front = f.state().holes.find(h => h.part === 'kimono' && h.burnAt === at) || front;
    }
    const state = f.state(), holes = state.holes.filter(h => h.part === 'kimono');
    const fills = (state.fills || []).filter(h => h.part === 'kimono');
    assert.ok(holes.length <= 16 && holes.every(h => h.center[0] > -3.5), `${holes.length} holes, none on the forearm`);
    // The forearm of that sleeve (rigid to the right elbow) is cut away with the rest of it, as falling cloth.
    assert.ok(fills.some(h => h.center[0] < -4 && h.center[1] > 14), 'the severed sleeve is filled down to the forearm');
    assert.ok(fills.some(h => h.center[0] < -4 && h.center[1] < 11), 'and its hanging furisode');
    assert.equal(state.parts.kimono.hiddenByDamage, false);
});

test('the client declares every sampled garment as a cloth with its anchor points, and clears them on dispose', () => {
    const f = setup(wearConfig);
    const declared = f.cutouts.filter(c => c[0] === 'cloth');
    for (const [name, data] of Object.entries(realConfig.models)) {
        const surface = surfaceData.models[name];
        for (const [id, part] of Object.entries(data.parts)) {
            if (!surface.parts[id]) continue;
            const row = declared.find(c => c[1] === name && JSON.stringify(c[2]) === JSON.stringify(part.materials));
            assert.ok(row, `${name}/${id} is declared`);
            const anchors = (surface.anchors || {})[id] || [];
            assert.equal(row[3].length, anchors.length * 3, `${name}/${id} anchor points`);
            if (anchors.length) assert.deepEqual(row[3].slice(0, 3), surface.parts[id].slice(anchors[0] * 7, anchors[0] * 7 + 3));
        }
    }
    f.c.global.restBattleDamageClient.dispose();
    const cleared = f.cutouts.filter(c => c[0] === 'clearCloths').map(c => c[1]).sort();
    assert.deepEqual(cleared, Object.keys(realConfig.models).sort());
});


// ---- Bandage wraps (wounds.bandage): bands along the skin laid by the bandage roll ----
// A short synthetic band across a wound, for cases about what a wrap does rather than where it runs.
// Parallel strips over the whole drawn wound (as several turns of a real bandage), so it is fully covered.
function wrapOver(f, injury, api = f.api) {
    const c = injury.center, bands = [];
    for (let dy = -1.2; dy <= 1.2 + 1e-9; dy += 0.28)
        bands.push({points: [c[0] - 1.3, c[1] + dy, c[2], c[0] + 1.3, c[1] + dy, c[2]], normals: [0, 0, 1, 0, 0, 1], length: 2.6});
    return api.addWraps(f.npc, bands);
}

test('a wrap runs along the skin between two points, covers part of the wounds under it and draws on every skin material', () => {
    // r18 Reimu's skin is one island; Yuyuko's head, body and hands are separate (clothes cover the joins).
    const surfaced = {...config, __surface: true}, f = setup(surfaced, surfaced, migrated);
    f.api.addWound(f.npc, {part: 'coat', kind: 'cut', count: 2});
    const [first, second] = f.state().injuries;
    const band = f.api.wrapPath(f.npc, first.center, second.center, 8);
    assert.ok(band && band.points.length >= 6 && band.points.length <= 96, 'a band between the two wounds');
    assert.ok(band.length >= Math.hypot(...first.center.map((v, i) => v - second.center[i])) - 1e-6);
    const laid = f.api.addWraps(f.npc, [band]);
    assert.deepEqual([...laid.covered].sort(), [first.id, second.id].sort());
    // One narrow band over a cut covers part of it: bandaged only from fullHealCoverage on.
    for (const wound of f.state().injuries) {
        assert.ok(wound.coverage > 0 && wound.coverage <= 1, wound.id + ' ' + wound.coverage);
        assert.equal(wound.bandaged, wound.coverage >= config.wounds.bandage.fullHealCoverage);
    }
    assert.deepEqual(laid.wounds.map(w => w.coverage).sort(), f.state().injuries.map(w => w.coverage).sort());
    const decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    const strips = decals.filter(decal => decal.style === 6);
    assert.deepEqual(strips.map(decal => decal.material).sort(), [...config.models[migrated].woundMaterials].sort());
    assert.ok(decals.findIndex(decal => decal.style === 6) > decals.findLastIndex(decal => decal.style !== 6), 'wraps draw on top');
    assert.deepEqual(strips[0].points, [...band.points]);
    // Too long for the limit: cut there.
    const cut = f.api.wrapPath(f.npc, first.center, second.center, 0.2);
    assert.ok(!cut || cut.length <= 0.2 + 1e-6);
    // Yuyuko's head and body skin do not join: no wrap across the collar.
    const y = setup(surfaced, surfaced, yuyuko);
    const head = [0, 18, 0.5], body = [0, 10, 1];
    assert.equal(y.api.wrapPath(y.npc, head, body, 8), null);
});

test('wraps are saved, come off once their wounds heal or by hand, and clearing wounds clears them', () => {
    const woundConfig = JSON.parse(JSON.stringify(config));
    woundConfig.wounds.potionChance = 1;
    const f = setup(woundConfig);
    throughHole(f, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const injury = f.state().injuries[0];
    const laid = wrapOver(f, injury), turns = laid.wraps.length;
    assert.deepEqual([...laid.covered], [injury.id]);
    assert.equal(f.state().injuries[0].coverage, 1);
    assert.equal(f.state().injuries[0].bandaged, true);
    // A decorative wrap on unhurt skin, far from any wound.
    const plain = f.api.addWraps(f.npc, [{points: [0, 5, 1, .5, 5, 1], normals: [0, 0, 1, 0, 0, 1], length: .5}]);
    assert.deepEqual([...plain.covered], []);
    const wraps = () => f.npc.data.getCompound('rest:battle_damage').getList('wraps').size();
    assert.equal(wraps(), turns + 1);
    // Reloading the script reads them back from the entity, coverage included.
    f.s.handlers.scriptUnload(); f.s.reload();
    f.advance(1);
    const api = f.s.global.restBattleDamage;
    assert.equal(f.state().injuries[0].bandaged, true);
    // The healing potion takes the wound away: its wraps come off, the decorative one stays.
    api.potionTreat(f.npc, 0, 0);
    assert.equal(wraps(), 1);
    // Taken off by hand near its band.
    assert.equal(api.removeWrapAt(f.npc, [3, 5, 1]), null, 'nothing there');
    assert.ok(api.removeWrapAt(f.npc, [.25, 5.1, 1]));
    assert.equal(wraps(), 0);
    // A bandage comes off whole: every turn it was laid with goes in one go, and another bandage over the same wound
    // keeps its share of cover. Clearing wounds clears wraps.
    throughHole({api, npc: f.npc}, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [4, 14.7, 1]});
    const fresh = f.state().injuries.at(-1), c = fresh.center;
    wrapOver(f, fresh, api);
    const across = api.addWraps(f.npc, [{points: [c[0], c[1] - 1.3, c[2], c[0], c[1] + 1.3, c[2]], normals: [0, 0, 1, 0, 0, 1], length: 2.6}]);
    assert.deepEqual([...across.covered], [fresh.id]);
    assert.equal(wraps(), turns + 1);
    const off = api.removeWrapAt(f.npc, [c[0] + 1.2, c[1] + 1.2, c[2]]);
    assert.equal(off.strips, turns, 'every turn of the first bandage');
    assert.deepEqual([...off.uncovered], [fresh.id]);
    assert.equal(wraps(), 1, 'the second bandage stays');
    const left = f.state().injuries.at(-1);
    assert.equal(left.bandaged, false);
    assert.ok(left.coverage > 0 && left.coverage < config.wounds.bandage.fullHealCoverage, String(left.coverage));
    wrapOver(f, fresh, api);
    api.clearWounds(f.npc);
    assert.equal(wraps(), 0);
});

test('a hand takes a whole bandage off: every strip of a long chain, the pieces a cut left, wraps saved before chains', () => {
    const f = setup();
    f.advance(5);
    throughHole(f, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const c = f.state().injuries[0].center;
    const wraps = () => f.npc.data.getCompound('rest:battle_damage').getList('wraps').size();
    const strips = () => JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]).filter(d => d.style === 6).length;
    // One press-and-drag chain longer than a strip: chainBands cuts it into strips of 32 points sharing their ends.
    const long = [];
    for (let k = 0; k < 3; k++) {
        const points = [], normals = [];
        for (let i = 0; i < 32; i++) { points.push(c[0] - 2 + (k * 31 + i) * 0.05, c[1], c[2]); normals.push(0, 0, 1); }
        long.push({points, normals, length: 31 * 0.05});
    }
    assert.equal(f.api.addWraps(f.npc, long).wraps.length, 3);
    // A slash through it, away from the first wound (a hit there merges into it), parts the strip it crosses; the
    // pieces stay one bandage.
    const ids = () => { const l = f.npc.data.getCompound('rest:battle_damage').getList('wraps'), out = [];
        for (let i = 0; i < l.size(); i++) out.push(String(l.getCompound(i).getString('id'))); return out; };
    const laidIds = ids();
    throughHole(f, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [c[0] + 1.2, c[1], c[2]]});
    const parted = wraps();
    assert.ok(ids().some(id => !laidIds.includes(id)), 'parted into new pieces: ' + ids());
    // Taken off at its far end: nothing of it stays, on the entity or drawn.
    const off = f.api.removeWrapAt(f.npc, [c[0] - 1.95, c[1], c[2]]);
    assert.equal(off.strips, parted);
    assert.equal(wraps(), 0);
    assert.equal(strips(), 0, 'no strip left drawn');

    // Wraps saved before chains were recorded: the strips one bandage laid share its tick.
    const band = (x, y) => ({points: [x, y, 1, x + .5, y, 1], normals: [0, 0, 1, 0, 0, 1], length: .5});
    f.api.addWraps(f.npc, [band(0, 5)]);
    f.advance(1);
    f.api.addWraps(f.npc, [band(0, 7), band(.5, 7)]);
    const list = f.npc.data.getCompound('rest:battle_damage').getList('wraps');
    for (let i = 0; i < list.size(); i++) list.getCompound(i).remove('chain');
    const loaded = setup();
    loaded.npc.data = f.npc.data.copy();
    loaded.state();
    const kept = () => loaded.npc.data.getCompound('rest:battle_damage').getList('wraps').size();
    assert.equal(kept(), 3);
    // A click on other cloth (another surface) still finds the wrap drawn there; only that bandage comes off.
    const first = loaded.api.removeWrapAt(loaded.npc, [.25, 5.05, 1], undefined, 'ドロワーズ');
    assert.equal(first.strips, 1);
    assert.equal(kept(), 2);
    assert.equal(loaded.api.removeWrapAt(loaded.npc, [.75, 7, 1]).strips, 2, 'both strips of the second');
    assert.equal(kept(), 0);
    assert.equal(loaded.api.removeWrapAt(loaded.npc, [.75, 7, 1]), null, 'nothing left there');
});

test('cuts heal slowly open and fully under wraps; burns and bruises heal on their own, faster cooled and slower wrapped', () => {
    const near = (a, b, why) => assert.ok(Math.abs(a - b) < 3e-4, why + ': ' + a + ' vs ' + b);
    const per = config.wounds.bandageHealPerInterval, unaided = config.wounds.unaidedHealRate;
    const f = setup();
    f.advance(5);
    f.api.addWound(f.npc, {part: 'coat', kind: 'cut'});
    const cut = f.state().injuries[0];
    f.advance(1200);
    near(cut.severity - f.state().injuries[0].severity, per * config.wounds.openHealRate, 'an uncovered cut heals slowly');
    // The heal clock treats game time 0 as unset: start it first.
    const g = setup();
    g.advance(5);
    g.api.addWound(g.npc, {part: 'coat', kind: 'burn'});
    const burn = g.state().injuries[0];
    assert.equal(burn.peak, burn.severity);
    g.advance(1200);
    const s1 = g.state().injuries[0].severity;
    near(burn.severity - s1, per * unaided, 'on its own');
    // A cold compress over the whole next period: healBonus times faster.
    const cooled = g.api.coolWounds(g.npc, burn.center, 0.3, 1200);
    assert.equal(cooled.length, 1);
    assert.ok(cooled[0].cooledUntil > 0);
    assert.equal(g.api.coolWounds(g.npc, [40, 40, 40], 0.3, 1200).length, 0, 'nothing there to cool');
    g.advance(1200);
    const s2 = g.state().injuries[0].severity;
    near(s1 - s2, per * unaided * config.wounds.cold.healBonus, 'cooled');
    assert.ok(g.state().injuries[0].peak > s2, 'progress is measured from the worst severity');
    // Wrapped all over: unsuitedPenalty slows it, and a wrapped burn never counts as bandaged.
    wrapOver(g, burn);
    assert.equal(g.state().injuries[0].bandaged, false);
    g.advance(1200);
    near(s2 - g.state().injuries[0].severity, per * unaided * (1 - config.wounds.bandage.unsuitedPenalty), 'wrapped');
    // Cuts cannot be cooled.
    assert.equal(f.api.coolWounds(f.npc, cut.center, 0.3, 1200).length, 0);
});

// ---- parts derived from garment semantics + geometry sidecar (no hand config) ----
// The Yuyuko fixture stands in for an LLM annotation (written from the PMX summary); the geometry sidecar comes
// from tools/build_garment_geometry.cjs. The kimono material is split into the torso and both long sleeves.
const {buildGeometry} = require('../../tools/build_garment_geometry.cjs');
const yuyukoSemantics = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/model_semantics/yuyuko.semantics.json'), 'utf8'));
let yuyukoGeometryCache = null;
function yuyukoGeometry() {
    if (!yuyukoGeometryCache) yuyukoGeometryCache = plain(buildGeometry(readPmx(path.join(root, realConfig.models[yuyuko].pmx)),
        yuyukoSemantics, {modelId: yuyuko, pmxSha256: yuyukoSemantics.pmxSha256, pmxPath: realConfig.models[yuyuko].pmx}));
    return yuyukoGeometryCache;
}
function derivedConfig(base = config, semantics = yuyukoSemantics) {
    const value = structuredClone(base);
    delete value.models[yuyuko];
    value.__sidecars = {
        'kubejs/config/model_semantics_cache/index.json': {schemaVersion: 1, modelToHash: {[yuyuko]: semantics.pmxSha256}},
        ['kubejs/config/model_semantics_cache/' + semantics.pmxSha256 + '.json']: semantics,
        ['3d-skin/EntityPlayer/' + yuyuko + '/model.geometry.json']: yuyukoGeometry()
    };
    return value;
}
const legacy = {kimono: 'outer_top', obi: 'sash', skirt: 'skirt_outer', hat: 'headwear'};

test('derived Yuyuko: one normalizer, unified ids, geometry and tuning equal to the hand config where they mean the same', () => {
    const geometry = yuyukoGeometry(), hand = config.models[yuyuko];
    assert.deepEqual(geometry.materialNames, hand.materialNames);
    assert.deepEqual(geometry.restBounds, hand.restBounds);
    assert.deepEqual(geometry.skinBounds, hand.skinBounds);
    assert.equal(geometry.fallbackHeight, hand.fallbackHeight);
    for (const [old, id] of Object.entries(legacy)) {
        if (old === 'kimono') continue;
        for (const field of ['restBounds', 'fallbackCenter', 'fallbackSections', 'weightedBones'])
            assert.deepEqual(geometry.garments[id][field], hand.parts[old][field], id + '.' + field);
    }
    // The kimono material is three garments: the torso keeps the torso anchors, each sleeve is the arm's subtree.
    assert.deepEqual(geometry.garments.outer_top.anchorBones, hand.parts.kimono.anchorBones);
    assert.deepEqual(geometry.garments.outer_top.bone, hand.parts.kimono.bone);
    assert.equal(geometry.garments.outer_top.vertexCount + geometry.garments.sleeve_left.vertexCount +
        geometry.garments.sleeve_right.vertexCount, measure(readPmx(path.join(root, hand.pmx)), ['着物']).vertexCount);
    const f = setup(derivedConfig(), derivedConfig(), yuyuko), state = f.api.getState(f.npc);
    assert.deepEqual(Object.keys(state.parts).sort(),
        ['footwear', 'headwear', 'outer_top', 'sash', 'skirt_outer', 'sleeve_left', 'sleeve_right']);
    assert.equal(state.parts.sash.durability, hand.parts.obi.maxDurability);
    assert.equal(state.parts.skirt_outer.durability, hand.parts.skirt.maxDurability);
    assert.equal(state.parts.headwear.durability, hand.parts.hat.maxDurability);
    assert.equal(state.parts.sleeve_left.durability, 80);
    // Below the confidence threshold a garment only renders: it is no part.
    const unsure = structuredClone(yuyukoSemantics);
    unsure.garments.footwear.confidence = 0.4;
    const g = setup(derivedConfig(config, unsure), derivedConfig(config, unsure), yuyuko);
    assert.equal(Object.hasOwn(g.api.getState(g.npc).parts, 'footwear'), false);
    // A model without semantics or geometry is not bound.
    const none = structuredClone(config);
    delete none.models[yuyuko];
    const h = setup(none, none, yuyuko);
    assert.equal(h.api.getState(h.npc), null);
});

test('derived Yuyuko destruction hides sash, skirt and hat materials; the kimono and its sleeves stay visible', () => {
    const settings = derivedConfig(), f = setup(settings, settings), npc = new Villager(f.level, 8, yuyuko, 0, 0);
    f.mobs.push(npc);
    for (const [old, id] of [['hat', 'headwear'], ['obi', 'sash'], ['skirt', 'skirt_outer']]) {
        const result = f.api.applyDamage(npc, {part: id, damage: 120});
        assert.equal(result.parts[id].hiddenByDamage, true, id);
        for (const material of config.models[yuyuko].parts[old].materials) assert.equal(npc.hiddenMaterials.has(material), true, material);
    }
    for (const id of ['outer_top', 'sleeve_left']) {
        f.api.applyDamage(npc, {part: id, damage: 120});
        assert.equal(f.api.getState(npc).parts[id].durability, 0, id);
        assert.equal(f.api.getState(npc).parts[id].hiddenByDamage, false, id);
    }
    assert.equal(npc.hiddenMaterials.has('着物'), false);
    assert.equal(f.api.getState(npc).parts.sleeve_right.durability, 80);
    // Geta come off through their hide morph.
    f.api.applyDamage(npc, {part: 'footwear', damage: 200});
    assert.equal(f.api.getState(npc).parts.footwear.hiddenByDamage, true);
    assert.equal(npc.weights.get(yuyuko).get('裸足'), 1);
    f.api.repairAll(npc);
    assert.equal(npc.hiddenMaterials.size, 0);
});

test('derived Yuyuko: a burn on the right sleeve at the shoulder seam drops that sleeve; the torso and the left sleeve stay', () => {
    const settings = derivedConfig({...realConfig}), surfaced = {...settings, __surface: true};
    const f = setup(surfaced, surfaced, yuyuko);
    // Samples on the right sleeve just below the shoulder seam (x < -1.3: the right arm's side).
    const flat = surfaceData.models[yuyuko].parts.kimono, seam = [];
    for (let k = 0; k < flat.length; k += 7) if (flat[k] < -1.3 && flat[k] > -2.4 && flat[k + 1] > 15.2) seam.push(flat.slice(k, k + 3));
    assert.ok(seam.length > 10, seam.length + ' seam samples');
    seam.sort((a, b) => a[2] - b[2]);
    for (let i = 0; i < 6; i++) {
        const at = (i + 1) * 20, rest = seam[Math.floor(i * (seam.length - 1) / 5)];
        f.api.applyDamage(f.npc, {part: 'sleeve_right', damage: 1, rest, style: 'fire', burn: {at, duration: 18}});
    }
    const state = f.state(), fills = state.fills || [];
    assert.ok(state.holes.length > 0 && state.holes.every(h => h.part === 'sleeve_right'));
    assert.ok(fills.some(h => h.part === 'sleeve_right' && h.center[1] < 11), 'the hanging furisode falls');
    assert.equal(fills.some(h => h.part === 'sleeve_left'), false, 'the left sleeve stays');
    assert.equal(fills.some(h => h.part === 'outer_top'), false, 'the torso stays');
    // The client derives the same parts when the first sync arrives, and declares the shared kimono cloth once,
    // with the torso anchors.
    f.watch(f.near); f.advance(1); f.deliver();
    const cloths = f.cutouts.filter(c => c[0] === 'cloth' && c[1] === yuyuko && c[2].includes('着物'));
    assert.equal(cloths.length, 1);
    assert.equal(cloths[0][3].length, surfaceData.models[yuyuko].anchors.kimono.length * 3);
});

test('old saves with Yuyuko\'s hand part ids load into the unified ids of the derived parts', () => {
    const f = setup(config, config, yuyuko), hand = config.models[yuyuko];
    f.api.applyDamage(f.npc, {part: 'obi', damage: 30});
    f.api.applyDamage(f.npc, {part: 'hat', damage: 120});
    // A hole on the kimono out on the left long sleeve, one on the chest.
    const sleeve = hand.parts.kimono.fallbackSections[0], chest = [0, 15.5, 1.2];
    f.api.applyDamage(f.npc, {part: 'kimono', damage: 4, rest: [sleeve[3] - 0.3, sleeve[1] + 0.5, (sleeve[2] + sleeve[5]) / 2]});
    f.api.applyDamage(f.npc, {part: 'kimono', damage: 4, rest: chest});
    f.api.addWound(f.npc, {part: 'kimono', kind: 'cut', count: 1});
    const before = f.state();
    const settings = derivedConfig(), g = setup(settings, settings, yuyuko);
    g.npc.data = f.npc.data.copy();
    const after = g.api.getState(g.npc);
    assert.equal(after.parts.sash.durability, before.parts.obi.durability);
    assert.equal(after.parts.headwear.durability, 0);
    assert.equal(after.parts.headwear.hiddenByDamage, true);
    assert.equal(after.parts.outer_top.durability, before.parts.kimono.durability);
    assert.equal(after.holes.length, before.holes.length);
    const byId = Object.fromEntries(after.holes.map(h => [h.id, h.part]));
    const old = before.holes.filter(h => h.part === 'kimono');
    assert.ok(old.some(h => h.center[0] > 3) && old.some(h => Math.abs(h.center[0]) < 1), JSON.stringify(old.map(h => h.center)));
    // Kimono holes go to the member under them: out on the left arm to the left sleeve, on the chest to the torso.
    for (const h of old) {
        if (h.center[0] > 3) assert.equal(byId[h.id], 'sleeve_left', JSON.stringify(h.center));
        else if (h.center[0] < -3) assert.equal(byId[h.id], 'sleeve_right', JSON.stringify(h.center));
        else if (Math.abs(h.center[0]) < 1) assert.equal(byId[h.id], 'outer_top', JSON.stringify(h.center));
    }
    assert.ok(after.holes.every(h => h.part !== 'kimono' && h.part !== 'obi' && h.part !== 'hat'));
    assert.equal(after.injuries.length, before.injuries.length);
    assert.ok(after.injuries.every(w => Object.hasOwn(after.parts, w.part)));
});

test('a model moved to its own folder (rest.model_data.json) loads through the same normalizer as a pack entry', t => {
    const file = path.join(root, '3d-skin/EntityPlayer', migrated, 'rest.model_data.json');
    if (!fs.existsSync(file)) return t.skip('the model folder has no sidecar on this machine');
    const raw = name => JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config', name), 'utf8'));
    const pack = raw('battle_damage.json'), surface = raw('battle_damage_surface.json');
    // The all-ages pack names no other model.
    assert.equal(Object.hasOwn(pack.models, migrated), false);
    assert.equal(Object.hasOwn(surface.models, migrated), false);
    delete pack.wear; delete pack.exitHoles; delete pack.blastSoot; delete pack.tatter; delete pack.singleCombatHole;
    const sidecar = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Geometry is keyed by unified ids in the sidecar.
    assert.ok(sidecar.sections['battle_damage_surface.json'].models.parts.skirt_outer);
    pack.__surface = surface;
    pack.__sidecars = {'kubejs/config/model_sidecars.local.json': {models: [migrated]},
        ['3d-skin/EntityPlayer/' + migrated + '/rest.model_data.json']: sidecar};
    const merged = {...config, __surface: true};
    const a = setup(pack, pack, migrated), b = setup(merged, merged, migrated);
    assert.deepEqual(Object.keys(a.api.getState(a.npc).parts), Object.keys(b.api.getState(b.npc).parts));
    const rest = surfaceData.models[migrated].parts.red_skirt.slice(0, 3);
    for (const f of [a, b]) f.api.applyDamage(f.npc, {part: 'red_skirt', damage: 3, rest, style: 'slash'});
    assert.deepEqual(plain(a.state().holes), plain(b.state().holes));
});
test('wound ids and decal seeds keep the contract the bandage outline relies on (w<serial>, seed = serial * 13)', () => {
    const f = setup(wearConfig, wearConfig, model);
    f.api.addWound(f.npc, {part: 'coat', kind: 'cut', count: 3});
    const injuries = f.state().injuries;
    assert.ok(injuries.length >= 3);
    for (const injury of injuries) assert.match(injury.id, /^w\d+$/);
    const decals = JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    const seeds = new Set(decals.map(d => d.seed));
    for (const injury of injuries) assert.ok(seeds.has((Number(injury.id.slice(1)) * 13) | 0), injury.id);
});

test('a sync with the wound cap nearly full stays well under the client 64 KB read limit', () => {
    const f = setup(wearConfig, wearConfig, model);
    f.watch(f.near); f.advance(1);
    for (const part of ['coat', 'red_skirt', 'obi', 'white_skirt', 'left_sleeve', 'right_sleeve']) for (let i = 0; i < 4; i++) f.api.addWound(f.npc, {part, kind: 'cut', count: 12, withBlood: true});
    f.advance(1);
    const sizes = f.near.outbox.filter(p => p.channel === channels('sync')).map(p => p.value.json ? p.value.json.length : JSON.stringify(p.value).length);
    assert.ok(f.state().injuries.length > 200, 'many wounds: ' + f.state().injuries.length);
    assert.ok(Math.max(...sizes) < 48000, 'sync bytes ' + Math.max(...sizes));
});

test('a new cut parts the wraps over it and soaks them with blood; a bruise leaves them whole; the blood goes with the wraps', () => {
    const f = setup();
    f.advance(5);
    throughHole(f, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const first = f.state().injuries[0];
    wrapOver(f, first);
    const wraps = () => f.npc.data.getCompound('rest:battle_damage').getList('wraps');
    const before = wraps().size();
    const lastDecals = () => JSON.parse(f.canvasCalls.filter(call => call[0] === 'setDecalsJson').at(-1)[3]);
    assert.equal(lastDecals().filter(d => d.style === 2 && d.seed > 400000).length, 0, 'no blood on the fresh wraps');
    // A bruise does not part them.
    f.api.addWound(f.npc, {part: 'coat', kind: 'bruise'});
    assert.equal(wraps().size(), before);
    // A slash through the same spot cuts them: more, shorter pieces, none passing over the hit.
    f.api.applyDamage(f.npc, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const at = f.state().injuries.find(w => w.kind === 'cut').center;
    const list = wraps(), pieces = [];
    for (let i = 0; i < list.size(); i++) {
        const row = list.getCompound(i), p = row.getList('points'), pts = [];
        for (let k = 0; k < p.size(); k++) pts.push(p.getDouble(k));
        pieces.push(pts);
    }
    assert.ok(pieces.length > before, 'parted: ' + before + ' -> ' + pieces.length);
    assert.ok(pieces.every(pts => pts.length >= 6 && pts.length <= 96));
    // The cut wound is no longer fully covered.
    assert.ok(f.state().injuries.find(w => w.kind === 'cut').coverage < 1);
    // Blood soaks into the wraps there, drawn on top of them.
    const decals = lastDecals(), stains = decals.filter(d => d.style === 2 && d.seed > 400000);
    assert.ok(stains.length >= 1, 'a blood stain on the wraps');
    assert.ok(decals.findIndex(d => d.seed > 400000) > decals.findLastIndex(d => d.style === 6), 'over the strips');
    assert.equal(stains[0].rgb, 0x7a1420);
    assert.ok(Math.hypot(stains[0].x - at[0], stains[0].y - at[1], stains[0].z - at[2]) < 0.5);
    const saved = f.npc.data.getCompound('rest:battle_damage').getList('wrapStains');
    assert.ok(saved.size() >= 1);
    // Reloaded, then the wraps come off with clearWounds and take the blood with them.
    f.s.handlers.scriptUnload(); f.s.reload(); f.advance(1);
    const api = f.s.global.restBattleDamage;
    assert.ok(f.npc.data.getCompound('rest:battle_damage').getList('wrapStains').size() >= 1);
    api.clearWounds(f.npc);
    assert.equal(f.npc.data.getCompound('rest:battle_damage').getList('wrapStains').size(), 0);
});

test('ointment: burns and bruises heal soreBonus times faster (with cold on top), cuts openBonus, never under a full wrap', () => {
    const near = (a, b, why) => assert.ok(Math.abs(a - b) < 3e-4, why + ': ' + a + ' vs ' + b);
    const per = config.wounds.bandageHealPerInterval, unaided = config.wounds.unaidedHealRate, salve = config.wounds.salve;
    const g = setup();
    g.advance(5);
    g.api.addWound(g.npc, {part: 'coat', kind: 'burn'});
    const burn = g.state().injuries[0];
    const done = g.api.salveWounds(g.npc, burn.center, 0.3);
    assert.equal(done.salved.length, 1);
    assert.equal(done.covered, 0);
    assert.ok(done.salved[0].salvedUntil > 0);
    // Rubbing on more refreshes the coat, it does not stack.
    const until = done.salved[0].salvedUntil;
    assert.equal(g.api.salveWounds(g.npc, burn.center, 0.3).salved[0].salvedUntil, until);
    assert.equal(g.api.salveWounds(g.npc, [40, 40, 40], 0.3).salved.length, 0, 'nothing there');
    g.advance(1200);
    near(burn.severity - g.state().injuries[0].severity, per * unaided * salve.soreBonus, 'salved burn');
    // Salve and a cold compress add up.
    const s1 = g.state().injuries[0].severity;
    g.api.coolWounds(g.npc, burn.center, 0.3, 1200);
    g.advance(1200);
    near(s1 - g.state().injuries[0].severity, per * unaided * (salve.soreBonus + config.wounds.cold.healBonus - 1), 'salve + cold');

    // A cut: openBonus on its open rate; a wrapped cut cannot be salved.
    const f = setup();
    f.advance(5);
    f.api.addWound(f.npc, {part: 'coat', kind: 'cut'});
    const cut = f.state().injuries[0];
    assert.equal(f.api.salveWounds(f.npc, cut.center, 0.3).salved.length, 1);
    f.advance(1200);
    near(cut.severity - f.state().injuries[0].severity, per * config.wounds.openHealRate * salve.openBonus, 'salved open cut');
    for (const [kind, rate, bonus] of [['bruise', unaided, salve.soreBonus], ['puncture', config.wounds.openHealRate, salve.openBonus]]) {
        const extra = setup();
        extra.advance(5);
        extra.api.addWound(extra.npc, {part: 'coat', kind});
        const wound = extra.state().injuries[0];
        assert.equal(extra.api.salveWounds(extra.npc, wound.center, 0.3).salved.length, 1);
        extra.advance(1200);
        near(wound.severity - extra.state().injuries[0].severity, per * rate * bonus, 'salved ' + kind);
    }
    const h = setup();
    h.advance(5);
    throughHole(h, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const wrapped = h.state().injuries[0];
    wrapOver(h, wrapped);
    assert.equal(h.state().injuries[0].bandaged, true);
    const blocked = h.api.salveWounds(h.npc, wrapped.center, 0.3);
    assert.equal(blocked.salved.length, 0);
    assert.equal(blocked.covered, 1, 'salve goes on before the wrap');
    // Saved and read back.
    f.s.handlers.scriptUnload(); f.s.reload(); f.advance(1);
    assert.ok(f.state().injuries[0].salvedUntil > 0);
});

test('a wound is credited for its first full bandaging once, saved with it; woundsAt finds wounds under a point', () => {
    const f = setup();
    f.advance(5);
    throughHole(f, {part: 'coat', damage: 3, style: 'slash', count: 1, rest: [0, 14.7, 1]});
    const injury = f.state().injuries[0];
    assert.deepEqual([...f.api.creditBandaged(f.npc, [injury.id])], [], 'not bandaged yet');
    const first = wrapOver(f, injury);
    assert.deepEqual([...first.newlyBandaged], [injury.id]);
    assert.deepEqual([...f.api.creditBandaged(f.npc, first.newlyBandaged)], [injury.id]);
    assert.deepEqual([...wrapOver(f, injury).newlyBandaged], [], 'laying a strip on an already bandaged wound is not a transition');
    assert.deepEqual([...f.api.creditBandaged(f.npc, [injury.id])], [], 'once');
    f.s.handlers.scriptUnload(); f.s.reload(); f.advance(1);
    const api = f.s.global.restBattleDamage;
    assert.deepEqual([...api.creditBandaged(f.npc, [injury.id])], [], 'still credited after a reload');
    assert.equal(api.woundsAt(f.npc, injury.center, 0).map(w => w.id)[0], injury.id);
    assert.equal(api.woundsAt(f.npc, [40, 40, 40], 0).length, 0);
});
