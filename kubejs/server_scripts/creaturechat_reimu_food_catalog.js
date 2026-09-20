// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 扫描当前整合包物品注册表中的全部可食用物品，为灵梦进餐系统建立食物分类。
// 每种食物只归一个餐桌角色：主食、菜肴、汤物、茶饮、点心，无法识别的归其他。
// 复用模组标签，并用本脚本的物品 id 规则补齐；不分析玩家对白或本地化名称。
// 每次 /reload 都会重建 hcdrs:food/* 标签，
// 并将完整审计清单写入 kubejs/exported/reimu_food_catalog.json。

(function () {
    const ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    const ForgeRegistries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries');
    const UseAnim = Java.loadClass('net.minecraft.world.item.UseAnim');
    const JsonObject = Java.loadClass('com.google.gson.JsonObject');
    const JsonArray = Java.loadClass('com.google.gson.JsonArray');
    const JsonIO = Java.loadClass('dev.latvian.mods.kubejs.util.JsonIO');

    const TAG_ROOT = 'hcdrs:food/';
    const REPORT_PATH = 'kubejs/exported/reimu_food_catalog.json';
    const CATEGORY_ORDER = ['staple', 'dish', 'soup', 'drink', 'snack', 'uncategorized'];
    const COMBO_CATEGORIES = ['staple', 'dish', 'soup', 'drink', 'snack'];
    const CATEGORY_LABELS = {
        staple: '主食',
        dish: '菜肴',
        soup: '汤物',
        drink: '茶饮',
        snack: '点心',
        uncategorized: '其他'
    };

    // 同一分类可吸收多个模组生态的已有标签。不存在的可选标签会得到空集合。
    const SOURCE_TAGS = {
        staple: [
            'diet:grains', 'forge:grain', 'forge:grains', 'forge:bread',
            'forge:foods/bread', 'forge:foods/grain'
        ],
        dish: [
            'diet:vegetables', 'forge:vegetables', 'forge:foods/vegetable',
            'forge:salad_ingredients', 'forge:meals', 'farmersdelight:meals',
            'youkaishomecoming:meals',
            'diet:proteins', 'forge:eggs', 'forge:foods/egg',
            'forge:raw_meat', 'forge:raw_meats', 'forge:cooked_meats', 'forge:raw_fishes',
            'forge:cooked_fishes', 'minecraft:fishes'
        ],
        snack: [
            'diet:sugars', 'forge:sweets', 'forge:foods/candy',
            'forge:foods/cookie', 'farmersdelight:sweets', 'farmersdelight:snacks',
            'diet:fruits', 'forge:fruits', 'forge:berries', 'forge:foods/fruit'
        ],
        drink: [
            'forge:drinks', 'forge:beverages', 'youkaishomecoming:tea',
            'youkaishomecoming:sake', 'youkaishomecoming:drinks', 'farmersdelight:drinks',
            'forge:milk'
        ],
        soup: [
            'forge:soups', 'forge:foods/soup', 'farmersdelight:soups'
        ]
    };

    let catalog = {};
    let catalogCount = 0;

    function itemIdOf(stack) {
        if (!stack || stack.isEmpty()) return null;
        try {
            let id = ForgeRegistries.ITEMS.getKey(stack.getItem());
            return id ? String(id.toString()) : null;
        } catch (e) {
            return null;
        }
    }

    function foodProperties(stack, entity) {
        if (!stack || stack.isEmpty()) return null;
        try { return stack.getItem().getFoodProperties(stack, entity); } catch (e) {}
        try { return stack.getFoodProperties(entity); } catch (e2) {}
        return null;
    }

    function effectAdjustment(properties) {
        if (!properties) return { score: 0, count: 0 };
        let score = 0;
        let count = 0;
        try {
            let effects = properties.getEffects();
            for (let pair of effects) {
                if (!pair || !pair.getFirst()) continue;
                let instance = pair.getFirst();
                let probability = Number(pair.getSecond());
                if (!isFinite(probability)) probability = 0;
                let category = String(instance.getEffect().getCategory().toString());
                let modifier = category === 'BENEFICIAL' ? 0.2 : (category === 'HARMFUL' ? -0.2 : 0);
                score += (instance.getAmplifier() + 1) * modifier * probability;
                count++;
            }
        } catch (ignored) {}
        return { score: score, count: count };
    }

    // 与 Spice of Life: Onion 的默认复杂度公式一致。
    function complexityScore(properties) {
        if (!properties) return 0;
        let nutrition = Number(properties.getNutrition());
        let saturation = Number(properties.getSaturationModifier());
        let effects = effectAdjustment(properties);
        let complexity = (nutrition / 5.0) * (saturation / 0.6) + effects.score;
        return Math.max(0.1, complexity);
    }

    function matchesAnySource(itemId, category, sourceLookup) {
        if (!sourceLookup || !sourceLookup[category]) return false;
        return !!sourceLookup[category][itemId];
    }

    function classifyStack(stack, entity, sourceLookup) {
        let itemId = itemIdOf(stack);
        let properties = foodProperties(stack, entity);
        if (!itemId) return null;
        if (!properties) {
            try {
                if (!stack.isEdible()) return null;
            } catch (ignoredEdible) {
                return null;
            }
        }

        let path = itemId.substring(itemId.indexOf(':') + 1).toLowerCase();
        // 成品角色优先于原料：米汤是汤，团子是点心；饮用动作只作为最后兜底，
        // 避免把有 DRINK 动作的汤和刨冰饭也当作茶饮。一份食物不能凑出整套定食。
        let category = 'uncategorized';
        if (matchesAnySource(itemId, 'soup', sourceLookup)
            || /(^|_)(soup|stew|broth|chowder)(_|$)/.test(path)) category = 'soup';
        else if (matchesAnySource(itemId, 'drink', sourceLookup)
            || /(^|_)(tea|coffee|juice|wine|sake|beer|cider|drink|smoothie)(_|$)/.test(path)) category = 'drink';
        else if (matchesAnySource(itemId, 'snack', sourceLookup)
            || /(^|_)(cake|cookie|candy|chocolate|pudding|pie|tart|ice_cream|popsicle|doughnut|donut|mochi|dango|apple|berries|fruit|grape|peach|melon)(_|$)/.test(path)) category = 'snack';
        else if (matchesAnySource(itemId, 'staple', sourceLookup)
            || /(^|_)(bread|rice|noodles?|pasta|bun|dumplings?|onigiri|onigili|toast|mantou)(_|$)/.test(path)) category = 'staple';
        else if (matchesAnySource(itemId, 'dish', sourceLookup)
            || (properties && properties.isMeat())
            || /(^|_)(salad|vegetable|egg|tofu|fish|salmon|cod|tuna|meat|beef|pork|chicken)(_|$)/.test(path)) category = 'dish';
        else {
            try { if (stack.getUseAnimation() === UseAnim.DRINK) category = 'drink'; } catch (ignoredAnimation) {}
        }
        return {
            itemId: itemId,
            displayName: String(stack.getHoverName().getString()),
            nutrition: properties ? Number(properties.getNutrition()) : 0,
            saturation: properties ? Number(properties.getSaturationModifier()) : 0,
            complexity: complexityScore(properties),
            categories: [category]
        };
    }

    function readSourceTags(event) {
        let lookup = {};
        for (let category in SOURCE_TAGS) {
            lookup[category] = {};
            let tags = SOURCE_TAGS[category];
            for (let i = 0; i < tags.length; i++) {
                try {
                    let ids = event.get(new ResourceLocation(tags[i])).getObjectIds();
                    for (let id of ids) lookup[category][String(id.toString())] = true;
                } catch (ignored) {}
            }
        }
        return lookup;
    }

    function writeReport(byCategory) {
        try {
            let root = new JsonObject();
            root.addProperty('schemaVersion', 2);
            root.addProperty('classification', 'single_meal_role');
            root.addProperty('generatedAt', new Date().toISOString());
            root.addProperty('totalFoods', catalogCount);
            root.addProperty('tagRoot', TAG_ROOT);

            let categoriesJson = new JsonObject();
            for (let i = 0; i < CATEGORY_ORDER.length; i++) {
                let category = CATEGORY_ORDER[i];
                let idsJson = new JsonArray();
                let ids = byCategory[category] || [];
                ids.sort();
                for (let j = 0; j < ids.length; j++) idsJson.add(ids[j]);
                categoriesJson.add(category, idsJson);
            }
            root.add('categories', categoriesJson);

            let foodsJson = new JsonArray();
            let itemIds = Object.keys(catalog).sort();
            for (let k = 0; k < itemIds.length; k++) {
                let food = catalog[itemIds[k]];
                let obj = new JsonObject();
                obj.addProperty('itemId', food.itemId);
                obj.addProperty('displayName', food.displayName);
                obj.addProperty('nutrition', food.nutrition);
                obj.addProperty('saturationModifier', food.saturation);
                obj.addProperty('complexity', Math.round(food.complexity * 1000) / 1000);
                let categoryJson = new JsonArray();
                for (let m = 0; m < food.categories.length; m++) categoryJson.add(food.categories[m]);
                obj.add('categories', categoryJson);
                foodsJson.add(obj);
            }
            root.add('foods', foodsJson);
            // Use KubeJS's allowed directory helper and its String -> Path
            // conversion; java.nio.file.* is blocked in server scripts.
            let KubeJSPaths = Java.loadClass('dev.latvian.mods.kubejs.KubeJSPaths');
            KubeJSPaths.dir('kubejs/exported');
            JsonIO.write(REPORT_PATH, root);
        } catch (e) {
            console.warn('[ReimuFoodCatalog] 写出食物审计清单失败: ' + e);
        }
    }

    ServerEvents.tags('item', function (event) {
        let sourceLookup = readSourceTags(event);
        let nextCatalog = {};
        let byCategory = {};
        for (let i = 0; i < CATEGORY_ORDER.length; i++) byCategory[CATEGORY_ORDER[i]] = [];

        let ids = event.getElementIds();
        for (let id of ids) {
            let item = null;
            try { item = ForgeRegistries.ITEMS.getValue(id); } catch (ignoredItem) {}
            if (!item) continue;
            let stack = null;
            try { stack = item.getDefaultInstance(); } catch (ignoredStack) {}
            if (!stack || stack.isEmpty()) continue;

            let food = classifyStack(stack, null, sourceLookup);
            if (!food) continue;
            nextCatalog[food.itemId] = food;
            event.add(TAG_ROOT + 'all', food.itemId);
            for (let c = 0; c < food.categories.length; c++) {
                let category = food.categories[c];
                event.add(TAG_ROOT + category, food.itemId);
                byCategory[category].push(food.itemId);
            }
        }

        catalog = nextCatalog;
        catalogCount = Object.keys(catalog).length;
        writeReport(byCategory);
        console.info('[ReimuFoodCatalog] 已扫描并分类 ' + catalogCount
            + ' 种可食用物品，标签前缀=' + TAG_ROOT);
    });

    if (typeof global !== 'undefined') {
        global.reimuFoodCatalog = {
            describe: function (stack, entity) {
                let itemId = itemIdOf(stack);
                let cached = itemId ? catalog[itemId] : null;
                let live = classifyStack(stack, entity, null);
                if (!live) return cached || null;
                if (cached) live.categories = cached.categories.slice(0);
                return live;
            },
            getCategories: function (stack, entity) {
                let food = this.describe(stack, entity);
                return food ? food.categories.slice(0) : [];
            },
            getComboCategories: function (stack, entity) {
                let categories = this.getCategories(stack, entity);
                return categories.filter(function (category) {
                    return COMBO_CATEGORIES.indexOf(category) !== -1;
                });
            },
            getCategoryLabel: function (category) {
                return CATEGORY_LABELS[category] || category;
            },
            getBaseScore: function (stack, entity) {
                let food = this.describe(stack, entity);
                return food ? Math.max(1, food.complexity * 10) : 1;
            },
            getCount: function () { return catalogCount; },
            tagRoot: TAG_ROOT,
            comboCategories: COMBO_CATEGORIES.slice(0)
        };
    }
})();
