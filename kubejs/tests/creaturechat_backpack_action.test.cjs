// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Offline validation test for backpack_handheld_management.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const scriptPath = path.join(__dirname, '..', 'server_scripts', 'creaturechat_backpack_action.js');
const scriptSource = fs.readFileSync(scriptPath, 'utf8');

function createHarness() {
    const extensionActions = new Map();
    const customInteractions = new Map();
    const messages = [];

    const mobId = '91a29365-d651-496c-8d38-6223d51b7c55';
    let mobMainHand = null;

    class MockItemStack {
        constructor(id, name, count) {
            this.id = id || 'minecraft:air';
            this.name = name || '';
            this.count = count || 1;
        }
        isEmpty() {
            return !this.id || this.id === 'minecraft:air' || this.count <= 0;
        }
        getName() {
            return { getString: () => this.name };
        }
    }
    MockItemStack.EMPTY = new MockItemStack('minecraft:air', '', 0);

    const droppedItems = [];
    const heldFoodEvents = [];
    const mob = {
        uuid: mobId,
        x: 10, y: 64, z: 10, yaw: 0,
        getMainHandItem: () => mobMainHand,
        setItemSlot: (slot, stack) => {
            mobMainHand = stack;
        },
        spawnAtLocation: (stack, offset) => {
            const drop = {
                stack,
                setDeltaMovement: (vx, vy, vz) => { drop.movement = { vx, vy, vz }; },
                setPickUpDelay: (d) => { drop.delay = d; }
            };
            droppedItems.push(drop);
            return drop;
        }
    };

    class MockGiftRecord {
        constructor(itemId, count, displayName, snbt, givenByPlayerUuid, timestamp) {
            this.itemId = itemId;
            this.count = count;
            this.displayName = displayName;
            this.snbt = snbt;
            this.givenByPlayerUuid = givenByPlayerUuid;
            this.timestamp = timestamp;
            this.lastModifiedAt = timestamp;
        }
    }

    const poolList = [];
    poolList.push(new MockGiftRecord('minecraft:gold_ingot', 64, '金锭', '', 'player-1', Date.now()));
    poolList.push(new MockGiftRecord('minecraft:diamond', 1, '钻石', '', 'player-1', Date.now()));
    poolList.push(new MockGiftRecord('touhou_little_maid:moon_pie', 1, '月亮派', '', 'player-1', Date.now()));
    poolList.push(new MockGiftRecord('touhou_little_maid:green_tea', 8, '绿茶', '', 'player-1', Date.now()));

    const mockClasses = {
        'java.util.UUID': {
            fromString: (str) => str
        },
        'com.owlmaddie.items.GiftRecord': MockGiftRecord,
        'com.owlmaddie.items.GiftPoolManager': {
            MAX_POOL_SIZE: 100,
            getInstance: () => ({
                getOrCreatePool: (entityId) => poolList,
                save: () => true
            }),
            giftRecordToStack: (rec) => {
                if (!rec) return MockItemStack.EMPTY;
                return new MockItemStack(rec.itemId, rec.displayName, rec.count);
            },
            stackToGiftRecord: (stack, source) => {
                if (!stack || stack.isEmpty()) return null;
                return new MockGiftRecord(stack.id, stack.count, stack.name, '', 'system', Date.now());
            }
        },
        'net.minecraft.world.item.ItemStack': MockItemStack,
        'net.minecraft.world.entity.EquipmentSlot': {
            MAINHAND: 'MAINHAND'
        },
        'net.minecraft.world.InteractionHand': {
            MAIN_HAND: 'MAIN_HAND'
        },
        'com.owlmaddie.events.KubeJSEventHelper': {
            registerExtensionAction: (ns, id, kind, hint, handler) => {
                extensionActions.set(ns + ':' + id, { kind, hint, handler });
            },
            registerCustomInteraction: (id, name, onAction, onVisible, onEnabled, desc, req) => {
                customInteractions.set(id, { name, onAction, onVisible, onEnabled });
            }
        }
    };

    const serverInstance = {
        getAllLevels: () => [
            {
                getEntity: (uuid) => (uuid === mobId ? mob : null)
            }
        ]
    };

    const sandbox = {
        console: {
            info: (...args) => messages.push('[INFO] ' + args.join(' ')),
            warn: (...args) => messages.push('[WARN] ' + args.join(' ')),
            error: (...args) => messages.push('[ERROR] ' + args.join(' '))
        },
        Date,
        parseInt,
        String,
        JSON,
        Java: {
            loadClass: (name) => {
                if (mockClasses[name]) return mockClasses[name];
                return class {};
            }
        },
        ServerEvents: {
            loaded: (cb) => cb({ server: serverInstance })
        },
        Utils: {
            server: serverInstance
        },
        global: {
            reimuFeedQuest: {
                heldFoodCallback: (...args) => heldFoodEvents.push(args)
            }
        },
        KubeJSEventHelper: mockClasses['com.owlmaddie.events.KubeJSEventHelper']
    };

    vm.createContext(sandbox);
    const compiled = new vm.Script(scriptSource);
    compiled.runInContext(sandbox);

    return {
        extensionActions,
        customInteractions,
        mob,
        poolList,
        MockItemStack,
        mobId,
        droppedItems,
        heldFoodEvents,
        setHand: (stack) => { mobMainHand = stack; },
        getHand: () => mobMainHand
    };
}

