// Booster 按键与持续推进处理。

// 加载 Curios API
const CuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
const BoosterForgeRegistries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries');
const ClientboundSetEntityMotionPacket = Java.loadClass('net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket');

const boosterLog = console;
const BOOSTER_SLOT = "booster";
const BOOSTER_GRANTED_FLIGHT_KEY = 'yh_booster_granted_mayfly';
const BOOSTER_DATA = {
    "kubejs:booster_standard": { constantVelocity: 0.1, interpolatingVelocity: 1.5, frictionFactor: 0.5 },
    "kubejs:booster_fast": { constantVelocity: 0.2, interpolatingVelocity: 2.5, frictionFactor: 0.6 },
    "kubejs:booster_slow": { constantVelocity: 0.1, interpolatingVelocity: 0.9, frictionFactor: 0.4 },
    "kubejs:windcut": { constantVelocity: 0.1, interpolatingVelocity: 1.5, frictionFactor: 0.5 },
    "kubejs:reimu_valkyrie": { constantVelocity: 0.1, interpolatingVelocity: 1.5, frictionFactor: 0.5 },
    "kubejs:marisa_speed_gear": { constantVelocity: 0.1, interpolatingVelocity: 1.5, frictionFactor: 0.5 }
};
// 只保存状态值，重载保留；复用原推进 tick 检查外部 NBT 改动、卸下和换型。
var boosterTransitions = global.yhBoosterTransitions || {};
global.yhBoosterTransitions = boosterTransitions;
var boosterHolds = global.yhBoosterHolds || {};
global.yhBoosterHolds = boosterHolds;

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

function readBoosterAccess(player) {
    // Installed Rhino can reject block-scoped declarations inside try on event dispatch.
    try {
        var equippedCurios = CuriosApi.getCuriosInventory(player).resolve().orElse(null);
        if (!equippedCurios) return { available: false, reason: 'Curios inventory unavailable' };
        var boosterSlot = equippedCurios.getStacksHandler(BOOSTER_SLOT).orElse(null);
        if (!boosterSlot) return { available: true, reason: 'Booster slot missing' };
        var boosterStacks = boosterSlot.getStacks();
        var unsupported = [];
        for (var index = 0; index < boosterStacks.getSlots(); index++) {
            var stack = boosterStacks.getStackInSlot(index);
            if (stack.isEmpty()) continue;
            var itemId = String(BoosterForgeRegistries.ITEMS.getKey(stack.getItem()));
            var data = BOOSTER_DATA[itemId];
            if (data) return { available: true, inventory: equippedCurios, index: index, stack: stack, itemId: itemId, data: data };
            unsupported.push(itemId);
        }
        return { available: true, reason: unsupported.length ? 'Unsupported equipment ' + unsupported.join(', ') : 'Booster slot empty' };
    } catch (error) {
        return { available: false, reason: String(error) };
    }
}

function isBoosterActive(stack) {
    const nbt = stack.getNbt();
    return !!nbt && Number(nbt.getByte('Active')) === 1;
}

// Other flight actions use the same equipped item and Active tag as propulsion.
// Expose only a snapshot, so callers cannot mutate the Curios stack.
global.yhBoosterEquipment = function(player) {
    var access = readBoosterAccess(player);
    return access.stack ? { id: access.itemId, active: isBoosterActive(access.stack) } : null;
};

function setBoosterActive(player, access, active) {
    const stack = access.stack;
    const actualBefore = isBoosterActive(stack) ? access.itemId : '';
    const nbt = stack.getOrCreateTag();
    nbt.putByte('Active', active ? 1 : 0);
    access.inventory.setEquippedCurio(BOOSTER_SLOT, access.index, stack);
    player.persistentData.inboost = active ? 1 : 0;
    observeBoosterState(player, active ? access.itemId : '', actualBefore);
}

function isBoosterGliding(player) {
    return player.isAlive() && !player.isSpectator() && !player.isPassenger()
        && !player.onGround() && !player.isInWater() && !player.onClimbable()
        && !player.abilities.flying && player.isFallFlying();
}

function isStageFlightActive(player) {
    try {
        if (player.persistentData.getBoolean('stg_active')) return true;
    } catch (error) {}
    try {
        return String(player.level.dimension).indexOf('stg_stage') >= 0;
    } catch (error) {
        return false;
    }
}

