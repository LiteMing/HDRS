// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 伴飞灵梦跨维度跟随与关卡进出自动化检测套件
// (Cross-Dimension Adventure Companion & Stage Transfer Suite)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const adventureScriptPath = path.resolve(__dirname, '../server_scripts/creaturechat_reimu_adventure_mode.js');
const stageDimScriptPath = path.resolve(__dirname, '../startup_scripts/stage_dimension_state.js');

test('静态检查：stage_dimension_state.js 与 reimu_adventure_mode.js 的跨维度钩子绑定', (t) => {
    const stageCode = fs.readFileSync(stageDimScriptPath, 'utf8');
    const advCode = fs.readFileSync(adventureScriptPath, 'utf8');

    // 1. stage_dimension_state.js 必须在 PlayerChangedDimensionEvent 触发伴飞同步
    assert.ok(
        stageCode.includes('global.reimuMode.onPlayerChangeDimension(player, from, to)'),
        'stage_dimension_state.js 必须在维度切换时调用 global.reimuMode.onPlayerChangeDimension'
    );

    // 2. reimu_adventure_mode.js 必须导出 onPlayerChangeDimension
    assert.ok(
        advCode.includes('onPlayerChangeDimension: function'),
        'reimu_adventure_mode.js 必须在 global.reimuMode 导出 onPlayerChangeDimension'
    );

    // 3. reimu_adventure_mode.js 必须包含 performDimensionTeleport 与 parseResourceLocation
    assert.ok(
        advCode.includes('function performDimensionTeleport'),
        'reimu_adventure_mode.js 必须实现安全的跨维度传送函数 performDimensionTeleport'
    );
    assert.ok(
        advCode.includes('function parseResourceLocation'),
        'reimu_adventure_mode.js 必须包含 parseResourceLocation 维度解析函数'
    );

    // 4. Tick Watchdog 跨维度兜底机制
    assert.ok(
        advCode.includes('pDim !== eDim') && advCode.includes('crossDimensionFollow(compPlayer, entity)'),
        'ServerEvents.tick 必须包含伴飞玩家跨维度时的自动跟进兜底检测'
    );

    // 5. 双向持久化绑定
    assert.ok(
        advCode.includes("putUUID('cchat_companion_player'"),
        '开启伴飞时灵梦必须持久化伴飞玩家 UUID'
    );
    assert.ok(
        advCode.includes("putUUID('cchat_reimu_companion'"),
        '开启伴飞时玩家必须持久化伴飞灵梦 UUID'
    );
    assert.ok(
        advCode.includes("remove('cchat_reimu_companion')"),
        '结束伴飞时必须解除玩家身上的伴飞灵梦标记'
    );
});

