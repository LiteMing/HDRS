// 弹幕雷达：非创造模式玩家必须在 Curios memory 饰品栏装备 danmaku_radar。
// 缺少饰品时会阻止 viewpoint_radar 显示；创造模式不受限制。
(() => {
    let radarCuriosApi = null;
    let radarApi = null;
    let radarComponent = null;
    let apisReady = false;
    let reminderCooldown = 0;

    const RADAR_ITEM_ID = 'kubejs:danmaku_radar';
    const RADAR_MISSING_MESSAGE = '§c需要装备「弹幕雷达」饰品才能开启雷达';
    const RADAR_REMINDER_COOLDOWN = 60;

    function loadApis() {
        if (apisReady) return true;

        try {
            radarCuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
            radarApi = Java.loadClass('com.liteming.viewpoint_radar.api.RadarAPI');
            radarComponent = Java.loadClass('net.minecraft.network.chat.Component');
            apisReady = true;
            return true;
        } catch (error) {
            return false;
        }
    }

    function isCreativePlayer(player) {
        try {
            if (player.isCreative()) return true;
        } catch (ignored) {
        }

        try {
            if (player.getAbilities().instabuild) return true;
        } catch (ignored) {
        }

        try {
            return !!player.abilities.instabuild;
        } catch (ignored) {
            return false;
        }
    }

    function hasRadarItem(player) {
        const curiosHandler = radarCuriosApi.getCuriosHelper()
            .getCuriosHandler(player)
            .resolve().orElse(null);
        if (!curiosHandler) return false;

        const memoryHandler = curiosHandler.getCurios().get('memory');
        if (!memoryHandler) return false;

        const items = String(memoryHandler.getStacks().getAllItems());
        return items.indexOf(RADAR_ITEM_ID) >= 0 || items.indexOf('danmaku_radar') >= 0;
    }

    function isRadarWanted() {
        try {
            return radarApi.isRuntimeEnabled();
        } catch (ignored) {
        }

        try {
            return radarApi.isRadarEnabled();
        } catch (ignored) {
            return false;
        }
    }

    function showActionbar(player, text) {
        try {
            player.displayClientMessage(radarComponent.literal(text), true);
        } catch (ignored) {
        }
    }

    ClientEvents.tick(event => {
        if (Client.paused || !event.player || !loadApis()) return;
        if (reminderCooldown > 0) reminderCooldown--;

        const { player } = event;
        if (isCreativePlayer(player)) return;

        let hasRadar = false;
        try {
            hasRadar = hasRadarItem(player);
        } catch (ignored) {
            hasRadar = false;
        }

        if (hasRadar) return;

        const wanted = isRadarWanted();
        try {
            radarApi.setRadarEnabled(false);
        } catch (ignored) {
            return;
        }

        if (wanted && reminderCooldown <= 0) {
            showActionbar(player, RADAR_MISSING_MESSAGE);
            reminderCooldown = RADAR_REMINDER_COOLDOWN;
        }
    });
})();