function syncBoosterFlightAbility(player, hasUsableBooster) {
    try {
        var data = player.persistentData;
        var grantedByBooster = data.getBoolean(BOOSTER_GRANTED_FLIGHT_KEY);
        var stageOwnsFlight = isStageFlightActive(player);

        if (hasUsableBooster) {
            if (player.isCreative() || player.isSpectator()) return;
            if (!player.abilities.mayfly) {
                player.abilities.mayfly = true;
                if (!stageOwnsFlight) data.putBoolean(BOOSTER_GRANTED_FLIGHT_KEY, true);
                player.onUpdateAbilities();
            }
            return;
        }

        if (!grantedByBooster || stageOwnsFlight) return;
        if (player.isCreative() || player.isSpectator()) {
            data.remove(BOOSTER_GRANTED_FLIGHT_KEY);
            return;
        }
        player.abilities.flying = false;
        player.abilities.mayfly = false;
        player.onUpdateAbilities();
        data.remove(BOOSTER_GRANTED_FLIGHT_KEY);
    } catch (error) {
        // Ability reconciliation must not interrupt the propulsion tick.
    }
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

function rejectBooster(player, reason) {
    try { boosterLog.info('[Booster] 推进被拒绝：' + reason); } catch (ignored) {}
    player.runCommandSilent('title @s actionbar ' + JSON.stringify({ text: reason, color: 'red' }));
    return null;
}

function activateBooster(player) {
    const access = readBoosterAccess(player);
    if (!access.stack) {
        try { boosterLog.info('[Booster] 装备读取结果 ' + access.reason); } catch (ignored) {}
        return rejectBooster(player, access.available ? '请在 Booster 槽装备可用推进器' : '推进器栏读取失败');
    }
    if (isBoosterActive(access.stack)) return rejectBooster(player, '推进器已在推进');

    if (!global.yhSpirit || !global.yhSpirit.canSpendAction(player, 'boost', 1 / 20)) {
        return rejectBooster(player, '灵力不足，无法推进');
    }
    if (!enterBoosterGlide(player)) return rejectBooster(player, '当前状态无法进入滑翔');

    setBoosterActive(player, access, true);
    player.runCommandSilent('playsound minecraft:item.firecharge.use master @s ~ ~ ~ 0.5 1.5 1');
    return access;
}

// Use the original payload-free Booster entry point. Minecraft delivers press/release in order.
NetworkEvents.dataReceived('global.boosterKey.press', event => {
    const player = event.player, id = String(player.uuid);
    try { boosterLog.info('[Booster] 服务端收到长按推进请求'); } catch (ignored) {}
    const access = activateBooster(player);
    if (!access) return;
    const tick = Number(player.server.getTickCount());
    boosterHolds[id] = { activated: true, lastThrustTick: tick };
    // Apply the first thrust even if release arrives in the same server tick.
    const before = player.getDeltaMovement();
    if (tickBoosterThrust(player, access)) {
        var after = player.getDeltaMovement();
        try {
            var from = [before.x(), before.y(), before.z()];
            var to = [after.x(), after.y(), after.z()];
            boosterLog.info('[Booster] 启动推进，装备=' + access.itemId + '，速度=' + from + ' → ' + to
                + '，灵力=' + global.yhSpirit.get(player));
        } catch (ignored) {}
    }
});

function releaseBooster(player, returnToFlight) {
    const id = String(player.uuid), hold = boosterHolds[id];
    delete boosterHolds[id];
    if (!hold || !hold.activated) return;
    const access = readBoosterAccess(player);
    if (!access.stack) return;
    if (isBoosterActive(access.stack)) setBoosterActive(player, access, false);

    if (returnToFlight && player.isAlive()
            && !player.isSpectator() && !player.isPassenger()
            && player.abilities.mayfly && player.isFallFlying()) {
        player.stopFallFlying();
        player.abilities.flying = true;
        player.onUpdateAbilities();
    }
}

NetworkEvents.dataReceived('global.boosterKey.release', event => releaseBooster(event.player, false));
NetworkEvents.dataReceived('global.boosterKey.releaseToFlight', event => releaseBooster(event.player, true));

function tickBoosterThrust(player, access) {
    // 每 tick 支付这一 tick 的推进；耗尽时停推，保留原生滑翔和前向速度。
    if (!global.yhSpirit || !global.yhSpirit.spendAction(player, 'boost', 1 / 20)) {
        setBoosterActive(player, access, false);
        return false;
    }

    observeBoosterState(player, access.itemId);
    var hold = boosterHolds[String(player.uuid)];
    if (!(hold && hold.rollUntil >= Number(player.server.getTickCount()))) applyBoosterVelocity(player, access.data);
    if (!global.yhSpirit.isFree(player) && global.yhSpirit.get(player) <= 1e-9) {
        setBoosterActive(player, access, false);
    }
    return true;
}

// Booster 持续推进
ServerEvents.tick(event => {
    event.server.players.forEach(player => {
        const access = readBoosterAccess(player);
        if (!access.available) return;
        syncBoosterFlightAbility(player, !!access.stack);

        if (!access.stack || !isBoosterActive(access.stack)) {
            observeBoosterState(player, '');
            return;
        }

        if (!isBoosterGliding(player)) {
            setBoosterActive(player, access, false);
            return;
        }

        const hold = boosterHolds[String(player.uuid)];
        const tick = Number(player.server.getTickCount());
        if (hold && hold.lastThrustTick === tick) return;
        if (hold) hold.lastThrustTick = tick;
        tickBoosterThrust(player, access);
    });
});

PlayerEvents.loggedOut(event => {
    const id = String(event.player.uuid), hold = boosterHolds[id];
    if (hold && hold.activated) {
        var access = readBoosterAccess(event.player);
        if (access.stack && isBoosterActive(access.stack)) setBoosterActive(event.player, access, false);
    }
    delete boosterHolds[id];
    delete boosterTransitions[id];
});
ServerEvents.unloaded(() => {
    boosterTransitions = {};
    global.yhBoosterTransitions = boosterTransitions;
    boosterHolds = {};
    global.yhBoosterHolds = boosterHolds;
});
