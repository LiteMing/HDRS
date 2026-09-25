const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const scriptPath = path.resolve(__dirname, '../server_scripts/creaturechat_reimu_adventure_mode.js');

test('静态检查：智能步行寻路与飞行姿态切换函数完备性', () => {
    const code = fs.readFileSync(scriptPath, 'utf8');
    assert.ok(code.includes('function hasSolidGroundBelow'), '应当具备脚下实心方块探测函数');
    assert.ok(code.includes('function isPlayerWalkingGrounded'), '应当具备玩家地面行走判定函数');
    assert.ok(code.includes('function detectObstacleAhead'), '应当具备前方方块避障探测函数');
    assert.ok(code.includes('function tickGroundCompanion'), '应当具备地面步行跟随寻路函数');
    assert.ok(code.includes('function tickCompanionLocomotion'), '应当具备步飞双姿态总调度函数');
});

test('动态仿真沙箱：步飞双姿态平滑切换与防坠崖、防卡阻全闭环', () => {
    const code = fs.readFileSync(scriptPath, 'utf8');

    const blocksMap = new Map();
    const setBlock = (x, y, z, id) => {
        blocksMap.set(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`, id);
    };

    const mockLevel = {
        dimension: 'minecraft:overworld',
        getEntities: () => [reimuEntity],
        getBlock: function (x, y, z) {
            const key = `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
            const id = blocksMap.get(key) || 'minecraft:air';
            return {
                id: id,
                air: id === 'minecraft:air',
                liquid: id.includes('water') || id.includes('lava')
            };
        }
    };

    let flightEnabled = false;
    let groundNavTarget = null;

    const reimuEntity = {
        uuid: 'reimu-sim-1',
        type: 'youkaishomecoming:shrine_maiden',
        x: 100, y: 65, z: 100,
        yRot: 0,
        level: mockLevel,
        persistentData: new Map(),
        tags: new Set(['cchat_reimu_shrine']),
        isLiving: () => true,
        isAlive: () => true,
        isRemoved: () => false,
        isSpectator: () => false,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: function () { return this.yRot; },
        setYRot: function (r) { this.yRot = r; },
        setYHeadRot: () => {},
        setYBodyRot: () => {},
        setFlying: function (v) { flightEnabled = (v !== false); this.flying = flightEnabled; },
        setWalking: function () { flightEnabled = false; this.flying = false; },
        setNoGravity: function (v) { this.noGravity = v; },
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 }),
        setDeltaMovement: () => {},
        navigation: {
            moveTo: (x, y, z, spd) => { groundNavTarget = { x, y, z, spd }; },
            stop: () => { groundNavTarget = null; }
        },
        moveControl: {
            setWantedPosition: () => {}
        }
    };
    reimuEntity.persistentData.contains = function (k) { return this.has(k); };
    reimuEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    reimuEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.remove = function (k) { this.delete(k); };

    const playerEntity = {
        uuid: 'player-sim-1',
        name: { string: 'Little_Ming' },
        x: 105, y: 64, z: 100, // 距离灵梦 5 格 (<= 16 格)
        level: mockLevel,
        persistentData: new Map(),
        abilities: { flying: false },
        isAlive: () => true,
        isSpectator: () => false,
        isFallFlying: () => false,
        isSwimming: () => false,
        isPassenger: () => false,
        onGround: () => true,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 })
    };
    playerEntity.persistentData.contains = function (k) { return this.has(k); };
    playerEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    playerEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.remove = function (k) { this.delete(k); };

    let registeredTickListener = null;

    const mockServer = {
        tickCount: 100,
        getTickCount: function () { return this.tickCount; },
        getAllLevels: () => [mockLevel],
        getPlayerList: () => ({
            getPlayers: () => [playerEntity],
            getPlayer: () => playerEntity
        })
    };

    const sandbox = {
        global: {},
        ServerEvents: {
            tick: (fn) => { registeredTickListener = fn; },
            loaded: () => {}
        },
        KubeJSEventHelper: { registerCustomInteraction: () => {} },
        Utils: { server: mockServer },
        UUID: { fromString: (s) => s },
        Java: { loadClass: () => null },
        console: { info: console.log, warn: console.warn, error: console.error, log: console.log }
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    const reimuMode = sandbox.global.reimuMode;
    assert.ok(reimuMode, 'reimuMode 应当被导出');
    assert.ok(registeredTickListener, '应当注册 ServerEvents.tick 监听器');

    // 1. 铺设地面：灵梦 (100, 65, 100) 脚下 63 层有方块（y-2 深度），玩家 (105, 64, 100) 脚下 63 层有方块
    setBlock(100, 63, 100, 'minecraft:stone');
    setBlock(105, 63, 100, 'minecraft:stone');

    // 开启伴飞模式，初始应当为飞行
    reimuMode.startAdventure(reimuEntity, playerEntity);
    assert.equal(flightEnabled, true, '开启伴飞初始时应当激活飞行');

    // 2. 模拟连续 5 tick：脚下 2 格有方块且玩家在地面行走，防抖计时累加中，尚未进入 WALK
    for (let t = 1; t <= 5; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    assert.equal(flightEnabled, true, '防抖未达 6 tick 前应当保持飞行状态');

    // 第 6 tick 稳定满足时，进入 WALK 姿态，解除飞行，调用地面寻路
    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });
    assert.equal(flightEnabled, false, '满足条件 6 tick 后应当平滑降落进入步行姿态');
    assert.ok(groundNavTarget, '步行模式下应当调用地面 navigation.moveTo 寻路');
    assert.equal(groundNavTarget.x, 105, '地面寻路目标 x 应当对齐玩家');

    // 3. 玩家主动开启创造飞行/滑翔（player.abilities.flying = true）
    playerEntity.abilities.flying = true;
    playerEntity.onGround = () => false;

    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });
    assert.equal(flightEnabled, true, '玩家主动开启飞行后，灵梦应当立刻恢复御空飞行姿态追赶');

    // 4. 玩家落回地面，但距离拉远至 25 格（超出 16 格降落范围）
    playerEntity.abilities.flying = false;
    playerEntity.onGround = () => true;
    playerEntity.x = 125; // 距离 25 格

    for (let t = 1; t <= 10; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    assert.equal(flightEnabled, true, '距离玩家 > 16 格时应当保持御空飞行加速跟进');

    // 5. 玩家回到近距离（5 格），再次进入步行模式
    playerEntity.x = 105;
    for (let t = 1; t <= 7; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    assert.equal(flightEnabled, false, '玩家回到近处稳步走动后，灵梦再次进入步行跟随');

    // 6. 遭遇悬崖：灵梦脚下方块被挖空（悬空超过 4 格，深渊/悬崖）
    blocksMap.delete('100,63,100');
    blocksMap.delete('100,62,100');
    blocksMap.delete('100,61,100');
    blocksMap.delete('100,60,100');

    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });
    assert.equal(flightEnabled, true, '脚下无方块悬空（悬崖/深渊）时应当立即自动升空飞行，绝不坠崖');
});

