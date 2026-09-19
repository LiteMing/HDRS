// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// startup bridge：ReimuEntity.feedCD 反射 + ForgeEvents 交互
// 这些 API 仅在 startup_scripts 环境中可用。
// server_scripts 通过 global.reimuFeedBridge 消费。

(function () {
    let ReimuEntityClass = null;
    let ReimuReflectionClass = null;
    let feedCdField = null;
    let ForgeRegistries = null;

    try {
        ReimuEntityClass = Java.loadClass('dev.xkmc.youkaishomecoming.content.entity.reimu.ReimuEntity');
        try { ReimuReflectionClass = ReimuEntityClass.__javaObject__; } catch (e1) {}
    } catch (e) {
        console.warn('[ReimuFeedBridge] ReimuEntity 类加载失败: ' + e);
    }

    try { ForgeRegistries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries'); } catch (e) {
        console.warn('[ReimuFeedBridge] Forge entity registry 加载失败: ' + e);
    }

    function isReimuEntity(entity) {
        if (!entity) return false;
        try {
            let key = ForgeRegistries ? ForgeRegistries.ENTITY_TYPES.getKey(entity.getType()) : null;
            if (key && String(key.toString()) === 'youkaishomecoming:shrine_maiden') return true;
        } catch (e) {
        }
        try {
            return ReimuReflectionClass && String(entity.getClass().getName())
                === String(ReimuReflectionClass.getName());
        } catch (e) {
            return false;
        }
    }

    if (ReimuEntityClass) {
        try {
            if (ReimuReflectionClass) {
                feedCdField = ReimuReflectionClass.getDeclaredField('feedCD');
                feedCdField.setAccessible(true);
            }
            if (feedCdField) {
                console.info('[ReimuFeedBridge] ReimuEntity.feedCD 反射初始化成功');
            } else {
                console.warn('[ReimuFeedBridge] ReimuEntity.feedCD 反射类对象不可用');
            }
        } catch (e) {
            console.warn('[ReimuFeedBridge] feedCD 反射初始化失败: ' + e);
        }
    }

    // 暴露给 server_scripts
    global.reimuFeedBridge = {
        ReimuEntityClass: ReimuEntityClass,

        isReimu: function (entity) {
            return isReimuEntity(entity);
        },

        getFeedCD: function (reimu) {
            if (!feedCdField) return -1;
            try {
                return feedCdField.getInt(reimu);
            } catch (e) {
                console.error('[ReimuFeedBridge] getFeedCD 失败: ' + e);
                return -1;
            }
        },

        setFeedCD: function (reimu, cd) {
            if (!feedCdField) return;
            try {
                feedCdField.setInt(reimu, Math.max(0, cd));
            } catch (e) {
                console.error('[ReimuFeedBridge] setFeedCD 失败: ' + e);
            }
        },

        // 供 ForgeEvents handler 回调的状态查看函数（由 server_scripts 注册）
        statusCallback: null
    };

    // ForgeEvents：空手潜行右键灵梦查看状态
    let InteractionHand = null;
    let ComponentClass = null;
    try { InteractionHand = Java.loadClass('net.minecraft.world.InteractionHand'); } catch (e) {}
    try { ComponentClass = Java.loadClass('net.minecraft.network.chat.Component'); } catch (e) {
        try { ComponentClass = Java.loadClass('net.minecraft.text.Text'); } catch (e2) {}
    }

    let handleEntityInteract = event => {
        try {
            let player = event.entity;
            if (!player && event.getEntity) player = event.getEntity();
            let target = event.target;
            if (!target && event.getTarget) target = event.getTarget();
            if (!player || !target) return;
            // Forge fires the interaction on both physical sides.  Only the
            // server side owns the chat response and cancellation state.
            let level = player.level;
            let clientSide = false;
            try {
                clientSide = typeof level.isClientSide === 'function'
                    ? level.isClientSide()
                    : !!level.isClientSide;
            } catch (sideErr) {}
            if (clientSide) return;
            if (event.hand && event.hand.name() !== 'MAIN_HAND') return;

            if (!global.reimuFeedBridge.isReimu(target)) return;

            let mainHandStack = InteractionHand
                ? player.getItemInHand(InteractionHand.MAIN_HAND)
                : null;

            if (!player.isShiftKeyDown()) return;
            if (mainHandStack && !mainHandStack.isEmpty()) return;

            // 尝试回调 server_scripts 注册的 statusCallback
            let cb = global.reimuFeedBridge.statusCallback;
            if (cb) {
                console.info('[ReimuFeedBridge] 命中灵梦 shift+右键状态查询');
                let msg = cb(player, target);
                if (msg && ComponentClass) {
                    player.sendSystemMessage(ComponentClass.literal(msg));
                }
            } else {
                // server_scripts 尚未加载，降级显示 feedCD 原始值
                let cd = global.reimuFeedBridge.getFeedCD(target);
                if (ComponentClass) {
                    player.sendSystemMessage(ComponentClass.literal(
                        cd < 0
                            ? '§d[灵梦投喂] §c无法读取灵梦的消化状态，请重启游戏后再试。'
                            : '§d[灵梦投喂] §7feedCD = ' + cd + ' ticks (' + Math.ceil(cd / 20) + 's)'
                    ));
                }
            }
            event.setCanceled(true);
        } catch (e) {
            console.error('[ReimuFeedBridge] 右键交互异常: ' + e);
        }
    };

    ForgeEvents.onEvent('net.minecraftforge.event.entity.player.PlayerInteractEvent$EntityInteract', handleEntityInteract);

    console.info('[ReimuFeedBridge] startup bridge 初始化完毕');
})();
