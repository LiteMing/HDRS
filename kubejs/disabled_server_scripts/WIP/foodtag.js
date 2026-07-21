// kubejs/server_scripts/food_tags.js
// 为整合包中的食物批量添加自定义标签

ServerEvents.tags('item', event => {
    
    // ===== 酒类食物标签 =====
    const wineItems = [
        'vinery:red_wine',
        'vinery:white_wine',
        'vinery:sparkling_wine',
        'brewery:wine',
        'vintageimprovements:wine',
        // 添加其他葡萄酒物品
    ];
    
    wineItems.forEach(item => {
        event.add('hd:wine', item);
        event.add('hd:drink', item); // 同时添加饮品标签
    });
    
    // ===== 甜品/糖果标签 =====
    const dessertItems = [
        'create:sweet_roll',
        'farmersdelight:cake_slice',
        'minecraft:cake',
        'minecraft:cookie',
        'supplementaries:candy',
        // 通过已有标签批量添加
        '#diet:sugar', // 所有带有diet:sugar标签的物品
    ];
    
    dessertItems.forEach(item => {
        event.add('hd:dessert', item);
        event.add('hd:sweet', item);
    });
    
    // ===== 主食标签 =====
    const stapleItems = [
        '#minecraft:bread',
        '#forge:grain',
        'farmersdelight:rice',
        'croptopia:noodle',
        'create:wheat_flour',
    ];
    
    stapleItems.forEach(item => {
        event.add('hd:staple_food', item);
    });
    
    // ===== 蔬菜标签 =====
    event.add('hd:vegetable', [
        '#forge:vegetables',
        '#forge:crops',
        'minecraft:carrot',
        'minecraft:potato',
        'minecraft:beetroot',
        'farmersdelight:tomato',
        'croptopia:lettuce',
    ]);
    
    // ===== 肉类标签 =====
    event.add('hd:meat', [
        '#forge:raw_meats',
        '#forge:cooked_meats',
        '#minecraft:meat',
        'farmersdelight:beef_stew',

    ]);
    
    // ===== 通过模组ID批量处理 =====
    
    // 酒庄模组的所有酒类
    event.add('hd:wine', /^vinery:.*wine$/);
    event.add('hd:drink', /^vinery:.*wine$/);
    
    // 农夫乐事的汤类
    event.add('hd:soup', /^farmersdelight:.*soup$/);
    event.add('hd:soup', /^farmersdelight:.*stew$/);
    
    // Create模组的烘焙食品
    event.add('hd:baked', /^create:.*bread$/);
    event.add('hd:baked', /^create:.*roll$/);
    
    // ===== 特殊处理：基于物品属性 =====
    
    // 为所有可食用但没有标签的物品添加通用食物标签
    // event.getAll().forEach(itemId => {
    //     let item = Item.of(itemId);
    //     if (item.isEdible() && !item.hasTag('forge:foods')) {
    //         event.add('hd:misc_food', itemId);
    //     }
    // });
    
    // ===== 调试信息 =====
    console.log('[KubeJS] 食物标签批量注册完成');
    console.log(`[KubeJS] 已为 ${wineItems.length} 种酒类添加标签`);
    console.log(`[KubeJS] 已为 ${dessertItems.length} 种甜品添加标签`);
});