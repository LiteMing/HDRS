let PlayerDamageTypeTags = null;

try {
    PlayerDamageTypeTags = Java.loadClass('net.minecraft.tags.DamageTypeTags');
} catch (error) {
    console.log(`[YH STG] DamageTypeTags unavailable, player damage cooldown protection disabled: ${error}`);
}

function sourceBypassesCooldown(source) {
    if (!PlayerDamageTypeTags || !source) return false;

    try {
        return source.is(PlayerDamageTypeTags.BYPASSES_COOLDOWN);
    } catch (error) {
        return false;
    }
}

function hasPlayerDamageCooldown(entity) {
    if (!entity) return false;

    try {
        if (entity.invulnerableTime !== undefined && entity.invulnerableTime !== null) {
            return Number(entity.invulnerableTime) > 10;
        }
    } catch (error) {
        // Fall back to the hurt animation timer if the mapped field is unavailable.
    }

    try {
        return Number(entity.hurtTime) > 0;
    } catch (error) {
        return false;
    }
}

ForgeEvents.onEvent('net.minecraftforge.event.entity.living.LivingAttackEvent', event => {
    const entity = event.getEntity();
    const source = event.getSource();

    if (!entity || !entity.isPlayer()) return;
    if (!sourceBypassesCooldown(source)) return;

    if (hasPlayerDamageCooldown(entity)) {
        event.setCanceled(true);
    }
});
