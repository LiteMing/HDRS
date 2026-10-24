// SPDX-License-Identifier: CC-BY-NC-SA-4.0
// Offline validation test for creaturechat_tea_action.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

let scriptPath = path.join(__dirname, '../server_scripts/creaturechat_tea_action.js');
if (!fs.existsSync(scriptPath)) {
    scriptPath = path.resolve('d:/IdeaProjects/creature-chat/examples/kubejs/rc-recipes/npc_protection_and_handheld.js');
}
const scriptSource = fs.readFileSync(scriptPath, 'utf8');

function createHarness() {
    const hooks = {
        serverLoaded: [],
        entityHurt: [],
        onPlayerSendMessage: []
    };
    const extensionActions = new Map();
    const customInteractions = new Map();
    const navListeners = { arrival: [], failed: [] };
    const messages = [];
    const seatSmallFlags = [];
    const seatPositions = [];

    // Mock entity
    const mobId = '91a29365-d651-496c-8d38-6223d51b7c55';
    const playerId = '2b7ba93b-92ac-4583-aa7f-5f91825a8ec7';

    let currentVehicle = null;
    let mountAccepted = true;
    const mobTags = new Set(['cchat_waiting', 'creaturechat:npc']);
    const mob = {
        uuid: mobId,
        type: 'touhou_little_maid:maid',
        x: 100, y: 64, z: 100,
        isLiving: () => true,
        isRemoved: () => false,
        tags: {
            contains: (tag) => mobTags.has(tag),
            add: (tag) => { mobTags.add(tag); },
            remove: (tag) => { mobTags.delete(tag); }
        },
        blockPosition: () => ({
            offset: (dx, dy, dz) => ({
                x: 100 + dx, y: 64 + dy, z: 100 + dz,
                above: () => ({ x: 100 + dx, y: 65 + dy, z: 100 + dz })
            })
        }),
        distanceToSqr: (other) => 4.0,
        setTarget: (target) => { mob.target = target; },
        setLastHurtByMob: (attacker) => {},
        lookControl: { setLookAt: () => {} },
        navigation: { stop: () => {}, moveTo: () => true },
        isPassenger: () => currentVehicle !== null,
        getVehicle: () => currentVehicle,
        stopRiding: () => { currentVehicle = null; },
        startRiding: (v) => { if (!mountAccepted) return false; currentVehicle = v; return true; },
        block: {
            createEntity: (type) => ({
                setPos: (x, y, z) => { seatPositions.push({ x, y, z }); },
                setInvisible: () => {},
                setSmall: (value) => { seatSmallFlags.push(value); },
                setNoGravity: () => {},
                setInvulnerable: () => {},
                tags: { add: () => {}, contains: () => true },
                spawn: () => {},
                discard: () => {}
            })
        }
    };

    const player = {
        uuid: playerId,
        type: 'minecraft:player',
        isPlayer: () => true,
        player: true,
        x: 102, y: 64, z: 100
    };

    const attacker = {
        uuid: 'attacker-111',
        type: 'minecraft:zoglin',
        isLiving: () => true,
        x: 103, y: 64, z: 100
    };

    // Level & Blocks mock
    const blocks = new Map();
    // Place an oak chair on the East (+2 x)
    blocks.set('102,64,100', {
        id: 'refurbished_furniture:oak_chair',
        name: '橡木椅子',
        hasTag: () => false
    });

    const level = {
        getBlock: (pos) => {
            const key = `${pos.x},${pos.y},${pos.z}`;
            return blocks.get(key) || { id: 'minecraft:air', hasTag: () => false };
        },
        getBlockState: () => ({
            getBlock: () => ({ getClass: () => ({ getMethods: () => [] }) })
        }),
        getEntity: (uuid) => (String(uuid) === mobId ? mob : (String(uuid) === playerId ? player : null))
    };
    mob.level = level;
    player.level = level;

    const server = {
        getAllLevels: () => [level],
        getLevel: () => level
    };

    const mockClasses = {
        'net.minecraft.core.BlockPos': class { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } },
        'java.util.UUID': { fromString: (s) => s },
        'com.owlmaddie.tracker.ActiveChatEntityIndex': {
            getUrgeTrackedEntities: () => [mob],
            getLoadedMob: (srv, id) => (id === mobId ? mob : null)
        },
        'com.owlmaddie.service.CreatureChatBehaviorService': {
            executeBehavior: (lang, chatData, p, m, name, arg, src, plan) => {
                mob.lastBehavior = name;
                return { isHandled: () => true, isSuccess: () => true };
            }
        },
        'com.owlmaddie.chat.ChatDataManager': {
            getServerInstance: () => ({
                entityChatDataMap: { containsKey: (id) => id === mobId },
                getOrCreateChatData: (id) => ({ entityId: id })
            })
        },
        'com.owlmaddie.llm.LlmBillingPlan': { scriptSystem: (n) => ({}) },
        'com.owlmaddie.studio.CreatureChatStudioService': { isPersonaEnabled: (id) => id === mobId },
        'com.owlmaddie.events.KubeJSEventHelper': {
            registerCustomInteraction: (id, name, onAction, onVisible, onEnabled, desc, req) => {
                customInteractions.set(id, { name, onAction, onVisible, onEnabled });
            },
            registerExtensionAction: (ns, id, kind, hint, handler) => {
                extensionActions.set(ns + ':' + id, { kind, hint, handler });
            },
            registerPerceptionProducer: () => true,
            emitPerceptionFixture: (npcId, jsonStr) => {
                const parsed = JSON.parse(jsonStr);
                mob.lastFixture = parsed;
                return { isSuccess: () => true, getMessage: () => 'ok' };
            },
            getFriendshipLevel: (eId, pId) => 2,
            gotoPosition: (id, x, y, z, speed, radius, timeout) => {
                mob.navTarget = { x, y, z };
                return { isSuccess: () => true, getMessage: () => 'accepted' };
            },
            onArrival: (cb) => navListeners.arrival.push(cb),
            onNavigationFailed: (cb) => navListeners.failed.push(cb),
            onPlayerSendMessage: (cb) => hooks.onPlayerSendMessage.push(cb)
        }
    };

    const sandbox = {
        console: {
            info: (...args) => messages.push('[INFO] ' + args.join(' ')),
            warn: (...args) => messages.push('[WARN] ' + args.join(' ')),
            error: (...args) => messages.push('[ERROR] ' + args.join(' '))
        },
        Java: {
            loadClass: (name) => {
                if (mockClasses[name]) return mockClasses[name];
                return class {};
            }
        },
        ServerEvents: {
            loaded: (cb) => hooks.serverLoaded.push(cb),
            tick: (cb) => {}
        },
        EntityEvents: {
            hurt: (cb) => hooks.entityHurt.push(cb)
        },
        ItemEvents: {
            entityInteracted: () => {}
        },
        KubeJSEventHelper: mockClasses['com.owlmaddie.events.KubeJSEventHelper']
    };

    vm.createContext(sandbox);
    const compiled = new vm.Script(scriptSource);
    compiled.runInContext(sandbox);

    // Trigger serverLoaded to initialize currentServer
    for (const cb of hooks.serverLoaded) {
        cb({ server });
    }

    // Trigger server loaded
    for (const cb of hooks.serverLoaded) {
        cb({ server });
    }

    return { sandbox, hooks, extensionActions, customInteractions, navListeners, mob, player, attacker, messages, blocks, seatSmallFlags,
        seatPositions,
        setMountAccepted: value => { mountAccepted = !!value; } };
}

