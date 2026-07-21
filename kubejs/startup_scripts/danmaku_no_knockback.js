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

function markDanmakuNoKnockback(entity) {
    if (!entity) return;

    try {
        entity.getPersistentData().putInt(DANMAKU_NO_KNOCKBACK_KEY, 2);
    } catch (error) {
        // Some nonstandard entities may not expose persistent data cleanly to KubeJS.
    }
}

function hasDanmakuNoKnockbackMark(entity) {
    if (!entity) return false;

    try {
        return entity.getPersistentData().getInt(DANMAKU_NO_KNOCKBACK_KEY) > 0;
    } catch (error) {
        return false;
    }
}

function tickDanmakuNoKnockbackMark(entity) {
    if (!entity) return;

    try {
        const data = entity.getPersistentData();
        const ticks = data.getInt(DANMAKU_NO_KNOCKBACK_KEY);
        if (ticks > 1) {
            data.putInt(DANMAKU_NO_KNOCKBACK_KEY, ticks - 1);
        } else if (ticks > 0) {
            data.remove(DANMAKU_NO_KNOCKBACK_KEY);
        }
    } catch (error) {
        // Keep this defensive: knockback suppression should never break entity ticks.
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
    }
});

ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingEvent$LivingTickEvent', event => {
    tickDanmakuNoKnockbackMark(event.getEntity());
});
