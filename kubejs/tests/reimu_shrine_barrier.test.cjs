const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Shrine Barrier: registers, suppresses hostile mob spawns, and repels intruders', (t) => {
    const scriptPath = path.resolve(__dirname, '../server_scripts/creaturechat_reimu_shrine_barrier.js');
    const code = fs.readFileSync(scriptPath, 'utf8');

    let spawnedHandler = null;
    let tickHandler = null;

    const mockEntityEvents = {
        spawned: (fn) => { spawnedHandler = fn; }
    };

    const mockServerEvents = {
        tick: (fn) => { tickHandler = fn; },
        command: () => {}
    };

    const mockGlobal = {};

    const sandbox = {
        EntityEvents: mockEntityEvents,
        ServerEvents: mockServerEvents,
        BlockEvents: { rightClicked: () => {} },
        ItemEvents: { rightClicked: () => {}, entityInteracted: () => {} },
        global: mockGlobal,
        console: console,
        Java: {
            loadClass: (name) => {
                if (name === 'com.owlmaddie.tracker.ActiveChatEntityIndex') {
                    return { getUrgeTrackedEntities: () => [] };
                }
                if (name === 'net.minecraft.world.phys.AABB') {
                    return function(x1, y1, z1, x2, y2, z2) {
                        return { x1, y1, z1, x2, y2, z2 };
                    };
                }
                if (name === 'net.minecraft.world.phys.Vec3') {
                    return function(x, y, z) { return { x, y, z }; };
                }
                if (name === 'net.minecraft.world.entity.monster.Enemy') {
                    return { isInstance: (e) => !!e.monster };
                }
                if (name === 'net.minecraft.tags.EntityTypeTags') {
                    return { RAIDERS: 'raiders_tag' };
                }
                return {};
            }
        },
        Date: Date,
        Math: Math,
        String: String,
        Number: Number,
        JSON: JSON
    };

    const vm = require('node:vm');
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    assert.ok(mockGlobal.shrineBarrier, 'shrineBarrier should be exported to global');
    assert.equal(typeof mockGlobal.shrineBarrier.isProtected, 'function');
    assert.equal(typeof mockGlobal.shrineBarrier.register, 'function');

    // 1. 注册博丽神社结界 (坐标 100, 64, 100)
    mockGlobal.shrineBarrier.register('minecraft:overworld', 100, 64, 100, null, 'test');

    // 2. 测试位置保护判定
    assert.equal(mockGlobal.shrineBarrier.isProtected('minecraft:overworld', 100, 64, 100), true, 'Center should be protected');
    assert.equal(mockGlobal.shrineBarrier.isProtected('minecraft:overworld', 120, 64, 100), true, '20 blocks away should be protected');
    assert.equal(mockGlobal.shrineBarrier.isProtected('minecraft:overworld', 200, 64, 100), false, '100 blocks away should not be protected');

    // 3. 测试刷怪拦截
    let canceled = false;
    let discarded = false;
    const hostileZombie = {
        isAlive: () => true,
        monster: true,
        type: { id: 'minecraft:zombie', category: 'monster' },
        x: 105, y: 64, z: 105,
        discard: () => { discarded = true; }
    };
    const spawnEvent = {
        entity: hostileZombie,
        level: { dimension: 'minecraft:overworld' },
        cancel: () => { canceled = true; }
    };
    spawnedHandler(spawnEvent);
    assert.equal(canceled, true, 'Hostile mob spawn in shrine must be cancelled');
    assert.equal(discarded, false, 'Cancellation must remain with KubeJS; no manual discard');

    // 4. 测试友好生物（非怪物）不被拦截
    let sheepCanceled = false;
    const sheep = {
        isAlive: () => true,
        monster: false,
        type: { id: 'minecraft:sheep', category: 'creature' },
        x: 105, y: 64, z: 105
    };
    spawnedHandler({
        entity: sheep,
        level: { dimension: 'minecraft:overworld' },
        cancel: () => { sheepCanceled = true; }
    });
    assert.equal(sheepCanceled, false, 'Passive animals must not be cancelled');

    // 5. 测试巡检驱赶与排斥
    let targetCleared = false;
    let navTarget = null;
    let deltaMotion = null;
    const invadingCreeper = {
        isAlive: () => true,
        monster: true,
        type: { id: 'minecraft:creeper', category: 'monster' },
        x: 110, y: 64, z: 100, // 距离中心 10 格（在 18 格斥力区内）
        target: { type: { id: 'youkaishomecoming:shrine_maiden' } },
        damageReceived: 0,
        getTarget: function() { return this.target; },
        setTarget: function(t) { this.target = t; targetCleared = (t === null); },
        navigation: {
            moveTo: (x, y, z, speed) => { navTarget = { x, y, z, speed }; }
        },
        setDeltaMovement: (vec) => { deltaMotion = { dx: vec.x, dy: vec.y, dz: vec.z }; },
        attack: function(amt) { this.damageReceived += amt; }
    };

    const mockLevel = {
        dimension: 'minecraft:overworld',
        getEntities: () => [],
        getEntitiesOfClass: () => [invadingCreeper],
        getTime: () => 40
    };
    const mockServer = {
        tickCount: 40, // 40 tick (2 seconds boundary)
        getAllLevels: () => ({ iterator: () => {
            let pending = true;
            return { hasNext: () => pending, next: () => { pending = false; return mockLevel; } };
        } }),
        runCommandSilent: () => {}
    };

    tickHandler({ server: mockServer });

    assert.equal(targetCleared, true, 'Aggro on Reimu must be cleared');
    assert.ok(navTarget !== null, 'Flee navigation must be issued');
    assert.ok(navTarget.x > 110, 'Flee navigation must point AWAY from shrine center (x > 110)');
    assert.ok(deltaMotion !== null, 'Kinetic repulsion must be applied inside 18 blocks');
    assert.ok(deltaMotion.dx > 0, 'Kinetic repulsion must push outward');
    assert.equal(invadingCreeper.damageReceived, 4.0, 'Conduit-like damage (4.0 dmg) must be dealt at 40-tick interval');
});

