// 方块保护 - 来自 debug_donation_box.js
// 保护特定方块不被破坏

// 监听方块破坏事件
BlockEvents.broken(event => {
    const player = event.player;
    const block = event.block;
    
    // 保护赛钱箱
    if (block.id === 'youkaishomecoming:donation_box' && !player.isCreative()) {
        event.cancel();
        // 归还赛钱箱
        Utils.server.runCommandSilent('/give @p youkaishomecoming:donation_box');
    }
});
