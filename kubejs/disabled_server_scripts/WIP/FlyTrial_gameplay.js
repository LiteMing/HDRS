PlayerEvents.tick(event=>{
    //if(event.getServer().tickCount%5==0){ Utils.server.tell(`${event.player.isRolling}${event.player.doABarrelRoll$getRoll()}`)}

})
// 监听玩家每 tick 事件
PlayerEvents.tick(event => {
    const player = event.player; // 获取当前玩家
    const contactRange = 2.5; // 接触范围（格子距离）

    // 检查玩家是否拥有"fly_trial_started"tag
    if (player.tags.contains("fly_trial_started")&&player.isFallFlying()) {
        // 查找玩家附近的block_display实体
        event.server.getEntities().filter(entity => {
            return entity.type === "arcadiandream:bubble_bullet" &&
                   // 计算三维距离是否在接触范围内
                   Math.abs(entity.x - player.x) <= contactRange &&
                   Math.abs(entity.y - player.y) <= contactRange &&
                   Math.abs(entity.z - player.z) <= contactRange;
        });

        // 如果找到了block_display实体
        if (event.server.getEntities().filter(entity => {
            return entity.type === "arcadiandream:bubble_bullet" &&
                   // 计算三维距离是否在接触范围内
                   Math.abs(entity.x - player.x) <= contactRange &&
                   Math.abs(entity.y - player.y) <= contactRange &&
                   Math.abs(entity.z - player.z) <= contactRange;
        }).length > 0) {
            event.server.getEntities().filter(entity => {
            return entity.type === "arcadiandream:bubble_bullet" &&
                   // 计算三维距离是否在接触范围内
                   Math.abs(entity.x - player.x) <= contactRange &&
                   Math.abs(entity.y - player.y) <= contactRange &&
                   Math.abs(entity.z - player.z) <= contactRange;
        }).forEach(entity => {
                // 移除实体
                entity.discard();
                
                // 提醒玩家
                player.tell("§a[飞行试炼] §f你通过了一个检查点！");
                // 可选：播放音效
                player.playSound("minecraft:entity.experience_orb.pickup", 1.0, 1.0);
            });
        }
    }
});
// 监听玩家每 tick 事件
PlayerEvents.tick(event => {
    const player = event.player; // 获取当前玩家
    const contactRange = 5; // 接触范围（格子距离）

    // 检查玩家是否拥有"fly_trial_started"tag
    if (player.tags.contains("fly_trial_started")&&player.isFallFlying()&&Math.abs(player.doABarrelRoll$getRoll()>0)) {
        // 查找玩家附近的block_display实体
        event.server.getEntities().filter(entity => {
            return entity.type === "arcadiandream:amulet_bullet" &&
                   // 计算三维距离是否在接触范围内
                   Math.abs(entity.x - player.x) <= contactRange &&
                   Math.abs(entity.y - player.y) <= contactRange &&
                   Math.abs(entity.z - player.z) <= contactRange;
        });

        // 如果找到了block_display实体
        if (event.server.getEntities().filter(entity => {
            return entity.type === "arcadiandream:amulet_bullet" &&
                   // 计算三维距离是否在接触范围内
                   Math.abs(entity.x - player.x) <= contactRange &&
                   Math.abs(entity.y - player.y) <= contactRange &&
                   Math.abs(entity.z - player.z) <= contactRange;
        }).length > 0) {
            event.server.getEntities().filter(entity => {
            return entity.type === "arcadiandream:amulet_bullet" &&
                   // 计算三维距离是否在接触范围内
                   Math.abs(entity.x - player.x) <= contactRange &&
                   Math.abs(entity.y - player.y) <= contactRange &&
                   Math.abs(entity.z - player.z) <= contactRange;
        }).forEach(entity => {
                // 移除实体
                entity.discard();
                
                // 提醒玩家
                player.tell("§a[飞行试炼] §f你通过了一个桶滚检查点！");
                // 可选：播放音效
                player.playSound("minecraft:entity.experience_orb.pickup", 1.0, 1.0);
            });
        }
    }
});
