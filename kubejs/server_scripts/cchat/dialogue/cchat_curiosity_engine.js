// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Universal CreatureChat Curiosity & Encounter Engine (通用好奇心与相遇引擎)
//
// 核心机制：
// 1. 初次相遇 (First Encounter)：玩家与任意启用了智能的 NPC 初次会面时，赋予强好奇冲量，促成 NPC 自发打招呼。
// 2. 久别重逢 (Reunion)：相隔大半个游戏天（>=12,000 tick）未在该 NPC 附近出现时，再次靠近激发重逢寒暄冲量。
// 3. 互动脱敏与慢恢复 (Curiosity Fatigue & Slow Recharge)：对周围方块破坏/放置、奇物交互等事件，先高频激发
//    好奇心，短时间内重复动作逐级脱敏衰减（避免复读机），停止动作后随时间缓慢恢复好奇心。

(function () {
    'use strict';

    var helper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie ? com.owlmaddie.events.KubeJSEventHelper : null);

    var ChatDataManagerClass = null;
    var AutoChatSchedulerClass = null;
    try { ChatDataManagerClass = Java.loadClass('com.owlmaddie.chat.ChatDataManager'); } catch (e) {}
    try { AutoChatSchedulerClass = Java.loadClass('com.owlmaddie.scheduler.AutoChatScheduler'); } catch (e) {}

    // 参数配置 (通用规则，不针对任何特定角色或场景)
    var CONFIG = {
        scanIntervalTicks: 20,           // 扫描视野与相遇的间隔 (1秒一次)
        encounterRadius: 8.0,            // 初见与重逢的触发半径 (格)
        actionRadius: 10.0,              // 玩家动作（方块/物品）的好奇感应半径 (格)
        reunionThresholdTicks: 12000,    // 判定为“长久分别”的最小间隔 (半个MC天，约10分钟)
        curiosityRechargeTicks: 200,     // 好奇心脱敏疲劳值每恢复1点所需的冷却 ticks (10秒)
        
        // Urge 冲量设定
        firstEncounterBoost: 110.0,      // 初次见面冲量 (直接破百，唤醒第一声问候)
        reunionBoost: 75.0,              // 久别重逢冲量 (强力抬升)
        baseActionBoost: 35.0,           // 基础新奇动作冲量

        debug: false
    };

    // 内存运行时状态: [npcId][playerId] -> { firstMet, lastSeenTick, lastActionTick, fatigue }
    var memoryStore = {};

    function log(msg) {
        if (CONFIG.debug) {
            console.info('[CuriosityEngine] ' + msg);
        }
    }

    function getOrCreateState(npcId, playerId, currentTick) {
        if (!memoryStore[npcId]) memoryStore[npcId] = {};
        if (!memoryStore[npcId][playerId]) {
            memoryStore[npcId][playerId] = {
                firstMet: false,
                lastSeenTick: currentTick,
                lastActionTick: 0,
                fatigue: 0
            };
        }
        return memoryStore[npcId][playerId];
    }

    function getChatData(npcId) {
        if (!ChatDataManagerClass) return null;
        try {
            var mgr = ChatDataManagerClass.getServerInstance();
            return mgr ? mgr.getOrCreateChatData(npcId) : null;
        } catch (e) {
            return null;
        }
    }

    function isEligibleNpc(entity) {
        if (!entity || !entity.isAlive() || entity.isRemoved()) return false;
        if (!helper) return false;
        var idStr = entity.getStringUuid ? entity.getStringUuid() : entity.getUuid().toString();
        try {
            if (!helper.isEntityAllowed(entity)) return false;
            // Enabled/developable permits future enrollment; it is not identity.
            return typeof helper.hasCharacterSheet === 'function'
                && helper.hasCharacterSheet(String(idStr)) === true;
        } catch (e) {
            return false;
        }
    }

    function wakeUpScheduler() {
        if (AutoChatSchedulerClass && typeof AutoChatSchedulerClass.requestImmediateEvaluation === 'function') {
            try {
                AutoChatSchedulerClass.requestImmediateEvaluation();
            } catch (e) {}
        }
    }

    // 1 & 2. 空间扫描：处理初次相遇与久别重逢
    function onServerTick(server) {
        var currentTick = server.getTickCount();
        if (currentTick % CONFIG.scanIntervalTicks !== 0) return;

        var players = server.getPlayerList().getPlayers();
        for (var i = 0; i < players.size(); i++) {
            var player = players.get(i);
            if (!player || !player.isAlive() || player.isSpectator()) continue;

            var playerId = player.getStringUuid ? player.getStringUuid() : player.getUuid().toString();
            var pName = player.getName().getString();
            var level = player.getLevel();
            var box = player.getBoundingBox().inflate(CONFIG.encounterRadius);
            var nearbyEntities = level.getEntitiesWithin(box);

            for (var j = 0; j < nearbyEntities.size(); j++) {
                var npc = nearbyEntities.get(j);
                if (!isEligibleNpc(npc)) continue;

                var npcId = npc.getStringUuid ? npc.getStringUuid() : npc.getUuid().toString();
                var state = getOrCreateState(npcId, playerId, currentTick);
                var data = getChatData(npcId);
                if (!data) continue;

                // 若之前从未交互过消息
                var hasPreviousMessages = data.previousMessages && !data.previousMessages.isEmpty();

                // 【预期 1：初次相遇】
                if (!state.firstMet && !hasPreviousMessages) {
                    state.firstMet = true;
                    state.lastSeenTick = currentTick;

                    data.recordAmbientPerception('第一次注意到有旅行者 ' + pName + ' 走近了身边');
                    if (helper) {
                        var targetThresh = helper.getTalkUrgeThreshold(npcId);
                        var boost = (targetThresh > 0 ? targetThresh : 100.0) * 1.15;
                        helper.addTalkUrge(npcId, boost);
                    }
                    wakeUpScheduler();
                    log('Triggered FIRST_ENCOUNTER for NPC ' + npcId + ' towards ' + pName);
                    continue;
                }

                // 标记已见过
                state.firstMet = true;

                // 【预期 2：久别重逢】
                var elapsedSinceLastSeen = currentTick - state.lastSeenTick;
                if (elapsedSinceLastSeen >= CONFIG.reunionThresholdTicks) {
                    state.lastSeenTick = currentTick;

                    data.recordAmbientPerception('已经很长一段时间没有在此处见到 ' + pName + ' 了，对方此时再次出现在周围');
                    if (helper) {
                        helper.addTalkUrge(npcId, CONFIG.reunionBoost);
                    }
                    wakeUpScheduler();
                    log('Triggered REUNION for NPC ' + npcId + ' towards ' + pName + ' (elapsed ' + elapsedSinceLastSeen + 't)');
                    continue;
                }

                // 常规刷新平滑感知时间（玩家一直在附近时持续刷新，保持紧凑）
                state.lastSeenTick = currentTick;
            }
        }
    }

    // 【预期 3：新奇动作好奇心与脱敏/缓慢恢复】
    function triggerCuriosityPulse(player, actionDescription) {
        if (!player || !player.isAlive()) return;
        var server = player.getServer();
        if (!server) return;
        var currentTick = server.getTickCount();
        var playerId = player.getStringUuid ? player.getStringUuid() : player.getUuid().toString();
        var pName = player.getName().getString();
        var level = player.getLevel();

        var box = player.getBoundingBox().inflate(CONFIG.actionRadius);
        var nearbyEntities = level.getEntitiesWithin(box);

        for (var j = 0; j < nearbyEntities.size(); j++) {
            var npc = nearbyEntities.get(j);
            if (!isEligibleNpc(npc)) continue;

            var npcId = npc.getStringUuid ? npc.getStringUuid() : npc.getUuid().toString();
            var state = getOrCreateState(npcId, playerId, currentTick);
            var data = getChatData(npcId);
            if (!data) continue;

            // 1. 好奇心疲劳慢恢复计算 (Recharge)
            if (state.lastActionTick > 0) {
                var idleTicks = currentTick - state.lastActionTick;
                var recoveredPoints = Math.floor(idleTicks / CONFIG.curiosityRechargeTicks);
                if (recoveredPoints > 0) {
                    state.fatigue = Math.max(0, state.fatigue - recoveredPoints);
                }
            }

            // 2. 脱敏乘数曲线: 0 -> 1.0x, 1 -> 0.6x, 2 -> 0.25x, >=3 -> 0x (彻底脱敏)
            var multiplier = 1.0;
            if (state.fatigue === 1) multiplier = 0.6;
            else if (state.fatigue === 2) multiplier = 0.25;
            else if (state.fatigue >= 3) multiplier = 0.0;

            state.lastActionTick = currentTick;
            state.lastSeenTick = currentTick;
            state.fatigue += 1; // 疲劳累加

            if (multiplier <= 0.0) {
                log('NPC ' + npcId + ' desensitized to actions from ' + pName + ' (fatigue ' + state.fatigue + ')');
                continue;
            }

            var delta = CONFIG.baseActionBoost * multiplier;
            data.recordAmbientPerception('注意到 ' + pName + ' 在近处' + actionDescription);
            if (helper) {
                helper.addTalkUrge(npcId, delta);
            }
            wakeUpScheduler();
            log('Triggered CURIOSITY_PULSE for NPC ' + npcId + ' delta=' + delta.toFixed(1) + ' (fatigue=' + state.fatigue + ')');
        }
    }

    // 事件挂载 (监听方块破坏、放置与特殊物品右键使用)
    if (typeof ServerEvents !== 'undefined') {
        if (typeof ServerEvents.tick === 'function') {
            ServerEvents.tick(function (event) {
                onServerTick(event.server);
            });
        }
    }

    if (typeof BlockEvents !== 'undefined') {
        // 方块破坏
        if (typeof BlockEvents.broken === 'function') {
            BlockEvents.broken(function (event) {
                if (event.player && event.block) {
                    var bName = event.block.id;
                    triggerCuriosityPulse(event.player, '破坏了方块 ' + bName);
                }
            });
        }
        // 方块放置
        if (typeof BlockEvents.placed === 'function') {
            BlockEvents.placed(function (event) {
                if (event.player && event.block) {
                    var bName = event.block.id;
                    triggerCuriosityPulse(event.player, '放置了方块 ' + bName);
                }
            });
        }
    }

    if (typeof ItemEvents !== 'undefined') {
        // 物品使用/右键激发好奇
        if (typeof ItemEvents.rightClicked === 'function') {
            ItemEvents.rightClicked(function (event) {
                if (event.player && event.item && !event.item.isEmpty()) {
                    var item = event.item;
                    // 对稀有/非平凡物品优先激发
                    var id = item.getId();
                    if (id.indexOf('spell') !== -1 || id.indexOf('magic') !== -1 || id.indexOf('book') !== -1 || item.getRarity().name() !== 'COMMON') {
                        triggerCuriosityPulse(event.player, '手持并使用了引人注目的物品 ' + item.getHoverName().getString());
                    }
                }
            });
        }
    }

    // 暴露全局 API 供其他子系统或技能脚本随时手动激发好奇冲量
    if (typeof global !== 'undefined') {
        global.cchatCuriosity = {
            trigger: function (player, desc) {
                triggerCuriosityPulse(player, desc);
            },
            getFatigue: function (npcId, playerId) {
                if (memoryStore[npcId] && memoryStore[npcId][playerId]) {
                    return memoryStore[npcId][playerId].fatigue;
                }
                return 0;
            },
            resetFatigue: function (npcId, playerId) {
                if (memoryStore[npcId] && memoryStore[npcId][playerId]) {
                    memoryStore[npcId][playerId].fatigue = 0;
                }
            }
        };
    }

    console.info('[CreatureChat] Universal Curiosity & Encounter Engine initialized.');
})();
