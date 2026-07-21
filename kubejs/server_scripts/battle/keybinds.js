// 按键绑定处理 - 合并了 Rollfly-booster-keybind.js 和 Spellcard-keybind.js
// 处理各种自定义按键功能

// 加载 Curios API
const CuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
const ClientboundSetEntityMotionPacket = Java.loadClass('net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket');

const BOOSTER_SLOT = "booster";
const DYNAMIC_SPELL_ITEM = "youkaishomecoming:dynamic_spell";
const BOOSTER_DATA = {
    "kubejs:booster_standard": { constantVelocity: 0.1, interpolatingVelocity: 1.5, frictionFactor: 0.5 },
    "kubejs:booster_fast": { constantVelocity: 0.2, interpolatingVelocity: 2.5, frictionFactor: 0.6 },
    "kubejs:booster_slow": { constantVelocity: 0.1, interpolatingVelocity: 0.9, frictionFactor: 0.4 }
};

function getCuriosHandler(player) {
    try {
        return CuriosApi.getCuriosHelper()
            .getCuriosHandler(player)
            .resolve().orElse(null);
    } catch (error) {
        return null;
    }
}

function getBoosterHandler(player) {
    const curiosHandler = getCuriosHandler(player);
    if (!curiosHandler) return null;
    return curiosHandler.getCurios().get(BOOSTER_SLOT);
}

function getBoosterStack(player) {
    const boosterHandler = getBoosterHandler(player);
    if (!boosterHandler) return null;

    const stack = boosterHandler.getStacks().getStackInSlot(0);
    return stack.isEmpty() ? null : stack;
}

function setBoosterStack(player, stack) {
    const boosterHandler = getBoosterHandler(player);
    if (!boosterHandler) return;
    boosterHandler.getStacks().setStackInSlot(0, stack);
}

function getBoosterData(stack) {
    return BOOSTER_DATA[String(stack.id)] || null;
}

function isBoosterActive(stack) {
    const nbt = stack.getNbt();
    return !!nbt && nbt.Active === 1;
}

function setBoosterActive(player, stack, active) {
    const nbt = stack.getNbt() || {};
    nbt.Active = active ? 1 : 0;
    stack.setNbt(nbt);
    setBoosterStack(player, stack);
    player.persistentData.inboost = active ? 1 : 0;
}

function applyBoosterVelocity(player, data) {
    const look = player.getLookAngle();
    const velocity = player.getDeltaMovement();
    const driftFactor = 1.0 - data.frictionFactor;
    const push = data.constantVelocity + data.interpolatingVelocity * data.frictionFactor;
    const nextVelocity = velocity.scale(driftFactor).add(look.scale(push));

    player.setDeltaMovement(nextVelocity);
    player.hasImpulse = true;
    player.hurtMarked = true;
    syncPlayerVelocity(player);
}

function syncPlayerVelocity(player) {
    try {
        if (player.connection) {
            player.connection.send(new ClientboundSetEntityMotionPacket(player));
        }
    } catch (error) {
        // hasImpulse/hurtMarked are enough as a fallback; the packet only fixes client-side latency.
    }
}

function getDynamicSpellDurationCooldown(stack) {
    const nbt = stack.getNbt();
    if (!nbt) return 0;

    if (typeof nbt.contains === "function" && typeof nbt.getInt === "function") {
        return nbt.contains("duration") ? Math.max(0, nbt.getInt("duration")) : 0;
    }

    const duration = Number(nbt.duration);
    return Number.isFinite(duration) ? Math.max(0, Math.floor(duration)) : 0;
}

function castSpellRespectingDynamicDuration(stack, player, consume) {
    const item = stack.getItem();
    const cooldowns = player.getCooldowns();
    if (cooldowns.isOnCooldown(item)) return false;

    if (String(stack.id) !== DYNAMIC_SPELL_ITEM) {
        return item.castSpell(stack, player, consume, true);
    }

    const cooldown = getDynamicSpellDurationCooldown(stack);
    const cast = item.castSpell(stack, player, consume, false);
    if (cast && cooldown > 0) {
        cooldowns.addCooldown(item, cooldown);
    }
    return cast;
}

// Booster 按键处理
NetworkEvents.dataReceived("global.boosterKey.press", (event) => {
    const { server, player, level } = event;

    // Booster 功能
    const boosterHandler = getBoosterHandler(player);
    if (!boosterHandler) {
        player.runCommandSilent(`title @s actionbar {"text":"未找到 Booster 栏位！","color":"red"}`);
        return;
    }

    const boosterStack = getBoosterStack(player);
    if (!boosterStack) {
        player.runCommandSilent(`title @s actionbar {"text":"Booster 栏位中没有物品！","color":"red"}`);
        return;
    }

    const boosterData = getBoosterData(boosterStack);
    if (!boosterData) {
        player.runCommandSilent(`title @s actionbar {"text":"该物品不是可用推进器！","color":"red"}`);
        return;
    }

    if (isBoosterActive(boosterStack)) {
        setBoosterActive(player, boosterStack, false);
        player.runCommandSilent(`title @s actionbar {"text":"Booster 已停用！","color":"yellow"}`);
        return;
    }

    if (!player.isFallFlying()) {
        if (player.onGround()) {
            player.runCommandSilent(`title @s actionbar {"text":"进入滑翔状态以启用Booster","color":"green"}`);
            return;
        }
        player.abilities.mayfly = false;
        player.abilities.flying = false;
        player.startFallFlying();
    }

    setBoosterActive(player, boosterStack, true);
    player.runCommandSilent('playsound minecraft:item.firecharge.use master @s ~ ~ ~ 0.5 1.5 1');
    player.runCommandSilent(`title @s actionbar {"text":"Booster 已激活！","color":"green"}`);
});

