// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const registrySource = fs.readFileSync(path.join(__dirname,
    '../server_scripts/cchat/actions/cchat_action_registry.js'), 'utf8');
const source = fs.readFileSync(path.join(__dirname,
    '../server_scripts/cchat/actions/cchat_action_00_precondition_reconciler.js'), 'utf8');

function makeFacts(overrides = {}) {
    return Object.assign({
        entity_uuid: 'actor-1',
        posture: 'standing',
        seat: null,
        main_hand: 'empty',
        main_hand_item_id: '',
        main_hand_transaction: null,
        locomotion: 'idle',
        waiting_locked: false,
        waiting_owners: []
    }, overrides);
}

function createHarness(initialFacts, options = {}) {
    let facts = initialFacts;
    const calls = [];
    const sandbox = {
        global: {
            CchatFsmContract: {
                condition() {},
                numericOperand() {},
                variableId() {}
            }
        }
    };
    vm.createContext(sandbox);
    vm.runInContext(registrySource, sandbox);
    vm.runInContext(source, sandbox);

    const reconciler = sandbox.global.createCchatPreconditionReconciler({
        observeActorFacts: () => facts,
        releaseWaiting: (actorUuid) => {
            calls.push('release_waiting');
            facts = Object.assign({}, facts, { waiting_locked: false, locomotion: 'idle' });
            return { success: true, owner: 'jev:turn-1' };
        },
        rollbackHand: (actorUuid, transaction) => {
            calls.push('rollback_hand_transaction');
            facts = Object.assign({}, facts, {
                main_hand: 'empty',
                main_hand_item_id: '',
                main_hand_transaction: null
            });
            return { success: true, tx_id: transaction.tx_id };
        },
        releaseSeat: (actorUuid, lease) => {
            calls.push('release_seat');
            if (options.failSeatRelease) return { success: false, reason: 'SEAT_CLEANUP_UNCONFIRMED' };
            facts = Object.assign({}, facts, {
                posture: 'standing',
                waiting_locked: false,
                locomotion: 'idle',
                seat: null
            });
            return { success: true, owner: lease.owner };
        }
    });

    return {
        reconciler,
        calls,
        currentFacts: () => facts
    };
}

function seatedWaitingFacts(transaction) {
    return makeFacts({
        posture: 'sitting_owned',
        seat: {
            owner: 'tea:run-1',
            token: 'seat-token-1',
            seat_uuid: 'seat-entity-1',
            lease: {
                owner: 'tea:run-1',
                token: 'seat-token-1',
                seat_uuid: 'seat-entity-1',
                waiting_added: true
            }
        },
        main_hand: transaction ? 'transaction_leased' : 'empty',
        main_hand_item_id: transaction ? 'minecraft:apple' : '',
        main_hand_transaction: transaction || null,
        locomotion: 'waiting_locked',
        waiting_locked: true,
        waiting_owners: [{ key: 'cchat_daily_wait_owner', owner: 'tea:run-1' }]
    });
}

test('A* 生成回滚事务再释放自有座位的移动计划', () => {
    const transaction = {
        tx_id: 'tx-feed-1',
        owner: 'feed:meal-1',
        leased_fingerprint: 'minecraft:apple|1|{}',
        original_stashed: null
    };
    const harness = createHarness(seatedWaitingFacts(transaction));
    const plan = harness.reconciler.plan(harness.currentFacts(), 'cchat_follow_player', {
        owner: 'jev:turn-1',
        handoff: 'jev'
    });

    assert.equal(plan.success, true);
    assert.deepEqual(Array.from(plan.plan, step => step.action), [
        'rollback_hand_transaction',
        'release_seat'
    ]);
    assert.equal(plan.plan.reduce((total, step) => total + step.cost, 0), 2);
    assert.equal(harness.calls.length, 0, 'planning must not perform cleanup');
});