test('定向回归验证：杜绝“刚切换走地下tick就回弹飞行”的姿态闭锁与起飞防抖', () => {
    const code = fs.readFileSync(scriptPath, 'utf8');

    const blocksMap = new Map();
    const setBlock = (x, y, z, id) => {
        blocksMap.set(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`, id);
    };

    const mockLevel = {
        dimension: 'minecraft:overworld',
        getEntities: () => [reimuEntity],
        getBlock: function (x, y, z) {
            const key = `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
            const id = blocksMap.get(key) || 'minecraft:air';
            return {
                id: id,
                air: id === 'minecraft:air',
                liquid: false
            };
        }
    };

    let flightEnabled = false;

    const reimuEntity = {
        uuid: 'reimu-sim-2',
        type: 'youkaishomecoming:shrine_maiden',
        x: 50, y: 65.7, z: 50, // 初始在空中 65.7（距离地面 64 约 1.7 格）
        level: mockLevel,
        persistentData: new Map(),
        tags: new Set(['cchat_reimu_shrine']),
        isLiving: () => true,
        isAlive: () => true,
        isRemoved: () => false,
        isSpectator: () => false,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        setYRot: () => {},
        setYHeadRot: () => {},
        setYBodyRot: () => {},
        setFlying: function (v) { flightEnabled = (v !== false); },
        setWalking: function () { flightEnabled = false; },
        setNoGravity: function (v) {},
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 }),
        setDeltaMovement: () => {},
        navigation: {
            moveTo: () => {},
            stop: () => {}
        },
        moveControl: { setWantedPosition: () => {} }
    };
    reimuEntity.persistentData.contains = function (k) { return this.has(k); };
    reimuEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    reimuEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.remove = function (k) { this.delete(k); };

    const playerEntity = {
        uuid: 'player-sim-2',
        x: 52, y: 64, z: 50, // 玩家踩在 64 层（脚下 63 层是方块）
        level: mockLevel,
        persistentData: new Map(),
        abilities: { flying: false },
        isAlive: () => true,
        isSpectator: () => false,
        isFallFlying: () => false,
        isSwimming: () => false,
        isPassenger: () => false,
        onGround: () => true,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 })
    };
    playerEntity.persistentData.contains = function (k) { return this.has(k); };
    playerEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    playerEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.remove = function (k) { this.delete(k); };

    let registeredTickListener = null;

    const mockServer = {
        tickCount: 200,
        getTickCount: function () { return this.tickCount; },
        getAllLevels: () => [mockLevel],
        getPlayerList: () => ({
            getPlayers: () => [playerEntity],
            getPlayer: () => playerEntity
        })
    };

    const sandbox = {
        global: {},
        ServerEvents: {
            tick: (fn) => { registeredTickListener = fn; },
            loaded: () => {}
        },
        KubeJSEventHelper: { registerCustomInteraction: () => {} },
        Utils: { server: mockServer },
        UUID: { fromString: (s) => s },
        Java: { loadClass: () => null },
        console: { info: console.log, warn: console.warn, error: console.error, log: console.log }
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    const reimuMode = sandbox.global.reimuMode;

    // 铺设地面：脚下 63 层有方块
    setBlock(50, 63, 50, 'farmersdelight:tatami');
    setBlock(52, 63, 50, 'minecraft:dirt_path');

    // 1. 开启伴飞，连续 6 tick 稳定检测进入走地
    reimuMode.startAdventure(reimuEntity, playerEntity);
    for (let t = 1; t <= 6; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    assert.equal(flightEnabled, false, '第 6 tick 应当成功降落切入 WALK 姿态');

    // 2. 关键验证：进入走地的第 2 个 tick（下 tick）灵梦仍在半空下落过程中
    // 过去因为失足/悬空误判，在此 tick 就会回弹起飞
    mockServer.tickCount++;
    reimuEntity.y = 65.5; // 刚从 65.7 下落至 65.5，尚未接触 64.0 地面
    registeredTickListener({ server: mockServer });
    assert.equal(flightEnabled, false, '切入走地后的下 1 tick 绝不能因下落未着地而回弹起飞');

    // 3. 关键验证：走动过程中遇到台阶/草径，玩家 onGround 瞬间闪烁 1~2 tick false
    for (let t = 1; t <= 5; t++) {
        mockServer.tickCount++;
        reimuEntity.y = 64.0; // 灵梦已着地
        // 模拟第 3 tick 玩家经过草径颠簸，短暂离地
        if (t === 3) playerEntity.onGround = () => false;
        else playerEntity.onGround = () => true;
        registeredTickListener({ server: mockServer });
        assert.equal(flightEnabled, false, `路面颠簸瞬态抖动第 ${t} tick 绝不回弹起飞`);
    }

    // 4. 关键验证：闭锁期（20 tick）结束后，短时间的脱离（<10 tick）依然受到防抖保护
    for (let t = 1; t <= 20; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    assert.equal(flightEnabled, false, '姿态闭锁期结束后持续正常步行');

    // 模拟玩家在平地上轻微小跳（持续 5 tick 脱离地面，小于 10 tick 阈值）
    for (let t = 1; t <= 5; t++) {
        mockServer.tickCount++;
        playerEntity.onGround = () => false;
        registeredTickListener({ server: mockServer });
        assert.equal(flightEnabled, false, `小跳第 ${t} tick 仍保持地面步行跟随，不惊慌起飞`);
    }

    // 玩家落回地面后，防抖计数自动重置
    playerEntity.onGround = () => true;
    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });
    assert.equal(flightEnabled, false, '小跳落地后重置起飞计时，平稳步行');
});