// 符卡按键处理
NetworkEvents.dataReceived("global.spellcardKey.press", (event) => {
    const { player } = event;

    const curiosHandler = CuriosApi.getCuriosHelper()
        .getCuriosHandler(player)
        .resolve().orElse(null);
    if (!curiosHandler) {
        console.log("无法获取 Curios 处理器！");
        return;
    }

    const spellcardHandler = curiosHandler.getCurios().get("danmaku");
    if (!spellcardHandler) {
        Utils.server.runCommandSilent(`execute as ${player.uuid} run title @s actionbar {"text":"未找到 非符 栏位！","color":"red"}`);
        return;
    }

    const spellcardStack = spellcardHandler.getStacks().getStackInSlot(0);
    if (spellcardStack.isEmpty()) {
        Utils.server.runCommandSilent(`execute as ${player.uuid} run title @s actionbar {"text":"非符 栏位中没有物品！","color":"red"}`);
        return;
    }

    const isSpellActive = player.persistentData.getBoolean("spell_active");

    if (!isSpellActive && player.getHealth() > player.getMaxHealth() * 0.5) {
        player.persistentData.putBoolean("spell_active", true);
        Utils.server.runCommandSilent("execute as @p run playsound touhou:spellcard master @a ~ ~ ~ 0.2 1.5 0.3");
        Utils.server.runCommandSilent(`execute as ${player.uuid} run title @s actionbar {"text":"非符弹幕连发已开启！","color":"green"}`);
    } else {
        player.persistentData.putBoolean("spell_active", false);
        Utils.server.runCommandSilent(`execute as ${player.uuid} run title @s actionbar {"text":"非符弹幕连发已关闭！","color":"yellow"}`);
    }
});

// Booster 持续推进
ServerEvents.tick(event => {
    event.server.players.forEach(player => {
        const boosterStack = getBoosterStack(player);
        if (!boosterStack || !isBoosterActive(boosterStack)) return;

        const boosterData = getBoosterData(boosterStack);
        if (!boosterData) {
            setBoosterActive(player, boosterStack, false);
            return;
        }

        if (!player.isFallFlying()) {
            setBoosterActive(player, boosterStack, false);
            return;
        }

        applyBoosterVelocity(player, boosterData);
    });
});

// 符卡自动发射
ServerEvents.tick(event => {
    const { server } = event;

    server.players.forEach(player => {
        const isSpellActive = player.persistentData.getBoolean("spell_active");
        if (!isSpellActive) return;

        const curiosHandler = CuriosApi.getCuriosHelper()
            .getCuriosHandler(player)
            .resolve().orElse(null);
        if (!curiosHandler) return;

        const spellcardHandler = curiosHandler.getCurios().get("danmaku");
        if (!spellcardHandler) return;

        const spellcardStack = spellcardHandler.getStacks().getStackInSlot(0);
        if (spellcardStack.isEmpty()) return;

        const item = spellcardStack.getItem();
        const cooldowns = player.getCooldowns();
        
        if (!cooldowns.isOnCooldown(item)) {
            const lastCastTime = player.persistentData.getLong("last_spellcast_time") || 0;
            const currentTime = server.getTickCount();

            // 处理时间异常
            if (lastCastTime > currentTime) {
                player.persistentData.putLong("last_spellcast_time", currentTime);
                return;
            }

            const timeDiff = currentTime - lastCastTime;
            if (timeDiff >= 10 && player.getHealth() > player.getMaxHealth() * 0.5) {
                if (castSpellRespectingDynamicDuration(spellcardStack, player, false)) {
                    if (player.experienceLevel > 1) {
                        player.setXpLevel(player.experienceLevel -= 1);
                        player.persistentData.putLong("last_spellcast_time", currentTime);
                        Utils.server.runCommandSilent(`execute as ${player.uuid} run title @s actionbar {"text":"非符弹幕发射中...","color":"aqua"}`);
                    } else if (player.getHealth() <= player.getMaxHealth() * 0.5) {
                        player.persistentData.putBoolean("spell_active", false);
                        Utils.server.runCommandSilent(`execute as ${player.uuid} run title @s actionbar {"text":"缺少经验，非符弹幕连发已关闭！","color":"yellow"}`);
                    }
                }
            }
        }
    });
});
