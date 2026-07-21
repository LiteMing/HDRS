let BombSpellYHStgApi = null;
let BombSpellCuriosApi = null;

try {
    BombSpellYHStgApi = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgApi');
} catch (error) {
    console.log(`[YH STG] YHStgApi not available, skipping bomb spellcards: ${error}`);
}

try {
    BombSpellCuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
} catch (error) {
    console.log(`[YH STG] CuriosApi not available, skipping bomb spellcards: ${error}`);
}

const BOMB_SPELL_LAST_BOMB_KEY = 'stg_bomb_spell_last_bomb';
const BOMB_SPELL_COOLDOWN_KEY = 'stg_bomb_spell_cooldown';
const BOMB_SPELL_SKIP_NEXT_KEY = 'stg_bomb_spell_skip_next';
const BOMB_SPELL_SLOT = 'spellcard';
const BOMB_SPELL_COOLDOWN_TICKS = 40;
const BOMB_SPELL_DYNAMIC_ITEM = 'youkaishomecoming:dynamic_spell';
const BOMB_SPELL_AD_ERASE_RANGE = 50;
const BOMB_SPELL_AD_BULLET_TYPES = [
    'arcadiandream:circle_bullet',
    'arcadiandream:bubble_bullet',
    'arcadiandream:amulet_bullet',
    'arcadiandream:star_bullet',
    'arcadiandream:kunai_bullet',
    'arcadiandream:pellet_bullet'
];

function resetBombSpellState(player) {
    player.persistentData.remove(BOMB_SPELL_LAST_BOMB_KEY);
    player.persistentData.remove(BOMB_SPELL_COOLDOWN_KEY);
    player.persistentData.remove(BOMB_SPELL_SKIP_NEXT_KEY);
}

function getSpellcardStack(player) {
    const curiosHandler = BombSpellCuriosApi.getCuriosHelper()
        .getCuriosHandler(player)
        .resolve().orElse(null);
    if (!curiosHandler) return null;

    const spellcardHandler = curiosHandler.getCurios().get(BOMB_SPELL_SLOT);
    if (!spellcardHandler) return null;

    const spellcardStack = spellcardHandler.getStacks().getStackInSlot(0);
    return spellcardStack.isEmpty() ? null : spellcardStack;
}

function getBombSpellDynamicDurationCooldown(stack) {
    const nbt = stack.getNbt();
    if (!nbt) return 0;

    if (typeof nbt.contains === 'function' && typeof nbt.getInt === 'function') {
        return nbt.contains('duration') ? Math.max(0, nbt.getInt('duration')) : 0;
    }

    const duration = Number(nbt.duration);
    return Number.isFinite(duration) ? Math.max(0, Math.floor(duration)) : 0;
}

function castBombSpellRespectingDynamicDuration(stack, player) {
    const spellItem = stack.getItem();
    const cooldowns = player.getCooldowns();
    if (cooldowns.isOnCooldown(spellItem)) return false;

    if (String(stack.id) !== BOMB_SPELL_DYNAMIC_ITEM) {
        return spellItem.castSpell(stack, player, false, true);
    }

    const cooldown = getBombSpellDynamicDurationCooldown(stack);
    const cast = spellItem.castSpell(stack, player, false, false);
    if (cast && cooldown > 0) {
        cooldowns.addCooldown(spellItem, cooldown);
    }
    return cast;
}

function castBombSpellcard(player, bombSpent) {
    const spellcardStack = getSpellcardStack(player);
    if (!spellcardStack) return false;

    let cast = false;
    try {
        cast = castBombSpellRespectingDynamicDuration(spellcardStack, player);
    } catch (error) {
        console.log(`[YH STG] Failed to cast spellcard from ${BOMB_SPELL_SLOT} slot for ${player.name.getString()}: ${error}`);
        return false;
    }

    if (!cast) return false;

    player.runCommandSilent(`title @s actionbar {"text":"消耗${bombSpent} BOMB释放符卡！","color":"gold"}`);
    player.runCommandSilent('playsound touhou:spellcard master @s ~ ~ ~ 0.2 1.0 0.3');
    return true;
}

function playManualBombSound(player) {
    player.runCommandSilent('playsound arcadiandream:item.bomb_item.use master @s ~ ~ ~ 0.6 1.0 0.3');
}

function isAdBulletType(type) {
    return BOMB_SPELL_AD_BULLET_TYPES.indexOf(String(type)) >= 0;
}

