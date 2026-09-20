// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// startup bridge：ReimuEntity.feedCD 反射桥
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
        }
    };

    console.info('[ReimuFeedBridge] startup bridge 初始化完毕');
})();