test('Script loads cleanly and registers hold_item, stow_item, and drop_item', () => {
    const harness = createHarness();
    assert(harness.extensionActions.has('cchat:hold_item'), 'cchat:hold_item registered');
    assert(harness.extensionActions.has('cchat:stow_item'), 'cchat:stow_item registered');
    assert(harness.extensionActions.has('cchat:drop_item'), 'cchat:drop_item registered');
    assert(harness.customInteractions.has('cchat:stow_hand_btn'), 'cchat:stow_hand_btn registered');

    const holdReg = harness.extensionActions.get('cchat:hold_item');
    assert.equal(holdReg.kind, 'STRING');
    const stowReg = harness.extensionActions.get('cchat:stow_item');
    assert.equal(stowReg.kind, 'NONE');
    const dropReg = harness.extensionActions.get('cchat:drop_item');
    assert.equal(dropReg.kind, 'NONE');
});

test('hold_item takes moon pie into hand when hand had bread using 1-based slot number', () => {
    const harness = createHarness();
    const holdAction = harness.extensionActions.get('cchat:hold_item').handler;

    harness.setHand(new harness.MockItemStack('minecraft:bread', '面包', 1));

    // '3' represents 1-based slot 3 (moon_pie)
    const ctx = {
        entityId: () => harness.mobId,
        stringArgument: () => '3'
    };
    const res = JSON.parse(holdAction(ctx));
    assert.equal(res.success, true);
    assert.match(res.perception, /月亮派/);

    const hand = harness.getHand();
    assert.equal(hand.id, 'touhou_little_maid:moon_pie');
    assert.equal(hand.name, '月亮派');
    assert.equal(harness.heldFoodEvents.length, 1);
    assert.equal(harness.heldFoodEvents[0][2].sourcePlayer, 'player-1');

    const breadInPool = harness.poolList.find(r => r.itemId === 'minecraft:bread');
    assert(breadInPool !== undefined, 'Bread was stowed back to backpack');
    const moonPieInPool = harness.poolList.find(r => r.itemId === 'touhou_little_maid:moon_pie');
    assert(moonPieInPool === undefined, 'Moon pie was removed from backpack and into hand');
});

test('hold_item handles formatted slot number like [3]', () => {
    const harness = createHarness();
    const holdAction = harness.extensionActions.get('cchat:hold_item').handler;

    const ctx = {
        entityId: () => harness.mobId,
        stringArgument: () => '[3]'
    };
    const res = JSON.parse(holdAction(ctx));
    assert.equal(res.success, true);
    assert.match(res.perception, /月亮派/);
    assert.equal(harness.getHand().id, 'touhou_little_maid:moon_pie');
});

test('hold_item resolves compact visible slots across null pool holes', () => {
    const harness = createHarness();
    const holdAction = harness.extensionActions.get('cchat:hold_item').handler;

    // The resolver shows non-empty items as 1..N, but the chest-backed pool
    // may contain a null hole between diamond and tea.
    const moonPie = harness.poolList.splice(2, 1)[0];
    harness.poolList.splice(2, 0, null);
    harness.poolList.push(moonPie);
    const ctx = {
        entityId: () => harness.mobId,
        stringArgument: () => '4'
    };
    const res = JSON.parse(holdAction(ctx));
    assert.equal(res.success, true);
    assert.match(res.perception, /月亮派/);
    assert.equal(harness.getHand().id, 'touhou_little_maid:moon_pie');
    assert.equal(harness.poolList[2], null, 'null hole remains untouched');
    assert.equal(harness.poolList.find(r => r && r.displayName === '月亮派'), undefined);
});

test('hold_item takes 1 green tea from a stack of 8 by default', () => {
    const harness = createHarness();
    const holdAction = harness.extensionActions.get('cchat:hold_item').handler;

    const ctx = {
        entityId: () => harness.mobId,
        stringArgument: () => '绿茶'
    };
    const res = JSON.parse(holdAction(ctx));
    assert.equal(res.success, true);

    const hand = harness.getHand();
    assert.equal(hand.name, '绿茶');
    assert.equal(hand.count, 1);

    const teaInPool = harness.poolList.find(r => r.displayName === '绿茶');
    assert.equal(teaInPool.count, 7);
});

test('hold_item uses the speaking player when GUI records carry the ui source marker', () => {
    const harness = createHarness();
    const holdAction = harness.extensionActions.get('cchat:hold_item').handler;
    harness.poolList[2].sourcePlayer = 'ui';

    const ctx = {
        entityId: () => harness.mobId,
        stringArgument: () => '3',
        playerId: () => 'player-1'
    };
    const res = JSON.parse(holdAction(ctx));
    assert.equal(res.success, true);
    assert.equal(harness.heldFoodEvents.length, 1);
    assert.equal(harness.heldFoodEvents[0][2].sourcePlayer, 'player-1');
});