test('高保真真机协议：严格 BlockPos 传参、无每tick速度抹除、双姿态平滑切换闭环', () => {
    const code = fs.readFileSync(scriptPath, 'utf8');

    class MockBlockPos {
        constructor(x, y, z) {
            this.x = Math.floor(x);
            this.y = Math.floor(y);
            this.z = Math.floor(z);
        }
        getX() { return this.x; }
        getY() { return this.y; }
        getZ() { return this.z; }
    }

    const blocksMap = new Map();
    const setBlock = (x, y, z, id) => {
        blocksMap.set(Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z), id);
    };

    const mockLevel = {
        dimension: 'minecraft:overworld',
        getEntities: () => [reimuEntity],
        // 严格模拟真实 KubeJS 6：如果不是 BlockPos 实例或传了多个参数直接报错！
        getBlock: function (arg0) {
            if (arguments.length !== 1 || !(arg0 instanceof MockBlockPos)) {
                throw new Error('TypeError: Wrong arguments for getBlock, expected BlockPos');
            }
            const key = arg0.x + ',' + arg0.y + ',' + arg0.z;
            const id = blocksMap.get(key) || 'minecraft:air';
            return {
                id: id,
                air: id === 'minecraft:air',
                liquid: id.includes('water') || id.includes('lava'),
                getBlockState: () => ({ isAir: () => id === 'minecraft:air' })
            };
        }
    };

    let flightEnabled = false;
    let groundNavTarget = null;
    let zeroVelocityCalls = 0;

    const reimuEntity = {
        uuid: 'reimu-strict-1',
        type: 'youkaishomecoming:shrine_maiden',
        x: 100, y: 65.7, z: 100,
        level: mockLevel,
        persistentData: new Map(),
        tags: new Set(['cchat_reimu_shrine']),
        isLiving: () => true,
        isAlive: () => true,
        isRemoved: () => false,
        isSpectator: () => false,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        setYRot: () => {},
        setYHeadRot: () => {},
        setYBodyRot: () => {},
        setFlying: function (v) { flightEnabled = (v !== false); },
        setWalking: function () { flightEnabled = false; },
        setNoGravity: function (v) {},
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 }),
        setDeltaMovement: (vx, vy, vz) => {
            if (vx === 0 && vy === 0 && vz === 0) zeroVelocityCalls++;
        },
        navigation: {
            moveTo: (x, y, z, spd) => { groundNavTarget = { x, y, z, spd }; },
            stop: () => { groundNavTarget = null; },
            isDone: () => false
        },
        moveControl: { setWantedPosition: () => {} }
    };
    reimuEntity.persistentData.contains = function (k) { return this.has(k); };
    reimuEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    reimuEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.remove = function (k) { this.delete(k); };

    const playerEntity = {
        uuid: 'player-strict-1',
        x: 103, y: 64, z: 100,
        level: mockLevel,
        persistentData: new Map(),
        abilities: { flying: false },
        isAlive: () => true,
        isSpectator: () => false,
        isFallFlying: () => false,
        isSwimming: () => false,
        isPassenger: () => false,
        onGround: () => true,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 })
    };
    playerEntity.persistentData.contains = function (k) { return this.has(k); };
    playerEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    playerEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.remove = function (k) { this.delete(k); };

    let registeredTickListener = null;
    const mockServer = {
        tickCount: 500,
        getTickCount: function () { return this.tickCount; },
        getAllLevels: () => [mockLevel],
        getPlayerList: () => ({
            getPlayers: () => [playerEntity],
            getPlayer: () => playerEntity
        })
    };

    const sandbox = {
        global: {},
        ServerEvents: {
            tick: (fn) => { registeredTickListener = fn; },
            loaded: () => {}
        },
        KubeJSEventHelper: { registerCustomInteraction: () => {} },
        Utils: { server: mockServer },
        UUID: { fromString: (s) => s },
        Java: {
            loadClass: (name) => {
                if (name === 'net.minecraft.core.BlockPos') return MockBlockPos;
                return null;
            }
        },
        console: { info: console.log, warn: console.warn, error: console.error, log: console.log }
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    const reimuMode = sandbox.global.reimuMode;

    // 铺设地面实心方块（脚下 63 层）
    setBlock(100, 63, 100, 'minecraft:stone');
    setBlock(103, 63, 100, 'minecraft:grass_block');

    reimuMode.startAdventure(reimuEntity, playerEntity);

    // 1. 验证在严格 BlockPos 环境下顺利降落切换为 WALK
    for (let t = 1; t <= 6; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }

    const st = reimuMode.getStatus(reimuEntity, mockServer);
    assert.equal(st.locomotion, 'WALK', '严格 BlockPos 协议下必须成功降落为 WALK 姿态');
    assert.equal(flightEnabled, false, '飞行应当被禁用');

    // 2. 验证行走期间绝不进行 (0,0,0) 速度污染
    zeroVelocityCalls = 0;
    for (let t = 1; t <= 10; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    assert.equal(zeroVelocityCalls, 0, '地面行走模式下绝对不能每tick强制 setDeltaMovement(0,0,0) 阻碍原生寻路');
    assert.ok(groundNavTarget, '行走状态下 navigation.moveTo 必须持续为实体设定地面寻路路径');
});

