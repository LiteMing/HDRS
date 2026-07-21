ItemEvents.rightClicked(event => {
    const { player, item } = event;

    // 检查玩家右键点击的物品是否是我们自定义的物品
    if (item.id === 'kubejs:touhou_cirno_portal') {
        // 检查玩家是否在主世界
        if (player.level.dimension === 'minecraft:overworld') {
            // 记录玩家在主世界的位置到persistentData
            player.persistentData.putString('overworldPos', `${player.x},${player.y},${player.z}`);
            
            const netherX = 216;
            const netherY = 163;
            const netherZ = 197;
            // 将玩家传送到关卡
            Utils.server.runCommandSilent(`/execute in homecomingdream:stage run teleport @p ${netherX} ${netherY} ${netherZ}`);
            Utils.server.runCommandSilent("/execute in homecomingdream:stage run place template touhou:platform 216 161 197");
            // 消耗物品
            item.count--;
            // 发送提示消息
            player.tell('你已被传送到关卡！');
            Utils.server.runCommandSilent("/execute in homecomingdream:stage run spawnpieces touhou:level1 200 155 200");
            Utils.server.runCommandSilent("/gamemode adventure @p");
            player.tell('已加载关卡！');
        } else {
            player.tell('你只能从主世界使用这个物品！');
        }
    }

    if (item.id === 'kubejs:touhou_sangetsusei_portal') {
        if (player.level.dimension === 'minecraft:overworld') {
            // 记录玩家在主世界的位置到persistentData
            player.persistentData.putString('overworldPos', `${player.x},${player.y},${player.z}`);
            
            item.count--;
            const netherX = 111;
            const netherY = 136;
            const netherZ = 692;
            Utils.server.runCommandSilent(`/execute in homecomingdream:stage run teleport @p ${netherX} ${netherY} ${netherZ}`);
            Utils.server.runCommandSilent("/execute in homecomingdream:stage run place template touhou:platform 111 133 692");
            player.tell('你已被传送到关卡！');
            Utils.server.runCommandSilent("/execute in homecomingdream:stage run spawnpieces touhou:level2 0 125 500");
            Utils.server.runCommandSilent("/gamemode adventure @p");
            player.tell('已加载关卡！');
        } else {
            player.tell('你只能从主世界使用这个物品！');
        }
    }

    if (item.id === 'kubejs:dreamworld_key') {
        if (player.level.dimension === 'minecraft:overworld'&&player.getEffect("youkaishomecoming:youkaified")) {

            // 记录玩家在主世界的位置到persistentData
            player.persistentData.putString('overworldPos', `${player.x},${player.y},${player.z}`);
            
            item.count--;
            Utils.server.runCommandSilent(`/execute in homecomingdream:dream run teleport @p 0 68 -130`);

            player.tell('你已被传送到关卡！');

        } else {
            player.tell('你只能从主世界妖怪化效果下使用这个物品！');
        }
    }

    // 返回主世界逻辑
    if (item.id === 'kubejs:touhou_return_to_overworld') {
        if (player.level.dimension !== 'minecraft:overworld') {
            player.tags.remove("instage1")
            // 从persistentData读取坐标
            const posStr = player.persistentData.getString('overworldPos');
            if (posStr) {
                const [x, y, z] = posStr.split(',').map(Number);
                Utils.server.runCommandSilent(`/execute in minecraft:overworld run teleport @p ${x} ${y} ${z}`);
                item.count--;
                player.tell('你已回到主世界！');
                
            } else {
                player.tell('找不到返回坐标！');
            }
        } else {
            player.tell('你只能从关卡使用这个物品！');
        }
    }
});
