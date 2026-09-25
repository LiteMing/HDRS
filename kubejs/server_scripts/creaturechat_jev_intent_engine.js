// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Jev Three-Stage Semantic Pipeline & Orthogonal FSM Engine
// 架构遵循 docs/ARCHITECTURE.md 北极星原则：
// 1. 第一阶段 (Pre-Reflex): 高确信度毫秒级抢跑动作；争议/恶搞输出 defer (推迟)；
// 2. 第二阶段 (Pure Actor): 主 Chat 模型自由角色扮演，零格式负担，纯文本输出；
// 3. 第三阶段 (Post-Verification): 若前置 defer，由 Jev 结合 NPC 台词终审裁决。

(function () {
    'use strict';

    function log(msg) {
        if (JEV_CONFIG.debug) {
            console.info('[JevPipeline] ' + msg);
        }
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
    // 1. 全局配置
    // =========================================================================
    var JEV_CONFIG = {
        enabled: true, // 默认是否启用 Jev 外挂
        endpoint: 'http://127.0.0.1:1234/v1/chat/completions',
        model: 'gemma-4-e4b-it',
        timeoutMs: 1500,
        debug: true
    };

    // =========================================================================
    // 2. 全局状态机生命周期调度核心 (FSM Lifecycle Core)
    // =========================================================================
    var cchatFSM = {
        activeTaskExitHooks: {},

        registerExitHook: function (taskTag, hookFn) {
            this.activeTaskExitHooks[taskTag] = hookFn;
        },

        exitCurrentState: function (entity) {
            if (!entity) return;
            log('Executing exitCurrentState on entity: ' + entity.uuid);
            for (var tag in this.activeTaskExitHooks) {
                if (entity.tags && entity.tags.contains(tag)) {
                    try {
                        this.activeTaskExitHooks[tag](entity);
                    } catch (e) {
                        console.warn('[cchatFSM] Error executing exit hook for tag ' + tag + ': ' + e);
                    }
                }
            }
            if (entity.navigation) {
                entity.navigation.stop();
            }
        },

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

        applyTransition: function (entity, player, plan) {
            if (!plan || !plan.need_transition) return;
            log('Applying Transition Plan: exit_current=' + plan.exit_current + ', enter_action=' + plan.enter_action);

            if (plan.exit_current) {
                this.exitCurrentState(entity);
            }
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

    // =========================================================================
    // 3. Jev 本地轻量模型异步交互协议 (基于 HttpService)
    // =========================================================================
    function queryJevModel(systemPrompt, userPrompt) {
        try {
            var HttpService = Java.loadClass('vibe.liteming.llmjs.http.HttpService');
            var Collections = Java.loadClass('java.util.Collections');
            var TimeUnit = Java.loadClass('java.util.concurrent.TimeUnit');

            var payload = JSON.stringify({
                model: JEV_CONFIG.model,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                temperature: 0.0,
                max_tokens: 16
            });

            var headers = Collections.singletonMap('Content-Type', 'application/json');
            var future = HttpService.INSTANCE.postAsync(JEV_CONFIG.endpoint, payload, headers, JEV_CONFIG.timeoutMs);
            var result = future.get(JEV_CONFIG.timeoutMs, TimeUnit.MILLISECONDS);

            if (result && result.isSuccess()) {
                var json = JSON.parse(result.body());
                if (json && json.choices && json.choices[0] && json.choices[0].message) {
                    return String(json.choices[0].message.content || '').trim();
                }
            }
        } catch (e) {
            console.warn('[JevPipeline] Jev query failed: ' + e);
        }
        return null;
    }

    // =========================================================================
    // 4. 三阶段管线控制逻辑 (Three-Stage Pipeline)
    // =========================================================================

    // 记录处于推迟裁决 (deferred) 状态的上下文：npcId -> { playerId, userMessage, timestamp }
    var deferredSessions = {};

    var PRE_REFLEX_SYSTEM_PROMPT =
`你是NPC状态机原子决策器。NPC当前正在【厨房做饭】。
请根据玩家的话，判断是否需要状态转移。
候选操作格式：
- exit:REQUEST_GIFT (高确信度：停止做饭并索要正常食物，如便当/烤肉/苹果/寿司)
- exit:SIT_DOWN (高确信度：停止做饭并入座休息喝茶)
- exit:none (高确信度：纯停止做饭立正待命，如"先别忙了"、"站住")
- defer (推迟决定：投喂腐肉/毒土豆/蜘蛛眼等争议实体、调侃、或态度不明确，需要交由NPC对话表态后再终审)
- keep (保持做饭：双重否定催促做饭、夸奖做饭、以及红石/挖矿等无关闲聊)

示范：
输入："别做饭了，吃我这个便当" -> exit:REQUEST_GIFT
输入："别烧了，给你块腐肉尝尝" -> defer
输入："别忙了，站住" -> exit:none
输入："千万别熄火，快点煮" -> keep
输入："箱子里的东西坏了" -> keep

严格只输出一行标识，禁止任何解释！`;

    var POST_VERIFY_SYSTEM_PROMPT =
`你是NPC状态机终审裁决器。之前因为玩家提出了争议或调侃食物，进入推迟判定。
现在NPC已经根据角色性格作出了回复。
请结合【玩家的话】与【NPC的实际回复】，裁决最终是否切换状态：
- exit:REQUEST_GIFT (NPC在台词中接受了，愿意收下礼物)
- keep (NPC在台词中愤怒拒绝、嫌弃或不接受，状态保持做饭)

示范：
玩家："吃我这个腐肉" / NPC："滚！谁要吃恶心的腐肉！" -> keep
玩家："吃我这个腐肉" / NPC："虽然是腐肉……但真的好饿啊……拿来吧。" -> exit:REQUEST_GIFT

严格只输出一行标识，禁止任何解释！`;

    // 第一阶段：Pre-Reflex 快速反射
    function handlePreReflex(entity, player, message) {
        var npcId = String(entity.uuid);
        delete deferredSessions[npcId]; // 清空旧推迟状态

        // 仅在当前正处于做饭等活跃状态时进行决策
        var isCooking = entity.tags && entity.tags.contains('cchat_reimu_cooking');
        if (!isCooking && global.reimuFeed && global.reimuFeed.getStatus) {
            var st = global.reimuFeed.getStatus(entity, entity.level.server);
            if (st && st.task && st.task.phase && st.task.phase.indexOf('cooking') >= 0) {
                isCooking = true;
            }
        }
        if (!isCooking) return;

        var t0 = Date.now();
        var rawDecision = queryJevModel(PRE_REFLEX_SYSTEM_PROMPT, '玩家说："' + message + '"\n决策结果：');
        var elapsed = Date.now() - t0;
        log('Pre-Reflex (' + elapsed + 'ms): "' + message + '" -> ' + rawDecision);

        if (!rawDecision) return;

        // 1. 命中推迟 (defer)
        if (rawDecision.indexOf('defer') >= 0) {
            log('Decision deferred! Waiting for NPC chat reaction.');
            deferredSessions[npcId] = {
                playerId: String(player ? player.uuid : ''),
                userMessage: message,
                timestamp: Date.now()
            };
            return;
        }

        // 2. 命中保持 (keep)
        if (rawDecision.indexOf('keep') >= 0) {
            log('Decision: keep. No FSM action.');
            return;
        }

        // 3. 高确信度秒级执行动作
        var plan = { need_transition: true, exit_current: false, enter_action: null };
        if (rawDecision.indexOf('exit:REQUEST_GIFT') >= 0) {
            plan.exit_current = true;
            plan.enter_action = 'REQUEST_GIFT';
        } else if (rawDecision.indexOf('exit:SIT_DOWN') >= 0) {
            plan.exit_current = true;
            plan.enter_action = 'SIT_DOWN';
        } else if (rawDecision.indexOf('exit:none') >= 0) {
            plan.exit_current = true;
            plan.enter_action = null;
        }

        if (plan.exit_current || plan.enter_action) {
            cchatFSM.applyTransition(entity, player, plan);

            // 注入身体已动先验事实
            try {
                if (helper && helper.emitPerceptionFixture) {
                    var fixture = {
                        fixtureId: 'jev_fact_' + npcId,
                        producer: 'cchat:jev_pipeline',
                        subject: { type: 'entity', id: npcId },
                        observerNpcId: npcId,
                        playerId: String(player ? player.uuid : ''),
                        observedAt: Date.now(),
                        expiresAt: Date.now() + 15000,
                        dimension: 'minecraft:overworld',
                        authority: 'P1_LOCAL_ENHANCED',
                        confidence: 1.0,
                        summary: '[先验事实：听到玩家的话，你下意识已经停下了手头的做饭活并转过身来，正在等待玩家互动。请据此自然回复。]'
                    };
                    helper.emitPerceptionFixture(npcId, JSON.stringify(fixture));
                }
            } catch (eF) {}
        }
    }

    // 第三阶段：Post-Verification 终审验收
    function handlePostVerification(entity, player, npcReply) {
        var npcId = String(entity.uuid);
        var session = deferredSessions[npcId];
        if (!session) return; // 未曾推迟，无需终审

        delete deferredSessions[npcId]; // 消费该推迟会话

        // 检查超时 (超过 20 秒算失效)
        if (Date.now() - session.timestamp > 20000) return;

        var t0 = Date.now();
        var verifyPrompt = '玩家："' + session.userMessage + '"\nNPC回复："' + npcReply + '"\n裁决结果：';
        var finalDecision = queryJevModel(POST_VERIFY_SYSTEM_PROMPT, verifyPrompt);
        var elapsed = Date.now() - t0;
        log('Post-Verification (' + elapsed + 'ms): final -> ' + finalDecision);

        if (finalDecision && finalDecision.indexOf('exit:REQUEST_GIFT') >= 0) {
            log('Post-Verification approved! Executing gift request.');
            cchatFSM.applyTransition(entity, player, {
                need_transition: true,
                exit_current: true,
                enter_action: 'REQUEST_GIFT'
            });
        } else {
            log('Post-Verification rejected or keep. NPC stays in current state.');
        }
    }

    // =========================================================================
    // 5. 事件监听挂接
    // =========================================================================
    var helper = (typeof CreatureChatEvents !== 'undefined') ? CreatureChatEvents : null;
    if (!helper) {
        try { helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (ignored) {}
    }

    if (helper) {
        // 第一阶段挂钩：玩家按回车发送消息 (Pre-Reflex)
        if (typeof helper.onPlayerSendMessage === 'function') {
            helper.onPlayerSendMessage(function (event) {
                if (!JEV_CONFIG.enabled) return;
                var rawMessage = String(event.message || '').trim();
                var entity = getEntityByUuid(String(event.entityId || ''));
                var player = getPlayerByUuid(String(event.playerId || ''));
                if (rawMessage && entity) {
                    handlePreReflex(entity, player, rawMessage);
                }
            });
        }

        // 第三阶段挂钩：NPC 纯文本回复送达 (Post-Verification)
        if (typeof helper.onReceiveMessage === 'function') {
            helper.onReceiveMessage(function (event) {
                if (!JEV_CONFIG.enabled) return;
                var rawReply = String(event.message || '').trim();
                var entity = getEntityByUuid(String(event.entityId || ''));
                var player = getPlayerByUuid(String(event.playerId || ''));
                if (rawReply && entity) {
                    handlePostVerification(entity, player, rawReply);
                }
            });
        }
    }

    // 导出全局供测试与诊断
    if (typeof global !== 'undefined') {
        global.cchatFSM = cchatFSM;
        global.jevPipeline = {
            config: JEV_CONFIG,
            handlePreReflex: handlePreReflex,
            handlePostVerification: handlePostVerification,
            getDeferredSessions: function () { return deferredSessions; }
        };
    }

    log('Jev Three-Stage Semantic Pipeline & Orthogonal FSM Engine loaded successfully.');
})();
