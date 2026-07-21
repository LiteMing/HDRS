// 消耗品物品 - 合并了 jumpboost.js 和 moonphase.js
// 处理可消耗物品的右键使用效果

// 监听玩家右键点击事件
ItemEvents.rightClicked(event => {
    const player = event.player;
    const item = event.item;
    
    // 兔子脚 - 跳跃提升效果
    if (item.id === 'minecraft:rabbit_foot') {
        Utils.server.runCommandSilent('effect give @p jump_boost 60 5'); // 60秒，等级6
        Utils.server.runCommandSilent('effect give @p luck 120 0'); // 120秒幸运
        item.count--;
    }
    
    // 时钟 - 显示月相
    if (item.id === 'minecraft:clock') {
        if (event.player.level.getMoonPhase() === 0) {
            player.tell(`现在是满月`);
        } else {
            player.tell(`现在还不是满月`);
        }
    }
});
