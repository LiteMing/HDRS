// Booster 按键与持续推进处理。

// 加载 Curios API
const CuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
const ClientboundSetEntityMotionPacket = Java.loadClass('net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket');

const BOOSTER_SLOT = "booster";
const BOOSTER_DATA = {
    "kubejs:booster_standard": { constantVelocity: 0.1, interpolatingVelocity: 1.5, frictionFactor: 0.5 },
    "kubejs:booster_fast": { constantVelocity: 0.2, interpolatingVelocity: 2.5, frictionFactor: 0.6 },
    "kubejs:booster_slow": { constantVelocity: 0.1, interpolatingVelocity: 0.9, frictionFactor: 0.4 },
    "kubejs:windcut": { constantVelocity: 0.1, interpolatingVelocity: 1.5, frictionFactor: 0.5 }
};
// 只保存状态值，重载保留；复用原推进 tick 检查外部 NBT 改动、卸下和换型。
var boosterTransitions = global.yhBoosterTransitions || {};
global.yhBoosterTransitions = boosterTransitions;

function observeBoosterState(player, next, actualBefore) {
    var id = String(player.uuid);
    var previous = boosterTransitions[id];
    boosterTransitions[id] = next;
    if ((typeof previous === 'undefined' ? (actualBefore || '') : previous) !== next
        || typeof actualBefore !== 'undefined' && actualBefore !== next) {
        clearBoosterLateralVelocity(player);
    }
}

function clearBoosterLateralVelocity(player) {
    // 清除整个三维侧平面（包括倾斜桶滚的竖直分量），只保留当前视线轴上的速度。
    var look = player.getLookAngle();
    var length = Number(look.lengthSqr());
    if (!isFinite(length) || length <= 0) return;
    var velocity = player.getDeltaMovement();
    player.setDeltaMovement(look.scale(Number(velocity.dot(look)) / length));
    player.hasImpulse = true;
    syncPlayerVelocity(player);
}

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
    return !!nbt && Number(nbt.Active) === 1;
}

function setBoosterActive(player, stack, active) {
    var actualBefore = getBoosterData(stack) && isBoosterActive(stack) ? String(stack.id) : '';
    const nbt = stack.getNbt() || {};
    nbt.Active = active ? 1 : 0;
    stack.setNbt(nbt);
    setBoosterStack(player, stack);
    player.persistentData.inboost = active ? 1 : 0;
    observeBoosterState(player, active ? String(stack.id) : '', actualBefore);
}

function isBoosterGliding(player) {
    return player.isAlive() && !player.isSpectator() && !player.isPassenger()
        && !player.onGround() && !player.isInWater() && !player.onClimbable()
        && !player.abilities.flying && player.isFallFlying();
}

function enterBoosterGlide(player) {
    if (!player.isAlive() || player.isSpectator() || player.isPassenger()
        || player.onGround() || player.isInWater() || player.onClimbable()) return false;

    // 只退出悬浮飞行，不剥夺飞行权限；原生入口负责装备、效果及模组检查。
    const wasFlying = !!player.abilities.flying;
    if (wasFlying) {
        player.abilities.flying = false;
        player.onUpdateAbilities();
    }
    if (!player.isFallFlying()) player.tryToStartFallFlying();
    if (isBoosterGliding(player)) return true;

    if (wasFlying) {
        player.abilities.flying = true;
        player.onUpdateAbilities();
    }
    return false;
}

function applyBoosterVelocity(player, data) {
    const look = player.getLookAngle();
    const velocity = player.getDeltaMovement();
    const driftFactor = 1.0 - data.frictionFactor;
    const push = data.constantVelocity + data.interpolatingVelocity * data.frictionFactor;
    const nextVelocity = velocity.scale(driftFactor).add(look.scale(push));

    player.setDeltaMovement(nextVelocity);
    player.hasImpulse = true;
    syncPlayerVelocity(player);
}

function syncPlayerVelocity(player) {
    try {
        if (player.connection) {
            player.connection.send(new ClientboundSetEntityMotionPacket(player));
            // 原版速度包逐轴截断到 ±3.9；最后发送全精度快照修正大冲量。
            // 不主动设置 hurtMarked，避免实体追踪器稍后再给本人覆盖一个截断包。
            // 已有的原生受击标记保持原状，真实受击仍按原版处理。
            var velocity = player.getDeltaMovement();
            var x = Number(velocity.x()), y = Number(velocity.y()), z = Number(velocity.z());
            if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > 3.9) {
                player.sendData('global.booster.velocity', { json: JSON.stringify({
                    entity_id: Number(player.getId()), x: x, y: y, z: z
                }) });
            }
        }
    } catch (error) {
        // 网络失败不阻断状态切换；本人运动同步需客户端正常加载对应接收器。
    }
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

    if (!global.yhSpirit || !global.yhSpirit.canSpendAction(player, 'boost', 1 / 20)) {
        player.runCommandSilent(`title @s actionbar {"text":"灵力不足，或灵力系统未就绪。","color":"red"}`);
        return;
    }

    if (!enterBoosterGlide(player)) {
        player.runCommandSilent(`title @s actionbar {"text":"无法进入滑翔，请检查滑翔装备和当前状态！","color":"red"}`);
        return;
    }

    setBoosterActive(player, boosterStack, true);
    player.runCommandSilent('playsound minecraft:item.firecharge.use master @s ~ ~ ~ 0.5 1.5 1');
    player.runCommandSilent(`title @s actionbar {"text":"Booster 已激活！","color":"green"}`);
});

// Booster 持续推进
ServerEvents.tick(event => {
    event.server.players.forEach(player => {
        const boosterStack = getBoosterStack(player);
        if (!boosterStack || !isBoosterActive(boosterStack)) {
            observeBoosterState(player, '');
            return;
        }

        const boosterData = getBoosterData(boosterStack);
        if (!boosterData) {
            setBoosterActive(player, boosterStack, false);
            return;
        }

        if (!isBoosterGliding(player)) {
            setBoosterActive(player, boosterStack, false);
            return;
        }

        // 每 tick 支付这一 tick 的推进；耗尽时停推，保留原生滑翔和前向速度。
        if (!global.yhSpirit || !global.yhSpirit.spendAction(player, 'boost', 1 / 20)) {
            setBoosterActive(player, boosterStack, false);
            return;
        }

        observeBoosterState(player, String(boosterStack.id));
        applyBoosterVelocity(player, boosterData);
        if (!global.yhSpirit.isFree(player) && global.yhSpirit.get(player) <= 1e-9) {
            setBoosterActive(player, boosterStack, false);
        }
    });
});

PlayerEvents.loggedOut(event => { delete boosterTransitions[String(event.player.uuid)]; });
ServerEvents.unloaded(() => {
    boosterTransitions = {};
    global.yhBoosterTransitions = boosterTransitions;
});