test('姿态切换全链路诊断信息生成与边缘十字采样回归', () => {
    const code = fs.readFileSync(scriptPath, 'utf8');

    const blocksMap = new Map();
    class MockBlockPos {
        constructor(x, y, z) {
            this.x = x;
            this.y = y;
            this.z = z;
        }
    }
    const setBlock = (x, y, z, id) => {
        blocksMap.set(Math.floor(x) + "," + Math.floor(y) + "," + Math.floor(z), id);
    };

    const mockLevel = {
        dimension: 'minecraft:overworld',
        getEntities: () => [reimuEntity],
        getBlock: function (pos) {
            assert.ok(pos instanceof MockBlockPos, 'level.getBlock 必须接受 BlockPos 实例');
            const key = pos.x + "," + pos.y + "," + pos.z;
            const id = blocksMap.get(key) || 'minecraft:air';
            return {
                id: id,
                air: id === 'minecraft:air',
                liquid: false
            };
        }
    };

    let flightEnabled = false;
    let actionBarMessage = '';
    const reimuEntity = {
        uuid: 'reimu-diag-1',
        type: 'youkaishomecoming:shrine_maiden',
        x: 200.0, y: 65.7, z: 200.0,
        level: mockLevel,
        persistentData: new Map(),
        tags: new Set(['cchat_reimu_shrine']),
        isLiving: () => true,
        isAlive: () => true,
        isRemoved: () => false,
        isSpectator: () => false,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        setYRot: () => {},
        setYHeadRot: () => {},
        setYBodyRot: () => {},
        setFlying: () => { flightEnabled = true; },
        setWalking: () => { flightEnabled = false; },
        setNoGravity: (ng) => {},
        setDeltaMovement: () => {},
        navigation: { moveTo: () => true, stop: () => {}, isDone: () => false },
        moveControl: { getOperation: () => 'WAIT' }
    };
    reimuEntity.persistentData.contains = function (k) { return this.has(k); };
    reimuEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    reimuEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };

    const playerEntity = {
        uuid: 'player-diag-1',
        x: 201.0, y: 64.0, z: 200.0,
        level: mockLevel,
        persistentData: new Map(),
        abilities: { flying: false },
        isAlive: () => true,
        isSpectator: () => false,
        isFallFlying: () => false,
        isSwimming: () => false,
        isPassenger: () => false,
        onGround: () => true,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 }),
        displayClientMessage: (msg, overlay) => {
            actionBarMessage = typeof msg === 'string' ? msg : (msg.getString ? msg.getString() : String(msg));
        }
    };
    playerEntity.persistentData.contains = function (k) { return this.has(k); };
    playerEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    playerEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };

    let registeredTickListener = null;
    const mockServer = {
        tickCount: 1000,
        getTickCount: function () { return this.tickCount; },
        getAllLevels: () => [mockLevel],
        getPlayerList: () => ({
            getPlayers: () => [playerEntity],
            getPlayer: () => playerEntity
        })
    };

    const sandbox = {
        global: {},
        ServerEvents: {
            tick: (fn) => { registeredTickListener = fn; },
            loaded: () => {}
        },
        KubeJSEventHelper: { registerCustomInteraction: () => {} },
        Utils: { server: mockServer },
        UUID: { fromString: (s) => s },
        Component: {
            literal: (s) => ({ getString: () => s, toString: () => s })
        },
        Java: {
            loadClass: (name) => {
                if (name === 'net.minecraft.core.BlockPos') return MockBlockPos;
                return null;
            }
        },
        console: { info: console.log, warn: console.warn, error: console.error, log: console.log }
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    const reimuMode = sandbox.global.reimuMode;

    // 铺设地面实心方块
    setBlock(200, 63, 200, 'minecraft:stone');
    setBlock(201, 63, 200, 'minecraft:stone');

    reimuMode.startAdventure(reimuEntity, playerEntity);

    // 1. 连续 6 tick 稳定满足条件切换为 WALK
    for (let t = 1; t <= 6; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }

    let status = reimuMode.getStatus(reimuEntity, mockServer);
    assert.equal(status.locomotion, 'WALK');
    assert.ok(status.lastTransition, '必须生成最近一次姿态切换诊断快照 lastTransition');
    assert.equal(status.lastTransition.from, 'FLIGHT');
    assert.equal(status.lastTransition.to, 'WALK');
    assert.equal(status.lastTransition.reason, 'STABLE_GROUND_DETECTED');
    assert.ok(status.lastTransition.details.walkTicks >= 6, '诊断详情中应包含 walkTicks');
    // assert.ok(actionBarMessage.includes('步行模式'), '应通过 ActionBar 向玩家展示姿态切换提醒');

    // 2. 模拟玩家开启飞行
    playerEntity.abilities.flying = true;
    playerEntity.onGround = () => false;
    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });

    status = reimuMode.getStatus(reimuEntity, mockServer);
    assert.equal(status.locomotion, 'FLIGHT');
    assert.equal(status.lastTransition.to, 'FLIGHT');
    assert.equal(status.lastTransition.reason, 'PLAYER_EXPLICIT_FLYING');
    // assert.ok(actionBarMessage.includes('飞行模式'), '切回飞行模式时也应向玩家展示 ActionBar 提醒');

    // 3. 验证十字边缘采样：灵梦站在方块边缘 201.1 (中心点 Math.floor=201 是空气，但 x - 0.3 = 200.8 是实心方块 200)
    playerEntity.abilities.flying = false;
    playerEntity.onGround = () => true;
    blocksMap.delete('201,63,200');
    reimuEntity.x = 201.1;
    reimuEntity.y = 65.5;
    playerEntity.x = 200.5;

    for (let t = 1; t <= 6; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    status = reimuMode.getStatus(reimuEntity, mockServer);
    assert.equal(status.locomotion, 'WALK', '四向十字容差采样应确保边缘站立时能够识别脚下实心地面并成功降落');
});


