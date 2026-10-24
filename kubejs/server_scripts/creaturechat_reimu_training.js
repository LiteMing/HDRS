// priority: 10
/**
 * 博丽灵梦弹幕特训系统 (Hakurei Danmaku Training with Dynamic Stage)
 * 
 * 关卡 1: reimu_training_1（早苗·客星闪耀之夜，平面微操试炼）
 * 关卡 2: reimu_training_2（魔理沙·Master Spark，3D飞行避障试炼）
 * 关卡 3: reimu_training_3（咲夜·时停飞刀，立体记忆试炼）
 * 
 * 机制规范：
 * 1. 灵梦不跨维度！灵梦留博丽神社作为考官，通过 `dstage template start <stage_id>` 发起传送。
 * 2. 45秒沉浸试炼计时 + 实时 Actionbar 统计（擦弹数/存活倒计时/击破早苗/独立三星条件划线变绿）。
 * 3. 三星评定规则（左中右3个目标完全相互独立）：
 *    左星 ★☆☆（生存硬要求）：生存满 45 秒且未中弹力竭 (未进入 beaten 状态)
 *    中星 ☆★☆（擦弹进阶）：在关卡内擦弹次数达标 (>= 100次)
 *    右星 ☆☆★（反击击破）：在关卡内击破早苗实体
 * 4. 奖励数值平衡（每星 5%）：
 *    - 1星：hit_box -5%
 *    - 2星：hit_box -10% + graze_effectiveness +5%
 *    - 3星：hit_box -15% + graze_effectiveness +10%
 * 5. 退出回归：通过 `dstage exit` 自动回到主世界灵梦面前，由灵梦/系统给予对应星级结算评价。
 * 6. 支持指令回退与管理：/hcdrs training <status|reset|set|start>、/hcdrs spirit <get|set|add>、/hcdrs combat <true|false>
 */

