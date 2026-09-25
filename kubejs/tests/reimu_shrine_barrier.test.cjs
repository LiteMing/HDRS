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
        tick: (fn) => { tickHandler = fn; }
    };

    const mockGlobal = {};

    const sandbox = {
        EntityEvents: mockEntityEvents,
        ServerEvents: mockServerEvents,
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
    assert.equal(discarded, true, 'Hostile mob in shrine must be discarded');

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
        x: 110, y: 64, z: 100, // 距离中心 10 格（在 16 格斥力区内）
        target: { type: { id: 'youkaishomecoming:shrine_maiden' } },
        damageReceived: 0,
        getTarget: function() { return this.target; },
        setTarget: function(t) { this.target = t; targetCleared = (t === null); },
        navigation: {
            moveTo: (x, y, z, speed) => { navTarget = { x, y, z, speed }; }
        },
        setDeltaMovement: (dx, dy, dz) => { deltaMotion = { dx, dy, dz }; },
        attack: function(amt) { this.damageReceived += amt; }
    };

    const mockLevel = {
        dimension: 'minecraft:overworld',
        getEntitiesWithin: () => [invadingCreeper]
    };
    const mockServer = {
        tickCount: 40, // 40 tick (2 seconds boundary)
        getAllLevels: () => [mockLevel],
        runCommandSilent: () => {}
    };

    tickHandler({ server: mockServer });

    assert.equal(targetCleared, true, 'Aggro on Reimu must be cleared');
    assert.ok(navTarget !== null, 'Flee navigation must be issued');
    assert.ok(navTarget.x > 110, 'Flee navigation must point AWAY from shrine center (x > 110)');
    assert.ok(deltaMotion !== null, 'Kinetic repulsion must be applied inside 16 blocks');
    assert.ok(deltaMotion.dx > 0, 'Kinetic repulsion must push outward');
    assert.equal(invadingCreeper.damageReceived, 4.0, 'Conduit-like damage (4.0 dmg) must be dealt at 40-tick interval');
});
