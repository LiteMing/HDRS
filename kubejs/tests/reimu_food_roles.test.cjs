// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const packScripts = path.join(__dirname, '../server_scripts');
const scripts = fs.existsSync(packScripts) ? packScripts : path.join(__dirname, '../examples/kubejs');
function readScript(name) {
    const file = path.join(scripts, (scripts === packScripts ? 'creaturechat_' : '') + name + '.js');
    return fs.readFileSync(file, 'utf8');
}

function harness() {
    const registry = new Map(), tags = new Map(), reports = [];
    let tagHandler;
    class ResourceLocation {
        constructor(id) { this.id = id; }
        toString() { return this.id; }
    }
    class JsonObject {
        addProperty(key, value) { this[key] = value; }
        add(key, value) { this[key] = value; }
    }
    class JsonArray extends Array { add(value) { this.push(value); } }
    const classes = {
        'net.minecraft.resources.ResourceLocation': ResourceLocation,
        'net.minecraftforge.registries.ForgeRegistries': { ITEMS: {
            getKey: item => item.id,
            getValue: id => registry.get(String(id))
        } },
        'net.minecraft.world.item.UseAnim': { DRINK: 'DRINK' },
        'com.google.gson.JsonObject': JsonObject,
        'com.google.gson.JsonArray': JsonArray,
        'dev.latvian.mods.kubejs.util.JsonIO': { write(file, report) {
            assert.equal(file, 'kubejs/exported/reimu_food_catalog.json');
            reports.push(report);
        } },
        'dev.latvian.mods.kubejs.KubeJSPaths': { dir: file => assert.equal(file, 'kubejs/exported') }
    };
    const context = vm.createContext({
        global: {}, console: { info() {}, warn() {} },
        Java: { loadClass(name) { assert.ok(classes[name], name); return classes[name]; } },
        ServerEvents: { tags(type, callback) { assert.equal(type, 'item'); tagHandler = callback; } }
    });
    vm.runInContext(readScript('reimu_food_catalog'), context);
    function food(id, sourceTags = [], animation = 'EAT', edible = true) {
        const props = { getNutrition: () => 5, getSaturationModifier: () => 0.6,
            getEffects: () => [], isMeat: () => false };
        const item = { id, getDefaultInstance: () => stack,
            getFoodProperties: () => edible ? props : null };
        const stack = { getItem: () => item, isEmpty: () => false, isEdible: () => edible,
            getUseAnimation: () => animation, getHoverName: () => ({ getString: () => id }) };
        registry.set(id, item);
        for (const tag of sourceTags) {
            if (!tags.has(tag)) tags.set(tag, new Set());
            tags.get(tag).add(id);
        }
        return stack;
    }
    function scan() {
        tagHandler({
            getElementIds: () => registry.keys(),
            get: id => ({ getObjectIds: () => [...(tags.get(String(id)) || [])] }),
            add(tag, id) {
                if (!tags.has(tag)) tags.set(tag, new Set());
                tags.get(tag).add(id);
            }
        });
    }
    // Execute the production scoring section in its closure, without Minecraft navigation/events.
    const source = readScript('reimu_feed_quest');
    const constants = source.slice(source.indexOf('    const SPIRIT_MAX'),
        source.indexOf('    const SELF_COOKED_QUOTE'));
    const scoring = source.slice(source.indexOf('    function foodProperties('),
        source.indexOf('    function restoreMealItem('));
    Object.assign(context, {
        stackItemId: stack => stack.getItem().id,
        entityUuidString: entity => entity.uuid,
        getServer: () => null,
        mealSpeech: () => {},
        setActivityPerception: () => {}
    });
    vm.runInContext(constants + '\n' + scoring, context);
    function entity() {
        const data = new Map();
        return { uuid: 'reimu-test', persistentData: {
            contains: key => data.has(key), getString: key => data.get(key) || '',
            putString: (key, value) => data.set(key, value),
            getInt: key => data.get(key) || 0, getLong: key => data.get(key) || 0,
            putInt: (key, value) => data.set(key, value), putLong: (key, value) => data.set(key, value)
        } };
    }
    function eat(mob, meal, stack, source = 'player-test') {
        const id = stack.getItem().id;
        context.recordSpiritFood(mob, meal, {
            itemId: id, displayName: id, itemStack: stack,
            record: { sourcePlayer: source },
            giverUuid: source === '自己做的' ? 'reimu' : source
        });
    }
    return { context, food, scan, tags, reports, entity, eat };
}