function isWithinAdEraseRange(player, entity) {
    if (entity.level.dimension !== player.level.dimension) return false;

    const dx = entity.x - player.x;
    const dy = entity.y - player.y;
    const dz = entity.z - player.z;
    return dx * dx + dy * dy + dz * dz <= BOMB_SPELL_AD_ERASE_RANGE * BOMB_SPELL_AD_ERASE_RANGE;
}

function eraseAdDanmakuByCommand(player) {
    BOMB_SPELL_AD_BULLET_TYPES.forEach(type => {
        player.runCommandSilent(`execute at @s run kill @e[type=${type},distance=..${BOMB_SPELL_AD_ERASE_RANGE}]`);
    });
}

function eraseAdDanmaku(player) {
    try {
        Utils.server.getEntities()
            .filter(entity => isAdBulletType(entity.type) && isWithinAdEraseRange(player, entity))
            .forEach(entity => entity.discard());
    } catch (error) {
        eraseAdDanmakuByCommand(player);
    }
}

NetworkEvents.dataReceived("global.bombSpellcardKey.press", event => {
    const { player } = event;
    if (!BombSpellYHStgApi || !BombSpellCuriosApi) return;

    const cooldown = player.persistentData.getInt(BOMB_SPELL_COOLDOWN_KEY);
    if (cooldown > 0) {
        player.runCommandSilent(`title @s actionbar {"text":"符卡冷却中！","color":"yellow"}`);
        return;
    }

    const spellcardStack = getSpellcardStack(player);
    if (spellcardStack && player.getCooldowns().isOnCooldown(spellcardStack.getItem())) {
        player.runCommandSilent(`title @s actionbar {"text":"符卡冷却中！","color":"yellow"}`);
        return;
    }

    const lastBomb = BombSpellYHStgApi.getBomb(player);
    if (!BombSpellYHStgApi.tryManualBomb(player)) {
        player.runCommandSilent(`title @s actionbar {"text":"BOMB不足，无法释放符卡！","color":"red"}`);
        return;
    }
    player.persistentData.putInt(BOMB_SPELL_COOLDOWN_KEY, BOMB_SPELL_COOLDOWN_TICKS);
    playManualBombSound(player);
    eraseAdDanmaku(player);

    const currentBomb = BombSpellYHStgApi.getBomb(player);
    const bombSpent = Math.max(1, lastBomb - currentBomb);
    player.persistentData.putInt(BOMB_SPELL_LAST_BOMB_KEY, currentBomb);
    player.persistentData.putBoolean(BOMB_SPELL_SKIP_NEXT_KEY, true);

    castBombSpellcard(player, bombSpent);
});

PlayerEvents.loggedIn(event => {
    resetBombSpellState(event.player);
});

PlayerEvents.respawned(event => {
    resetBombSpellState(event.player);
});

ServerEvents.tick(event => {
    if (!BombSpellYHStgApi || !BombSpellCuriosApi) return;

    event.server.players.forEach(player => {
        const cooldown = player.persistentData.getInt(BOMB_SPELL_COOLDOWN_KEY);
        if (cooldown > 0) {
            player.persistentData.putInt(BOMB_SPELL_COOLDOWN_KEY, cooldown - 1);
        }

        const currentBomb = BombSpellYHStgApi.getBomb(player);
        if (!player.persistentData.contains(BOMB_SPELL_LAST_BOMB_KEY)) {
            player.persistentData.putInt(BOMB_SPELL_LAST_BOMB_KEY, currentBomb);
            return;
        }

        const lastBomb = player.persistentData.getInt(BOMB_SPELL_LAST_BOMB_KEY);
        player.persistentData.putInt(BOMB_SPELL_LAST_BOMB_KEY, currentBomb);
        if (player.persistentData.getBoolean(BOMB_SPELL_SKIP_NEXT_KEY)) {
            player.persistentData.putBoolean(BOMB_SPELL_SKIP_NEXT_KEY, false);
            return;
        }
        if (currentBomb >= lastBomb) return;
        if (cooldown > 0) return;

        const bombSpent = lastBomb - currentBomb;
        if (castBombSpellcard(player, bombSpent)) {
            player.persistentData.putInt(BOMB_SPELL_COOLDOWN_KEY, BOMB_SPELL_COOLDOWN_TICKS);
        }
    });
});
