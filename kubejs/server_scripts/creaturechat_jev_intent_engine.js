// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Experimental: Jev / Embedding Semantic Intent Fast-Reflex & Binding Engine
// 遵循最小改动原则，支持 Pre-LLM 身体反射与 Post-LLM 语义定标双模式

(function () {
    'use strict';

    // 1. 全局配置
    var JEV_CONFIG = {
        enabled: true,
        mode: 'PRE_LLM', // 可选: 'PRE_LLM' (模式1) | 'POST_LLM' (模式2) | 'OFF'
        endpoint: 'http://127.0.0.1:1234/v1/embeddings',
        model: 'text-embedding-nomic-embed-text-v1.5',
        threshold: 0.70, // 意图置信度门限
        debug: true
    };

    // 2. 意图多原型类目（采用对称分类前缀与显式负向/拒止吸收类）
    var INTENT_CATALOG = {
        // 动作 1：停止做饭并向玩家讨要食物（求礼投喂：触发 stop + REQUEST_GIFT）
        STOP_AND_FEED: [
            '别做饭了，我给你吃的',
            '别煮了，我包里有现成的便当',
            '不用麻烦做饭了，我请你吃好吃的',
            '做饭太麻烦了，吃我这个',
            '我这里有好吃的食物，给你吃'
        ],
        // 动作 2：停止做饭并入座休息喝茶（触发 stop + SIT_DOWN）
        STOP_AND_SIT: [
            '别做饭了，过来坐下休息喝茶',
            '别做饭了，过来坐下喝杯茶吧',
            '坐这里歇会儿吧，别做饭了',
            '别煮了，过来陪我喝杯茶',
            '做饭太累了，过来坐下歇歇吧'
        ],
        // 动作 3：停止做饭并跟随探险（触发 stop + FOLLOW）
        STOP_AND_FOLLOW: [
            '别忙活了，赶紧跟我走，去地牢打怪',
            '别做饭了，跟我一起出门探险',
            '出发吧，跟我去竹林冒险'
        ],
        // 动作 4：纯打断当前动作（触发 stop，立正待命）
        JUST_STOP: [
            '先别做了，停一下',
            '先停下来',
            '别忙了，站住'
        ],
        // 拒止类别：双重否定催做饭 / 反向要求继续（显式类别，吸走干扰！）
        KEEP_COOKING: [
            '你不要不做饭，快点做',
            '别停下来不做饭啊',
            '继续做饭，我还等着吃呢',
            '我没让你停下来，快点煮',
            '谁让你停下的，继续做'
        ],
        // 拒止类别：夸赞 / 纯日常闲聊
        CASUAL_OR_PRAISE: [
            '你做的饭闻起来好香啊',
            '今天博丽神社的天气真好啊',
            '灵梦你今天真好看'
        ]
    };

    // 3. 内存原型向量缓存
    var cachedExemplarVectors = null; // Array of { intent: string, vector: number[] }
    var isInitializing = false;

    // 4. 最近判定环形历史记录（方便管理员/玩家快速回溯与纠偏）
    var recentDecisions = [];
    var MAX_HISTORY = 30;

    function log(msg) {
        if (JEV_CONFIG.debug) {
            console.info('[JevIntent] ' + msg);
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

    // 5. 本地 Embedding 调用 (通过 llmcore 的 HttpService，避免 java.io 拦截)
    function fetchEmbeddings(inputTexts) {
        try {
            var HttpService = Java.loadClass('vibe.liteming.llmjs.http.HttpService');
            var Collections = Java.loadClass('java.util.Collections');
            var TimeUnit = Java.loadClass('java.util.concurrent.TimeUnit');

            var payload = JSON.stringify({
                model: JEV_CONFIG.model,
                input: inputTexts
            });

            var headers = Collections.singletonMap('Content-Type', 'application/json');
            var future = HttpService.INSTANCE.postAsync(JEV_CONFIG.endpoint, payload, headers, 1500);
            var result = future.get(1500, TimeUnit.MILLISECONDS);

            if (result && result.isSuccess()) {
                var data = JSON.parse(result.body());
                return data && data.data ? data.data.map(function (item) { return item.embedding; }) : null;
            } else {
                console.warn('[JevIntent] LM Studio HTTP error: ' + (result ? result.statusCode() : 'null'));
            }
        } catch (e) {
            console.warn('[JevIntent] Embedding request failed: ' + e);
        }
        return null;
    }

    function cosineSimilarity(v1, v2) {
        if (!v1 || !v2 || v1.length !== v2.length) return 0.0;
        var dot = 0.0, n1 = 0.0, n2 = 0.0;
        for (var i = 0; i < v1.length; i++) {
            dot += v1[i] * v2[i];
            n1 += v1[i] * v1[i];
            n2 += v2[i] * v2[i];
        }
        return dot / (Math.sqrt(n1) * Math.sqrt(n2));
    }

    // 6. 初始化原型向量库 (采用对称分类 classification: 前缀)
    function initExemplarVectors() {
        if (cachedExemplarVectors || isInitializing) return;
        isInitializing = true;

        var allTexts = [];
        var exemplarMap = [];
        for (var intent in INTENT_CATALOG) {
            var list = INTENT_CATALOG[intent];
            for (var j = 0; j < list.length; j++) {
                allTexts.push('classification: ' + list[j]);
                exemplarMap.push(intent);
            }
        }

        var t0 = Date.now();
        var vecs = fetchEmbeddings(allTexts);
        if (vecs && vecs.length === allTexts.length) {
            cachedExemplarVectors = [];
            for (var k = 0; k < vecs.length; k++) {
                cachedExemplarVectors.push({
                    intent: exemplarMap[k],
                    vector: vecs[k]
                });
            }
            log('Initialized ' + cachedExemplarVectors.length + ' exemplar vectors in ' + (Date.now() - t0) + 'ms');
        } else {
            console.warn('[JevIntent] Failed to initialize exemplar vectors from LM Studio');
        }
        isInitializing = false;
    }

    // 7. 单句对称意图分类器
    function classifyIntent(text) {
        if (!cachedExemplarVectors) {
            initExemplarVectors();
        }
        if (!cachedExemplarVectors || !text) return { intent: 'CASUAL_OR_PRAISE', score: 0.0 };

        var t0 = Date.now();
        var qVecs = fetchEmbeddings(['classification: ' + text]);
        if (!qVecs || qVecs.length === 0) return { intent: 'CASUAL_OR_PRAISE', score: 0.0 };

        var qVec = qVecs[0];
        var classScores = {};
        for (var cName in INTENT_CATALOG) {
            classScores[cName] = 0.0;
        }

        for (var i = 0; i < cachedExemplarVectors.length; i++) {
            var item = cachedExemplarVectors[i];
            var sim = cosineSimilarity(qVec, item.vector);
            if (sim > classScores[item.intent]) {
                classScores[item.intent] = sim;
            }
        }

        var bestIntent = 'CASUAL_OR_PRAISE';
        var bestScore = -1.0;
        for (var cls in classScores) {
            if (classScores[cls] > bestScore) {
                bestScore = classScores[cls];
                bestIntent = cls;
            }
        }

        var elapsed = Date.now() - t0;
        var finalIntent = (bestScore >= JEV_CONFIG.threshold) ? bestIntent : 'CASUAL_OR_PRAISE';

        var decisionRecord = {
            id: Date.now(),
            text: text,
            intent: finalIntent,
            score: bestScore,
            scores: classScores,
            elapsedMs: elapsed
        };

        // 存入环形历史缓冲区
        recentDecisions.unshift(decisionRecord);
        if (recentDecisions.length > MAX_HISTORY) recentDecisions.pop();

        log('Classified: "' + text + '" (' + elapsed + 'ms) -> Top: [' + finalIntent + '] (' + bestScore.toFixed(3) + ')');

        return decisionRecord;
    }

    // 8. 模式 1：Pre-LLM Fast-Reflex 身体反射挂钩与动作派发
    var helper = (typeof CreatureChatEvents !== 'undefined') ? CreatureChatEvents : null;
    if (!helper) {
        try { helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (ignored) {}
    }

    if (helper && typeof helper.onPlayerSendMessage === 'function') {
        helper.onPlayerSendMessage(function (event) {
            if (!JEV_CONFIG.enabled || JEV_CONFIG.mode !== 'PRE_LLM') return;

            var rawMessage = String(event.message || '').trim();
            if (!rawMessage) return;

            var npcId = String(event.entityId || '');
            var entity = getEntityByUuid(npcId);
            if (!entity) return;

            var playerId = String(event.playerId || '');
            var player = getPlayerByUuid(playerId);

            // 检查当前状态：是否正在做饭
            var isCooking = false;
            try {
                if (entity.tags && entity.tags.contains('cchat_reimu_cooking')) isCooking = true;
                if (global.reimuFeed && global.reimuFeed.getStatus) {
                    var st = global.reimuFeed.getStatus(entity, entity.level.server);
                    if (st && st.task && st.task.phase && st.task.phase.indexOf('cooking') >= 0) {
                        isCooking = true;
                    }
                }
            } catch (eC) {}

            // 执行快速对称语义判定
            var decision = classifyIntent(rawMessage);

            // 针对当前做饭中的灵梦进行分流动作派发
            if (isCooking) {
                // 拒止类：双重否定催做饭 / 闲聊 / 夸赞 -> 坚决不打断！
                if (decision.intent === 'KEEP_COOKING' || decision.intent === 'CASUAL_OR_PRAISE') {
                    log('检测到催促做饭或闲聊夸奖，状态机继续保持运行');
                    return;
                }

                // 动作 A：停止做饭并向玩家讨要食物（STOP_AND_FEED -> REQUEST_GIFT）
                if (decision.intent === 'STOP_AND_FEED') {
                    log('【Pre-LLM 反射】停止做饭，立即唤起求礼投喂！');
                    if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                        global.reimuFeed.stop(entity);
                    }
                    if (entity.navigation) entity.navigation.stop();
                    if (player && entity.lookControl) {
                        entity.lookControl.setLookAt(player, 30.0, 30.0);
                    }

                    // 唤起原生求礼交互与微粒
                    try {
                        var ChatDataManager = Java.loadClass('com.owlmaddie.chat.ChatDataManager');
                        var chatData = ChatDataManager.getServerInstance().getOrCreateChatData(npcId);
                        if (chatData && player) {
                            var playerName = player.name ? (typeof player.name.getString === 'function' ? player.name.getString() : String(player.name)) : 'Player';
                            chatData.beginGiftPresentation(String(player.uuid), playerName, '', entity.level.server.tickCount);

                            var Particles = Java.loadClass('com.owlmaddie.particle.Particles');
                            var ParticleEmitter = Java.loadClass('com.owlmaddie.particle.ParticleEmitter');
                            ParticleEmitter.emitCreatureParticle(entity.level, entity, Particles.GIFT_REQUEST_PARTICLE, 0.35, 4);
                        }
                    } catch (eP) {}

                    // 注入先验事实
                    try {
                        if (helper.emitPerceptionFixture) {
                            var factObj = {
                                fixtureId: 'jev_fact_' + npcId,
                                producer: 'cchat:jev_intent',
                                subject: { type: 'entity', id: npcId },
                                observerNpcId: npcId,
                                playerId: playerId,
                                observedAt: Date.now(),
                                expiresAt: Date.now() + 15000,
                                dimension: 'minecraft:overworld',
                                authority: 'P1_LOCAL_ENHANCED',
                                confidence: 1.0,
                                summary: '[先验事实：听到玩家愿意给你吃的，你下意识已经停下了手头的做饭活并转过身来，眼巴巴地等着他拿好吃的给你。请根据灵梦傲娇/偷懒的性格，就此做出简短对话回复。]'
                            };
                            helper.emitPerceptionFixture(npcId, JSON.stringify(factObj));
                        }
                    } catch (eF) {}
                    return;
                }

                // 动作 B：停止做饭并入座休息（STOP_AND_SIT -> SIT_DOWN）
                if (decision.intent === 'STOP_AND_SIT') {
                    log('【Pre-LLM 反射】停止做饭，转向就座准备！');
                    if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                        global.reimuFeed.stop(entity);
                    }
                    if (entity.navigation) entity.navigation.stop();
                    // 注入就座意图事实
                    try {
                        if (helper.emitPerceptionFixture) {
                            var sitFact = {
                                fixtureId: 'jev_sit_fact_' + npcId,
                                producer: 'cchat:jev_intent',
                                subject: { type: 'entity', id: npcId },
                                observerNpcId: npcId,
                                playerId: playerId,
                                observedAt: Date.now(),
                                expiresAt: Date.now() + 15000,
                                dimension: 'minecraft:overworld',
                                authority: 'P1_LOCAL_ENHANCED',
                                confidence: 1.0,
                                summary: '[先验事实：玩家劝你别做饭并邀请你坐下喝茶，你很乐意歇一歇。]'
                            };
                            helper.emitPerceptionFixture(npcId, JSON.stringify(sitFact));
                        }
                    } catch (eSF) {}
                    return;
                }

                // 动作 C：纯打断当前动作（JUST_STOP）
                if (decision.intent === 'JUST_STOP') {
                    log('【Pre-LLM 反射】纯打断，停下手头工作立正！');
                    if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                        global.reimuFeed.stop(entity);
                    }
                    if (entity.navigation) entity.navigation.stop();
                    if (player && entity.lookControl) {
                        entity.lookControl.setLookAt(player, 30.0, 30.0);
                    }
                    return;
                }
            }
        });
    }

    // 9. 全局管理与调试对象导出
    if (typeof global !== 'undefined') {
        global.jevIntent = {
            config: JEV_CONFIG,
            classify: classifyIntent,
            initExemplars: initExemplarVectors,
            getRecentDecisions: function () { return recentDecisions; },
            isReady: function () { return !!cachedExemplarVectors; }
        };
    }

    // 启动时延迟初始化向量库
    if (typeof ServerEvents !== 'undefined' && ServerEvents.loaded) {
        ServerEvents.loaded(function () {
            initExemplarVectors();
        });
    } else {
        initExemplarVectors();
    }
})();