(function () {
    const KubeJSEventHelper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie ? com.owlmaddie.events.KubeJSEventHelper : null);
    const UUID = Java.loadClass('java.util.UUID');
    const AttributeModifier = Java.loadClass('net.minecraft.world.entity.ai.attributes.AttributeModifier');
    const Operation = Java.loadClass('net.minecraft.world.entity.ai.attributes.AttributeModifier$Operation');

    const ChatDataManager = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? (function () {
            try { return Java.loadClass('com.owlmaddie.chat.ChatDataManager'); } catch (e) { return null; }
        })()
        : null;

    const StageSessionManager = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? (function () {
            try { return Java.loadClass('vibe.liteming.dynamicstage.stage.StageSessionManager'); } catch (e) { return null; }
        })()
        : null;

    /**
     * 关卡配置映射表（支持根据 stageId 自动路由首领、星级目标与结算文案）
     */
    var STAGE_CONFIGS = {
        'reimu_training_1': {
            stageKey: 'stage1',
            title: '早苗「奇迹之夜」',
            bossName: '东风谷早苗',
            bossTypes: ['youkaishomecoming:kochiya_sanae', 'kochiya_sanae'],
            spellCardItem: 'youkaishomecoming:spell_sanae',
            grazeTarget: 100,
            durationSeconds: 45
        },
        'reimu_training_2': {
            stageKey: 'stage2',
            title: '魔理沙「Master Spark」',
            bossName: '雾雨魔理沙',
            bossTypes: ['youkaishomecoming:kirisame_marisa', 'kirisame_marisa'],
            spellCardItem: 'youkaishomecoming:spell_marisa',
            grazeTarget: 100,
            durationSeconds: 45
        },
        'reimu_training_3': {
            stageKey: 'stage3',
            title: '蕾米莉亚「红色不夜城」',
            bossName: '蕾米莉亚',
            bossTypes: ['youkaishomecoming:remilia_scarlet', 'remilia_scarlet'],
            spellCardItem: 'youkaishomecoming:spell_remilia',
            grazeTarget: 100,
            durationSeconds: 45
        }
    };

    function getStageConfig(stageId) {
        if (stageId && STAGE_CONFIGS[stageId]) {
            return STAGE_CONFIGS[stageId];
        }
        var m = stageId ? String(stageId).match(/reimu_training_(\d+)/) : null;
        var num = m ? m[1] : '1';
        return {
            stageKey: 'stage' + num,
            title: '弹幕特训·第 ' + num + ' 关',
            bossName: '关卡首领',
            bossTypes: [],
            spellCardItem: 'youkaishomecoming:spell_sanae',
            grazeTarget: 100,
            durationSeconds: 45
        };
    }

    const Component = Java.loadClass('net.minecraft.network.chat.Component');

    const TRAINING_SPIRIT_COST = 30;
    const STAGE_DIMENSION = 'dynamicstage:stg_stage';

    // UUIDs for permanent Attribute Modifiers
    const HITBOX_MODIFIER_UUID = UUID.fromString('7a14e9d2-5b3c-4e8f-9a1d-2c3e4f5a6b7c');
    const GRAZE_MODIFIER_UUID = UUID.fromString('8b25f0e3-6c4d-4f90-ab2e-3d4f5a6b7c8d');

    // 活跃中的特训会话 map: [playerUuid] -> sessionData
    const activeSessions = {};

    let currentServer = null;
    ServerEvents.loaded(function (event) {
        currentServer = event.server;
    });

    function getServer() {
        if (currentServer) return currentServer;
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function isStageDimension(dim) {
        if (!dim) return false;
        var s = String(dim);
        return s.indexOf('stg_stage') !== -1;
    }

    function tellSource(source, message) {
        if (!source || !message) return;
        var comp = Component.literal(message);
        try {
            var player = source.getPlayer ? source.getPlayer() : null;
            if (player) {
                player.sendSystemMessage(comp);
                return;
            }
        } catch (eP) {}
        try {
            source.sendSuccess(function () { return comp; }, false);
        } catch (e) {
            try {
                source.sendFeedback(comp, false);
            } catch (e2) {
                try { source.sendFeedback(message); } catch (e3) {}
            }
        }
    }

    function sendPlayerActionbar(server, player, barText) {
        if (!player) return;
        try {
            player.sendSystemMessage(Component.literal(barText), true);
            return;
        } catch (eDisp) {}
        try {
            if (typeof player.displayClientMessage === 'function') {
                player.displayClientMessage(Component.literal(barText), true);
                return;
            }
        } catch (e2) {}
        try {
            if (server) {
                server.runCommandSilent('title ' + player.getName().getString() + ' actionbar ' + JSON.stringify({ text: barText }));
            }
        } catch (eTitle) {}
    }

    function safePlaySound(server, player, soundId, volume, pitch) {
        if (!player) return;
        try {
            var pName = player.getName().getString();
            var x = player.x.toFixed(1);
            var y = player.y.toFixed(1);
            var z = player.z.toFixed(1);
            var v = (volume || 1.0).toFixed(1);
            var p = (pitch || 1.0).toFixed(1);
            var s = server || getServer();
            if (s) {
                s.runCommandSilent('playsound ' + soundId + ' player ' + pName + ' ' + x + ' ' + y + ' ' + z + ' ' + v + ' ' + p);
            }
        } catch (e) {}
    }

    function getFriendshipLevelSafe(npcId, playerId) {
        try {
            if (typeof global !== 'undefined' && global.creatureChatAPI && typeof global.creatureChatAPI.getFriendshipLevel === 'function') {
                return Number(global.creatureChatAPI.getFriendshipLevel(npcId, playerId)) || 0;
            }
            if (KubeJSEventHelper && typeof KubeJSEventHelper.getFriendshipLevel === 'function') {
                return Number(KubeJSEventHelper.getFriendshipLevel(npcId, playerId)) || 0;
            }
        } catch (e) {}
        return 0;
    }

    function findOnlinePlayer(server, playerIdentifier) {
        if (!server || !playerIdentifier) return null;
        var pList = server.getPlayers();
        var idStr = String(playerIdentifier);
        for (var i = 0; i < pList.size(); i++) {
            var pl = pList.get(i);
            if (!pl) continue;
            if (String(pl.getUuid()) === idStr || pl.getName().getString() === idStr) {
                return pl;
            }
        }
        return null;
    }

    function getEntityByUuid(server, uuidStr) {
        if (!server || !uuidStr) return null;
        try {
            var parsed = UUID.fromString(String(uuidStr));
            var levels = server.getAllLevels();
            var it = levels.iterator();
            while (it.hasNext()) {
                var lvl = it.next();
                var ent = lvl.getEntity(parsed);
                if (ent) return ent;
            }
        } catch (e) {}
        return null;
    }

    function findNearbyReimu(server, sourcePlayer) {
        if (!server) return null;
        var levels = sourcePlayer ? [sourcePlayer.level] : server.getAllLevels();
        for (var i = 0; i < levels.length; i++) {
            var lvl = levels[i];
            var entities = lvl.getEntities();
            for (var j = 0; j < entities.size(); j++) {
                var ent = entities.get(j);
                if (!ent || !ent.isAlive()) continue;
                var t = String(ent.type);
                if (t === 'youkaishomecoming:shrine_maiden' || t.indexOf('shrine_maiden') !== -1) {
                    return ent;
                }
            }
        }
        return null;
    }

    function getPlayerStageId(player) {
        if (!player) return null;
        // 1. 优先通过 dstage 运行时会话获取（最高精度与真实关卡模板 ID）
        try {
            if (StageSessionManager) {
                var opt = StageSessionManager.get(player);
                if (opt && opt.isPresent()) {
                    var sess = opt.get();
                    var sid = sess.stageId();
                    if (sid) return String(sid);
                }
            }
        } catch (eDstage) {}

        // 2. 从玩家持久化数据中提取当前关卡标记
        try {
            var pData = player.persistentData;
            if (pData.contains('dstage_current_stage')) {
                var s = pData.getString('dstage_current_stage');
                if (s) return String(s);
            }
            if (pData.contains('cchat_training_stage_target')) {
                var s = pData.getString('cchat_training_stage_target');
                if (s) return String(s);
            }
        } catch (eData) {}

        return null;
    }

    function getReimuSpirit(reimu) {
        try {
            if (typeof global !== 'undefined') {
                if (global.reimuFeedQuest && typeof global.reimuFeedQuest.getSpirit === 'function') {
                    return Number(global.reimuFeedQuest.getSpirit(reimu)) || 0;
                }
                if (global.reimuSpirit && typeof global.reimuSpirit.getValue === 'function') {
                    return Number(global.reimuSpirit.getValue(reimu)) || 0;
                }
            }
        } catch (e) {}
        return 0;
    }

    function consumeReimuSpirit(reimu, amount, reason) {
        try {
            if (typeof global !== 'undefined') {
                if (global.reimuFeedQuest && typeof global.reimuFeedQuest.consumeSpirit === 'function') {
                    return global.reimuFeedQuest.consumeSpirit(reimu, amount, reason);
                }
                if (global.reimuSpirit && typeof global.reimuSpirit.consume === 'function') {
                    return global.reimuSpirit.consume(reimu, amount, reason);
                }
            }
        } catch (e) {}
        return { success: false, reason: 'api_unavailable' };
    }

    function saySpeech(reimu, player, text, title) {
        if (!reimu || !player) return;
        var fullText = (title ? ('【' + title + '】') : '') + text;
        try {
            if (ChatDataManager) {
                var reimuUuid = String(reimu.getUuid());
                var chatData = ChatDataManager.getServerInstance().getOrCreateChatData(reimuUuid);
                if (chatData && typeof chatData.displaySocialSpeech === 'function') {
                    chatData.displaySocialSpeech(text, player);
                }
            }
        } catch (eBubble) {}
        try {
            player.sendSystemMessage(Component.literal('§d' + (title || '博丽灵梦') + ': §f' + text));
        } catch (e) {}
    }

    function findReimuEntity(server, player) {
        if (!server) return null;
        try {
            var players = server.getPlayers();
            for (var i = 0; i < players.size(); i++) {
                var p = players.get(i);
                var entities = p.level.getEntities();
                for (var j = 0; j < entities.size(); j++) {
                    var e = entities.get(j);
                    if (e && e.isAlive()) {
                        var t = String(e.type);
                        if (t === 'youkaishomecoming:shrine_maiden' || t.indexOf('shrine_maiden') !== -1) {
                            return e;
                        }
                    }
                }
            }
        } catch (e) {}
        return null;
    }

    function triggerTrainingPerception(reimu, player, eventInfo) {
        if (!reimu || !player) return;
        var helper = (typeof KubeJSEventHelper !== 'undefined') ? KubeJSEventHelper : null;
        var pUuid = String(player.getUuid());
        var reimuUuid = String(reimu.getUuid());
        var fixtureId = 'danmaku_' + (eventInfo.eventType || 'event') + '_' + Date.now();
        var fixtureJson = JSON.stringify({
            fixtureId: fixtureId,
            kind: 'WORLD_EVENT',
            source: 'danmaku_training',
            importance: eventInfo.importance || 0.85,
            confidence: 1.0,
            summary: eventInfo.summary || ''
        });

        if (helper) {
            try {
                if (typeof helper.emitPerceptionFixture === 'function') {
                    helper.emitPerceptionFixture(reimuUuid, fixtureJson);
                }
                if (typeof helper.requestNpcReactionFromFixture === 'function') {
                    helper.requestNpcReactionFromFixture(reimuUuid, pUuid, fixtureId, 'danmaku_training_' + eventInfo.eventType);
                } else if (typeof helper.triggerActorChat === 'function') {
                    helper.triggerActorChat(player, reimuUuid, '', eventInfo.summary, false);
                }
            } catch (ePercept) {
                console.warn('[ReimuTraining] 注入感知事实异常: ' + ePercept);
            }
        }
    }

    function removeDanmakuTrainingModifiers(player) {
        if (!player) return;
        try {
            var hitBoxAttr = player.getAttribute('youkaishomecoming:hit_box');
            if (hitBoxAttr) hitBoxAttr.removeModifier(HITBOX_MODIFIER_UUID);

            var grazeAttr = player.getAttribute('youkaishomecoming:graze_effectiveness');
            if (grazeAttr) grazeAttr.removeModifier(GRAZE_MODIFIER_UUID);
        } catch (e) {
            console.warn('[ReimuTraining] 移除特训属性修饰符异常: ' + e);
        }
    }

    /**
     * 清除玩家所有特训数据
     */
    function resetDanmakuTraining(player) {
        if (!player) return;
        removeDanmakuTrainingModifiers(player);
        var pData = player.persistentData;
        pData.remove('cchat_danmaku_training_stage');
        pData.remove('cchat_danmaku_stars_stage1');
        pData.remove('cchat_danmaku_stars_stage2');
        pData.remove('cchat_danmaku_stars_stage3');

        pData.remove('cchat_danmaku_s1_stage1');
        pData.remove('cchat_danmaku_s2_stage1');
        pData.remove('cchat_danmaku_s3_stage1');

        pData.remove('cchat_danmaku_s1_stage2');
        pData.remove('cchat_danmaku_s2_stage2');
        pData.remove('cchat_danmaku_s3_stage2');

        pData.remove('cchat_danmaku_s1_stage3');
        pData.remove('cchat_danmaku_s2_stage3');
        pData.remove('cchat_danmaku_s3_stage3');
        pData.remove('cchat_live_graze');
    }

    /**
     * 赋予玩家特训属性加成 (每星 5%)
     */
    function applyDanmakuTrainingAttributes(player, level) {
        if (!player) return;
        var pData = player.persistentData;
        var stars = Math.max(0, parseInt(level) || 0);

        if (stars <= 0) {
            resetDanmakuTraining(player);
            return;
        }

        pData.putInt('cchat_danmaku_training_stage', stars);

        try {
            // 1. hit_box: 判定点缩减 (1星: -5%, 2星: -10%, 3星: -15%)
            var hitBoxAttr = player.getAttribute('youkaishomecoming:hit_box');
            if (hitBoxAttr) {
                hitBoxAttr.removeModifier(HITBOX_MODIFIER_UUID);
                var hitBoxReduction = -0.05 * stars;
                var modHitBox = new AttributeModifier(
                    HITBOX_MODIFIER_UUID,
                    'Hakurei Danmaku Training Hitbox Shrink',
                    hitBoxReduction,
                    Operation.MULTIPLY_BASE
                );
                hitBoxAttr.addPermanentModifier(modHitBox);
            }

            // 2. graze_effectiveness: 擦弹效率提升 (1星: 0%, 2星: +5%, 3星: +10%)
            var grazeAttr = player.getAttribute('youkaishomecoming:graze_effectiveness');
            if (grazeAttr) {
                grazeAttr.removeModifier(GRAZE_MODIFIER_UUID);
                var grazeBonus = stars >= 2 ? (stars === 2 ? 0.05 : 0.10) : 0.0;
                if (grazeBonus > 0) {
                    var modGraze = new AttributeModifier(
                        GRAZE_MODIFIER_UUID,
                        'Hakurei Danmaku Training Graze Bonus',
                        grazeBonus,
                        Operation.MULTIPLY_BASE
                    );
                    grazeAttr.addPermanentModifier(modGraze);
                }
            }
        } catch (eAttr) {
            console.warn('[ReimuTraining] 赋予特训属性异常: ' + eAttr);
        }
    }

    /**
     * 获取玩家特训状态文本
     */
    function getTrainingStatusText(player) {
        if (!player) return '玩家不存在';
        var pData = player.persistentData;

        var s1_1 = pData.getBoolean('cchat_danmaku_s1_stage1');
        var s2_1 = pData.getBoolean('cchat_danmaku_s2_stage1');
        var s3_1 = pData.getBoolean('cchat_danmaku_s3_stage1');
        var s1 = (s1_1 ? 1 : 0) + (s2_1 ? 1 : 0) + (s3_1 ? 1 : 0);

        var s1_2 = pData.getBoolean('cchat_danmaku_s1_stage2');
        var s2_2 = pData.getBoolean('cchat_danmaku_s2_stage2');
        var s3_2 = pData.getBoolean('cchat_danmaku_s3_stage2');
        var s2 = (s1_2 ? 1 : 0) + (s2_2 ? 1 : 0) + (s3_2 ? 1 : 0);

        var s1_3 = pData.getBoolean('cchat_danmaku_s1_stage3');
        var s2_3 = pData.getBoolean('cchat_danmaku_s2_stage3');
        var s3_3 = pData.getBoolean('cchat_danmaku_s3_stage3');
        var s3 = (s1_3 ? 1 : 0) + (s2_3 ? 1 : 0) + (s3_3 ? 1 : 0);

        var maxStars = Math.max(s1, Math.max(s2, s3));

        function starIcon(b1, b2, b3) {
            var total = (b1 ? 1 : 0) + (b2 ? 1 : 0) + (b3 ? 1 : 0);
            if (total === 0) return '§7☆☆☆ (未达成)';
            return (b1 ? '§e★' : '§7☆') + ' ' + (b2 ? '§e★' : '§7☆') + ' ' + (b3 ? '§e★' : '§7☆');
        }

        var hitBoxVal = '未知';
        var grazeVal = '未知';
        try {
            var h = player.getAttribute('youkaishomecoming:hit_box');
            if (h) hitBoxVal = (h.getValue()).toFixed(2);
            var g = player.getAttribute('youkaishomecoming:graze_effectiveness');
            if (g) grazeVal = (g.getValue()).toFixed(2);
        } catch (e) {}

        return '§6========== 【博丽结界·弹幕特训练习榜】 ==========\n'
            + '§e目标自机: §f' + player.getName().getString() + '\n'
            + '§e关卡 1「早苗·客星闪耀之夜」: ' + starIcon(s1_1, s2_1, s3_1) + ' §7(左:生存 | 中:擦弹 | 右:击破)\n'
            + '§e关卡 2「魔理沙·Master Spark」: ' + starIcon(s1_2, s2_2, s3_2) + ' §7(未开放)\n'
            + '§e关卡 3「咲夜·时停分叉飞刀」: ' + starIcon(s1_3, s2_3, s3_3) + ' §7(未开放)\n'
            + '§6----------------------------------------------\n'
            + '§b判定点收束 (hit_box): §f' + hitBoxVal + ' ' + (maxStars > 0 ? ('§a(-' + (maxStars * 5) + '%)') : '§7(基础)') + '\n'
            + '§b擦弹增益 (graze_eff): §f' + grazeVal + ' ' + (maxStars >= 2 ? ('§a(+' + (maxStars === 2 ? 5 : 10) + '%)') : '§7(基础)') + '\n'
            + '§7可用指令: /hcdrs training <status|reset|set|start>\n'
            + '§7灵力指令: /hcdrs spirit <get|set|add>\n'
            + '§7战斗指令: /hcdrs combat <true|false>\n'
            + '§6==============================================';
    }

    /**
     * 全局擦弹钩子
     */
    global.onDanmakuGraze = function (player, danmaku) {
        if (!player) return;
        var pUuid = String(player.getUuid());
        var session = activeSessions[pUuid];
        if (session && session.running) {
            session.grazeCount++;
            safePlaySound(getServer(), player, 'touhou:se_graze', 0.5, 1.0);
        }
    };

    /**
     * 全局 Boss 击破钩子（来自 startup_scripts 的 StgCombatEvent.Victory 或 LivingDeathEvent）
     */
    global.onBossDefeated = function (player, defeated) {
        if (!player) return;
        var pUuid = String(player.getUuid());
        var session = activeSessions[pUuid];
        if (session && session.running && session.phase === 'battle') {
            session.bossDefeated = true;
            var server = getServer();
            if (server) {
                finishTrainingSession(server, player, session, false, true);
            }
        }
    };

    // 擦弹与命中由 startup_scripts/graze.js 通过 cchat_live_graze 跨脚本上下文自动同步

    /**
     * 清理会话关联的 BossBar
     */
    function cleanupSessionBossbar(server, session) {
        if (!server || !session || !session.bossbarId) return;
        try {
            server.runCommandSilent('bossbar remove ' + session.bossbarId);
        } catch (e) {}
    }

    /**
     * 创建并初始化特训会话（支持自动恢复、指令直接进、或通过灵梦对话进入）
     */
    function createTrainingSession(server, player, stageId) {
        var pUuid = String(player.getUuid());
        var bossbarId = 'reimu_train_' + player.getName().getString().toLowerCase().replace(/[^a-z0-9_]/g, '_');

        cleanupSessionBossbar(server, { bossbarId: bossbarId });

        var config = getStageConfig(stageId);
        var storedReimuUuid = '';
        try {
            storedReimuUuid = player.persistentData.getString('cchat_last_reimu_uuid') || '';
        } catch (eRId) {}
        var session = {
            stageId: stageId,
            config: config,
            reimuUuid: storedReimuUuid,
            running: false,
            phase: 'countdown', // 开启 5 秒倒计时准备
            countdownTicks: 5 * 20, // 5秒
            ticksElapsed: 0,
            maxDurationTicks: (config.durationSeconds || 45) * 20,
            bossDropsAwarded: false,
            grazeCount: 0,
            hitCount: 0,
            bossDefeated: false,
            bossEverFound: false,
            bossMissingTicks: 0,
            bossbarId: bossbarId,
            bossUuid: null,
            targetAggroSet: false
        };

        try {
            player.persistentData.putInt('cchat_live_graze', 0);
            player.persistentData.putBoolean('cchat_live_boss_defeated', false);
        } catch (eP0) {}

        // 注册 5 秒倒计时 Bossbar
        server.runCommandSilent('bossbar add ' + bossbarId + ' {"text":"5秒后开始战斗","color":"gold"}');
        server.runCommandSilent('bossbar set ' + bossbarId + ' max 100');
        server.runCommandSilent('bossbar set ' + bossbarId + ' value 0');
        server.runCommandSilent('bossbar set ' + bossbarId + ' color yellow');
        server.runCommandSilent('bossbar set ' + bossbarId + ' style notched_10');
        server.runCommandSilent('bossbar set ' + bossbarId + ' players ' + player.getName().getString());

        // 进入关卡立即开启 STG 战斗状态
        server.runCommandSilent('yhstg combat ' + player.getName().getString() + ' true');

        activeSessions[pUuid] = session;
        return session;
    }

    /**
     * 发起特训关卡挑战（灵梦交互或指令发起）
     */
    /**
     * 吸附关卡空间内的掉落物直接到玩家背包（敌机视为“灵梦印象里的幻影”）
     */
    function vacuumStageDrops(server, player) {
        if (!player || !player.level) return;
        try {
            var entities = player.level.getEntities();
            var collected = 0;
            for (var i = 0; i < entities.size(); i++) {
                var e = entities.get(i);
                if (!e) continue;
                var t = String(e.type);
                if (t === 'minecraft:item' || (typeof e.getItem === 'function')) {
                    var distSq = player.distanceToEntitySqr(e);
                    if (distSq <= 64 * 64) {
                        var stack = e.getItem();
                        if (stack && !stack.isEmpty()) {
                            player.give(stack);
                            e.discard();
                            collected++;
                        }
                    }
                }
            }
            if (collected > 0) {
                safePlaySound(server, player, 'minecraft:entity.item.pickup', 0.6, 1.2);
            }
        } catch (eVac) {}
    }

    /**
     * 击破幻影首领奖励结算：符卡直接吸附至玩家背包，并触发掉落物吸附
     */
    function awardPhantomBossRewards(server, player, session, cfg, bossName) {
        if (!session || session.bossDropsAwarded) return;
        session.bossDropsAwarded = true;
        session.bossDefeated = true;

        if (cfg && cfg.spellCardItem) {
            try {
                var spellStack = Item.of(cfg.spellCardItem, '{single_use:1b}');
                player.give(spellStack);
                player.sendSystemMessage(Component.literal('§d[幻影溃散] §a击破了灵梦印象中的幻影【' + bossName + '】！符卡【' + spellStack.hoverName.getString() + '】已直接吸附至背包。'));
                safePlaySound(server, player, 'minecraft:entity.player.levelup', 0.8, 1.5);
            } catch (eSpell) {
                server.runCommandSilent('give ' + player.getName().getString() + ' ' + cfg.spellCardItem + '{single_use:1b} 1');
            }
        }
        vacuumStageDrops(server, player);
    }

    function launchTrainingStage(reimu, player, stageId) {
        if (!player) return '';
        var server = getServer();
        if (!server) return '';

        var cfg = getStageConfig(stageId);
        var bossName = cfg.bossName || '首领';
        var spirit = reimu ? getReimuSpirit(reimu) : 100;

        if (spirit < TRAINING_SPIRIT_COST) {
            player.sendSystemMessage(Component.literal('§c[博丽特训] 灵梦灵力不足！需要至少 ' + TRAINING_SPIRIT_COST + ' 点（当前: ' + spirit + ' 点），请先投喂香油钱或贡品。'));
            if (reimu) {
                var lowSpiritLines = [
                    '（打了个哈欠摆了摆手）今天神社的灵力只剩 ' + spirit + ' 点了，维持结界很费劲的……想特训的话，先去塞钱箱投点香油钱或者带点茶点来吧。',
                    '灵力都不够维持特训结界了，你还想进去送死？先帮我找点好吃的或者供奉点香油钱再来吧。'
                ];
                saySpeech(reimu, player, lowSpiritLines[Math.floor(Math.random() * lowSpiritLines.length)], '博丽灵梦');
            }
            return '';
        }

        if (reimu) {
            var res = consumeReimuSpirit(reimu, TRAINING_SPIRIT_COST, 'training_' + stageId);
            if (!res.success) {
                player.sendSystemMessage(Component.literal('§c[博丽特训] 扣除灵力失败。'));
                return '';
            }
            try {
                player.persistentData.putString('cchat_last_reimu_uuid', String(reimu.getUuid()));
            } catch (eSaveR) {}
        }

        // 预热 dynamicstage:stg_stage 维度
        try {
            var stgLevel = server.getLevel('dynamicstage:stg_stage');
            if (stgLevel) {
                stgLevel.getChunk(0, 0);
            }
        } catch (eWarm) {}

        // 发送 tellraw 系统提示
        player.sendSystemMessage(Component.literal('§a[博丽特训] 结界已展开！关卡: ' + cfg.title + '（消耗 30 点灵力，剩余: ' + (spirit - TRAINING_SPIRIT_COST) + '）。传送中……'));

        // 传送进 dstage 关卡模板
        server.scheduleInTicks(8, function () {
            server.runCommandSilent('execute as ' + player.getName().getString() + ' run dstage template start ' + stageId);
        });

        // 灵梦人设台词 + LLM 事实感知
        if (reimu) {
            var startLines = [
                '哼，结界已经给你张开了。可别刚进去就被弹幕给轰出来丢博丽神社的脸啊！',
                '去吧去吧，要是坚持不下来就早点认输，我可没闲工夫给你收尸。',
                '符卡规则下的修行可不是闹着玩的，集中精神，好好看清弹幕的轨迹！'
            ];
            var line = startLines[Math.floor(Math.random() * startLines.length)];
            saySpeech(reimu, player, line, '博丽灵梦');

            triggerTrainingPerception(reimu, player, {
                eventType: 'start',
                stageId: stageId,
                bossName: bossName,
                summary: '玩家 ' + player.getName().getString() + ' 开启了博丽特训关卡「' + bossName + '」，灵梦消耗了 30 点灵力展开特训结界。'
            });
        }

        return '';
    }

    function finishTrainingSession(server, player, session, wasBeaten, shouldExitStage) {
        if (!session || session.phase === 'finished' || session.phase === 'exiting') return;
        session.running = false;
        session.phase = 'exiting';
        cleanupSessionBossbar(server, session);

        var pUuid = String(player.getUuid());
        var stageId = session.stageId;
        var graze = session.grazeCount;
        var hits = session.hitCount;
        var bossDefeated = session.bossDefeated;

        var cfg = session.config || getStageConfig(stageId);
        var grazeTarget = cfg.grazeTarget || 100;
        var durationSec = cfg.durationSeconds || 45;
        var bossName = cfg.bossName || '首领';

        if (session.bossDefeated) {
            awardPhantomBossRewards(server, player, session, cfg, bossName);
        }
        vacuumStageDrops(server, player);

        // 星级目标判定
        var star1_survive = (session.ticksElapsed >= session.maxDurationTicks);
        var star2_graze = (graze >= grazeTarget);
        var star3_defeat = bossDefeated;

        if (wasBeaten) {
            star1_survive = false;
            star2_graze = false;
            star3_defeat = false;
        }

        var pData = player.persistentData;
        var stageKey = cfg.stageKey || 'stage1';

        var s1_prev = pData.getBoolean('cchat_danmaku_s1_' + stageKey);
        var s2_prev = pData.getBoolean('cchat_danmaku_s2_' + stageKey);
        var s3_prev = pData.getBoolean('cchat_danmaku_s3_' + stageKey);

        var s1_now = s1_prev || star1_survive;
        var s2_now = s2_prev || star2_graze;
        var s3_now = s3_prev || star3_defeat;

        pData.putBoolean('cchat_danmaku_s1_' + stageKey, s1_now);
        pData.putBoolean('cchat_danmaku_s2_' + stageKey, s2_now);
        pData.putBoolean('cchat_danmaku_s3_' + stageKey, s3_now);

        var stageStarCount = (s1_now ? 1 : 0) + (s2_now ? 1 : 0) + (s3_now ? 1 : 0);
        pData.putInt('cchat_danmaku_stars_' + stageKey, stageStarCount);

        var s1_total = (pData.getBoolean('cchat_danmaku_s1_stage1') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s2_stage1') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s3_stage1') ? 1 : 0);
        var s2_total = (pData.getBoolean('cchat_danmaku_s1_stage2') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s2_stage2') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s3_stage2') ? 1 : 0);
        var s3_total = (pData.getBoolean('cchat_danmaku_s1_stage3') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s2_stage3') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s3_stage3') ? 1 : 0);
        var highestStar = Math.max(s1_total, Math.max(s2_total, s3_total));

        if (highestStar > 0) {
            applyDanmakuTrainingAttributes(player, highestStar);
        }

        var thisRunStars = (star1_survive ? '§e★' : '§7☆') + ' ' + (star2_graze ? '§e★' : '§7☆') + ' ' + (star3_defeat ? '§e★' : '§7☆');
        var histStars = (s1_now ? '§e★' : '§7☆') + ' ' + (s2_now ? '§e★' : '§7☆') + ' ' + (s3_now ? '§e★' : '§7☆');

        if (star1_survive || star2_graze || star3_defeat) {
            safePlaySound(server, player, 'minecraft:ui.toast.challenge_complete', 1.0, 1.0);
            safePlaySound(server, player, 'minecraft:entity.player.levelup', 1.0, 1.0);
        } else {
            safePlaySound(server, player, 'minecraft:entity.player.death', 1.0, 1.0);
            safePlaySound(server, player, 'touhou:se_pldead', 1.0, 1.0);
        }

        player.sendSystemMessage(Component.literal('§6§l========== 【博丽特训·' + cfg.title + '·结算】 =========='));
        player.sendSystemMessage(Component.literal('§e- 挑战关卡: §f' + stageId + ' §7(' + cfg.title + ')'));
        if (wasBeaten) {
            player.sendSystemMessage(Component.literal('§c- 结果: 中途战败 (Beaten)，未斩获新星级'));
        } else {
            player.sendSystemMessage(Component.literal('§a- 本次达成: ' + thisRunStars + ' §7(目标: 存活' + durationSec + 's | 擦弹' + grazeTarget + '次 | 击破首领)'));
            player.sendSystemMessage(Component.literal('§e- 历史星级: ' + histStars + ' §a(' + stageStarCount + '★ / 3★)'));
            player.sendSystemMessage(Component.literal('§b- 存活表现: ' + (star1_survive ? '§a[已达成 ' + durationSec + 's]' : ('§7[未达成 ' + Math.floor(session.ticksElapsed / 20) + 's/' + durationSec + 's]'))));
            player.sendSystemMessage(Component.literal('§b- 擦弹次数: §f' + graze + ' / ' + grazeTarget + ' ' + (star2_graze ? '§a[已达成]' : '§7[未达成]')));
            player.sendSystemMessage(Component.literal('§d- ' + bossName + ' 击破: ' + (star3_defeat ? '§a[已击破]' : '§7[未达成]')));
            player.sendSystemMessage(Component.literal('§b- 判定点缩减: §a-' + (highestStar * 5) + '% §7| 擦弹效率: §a+' + (highestStar >= 2 ? (highestStar === 2 ? 5 : 10) : 0) + '%'));
        }
        player.sendSystemMessage(Component.literal('§6=========================================='));

        // 寻找博丽灵梦实体并触发人设回应与 LLM 事实感知
        var reimu = session.reimuUuid ? getEntityByUuid(server, session.reimuUuid) : null;
        if (!reimu) {
            reimu = findReimuEntity(server, player);
        }

        var pName = player.getName().getString();
        var surviveSec = Math.floor(session.ticksElapsed / 20);

        if (wasBeaten) {
            var beatenLines = [
                '噗……（没忍住轻笑出声）刚才那个被弹幕轰飞的姿势挺滑稽的嘛！疼不疼啊？赶紧过来喝碗热茶缓一缓吧，可别死在神社里了。',
                '（叹了口气摇了摇头）才坚持了这么一会儿就被揍趴下了？回去多练练基本功吧，光靠蛮力在幻想乡可是寸步难行的。',
                '早就跟你说了别硬抗，看清弹幕的间隙才是诀窍！真是的，快把衣服上的灰拍拍，我这里可不是医馆。'
            ];
            if (reimu) {
                saySpeech(reimu, player, beatenLines[Math.floor(Math.random() * beatenLines.length)], '博丽灵梦');
                triggerTrainingPerception(reimu, player, {
                    eventType: 'defeat',
                    stageId: stageId,
                    bossName: bossName,
                    importance: 0.9,
                    fallbackLines: beatenLines,
                    summary: '【特训惨败】玩家 ' + pName + ' 在特训关卡「' + bossName + '」中惨遭击败淘汰（仅存活了 ' + surviveSec + ' 秒，擦弹 ' + graze + ' 次，未能战胜首领）。'
                });
            }
        } else if (star3_defeat || (star1_survive && star2_graze)) {
            var victoryLines = [
                '（有些意外地挑了挑眉，抱起双臂）哼……没想到你还真撑过来了，甚至把对面打得狼狈不堪嘛。算你有点本事。',
                '干得漂亮！不过可别尾巴翘到天上去，这只是模拟特训，真正的幻想乡异变可比这凶险百倍。',
                '（嘴角微微上扬，轻咳一声掩饰过去）嗯……马马虎虎吧。看在你今天挺拼的份上，呆会儿的仙贝多分你一块好了。'
            ];
            if (reimu) {
                saySpeech(reimu, player, victoryLines[Math.floor(Math.random() * victoryLines.length)], '博丽灵梦');
                triggerTrainingPerception(reimu, player, {
                    eventType: 'victory',
                    stageId: stageId,
                    bossName: bossName,
                    importance: 0.95,
                    fallbackLines: victoryLines,
                    summary: '【特训大胜】玩家 ' + pName + ' 在特训关卡「' + bossName + '」中大获全胜（成功坚持满 ' + durationSec + ' 秒，擦弹 ' + graze + ' 次，' + (bossDefeated ? '成功击破了首领' : '存活与擦弹均满分达标') + '）！'
                });
            }
        } else {
            var passLines = [
                '勉勉强强算是及格了吧。不过刚才好几次差点被封死走位，擦弹也躲得心惊肉跳的，再多熟悉熟悉弹幕模式！',
                '还行，至少全须全尾地走出来了。下次争取把对面的符卡正面攻破给我看看！'
            ];
            if (reimu) {
                saySpeech(reimu, player, passLines[Math.floor(Math.random() * passLines.length)], '博丽灵梦');
                triggerTrainingPerception(reimu, player, {
                    eventType: 'pass',
                    stageId: stageId,
                    bossName: bossName,
                    importance: 0.8,
                    fallbackLines: passLines,
                    summary: '【特训通关】玩家 ' + pName + ' 勉强通关了特训关卡「' + bossName + '」（坚持了 ' + surviveSec + ' 秒，擦弹 ' + graze + ' 次，但未完全达成全部星级目标）。'
                });
            }
        }

        // 清理临时关卡标签
        try {
            pData.remove('dstage_current_stage');
            pData.remove('cchat_training_stage_target');
        } catch (eClean) {}

        if (shouldExitStage) {
            server.scheduleInTicks(40, function () {
                server.runCommandSilent('execute as ' + player.getName().getString() + ' run dstage exit');
            });
        }
    }

    function findStageBossEntity(server, player, stageConfig) {
        if (!player || !player.level) return null;
        try {
            var entities = player.level.getEntities();
            var nearestBoss = null;
            var nearestDistSq = 999999;
            var targetTypes = (stageConfig && stageConfig.bossTypes) ? stageConfig.bossTypes : [];

            for (var i = 0; i < entities.size(); i++) {
                var ent = entities.get(i);
                if (!ent || !ent.isAlive()) continue;
                if (ent === player) continue;
                var typeStr = String(ent.type);

                var isTarget = false;
                if (targetTypes.length > 0) {
                    for (var t = 0; t < targetTypes.length; t++) {
                        if (typeStr === targetTypes[t] || typeStr.indexOf(targetTypes[t]) !== -1) {
                            isTarget = true;
                            break;
                        }
                    }
                } else {
                    var clsName = ent.getClass ? String(ent.getClass().getName()) : '';
                    if (clsName.indexOf('Boss') !== -1 || typeStr.indexOf('boss') !== -1 || typeStr.indexOf('youkaishomecoming') !== -1) {
                        isTarget = true;
                    }
                }

                if (isTarget) {
                    var distSq = ent.distanceToSqr(player);
                    if (distSq < nearestDistSq) {
                        nearestDistSq = distSq;
                        nearestBoss = ent;
                    }
                }
            }
            return nearestBoss;
        } catch (e) {
            return null;
        }
    }

    /**
     * 强化首领对玩家发起仇恨与弹幕战
     */
    function aggroBossToPlayer(boss, player) {
        if (!boss || !player) return;
        try {
            if (typeof boss.setTargetAndInitSession === 'function') {
                boss.setTargetAndInitSession(player);
            }
        } catch (e1) {}
        try {
            if (typeof boss.setTarget === 'function') {
                boss.setTarget(player);
            }
        } catch (e2) {}
        try {
            if (boss.targets && typeof boss.targets.add === 'function') {
                boss.targets.add(player);
            }
        } catch (e3) {}
        try {
            if (typeof boss.setLastHurtByMob === 'function') {
                boss.setLastHurtByMob(player);
            }
        } catch (e4) {}
    }

    /**
     * 每 5 ticks 调度与 HUD 状态机刷新
     */
    ServerEvents.tick(function (event) {
        var server = event.server;
        if (server.getTickCount() % 5 !== 0) return;

        // 1. 扫描在线玩家，自动挂载关卡特训会话（兼容指令直接进、传送门进、/reload 恢复）
        var onlinePlayers = server.getPlayers();
        for (var i = 0; i < onlinePlayers.size(); i++) {
            var pl = onlinePlayers.get(i);
            if (!pl) continue;
            var dim = String(pl.level.dimension);
            if (isStageDimension(dim)) {
                var stageId = getPlayerStageId(pl) || 'reimu_training_1';
                if (stageId && stageId.indexOf('reimu_training') === 0) {
                    var uStr = String(pl.getUuid());
                    // 仅当玩家没有任何活跃会话时才创建，若会话正在退出 (exiting) 则绝不重复创建！
                    if (!activeSessions[uStr]) {
                        createTrainingSession(server, pl, stageId);
                    }
                }
            }
        }

        // 2. 调度每个玩家的特训会话
        for (var pUuid in activeSessions) {
            var session = activeSessions[pUuid];
            if (!session) continue;
            var player = findOnlinePlayer(server, pUuid);
            if (!player) continue;

            var currentDim = String(player.level.dimension);

            // 如果玩家不在关卡维度了，说明已离开（正常通关退出、被击败退出、或非正常离场）
            if (!isStageDimension(currentDim)) {
                // 如果是正常结算后退出，session.phase 已经为 'exiting'，绝不二次结算！
                if (session.phase === 'countdown' || session.phase === 'battle') {
                    // 非正常离开，判定为逃跑/放弃
                    finishTrainingSession(server, player, session, false, false);
                }
                cleanupSessionBossbar(server, session);
                try {
                    player.persistentData.remove('dstage_current_stage');
                    player.persistentData.remove('cchat_training_stage_target');
                } catch (eClean) {}
                delete activeSessions[pUuid];
                continue;
            }

            // 如果会话已经结算并在等待传送退出中，保持静默，不再做任何处理
            if (session.phase === 'exiting' || session.phase === 'finished') {
                continue;
            }

            // 同步来自 startup_scripts 的擦弹计数（通过 persistentData 跨上下文保障）
            try {
                var liveGraze = player.persistentData.getInt('cchat_live_graze') || 0;
                if (liveGraze > session.grazeCount) {
                    session.grazeCount = liveGraze;
                }
            } catch (eSyncG) {}

            // 检查玩家是否败退 (youkaishomecoming:beaten)
            var isBeaten = false;
            try {
                if (player.getEffect('youkaishomecoming:beaten')) isBeaten = true;
            } catch (eB) {}

            if (isBeaten) {
                finishTrainingSession(server, player, session, true, true);
                continue;
            }

            // 阶段一：5秒战斗准备倒计时
            if (session.phase === 'countdown') {
                session.countdownTicks -= 5;
                var secLeft = Math.max(0, Math.ceil(session.countdownTicks / 20));
                var progressPercent = Math.min(100, Math.floor(((100 - session.countdownTicks) / 100) * 100));
                
                var barId = session.bossbarId;
                server.runCommandSilent('bossbar set ' + barId + ' name {"text":"' + (secLeft > 0 ? (secLeft + ' 秒后开始战斗……') : '战斗开始！') + '","color":"gold","bold":true}');
                server.runCommandSilent('bossbar set ' + barId + ' value ' + progressPercent);

                // 播放倒计时音效提示
                if (session.countdownTicks % 20 === 0 && secLeft > 0) {
                    safePlaySound(server, player, 'minecraft:block.note_block.hat', 0.8, 1.2);
                }

                // 保持关卡内 STG 战斗开启
                if (server.getTickCount() % 40 === 0) {
                    server.runCommandSilent('yhstg combat ' + player.getName().getString() + ' true');
                }

                if (session.countdownTicks <= 0) {
                    // 倒计时结束，清理 Bossbar，进入正式战斗！
                    cleanupSessionBossbar(server, session);
                    session.phase = 'battle';
                    session.running = true;
                    session.ticksElapsed = 0;

                    // 初始化玩家 STG 战斗状态
                    server.runCommandSilent('yhstg combat ' + player.getName().getString() + ' true');

                    // 搜寻并锁定早苗，使其对玩家发起仇恨攻击
                    var boss = findStageBossEntity(server, player, session.config);
                    if (boss) {
                        session.bossUuid = String(boss.getUuid());
                        session.bossEverFound = true;
                        aggroBossToPlayer(boss, player);
                    }
                    safePlaySound(server, player, 'minecraft:entity.ender_dragon.growl', 0.6, 1.5);
                }
                continue;
            }

            // 阶段二：45秒正式特训战斗
            if (session.phase === 'battle') {
                session.ticksElapsed += 5;
                var remainingSeconds = Math.max(0, Math.ceil((session.maxDurationTicks - session.ticksElapsed) / 20));

                // 轮询首领实体
                var boss = null;
                if (session.bossUuid) {
                    boss = getEntityByUuid(server, session.bossUuid);
                }
                if (!boss) {
                    boss = findStageBossEntity(server, player, session.config);
                    if (boss) {
                        session.bossUuid = String(boss.getUuid());
                        session.bossEverFound = true;
                    }
                }

                if (boss && boss.isAlive()) {
                    session.bossUuid = String(boss.getUuid());
                    session.bossEverFound = true;
                    if (!boss.persistentData.getBoolean('cchat_phantom_tagged')) {
                        boss.persistentData.putBoolean('cchat_phantom_tagged', true);
                        try {
                            boss.setCustomName(Component.literal('§b[幻影] §f' + (session.config.bossName || '首领')));
                            boss.setCustomNameVisible(true);
                        } catch (eName) {}
                    }
                    if (server.getTickCount() % 20 === 0) {
                        aggroBossToPlayer(boss, player);
                    }
                }

                // 每 10 tick 吸附一次幻影战斗区域内的所有掉落物至玩家背包
                if (server.getTickCount() % 10 === 0) {
                    vacuumStageDrops(server, player);
                }

                // 实时探测首领是否已被击破（支持 STG 弹幕击破、普通击杀、beaten 状态与残机状态）
                var isBossDefeated = false;
                if (boss) {
                    try {
                        if (typeof boss.isBeaten === 'function' && boss.isBeaten()) isBossDefeated = true;
                        if (boss.hasEffect('youkaishomecoming:beaten')) isBossDefeated = true;
                        if (typeof boss.getBeatenPhase === 'function' && boss.getBeatenPhase() > 0) isBossDefeated = true;
                        if (!boss.isAlive() || boss.isDeadOrDying() || (typeof boss.getHealth === 'function' && boss.getHealth() <= 0)) isBossDefeated = true;
                    } catch (eDef) {}
                }
                try {
                    if (player.persistentData.getBoolean('cchat_live_boss_defeated')) {
                        isBossDefeated = true;
                    }
                } catch (eSyncDef) {}

                if (isBossDefeated && session.bossEverFound) {
                    session.bossDefeated = true;
                    awardPhantomBossRewards(server, player, session, session.config, session.config.bossName || '首领');
                    finishTrainingSession(server, player, session, false, true);
                    continue;
                }

                // 检查硬要求时间是否已达到设定上限（默认 45 秒）
                if (session.ticksElapsed >= session.maxDurationTicks) {
                    finishTrainingSession(server, player, session, false, true);
                    continue;
                }

                var cfg = session.config || getStageConfig(session.stageId);
                var grazeTarget = cfg.grazeTarget || 100;
                var durationSec = cfg.durationSeconds || 45;
                var bossName = cfg.bossName || '首领';

                // 评定状态
                var cond1_Survive = (session.ticksElapsed >= session.maxDurationTicks);
                var cond2_Graze = (session.grazeCount >= grazeTarget);
                var cond3_Defeat = session.bossDefeated;

                // 实时 Actionbar 状态栏 (超时自动变色切换)
                var textTime = cond1_Survive
                    ? ('§a§m[存 活: ' + durationSec + 's]§r')
                    : ('§e[存 活: ' + remainingSeconds + 's/' + durationSec + 's]');

                var textGraze = cond2_Graze
                    ? ('§a§m[擦 弹: ' + session.grazeCount + '/' + grazeTarget + ']§r')
                    : ('§b[擦 弹: ' + session.grazeCount + '/' + grazeTarget + ']');

                var textDefeat = cond3_Defeat
                    ? ('§a§m[' + bossName + ': 击破]§r')
                    : ('§c[' + bossName + ': 击破]');

                var barText = textTime + '  ' + textGraze + '  ' + textDefeat;
                player.sendSystemMessage(Component.literal(barText), true);
            }
        }
    });

    // 注册自定义交互面板 (CreatureChat 交互气泡)
    // 注册自定义交互 (CreatureChat 面板: 下拉菜单或单选降级)
    // 注册自定义交互 (CreatureChat 面板: 下拉菜单或单选降级)
    if (KubeJSEventHelper && typeof KubeJSEventHelper.registerCustomDropdown === 'function') {
        KubeJSEventHelper.registerCustomDropdown(
            'cchat:training_select',
            '弹幕特训: 请选择关卡 ▼',
            function (inputJson) {
                var input = JSON.parse(inputJson || '{}');
                var server = getServer();
                var reimu = getEntityByUuid(server, input.npcId);
                var player = findOnlinePlayer(server, input.playerId);
                var stageId = input.input || input.argument || 'reimu_training_1';
                launchTrainingStage(reimu, player, stageId);
                return ''; // 返回空字符串，防止机械气泡覆盖角色台词与LLM输出
            },
            function (stateJson) {
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var entity = data.npcId ? getEntityByUuid(getServer(), data.npcId) : null;
                    if (entity) {
                        var t = String(entity.type);
                        return JSON.stringify(t === 'youkaishomecoming:shrine_maiden' || t.indexOf('shrine_maiden') !== -1);
                    }
                } catch (e) {}
                return 'true';
            },
            function (stateJson) {
                // 灵梦灵力必须 >= 30 才能开启特训菜单（否则按钮变灰）
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var entity = data.npcId ? getEntityByUuid(getServer(), data.npcId) : null;
                    var spirit = entity ? getReimuSpirit(entity) : 100;
                    return JSON.stringify(spirit >= TRAINING_SPIRIT_COST);
                } catch (e) {}
                return 'true';
            },
            function (stateJson) {
                // 动态构建下拉选项，根据好感度和灵力决定每项是否 enabled
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var entity = data.npcId ? getEntityByUuid(getServer(), data.npcId) : null;
                    var spirit = entity ? getReimuSpirit(entity) : 100;
                    var friendship = (typeof data.friendship === 'number') ? data.friendship : 1;
                    if (data.npcId && data.playerId && typeof KubeJSEventHelper.getFriendshipLevel === 'function') {
                        try {
                            var fs = KubeJSEventHelper.getFriendshipLevel(data.npcId, data.playerId);
                            if (typeof fs === 'number') friendship = fs;
                        } catch (eF) {}
                    }

                    var options = [
                        {
                            id: 'reimu_training_1',
                            label: '早苗「奇迹之夜」',
                            detail: (friendship < 1 ? '好感不足 (需 1★)' : (spirit < 30 ? '灵力不足 (需 30)' : '基础特训 | 需 1★')),
                            enabled: (friendship >= 1 && spirit >= 30)
                        },
                        {
                            id: 'reimu_training_2',
                            label: '魔理沙「Master Spark」',
                            detail: (friendship < 2 ? '好感不足 (需 2★)' : (spirit < 30 ? '灵力不足 (需 30)' : '3D超魔炮 | 需 2★')),
                            enabled: (friendship >= 2 && spirit >= 30)
                        },
                        {
                            id: 'reimu_training_3',
                            label: '蕾米莉亚「红色不夜城」',
                            detail: (friendship < 3 ? '好感不足 (需 3★)' : (spirit < 30 ? '灵力不足 (需 30)' : '时停弹幕阵 | 需 3★')),
                            enabled: (friendship >= 3 && spirit >= 30)
                        }
                    ];
                    return JSON.stringify(options);
                } catch (eOpt) {
                    return '[]';
                }
            },
            '消耗 30 灵力展开特训结界，点击选择挑战关卡',
            '灵梦灵力不足（需要至少 30 点灵力），请先投喂香油钱或贡品'
        );
    } else if (KubeJSEventHelper && typeof KubeJSEventHelper.registerCustomInteraction === 'function') {
        // 降级支持：分别注册单个按钮
        KubeJSEventHelper.registerCustomInteraction(
            'cchat:training_stage1',
            '弹幕特训: 早苗 (奇迹之夜)',
            function (inputJson) {
                var input = JSON.parse(inputJson || '{}');
                var server = getServer();
                var reimu = getEntityByUuid(server, input.npcId);
                var player = findOnlinePlayer(server, input.playerId);
                launchTrainingStage(reimu, player, 'reimu_training_1');
                return '';
            },
            function (stateJson) {
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var entity = data.npcId ? getEntityByUuid(getServer(), data.npcId) : null;
                    if (entity) {
                        var t = String(entity.type);
                        return JSON.stringify(t === 'youkaishomecoming:shrine_maiden' || t.indexOf('shrine_maiden') !== -1);
                    }
                } catch (e) {}
                return 'true';
            },
            function (stateJson) {
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var entity = data.npcId ? getEntityByUuid(getServer(), data.npcId) : null;
                    var spirit = entity ? getReimuSpirit(entity) : 100;
                    return JSON.stringify(spirit >= TRAINING_SPIRIT_COST);
                } catch (e) {}
                return 'true';
            },
            '消耗 30 灵力进入关卡 1（早苗）',
            '灵力不足（需要 30 灵力）'
        );
    }

    ServerEvents.commandRegistry(function (event) {
        var commands = event.commands;
        var args = event.arguments;

        function buildTrainingCommandTree() {
            return commands.literal('training')
                .executes(function (ctx) {
                    var p = null;
                    try { p = ctx.getSource().getPlayerOrException(); } catch (e) {}
                    if (p) tellSource(ctx.getSource(), getTrainingStatusText(p));
                    else tellSource(ctx.getSource(), '§7用法: /hcdrs training <status|reset|set|start> [player]');
                    return 1;
                })
                .then(commands.literal('status')
                    .executes(function (ctx) {
                        var p = ctx.getSource().getPlayerOrException();
                        tellSource(ctx.getSource(), getTrainingStatusText(p));
                        return 1;
                    })
                    .then(commands.argument('target', args.PLAYER.create(event))
                        .executes(function (ctx) {
                            var p = args.PLAYER.getResult(ctx, 'target');
                            tellSource(ctx.getSource(), getTrainingStatusText(p));
                            return 1;
                        })
                    )
                )
                .then(commands.literal('reset')
                    .executes(function (ctx) {
                        var p = ctx.getSource().getPlayerOrException();
                        resetDanmakuTraining(p);
                        tellSource(ctx.getSource(), '§a[博丽特训] 已成功重置您的弹幕特训阶段，并彻底剥离所有判定箱缩减与擦弹属性修饰符！');
                        return 1;
                    })
                    .then(commands.argument('target', args.PLAYER.create(event))
                        .executes(function (ctx) {
                            var p = args.PLAYER.getResult(ctx, 'target');
                            resetDanmakuTraining(p);
                            tellSource(ctx.getSource(), '§a[博丽特训] 已成功重置玩家 ' + p.getName().getString() + ' 的弹幕特训阶段与属性修饰符！');
                            return 1;
                        })
                    )
                )
                .then(commands.literal('set')
                    .then(commands.argument('stars', args.INTEGER.create(event))
                        .executes(function (ctx) {
                            var p = ctx.getSource().getPlayerOrException();
                            var st = args.INTEGER.getResult(ctx, 'stars');
                            var pData = p.persistentData;
                            pData.putBoolean('cchat_danmaku_s1_stage1', st >= 1);
                            pData.putBoolean('cchat_danmaku_s2_stage1', st >= 2);
                            pData.putBoolean('cchat_danmaku_s3_stage1', st >= 3);
                            pData.putInt('cchat_danmaku_stars_stage1', st);
                            applyDanmakuTrainingAttributes(p, st);
                            tellSource(ctx.getSource(), '§a[博丽特训] 已将您的特训星级设定为 ' + st + ' 星，并重新应用属性。');
                            return 1;
                        })
                        .then(commands.argument('target', args.PLAYER.create(event))
                            .executes(function (ctx) {
                                var p = args.PLAYER.getResult(ctx, 'target');
                                var st = args.INTEGER.getResult(ctx, 'stars');
                                var pData = p.persistentData;
                                pData.putBoolean('cchat_danmaku_s1_stage1', st >= 1);
                                pData.putBoolean('cchat_danmaku_s2_stage1', st >= 2);
                                pData.putBoolean('cchat_danmaku_s3_stage1', st >= 3);
                                pData.putInt('cchat_danmaku_stars_stage1', st);
                                applyDanmakuTrainingAttributes(p, st);
                                tellSource(ctx.getSource(), '§a[博丽特训] 已将玩家 ' + p.getName().getString() + ' 的特训星级设定为 ' + st + ' 星。');
                                return 1;
                            })
                        )
                    )
                )
                .then(commands.literal('start')
                    .executes(function (ctx) {
                        var p = ctx.getSource().getPlayerOrException();
                        tellSource(ctx.getSource(), '§e[特训] 正在直接开启关卡 reimu_training_1...');
                        p.persistentData.putString('dstage_current_stage', 'reimu_training_1');
                        p.persistentData.putString('cchat_training_stage_target', 'reimu_training_1');
                        ctx.getSource().getServer().runCommandSilent('execute as ' + p.getName().getString() + ' run dstage template start reimu_training_1');
                        return 1;
                    })
                    .then(commands.argument('stage', args.STRING.create(event))
                        .executes(function (ctx) {
                            var p = ctx.getSource().getPlayerOrException();
                            var stg = args.STRING.getResult(ctx, 'stage');
                            tellSource(ctx.getSource(), '§e[特训] 正在直接开启关卡 ' + stg + '...');
                            p.persistentData.putString('dstage_current_stage', stg);
                            p.persistentData.putString('cchat_training_stage_target', stg);
                            ctx.getSource().getServer().runCommandSilent('execute as ' + p.getName().getString() + ' run dstage template start ' + stg);
                            return 1;
                        })
                    )
                );
        }

        function buildSpiritCommandTree() {
            return commands.literal('spirit')
                .executes(function (ctx) {
                    var server = ctx.getSource().getServer();
                    var p = null;
                    try { p = ctx.getSource().getPlayerOrException(); } catch (e) {}
                    var reimu = findNearbyReimu(server, p);
                    if (!reimu) {
                        tellSource(ctx.getSource(), '§c[博丽神社·灵力] 附近未找到博丽灵梦实体，请确保博丽灵梦处于已加载区块。');
                        return 0;
                    }
                    var spirit = getReimuSpirit(reimu);
                    tellSource(ctx.getSource(), '§a[博丽神社·灵力] 博丽灵梦当前灵力值: §e' + spirit + ' §a/ 200');
                    return 1;
                })
                .then(commands.literal('get')
                    .executes(function (ctx) {
                        var server = ctx.getSource().getServer();
                        var p = null;
                        try { p = ctx.getSource().getPlayerOrException(); } catch (e) {}
                        var reimu = findNearbyReimu(server, p);
                        if (!reimu) {
                            tellSource(ctx.getSource(), '§c[博丽神社·灵力] 附近未找到博丽灵梦实体。');
                            return 0;
                        }
                        var spirit = getReimuSpirit(reimu);
                        tellSource(ctx.getSource(), '§a[博丽神社·灵力] 博丽灵梦当前灵力值: §e' + spirit + ' §a/ 200');
                        return 1;
                    })
                )
                .then(commands.literal('set')
                    .then(commands.argument('amount', args.INTEGER.create(event))
                        .executes(function (ctx) {
                            var server = ctx.getSource().getServer();
                            var p = null;
                            try { p = ctx.getSource().getPlayerOrException(); } catch (e) {}
                            var reimu = findNearbyReimu(server, p);
                            if (!reimu) {
                                tellSource(ctx.getSource(), '§c[博丽神社·灵力] 附近未找到博丽灵梦实体。');
                                return 0;
                            }
                            var amount = args.INTEGER.getResult(ctx, 'amount');
                            if (amount < 0) amount = 0;
                            if (amount > 200) amount = 200;
                            if (typeof global !== 'undefined' && global.reimuSpirit && typeof global.reimuSpirit.setValue === 'function') {
                                global.reimuSpirit.setValue(reimu, amount, 'admin_debug');
                            }
                            tellSource(ctx.getSource(), '§a[博丽神社·灵力] 已成功将博丽灵梦的灵力值设定为: §e' + amount + ' §a/ 200');
                            return 1;
                        })
                    )
                )
                .then(commands.literal('add')
                    .then(commands.argument('amount', args.INTEGER.create(event))
                        .executes(function (ctx) {
                            var server = ctx.getSource().getServer();
                            var p = null;
                            try { p = ctx.getSource().getPlayerOrException(); } catch (e) {}
                            var reimu = findNearbyReimu(server, p);
                            if (!reimu) {
                                tellSource(ctx.getSource(), '§c[博丽神社·灵力] 附近未找到博丽灵梦实体。');
                                return 0;
                            }
                            var amount = args.INTEGER.getResult(ctx, 'amount');
                            if (typeof global !== 'undefined' && global.reimuSpirit && typeof global.reimuSpirit.add === 'function') {
                                global.reimuSpirit.add(reimu, amount, 'admin_debug', 200);
                            }
                            var current = getReimuSpirit(reimu);
                            tellSource(ctx.getSource(), '§a[博丽神社·灵力] 已为博丽灵梦增加 ' + amount + ' 点灵力，当前: §e' + current + ' §a/ 200');
                            return 1;
                        })
                    )
                );
        }

        function buildCombatCommandTree() {
            return commands.literal('combat')
                .then(commands.literal('true')
                    .executes(function (ctx) {
                        var p = ctx.getSource().getPlayerOrException();
                        ctx.getSource().getServer().runCommandSilent('yhstg combat ' + p.getName().getString() + ' true');
                        tellSource(ctx.getSource(), '§a[STG战斗] 已强制启用您的 STG 战斗状态。');
                        return 1;
                    })
                    .then(commands.argument('target', args.PLAYER.create(event))
                        .executes(function (ctx) {
                            var p = args.PLAYER.getResult(ctx, 'target');
                            ctx.getSource().getServer().runCommandSilent('yhstg combat ' + p.getName().getString() + ' true');
                            tellSource(ctx.getSource(), '§a[STG战斗] 已为玩家 ' + p.getName().getString() + ' 强制启用 STG 战斗状态。');
                            return 1;
                        })
                    )
                )
                .then(commands.literal('false')
                    .executes(function (ctx) {
                        var p = ctx.getSource().getPlayerOrException();
                        ctx.getSource().getServer().runCommandSilent('yhstg combat ' + p.getName().getString() + ' false');
                        tellSource(ctx.getSource(), '§e[STG战斗] 已关闭您的 STG 战斗状态。');
                        return 1;
                    })
                    .then(commands.argument('target', args.PLAYER.create(event))
                        .executes(function (ctx) {
                            var p = args.PLAYER.getResult(ctx, 'target');
                            ctx.getSource().getServer().runCommandSilent('yhstg combat ' + p.getName().getString() + ' false');
                            tellSource(ctx.getSource(), '§e[STG战斗] 已为玩家 ' + p.getName().getString() + ' 关闭 STG 战斗状态。');
                            return 1;
                        })
                    )
                );
        }

        // 统一注册至 /hcdrs ... 以及兼容别名 /cchat ...
        event.register(commands.literal('hcdrs')
            .then(buildTrainingCommandTree())
            .then(buildSpiritCommandTree())
            .then(buildCombatCommandTree())
        );

        event.register(commands.literal('cchat')
            .then(buildTrainingCommandTree())
            .then(buildSpiritCommandTree())
            .then(buildCombatCommandTree())
        );
    });

    // 登录或跨维度同步属性保底
    PlayerEvents.loggedIn(function (event) {
        var player = event.player;
        if (!player) return;
        var pData = player.persistentData;
        var s1 = (pData.getBoolean('cchat_danmaku_s1_stage1') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s2_stage1') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s3_stage1') ? 1 : 0);
        var s2 = (pData.getBoolean('cchat_danmaku_s1_stage2') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s2_stage2') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s3_stage2') ? 1 : 0);
        var s3 = (pData.getBoolean('cchat_danmaku_s1_stage3') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s2_stage3') ? 1 : 0) + (pData.getBoolean('cchat_danmaku_s3_stage3') ? 1 : 0);
        var highestStar = Math.max(s1, Math.max(s2, s3));
        if (highestStar > 0) {
            applyDanmakuTrainingAttributes(player, highestStar);
        } else {
            removeDanmakuTrainingModifiers(player);
        }
    });

    global.reimuDanmakuTraining = {
        launchStage: launchTrainingStage,
        applyAttributes: applyDanmakuTrainingAttributes,
        reset: resetDanmakuTraining,
        getStatusText: getTrainingStatusText,
        createSession: createTrainingSession
    };

    // 关卡内敌机掉落物拦截：视为“灵梦印象里的幻影”，击破后其符卡与掉落物直接吸附到玩家背包
    EntityEvents.drops(function (event) {
        var entity = event.entity;
        if (!entity) return;
        var level = entity.level;
        if (!level || !isStageDimension(level.dimension)) return;

        var server = getServer();
        var player = null;
        var currentSession = null;
        for (var pUuid in activeSessions) {
            var s = activeSessions[pUuid];
            if (s && (s.phase === 'battle' || s.phase === 'countdown')) {
                var p = findOnlinePlayer(server, pUuid);
                if (p && isStageDimension(p.level.dimension)) {
                    player = p;
                    currentSession = s;
                    break;
                }
            }
        }
        if (!player) return;

        var drops = event.getDrops();
        if (!drops || drops.isEmpty()) return;

        var collectedCount = 0;
        for (var i = 0; i < drops.size(); i++) {
            var dropItem = drops.get(i);
            if (dropItem) {
                var stack = dropItem.getItem();
                if (stack && !stack.isEmpty()) {
                    player.give(stack);
                    collectedCount++;
                }
            }
        }
        drops.clear();

        if (collectedCount > 0) {
            safePlaySound(server, player, 'minecraft:entity.item.pickup', 0.6, 1.2);
        }
    });

    // 关卡内敌机死亡监听：若首领在 STG 关卡中被击杀，立即发放对应幻影符卡并吸附掉落物
    EntityEvents.death(function (event) {
        var entity = event.entity;
        if (!entity) return;
        var level = entity.level;
        if (!level || !isStageDimension(level.dimension)) return;

        var server = getServer();
        var player = null;
        var currentSession = null;
        for (var pUuid in activeSessions) {
            var s = activeSessions[pUuid];
            if (s && s.phase === 'battle') {
                var p = findOnlinePlayer(server, pUuid);
                if (p && isStageDimension(p.level.dimension)) {
                    player = p;
                    currentSession = s;
                    break;
                }
            }
        }
        if (!player || !currentSession) return;

        var cfg = currentSession.config || getStageConfig(currentSession.stageId);
        var bossTypes = cfg.bossTypes || [];
        var eType = String(entity.type);
        var isTargetBoss = false;

        if (currentSession.bossUuid && String(entity.getUuid()) === currentSession.bossUuid) {
            isTargetBoss = true;
        } else {
            for (var b = 0; b < bossTypes.length; b++) {
                if (eType === bossTypes[b] || eType.indexOf(bossTypes[b]) !== -1) {
                    isTargetBoss = true;
                    break;
                }
            }
        }

        if (isTargetBoss) {
            awardPhantomBossRewards(server, player, currentSession, cfg, cfg.bossName || '首领');
        } else {
            vacuumStageDrops(server, player);
        }
    });

})();
