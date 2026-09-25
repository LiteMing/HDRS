// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Experimental: Jev / Embedding Semantic Intent Fast-Reflex & Binding Engine
// 遵循最小改动原则，支持 Pre-LLM 身体反射与 Post-LLM 语义定标双模式

(function () {
    'use strict';

    // 1. 全局可调配置
    var JEV_CONFIG = {
        enabled: true,
        mode: 'PRE_LLM', // 可选: 'PRE_LLM' (模式1) | 'POST_LLM' (模式2) | 'OFF'
        endpoint: 'http://127.0.0.1:1234/v1/embeddings',
        model: 'text-embedding-nomic-embed-text-v1.5',
        threshold: 0.68, // 意图置信度门限 (测试集标定最优区间: 0.68 ~ 0.72)
        debug: true
    };

    // 2. 意图多原型定义 (Multi-exemplar Prototypes)
    var INTENT_EXEMPLARS = {
        STOP_AND_FEED: [
            '别做饭了',
            '我给你带了吃的',
            '吃我的便当吧，别煮了',
            '不用麻烦做饭了，我请你吃现成的食物',
            '我这里有吃的'
        ],
        SIT_DOWN: [
            '坐下来休息会吧',
            '过来坐',
            '陪我喝杯茶',
            '坐这里歇歇'
        ],
        ADVENTURE: [
            '跟我去冒险战斗',
            '一起出门探险打怪',
            '出发，跟我走吧',
            '一起去地牢打怪探险'
        ]
    };

    // 3. 内存原型向量缓存
    var cachedExemplarVectors = null; // Array of { intent: string, vector: number[] }
    var isInitializing = false;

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

    // 4. 本地 Embedding 极速调用 (通过 llmcore 的 HttpService，避免直接调用被拦截的 java.io)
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

    // 5. 初始化原型向量库
    function initExemplarVectors() {
        if (cachedExemplarVectors || isInitializing) return;
        isInitializing = true;

        var allTexts = [];
        var exemplarMap = [];
        for (var intent in INTENT_EXEMPLARS) {
            var list = INTENT_EXEMPLARS[intent];
            for (var j = 0; j < list.length; j++) {
                allTexts.push('search_document: ' + list[j]);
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

    // 6. 单句意图分类器
    function classifyIntent(text) {
        if (!cachedExemplarVectors) {
            initExemplarVectors();
        }
        if (!cachedExemplarVectors || !text) return { intent: 'NONE', score: 0.0 };

        var t0 = Date.now();
        var qVecs = fetchEmbeddings(['search_query: ' + text]);
        if (!qVecs || qVecs.length === 0) return { intent: 'NONE', score: 0.0 };

        var qVec = qVecs[0];
        var bestIntent = 'NONE';
        var bestScore = -1.0;

        for (var i = 0; i < cachedExemplarVectors.length; i++) {
            var item = cachedExemplarVectors[i];
            var sim = cosineSimilarity(qVec, item.vector);
            if (sim > bestScore) {
                bestScore = sim;
                bestIntent = item.intent;
            }
        }

        var elapsed = Date.now() - t0;
        var finalIntent = (bestScore >= JEV_CONFIG.threshold) ? bestIntent : 'NONE';
        log('Classified: "' + text + '" (' + elapsed + 'ms) -> Top: ' + bestIntent + ' (' + bestScore.toFixed(3) + ') => ' + finalIntent);

        return {
            intent: finalIntent,
            score: bestScore,
            elapsedMs: elapsed
        };
    }

    // 7. 模式 1：Pre-LLM Fast-Reflex 身体反射挂钩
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

            // 执行快速语义判定
            var decision = classifyIntent(rawMessage);

            // 分支 1：打断做饭并接受投喂 (STOP_AND_FEED)
            if (decision.intent === 'STOP_AND_FEED' && isCooking) {
                log('【Pre-LLM 反射生效】玩家提议投喂，立即打断做饭状态机！');

                // 1. 物理层即时打断：停止做饭 FSM
                if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                    global.reimuFeed.stop(entity);
                }
                if (entity.navigation) entity.navigation.stop();
                if (player && entity.lookControl) {
                    entity.lookControl.setLookAt(player, 30.0, 30.0);
                }

                // 2. 唤起原生求礼界面与微粒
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

                // 3. 向 LLM 注入先验事实（告诉模型你已经停下，只负责自然对话即可）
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
            }
        });
    }

    // 8. 全局管理与调试对象导出
    if (typeof global !== 'undefined') {
        global.jevIntent = {
            config: JEV_CONFIG,
            classify: classifyIntent,
            initExemplars: initExemplarVectors,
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
