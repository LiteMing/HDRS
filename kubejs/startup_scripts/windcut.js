// 测试版整套风切；物品注册需完整重启。穿戴显示由客户端 YSM 附件桥选择，尾迹另行接入。
StartupEvents.registry('item', event => {
  event.create('windcut')
    .displayName(Text.translatable('item.kubejs.windcut'))
    .maxStackSize(1)
    .rarity('rare')
    .texture('kubejs:item/windcut')
    .barWidth(stack => global.yhSpiritItemBarWidth())
    .barColor(stack => global.yhSpiritItemBarColor());
});
