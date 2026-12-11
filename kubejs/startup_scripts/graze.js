// priority: 10
(function () {
    let eraseActive = false;
    let eraseTimeout = null;

    try {
        let $GrazeEvent = Java.loadClass("dev.xkmc.youkaishomecoming.events.DanmakuGrazeEvent");

        // 擦弹事件
        ForgeEvents.onEvent($GrazeEvent, function (event) {
            const player = event.getEntity();
            const danmaku = event.getDanmaku();

            if (danmaku && danmaku.getItem && danmaku.getItem().getId() !== "youkaishomecoming:magenta_butterfly_danmaku" && eraseActive) {
                danmaku.markErased(true);
                player.giveExperiencePoints(-1);
            }

            player.giveExperiencePoints(1);

            // 特训关卡统计 (通过 persistentData 实时存取)
            try {
                if (player && player.persistentData) {
                    let cur = player.persistentData.getInt('cchat_live_graze') || 0;
                    player.persistentData.putInt('cchat_live_graze', cur + 1);
                }
            } catch (eP) {}

            try {
                if (typeof global !== 'undefined' && global.onDanmakuGraze) {
                    global.onDanmakuGraze(player, danmaku);
                }
            } catch (eG) {}

            if (global.yhRollGrazeTime) global.yhRollGrazeTime.graze(player, danmaku, 'graze');
        });
        console.log('[Graze] 成功注册 DanmakuGrazeEvent 监听');
    } catch (error) {
        console.log('[Graze] DanmakuGrazeEvent 注册失败: ' + error);
    }

    try {
        var protectedGraze = Java.loadClass('dev.xkmc.youkaishomecoming.events.DanmakuProtectedGrazeEvent');
        ForgeEvents.onEvent(protectedGraze, function (event) {
            if (global.yhRollGrazeTime) {
                global.yhRollGrazeTime.graze(event.getEntity(), event.getDanmaku(), 'protected');
            }
        });
    } catch (error) {
        console.log('[Graze] 保护帧擦弹接口未加载: ' + error);
    }

    // 监听 STG 弹幕决斗胜利事件
    try {
        let $StgVictoryEvent = Java.loadClass("dev.xkmc.youkaishomecoming.compat.stg.event.StgCombatEvent$Victory");
        ForgeEvents.onEvent($StgVictoryEvent, function (event) {
            let player = event.getEntity();
            let defeated = event.getDefeated();
            if (player && player.persistentData) {
                player.persistentData.putBoolean('cchat_live_boss_defeated', true);
            }
            try {
                if (typeof global !== 'undefined' && global.onBossDefeated) {
                    global.onBossDefeated(player, defeated);
                }
            } catch (eVD) {}
            console.log('[Graze] 捕获 STG Victory 事件: ' + (defeated ? defeated.getType() : 'unknown'));
        });
        console.log('[Graze] 成功注册 StgCombatEvent$Victory 监听');
    } catch (eVictory) {
        console.log('[Graze] StgCombatEvent$Victory 注册失败: ' + eVictory);
    }

    // 兜底事件：支持非弹幕击杀途径（通用匹配 YH 各类首领实体）
    try {
        let $LivingDeathEvent = Java.loadClass("net.minecraftforge.event.entity.living.LivingDeathEvent");
        ForgeEvents.onEvent($LivingDeathEvent, function (event) {
            let entity = event.getEntity();
            if (!entity) return;
            let typeStr = String(entity.getType());
            let isBoss = typeStr.indexOf('sanae') !== -1 || typeStr.indexOf('kochiya') !== -1 ||
                         typeStr.indexOf('marisa') !== -1 || typeStr.indexOf('kirisame') !== -1 ||
                         typeStr.indexOf('remilia') !== -1 || typeStr.indexOf('scarlet') !== -1 ||
                         typeStr.indexOf('sakuya') !== -1 || typeStr.indexOf('youkaishomecoming') !== -1;
            if (isBoss) {
                try {
                    let source = event.getSource ? event.getSource() : event.source;
                    let killer = null;
                    if (source) {
                        // Connector/Rhino does not expose DamageSource.getEntity() in
                        // every 1.20.1 environment. Keep the death fallback optional.
                        try {
                            if (typeof source.getEntity === 'function') killer = source.getEntity();
                        } catch (eEntity) {}
                        if (!killer) {
                            try {
                                // KubeJS may expose the owner as a field instead of a method.
                                if (source.entity) killer = source.entity;
                                else if (source.actual) killer = source.actual;
                            } catch (eOwner) {}
                        }
                        if (!killer) {
                            try {
                                if (typeof source.getDirectEntity === 'function') killer = source.getDirectEntity();
                                else if (source.directEntity) killer = source.directEntity;
                            } catch (eDirect) {}
                        }
                        // Danmaku damage exposes the projectile as the direct entity;
                        // recover its owner when the DamageSource owner is unavailable.
                        try {
                            if (killer && typeof killer.getOwner === 'function') {
                                let owner = killer.getOwner();
                                if (owner) killer = owner;
                            }
                        } catch (eProjectileOwner) {}
                    }
                    if (killer && killer.persistentData) {
                        killer.persistentData.putBoolean('cchat_live_boss_defeated', true);
                    }
                    try {
                        if (typeof global !== 'undefined' && global.onBossDefeated && killer) {
                            global.onBossDefeated(killer, entity);
                        }
                    } catch (eKD) {}
                } catch (eSource) {
                    // A missing killer is harmless for this best-effort fallback.
                    console.warn('[Graze] death fallback could not resolve killer: ' + eSource);
                }
            }
        });
    } catch (eDeath) {}
})();