test('原主手会由事务回滚恢复时，空手目标不可达且不执行部分清理', () => {
    const transaction = {
        tx_id: 'tx-feed-2',
        owner: 'jev:turn-2',
        leased_fingerprint: 'minecraft:apple|1|{}',
        original_stashed: { itemId: 'minecraft:shield', count: 1 }
    };
    const harness = createHarness(makeFacts({
        main_hand: 'transaction_leased',
        main_hand_item_id: 'minecraft:apple',
        main_hand_transaction: transaction
    }));
    const result = harness.reconciler.plan(harness.currentFacts(), {
        type: 'test_requires_empty_hand',
        requires_empty_hand: true
    }, {
        owner: 'jev:turn-2',
        handoff: 'jev'
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, 'MAIN_HAND_OCCUPIED');
    assert.deepEqual(Array.from(result.plan), []);
    assert.equal(harness.calls.length, 0);
});

test('执行计划逐步核对事实并返回已确认回执', () => {
    const transaction = {
        tx_id: 'tx-feed-3',
        owner: 'feed:meal-3',
        leased_fingerprint: 'minecraft:apple|1|{}',
        original_stashed: null
    };
    const harness = createHarness(seatedWaitingFacts(transaction));
    const result = harness.reconciler.reconcile('actor-1', 'cchat_follow_player', {
        owner: 'jev:turn-3',
        handoff: 'jev'
    });

    assert.equal(result.success, true);
    assert.deepEqual(harness.calls, ['rollback_hand_transaction', 'release_seat']);
    assert.deepEqual(Array.from(result.receipts, receipt => receipt.action), [
        'rollback_hand_transaction',
        'release_seat'
    ]);
    assert.equal(result.receipts.every(receipt => receipt.accepted && receipt.confirmed), true);
    assert.equal(result.receipts[0].tx_id, 'tx-feed-3');
    assert.equal(result.facts.posture, 'standing');
    assert.equal(result.facts.waiting_locked, false);
});

test('座位清理没有确认时阻断计划并保留失败回执', () => {
    const harness = createHarness(seatedWaitingFacts(null), { failSeatRelease: true });
    const result = harness.reconciler.reconcile('actor-1', 'cchat_follow_player', {
        owner: 'jev:turn-4',
        handoff: 'jev'
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, 'SEAT_CLEANUP_UNCONFIRMED');
    assert.equal(result.receipts.length, 1);
    assert.equal(result.receipts[0].accepted, false);
    assert.equal(result.receipts[0].confirmed, false);
});

test('外部载具状态拒绝站立目标，不触发清理操作', () => {
    const harness = createHarness(makeFacts({ posture: 'mounted_external' }));
    const result = harness.reconciler.reconcile('actor-1', 'cchat_follow_player', {
        owner: 'jev:turn-5',
        handoff: 'jev'
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, 'EXTERNAL_VEHICLE_OCCUPIED');
    assert.deepEqual(harness.calls, []);
});

test('异主座位租约拒绝站立过渡', () => {
    const harness = createHarness(seatedWaitingFacts(null));
    const result = harness.reconciler.reconcile('actor-1', 'cchat_follow_player', {
        owner: 'runtime:other-run',
        handoff: 'runtime'
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, 'SEAT_OWNER_CONFLICT');
    assert.deepEqual(harness.calls, []);
});

test('异主主手事务拒绝回滚', () => {
    const transaction = {
        tx_id: 'tx-feed-6',
        owner: 'feed:meal-6',
        leased_fingerprint: 'minecraft:apple|1|{}',
        original_stashed: null
    };
    const harness = createHarness(makeFacts({
        main_hand: 'transaction_leased',
        main_hand_item_id: 'minecraft:apple',
        main_hand_transaction: transaction
    }));
    const result = harness.reconciler.reconcile('actor-1', {
        type: 'test_requires_empty_hand',
        requires_empty_hand: true
    }, {
        owner: 'jev:turn-6',
        handoff: 'runtime'
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, 'HAND_TRANSACTION_OWNER_CONFLICT');
    assert.deepEqual(harness.calls, []);
});
