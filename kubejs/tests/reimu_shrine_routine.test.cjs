const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const shrine = 'gensokyolegacy:hakurei_shrine';
const maiden = 'youkaishomecoming:shrine_maiden';
const homeKey = 'cchat_structure_home';
const drainKey = 'cchat_reimu_spirit_next_passive_drain';
const role = 'roles/reimu/cchat_reimu_';
class Tag {
    constructor(fields = {}) { Object.assign(this, fields); }
    contains(key) { return Object.hasOwn(this, key); }
    getCompound(key) { return this[key] || new Tag(); }
    getString(key) { return this[key] || ''; }
    getInt(key) { return this[key] || 0; }
    getLong(key) { return this.getInt(key); }
    getBoolean(key) { return this[key] === true; }
    putString(key, value) { this[key] = value; }
    putInt(key, value) { this[key] = value; }
    putLong(key, value) { this[key] = value; }
    putBoolean(key, value) { this[key] = value; }
    put(key, value) { this[key] = value; }
    remove(key) { delete this[key]; }
}
function fixture() {
    const entity = { type: maiden, uuid: 'reimu', living: true, isLiving: () => true,
        isAlive: () => true, getType: () => maiden, tags: { contains: () => false },
        persistentData: new Tag(), level: { dimension: 'minecraft:overworld', getDayTime: () => 2000 } };
    const api = { cchatDirectorRuntime: { hasCchatIdentity: () => true }, reimuMode: { isShrineMode: () => true },
        cchatScriptModules: { define(spec, factory) { Object.assign(api, factory(api, {}).globals); } } };
    const hooks = {}, remembered = [], places = [];
    const events = { registerCustomInteraction() { return {success:true}; }, hasCharacterSheet: () => true,
        getNamedLocations() { const names = places.slice(); return {iterator: () => ({
            hasNext: () => names.length > 0, next: () => names.shift() })}; },
        getLocationDimension: () => entity.level.dimension, getLocation: () => [1, 2, 3],
        rememberLocation(...args) { remembered.push(args); return true; } };
    const classes = { KubeJSEventHelper: events, GiftPoolManager: null, CompoundTag: Tag, ForgeRegistries: { ENTITY_TYPES: { getKey: type => type } },
        TagKey: {create: () => ({})} };
    function load(file, extra = {}) {
        const filename = path.join(__dirname, '../server_scripts/cchat', file + '.js');
        vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {global: api,
            Java: {loadClass(name) { const key = name.split('.').pop(); return Object.hasOwn(classes, key) ? classes[key] : class {}; }},
            console: {warn() {}, info() {}, error() {}}, ...extra}, {filename});
    }
    load(role + 'daily_contract');
    load('location/creaturechat_structure_location', {ServerEvents: {tick(fn) {hooks.scan = fn;}}});
    load(role + 'daily_engine');
    load(role + 'feed_engine', {ServerEvents: {loaded() {}, unloaded() {}}, PlayerEvents: {loggedIn() {}}, ItemEvents: {entityInteracted() {}}});
    load(role + 'engine');
    function bind(fields = {}) {
        entity.persistentData.put(homeKey, new Tag({name:'博丽神社/入口', dimension:entity.level.dimension,
            structureId:shrine, x:1, y:2, z:3, ...fields}));
    }
    const scan = () => hooks.scan({server:{getTickCount: () => 100, getEntities: () => ({size: () => 1, get: () => entity})}});
    return {api, entity, bind, scan, places, remembered};
}

test('an ordinary overworld Reimu gets no default home, meals, drain, or routine even with furniture waypoints', () => {
    const {api, entity, scan, places, remembered} = fixture();
    places.push('博丽神社/归家点', '博丽神社/餐桌', '博丽神社@1,2,3/卧室');
    scan();
    assert.equal(entity.persistentData.contains(homeKey), false);
    assert.deepEqual(remembered, []);
    assert.equal(api.cchatReimuFeedEngine.poll(entity, 24000), null);
    assert.equal(entity.persistentData.contains(drainKey), false);
    for (const trigger of [api.reimuFeed.triggerMeal, api.reimuFeed.triggerCooking, api.reimuRoutine.triggerSweep, api.reimuRoutine.triggerRest])
        assert.equal(trigger(entity, {}).reason, 'SHRINE_HOME_REQUIRED');
    assert.equal(api.cchatReimuDailyEngine.available(entity), false);
    const lines = api.reimuFeedQuest.statusLines(null, null, entity).join('\n');
    assert.match(lines, /尚未绑定博丽神社/);
    assert.doesNotMatch(lines, /下一次饭点|预期下个状态/);
});