function barrierHarness() {
    const handlers = {}, warnings = [], entities = [];
    let time = 40;
    class SpawnEggItem {
        constructor(id) { this.id = id; }
        getType(tag) { return tag && tag.EntityTag ? tag.EntityTag.id : this.id; }
    }
    const level = {
        dimension: 'minecraft:overworld',
        getTime: () => time,
        getEntities: () => [],
        getEntitiesOfClass: () => entities
    };
    const sandbox = {
        EntityEvents: { spawned: fn => { handlers.spawned = fn; } },
        ServerEvents: {
            tick: fn => { handlers.tick = fn; },
            command: fn => { handlers.command = fn; }
        },
        BlockEvents: { rightClicked: fn => { handlers.blockEgg = fn; } },
        ItemEvents: {
            rightClicked: fn => { handlers.itemEgg = fn; },
            entityInteracted: fn => { handlers.entityEgg = fn; }
        },
        global: {},
        console: { info() {}, warn: msg => warnings.push(msg), error: msg => warnings.push(msg) },
        Java: { loadClass(name) {
            if (name === 'net.minecraft.world.item.SpawnEggItem') return SpawnEggItem;
            if (name === 'net.minecraft.core.registries.BuiltInRegistries') return { ENTITY_TYPE: { getKey: type => type } };
            if (name === 'net.minecraft.world.phys.AABB') return function() {};
            if (name === 'net.minecraft.world.phys.Vec3') return function(x, y, z) { Object.assign(this, { x, y, z }); };
            return { isInstance: () => false };
        } }
    };
    require('node:vm').runInNewContext(fs.readFileSync(path.resolve(__dirname, '../server_scripts/creaturechat_reimu_shrine_barrier.js'), 'utf8'), sandbox);
    sandbox.global.shrineBarrier.register(level.dimension, 100, 64, 100, null, 'test');
    function player() {
        const messages = [];
        return { level, messages, isPlayer: () => true, tell: msg => messages.push(msg) };
    }
    function mob(id, options = {}) {
        const effects = { target: 0, navigation: 0, push: 0, damage: 0 };
        const entity = {
            type: { id, category: 'monster' }, monster: true,
            level, x: 110, y: 64, z: 100, effects,
            isAlive: () => true, isPlayer: () => false, isTame: () => false,
            getSpawnType: () => 'NATURAL',
            target: { type: 'minecraft:player', isPlayer: () => true, x: 100, y: 64, z: 100 },
            getTarget() { return this.target; },
            setTarget(target) { this.target = target; effects.target++; },
            navigation: { moveTo() { effects.navigation++; } },
            setDeltaMovement() { effects.push++; },
            attack(amount) { effects.damage += amount; },
            ...options
        };
        return entity;
    }
    function spawn(entity, spawnLevel = level) {
        const eventExit = new Error('KubeJS EventExit');
        let canceled = false;
        try {
            handlers.spawned({ entity, level: spawnLevel, cancel() { canceled = true; throw eventExit; } });
        } catch (error) {
            assert.equal(error, eventExit, 'Only KubeJS cancellation may escape');
        }
        assert.deepEqual(warnings, [], 'No swallowed host/API errors');
        return canceled;
    }
    function command(input, actor, sourceLevel = level) {
        handlers.command({ input, parseResults: { getContext: () => ({ getSource: () => ({
            getEntity: () => actor, getLevel: () => sourceLevel
        }) }) } });
    }
    function egg(kind, actor, id, tag = null) {
        handlers[kind + 'Egg']({ player: actor, level: actor.level, item: {
            getItem: () => new SpawnEggItem(id), getNbt: () => tag
        } });
    }
    function tick() {
        handlers.tick({ server: {
            tickCount: time,
            getAllLevels: () => ({ iterator: () => {
                let pending = true;
                return { hasNext: () => pending, next: () => { pending = false; return level; } };
            } }),
            runCommandSilent() {}
        } });
        assert.deepEqual(warnings, [], 'Patrol must not swallow host/API errors');
    }
    return { level, entities, player, mob, spawn, command, egg, tick, warnings, setTime: value => { time = value; } };
}

