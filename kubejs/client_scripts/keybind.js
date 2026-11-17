// AUI pages can replace shared console; retain the native KubeJS logger.
// 客户端先走原生滑翔入口，再向服务端请求启停。
(() => {
    const CuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
    const Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
    const Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3');
    const PlayerCommandPacket = Java.loadClass('net.minecraft.network.protocol.game.ServerboundPlayerCommandPacket');
    const PlayerCommandAction = Java.loadClass('net.minecraft.network.protocol.game.ServerboundPlayerCommandPacket$Action');
    // KubeJS 的类过滤器禁止加载 ScriptType；日志失败不能阻断按键请求。
    const log = (typeof console !== 'undefined' ? console : null);
    let warned = false;

    // 与原版速度包同一连接、有序到达；只修正超过原版逐轴 ±3.9 上限的快照。
    NetworkEvents.dataReceived('global.booster.velocity', event => {
        var mc = Minecraft.getInstance(), player = mc.player;
        if (!player || !mc.level || !player.isAlive()) return;
        var data = JSON.parse(String(event.getData().getString('json')));
        var x = Number(data.x), y = Number(data.y), z = Number(data.z);
        if (Number(data.entity_id) !== Number(player.getId())
            || !isFinite(x) || !isFinite(y) || !isFinite(z)) return;
        player.setDeltaMovement(new Vec3(x, y, z));
    });

    function prepareBoosterGlide(player) {
        const curios = CuriosApi.getCuriosHelper().getCuriosHandler(player).resolve().orElse(null);
        const slot = curios ? curios.getCurios().get('booster') : null;
        if (!slot) return;
        const stack = slot.getStacks().getStackInSlot(0);
        if (stack.isEmpty()) return;
        const id = String(stack.id);
        if (id !== 'kubejs:booster_standard' && id !== 'kubejs:booster_fast'
            && id !== 'kubejs:booster_slow' && id !== 'kubejs:windcut') return;
        const nbt = stack.getNbt();
        // 停用已激活的推进器时，不重新进入滑翔。
        if (nbt && Number(nbt.Active) === 1) return;
        if (global.yhSpiritClient && global.yhSpiritClient.canBoost() === false) return;
        if (!player.isAlive() || player.isSpectator() || player.isPassenger()
            || player.onGround() || player.isInWater() || player.onClimbable()) return;

        const wasFlying = !!player.abilities.flying;
        let gliding = false;
        try {
            if (wasFlying) {
                player.abilities.flying = false;
                player.onUpdateAbilities();
            }
            gliding = player.isFallFlying();
            if (!gliding && player.tryToStartFallFlying() && player.isFallFlying()) {
                // 与原版跳跃启动鞘翅一致；必须先于 Booster 请求发送。
                player.connection.send(new PlayerCommandPacket(player, PlayerCommandAction.START_FALL_FLYING));
                gliding = true;
            }
        } finally {
            if (!gliding && wasFlying) {
                player.abilities.flying = true;
                player.onUpdateAbilities();
            }
        }
    }

    ClientEvents.tick((event) => {
        const key = global.boosterKey;
        if (!key || typeof key.consumeClick !== 'function' || !key.consumeClick()) return;
        const player = event.player;
        const mc = Minecraft.getInstance();
        if (!player || !player.isAlive() || !mc.level || mc.screen !== null
            || mc.isPaused() || !mc.isWindowActive()) return;
        try {
            prepareBoosterGlide(player);
        } catch (error) {
            if (!warned) {
                warned = true;
                try {
                    if (log && typeof log.warn === 'function') {
                        log.warn('[Booster] 客户端滑翔准备失败，交由服务端校验：' + error);
                    }
                } catch (ignored) {}
            }
        }
        player.sendData('global.boosterKey.press');
    });
})();
