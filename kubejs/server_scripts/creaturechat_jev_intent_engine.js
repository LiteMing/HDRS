// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Orthogonal FSM State Transition & Lifecycle Engine for CreatureChat
// 架构遵循 docs/ARCHITECTURE.md 北极星原则：
// 彻底解耦“关闭当前状态(exit_current)”与“启用新状态(enter_action)”，杜绝动作组合爆炸。

(function () {
    'use strict';

    function log(msg) {
        console.info('[cchatFSM] ' + msg);
    }

    function getServer() {
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function getEntityByUuid(uuidStr) {
        var server = getServer();
        if (!server || !uuidStr) return null;
        try {
            var UUID = Java.loadClass('java.util.UUID');
            var uuid = UUID.fromString(uuidStr);
            for (var level of server.getAllLevels()) {
                var entity = level.getEntity(uuid);
                if (entity) return entity;
            }
        } catch (e) {}
        return null;
    }

    function getPlayerByUuid(uuidStr) {
        var server = getServer();
        if (!server || !uuidStr) return null;
        try {
            var UUID = Java.loadClass('java.util.UUID');
            var uuid = UUID.fromString(uuidStr);
            return server.getPlayerList().getPlayer(uuid);
        } catch (e) {}
        return null;
    }

    // =========================================================================
    // 1. 全局状态机生命周期调度核心 (FSM Lifecycle Core)
    // =========================================================================
    var cchatFSM = {
        // 当前支持被关闭的底层任务注册表
        activeTaskExitHooks: {},

        // 注册特定状态机的退出生命周期钩子
        registerExitHook: function (taskTag, hookFn) {
            this.activeTaskExitHooks[taskTag] = hookFn;
        },

        // 获取实体当前处于活跃状态的任务列表
        getActiveStates: function (entity) {
            var states = [];
            if (!entity || !entity.tags) return states;
            for (var tag in this.activeTaskExitHooks) {
                if (entity.tags.contains(tag)) {
                    states.push(tag);
                }
            }
            return states;
        },

        // 原子操作 1：退出实体当前所有活跃底层状态
        exitCurrentState: function (entity) {
            if (!entity) return;
            log('Executing exitCurrentState on entity: ' + entity.uuid);

            // 1. 调用所有匹配任务的 OnExit 钩子
            for (var tag in this.activeTaskExitHooks) {
                if (entity.tags && entity.tags.contains(tag)) {
                    try {
                        this.activeTaskExitHooks[tag](entity);
                    } catch (e) {
                        console.warn('[cchatFSM] Error executing exit hook for tag ' + tag + ': ' + e);
                    }
                }
            }

            // 2. 通用底层移动与寻路清空
            if (entity.navigation) {
                entity.navigation.stop();
            }
        },

        // 原子操作 2：进入指定的全新动作/状态
        enterAction: function (entity, player, actionId) {
            if (!entity || !actionId) return;
            log('Executing enterAction [' + actionId + '] on entity: ' + entity.uuid);

            var npcId = String(entity.uuid);

            // 动作 A：向玩家讨要/索取礼物与食物 (REQUEST_GIFT)
            if (actionId === 'REQUEST_GIFT') {
                if (player && entity.lookControl) {
                    entity.lookControl.setLookAt(player, 30.0, 30.0);
                }
                try {
                    var ChatDataManager = Java.loadClass('com.owlmaddie.chat.ChatDataManager');
                    var chatData = ChatDataManager.getServerInstance().getOrCreateChatData(npcId);
                    if (chatData && player) {
                        var pName = player.name ? (typeof player.name.getString === 'function' ? player.name.getString() : String(player.name)) : 'Player';
                        chatData.beginGiftPresentation(String(player.uuid), pName, '', entity.level.server.tickCount);

                        var Particles = Java.loadClass('com.owlmaddie.particle.Particles');
                        var ParticleEmitter = Java.loadClass('com.owlmaddie.particle.ParticleEmitter');
                        ParticleEmitter.emitCreatureParticle(entity.level, entity, Particles.GIFT_REQUEST_PARTICLE, 0.35, 4);
                    }
                } catch (eG) {
                    console.warn('[cchatFSM] Failed to beginGiftPresentation: ' + eG);
                }
                return;
            }

            // 动作 B：入座休息或喝茶 (SIT_DOWN)
            if (actionId === 'SIT_DOWN') {
                if (global.reimuTea && typeof global.reimuTea.sitDown === 'function') {
                    global.reimuTea.sitDown(entity, player);
                }
                return;
            }

            // 动作 C：跟随玩家冒险 (FOLLOW)
            if (actionId === 'FOLLOW') {
                if (global.reimuAdventure && typeof global.reimuAdventure.startFollowing === 'function') {
                    global.reimuAdventure.startFollowing(entity, player);
                }
                return;
            }

            log('Unknown actionId to enter: ' + actionId);
        },

        // 正交状态转移执行器
        applyTransition: function (entity, player, plan) {
            if (!plan || !plan.need_transition) return;

            log('Applying Transition Plan: exit_current=' + plan.exit_current + ', enter_action=' + plan.enter_action);

            // 步骤 1：若需要关闭当前状态，执行退出钩子
            if (plan.exit_current) {
                this.exitCurrentState(entity);
            }

            // 步骤 2：若指定了新状态，执行进入动作
            if (plan.enter_action) {
                this.enterAction(entity, player, plan.enter_action);
            }
        }
    };

    // 默认内置注册：灵梦博丽厨房做饭状态
    cchatFSM.registerExitHook('cchat_reimu_cooking', function (entity) {
        if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
            global.reimuFeed.stop(entity);
        }
    });

    // 默认内置注册：灵梦就座喝茶状态
    cchatFSM.registerExitHook('cchat_reimu_sitting', function (entity) {
        if (entity.isPassenger()) {
            entity.stopRiding();
        }
    });

    // 导出全局
    if (typeof global !== 'undefined') {
        global.cchatFSM = cchatFSM;
    }

    // =========================================================================
    // 2. 默认决策通道（Default Track: Post-LLM 自然对话标签解析器）
    // 开箱即用，无需任何后台 Jev 或额外进程
    // =========================================================================
    var helper = (typeof CreatureChatEvents !== 'undefined') ? CreatureChatEvents : null;
    if (!helper) {
        try { helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (ignored) {}
    }

    // 解析 LLM 生成内容中的正交状态转移标记
    // 支持格式：%%fsm:{"exit":true,"enter":"REQUEST_GIFT"}%% 或 %%fsm:exit%% 或 %%fsm:enter=REQUEST_GIFT%%
    function parseFsmTagFromText(text) {
        if (!text) return null;
        var plan = { need_transition: false, exit_current: false, enter_action: null };

        // 格式 1：JSON 形式 %%fsm:{...}%%
        var jsonRegex = /%%fsm:(\{.*?\})%%/;
        var jsonMatch = text.match(jsonRegex);
        if (jsonMatch && jsonMatch[1]) {
            try {
                var parsed = JSON.parse(jsonMatch[1]);
                plan.need_transition = true;
                plan.exit_current = !!(parsed.exit || parsed.exit_current);
                plan.enter_action = parsed.enter || parsed.enter_action || null;
                return plan;
            } catch (e) {}
        }

        // 格式 2：简洁键值形式 %%fsm:exit,REQUEST_GIFT%% 或 %%fsm:exit%%
        var simpleRegex = /%%fsm:([a-zA-Z0-9_,+=]+)%%/;
        var simpleMatch = text.match(simpleRegex);
        if (simpleMatch && simpleMatch[1]) {
            var tokens = simpleMatch[1].split(/[,+]/);
            for (var i = 0; i < tokens.length; i++) {
                var tok = tokens[i].trim();
                if (tok.toLowerCase() === 'exit') {
                    plan.need_transition = true;
                    plan.exit_current = true;
                } else if (tok) {
                    plan.need_transition = true;
                    plan.enter_action = tok;
                }
            }
            if (plan.need_transition) return plan;
        }

        return null;
    }

    // 清理文本中的 %%fsm:...%% 标记，防止展示给玩家
    function cleanFsmTags(text) {
        if (!text) return text;
        return text.replace(/%%fsm:.*?%%/g, '').trim();
    }

    // =========================================================================
    // 3. 可选加速外挂通道（Opt-in Track: Jev / OpenJev Fast Reflex）
    // 默认关闭，仅当高级玩家/整合包作者显式配置启用时激活
    // =========================================================================
    var JEV_OPT_IN_CONFIG = {
        enabled: false, // 默认关闭，零开销
        endpoint: 'http://127.0.0.1:1234/v1/systemone',
        timeoutMs: 800
    };

    if (typeof global !== 'undefined') {
        global.cchatFSM.optInConfig = JEV_OPT_IN_CONFIG;
        global.cchatFSM.parseTag = parseFsmTagFromText;
        global.cchatFSM.cleanTags = cleanFsmTags;
    }

    // =========================================================================
    // 4. 事件监听挂接
    // =========================================================================
    if (helper) {
        // A. 默认通道：监听主 LLM 回复完成事件
        if (typeof helper.onReceiveMessage === 'function') {
            helper.onReceiveMessage(function (event) {
                var rawMessage = String(event.message || '');
                var plan = parseFsmTagFromText(rawMessage);
                if (plan && plan.need_transition) {
                    var entity = getEntityByUuid(String(event.entityId || ''));
                    var player = getPlayerByUuid(String(event.playerId || ''));
                    if (entity) {
                        cchatFSM.applyTransition(entity, player, plan);
                    }
                    // 清理向气泡显示的文本
                    event.message = cleanFsmTags(rawMessage);
                }
            });
        }

        // B. 可选外挂通道：玩家按回车瞬间极速反射
        if (typeof helper.onPlayerSendMessage === 'function') {
            helper.onPlayerSendMessage(function (event) {
                if (!JEV_OPT_IN_CONFIG.enabled) return;

                var rawMessage = String(event.message || '').trim();
                var entity = getEntityByUuid(String(event.entityId || ''));
                var player = getPlayerByUuid(String(event.playerId || ''));
                if (!rawMessage || !entity) return;

                // 若开启了 Jev 外部服务，此处可异步发起判定并在 20ms 内先发制人
                // 默认保持关闭，不产生任何副作用
            });
        }
    }

    log('Orthogonal FSM Lifecycle Engine loaded successfully.');
})();
