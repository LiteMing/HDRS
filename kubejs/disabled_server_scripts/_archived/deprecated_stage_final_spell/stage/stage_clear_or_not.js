// 监听玩家每 tick 事件
PlayerEvents.tick(event => {
    const player = event.player; // 获取当前玩家
    const rangeX = 26; // X轴范围
    const rangeY = 99;  // Y轴范围
    const rangeZ = 15; // Z轴范围

    if (player.tags.contains("instage1") && event.server.getEntities().filter(entity => {
        // 排除条件
        return entity.type.startsWith("youkaishomecoming")
            &&
            // 以玩家当前位置为中心的AABB范围检查
            Math.abs(entity.x - player.x) <= rangeX &&
            Math.abs(entity.y - player.y) <= rangeY &&
            Math.abs(player.z - entity.z) <= rangeZ;

    }).length > 0) {
        event.player.tags.remove("clear")
    } else {
        event.player.tags.add("clear")
    }
    if (player.level.dimension == "homecomingdream:dream") {
        event.server.getEntities().filter(entity => {
            // 排除条件
            return entity.type.startsWith("youkaishomecoming")
                &&
                // 以玩家当前位置为中心的AABB范围检查
                Math.abs(entity.x - player.x) <= rangeX &&
                Math.abs(entity.y - player.y) <= rangeY &&
                Math.abs(player.z - entity.z) <= 32 || entity.type == ("minecraft:item") || entity.type == ("minecraft:experience_orb");

        }).forEach(entity => {
            entity.tags.add("instage");
        })
        event.server.getEntities().filter(entity => {
            // 条件
            return entity.tags.contains("instage") &&
                Math.abs(player.z - entity.z) > 32;
        }).forEach(entity => {
            entity.discard()
        })

    }
        const borderCenterZ = event.player.level.getWorldBorder().getCenterZ();
        const distanceZ =  Math.abs(player.z - borderCenterZ);
        const distanceZ1 =  player.z - borderCenterZ;
        if (distanceZ < 32&&distanceZ1>4&&player.level.dimension=="homecomingdream:dream") {
            event.server.getEntities().filter(entity => {
                // 条件
                return entity.tags.contains("instage") && entity.type == ("minecraft:item") || entity.type == ("minecraft:experience_orb")

            }).forEach(entity => {
                entity.setMotion(-(entity.x - player.x) / 1, (player.z - entity.z) / 1, (entity.y - player.y) / 1)

            })
        }
})
