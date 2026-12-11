// 配方定义 - 来自 ritual_recipe.js
// 定义祭坛合成配方

ServerEvents.recipes(event => {
    event.shapeless('kubejs:ointment', ['minecraft:honey_bottle', '#minecraft:small_flowers', 'minecraft:bowl'])
        .id('kubejs:ointment');
    // P点转换配方
    event.custom({
        "type": "arcadiandream:ritual_crafting",
        "ingredients": [
            { "item": "arcadiandream:big_power_item" }
        ],
        "result": {
            "item": "touhou_little_maid:power_point"
        }
    });

    // 妖怪肉配方（地狱维度）
    event.custom({
        "type": "arcadiandream:ritual_crafting",
        "dimension": "the_nether",
        "ingredients": [
            { "item": "arcadiandream:big_power_item" },
            { "item": "minecraft:nether_wart" }
        ],
        "result": {
            "item": "youkaishomecoming:flesh"
        }
    });

    // 梦境钥匙配方（满月）
    event.custom({
        "type": "arcadiandream:ritual_crafting",
        "moon_phase": 0,
        "ingredients": [
            { "item": "minecraft:emerald" },
            { "item": "arcadiandream:dragon_gem" },
            { "item": "minecraft:ender_pearl" },
            { "item": "arcadiandream:dragon_gem" },
            { "item": "minecraft:diamond" },
            { "item": "arcadiandream:dragon_gem" },
            { "item": "minecraft:ender_pearl" },
            { "item": "arcadiandream:dragon_gem" }
        ],
        "result": {
            "item": "kubejs:dreamworld_key"
        }
    });

    // 弹幕合成台配方
    event.custom({
        "type": "arcadiandream:ritual_crafting",
        "ingredients": [
            { "item": "minecraft:crafting_table" },
            { "item": "arcadiandream:dragon_gem" },
            { "item": "minecraft:egg" },
            { "item": "arcadiandream:dragon_gem" },
            { "tag": "arcadiandream:bullet_cores" },
            { "item": "arcadiandream:dragon_gem" },
            { "item": "minecraft:snowball" },
            { "item": "arcadiandream:dragon_gem" }
        ],
        "result": {
            "item": "arcadiandream:danmaku_crafting_table"
        }
    });
});