test('食物扫描按成品角色互斥分类，完整导出，未知食物兜底', () => {
    const h = harness();
    const cases = [
        [h.food('test:rice_soup', ['diet:grains', 'diet:proteins'], 'DRINK'), 'soup'],
        [h.food('test:milk_tea', ['diet:sugars', 'forge:milk']), 'drink'],
        [h.food('test:kinako_dango', ['diet:grains']), 'snack'],
        [h.food('test:apple', ['diet:fruits']), 'snack'],
        [h.food('test:shaved_ice_over_rice', ['diet:grains'], 'DRINK'), 'staple'],
        [h.food('test:cold_tofu', ['diet:proteins']), 'dish'],
        [h.food('test:unlabelled_food'), 'uncategorized']
    ];
    h.food('test:stone', [], 'EAT', false);
    h.scan();
    for (const [stack, expected] of cases) {
        assert.deepEqual(Array.from(h.context.global.reimuFoodCatalog.getCategories(stack, null)), [expected]);
        const memberships = [...h.tags].filter(([key, ids]) => key.startsWith('hcdrs:food/')
            && key !== 'hcdrs:food/all' && ids.has(stack.getItem().id));
        assert.equal(memberships.length, 1);
    }
    assert.equal(h.context.global.reimuFoodCatalog.getCount(), 7);
    assert.equal(h.reports[0].totalFoods, 7);
    assert.deepEqual(Object.keys(h.reports[0].categories), ['staple', 'dish', 'soup', 'drink', 'snack', 'uncategorized']);
    assert.ok(!h.tags.get('hcdrs:food/all').has('test:stone'));
});

test('定食和茶点各计一次；普通搭配、其他和重复点心不凑套餐', () => {
    const h = harness(), mob = h.entity();
    const rice = h.food('test:rice'), tofu = h.food('test:tofu'), soup = h.food('test:soup');
    const tea = h.food('test:tea'), snack = h.food('test:dango'), other = h.food('test:unknown');
    h.scan();
    function settle(stacks) {
        const meal = {};
        for (const stack of stacks) h.eat(mob, meal, stack);
        return h.context.settleSpiritMeal(mob, meal, null, 'test');
    }
    const set = settle([rice, tofu, soup]);
    assert.equal(set.combinationBonus, 30);
    assert.deepEqual(Array.from(set.combinations), ['定食']);
    assert.equal(settle([tea, snack, snack]).combinationBonus, 8);
    assert.equal(settle([rice, tofu, other]).combinationBonus, 0);
    assert.equal(settle([snack, snack, other]).combinationBonus, 0);
    assert.equal(settle([rice, tofu, soup, tea, snack]).combinationBonus, 38);
});

