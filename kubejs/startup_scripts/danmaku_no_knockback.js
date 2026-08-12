let DanmakuNoKnockbackDamageTypes = null;

try {
    DanmakuNoKnockbackDamageTypes = Java.loadClass('dev.xkmc.youkaishomecoming.init.data.YHDamageTypes');
} catch (error) {
    console.log(`[YH STG] YHDamageTypes not available, danmaku knockback suppression disabled: ${error}`);
}

const DANMAKU_NO_KNOCKBACK_KEY = 'stg_danmaku_no_knockback_ticks';

function isDanmakuDamageSource(source) {
    if (!DanmakuNoKnockbackDamageTypes || !source) return false;

    try {
        return source.is(DanmakuNoKnockbackDamageTypes.DANMAKU_TYPE);
    } catch (error) {
        return false;
    }
}

function entityGameTime(entity) {
    try { return entity.level().getGameTime(); } catch (e) {}
    try { return entity.level.getGameTime(); } catch (e) {}
    try { return entity.getLevel().getGameTime(); } catch (e) {}
    return 0;
}

function markDanmakuNoKnockback(entity) {
    if (!entity) return;

    try {
        entity.getPersistentData().putLong(DANMAKU_NO_KNOCKBACK_KEY, entityGameTime(entity) + 2);
    } catch (error) {
        // Some nonstandard entities may not expose persistent data cleanly to KubeJS.
    }
}

function hasDanmakuNoKnockbackMark(entity) {
    if (!entity) return false;

    try {
        return entity.getPersistentData().getLong(DANMAKU_NO_KNOCKBACK_KEY) > entityGameTime(entity);
    } catch (error) {
        return false;
    }
}

ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingHurtEvent', event => {
    if (isDanmakuDamageSource(event.getSource())) {
        markDanmakuNoKnockback(event.getEntity());
    }
});

ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingAttackEvent', event => {
    if (isDanmakuDamageSource(event.getSource())) {
        markDanmakuNoKnockback(event.getEntity());
    }
});

ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingKnockBackEvent', event => {
    if (hasDanmakuNoKnockbackMark(event.getEntity())) {
        event.setCanceled(true);
        try { event.getEntity().getPersistentData().remove(DANMAKU_NO_KNOCKBACK_KEY); } catch (e) {}
    }
});