test('YH only blocks small_fairy; vanilla and other mod hostile rules remain unchanged', () => {
    const h = barrierHarness();
    for (const id of ['youkaishomecoming:shrine_maiden', 'youkaishomecoming:kirisame_marisa', 'youkaishomecoming:rumia', 'youkaishomecoming:future_hostile']) {
        assert.equal(h.spawn(h.mob(id)), false, id + ' must be allowed even when classified as a monster');
    }
    assert.equal(h.spawn(h.mob('youkaishomecoming:small_fairy', { monster: false, type: 'youkaishomecoming:small_fairy' })), true);
    for (const id of ['minecraft:zombie', 'minecraft:creeper', 'testmod:hostile', 'youkaishomecoming_extra:small_fairy']) {
        assert.equal(h.spawn(h.mob(id)), true, id + ' remains blocked');
    }
    assert.equal(h.spawn(h.mob('minecraft:sheep', { monster: false, type: { id: 'minecraft:sheep', category: 'creature' } })), false);
    assert.equal(h.spawn(h.mob('testmod:pet', { isTame: () => true })), false);
    assert.equal(h.spawn(h.mob('minecraft:enderman', { isAngry: () => false })), false);
    assert.equal(h.spawn(h.mob('minecraft:enderman', { isAngry: () => true })), true);
    assert.equal(h.spawn(h.mob('minecraft:zombie', { x: 200 })), false, 'Outside the shrine remains unrestricted');
});

