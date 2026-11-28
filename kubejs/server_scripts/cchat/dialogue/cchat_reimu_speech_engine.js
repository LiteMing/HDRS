// priority: 95
/**
 * CreatureChat 1.2.0 - 通用实体叙事与对白调度引擎 (Narrative & Speech Engine)
 * 
 * 架构职责:
 * 1. 【预制台词总线】：收敛所有脚本文本输出，统一由 Web Studio (reimu_routine.json) 驱动；
 * 2. 【定点叙事组件 (Point-in-Time Narrative Hook)】：规范化管理大模型与预制台词的协同策略；
 * 3. 【静默上下文管理】：安全注入活动夹具 (Perception Fixture)，供后续玩家主动交谈时回忆，杜绝硬编码抢麦；
 * 4. 【非阻塞近距离体验】：解除 16 格一刀切静音，近距离 100% 播放生活化动作台词；
 * 5. 【别名互通池】：做饭与饥饿、空桌与等待双向降级保底，彻底拔除死文本。
 */

(function () {
    'use strict';

    if (typeof global === 'undefined') return;

    var DEFAULT_SPEECH_CONFIG = {
        nearDistance: 24.0,
        farDistance: 96.0,
        typewriterSpeedMs: 40
    };

    function getEntityId(entity) {
        if (!entity) return null;
        try {
            if (entity.getStringUuid) return String(entity.getStringUuid());
            if (entity.uuid) return String(entity.uuid);
            if (entity.getUuid) return String(entity.getUuid());
        } catch (e) {}
        return null;
    }

    // Shared identity is read-only; speech must never enroll a plain entity.
    function hasCchatIdentity(entityId) {
        try {
            var api = typeof CreatureChatEvents !== 'undefined' ? CreatureChatEvents
                : (typeof KubeJSEventHelper !== 'undefined' ? KubeJSEventHelper : null);
            return !!entityId && !!api && typeof api.hasCharacterSheet === 'function'
                && api.hasCharacterSheet(String(entityId)) === true;
        } catch (error) { return false; }
    }

    // 防刷屏时间戳记录
    var lastSpeechTimestamps = {};
    // 定点 Hook 冷却记录 { "uuid:pointId": timestamp }
    var narrativePointCooldowns = {};

    // 常用模板变量插值
    function formatSpeechText(template, context) {
        if (!template) return '';
        var text = String(template);
        if (!context) return text;

        if (context.player) text = text.split('{player}').join(String(context.player));
        if (context.food) text = text.split('{food}').join(String(context.food));
        if (context.meal) text = text.split('{meal}').join(String(context.meal));
        if (context.time) text = text.split('{time}').join(String(context.time));
        return text;
    }

    // 从全局 Routine Bridge 获取动态台词
    function resolveDynamicBarks(key) {
        if (!key) return null;
        if (typeof global.getReimuRoutineBarks === 'function') {
            var barks = global.getReimuRoutineBarks(key);
            if (barks && barks.length > 0) return barks;
        }
        return null;
    }

    /**
     * 核心对白广播 (打字机冒泡)
     */
    function reimuSay(entity, keyOrText, context, options) {
        if (!entity || !keyOrText) return false;
        options = options || {};
        var entityId = getEntityId(entity);
        if (!hasCchatIdentity(entityId)) return false;

        var now = Date.now();
        var minInterval = options.minIntervalMs || 800;
        if (lastSpeechTimestamps[entityId] && (now - lastSpeechTimestamps[entityId]) < minInterval) {
            return false;
        }

        // 精细化互斥门控: 仅当真正思考或播放气泡时避让 (近距离围观 100% 放行)
        var force = !!options.force;
        if (!force) {
            try {
                if (typeof global.isNpcBusySafe === 'function' && global.isNpcBusySafe(entityId)) {
                    return false;
                }
                if (typeof global.isNpcSpeakingSafe === 'function' && global.isNpcSpeakingSafe(entityId)) {
                    return false;
                }
            } catch (eGate) {}
        }

        var candidateText = '';
        var dynamicList = resolveDynamicBarks(keyOrText);
        if (dynamicList && dynamicList.length > 0) {
            var idx = Math.floor(Math.random() * dynamicList.length);
            candidateText = dynamicList[idx];
        } else {
            candidateText = String(keyOrText);
        }

        var finalText = formatSpeechText(candidateText, context);
        if (!finalText || finalText.trim() === '') return false;

        var label = options.label || '日常';

        try {
            console.info('[ReimuSpeech] NPC ' + entityId + ' [' + label + ']: ' + finalText);
            var needsFixedSpeech = options.mode !== undefined || options.recordSpeech !== undefined;
            var publish = needsFixedSpeech ? global.publishCchatFixedSpeech : global.publishNpcMessageSafe;
            if (!needsFixedSpeech && typeof publish !== 'function') publish = global.publishCchatFixedSpeech;
            if (typeof publish === 'function') {
                var near = options.nearDist || DEFAULT_SPEECH_CONFIG.nearDistance;
                var far = options.farDist || DEFAULT_SPEECH_CONFIG.farDistance;
                var speed = options.typewriterSpeedMs || DEFAULT_SPEECH_CONFIG.typewriterSpeedMs;
                var priority = 'DROP_IF_BUSY';

                var speech = {
                    typewriter: true,
                    typewriterSpeedMs: speed,
                    showInChat: typeof options.showInChat === 'boolean' ? options.showInChat : options.mode !== 'BARK'
                };
                if (options.mode !== undefined) speech.mode = options.mode;
                if (options.recordSpeech !== undefined) speech.recordSpeech = options.recordSpeech;
                var submitted = publish(entity, finalText, label, near, far, priority, speech) === true;
                if (submitted) lastSpeechTimestamps[entityId] = now;
                return submitted;
            }
        } catch (ePub) {
            console.error('[ReimuSpeech] 气泡广播异常: ' + ePub);
        }
        return false;
    }

    /**
     * 安全注入活动夹具 (Perception Fixture)
     * 静默存入记忆，供后续玩家主动交谈时感知，绝不在脚本中主动发起 LLM Reaction 抢麦
     */
    function emitSilentPerception(entityId, summaryText, ttlMs, eventKey) {
        if (!summaryText || !hasCchatIdentity(entityId)) return false;
        try {
            var now = Date.now();
            var ttl = ttlMs || 180000;
            var fixtureObj = {
                fixtureId: 'activity_' + entityId,
                producer: 'cchat:reimu_activity',
                subject: { type: 'activity', id: 'reimu_routine' },
                observerNpcId: entityId,
                playerId: '',
                observedAt: now,
                expiresAt: now + ttl,
                dimension: 'minecraft:overworld',
                authority: 'P1_LOCAL_ENHANCED',
                confidence: 1.0,
                summary: String(summaryText).substring(0, 256)
            };

            var api = null;
            if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents;
            else if (typeof PublishHelper !== 'undefined') api = PublishHelper;

            if (api && typeof api.emitPerceptionFixture === 'function') {
                api.emitPerceptionFixture(entityId, JSON.stringify(fixtureObj));
                return true;
            }
        } catch (e) {
            console.warn('[NarrativeEngine] 注入感知夹具失败: ' + e);
        }
        return false;
    }

    /**
     * 【核心定点叙事组件】(Point-in-Time Narrative Component)
     * 规范化连接业务状态机、Web 预制台词库与底层 LLM 感知
     */
    var cchatNarrative = {
        /**
         * 触发定点叙事 Hook
         * @param {string} pointId 语义化节点 ID, 例如 'POINT_MEAL_FINISH', 'POINT_COOK_START'
         * @param {object} entity 实体对象
         * @param {object} context 结构化参数 ({ food, meal, player, time })
         * @param {object} options 策略选项:
         *   - mode: 'SCRIPT_ONLY' (默认) | 'LLM_FALLBACK' | 'HYBRID_CHAIN'
         *   - fallbackKey: 预制台词 key 或数组
         *   - summary: 静默上下文摘要 (自动注入 Fixture)
         *   - label: 气泡动作标签 (如 '满足', '做饭')
         *   - cooldownMs: 该节点在当前 NPC 身上的冷却毫秒数 (默认 10000ms)
         *   - force: 是否强制播放
         */
        triggerPoint: function (pointId, entity, context, options) {
            if (!pointId || !entity) return false;
            options = options || {};
            var entityId = getEntityId(entity);
            if (!hasCchatIdentity(entityId)) return false;

            var cdKey = entityId + ':' + pointId;
            var now = Date.now();
            var cooldown = typeof options.cooldownMs === 'number' ? options.cooldownMs : 10000;
            if (narrativePointCooldowns[cdKey] && (now - narrativePointCooldowns[cdKey]) < cooldown) {
                return false;
            }
            narrativePointCooldowns[cdKey] = now;

            // 1. 若配置了感知摘要，静默沉淀入记忆夹具 (供未来玩家主动交谈时感知)
            if (options.summary) {
                var ttl = options.ttlMs || 180000;
                emitSilentPerception(entityId, options.summary, ttl, pointId);
            }

            // 2. 根据策略驱动演出
            var targetKey = options.fallbackKey || pointId;

            // 默认 SCRIPT_ONLY：100% 播放 Web Studio 预制精修台词，零延迟零干扰
            return reimuSay(entity, targetKey, context, {
                label: options.label || '日常',
                force: !!options.force,
                minIntervalMs: 500
            });
        },

        say: reimuSay,
        emitPerception: emitSilentPerception,
        formatText: formatSpeechText
    };

    // 暴露全局 API
    global.reimuSay = reimuSay;
    global.reimuBark = function (entity, keyOrText, context, options) {
        return reimuSay(entity, keyOrText, context, Object.assign({}, options || {}, { mode: 'BARK' }));
    };
    global.cchatNarrative = cchatNarrative;
    global.formatSpeechText = formatSpeechText;

    console.info('[NarrativeEngine] 博丽灵梦通用叙事与定点组件引擎已就绪 (Priority: 95)');
})();
