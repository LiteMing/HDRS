// 存储玩家初始位置（全局变量）
const lockedPositions = new Map();

PlayerEvents.tick(event => {
    const player = event.player;
    const playerId = String(player.profile.id); // 使用UUID作为唯一标识
    const currentPos = { x: player.x, y: player.y, z: player.z };

    // 如果玩家有 indialogue 标签，但位置未被记录 → 记录初始位置
    if (player.tags.contains("indialogue") && player.tags.contains("instage")&&!lockedPositions.has(playerId)) {
        lockedPositions.set(playerId, {
            x: player.x,
            y: player.y,
            z: player.z,
            dimension: player.level.dimension
        });
    }

    // 如果玩家在锁定列表中
    if (lockedPositions.has(playerId)) {
        const pos = lockedPositions.get(playerId);
        
        // 计算与记录位置的距离
        const distance = Math.sqrt(
            Math.pow(currentPos.x - pos.x, 2) +
            Math.pow(currentPos.y - pos.y, 2) +
            Math.pow(currentPos.z - pos.z, 2)
        );

        // 如果距离超过1格或者跨维度
        if (distance > 1 || player.level.dimension !== pos.dimension) {
            // 检查是否跨维度
            if (player.level.dimension !== pos.dimension) {
                player.teleportTo(pos.dimension, pos.x, pos.y, pos.z);
            } else {
                player.setPosition(pos.x, pos.y, pos.z);
            }
        }

        // 完全禁止移动（防止微小偏移）
        player.setMotion(0, 0, 0);
    }

    // 如果玩家没有 indialogue 标签，但位置被记录 → 清除记录
    if (!player.tags.contains("indialogue") && lockedPositions.has(playerId)) {
        lockedPositions.delete(playerId);
        Utils.server.runCommandSilent("/setTickrate @e[type=youkaishomecoming:kirisame_marisa,limit=1] 20")
    }
});


// 监听玩家右键点击事件（物品使用）
ItemEvents.rightClicked(event => {
    const player = event.player;
    
    // 如果玩家有对话标签，取消物品使用
    if (player.tags.contains("indialogue")) {
        event.cancel();
    }
});

// 监听玩家左键点击事件（攻击/破坏方块）
ItemEvents.firstLeftClicked(event => {
    const player = event.player;
    if (player.tags.contains("indialogue")) {
        event.cancel();
    }
});
//阻止方块破坏
BlockEvents.broken(event => {
    const player = event.player;

    if (player.tags.contains("indialogue")) {
        event.cancel();
    }
});
//阻止方块放置
BlockEvents.placed(event => {
    const player = event.player;
    if (player.tags.contains("indialogue")) {
        event.cancel();
    }
});

