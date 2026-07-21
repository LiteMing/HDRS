const $LivingHealEvent = Java.loadClass("net.minecraftforge.event.entity.living.LivingHealEvent");

ForgeEvents.onEvent($LivingHealEvent, event => {

        const player = event.entity;

        // 检查玩家是否有 intimespell 标签
        if (player.getTags().contains("intimespell")) {
            // 取消回血
            event.setCanceled(true);
        }
    }
);
