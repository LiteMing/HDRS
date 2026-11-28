// Hold the Booster key to thrust; a directional tap requests one server-authorized dodge.
(() => {
    const Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
    const Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3');
    const Clock = Java.loadClass('net.minecraft.Util');
    const GLFW = Java.loadClass('org.lwjgl.glfw.GLFW');
    const CuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
    const PlayerCommandPacket = Java.loadClass('net.minecraft.network.protocol.game.ServerboundPlayerCommandPacket');
    const PlayerCommandAction = Java.loadClass('net.minecraft.network.protocol.game.ServerboundPlayerCommandPacket$Action');
    const log = console;
    const SESSION_KEY = 'yhBoosterKeyClientSession';
    const session = global[SESSION_KEY] || { press: null };
    global[SESSION_KEY] = session;
    const DIRECTION_TAP_MS = 200; // Only classifies direction-first taps on release.

    NetworkEvents.dataReceived('global.booster.velocity', event => {
        var mc = Minecraft.getInstance(), player = mc.player;
        if (!player || !mc.level || !player.isAlive()) return;
        var data = JSON.parse(String(event.getData().getString('json')));
        var x = Number(data.x), y = Number(data.y), z = Number(data.z);
        if (Number(data.entity_id) !== Number(player.getId())
            || !isFinite(x) || !isFinite(y) || !isFinite(z)) return;
        player.setDeltaMovement(new Vec3(x, y, z));
    });

    function keyDown(key) {
        return !!(key && key.isDown());
    }

    function boosterKeyDown(mc, key) {
        if (keyDown(key)) return true;
        // Check the actual bound key if a competing mapping missed the Forge down event.
        if (!key.isConflictContextAndModifierActive()) return false;
        const binding = key.getKey();
        const code = Number(binding.getValue());
        if (code < 0) return false;
        const window = mc.getWindow().getWindow();
        const type = String(binding.getType().name());
        if (type === 'KEYSYM') return GLFW.glfwGetKey(window, code) === GLFW.GLFW_PRESS;
        if (type === 'MOUSE') return GLFW.glfwGetMouseButton(window, code) === GLFW.GLFW_PRESS;
        return false;
    }

    function prepareBoosterGlide(player) {
        const curios = CuriosApi.getCuriosHelper().getCuriosHandler(player).resolve().orElse(null);
        const slot = curios ? curios.getCurios().get('booster') : null;
        if (!slot) return;
        const stack = slot.getStacks().getStackInSlot(0);
        if (stack.isEmpty()) return;
        if (!stack.hasTag('kubejs:gliding_boosters')) return;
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

    global.yhHasGlidingBooster = function(player) {
        const inv = CuriosApi.getCuriosInventory(player).resolve().orElse(null);
        const slot = inv && inv.getStacksHandler('booster').orElse(null);
        if (!slot) return false;
        const stacks = slot.getStacks();
        for (let i = 0; i < stacks.getSlots(); i++) {
            const item = stacks.getStackInSlot(i);
            if (!item.isEmpty() && item.hasTag('kubejs:gliding_boosters')) return true;
        }
        return false;
    };

    function activate(player, press) {
        press.started = true;
        try {
            prepareBoosterGlide(player);
        } catch (error) {
            try { log.warn('[Booster] 客户端滑翔准备失败，交由服务端校验：' + error); } catch (ignored) {}
        }
        player.sendData('global.boosterKey.press');
        try { log.info('[Booster] 已发送推进请求'); } catch (ignored) {}
    }

    function release(press, returnToFlight) {
        if (!press || !(press.started || press.id)) return;
        press.player.sendData(returnToFlight ? 'global.boosterKey.releaseToFlight' : 'global.boosterKey.release');
    }

    function readDirection(mc) {
        const options = mc.options;
        return {
            forward: Number(keyDown(options.keyUp)) - Number(keyDown(options.keyDown)),
            strafe: Number(keyDown(options.keyLeft)) - Number(keyDown(options.keyRight))
        };
    }

    function movementMask(mc) {
        const o = mc.options;
        return Number(keyDown(o.keyUp)) | (Number(keyDown(o.keyDown)) << 1)
            | (Number(keyDown(o.keyLeft)) << 2) | (Number(keyDown(o.keyRight)) << 3);
    }

    // Capture presses even when press and release both fall between two client ticks.
    global.yhBoosterDirectionPress = function(code, scan, action) {
        const press = session.press;
        if (!press || action !== GLFW.GLFW_PRESS) return;
        const mc = Minecraft.getInstance();
        if (!mc.isWindowActive() || mc.screen !== null || !boosterKeyDown(mc, global.boosterKey)) return;
        const o = mc.options;
        const keys = [o.keyUp, o.keyDown, o.keyLeft, o.keyRight];
        for (let i = 0; i < keys.length; i++) {
            if (keys[i].matches(code, scan)) press.edges = (press.edges || 0) | (1 << i);
        }
    };

    function quickDodge(player, direction) {
        if ((direction.forward || direction.strafe) && player.isFallFlying()
                && typeof global.yhDabrDodgeQuick === 'function') {
            global.yhDabrDodgeQuick(direction.strafe, direction.forward, 'manual');
        }
    }

    ClientEvents.tick(event => {
        const key = global.boosterKey;
        if (!key || typeof key.isDown !== 'function' || typeof key.consumeClick !== 'function') return;
        const mc = Minecraft.getInstance(), player = event.player;
        const clicked = key.consumeClick(), down = mc.isWindowActive() && boosterKeyDown(mc, key);
        const press = session.press;
        if (!player || !player.isAlive() || !mc.level || mc.screen !== null
                || mc.isPaused() || !mc.isWindowActive() || press && press.player !== player) {
            session.press = null;
            session.waitForKeyUp = down;
            release(press, false);
            return;
        }
        if (session.waitForKeyUp) {
            if (!down) session.waitForKeyUp = false;
            return;
        }

        const now = Number(Clock.getNanos()) / 1000000;
        if (!press) {
            if (down) {
                session.press = { player: player, startedAt: now, direction: readDirection(mc), mask: movementMask(mc), started: false };
                activate(player, session.press);
            } else if (clicked) {
                // Preserve a tap that happened between client ticks.
                quickDodge(player, readDirection(mc));
            }
            return;
        }

        if (down && !(press.started || press.id)) activate(player, press);
        if (down) {
            const mask = movementMask(mc);
            const fresh = (mask & ~press.mask) | (press.edges || 0);
            press.edges = 0;
            press.mask = mask;
            if (fresh) {
                press.usedDirection = true;
                quickDodge(player, {
                    forward: (fresh & 1) - ((fresh >> 1) & 1),
                    strafe: ((fresh >> 2) & 1) - ((fresh >> 3) & 1)
                });
            }
        }
        if (!down) {
            session.press = null;
            release(press, keyDown(mc.options.keyJump));
            if (!press.usedDirection && now - press.startedAt < DIRECTION_TAP_MS && press.direction) {
                quickDodge(player, press.direction);
            }
        }
    });

    ClientEvents.loggedOut(() => {
        session.press = null;
        session.waitForKeyUp = false;
    });
})();