test('hold_item takes 5 green tea when argument is "4 5"', () => {
    const harness = createHarness();
    const holdAction = harness.extensionActions.get('cchat:hold_item').handler;

    // Slot 4 is green tea (count 8)
    const ctx = {
        entityId: () => harness.mobId,
        stringArgument: () => '4 5'
    };
    const res = JSON.parse(holdAction(ctx));
    assert.equal(res.success, true);
    assert.match(res.perception, /5x/);
    assert.match(res.perception, /绿茶/);

    const hand = harness.getHand();
    assert.equal(hand.name, '绿茶');
    assert.equal(hand.count, 5);

    const teaInPool = harness.poolList.find(r => r.displayName === '绿茶');
    assert.equal(teaInPool.count, 3);
});

test('hold_item clamps requested count to available pool count', () => {
    const harness = createHarness();
    const holdAction = harness.extensionActions.get('cchat:hold_item').handler;

    // Slot 3 is moon pie (count 1), request 10
    const ctx = {
        entityId: () => harness.mobId,
        stringArgument: () => '3 10'
    };
    const res = JSON.parse(holdAction(ctx));
    assert.equal(res.success, true);

    const hand = harness.getHand();
    assert.equal(hand.name, '月亮派');
    assert.equal(hand.count, 1);
    assert(harness.poolList.find(r => r.displayName === '月亮派') === undefined);
});

test('stow_item puts held item back into backpack and empties hand', () => {
    const harness = createHarness();
    const stowAction = harness.extensionActions.get('cchat:stow_item').handler;

    harness.setHand(new harness.MockItemStack('touhou_little_maid:moon_pie', '月亮派', 1));
    const poolSizeBefore = harness.poolList.length;

    const ctx = {
        entityId: () => harness.mobId
    };
    const res = JSON.parse(stowAction(ctx));
    assert.equal(res.success, true);
    assert.match(res.perception, /收回了背包/);

    const hand = harness.getHand();
    assert(hand.isEmpty());

    assert.equal(harness.poolList.length, poolSizeBefore + 1);
    const last = harness.poolList[harness.poolList.length - 1];
    assert.equal(last.displayName, '月亮派');
});

test('stow_item fails gracefully when hand is already empty', () => {
    const harness = createHarness();
    const stowAction = harness.extensionActions.get('cchat:stow_item').handler;

    harness.setHand(harness.MockItemStack.EMPTY);
    const ctx = {
        entityId: () => harness.mobId
    };
    const res = JSON.parse(stowAction(ctx));
    assert.equal(res.success, false);
    assert.match(res.detail, /empty/);
});

test('custom interaction button stow_hand_btn works on GUI', () => {
    const harness = createHarness();
    const btn = harness.customInteractions.get('cchat:stow_hand_btn');

    const stateWithBread = JSON.stringify({ mainHandName: '面包', mainHandId: 'minecraft:bread' });
    assert.equal(btn.onEnabled(stateWithBread), 'true');

    const stateEmpty = JSON.stringify({ mainHandName: '', mainHandId: 'minecraft:air' });
    assert.equal(btn.onEnabled(stateEmpty), 'false');

    harness.setHand(new harness.MockItemStack('minecraft:bread', '面包', 1));
    const actionResult = btn.onAction(JSON.stringify({ npcId: harness.mobId }));
    assert.match(actionResult, /收纳进背包/);
    assert(harness.getHand().isEmpty());
});

test('drop_item drops held item towards player and clears hand', () => {
    const harness = createHarness();
    const dropAction = harness.extensionActions.get('cchat:drop_item').handler;

    harness.setHand(new harness.MockItemStack('youkaishomecoming:tarte_lune', '月亮派', 1));

    const ctx = {
        entityId: () => harness.mobId,
        playerId: () => 'player-1'
    };
    const res = JSON.parse(dropAction(ctx));
    assert.equal(res.success, true);
    assert.match(res.perception, /扔给了你/);
    assert.match(res.perception, /月亮派/);

    // Hand is now empty
    assert(harness.getHand().isEmpty());

    // Item entity was created and dropped
    assert.equal(harness.droppedItems.length, 1);
    assert.equal(harness.droppedItems[0].stack.name, '月亮派');
});

test('drop_item fails when main hand is empty', () => {
    const harness = createHarness();
    const dropAction = harness.extensionActions.get('cchat:drop_item').handler;

    harness.setHand(harness.MockItemStack.EMPTY);
    const ctx = {
        entityId: () => harness.mobId,
        playerId: () => 'player-1'
    };
    const res = JSON.parse(dropAction(ctx));
    assert.equal(res.success, false);
    assert.match(res.detail, /empty/);
});
