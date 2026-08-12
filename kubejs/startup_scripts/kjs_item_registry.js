StartupEvents.registry('item', event => {
    // 基础传送门物品
    event.create('touhou_cirno_portal')
        .displayName('琪露诺关卡')
        .maxStackSize(1)
        .rarity('rare')
        .texture('kubejs:item/touhou_cirno_portal')
        .glow(true)
        .unstackable();

    event.create('touhou_return_to_overworld')
        .displayName('返回主世界')
        .maxStackSize(1)
        .rarity('rare')
        .texture('kubejs:item/touhou_return_to_overworld')
        .glow(true)
        .unstackable();

    event.create('touhou_sangetsusei_portal')
        .displayName('三月精关卡')
        .maxStackSize(1)
        .rarity('rare')
        .texture('kubejs:item/touhou_sangetsusei_portal')
        .glow(true)
        .unstackable();

    event.create('dreamworld_key')
        .displayName('梦境通道钥匙')
        .maxStackSize(1)
        .rarity('epic')
        .texture('kubejs:item/dreamworld_key')
        .glow(true)
        .unstackable();

    event.create('stage_reset')
        .displayName('关卡重置')
        .maxStackSize(1)
        .rarity('epic')
        .texture('kubejs:item/stage_reset')
        .glow(true)
        .unstackable();


});
StartupEvents.registry('item', event => {    // 思维导图中的饰品
    event.create('obstacle_fear')
        .displayName('障碍民之恐惧WIP')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/obstacle_fear')
        .glow(true)
        .unstackable();

    event.create('graze_singularity')
        .displayName('擦弹奇点WIP')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/graze_singularity')
        .glow(true)
        .unstackable();

    event.create('graze_singularity_ii')
        .displayName('擦弹奇点贰型WIP')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/graze_singularity_ii')
        .glow(true)
        .unstackable();

    event.create('taoties_gourmet')
        .displayName('饕餮味蕾WIP')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/taoties_gourmet')
        .glow(true)
        .unstackable();

    event.create('self_core')
        .displayName('自机核心WIP')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/self_core')
        .glow(true)
        .unstackable();

    event.create('block_world_memory')
        .displayName('方块世界的记忆WIP')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/block_world_memory')
        .glow(true)
        .unstackable();

    event.create('danmaku_radar')
        .displayName('弹幕雷达')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/danmaku_radar')
        .glow(true)
        .unstackable();

    event.create('booster_empty')
        .displayName('空推进器')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/booster_empty')
        .unstackable();

    event.create('booster_standard')
        .displayName('标准推进器')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/booster_standard')
        .unstackable();

    event.create('booster_fast')
        .displayName('短爆发推进器')
        .maxStackSize(1)
        .rarity('rare')
        .texture('kubejs:item/booster_fast')
        .unstackable();

    event.create('booster_slow')
        .displayName('长续航推进器')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/booster_slow')
        .unstackable();
})
StartupEvents.registry('item', event => {
        event.create('abilitcard_sakuya')
        .displayName('能力卡牌-十六夜咲夜')
        .maxStackSize(8)
        .texture('kubejs:item/obstacle_fear')
        .glow(true);

    event.create('start_game')
        .displayName('游戏开始')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/start_game')
        .glow(true)
        .unstackable();
})
