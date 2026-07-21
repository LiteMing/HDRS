// 在更早的阶段拦截伤害
ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingAttackEvent', event => {
    const { entity, source } = event;
    if (entity.isPlayer() && entity.tags.contains('instage') && source.getType() == "flyIntoWall") {
        event.setCanceled(true);
        // 重置玩家的受伤状态
        entity.hurtTime = 0;
        entity.hurtDuration = 0;
        entity.hurtDir = 0;
    }
});