test('strict binding ignores a free home, opt-out, and old generated coordinates while accepting genuine manual and recovered homes', () => {
    const {api, entity, bind, places, scan} = fixture();
    const enabled = () => api.reimuLocationHelper.hasShrineHome(entity);
    bind({structureId:'', manual:true});
    assert.equal(enabled(), false);
    const legacy = {name:'博丽神社/归家点', x:-6889, y:95, z:5533, hasBounds:true,
        minX:-6935, minY:75, minZ:5505, maxX:-6855, maxY:120, maxZ:5565};
    bind(legacy);
    assert.equal(enabled(), false);
    bind({...legacy, manual:true});
    assert.equal(enabled(), true);
    api.reimuLocationHelper.pauseAutoLocation(entity, legacy.name);
    places.push('博丽神社@1,2,3/入口');
    scan();
    assert.equal(enabled(), false);
    api.reimuLocationHelper.resumeAutoLocation(entity, legacy.name);
    scan();
    assert.equal(enabled(), true);
    assert.equal(entity.persistentData.getCompound(homeKey).getString('name'), places[0]);
});

test('a bound resident can eat at breakfast and unbinding clears the daily drain deadline', () => {
    const {api, entity, bind} = fixture();
    bind();
    assert.equal(api.cchatReimuDailyEngine.available(entity), true);
    assert.equal(api.cchatReimuFeedEngine.poll(entity, 500).flow, 'reimu_meal');
    assert.equal(entity.persistentData.getLong(drainKey), 2900);
    api.reimuLocationHelper.pauseAutoLocation(entity, '博丽神社/入口');
    assert.equal(api.cchatReimuFeedEngine.poll(entity, 6000), null);
    assert.equal(entity.persistentData.contains(drainKey), false);
    api.reimuLocationHelper.resumeAutoLocation(entity, '博丽神社/入口');
    bind();
    api.cchatReimuFeedEngine.poll(entity, 10000);
    assert.equal(entity.persistentData.getLong(drainKey), 12400);
    api.reimuMode.isShrineMode = () => false;
    assert.equal(api.reimuFeed.triggerMeal(entity, {}).reason, 'SHRINE_MODE_REQUIRED');
});

test('scheduler rejects manual aliases, cancels an unbound active meal with its cleanup, and admits unrelated work', () => {
    const {api, entity, bind} = fixture();
    const runs = new Map(), cancelled = [], ended = [];
    const runtime = {hasCchatIdentity: () => true, validate() {}, get: id => runs.get(id),
        start(graph, entry, bindings, options) {
            const id = graph.source_migration.id;
            runs.set(id, {id, status:'running', cleanup:options.cleanup});
            return id;
        },
        cancel(id, reason) {
            const run = runs.get(id);
            cancelled.push([id, reason]);
            run.cleanup(reason, {entered_tick:1, run_id:id});
            Object.assign(run, {status:'cancelled', reason, cleanup_status:'confirmed'});
        }};
    const engine = api.createReimuEngine(runtime, {now: () => 1, entities: () => [],
        adapter: name => name === 'feed' ? {bind() {}, configureSchedules() {}, end: (e, reason) => ended.push([e.uuid, reason])} : null});
    const sources = ['source_meal', 'source_cooking', 'source_held_feed', 'source_daily_rest', 'source_daily_chore', 'source_promise'];
    engine.load({graphs:sources.map(id => ({source_migration:{id}, entry:'A', stages:{A:{}}}))});
    for (const id of ['reimu_meal', 'reimu_cooking', 'reimu_held_feed', 'source_daily_rest', 'source_daily_chore'])
        assert.equal(engine.start(id, entity, {manual:true}).reason, 'SHRINE_HOME_REQUIRED');
    bind();
    assert.equal(engine.start('reimu_meal', entity).success, true);
    entity.persistentData.remove(homeKey);
    engine.tick();
    engine.tick();
    assert.deepEqual(cancelled, [['source_meal', 'SHRINE_HOME_REQUIRED']]);
    assert.deepEqual(ended, [['reimu', 'SHRINE_HOME_REQUIRED']]);
    assert.equal(engine.start('source_promise', entity).success, true);
});