test('动态仿真沙箱：玩家进出关卡维度伴飞跟随全流程', (t) => {
    const advCode = fs.readFileSync(adventureScriptPath, 'utf8');

    let tickCallback = null;
    const globalContext = {
        ServerEvents: {
            loaded: function () {},
            tick: function (cb) { tickCallback = cb; }
        },
        ItemEvents: { entityInteracted: function () {} },
        EntityEvents: { hurt: function () {} },
        console: {
            info: function (m) { console.log("[INFO] " + m); },
            warn: function (m) { console.log("[WARN] " + m); },
            error: function () {}
        },
        Java: {
            loadClass: function (name) {
                if (name === 'java.util.UUID') {
                    return { fromString: function (s) { return s; } };
                }
                if (name === 'net.minecraft.world.phys.Vec3') {
                    return function (x, y, z) { this.x = x; this.y = y; this.z = z; };
                }
                if (name === 'net.minecraft.resources.ResourceLocation') {
                    return function (ns, path) {
                        this.namespace = path ? ns : (ns.split(':')[0] || 'minecraft');
                        this.path = path ? path : (ns.split(':')[1] || ns);
                        this.toString = function () { return this.namespace + ':' + this.path; };
                    };
                }
                if (name === 'net.minecraft.core.registries.Registries') {
                    return { DIMENSION: 'dimension' };
                }
                if (name === 'net.minecraft.resources.ResourceKey') {
                    return { create: function (reg, loc) { return loc; } };
                }
                if (name === 'net.minecraft.network.chat.Component') {
                    return { literal: function (s) { return s; } };
                }
                if (name === 'com.owlmaddie.events.KubeJSEventHelper') {
                    return { registerCustomInteraction: function () {} };
                }
                if (name === 'com.owlmaddie.chat.ChatDataManager') {
                    return { getServerInstance: function () { return null; } };
                }
                return {};
            }
        },
        Utils: {},
        global: {}
    };

    vm.createContext(globalContext);
    vm.runInContext(advCode, globalContext);

    const reimuMode = globalContext.global.reimuMode;
    assert.ok(reimuMode, 'global.reimuMode 必须已挂载');

    // 构造模拟环境：主世界与关卡世界
    let teleportCalls = [];
    const overworld = { dimension: 'minecraft:overworld', getEntities: function () { return [reimuEntity]; }, getEntity: function (u) { return reimuEntity.uuid === u ? reimuEntity : null; } };
    const stageDim = { dimension: 'dynamicstage:stg_stage', getEntities: function () { return [reimuEntity]; }, getEntity: function (u) { return reimuEntity.uuid === u ? reimuEntity : null; } };

    const playerState = {
        uuid: 'player-uuid-1',
        name: { string: 'Little_Ming' },
        x: 100, y: 64, z: 200,
        yRot: 90.0,
        level: overworld,
        persistentData: new Map(),
        isAlive: function () { return true; },
        isSpectator: function () { return false; },
        isRemoved: function () { return false; },
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: function () { return this.yRot; },
        getUuid: function () { return this.uuid; }
    };
    playerState.persistentData.contains = function (k) { return this.has(k); };
    playerState.persistentData.getUUID = function (k) { return this.get(k); };
    playerState.persistentData.putUUID = function (k, v) { this.set(k, v); };
    playerState.persistentData.remove = function (k) { this.delete(k); };

    const reimuEntity = {
        uuid: 'reimu-uuid-1',
        getUuid: function () { return this.uuid; },
        type: 'youkaishomecoming:shrine_maiden',
        x: 100, y: 64, z: 198,
        yRot: 0.0,
        level: overworld,
        persistentData: new Map(),
        isLiving: function () { return true; },
        isAlive: function () { return true; },
        isRemoved: function () { return false; },
        isSpectator: function () { return false; },
        isPassenger: function () { return false; },
        getX: function () { return this.x; },
        getY: function () { return this.y; },
        getZ: function () { return this.z; },
        getYRot: function () { return this.yRot; },
        setYRot: function (r) { this.yRot = r; },
        setYHeadRot: function () {},
        setYBodyRot: function () {},
        setFlying: function () { this.flying = true; },
        setNoGravity: function (v) { this.noGravity = v; },
        teleportTo: function (destDim, x, y, z, yaw, pitch) {
            teleportCalls.push({ destDim: String(destDim), x: x, y: y, z: z, yaw: yaw });
            this.level = destDim.toString().includes('stg_stage') ? stageDim : overworld;
            this.x = x; this.y = y; this.z = z;
        }
    };
    reimuEntity.persistentData.contains = function (k) { return this.has(k); };
    reimuEntity.persistentData.getString = function (k) { return this.get(k) || ''; };
    reimuEntity.persistentData.putString = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.getUUID = function (k) { return this.get(k); };
    reimuEntity.persistentData.putUUID = function (k, v) { this.set(k, v); };
    reimuEntity.persistentData.remove = function (k) { this.delete(k); };

    const mockServer = {
        tickCount: 100,
        getTickCount: function () { return this.tickCount; },
        getAllLevels: function () { return [overworld, stageDim]; },
        getLevel: function () { return stageDim; },
        getPlayerList: function () {
            return {
                getPlayer: function (u) { return u === playerState.uuid ? playerState : null; },
                getPlayers: function () { return [playerState]; }
            };
        }
    };
    playerState.getServer = function () { return mockServer; };

    // 1. 开启伴飞模式
    reimuMode.startAdventure(reimuEntity, playerState);
    assert.equal(reimuMode.isAdventureMode(reimuEntity), true, '灵梦应处于冒险伴飞模式');
    assert.equal(playerState.persistentData.get('cchat_reimu_companion'), 'reimu-uuid-1', '玩家应记录伴飞灵梦 UUID');
    assert.equal(reimuEntity.persistentData.get('cchat_companion_player'), 'player-uuid-1', '灵梦应记录伴飞玩家 UUID');

    // 2. 玩家进入关卡（切换到 dynamicstage:stg_stage）
    playerState.level = stageDim;
    playerState.x = 0; playerState.y = 100; playerState.z = 0;

    // 触发维度切换事件
    const followResult1 = reimuMode.onPlayerChangeDimension(playerState, 'minecraft:overworld', 'dynamicstage:stg_stage');
    assert.equal(followResult1, true, '跨维度跟随事件应当成功响应并传送');
    assert.equal(teleportCalls.length, 1, '应发生 1 次跨维度传送');
    assert.equal(teleportCalls[0].destDim, 'dynamicstage:stg_stage', '目标维度应为关卡维度');
    assert.equal(reimuEntity.level.dimension, 'dynamicstage:stg_stage', '灵梦应当已转移到关卡维度');

    // 3. 玩家在关卡中完成战斗退出，返回主世界（返回 minecraft:overworld）
    playerState.level = overworld;
    playerState.x = -430; playerState.y = 65; playerState.z = 340;

    const followResult2 = reimuMode.onPlayerChangeDimension(playerState, 'dynamicstage:stg_stage', 'minecraft:overworld');
    assert.equal(followResult2, true, '退出关卡返回主世界应一齐传送');
    assert.equal(teleportCalls.length, 2, '累计发生 2 次跨维度传送');
    assert.equal(teleportCalls[1].destDim, 'minecraft:overworld', '目标维度应为主世界');
    assert.equal(reimuEntity.level.dimension, 'minecraft:overworld', '灵梦应当已随玩家返回主世界');
    assert.equal(reimuMode.isAdventureMode(reimuEntity), true, '灵梦仍然保持伴飞模式，不发生神社超时回城');

    // 4. 结束伴飞同行
    reimuMode.stopAdventure(reimuEntity, mockServer);
    assert.equal(reimuMode.isAdventureMode(reimuEntity), false, '灵梦应退出伴飞模式');
    assert.equal(playerState.persistentData.has('cchat_reimu_companion'), false, '玩家身上伴飞标记已被清除');
});
