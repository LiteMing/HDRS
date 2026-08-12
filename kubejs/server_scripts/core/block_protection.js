// 方块保护 - 来自 debug_donation_box.js
// 保护特定方块不被破坏

// 监听方块破坏事件
BlockEvents.broken(event => {
    const player = event.player;
    if (!player) return; // 非玩家破坏（TNT 等）
    const block = event.block;
    
    // 保护赛钱箱
    if (block.id === 'youkaishomecoming:donation_box' && !player.isCreative()) {
        event.cancel();
        // 归还赛钱箱（用玩家名而非 @p）
        Utils.server.runCommandSilent(`give ${player.username} youkaishomecoming:donation_box`);
    }
});