test('Patrol exempts other YH entities from aggro clearing, navigation, push and damage', () => {
    const h = barrierHarness();
    const friendlyYh = h.mob('youkaishomecoming:rumia');
    const blocked = ['youkaishomecoming:small_fairy', 'minecraft:zombie', 'testmod:hostile'].map(id => h.mob(id));
    h.entities.push(friendlyYh, ...blocked);
    h.tick();
    assert.deepEqual(friendlyYh.effects, { target: 0, navigation: 0, push: 0, damage: 0 });
    for (const entity of blocked) assert.deepEqual(entity.effects, { target: 1, navigation: 1, push: 1, damage: 4 });
});

test('Direct summon commands notify only the initiating player after an actual block', () => {
    for (const input of ['summon minecraft:zombie ~ ~ ~', '/summon zombie 110 64 100 {NoAI:1b}', 'minecraft:summon minecraft:zombie', '/minecraft:summon minecraft:zombie']) {
        const h = barrierHarness(), actor = h.player();
        h.command(input, actor);
        assert.deepEqual(actor.messages, [], 'Recording an intention must not send a warning');
        assert.equal(h.spawn(h.mob('minecraft:zombie', { getSpawnType: () => input.includes('NoAI') ? null : 'COMMAND' })), true);
        assert.deepEqual(actor.messages, ['§c博丽神社结界阻止了该生物的生成。']);
    }
});

test('Block, item and entity spawn egg interactions notify; EntityTag overrides are respected', () => {
    for (const kind of ['block', 'item', 'entity']) {
        const h = barrierHarness(), actor = h.player();
        h.egg(kind, actor, 'youkaishomecoming:shrine_maiden', { EntityTag: { id: 'youkaishomecoming:small_fairy' } });
        assert.equal(h.spawn(h.mob('youkaishomecoming:small_fairy', { getSpawnType: () => 'SPAWN_EGG' })), true);
        assert.deepEqual(actor.messages, ['§c博丽神社结界阻止了该生物的生成。']);
    }
});

test('Natural spawns, stale intents, console commands and other dimensions never notify a player', () => {
    const h = barrierHarness(), actor = h.player();
    h.command('summon minecraft:zombie', actor);
    assert.equal(h.spawn(h.mob('minecraft:zombie')), true);
    assert.deepEqual(actor.messages, [], 'Natural generation must stay silent even with a same-tick pending command');
    h.setTime(41);
    assert.equal(h.spawn(h.mob('minecraft:zombie', { getSpawnType: () => 'COMMAND' })), true);
    assert.deepEqual(actor.messages, [], 'Expired player intentions must not match');
    h.command('summon minecraft:zombie', null);
    assert.equal(h.spawn(h.mob('minecraft:zombie', { getSpawnType: () => 'COMMAND' })), true);
    assert.deepEqual(actor.messages, []);
    h.command('summon minecraft:zombie', actor, { dimension: 'minecraft:the_nether', getTime: () => 41 });
    assert.equal(h.spawn(h.mob('minecraft:zombie', { getSpawnType: () => 'COMMAND' })), true);
    assert.deepEqual(actor.messages, [], 'An intention in another dimension must not match');
});

test('Allowed YH summons and eggs stay silent; another player receives their own warning', () => {
    const h = barrierHarness(), first = h.player(), second = h.player();
    h.command('summon youkaishomecoming:rumia', first);
    assert.equal(h.spawn(h.mob('youkaishomecoming:rumia', { getSpawnType: () => 'COMMAND' })), false);
    h.egg('block', first, 'youkaishomecoming:rumia');
    assert.equal(h.spawn(h.mob('youkaishomecoming:rumia', { getSpawnType: () => 'SPAWN_EGG' })), false);
    h.command('summon minecraft:zombie', first);
    h.command('summon minecraft:zombie', second);
    assert.equal(h.spawn(h.mob('minecraft:zombie', { getSpawnType: () => 'COMMAND' })), true);
    assert.deepEqual(first.messages, []);
    assert.deepEqual(second.messages, ['§c博丽神社结界阻止了该生物的生成。']);
});
