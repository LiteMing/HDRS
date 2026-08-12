// 飞行机制 - 来自 Fly-hitbot-drift.js
// 处理飞行时的防漂移设置

// 监听玩家每刻事件
PlayerEvents.tick(event => {
    const { player } = event;

    // 飞行时启用防漂移
    if (player.abilities.flying) {
        if (!player.persistentData.getBoolean("antidrift")) {
            player.persistentData.putBoolean("antidrift", true);
            // 设置防漂移时间为2 tick（用玩家名而非 @p）
            Utils.server.runCommandSilent(`execute as ${player.username} run anticreativedrift config set driftDiminishTicks 2`);
        }
    } else {
        // 不飞行时恢复默认设置
        if (player.persistentData.getBoolean("antidrift")) {
            player.persistentData.putBoolean("antidrift", false);
            // 恢复防漂移时间为9999 tick
            Utils.server.runCommandSilent(`execute as ${player.username} run anticreativedrift config set driftDiminishTicks 9999`);
        }
    }
});
