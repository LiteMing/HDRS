// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Universal Dynamic Jev Intent Engine & Orthogonal FSM Lifecycle
// 架构遵循 docs/ARCHITECTURE.md 北极星原则与 1.1.0 具身认知管线：
// 1. 彻底解耦业务硬编码：动态参数化模板，支持做饭、扫地、看书等任意状态机注册；
// 2. 主 LLM 零参数负担契约：主模型仅在需要动作时输出 %%action%%，由 Jev 结合台词终审派发具体动作；
// 3. 原生对齐 LLMCore ACTION_DECISION Purpose 路由并支持回退本地 HTTP。

(function () {
    'use strict';

    function log(msg) {
        if (JEV_CONFIG.debug) {
            console.info('[JevEngine] ' + msg);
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
        enabled: true, // 是否启用 Jev 外挂
        purpose: 'ACTION_DECISION', // 首选 LLMCore Purpose 路由
        fallbackEndpoint: 'http://127.0.0.1:1234/v1/chat/completions',
        fallbackModel: 'gemma-4-e4b-it',
        timeoutMs: 1500,
        debug: true
    };

    // =========================================================================
    // 2. 动态状态机与动作注册中心 (Dynamic State & Action Registry)
    // =========================================================================
    var stateRegistry = {};        // stateTag -> { name, desc, transitions, onExit }
    var globalActionRegistry = {}; // actionId -> { desc, onEnter }

    var cchatFSM = {
        // 注册长周期活跃状态（如做饭、打扫、看书、巡逻）
        registerActiveState: function (stateDef) {
            if (!stateDef || !stateDef.tag) return;
            stateRegistry[stateDef.tag] = stateDef;
            log('Registered Active State: [' + stateDef.tag + '] (' + stateDef.name + ')');
        },

        // 注册全局动作（如求礼投喂、就座、跟随、施法等）
        registerGlobalAction: function (actionId, desc, onEnterFn) {
            globalActionRegistry[actionId] = {
                id: actionId,
                desc: desc,
                onEnter: onEnterFn
            };
            log('Registered Global Action: [' + actionId + '] - ' + desc);
        },

        // 获取实体当前处于活跃状态的状态定义（若有多个，取第一个匹配）
        getActiveState: function (entity) {
            if (!entity || !entity.tags) return null;
            for (var tag in stateRegistry) {
                if (entity.tags.contains(tag)) {
                    return stateRegistry[tag];
                }
            }
            return null;
        },

        // 原子操作 1：退出实体当前所有活跃底层状态
        exitCurrentState: function (entity) {
            if (!entity) return;
            log('Executing exitCurrentState on entity: ' + entity.uuid);
            for (var tag in stateRegistry) {
                if (entity.tags && entity.tags.contains(tag)) {
                    try {
                        if (typeof stateRegistry[tag].onExit === 'function') {
                            stateRegistry[tag].onExit(entity);
                        }
                    } catch (e) {
                        console.warn('[cchatFSM] Exit hook error for tag ' + tag + ': ' + e);
                    }
                }
            }
            if (entity.navigation) {
                entity.navigation.stop();
            }
        },

        // 原子操作 2：进入指定的全新动作
        enterAction: function (entity, player, actionId) {
            if (!entity || !actionId) return;
            log('Executing enterAction [' + actionId + '] on entity: ' + entity.uuid);

            var actionDef = globalActionRegistry[actionId];
            if (actionDef && typeof actionDef.onEnter === 'function') {
                try {
                    actionDef.onEnter(entity, player);
                } catch (e) {
                    console.warn('[cchatFSM] enterAction error for ' + actionId + ': ' + e);
                }
                return;
            }

            log('No handler found for action: ' + actionId);
        },

        // 正交状态转移执行器
        applyTransition: function (entity, player, plan) {
            if (!plan || !plan.need_transition) return;
            log('Applying Transition: exit_current=' + plan.exit_current + ', enter_action=' + plan.enter_action);

            if (plan.exit_current) {
                this.exitCurrentState(entity);
            }
            if (plan.enter_action) {
                this.enterAction(entity, player, plan.enter_action);
            }
        }
    };

    // 默认内置注册：灵梦博丽厨房做饭状态
    cchatFSM.registerActiveState({
        tag: 'cchat_reimu_cooking',
        name: '厨房烹饪料理',
        desc: '灵梦正在厨房炉灶旁炒菜或煮饭',
        transitions: {
            'exit:REQUEST_GIFT': '停止做饭并索要/接受正常食物（如便当/烤肉/苹果/寿司）',
            'exit:SIT_DOWN': '停止做饭并入座休息喝茶',
            'exit:none': '纯停止做饭立正待命，如"先别忙了"、"站住"'
        },
        onExit: function (entity) {
            if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                global.reimuFeed.stop(entity);
            }
        }
    });

    // 默认内置注册：灵梦就座喝茶状态
    cchatFSM.registerActiveState({
        tag: 'cchat_reimu_sitting',
        name: '正殿就座休息',
        desc: '灵梦正坐在椅子或垫子上喝茶休息',
        transitions: {
            'exit:FOLLOW': '站起身来跟随玩家出门冒险',
            'exit:REQUEST_GIFT': '接受玩家送上的茶点或食物',
            'exit:none': '站起身来立正待命'
        },
        onExit: function (entity) {
            if (entity.isPassenger()) {
                entity.stopRiding();
            }
        }
    });

    // 默认内置注册：全局通用动作处理
    cchatFSM.registerGlobalAction('REQUEST_GIFT', '向玩家索要/接受礼物与食物', function (entity, player) {
        var npcId = String(entity.uuid);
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
            console.warn('[cchatFSM] beginGiftPresentation error: ' + eG);
        }
    });

    cchatFSM.registerGlobalAction('SIT_DOWN', '在附近寻找椅子就座休息喝茶', function (entity, player) {
        if (global.reimuTea && typeof global.reimuTea.sitDown === 'function') {
            global.reimuTea.sitDown(entity, player);
        }
    });

    cchatFSM.registerGlobalAction('FOLLOW', '跟随玩家一起探险', function (entity, player) {
        if (global.reimuAdventure && typeof global.reimuAdventure.startFollowing === 'function') {
            global.reimuAdventure.startFollowing(entity, player);
        }
    });

    // =========================================================================
    // 3. Jev 模型通信路由 (LLMCore SharedLlmRuntime 优先，HttpService 回退)
    // =========================================================================
    function queryJevModel(systemPrompt, userPrompt) {
        // 优先路径 A：通过 LLMCore SharedLlmRuntime 发起带 ACTION_DECISION Purpose 的路由请求
        try {
            var SharedLlmRuntime = Java.loadClass('vibe.liteming.llmcore.SharedLlmRuntime');
            var optOrchestrator = SharedLlmRuntime.current();
            if (optOrchestrator && optOrchestrator.isPresent()) {
                var orchestrator = optOrchestrator.get();
                var LlmRequest = Java.loadClass('vibe.liteming.llmcore.LlmRequest');
                var LlmRequestContext = Java.loadClass('vibe.liteming.llmcore.LlmRequestContext');
                var LlmMessage = Java.loadClass('vibe.liteming.llmcore.LlmMessage');
                var ArrayList = Java.loadClass('java.util.ArrayList');
                var TimeUnit = Java.loadClass('java.util.concurrent.TimeUnit');

                var messages = new ArrayList();
                messages.add(LlmMessage.system(systemPrompt));
                messages.add(LlmMessage.user(userPrompt));

                // 构造带 ACTION_DECISION Purpose 的上下文
                var reqContext = new LlmRequestContext(
                    'jev_' + Date.now(),
                    JEV_CONFIG.purpose,
                    '',
                    '',
                    'JevDecisionEngine',
                    '',
                    '',
                    false
                );

                var req = LlmRequest.routed(messages, reqContext);
                var future = orchestrator.send(req);
                var response = future.get(JEV_CONFIG.timeoutMs, TimeUnit.MILLISECONDS);
                if (response && response.text()) {
                    var out = String(response.text()).trim();
                    log('Query via LLMCore Purpose [' + JEV_CONFIG.purpose + ']: ' + out);
                    return out;
                }
            }
        } catch (eCore) {
            log('LLMCore Purpose query bypass/fallback: ' + eCore);
        }

        // 回退路径 B：使用直接 HTTP 发送给本地 LM Studio / 兼容端点
        try {
            var HttpService = Java.loadClass('vibe.liteming.llmjs.http.HttpService');
            var Collections = Java.loadClass('java.util.Collections');
            var TimeUnit2 = Java.loadClass('java.util.concurrent.TimeUnit');

            var payload = JSON.stringify({
                model: JEV_CONFIG.fallbackModel,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                temperature: 0.0,
                max_tokens: 16
            });

            var headers = Collections.singletonMap('Content-Type', 'application/json');
            var futureHttp = HttpService.INSTANCE.postAsync(JEV_CONFIG.fallbackEndpoint, payload, headers, JEV_CONFIG.timeoutMs);
            var result = futureHttp.get(JEV_CONFIG.timeoutMs, TimeUnit2.MILLISECONDS);

            if (result && result.isSuccess()) {
                var json = JSON.parse(result.body());
                if (json && json.choices && json.choices[0] && json.choices[0].message) {
                    return String(json.choices[0].message.content || '').trim();
                }
            }
        } catch (eHttp) {
            console.warn('[JevEngine] Jev query failed: ' + eHttp);
        }
        return null;
    }

    // =========================================================================
    // 4. 通用动态 Prompt 构建器 (Dynamic Prompt Builder)
    // =========================================================================
    function buildDynamicPreReflexPrompt(activeState) {
        var stateTitle = activeState ? ('【' + activeState.name + '】(' + activeState.desc + ')') : '【空闲/待命】';
        var transitionsText = '';

        if (activeState && activeState.transitions) {
            for (var act in activeState.transitions) {
                transitionsText += '- ' + act + ' (' + activeState.transitions[act] + ')\n';
            }
        } else {
            for (var gAct in globalActionRegistry) {
                transitionsText += '- enter:' + gAct + ' (' + globalActionRegistry[gAct].desc + ')\n';
            }
        }

        return '你是NPC状态机原子决策器。NPC当前正在' + stateTitle + '。\n'
            + '请根据玩家的话，判断是否需要状态转移。\n'
            + '候选操作格式：\n'
            + transitionsText
            + '- defer (推迟决定：涉及腐肉/毒土豆等恶搞争议物品、调侃、或意向不明确，需交由NPC对话表态后再终审)\n'
            + '- keep (保持当前状态不变：包括要求继续当前行为、双重否定催促、或者与NPC互动无关的闲聊)\n\n'
            + '示范：\n'
            + '输入："别烧了，给你块腐肉尝尝" -> defer\n'
            + '输入："今天天气真好" -> keep\n\n'
            + '严格只输出上述一行标识，禁止任何解释！';
    }

    function buildDynamicPostVerifyPrompt(activeState) {
        var candidateList = [];
        if (activeState && activeState.transitions) {
            for (var tKey in activeState.transitions) {
                if (tKey.indexOf('exit:none') < 0) {
                    candidateList.push(tKey + ' (' + activeState.transitions[tKey] + ')');
                }
            }
        }
        for (var ga in globalActionRegistry) {
            candidateList.push('enter:' + ga + ' (' + globalActionRegistry[ga].desc + ')');
        }

        return '你是NPC状态机终审裁决器。之前因为玩家提出了争议实体，或者主大模型给出了回复。\n'
            + '请结合【玩家的话】与【NPC的实际回复】，裁决最终是否切换状态：\n'
            + candidateList.join('\n') + '\n'
            + '- keep (NPC在台词中明确拒绝、嫌弃或无意做出动作，保持原状)\n'
            + '严格只输出上述一行标识，禁止任何解释！';
    }

    // =========================================================================
    // 5. 三阶段闭环执行流
    // =========================================================================
    var deferredSessions = {}; // npcId -> { playerId, userMessage, activeState, timestamp }

    // 第一阶段：Pre-Reflex 快速反射 (阻塞 200~300ms)
    function handlePreReflex(entity, player, message) {
        var npcId = String(entity.uuid);
        delete deferredSessions[npcId];

        var activeState = cchatFSM.getActiveState(entity);
        var prompt = buildDynamicPreReflexPrompt(activeState);

        var t0 = Date.now();
        var rawDecision = queryJevModel(prompt, '玩家说："' + message + '"\n决策结果：');
        var elapsed = Date.now() - t0;
        log('Pre-Reflex (' + elapsed + 'ms): "' + message + '" -> ' + rawDecision);

        if (!rawDecision) return;

        // 1. 推迟
        if (rawDecision.indexOf('defer') >= 0) {
            log('Decision deferred! Waiting for pure actor chat.');
            deferredSessions[npcId] = {
                playerId: String(player ? player.uuid : ''),
                userMessage: message,
                activeState: activeState,
                timestamp: Date.now()
            };
            return;
        }

        // 2. 保持
        if (rawDecision.indexOf('keep') >= 0) {
            log('Decision: keep. Normal conversation.');
            return;
        }

        // 3. 高确信度直判
        var plan = { need_transition: true, exit_current: false, enter_action: null };
        if (rawDecision.indexOf('exit:') >= 0) {
            plan.exit_current = true;
            var subAction = rawDecision.replace('exit:', '').trim();
            if (subAction && subAction !== 'none') {
                plan.enter_action = subAction;
            }
        } else if (rawDecision.indexOf('enter:') >= 0) {
            plan.exit_current = false;
            plan.enter_action = rawDecision.replace('enter:', '').trim();
        }

        if (plan.exit_current || plan.enter_action) {
            cchatFSM.applyTransition(entity, player, plan);

            // 注入身体先动先验事实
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
                        summary: '[先验事实：听到玩家的话，你下意识已经做出了身体动作并转过身，正在等待玩家互动。请据此自然回复。]'
                    };
                    helper.emitPerceptionFixture(npcId, JSON.stringify(fixture));
                }
            } catch (eF) {}
        }
    }

    // 第三阶段：Post-Verification 终审与 %%action%% 契约
    function handlePostVerification(entity, player, npcReply) {
        var npcId = String(entity.uuid);
        var session = deferredSessions[npcId];
        var hasActionTag = (npcReply.indexOf('%%action%%') >= 0);

        if (!session && !hasActionTag) return;

        var activeState = session ? session.activeState : cchatFSM.getActiveState(entity);
        var userMsg = session ? session.userMessage : '玩家正与你交谈';
        delete deferredSessions[npcId];

        var t0 = Date.now();
        var verifySystemPrompt = buildDynamicPostVerifyPrompt(activeState);
        var verifyUserPrompt = '玩家："' + userMsg + '"\nNPC回复："' + npcReply.replace(/%%action%%/g, '').trim() + '"\n裁决结果：';
        var finalDecision = queryJevModel(verifySystemPrompt, verifyUserPrompt);
        var elapsed = Date.now() - t0;
        log('Post-Verification (' + elapsed + 'ms): final -> ' + finalDecision);

        if (!finalDecision || finalDecision.indexOf('keep') >= 0) {
            log('Post-Verification keep or rejected.');
            return;
        }

        var plan = { need_transition: true, exit_current: false, enter_action: null };
        if (finalDecision.indexOf('exit:') >= 0) {
            plan.exit_current = true;
            var aId = finalDecision.replace('exit:', '').trim();
            if (aId && aId !== 'none') plan.enter_action = aId;
        } else if (finalDecision.indexOf('enter:') >= 0) {
            plan.exit_current = false;
            plan.enter_action = finalDecision.replace('enter:', '').trim();
        }

        if (plan.exit_current || plan.enter_action) {
            cchatFSM.applyTransition(entity, player, plan);
        }
    }

    // 清理文本中的 %%action%% 标记，防止展示给玩家
    function cleanActionTags(text) {
        if (!text) return text;
        return text.replace(/%%action%%/g, '').trim();
    }

    // =========================================================================
    // 6. 事件总线挂接
    // =========================================================================
    var helper = (typeof CreatureChatEvents !== 'undefined') ? CreatureChatEvents : null;
    if (!helper) {
        try { helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (ignored) {}
    }

    if (helper) {
        if (typeof helper.onPlayerSendMessage === 'function') {
            helper.onPlayerSendMessage(function (event) {
                if (!JEV_CONFIG.enabled) return;
                var rawMessage = String(event.getMessage ? event.getMessage() : (event.message || '')).trim();
                var entityId = String(event.getEntityId ? event.getEntityId() : (event.entityId || ''));
                var entity = getEntityByUuid(entityId);
                var player = event.getPlayer ? event.getPlayer() : getPlayerByUuid(String(event.playerId || ''));
                if (rawMessage && entity) {
                    handlePreReflex(entity, player, rawMessage);
                }
            });
        }

        if (typeof helper.onPlayerReceiveMessage === 'function') {
            helper.onPlayerReceiveMessage(function (event) {
                var rawReply = String(event.getMessage ? event.getMessage() : (event.message || ''));
                var entityId = String(event.getEntityId ? event.getEntityId() : (event.entityId || ''));
                var entity = event.getEntity ? event.getEntity() : getEntityByUuid(entityId);
                var player = getPlayerByUuid(String(event.playerId || ''));

                if (JEV_CONFIG.enabled && entity) {
                    handlePostVerification(entity, player, rawReply);
                }

                if (rawReply.indexOf('%%action%%') >= 0) {
                    var cleaned = cleanActionTags(rawReply);
                    if (typeof event.setMessage === 'function') { event.setMessage(cleaned); } else { event.message = cleaned; }
                }
            });
        }
    }

    if (typeof global !== 'undefined') {
        global.cchatFSM = cchatFSM;
        global.jevEngine = {
            config: JEV_CONFIG,
            handlePreReflex: handlePreReflex,
            handlePostVerification: handlePostVerification,
            buildPreReflexPrompt: buildDynamicPreReflexPrompt,
            buildPostVerifyPrompt: buildDynamicPostVerifyPrompt,
            cleanActionTags: cleanActionTags
        };
    }

    log('Universal Dynamic Jev Engine loaded successfully.');
})();
