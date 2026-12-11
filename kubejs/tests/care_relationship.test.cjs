// Care outcomes settle into affection / trust / mood (bridge_feeding_relationship.js): bandaging, cooling, cleaning
// blood and salving are paid, a miscare costs a little mood, and care replayed when she comes round (scale) counts
// for its share.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');

function setup() {
    const metrics = new Map(), extensions = new Map(), settled = [];
    const level = {time: 24000 * 3 + 100, getTime() { return this.time; }};
    const npc = {uuid: 'npc-1', level, persistentData: {getString: () => '', remove() {}},
        getDisplayName: () => ({getString: () => 'Reimu'})};
    const ok = {isSuccess: () => true};
    const key = (n, p, k) => n + '/' + p + '/' + k;
    const global = {cchatWishes: {onRelationshipSettled: (target, e, s, delta) => settled.push({kind: e.outcome, delta})}};
    const context = vm.createContext({global, Math, JSON, Object, Array, Number, String, console,
        Java: {loadClass: () => ({fromString: s => s})},
        Utils: {server: {getAllLevels: () => [{getEntity: id => id === npc.uuid ? npc : null}], persistentData: null, playerList: null}},
        CreatureChatEvents: {
            onScriptUnload() {}, registerRelationMetric: () => ok, recordFriendshipDecreaseSignal() {},
            hasPlayerExtension: (n, p, k) => extensions.has(key(n, p, k)),
            getPlayerExtensionJson: (n, p, k) => extensions.get(key(n, p, k)),
            setPlayerExtensionJson: (n, p, k, v) => { extensions.set(key(n, p, k), v); return true; },
            getRelationMetric: (n, p, k) => metrics.get(k) || 0,
            setRelationMetric: (n, p, k, v) => { metrics.set(k, v); return v; },
            addRelationMetric: (n, p, k, d) => { const v = (metrics.get(k) || 0) + d; metrics.set(k, v); return v; }
        }});
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/bridge_feeding_relationship.js'), 'utf8'), context);
    let receipt = 0;
    const settle = (outcome, extra = {}) => {
        const before = {a: metrics.get('rest:affection') || 0, t: metrics.get('rest:trust') || 0, m: metrics.get('rest:mood') || 0};
        global.restRelationship.settle({npc: npc.uuid, player: 'player-1', recognizedName: 'Alex', receipt: 'r' + (++receipt),
            outcome, gameTick: level.time, item: 'kubejs:bandage', region: '前臂', ...extra});
        const r = v => Math.round(v * 1000) / 1000;
        return {a: r((metrics.get('rest:affection') || 0) - before.a), t: r((metrics.get('rest:trust') || 0) - before.t),
            m: r((metrics.get('rest:mood') || 0) - before.m)};
    };
    return {settle, metrics, settled};
}

// Raw values before the shared scaling: affection x(.25 + .005 trust), trust x.12, mood as is (trust starts at 0).
test('bandaging pays as much as mending; cooling, blood cleaning and salving a little less', () => {
    const f = setup();
    assert.deepEqual(f.settle('WOUND_BANDAGED'), {a: 0.5, t: 0.36, m: 10});
    const g = setup();
    assert.deepEqual(g.settle('WOUND_COOLED'), {a: 0.25, t: 0.18, m: 8});
    const h = setup();
    assert.deepEqual(h.settle('WOUND_SALVED'), {a: 0.375, t: 0.24, m: 10});
    const k = setup();
    assert.deepEqual(k.settle('BLOOD_CLEANED'), {a: 0.25, t: 0.18, m: 0});
    // Cleaning the same spot again pays less (shared with brushing and massage).
    assert.deepEqual(k.settle('BLOOD_CLEANED'), {a: 0.125, t: 0.09, m: 0});
    // Every one of them reaches the wishes.
    assert.deepEqual(f.settled.map(s => s.kind), ['WOUND_BANDAGED']);
});

test('a miscare costs 3 to 5 mood; care she only half remembers (scale) counts for its share', () => {
    const f = setup();
    assert.deepEqual(f.settle('WOUND_MISCARE', {penalty: 4}), {a: 0, t: 0, m: -4});
    assert.deepEqual(f.settle('WOUND_MISCARE', {penalty: 9}), {a: 0, t: 0, m: -5});
    assert.deepEqual(f.settle('WOUND_MISCARE'), {a: 0, t: 0, m: -4});
    const g = setup();
    assert.deepEqual(g.settle('WOUND_BANDAGED', {scale: 0.5}), {a: 0.25, t: 0.18, m: 5});
    const h = setup();
    assert.deepEqual(h.settle('WOUND_BANDAGED', {scale: 1}), {a: 0.5, t: 0.36, m: 10});
    // A penalty is not softened by scale.
    const k = setup();
    assert.deepEqual(k.settle('WOUND_MISCARE', {penalty: 3, scale: 0.5}), {a: 0, t: 0, m: -3});
});
