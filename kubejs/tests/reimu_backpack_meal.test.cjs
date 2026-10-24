// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../server_scripts/creaturechat_reimu_feed_quest.js'), 'utf8');

// Execute production meal entry/item selection functions; world navigation,
// inventory IO and presentation are doubles, not a Forge integration test.
function section(start, end) { return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start))); }
function harness({ food = true } = {}) {
    const empty = { isEmpty: () => true };
    const original = { isEmpty: () => false, isEdible: () => true, copy() { return this; } };
    let held = original, cooks = 0, stopped = 0, taken = 0, marker = '';
    const candidate = { slotIndex: 0, itemId: 'minecraft:apple', itemStack: {}, displayName: 'apple' };
    const entity = { uuid: 'reimu', level: {}, x: 0, y: 64, z: 0,
        getItemInHand: () => held, setItemInHand: (hand, stack) => { held = stack; } };
    const context = vm.createContext({
        global: {}, reimuFeedTasks: {}, console: { info() {} },
        isShrineMode: () => true, entityUuidString: e => e.uuid,
        stopAndStand: () => { stopped++; },
        currentMealWindow: () => ({ key: '3:lunch' }), setMealMarker: (e, key) => { marker = key; },
        selectBestFoodFromPool: () => food ? candidate : null,
        hasAdequateMealStock: () => false, readKitchenLocation: () => ({ x: 10, y: 64, z: 10 }),
        startCookingMeal: () => { cooks++; }, readDiningLocation: () => null,
        useFallbackMeal: (e, state) => { state.phase = 'eating'; },
        InteractionHand: { MAIN_HAND: 'main' }, ItemStack: { EMPTY: empty },
        isFleshFood: () => false, consumeOneFoodFromPool: () => { taken++; food = false; return true; },
        oneFoodStack: () => ({ isEmpty: () => false }), mealSpeech: () => {},
        randomChoice: () => '{food}', MEAL_WAITING_QUOTES: [],
        FOOD_TASTE_WAIT_TICKS: 200, MEAL_HAND_WAIT_TIMEOUT: 200,
        MEAL_ITEM_LIMIT: 4, MEAL_TRAVEL_TIMEOUT: 600, MEAL_TOTAL_TIMEOUT: 1200,
        settleSpiritMeal: () => {}, getServer: () => ({}), setActivityPerception: () => {},
        FINISH_MEAL_SINGLE_QUOTES: []
    });
    vm.runInContext(section('    function beginMeal(', '    function handleMealArrival(')
        + section('    function startNextMealItem(', '    function creditMealFood(')
        + section('    function finishMeal(', '    // 任何短状态机异常')
        + 'var api = {' + section('            triggerMeal: function', '            getStatus: function') + '};', context);
    return { context, entity, original, trigger: () => context.api.triggerMeal(entity, { tickCount: 100 }),
        task: () => context.reimuFeedTasks.reimu, held: () => held,
        cooks: () => cooks, stopped: () => stopped, taken: () => taken, marker: () => marker };
}

test('one backpack snack with a kitchen starts eating and counts toward this meal window', () => {
    const h = harness();
    assert.equal(h.trigger().success, true);
    assert.equal(h.task().backpackOnly, true);
    assert.equal(h.task().phase, 'eating');
    assert.equal(h.cooks(), 0);
    assert.equal(h.marker(), '3:lunch');
});

test('empty backpack does not use held food or start cooking', () => {
    const h = harness({ food: false });
    assert.equal(h.trigger().success, false);
    assert.equal(h.task(), undefined);
    assert.equal(h.cooks(), 0);
    assert.equal(h.stopped(), 0);
    assert.equal(h.marker(), '');
    assert.equal(h.held(), h.original);
});

test('backpack meal preserves edible hand item, consumes backpack stock, and restores hand on finish', () => {
    const h = harness(); h.trigger();
    assert.equal(h.context.startNextMealItem(h.entity, h.task(), {}, 100), true);
    assert.equal(h.taken(), 1);
    assert.equal(h.task().pending.itemId, 'minecraft:apple');
    assert.equal(h.task().pending.fromHand, undefined);
    assert.equal(h.task().originalHeldItem, h.original);
    h.task().eatenCount = 1;
    h.context.finishMeal(h.entity, h.task());
    assert.equal(h.held(), h.original);
    assert.equal(h.task(), undefined);
});

test('ordinary scheduled meal still uses cooking when stock is insufficient', () => {
    const h = harness();
    h.context.beginMeal(h.entity, {}, { window: { label: 'lunch' }, key: '3:lunch' }, 100);
    assert.equal(h.cooks(), 1);
});

test('busy meal returns a truthful failure without replacing the active task', () => {
    const h = harness();
    const active = { cooking: true };
    h.context.reimuFeedTasks.reimu = active;
    assert.equal(h.trigger().success, false);
    assert.equal(h.task(), active);
    assert.equal(h.stopped(), 0);
});