function checkRhinoRedeclarations(code) {
    const lines = code.split('\n');
    let scopeStack = [new Set()];
    let errors = [];

    for (let lineNo = 0; lineNo < lines.length; lineNo++) {
        let line = lines[lineNo];
        let clean = line.replace(/\/\/.*$/, '');

        // 简易跟踪作用域层级
        for (let char of clean) {
            if (char === '{') {
                scopeStack.push(new Set());
            } else if (char === '}') {
                if (scopeStack.length > 1) {
                    scopeStack.pop();
                }
            }
        }

        // 捕获同一个作用域内的重复函数声明
        let funcMatches = clean.matchAll(/(?:async\s+)?function\s+([a-zA-Z0-9_$]+)\s*\(/g);
        for (let m of funcMatches) {
            let fnName = m[1];
            let currentScope = scopeStack[scopeStack.length - 1];
            if (currentScope.has(fnName)) {
                errors.push(`TypeError: redeclaration of function ${fnName} (line ${lineNo + 1})`);
            } else {
                currentScope.add(fnName);
            }
        }
    }
    return errors;
}

test('Script has no duplicate function redeclarations (Rhino compatibility)', () => {
    const redeclErrors = checkRhinoRedeclarations(scriptSource);
    assert.deepEqual(redeclErrors, [], 'Should not have duplicate function declarations in same scope:\n' + redeclErrors.join('\n'));
});

test('Script loads cleanly without syntax errors and registers sit_down', () => {
    const h = createHarness();
    assert.ok(h.extensionActions.has('cchat:sit_down'), 'cchat:sit_down should be registered');
    assert.ok(h.extensionActions.has('cchat:stand_up'), 'cchat:stand_up should be registered');
});

test('Wait panel is stateful: waiting and stand-up offers are mutually exclusive', () => {
    const h = createHarness();
    const wait = h.customInteractions.get('cchat:stand_still');
    const standUp = h.customInteractions.get('cchat:stand_up_btn');
    assert.ok(wait && standUp, 'wait and stand-up panel handlers should be registered');

    const freeState = JSON.stringify({ entityTags: [] });
    const waitingState = JSON.stringify({ entityTags: ['cchat_waiting'] });
    assert.equal(JSON.parse(wait.onVisible(freeState)), true, 'wait should be visible while free');
    assert.equal(JSON.parse(wait.onVisible(waitingState)), false, 'wait should hide while waiting');
    assert.equal(JSON.parse(standUp.onVisible(freeState)), false, 'stand-up should hide while free');
    assert.equal(JSON.parse(standUp.onVisible(waitingState)), true, 'stand-up should be visible while waiting');

    h.mob.tags.remove('cchat_waiting');
    assert.match(wait.onAction(JSON.stringify({ npcId: h.mob.uuid })), /原地等你/);
    assert.equal(h.mob.tags.contains('cchat_waiting'), true, 'wait handler must set the shared tag');
    assert.match(standUp.onAction(JSON.stringify({ npcId: h.mob.uuid })), /站起来/);
    assert.equal(h.mob.tags.contains('cchat_waiting'), false, 'stand-up handler must clear the shared tag');
});

test('sit_down action searches nearby chairs on-the-fly without throwing TypeError', () => {
    const h = createHarness();
    const sitAction = h.extensionActions.get('cchat:sit_down');

    const context = {
        entityId: () => h.mob.uuid,
        stringArgument: () => 'A'
    };

    const resJson = sitAction.handler(context);
    const parsed = JSON.parse(resJson);

    assert.equal(parsed.success, true, 'sit_down should succeed');
    assert.ok(h.mob.navTarget, 'Mob should have navigation target towards chair');
    assert.equal(h.mob.navTarget.x, 102.5, 'Should target east chair x');
});

test('Hurt event retaliates immediately for friendship >= 2 without throwing', () => {
    const h = createHarness();
    assert.ok(h.hooks.entityHurt.length > 0, 'Should have registered hurt handler');

    const hurtEvent = {
        entity: h.player,
        source: {
            getEntity: () => h.attacker,
            actual: h.attacker
        }
    };

    for (const cb of h.hooks.entityHurt) {
        cb(hurtEvent);
    }

    assert.equal(h.mob.target, h.attacker, 'Mob target should be attacker');
    assert.equal(h.mob.lastBehavior, 'PROTECT', 'Official PROTECT behavior should be activated');
});

test('Seat perception fixture includes orientation and stays under 180 chars without truncation', () => {
    const h = createHarness();
    assert.ok(h.hooks.onPlayerSendMessage.length > 0, 'onPlayerSendMessage listeners should be present');

    // Trigger onPlayerSendMessage
    for (const cb of h.hooks.onPlayerSendMessage) {
        cb({ entityId: h.mob.uuid, playerId: h.player.uuid });
    }

    assert.ok(h.mob.lastFixture, 'A perception fixture should have been emitted');
    const summary = h.mob.lastFixture.summary;
    assert.ok(summary, 'Fixture summary should not be empty');
    assert.ok(summary.length < 180, `Fixture summary length (${summary.length}) must be < 180 chars to avoid ContextBuilder truncation`);
    assert.ok(summary.includes('东边') || summary.includes('南边') || summary.includes('西边') || summary.includes('北边'),
        `Fixture summary should describe direction: ${summary}`);
});

test('sit_down transitions cchat_waiting and cchat_seating_nav tags correctly without conflict', () => {
    const h = createHarness();
    assert.ok(h.mob.tags.contains('cchat_waiting'), 'Initial state has cchat_waiting');
    const sitAction = h.extensionActions.get('cchat:sit_down');
    sitAction.handler({
        entityId: () => h.mob.uuid,
        stringArgument: () => 'A'
    });
    assert.ok(!h.mob.tags.contains('cchat_waiting'), 'cchat_waiting should be cleared when walking towards chair');
    assert.ok(h.mob.tags.contains('cchat_seating_nav'), 'cchat_seating_nav should be set during navigation');
});

test('fallback armor stand seats use normal scale with the vanilla 1.48125 riding offset', () => {
    const h = createHarness();
    h.blocks.clear();
    const sitAction = h.extensionActions.get('cchat:sit_down');
    JSON.parse(sitAction.handler({
        entityId: () => h.mob.uuid,
        stringArgument: () => 'NONE'
    }));

    assert.ok(h.seatSmallFlags.length > 0, 'fallback seat should configure armor stand size');
    assert.ok(h.seatSmallFlags.every(val => val === false), 'fallback seats must use normal scale');
    assert.equal(h.seatPositions.length, 1, 'exactly one ground saddle should be spawned');
    // 骑乘后脚底 = 座鞍 Y + 1.48125，必须回到 mob.y（地面高度），不能再陷进地板方块
    assert.ok(Math.abs(h.seatPositions[0].y - (h.mob.y - 1.48125)) < 1e-6,
        `ground saddle Y must be mob.y - 1.48125, got ${h.seatPositions[0].y}`);
    assert.ok(Math.abs((h.seatPositions[0].y + 1.48125) - h.mob.y) < 1e-6,
        'passenger feet must land exactly on the floor surface');
});

test('tatami seating anchors the saddle to the full-block surface', () => {
    const h = createHarness();
    h.blocks.clear();
    // 普通 farmersdelight:tatami 是全高实心方块，可站表面在 ty + 1.0
    h.blocks.set('101,64,100', { id: 'farmersdelight:tatami', name: '榻榻米', hasTag: () => false });
    const sitAction = h.extensionActions.get('cchat:sit_down');
    sitAction.handler({
        entityId: () => h.mob.uuid,
        stringArgument: () => 'A'
    });
    assert.ok(h.navListeners.arrival.length > 0, 'arrival listener should be registered');
    h.navListeners.arrival[0]({ entityId: () => h.mob.uuid });
    assert.equal(h.seatPositions.length, 1, 'exactly one tatami saddle should be spawned');

    const seat = h.seatPositions[0];
    const tatamiY = 64;
    const expectedY = tatamiY + 1.0 - 1.48125;
    assert.ok(Math.abs(seat.y - expectedY) < 1e-6,
        `tatami saddle Y must be ty + 1.0 - 1.48125 (${expectedY}), got ${seat.y}`);
    // 关键回归：旧实现 ty - 1.25 会让乘客陷进榻榻米 0.77 格
    assert.ok(Math.abs(seat.y - (tatamiY - 1.25)) > 0.1,
        'saddle must no longer use the old ty - 1.25 anchor');
});

test('tatami mats (0.125-high carpet variants) are not seat candidates and fall back to flush ground seating', () => {
    const h = createHarness();
    h.blocks.clear();
    // half_tatami_mat / full_tatami_mat 的实际碰撞高度只有 0.125（Block.box(0,0,0,16,2,16)），
    // 不能当座位；此时应走原地下垫，脚底与所站表面齐平而不是浮空 0.8+ 格。
    h.blocks.set('101,64,100', { id: 'farmersdelight:half_tatami_mat', name: '半张榻榻米席', hasTag: () => false });
    h.blocks.set('103,64,100', { id: 'farmersdelight:full_tatami_mat', name: '整张榻榻米席', hasTag: () => false, properties: { part: 'foot' } });

    const sitAction = h.extensionActions.get('cchat:sit_down');
    const parsed = JSON.parse(sitAction.handler({
        entityId: () => h.mob.uuid,
        stringArgument: () => 'A'
    }));

    assert.equal(parsed.success, true, 'ground seat should still mount');
    assert.ok(String(parsed.detail || '').indexOf('sat down in place') !== -1,
        `should sit in place instead of walking to a mat, got ${JSON.stringify(parsed)}`);
    assert.equal(h.seatPositions.length, 1, 'exactly one ground saddle should be spawned');
    // 原地下垫：座鞍 = mob.y - 1.48125，骑乘后脚底与所站表面齐平，不浮空
    assert.ok(Math.abs(h.seatPositions[0].y - (h.mob.y - 1.48125)) < 1e-6,
        `ground saddle Y must be mob.y - 1.48125, got ${h.seatPositions[0].y}`);
});

test('stairs seating anchors the saddle to the half-block surface', () => {
    const h = createHarness();
    h.blocks.clear();
    h.blocks.set('101,64,100', { id: 'minecraft:oak_stairs', name: '橡木楼梯', hasTag: () => false, properties: { half: 'bottom' }, above: () => ({ x: 101, y: 65, z: 100 }) });
    const sitAction = h.extensionActions.get('cchat:sit_down');
    sitAction.handler({ entityId: () => h.mob.uuid, stringArgument: () => 'A' });
    assert.ok(h.navListeners.arrival.length > 0, 'arrival listener should be registered');
    h.navListeners.arrival[0]({ entityId: () => h.mob.uuid });
    assert.equal(h.seatPositions.length, 1, 'exactly one stairs saddle should be spawned');
    const expectedY = 64 + 0.5 - 1.48125;
    assert.ok(Math.abs(h.seatPositions[0].y - expectedY) < 1e-6,
        `stairs saddle Y must be ty + 0.5 - 1.48125 (${expectedY}), got ${h.seatPositions[0].y}`);
});

test('rejected armor stand mounts roll back waiting and navigation state', () => {
    const h = createHarness();
    h.blocks.clear();
    h.setMountAccepted(false);
    const sitAction = h.extensionActions.get('cchat:sit_down');
    const parsed = JSON.parse(sitAction.handler({
        entityId: () => h.mob.uuid,
        stringArgument: () => 'NONE'
    }));

    assert.equal(parsed.success, false, 'a rejected mount must not report success');
    assert.equal(h.mob.isPassenger(), false, 'rejected mount must leave no vehicle');
    assert.equal(h.mob.tags.contains('cchat_waiting'), false, 'waiting lock must roll back');
    assert.equal(h.mob.tags.contains('cchat_seating_nav'), false, 'navigation lock must roll back');
});

test('arrival seat failure releases the pending navigation lock', () => {
    const h = createHarness();
    h.setMountAccepted(false);
    const sitAction = h.extensionActions.get('cchat:sit_down');
    sitAction.handler({ entityId: () => h.mob.uuid, stringArgument: () => 'A' });
    assert.equal(h.mob.tags.contains('cchat_seating_nav'), true);
    h.navListeners.arrival[0]({ entityId: () => h.mob.uuid });
    assert.equal(h.mob.isPassenger(), false);
    assert.equal(h.mob.tags.contains('cchat_waiting'), false);
    assert.equal(h.mob.tags.contains('cchat_seating_nav'), false);
});
