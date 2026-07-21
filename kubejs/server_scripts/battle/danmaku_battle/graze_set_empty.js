// 监听玩家受伤事件，重置擦弹计数
EntityEvents.hurt(event => {
    // 检查受伤实体是否为玩家
    if (event.entity.type == "minecraft:player") {
        const player = event.entity;
        
        // 重置擦弹计数
        if (player.persistentData.contains("Graze")) {
            player.persistentData.putInt("Graze", 0);

        }
    }
});