test('先补齐定食缺项，随后选茶点搭配；高分 hook 与持久化不重复结算', () => {
    const h = harness(), mob = h.entity(), meal = {};
    const rice = h.food('test:rice'), tofu = h.food('test:tofu'), soup = h.food('test:soup');
    const tea = h.food('test:tea'), snack = h.food('test:dango');
    h.scan();
    h.eat(mob, meal, rice); h.eat(mob, meal, tofu);
    const preference = stack => h.context.mealFoodPreference(mob, meal,
        { itemId: stack.getItem().id, itemStack: stack });
    assert.ok(preference(soup) > preference(snack));
    h.eat(mob, meal, soup); h.eat(mob, meal, tea);
    assert.ok(preference(snack) > preference(rice));
    h.eat(mob, meal, snack);
    let hooks = 0;
    h.context.global.reimuSpirit = { onHighScoreMeal(entity, summary) {
        hooks++; assert.deepEqual(Array.from(summary.combinations), ['定食', '茶点']);
    } };
    const result = h.context.settleSpiritMeal(mob, meal, null, 'meal');
    assert.equal(result.score, 104); // 5 × 10 品质 + 4 × 4 不同物品 + 30 + 8
    h.context.settleSpiritMeal(mob, meal, null, 'stopped');
    assert.equal(hooks, 1);
    const saved = h.context.readSpiritStatus(mob);
    assert.equal(saved.value, 100);
    assert.equal(saved.totalEarned, result.score);
    assert.deepEqual(Array.from(saved.lastCombinations), ['定食', '茶点']);
    assert.deepEqual(Array.from(saved.lastCategoryLabels), ['主食', '菜肴', '汤物', '茶饮', '点心']);
});

test('灵力池上限、自炊低保和原子消费遵守约束', () => {
    const h = harness(), mob = h.entity();
    const foods = [h.food('test:rice'), h.food('test:tofu'), h.food('test:soup'),
        h.food('test:tea'), h.food('test:dango')];
    h.scan();

    const selfMeal = {};
    for (const stack of foods) h.eat(mob, selfMeal, stack, '自己做的');
    const selfResult = h.context.settleSpiritMeal(mob, selfMeal, null, 'self');
    assert.equal(selfResult.entirelySelfCooked, true);
    assert.equal(selfResult.spirit, 20);

    h.context.setSpirit(mob, 95, 'test-high');
    const secondSelfMeal = {};
    h.eat(mob, secondSelfMeal, h.food('test:self-rice'), '自己做的');
    assert.equal(h.context.settleSpiritMeal(mob, secondSelfMeal, null, 'self').spirit, 95);

    const playerMeal = {};
    for (const stack of foods) h.eat(mob, playerMeal, stack, 'player-test');
    const playerResult = h.context.settleSpiritMeal(mob, playerMeal, null, 'player');
    assert.equal(playerResult.entirelySelfCooked, false);
    assert.equal(playerResult.spirit, 100);

    const spent = h.context.consumeSpirit(mob, 5, 'protect');
    assert.equal(spent.success, true);
    assert.equal(spent.after, 95);
    const rejected = h.context.consumeSpirit(mob, 96, 'too-much');
    assert.equal(rejected.success, false);
    assert.equal(h.context.readSpiritStatus(mob).value, 95);

    h.context.setSpirit(mob, 999, 'clamp');
    assert.equal(h.context.readSpiritStatus(mob).value, 100);

    h.context.setSpirit(mob, 10, 'passive-test');
    h.context.applyPassiveSpiritDrain(mob, 0);
    h.context.applyPassiveSpiritDrain(mob, 2399);
    assert.equal(h.context.readSpiritStatus(mob).value, 10);
    h.context.applyPassiveSpiritDrain(mob, 2400);
    assert.equal(h.context.readSpiritStatus(mob).value, 9);
});

test('玩家右键直接投喂：计算评分并增加灵力（上限100），记录历史并触发感知', () => {
    const h = harness(), mob = h.entity();
    h.scan();
    const apple = h.food('minecraft:apple');
    const player = { getName: () => ({ getString: () => 'LiteMing' }) };

    assert.equal(h.context.readSpiritStatus(mob).value, 0);

    const summary = h.context.settleDirectFeedMeal(mob, player, apple, null, 100);
    assert.ok(summary);
    assert.equal(summary.reason, 'player_hand_feed');
    assert.equal(summary.score, 10);
    assert.equal(summary.spirit, 10);
    assert.equal(summary.spiritMax, 100);
    assert.equal(summary.entirelySelfCooked, false);

    const status = h.context.readSpiritStatus(mob);
    assert.equal(status.value, 10);
    assert.equal(status.totalEarned, 10);
    assert.equal(status.lastMealScore, 10);
    assert.deepEqual(Array.from(status.recentFoods), ['minecraft:apple']);
});
