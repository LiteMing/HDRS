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
        .displayName('放弃关卡')
        .maxStackSize(1)
        .rarity('epic')
        .texture('kubejs:item/stage_reset')
        .glow(true)
        .unstackable();


});
StartupEvents.registry('item', event => {    // 弹幕战斗常用物品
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
        .barWidth(stack => global.yhSpiritItemBarWidth())
        .barColor(stack => global.yhSpiritItemBarColor())
        .unstackable();

    event.create('booster_fast')
        .displayName('短爆发推进器')
        .maxStackSize(1)
        .rarity('rare')
        .texture('kubejs:item/booster_fast')
        .barWidth(stack => global.yhSpiritItemBarWidth())
        .barColor(stack => global.yhSpiritItemBarColor())
        .unstackable();

    event.create('booster_slow')
        .displayName('长续航推进器')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/booster_slow')
        .barWidth(stack => global.yhSpiritItemBarWidth())
        .barColor(stack => global.yhSpiritItemBarColor())
        .unstackable();
})
StartupEvents.registry('item', event => {
    event.create('start_game')
        .displayName('游戏开始')
        .maxStackSize(1)
        .rarity('uncommon')
        .texture('kubejs:item/start_game')
        .glow(true)
        .unstackable();
})
