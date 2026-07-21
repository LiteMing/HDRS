// 定义世界边界的大小
const BORDER_SIZE = 32;

// 监听玩家每 tick 事件
PlayerEvents.tick(event => {
    const player = event.player;
    const world = player.level;
    const playerX = player.x;
    const playerZ = player.z;



    // 检查玩家是否具有 "instage" 标签
    if (player.tags.contains("instage1")||player.tags.contains("instage")) {
        player.getAttribute('forge:entity_gravity').setBaseValue(0.02)//低重力
        // 强制滑翔？
        //if(!player.isFallFlying()) {player.abilities.mayfly = false; player.abilities.flying = false; event.player.startFallFlying();}
        // 如果玩家刚获得标签，初始化边界中心
        if (!player.persistentData.contains("borderInitialized")) {
            // 将边界中心设置为玩家当前位置的 X 坐标和 Z 坐标
            player.runCommandSilent(`/worldborder center ${playerX} ${playerZ}`);
            player.runCommandSilent(`/worldborder set ${BORDER_SIZE}`);

            // 将初始 X 坐标存储在 persistentData 中
            player.persistentData.putDouble("initialBorderX", playerX);

            // 标记边界已初始化
            player.persistentData.putBoolean("borderInitialized", true);
        }
    // 获取当前世界边界的中心
    const borderCenterX = world.getWorldBorder().getCenterX();
    const borderCenterZ = world.getWorldBorder().getCenterZ();
        // 获取初始 X 坐标
        const initialBorderX = player.persistentData.getDouble("initialBorderX");

        // 计算玩家与边界中心的距离（仅 Z 轴）
        const distanceZ = playerZ - borderCenterZ;

        // 如果玩家接近边界边缘（距离边缘小于 20 格）
        if (distanceZ > -10 &&player.tags.contains("clear")) {
            // 计算新的边界中心（保持 X 坐标不变，仅更新 Z 坐标）
            const newCenterX = initialBorderX; // 使用初始 X 坐标


            // 移动世界边界
            player.runCommandSilent(`/worldborder center ${newCenterX} ${borderCenterZ+1}`);
            player.runCommandSilent(`/worldborder set ${BORDER_SIZE}`);
}
    } else {
        // 如果玩家没有 "instage" 标签，检查是否需要恢复边界
        if (player.persistentData.contains("borderInitialized")) {
            player.getAttribute('forge:entity_gravity').setBaseValue(0.08)//恢复重力
            // 恢复世界边界到默认大小
            player.runCommandSilent(`/worldborder center 0 0`);
            player.runCommandSilent(`/worldborder set 29999984`); // Minecraft 默认世界边界大小

            // 清除所有相关数据
            player.persistentData.remove("borderInitialized");
            player.persistentData.remove("initialBorderX");
        }
    }
});

