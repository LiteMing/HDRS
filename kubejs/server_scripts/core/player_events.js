// 玩家事件处理 - 合并了 debug_respawn_tag.js 和 manbaout.js
// 处理玩家重生和死亡相关事件

// 玩家重生事件
PlayerEvents.respawned(event => {
    // 恢复飞行状态并清理标签
    Utils.server.runCommandSilent("/fly @p[tag=fly]");
    Utils.server.runCommandSilent("/tag @p remove fly");
    Utils.server.runCommandSilent("/tag @p add unfly");
});

// 实体死亡事件
EntityEvents.death(event => {
    // 玩家死亡处理
    if (event.entity.isPlayer()) {
        const player = event.entity;
        
        // 清除当前 STG 关卡相关标签
        Utils.server.runCommandSilent(`/tag @p remove instage`);
        
        // 播放失败音效
        Utils.server.runCommandSilent(`/playsound youkaishomecoming:miss player @a ${player.x} ${player.y} ${player.z}`);
    }
    
    // Boss死亡音效
    if (event.entity.type === "youkaishomecoming:kochiya_sanae" || 
        event.entity.type === 'youkaishomecoming:youkai' || 
        event.entity.type === 'youkaishomecoming:yukari') {
        const entity = event.entity;
        Utils.server.runCommandSilent(`/playsound touhou:se_enep01 player @a ${entity.x} ${entity.y} ${entity.z} 0.6`);
    }
});
