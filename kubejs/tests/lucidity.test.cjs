// Lucidity: the live 0-100 awareness reading (server_scripts/body_contact_state.js) and what happens while an NPC is not
// lucid (server_scripts/body_contact_lucidity.js), plus how it shows next to the relation display.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {test} = require('node:test');
const {read} = require('./pack_files.cjs');
const plain = v => JSON.parse(JSON.stringify(v));

class RL { constructor(id) { this.id = String(id); } toString() { return this.id; } equals(o) { return String(o) === this.id; } }
class Effect { constructor(id) { this.id = id; } }
class Instance { constructor(effect, duration, amp) { this.effect = effect; this.duration = duration; this.amp = amp; }
    getAmplifier() { return this.amp; } getDuration() { return this.duration; } }

function world(options = {}) {
    const effects = {};
    for (const id of ['youkaishomecoming:drunk', 'youkaishomecoming:sober', 'youkaishomecoming:hypnosis',
        'youkaishomecoming:aphrodisiac', 'youkaishomecoming:beaten']) effects[id] = new Effect(id);
    let time = 1000, ticks = 0;
    const level = {getTime: () => time, dimension: 'minecraft:overworld', equals: o => o === level};
    const active = new Map();
    const npc = {
        uuid: 'npc-1', level, sleeping: false,
        isSleeping() { return this.sleeping; }, stopSleeping() { this.sleeping = false; },
        hasEffect: e => active.has(e), getEffect: e => active.get(e) || null,
        addEffect: i => active.set(i.effect, i), removeEffect: e => active.delete(e),
        isRemoved: () => false, isAlive: () => true, getDisplayName: () => ({getString: () => '灵梦'}),
        distanceToSqr: () => 4
    };
    const sent = [];
    const player = {uuid: 'player-1', level, sendData: (channel, data) => sent.push({channel, data: JSON.parse(data.json)}),
        distanceToSqr: () => 4, displayClientMessage() {}};
    const facts = [], settled = [], fixtures = [], moods = [], bonds = [];
    let friendship = 0;
    const metrics = {'rest:mood': 0};
    const ticksFns = [], unload = [];
    const global = {
        bridgeFeedingFact: e => facts.push(e),
        restRelationship: {settle: e => settled.push(e)},
        restBodyContactBeaten: undefined
    };
    const classes = {
        UUID: {fromString: s => String(s)}, ResourceLocation: RL,
        ForgeRegistries: {MOB_EFFECTS: {getValue: rl => effects[String(rl)] || null}},
        FieldOfView: {}, VisionObserver: {}, MobEffectInstance: Instance
    };
    const ctx = vm.createContext({
        global, Object, Array, String, Number, Math, JSON, Date, isFinite,
        console: {info() {}, warn() {}, error() {}},
        Java: {loadClass: name => classes[name.split('.').pop()]},
        JsonIO: {
            read: file => options.config || JSON.parse(read(file.replace(/^kubejs\//, ''))),
            readString: file => options.config ? JSON.stringify(options.config) : read(file.replace(/^kubejs\//, ''))
        },
        Ingredient: {of: tag => ({test: stack => (stack.tags || []).includes(tag.slice(1))})},
        Utils: {server: {get tickCount() { return ticks; },
            getPlayerList: () => ({getPlayers: () => ({size: () => 1, get: () => player}), getPlayer: () => player})}},
        ServerEvents: {tick: fn => ticksFns.push(fn)},
        CreatureChatEvents: {
            registerPerceptionProducer: () => ({isSuccess: () => true}),
            onScriptUnload: fn => unload.push(fn),
            getFriendshipLevel: () => friendship,
            beginPlayerObservation: () => ({recognizedName: () => 'Tester'}),
            emitPerceptionFixture: (id, json) => { fixtures.push(JSON.parse(json)); return {isSuccess: () => true}; },
            upsertBond: (...event) => { bonds.push(event); return {isSuccess: () => true}; },
            getRelationMetric: (n, p, key) => metrics[key] || 0,
            addRelationMetric: (n, p, key, delta) => { moods.push(delta); metrics[key] = (metrics[key] || 0) + delta; return metrics[key]; }
        }
    });
    vm.runInContext(read('server_scripts/body_contact_state.js'), ctx, {filename: 'body_contact_state.js'});
    vm.runInContext(read('server_scripts/body_contact_lucidity.js'), ctx, {filename: 'body_contact_lucidity.js'});
    const drink = (level) => level ? active.set(effects['youkaishomecoming:drunk'], new Instance(effects['youkaishomecoming:drunk'], 2400, level - 1))
        : active.delete(effects['youkaishomecoming:drunk']);
    return {
        global, npc, player, sent, facts, settled, fixtures, moods, bonds, effects, active, drink,
        hypnotize: on => on ? active.set(effects['youkaishomecoming:hypnosis'], new Instance(effects['youkaishomecoming:hypnosis'], 100, 0)) : active.delete(effects['youkaishomecoming:hypnosis']),
        setFriendship: v => { friendship = v; },
        reading: () => plain(global.restLucidity(npc, player)),
        tick(n = 10) { for (let i = 0; i < n; i++) { ticks++; time++; ticksFns.forEach(fn => fn({server: {tickCount: ticks}})); } },
        later(t) { time += t; },
        popups: () => sent.filter(p => p.channel === 'rest:relation_feedback').map(p => p.data),
        unload: () => unload.forEach(fn => fn())
    };
}

test('lucidity is the lowest of its sources; drunk levels, beaten, hypnosis and sleep map to the agreed values', () => {
    const w = world();
    assert.deepEqual([w.reading().value, w.reading().tier], [100, 'lucid']);
    const seen = [];
    for (let level = 1; level <= 5; level++) { w.drink(level); seen.push([w.reading().value, w.reading().tier]); }
    w.drink(0);
    // Each level from a sober start; the tier only rises with hysteresis, so read them fresh.
    assert.deepEqual(seen.map(s => s[0]), [90, 75, 55, 40, 20]);
    assert.deepEqual(seen.map(s => s[1]), ['lucid', 'lucid', 'hazy', 'hazy', 'unconscious']);
    const fresh = world();
    fresh.global.restBodyContactBeaten = () => true;
    // body_contact_state.js reads beaten itself from the effect: give it the effect.
    fresh.active.set(fresh.effects['youkaishomecoming:beaten'], new Instance(fresh.effects['youkaishomecoming:beaten'], 100, 0));
    fresh.drink(2);
    const r = fresh.reading();
    assert.equal(r.value, 25, 'beaten (25) beats tipsy (75)');
    assert.equal(r.tier, 'unconscious');
    assert.deepEqual(r.sources.map(s => s.id).sort(), ['beaten', 'drunk']);
    assert.equal(r.canConsent, false);
    const h = world();
    h.hypnotize(true);
    assert.deepEqual([h.reading().value, h.reading().tier, h.reading().canConsent], [15, 'unconscious', false]);
});

test('both edges of a tier retain their previous state within the hysteresis band', () => {
    const edges = world({config: {drunkValues: [100, 67, 64, 74, 75, 25]}});
    edges.drink(1);
    assert.equal(edges.reading().tier, 'lucid', '67 remains lucid on the way down');
    edges.drink(2);
    assert.equal(edges.reading().tier, 'hazy', '64 crosses the lower edge');
    edges.drink(3);
    assert.equal(edges.reading().tier, 'hazy', '74 remains hazy on the way up');
    edges.drink(4);
    assert.equal(edges.reading().tier, 'lucid', '75 crosses the upper edge');
    const w = world();
    w.drink(3);
    assert.equal(w.reading().tier, 'hazy');
    w.drink(1);
    assert.equal(w.reading().tier, 'lucid', '90 clears 75');
    w.drink(5);
    assert.equal(w.reading().tier, 'unconscious', 'falls at once');
    w.drink(3);
    assert.equal(w.reading().tier, 'hazy', '55 clears 35');
    // Sleep with wake progress: 10 + progress, rising past 70 needs 75 and she wakes at the threshold first.
    const s = world();
    s.npc.sleeping = true;
    assert.deepEqual([s.reading().value, s.reading().tier, s.reading().wakeable], [10, 'unconscious', true]);
    s.global.restLucidityCore.wakeBy(s.npc, 30);
    assert.deepEqual([s.reading().value, s.reading().tier], [40, 'hazy']);
    s.global.restLucidityCore.wakeBy(s.npc, 29);
    assert.equal(s.reading().value, 69);
    assert.equal(s.reading().tier, 'hazy', 'never lucid while still asleep');
    assert.equal(s.global.restLucidityCore.wakeBy(s.npc, 2), true, 'the threshold wakes her');
    assert.equal(s.npc.sleeping, false);
    assert.equal(s.reading().tier, 'lucid');
});

test('a hazy NPC still knows a familiar face; out cold she knows no one; tipsy is still herself', () => {
    const w = world();
    w.drink(3);
    assert.equal(w.reading().identifies, false);
    w.setFriendship(2);
    assert.equal(w.reading().identifies, true);
    w.drink(5);
    assert.equal(w.reading().identifies, false);
    w.drink(2);
    assert.deepEqual([w.reading().tier, w.reading().canConsent, w.reading().drunkLevel], ['lucid', true, 2]);
});

test('gentle touch wakes a sleeper gradually, a rough one startles her awake with a small mood drop', () => {
    const w = world();
    w.npc.sleeping = true;
    const touch = w.global.restLucidityTouch;
    let woke = false;
    for (let i = 0; i < 20 && !woke; i++) { w.tick(10); woke = touch(w.npc, w.player, {tier: 1, tidy: false}).woke; }
    assert.equal(woke, true);
    assert.equal(w.npc.sleeping, false);
    assert.equal(w.moods.length, 0, 'waking her gently costs nothing');
    assert.equal(touch(w.npc, w.player, {tier: 1}), null, 'awake: nothing to wake');
    const r = world();
    r.npc.sleeping = true;
    const rough = r.global.restLucidityTouch(r.npc, r.player, {tier: 3});
    assert.deepEqual(plain(rough), {woke: true, startled: true});
    assert.equal(r.npc.sleeping, false);
    assert.ok(r.moods[0] < 0 && r.moods[0] >= -10, 'startle mood is small: ' + r.moods[0]);
    assert.match(r.fixtures.at(-1).summary, /惊醒/);
    // Waking ends sleep even if a second source keeps her impaired.
    const d = world();
    d.npc.sleeping = true;
    d.drink(5);
    assert.equal(d.reading().wakeable, true);
    assert.equal(d.global.restLucidityTouch(d.npc, d.player, {tier: 3}).woke, true);
    assert.equal(d.reading().tier, 'unconscious');
});

test('care while she is out is replayed when she comes round: seen results in full, half-remembered at half, slept-through unseen not at all', () => {
    const w = world();
    const care = (outcome, visible) => w.global.restLucidityDefer(w.npc, w.player,
        {outcome, region: '前臂', item: 'kubejs:bandage', visibleResult: visible, entry: {npc: 'npc-1', player: 'player-1', outcome, receipt: 'r-' + outcome}});
    assert.equal(care('WOUND_BANDAGED', true), false, 'lucid: settle on the spot, nothing queued');
    w.drink(3);
    assert.equal(care('WOUND_COOLED', false), true, 'hazy, unseen');
    w.drink(5);
    assert.equal(care('WOUND_BANDAGED', true), true, 'out cold, but she will see the bandage');
    assert.equal(care('WOUND_COOLED', false), true, 'out cold and nothing to see');
    w.tick(10);
    assert.equal(w.facts.length, 0, 'nothing while she is out');
    w.drink(0);
    w.tick(10);
    assert.deepEqual(w.facts.map(f => [f.outcome, f.scale, f.deferredFrom]),
        [['WOUND_COOLED', 0.5, 'hazy'], ['WOUND_BANDAGED', 1, 'unconscious']]);
    assert.deepEqual(w.fixtures.filter(f => f.payload.kind === 'care').map(f => f.summary),
        ['你迷迷糊糊记得，有人给伤处冷敷过；你醒来发现，伤口包扎好了。']);
    // At most queueLimit per NPC and player.
    const q = world();
    q.drink(5);
    for (let i = 0; i < 12; i++) q.global.restLucidityDefer(q.npc, q.player, {outcome: 'BLOOD_CLEANED', visibleResult: true,
        entry: {outcome: 'BLOOD_CLEANED', receipt: 'b' + i}});
    q.drink(0);
    q.tick(10);
    assert.equal(q.facts.length, 8);
    assert.equal(q.facts[0].receipt, 'b4', 'the oldest give way');
});

test('a blocked intimate act is noted once per impaired spell and settled as a boundary violation she remembers', () => {
    const w = world();
    assert.equal(w.global.restLucidityViolation(w.npc, w.player, 'clothing_removal', {item: '外褂'}), false, 'lucid: not this path');
    w.drink(4);
    assert.equal(w.global.restLucidityViolation(w.npc, w.player, 'clothing_removal', {item: '外褂'}), true);
    assert.equal(w.global.restLucidityViolation(w.npc, w.player, 'graffiti'), false, 'once per spell');
    w.tick(10);
    assert.equal(w.settled.length, 0);
    assert.equal(w.bonds.length, 0);
    w.drink(0);
    w.tick(10);
    assert.equal(w.settled.length, 1);
    assert.equal(w.settled[0].outcome, 'BOUNDARY_VIOLATION');
    assert.equal(w.settled[0].recognizedName, 'Tester');
    assert.match(w.fixtures.find(f => f.payload.kind === 'violation').summary, /^你迷迷糊糊记得，Tester趁你意识不清时想解开或脱下你的外褂/);
    assert.equal(w.bonds.length, 1);
    assert.deepEqual(w.bonds[0].slice(0, 4), ['npc-1', 'player-1', 'rest:neg/boundary/impaired/1000', 'other']);
    // A new spell can be noted again.
    w.drink(5);
    assert.equal(w.global.restLucidityViolation(w.npc, w.player, 'touch'), true);
});

test('feeding: lucid anything, hazy only a non-alcoholic drink, unconscious nothing; tea sobers her up a level', () => {
    const w = world();
    const food = {getUseAnimation: () => 'EAT', getItem: () => ({getFoodProperties: () => null})};
    const water = {getUseAnimation: () => 'DRINK', getItem: () => ({getFoodProperties: () => null})};
    const tea = {getUseAnimation: () => 'DRINK', tags: ['youkaishomecoming:tea'], getItem: () => ({getFoodProperties: () => ({
        getEffects: () => ({size: () => 1, get: () => ({getFirst: () => ({getEffect: () => w.effects['youkaishomecoming:sober']})})})
    })})};
    const sake = {getUseAnimation: () => 'DRINK', tags: ['youkaishomecoming:sake'], getItem: () => ({getFoodProperties: () => null})};
    const allowed = stack => w.global.restLucidityFeedAllowed(w.npc, w.player, stack).allowed;
    assert.deepEqual([food, water, sake].map(allowed), [true, true, true]);
    w.drink(3);
    assert.deepEqual([food, water, tea, sake].map(allowed), [false, true, true, false]);
    assert.match(w.global.restLucidityFeedAllowed(w.npc, w.player, sake).text, /不能再喝酒/);
    w.drink(5);
    assert.deepEqual([food, water, tea].map(allowed), [false, false, false]);
    w.drink(4);
    w.global.restLucidityAfterFeed(w.npc, w.player, tea);
    assert.equal(w.reading().drunkLevel, 3, 'tea takes one level off');
    w.global.restLucidityAfterFeed(w.npc, w.player, water);
    assert.equal(w.reading().drunkLevel, 3, 'plain water does not');
});

test('drinking shows on the relation popup as extras; a heavy drunk ends in a hangover eased by care', () => {
    const w = world();
    w.drink(2);
    w.global.restLucidityAfterFeed(w.npc, w.player, {getUseAnimation: () => 'DRINK', getItem: () => ({getFoodProperties: () => null})});
    w.tick(10);
    let pop = w.popups().at(-1);
    assert.deepEqual(plain(pop.changes), [0, 0, 0], 'relation changes untouched');
    assert.deepEqual(plain(pop.extras), [{id: 'rest:drunk', delta: 2, value: 2}]);
    w.drink(4);
    w.tick(10);
    pop = w.popups().at(-1);
    assert.deepEqual(plain(pop.extras).map(e => e.id).sort(), ['rest:drunk', 'rest:lucidity']);
    // Looked after while drunk: one cold compress (it lands in the queue and counts against the hangover).
    w.global.restLucidityDefer(w.npc, w.player, {outcome: 'WOUND_COOLED', visibleResult: false, entry: {outcome: 'WOUND_COOLED', receipt: 'c'}});
    w.drink(0);
    w.tick(10);
    const hangover = w.moods.at(-1);
    assert.equal(hangover, -10 + 4, 'hangover -10, eased by 4 per care');
    assert.match(w.fixtures.at(-1).summary, /酒醒/);
    // Nothing situational left: no more popups.
    const count = w.popups().length;
    w.tick(30);
    assert.equal(w.popups().length, count);
    // The display hook says nothing once she is sober and lucid.
    assert.equal(w.global.restLucidityDisplay(w.npc, w.player), null);
    w.drink(3);
    assert.deepEqual(plain(w.global.restLucidityDisplay(w.npc, w.player)), {drunkLevel: 3, tier: 'hazy', value: 55, tierWord: '恍惚'});
});

test('unload removes every global it set', () => {
    const w = world();
    w.unload();
    for (const key of ['restLucidity', 'restLucidityCore', 'restLucidityDefer', 'restLucidityViolation', 'restLucidityTouch',
        'restLucidityFeedAllowed', 'restLucidityAfterFeed', 'restLucidityDisplay', 'bodyContactState'])
        assert.equal(w.global[key], undefined, key);
});

// ---- display: head slots, popup extras, details row ----

test('head slots append drunk and lucidity only while they apply; relation slots stay first', () => {
    let provider = null, situation = null;
    const ctx = vm.createContext({
        global: {restLucidityDisplay: () => situation}, Object, Array, String, Number, Math, JSON,
        Java: {loadClass: () => ({fromString: s => s})},
        Utils: {server: {getPlayerList: () => ({getPlayer: () => ({level: {getEntity: () => ({})}})})}},
        Platform: {getInfo: () => ({getVersion: () => '1.4.0'})},
        CreatureChatEvents: {
            registerRelationDisplayProvider: (ns, id, priority, fn) => { provider = fn; return {isSuccess: () => true}; },
            registerCustomInteraction: () => ({isSuccess: () => true}),
            getRelationMetricsJson: () => JSON.stringify({'rest:affection': 40, 'rest:trust': 20, 'rest:mood': 10}),
            getFriendshipLevel: () => 1
        }
    });
    vm.runInContext(read('server_scripts/cchat/actions/bridge_relation_display.js'), ctx);
    const project = () => JSON.parse(provider('npc', 'player'));
    assert.equal(project().slots.length, 3);
    situation = {drunkLevel: 3, tier: 'hazy', value: 55};
    const p = project();
    assert.deepEqual(p.slots.slice(3), ['rest:textures/gui/relations/drunk_3.png', 'rest:textures/gui/relations/lucid_hazy.png']);
    assert.equal(p.slotRings.length, 5);
    assert.deepEqual(p.slotMetrics, ['rest:affection', 'rest:trust', 'rest:mood', '', '']);
    situation = {drunkLevel: 1, tier: 'lucid', value: 90};
    assert.deepEqual(project().slots.slice(3), ['rest:textures/gui/relations/drunk_1.png', 'rest:textures/gui/relations/lucid_lucid.png']);
    situation = null;
    assert.equal(project().slots.length, 3);
});

function popupClient() {
    let receive = null, paint = null;
    let now = 1000;
    const drawn = [], texts = [];
    const ctx = vm.createContext({
        Object, Array, String, Number, Math, JSON, Date: {now: () => now},
        Java: {loadClass: name => name.endsWith('ResourceLocation') ? class { constructor(ns, path) { this.path = ns + ':' + path; } } :
            name.endsWith('Minecraft') ? {getInstance: () => ({player: {isShiftKeyDown: () => true}, level: {}, options: {hideGui: false},
                font: {width: s => String(s).length * 6}})} : {hasShiftDown: () => true}},
        Platform: {isLoaded: () => false},
        Text: {of: s => String(s)},
        NetworkEvents: {dataReceived: (ch, fn) => { receive = fn; }},
        ClientEvents: {loggedOut() {}, paintScreen: fn => { paint = fn; }}
    });
    vm.runInContext(read('client_scripts/cchat_relation_feedback.js'), ctx);
    const send = obj => receive({data: {getString: () => JSON.stringify(obj)}});
    const frame = () => {
        now += 140;
        drawn.length = 0; texts.length = 0;
        paint({width: 400, height: 240, screen: null, text: t => texts.push(String(t)),
            graphics: {blit: tex => drawn.push(tex.path), setColor() {}, fill() {}}});
        return {drawn: drawn.slice(), texts: texts.slice()};
    };
    return {send, frame};
}

test('the relation popup takes extras-only updates beside the usual three changes, and old packets still work', () => {
    const c = popupClient();
    c.send({npc: 'n', changes: [1, 0, 0], mood: 0});
    assert.equal(c.frame().drawn.length, 1, 'an old packet without extras');
    const d = popupClient();
    d.send({npc: 'n', changes: [0, 0, 0], mood: 0, extras: [{id: 'rest:drunk', delta: 1, value: 3}]});
    let f = d.frame();
    assert.deepEqual(f.drawn, ['rest:textures/gui/relations/drunk_3.png']);
    assert.ok(f.texts.includes('醉意 +1'));
    d.send({npc: 'n', changes: [0, 0, 0], mood: 0, extras: [{id: 'rest:lucidity', delta: -1, value: 'hazy'}]});
    f = d.frame();
    assert.deepEqual(f.drawn.sort(), ['rest:textures/gui/relations/drunk_3.png', 'rest:textures/gui/relations/lucid_hazy.png'], 'merged into one card');
    assert.ok(f.texts.includes('恍惚 -1'));
    const e = popupClient();
    e.send({npc: 'n', changes: [0, 0, 0], mood: 0, extras: [{id: 'rest:unknown', delta: 1, value: 1}]});
    assert.equal(e.frame().drawn.length, 0, 'unknown extras are ignored');
});