test('YH 模组原生硬编码 Goal 压制与战斗上下文解耦回归测试', () => {
    const code = fs.readFileSync(scriptPath, 'utf8');

    class MockGoal {
        constructor(name) {
            this.name = name;
            this.stopped = false;
        }
        getClass() {
            return { getSimpleName: () => this.name, getName: () => 'dev.xkmc.youkaishomecoming.content.entity.goal.' + this.name };
        }
        stop() {
            this.stopped = true;
        }
    }

    class MockWrappedGoal {
        constructor(goal) {
            this.goal = goal;
        }
        getGoal() {
            return this.goal;
        }
        stop() {
            this.goal.stop();
        }
    }

    const removedGoals = [];
    const availableGoals = [
        new MockWrappedGoal(new MockGoal('YoukaiAttackGoal')),
        new MockWrappedGoal(new MockGoal('YoukaiFlyCompanionGoal')),
        new MockWrappedGoal(new MockGoal('WaterAvoidingRandomStrollGoal'))
    ];

    const mockSelector = {
        getAvailableGoals: () => availableGoals,
        removeGoal: (g) => {
            removedGoals.push(g);
            const idx = availableGoals.findIndex(w => w.getGoal() === g);
            if (idx !== -1) availableGoals.splice(idx, 1);
        },
        addGoal: (prio, g) => {
            if (!availableGoals.some(w => w.getGoal() === g)) {
                availableGoals.push(new MockWrappedGoal(g));
            }
        }
    };

    const blocksMap = new Map();
    blocksMap.set('300,63,300', 'minecraft:stone');

    const mockLevel = {
        dimension: 'minecraft:overworld',
        getEntities: () => [reimuEntity],
        getBlock: (arg0) => {
            const x = arg0.getX ? arg0.getX() : Math.floor(arg0);
            const y = arg0.getY ? arg0.getY() : 63;
            const z = arg0.getZ ? arg0.getZ() : 300;
            const key = x + ',' + y + ',' + z;
            const id = blocksMap.get(key) || 'minecraft:air';
            return {
                id: id,
                air: id === 'minecraft:air',
                liquid: false,
                getBlockState: () => ({ isAir: () => id === 'minecraft:air' })
            };
        }
    };

    let flightEnabled = false;
    let combatTarget = null;

    const reimuEntity = {
        uuid: 'reimu-yh-test',
        type: 'youkaishomecoming:shrine_maiden',
        x: 300, y: 65.5, z: 300,
        level: mockLevel,
        goalSelector: mockSelector,
        persistentData: new Map(),
        tags: new Set(['cchat_reimu_shrine']),
        isLiving: () => true,
        isAlive: () => true,
        isRemoved: () => false,
        isSpectator: () => false,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        setYRot: () => {},
        setYHeadRot: () => {},
        setYBodyRot: () => {},
        setFlying: () => { flightEnabled = true; },
        setWalking: () => { flightEnabled = false; },
        setNoGravity: (v) => {},
        setDeltaMovement: () => {},
        navigation: { moveTo: () => true, stop: () => {}, isDone: () => false },
        moveControl: { getOperation: () => 'WAIT' },
        getTarget: () => combatTarget
    };
    reimuEntity.persistentData.contains = function (k) { return this.has(k); };
    reimuEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    reimuEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };

    const playerEntity = {
        uuid: 'player-yh-test',
        x: 301, y: 64, z: 300,
        level: mockLevel,
        persistentData: new Map(),
        abilities: { flying: false },
        isAlive: () => true,
        isSpectator: () => false,
        isFallFlying: () => false,
        isSwimming: () => false,
        isPassenger: () => false,
        onGround: () => true,
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: () => 0,
        getDeltaMovement: () => ({ x: 0, y: 0, z: 0 }),
        displayClientMessage: () => {}
    };
    playerEntity.persistentData.contains = function (k) { return this.has(k); };
    playerEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    playerEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    playerEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };

    let registeredTickListener = null;
    const mockServer = {
        tickCount: 2000,
        getTickCount: function () { return this.tickCount; },
        getAllLevels: () => [mockLevel],
        getPlayerList: () => ({
            getPlayers: () => [playerEntity],
            getPlayer: () => playerEntity
        })
    };

    const sandbox = {
        global: {},
        ServerEvents: {
            tick: (fn) => { registeredTickListener = fn; },
            loaded: () => {}
        },
        KubeJSEventHelper: { registerCustomInteraction: () => {} },
        Utils: { server: mockServer },
        UUID: { fromString: (s) => s },
        Component: { literal: (s) => ({ getString: () => s, toString: () => s }) },
        Java: {
            loadClass: (name) => {
                if (name === 'net.minecraft.core.BlockPos') {
                    return class {
                        constructor(x, y, z) { this.x = Math.floor(x); this.y = Math.floor(y); this.z = Math.floor(z); }
                        getX() { return this.x; }
                        getY() { return this.y; }
                        getZ() { return this.z; }
                    };
                }
                return null;
            }
        },
        console: { info: () => {}, warn: () => {}, error: () => {}, log: () => {} }
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    const reimuMode = sandbox.global.reimuMode;

    // 1. 进入伴飞，验证初始 FLIGHT 姿态下绝不压制跟随飞行（Goal 依然保留在 GoalSelector 中）
    reimuMode.startAdventure(reimuEntity, playerEntity);
    assert.equal(
        availableGoals.some(w => w.getGoal().name === 'YoukaiFlyCompanionGoal'),
        true,
        '进入伴飞模式时（FLIGHT 姿态），绝不压制跟随飞行，Goal 必须保留在活跃列表中'
    );

    // 2. 推进 tick 切换至 WALK 姿态，验证仅在此时才精准压制跟随飞行
    for (let t = 1; t <= 6; t++) {
        mockServer.tickCount++;
        registeredTickListener({ server: mockServer });
    }
    let st = reimuMode.getStatus(reimuEntity, mockServer);
    assert.equal(st.locomotion, 'WALK');
    assert.equal(
        availableGoals.some(w => w.getGoal().name === 'YoukaiFlyCompanionGoal'),
        false,
        '仅在进入 WALK 状态机后，才从 GoalSelector 中压制移除 YoukaiFlyCompanionGoal'
    );
    assert.equal(reimuEntity.tags.has('cchat_flight_companion'), false, 'WALK 姿态下应摘除 cchat_flight_companion 标签以杜绝 YH 端激活');

    // 3. 玩家起飞，切回 FLIGHT 姿态，验证伴飞跟随 Goal 恢复加回
    playerEntity.abilities.flying = true;
    playerEntity.onGround = () => false;
    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });
    st = reimuMode.getStatus(reimuEntity, mockServer);
    assert.equal(st.locomotion, 'FLIGHT');
    assert.equal(
        availableGoals.some(w => w.getGoal().name === 'YoukaiFlyCompanionGoal'),
        true,
        '切回 FLIGHT 姿态后，伴飞跟随 Goal 必须恢复加回 GoalSelector'
    );
    assert.equal(reimuEntity.tags.has('cchat_flight_companion'), true, 'FLIGHT 姿态下应补齐 cchat_flight_companion 标签');

    // 3. 模拟遭遇战斗目标（悬空战斗），验证伴飞调度保证飞行能力，并在战斗脱离时立刻恢复飞行防止坠落
    reimuEntity.y = 80; // 悬在半空中打怪
    combatTarget = { isAlive: () => true };
    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });
    assert.equal(flightEnabled, true, '战斗发生且脚下悬空时，必须保持飞行姿态');

    // 战斗结束瞬间：模拟 YH AttackGoal.stop() 将其 setWalking()
    combatTarget = null;
    reimuEntity.setWalking();
    assert.equal(flightEnabled, false, '模拟 AttackGoal.stop() 强行落地的瞬间');

    // 紧接着由伴飞总调度接管 tick
    mockServer.tickCount++;
    registeredTickListener({ server: mockServer });
    assert.equal(flightEnabled, true, '战斗脱离瞬间，伴飞总调度发现脚下悬空或FLIGHT姿态，必须立刻抢救并恢复飞行！');
});
