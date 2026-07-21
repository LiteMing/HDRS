const GRAZE_CAPABILITY = Java.loadClass('dev.xkmc.youkaishomecoming.content.capability.GrazeCapability');
const BOMB_COST = 5; // 定义一个常量表示每次消耗的bomb值
// 监听玩家重生事件，重置数据
PlayerEvents.respawned(event => {
    const { player } = event;
    // 清除之前记录的bomb值，防止重生时触发
    player.persistentData.remove("last_bomb");
});
// 当bomb值变化时触发符卡释放
ServerEvents.tick(event => {
    const { server } = event;
    
    // 每5tick检查一次以优化性能
    if (server.getTickCount() % 5 !== 0) return;
    
    server.players.forEach(player => {
        // 获取GrazeCapability
        const cap = player.getCapability(GRAZE_CAPABILITY.CAPABILITY).resolve();
        if (!cap.isPresent()) return;
        
        const graze = cap.get();
        const currentBomb = graze.bomb;
        const lastBomb = player.persistentData.contains("last_bomb") ? 
            player.persistentData.getInt("last_bomb") : currentBomb;
       

        // 只有当bomb值减少时才触发符卡释放
        if (currentBomb >= lastBomb) {
            player.persistentData.putInt("last_bomb", currentBomb);
            return;
        }

        // 获取Curios栏位中的符卡
        const curiosHandler = CuriosApi.getCuriosHelper()
            .getCuriosHandler(player)
            .resolve().orElse(null);
        if (!curiosHandler) {
            player.persistentData.putInt("last_bomb", currentBomb);
            return;
        }
        
        const spellcardHandler = curiosHandler.getCurios().get("spellcard");
        if (!spellcardHandler) {
            player.persistentData.putInt("last_bomb", currentBomb);
            return;
        }
        
        const spellcardStack = spellcardHandler.getStacks().getStackInSlot(0);
        if (spellcardStack.isEmpty()) {
            player.persistentData.putInt("last_bomb", currentBomb);
            return;
        }
        
        const spellItem = spellcardStack.getItem();
        
        // 检查冷却时间
        const cooldowns = player.getCooldowns();
        if (cooldowns.isOnCooldown(spellItem)) {
            player.persistentData.putInt("last_bomb", currentBomb);
            return;
        }

        // 释放符卡
        spellItem.castSpell(spellcardStack, player, false, true);
        
        // 设置冷却时间
        cooldowns.addCooldown(spellItem, 20); // 1秒冷却
        
        // 显示反馈信息
        Utils.server.runCommandSilent(`execute as ${player.uuid} run title @s actionbar {"text":"消耗${BOMB_COST}点bomb释放符卡！","color":"gold"}`);
        Utils.server.runCommandSilent(`execute as ${player.uuid} run playsound touhou:spellcard master @a ~ ~ ~ 0.2 1.0 0.3`);
        
        // 更新记录的bomb值
        player.persistentData.putInt("last_bomb", currentBomb);
    });
});
