// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * CreatureChat NPCTalk Script-Realtime Hybrid Architecture (KubeJS Server Script)
 *
 * 核心架构设计（1.1.0-rc1 路线图标准实现 & 1.2.0 World Director 统一指令体系）：
 * 1. Chunking（短切片执行）：
 *    每次按 chunkTurns 规划 2~8 次发言的短切片（例如两 NPC 各发言 1~2 次），兼具单次大模型规划的高效审计与极低延迟。
 * 2. World Director 指示（directprompt / director_prompt）：
 *    在 Topic 之上注入场景情境指令（创作者指定的场景要求与行动目标；实际情况仍以本轮感知为准），
 *    让生成的每一段对话不仅有话题，更有生动的场景舞台演出感。
 * 3. Barge-in Preemption（玩家插话打断抢占）：
 *    NPC 之间在演出时，玩家可以随时走到 NPC 面前开麦/发文字插话。
 *    原生会话立即作废下一句，以已播对白、未播意图及玩家原话重规划；会话身份保持不变。
 *    allow_player_interrupt 默认开启，关闭时玩家输入不改变本场演出。
 *    reply_window_ms 默认10000，原生同轮生成候选并管理等待与点击。
 * 4. Re-planning on Demand（按需重规划）：
 *    切片正常演完（script_complete）即结束；只有收到新插话或事件才按已播对白重规划，
 *    maxChunks 仅约束脚本主动追加的切片；玩家插话由原生会话及其计费链管理。
 * 5. Natural Exit（自然退出机制）：
 *    达到切片上限或话题耗尽后，双方自然沉默并恢复常规巡逻待机，
 *    彻底根治传统 Urge 系统“Urge 高了停不下来、Urge 低了爱答不理”的失控痛点。
 * 6. 统一脚本指令体系（/cchat_script）：
 *    所有脚本系统收拢于 `/cchat_script`，并开放 `global.registerCchatScriptSubcommand`
 *    供未来其他玩法脚本无缝挂载子指令。
 */
(function () {
    const CChat = (typeof CreatureChatEvents !== 'undefined') ? CreatureChatEvents
        : (typeof KubeJSEventHelper !== 'undefined' ? KubeJSEventHelper : null);

    if (!CChat) {
        console.warn('[cchat-hybrid] CreatureChat script API not available, hybrid talk script disabled.');
        return;
    }

    const UUID = Java.loadClass('java.util.UUID');
    const ArrayList = Java.loadClass('java.util.ArrayList');
    const CompletableFuture = Java.loadClass('java.util.concurrent.CompletableFuture');
    const TimeUnit = Java.loadClass('java.util.concurrent.TimeUnit');

    // 脚本重载治理：处置上一代的活跃会话并失效旧异步回调
    if (global.cchatHybridTalk && typeof global.cchatHybridTalk.dispose === 'function') {
        try {
            global.cchatHybridTalk.dispose('script_reloaded');
        } catch (e) {
            console.warn('[cchat-hybrid] Previous generation dispose note: ' + (e.message || e));
        }
    }
    const currentScriptGen = (global._cchatHybridScriptGen = (global._cchatHybridScriptGen || 0) + 1);
    // Content scripts load after this runtime and register only for this reload.
    global.cchatNpcEncounterTopic = null;
    let disposed = false;
    let contextEpoch = 0;

    let currentServer = null;
    ServerEvents.loaded(event => {
        if (global._cchatHybridScriptGen !== currentScriptGen) return;
        currentServer = event.server;
        disposed = false;
    });
    if (typeof ServerEvents.unloaded === 'function') {
        ServerEvents.unloaded(() => {
            if (global._cchatHybridScriptGen !== currentScriptGen) return;
            disposeExecutions('context_closed');
            currentServer = null;
        });
    }

    function isCurrentGeneration() {
        return !disposed && global._cchatHybridScriptGen === currentScriptGen;
    }

    function getServer() {
        if (!isCurrentGeneration()) return null;
        if (currentServer) return currentServer;
        try {
            let NetworkConstants = Java.loadClass('com.owlmaddie.network.NetworkConstants');
            if (NetworkConstants && NetworkConstants.serverInstance) {
                currentServer = NetworkConstants.serverInstance;
                return currentServer;
            }
        } catch (e) {}
        try {
            let ServerLifecycleHooks = Java.loadClass('net.minecraftforge.server.ServerLifecycleHooks');
            if (ServerLifecycleHooks && typeof ServerLifecycleHooks.getCurrentServer === 'function') {
                let s = ServerLifecycleHooks.getCurrentServer();
                if (s) {
                    currentServer = s;
                    return currentServer;
                }
            }
        } catch (e2) {}
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function getPlayerByUuid(uuidStr) {
        let server = getServer();
        if (!server || !uuidStr) return null;
        try {
            let uuid = UUID.fromString(String(uuidStr));
            return server.getPlayerList().getPlayer(uuid);
        } catch (ignored) {}
        return null;
    }

    function getEntityByUuid(uuidStr) {
        if (!uuidStr) return null;
        let s = String(uuidStr).trim();
        let server = getServer();
        if (server) {
            try {
                let uuid = UUID.fromString(s);
                for (let level of server.getAllLevels()) {
                    let entity = level.getEntity(uuid);
                    if (entity) return entity;
                }
            } catch (e) {}
        }
        return resolveEntity(null, s);
    }


    // 静态播放默认值每次加载重新读取；调用方可用最后一个参数覆盖。
    const DEFAULT_REPLY_WINDOW_MS = 10000; // 额外接话等待；0关闭候选，原生拥有生命周期
    const DEFAULT_MIN_INTERVAL_MS = 0; // 相邻发言最低间隔（毫秒，0~60000）；0 沿用原生节奏

    // 全局默认配置（挂载在 global 上，保证在 /kubejs reload 后仍保留玩家之前设置的轮数）
    if (!global.cchatNpcTalkConfig) {
        global.cchatNpcTalkConfig = {
            chunkTurns: "3-5",         // 每切片对话轮数（支持单数值如 3，或范围如 "3-5"）
            maxChunks: 3,              // 最大切片数（1~10，默认3）
            directorPrompt: "",        // 默认编剧指示（剧场时间、氛围、暗线矛盾等）
            enableSpeechUrgeResonance: true, // 是否启用交谈旁观者冲动共鸣与偷听事实
            whisperRadius: 8.0,              // 私聊目击/耳语感知半径（格）
            publicTalkRadius: 12.0,          // 公开对白传播感知半径（格）
            whisperUrgeBase: 18.0,           // 私聊给旁观者增加的基础冲动（好奇心）
            publicTalkUrgeBase: 10.0         // 公开对白给旁观者增加的基础冲动
        };
    }
    const config = global.cchatNpcTalkConfig;

    function resolveTurnCount(turnsInput) {
        if (!turnsInput) turnsInput = config.chunkTurns;
        let s = String(turnsInput).trim();
        // 修正正则，避免双反斜杠转义错误导致范围匹配失败
        let match = s.match(/^(\d+)\s*[-~至到]\s*(\d+)$/);
        if (match) {
            let min = parseInt(match[1]);
            let max = parseInt(match[2]);
            if (min > max) { let temp = min; min = max; max = temp; }
            min = Math.max(2, Math.min(min, 8));
            max = Math.max(2, Math.min(max, 8));
            let rolled = Math.floor(Math.random() * (max - min + 1)) + min;
            return rolled;
        }
        let single = parseInt(s);
        if (isNaN(single)) single = 4;
        return Math.max(2, Math.min(single, 8));
    }

    // 活跃混合会话管理
    // Map<UUIDString, { observerUuid, participants: [idA, idB], initialTopic, currentTopic, directorPrompt, currentChunk, maxChunks, chunkTurns, fullTranscript: [] }>
    if (!global.cchatActiveSessions) global.cchatActiveSessions = new Map();
    const activeSessions = global.cchatActiveSessions;
    if (!global.cchatEntityToSession) global.cchatEntityToSession = new Map();
    const entityToSession = global.cchatEntityToSession;

    // 逻辑执行记录管理（按 generation 与 session 生存，有界保留终态）
    const MAX_TERMINAL_RECORDS = 200;
    if (!global._cchatActiveHybridExecutions) {
        global._cchatActiveHybridExecutions = new Map();
    }
    if (!global._cchatTerminalHybridExecutions) {
        global._cchatTerminalHybridExecutions = new Map();
    }
    const activeExecutions = global._cchatActiveHybridExecutions;
    const terminalExecutions = global._cchatTerminalHybridExecutions;

    function recordTerminalExecution(record) {
        if (!record || !record.id) return;
        let idStr = String(record.id);
        activeExecutions.delete(idStr);
        if (!terminalExecutions.has(idStr) && terminalExecutions.size >= MAX_TERMINAL_RECORDS) {
            let firstKey = terminalExecutions.keys().next().value;
            if (firstKey !== undefined) {
                terminalExecutions.delete(firstKey);
            }
        }
        terminalExecutions.set(idStr, {
            id: idStr,
            status: record.status || 'failed',
            reason: record.reason || '',
            sessionId: record.sessionId ? String(record.sessionId) : null,
            participants: record.participants ? record.participants.slice() : []
        });
    }

    function isRunningExecution(execution) {
        return isCurrentGeneration() && execution && execution.scriptGen === currentScriptGen
            && execution.contextEpoch === contextEpoch && execution.status === 'running'
            && activeExecutions.get(execution.id) === execution;
    }

    function isExecutionParticipantBusy(entityId) {
        if (!entityId) return false;
        let id = String(entityId);
        for (let execution of activeExecutions.values()) {
            if (isRunningExecution(execution)
                && execution.participants.some(participant => String(participant) === id)) return true;
        }
        return false;
    }

    function finishExecution(execution, status, reason) {
        if (!execution || activeExecutions.get(execution.id) !== execution || execution.status !== 'running') return false;
        execution.status = status;
        execution.reason = reason;
        let session = execution.sessionContext;
        if (session) {
            session.pendingInterventions = [];
            session.isGenerating = false;
            if (activeSessions.get(session.sessionId) === session) activeSessions.delete(session.sessionId);
            for (let p of session.participants) {
                if (String(entityToSession.get(p)) === String(session.sessionId)) entityToSession.delete(p);
            }
        }
        recordTerminalExecution(execution);
        return true;
    }

    function cancelJavaSession(sessionId) {
        if (!sessionId) return;
        try {
            let uuid = UUID.fromString(String(sessionId));
            if (CChat.cancelScriptedConversation) CChat.cancelScriptedConversation(uuid);
            else if (CChat.forceEndScriptedConversation) CChat.forceEndScriptedConversation(uuid);
            else if (CChat.stopScriptedConversation) CChat.stopScriptedConversation(sessionId);
        } catch (e) {
            console.warn('[cchat-hybrid] Could not cancel Java session [' + sessionId + ']: ' + (e.message || e));
        }
    }

    function tellObserver(observer, text) {
        try {
            if (observer && observer.tell) observer.tell(text);
        } catch (e) {
            console.debug('[cchat-hybrid] Observer notification unavailable: ' + (e.message || e));
        }
    }

    let executionCounter = 0;
    function generateExecutionId() {
        executionCounter++;
        try {
            if (typeof UUID !== 'undefined' && UUID && typeof UUID.randomUUID === 'function') {
                return UUID.randomUUID().toString();
            }
        } catch (e) {}
        return 'cchat_exec_' + currentScriptGen + '_' + contextEpoch + '_' + Date.now() + '_' + executionCounter;
    }

    function getExecutionStatus(executionId) {
        if (!executionId) {
            return {
                id: '',
                status: 'failed',
                reason: 'not_found',
                sessionId: null,
                participants: []
            };
        }
        let idStr = String(executionId);
        let active = activeExecutions.get(idStr);
        if (active) {
            return {
                id: active.id,
                status: active.status,
                reason: active.reason || '',
                sessionId: active.sessionId,
                participants: active.participants ? active.participants.slice() : []
            };
        }
        let term = terminalExecutions.get(idStr);
        if (term) {
            return {
                id: term.id,
                status: term.status,
                reason: term.reason || '',
                sessionId: term.sessionId,
                participants: term.participants ? term.participants.slice() : []
            };
        }
        return {
            id: idStr,
            status: 'failed',
            reason: 'not_found',
            sessionId: null,
            participants: []
        };
    }

    function cancelExecution(executionId, reason) {
        if (!executionId) return false;
        let idStr = String(executionId);
        let cancelReason = (reason !== undefined && reason !== null && String(reason).trim() !== '')
            ? String(reason).trim()
            : 'cancelled';

        if (terminalExecutions.has(idStr)) {
            return true;
        }

        let execution = activeExecutions.get(idStr);
        if (!execution || execution.scriptGen !== currentScriptGen) {
            return false;
        }

        // Java cancel fires onInterrupt synchronously. Publish our terminal state first.
        finishExecution(execution, 'cancelled', cancelReason);
        cancelJavaSession(execution.sessionId);

        console.info('[cchat-hybrid] Cancelled hybrid talk execution [' + idStr + ']: ' + cancelReason);
        return true;
    }

    function disposeExecutions(reason) {
        disposed = true;
        contextEpoch++;
        let cancelReason = reason || 'script_reloaded';
        let ids = Array.from(activeExecutions.keys());
        for (let id of ids) {
            if (activeExecutions.get(id).scriptGen !== currentScriptGen) continue;
            try {
                cancelExecution(id, cancelReason);
            } catch (e) {}
        }
    }

    /**
     * 智能实体解析器：支持 UUID、目标视线 raycast("target" / "@target")、或者附近实体名字
     */
    function resolveEntity(player, targetStr) {
        if (!targetStr) return null;
        let s = String(targetStr).trim();
        let server = getServer();

        // 1. 尝试直接作为标准 UUID 解析
        try {
            let uuid = UUID.fromString(s);
            if (player && player.level) {
                let e = player.level.getEntity(uuid);
                if (e) return e;
            }
            if (server) {
                for (let level of server.getAllLevels()) {
                    let e = level.getEntity(uuid);
                    if (e) return e;
                }
            }
        } catch (ignored) {}

        if (!player) return null;
        let level = player.level;

        // 2. 尝试作为视线目标 (target / @target / ^)
        if (s.toLowerCase() === 'target' || s.toLowerCase() === '@target' || s === '^') {
            try {
                let pos = player.getEyePosition(1.0);
                let look = player.getLookAngle();
                let reach = 16.0;
                let end = pos.add(look.x * reach, look.y * reach, look.z * reach);
                let aabb = player.getBoundingBox().expandTowards(look.scale(reach)).inflate(1.0);
                let entities = level.getEntities(player, aabb, e => e.isAlive() && !e.isSpectator());
                let closest = null;
                let minDistance = reach * reach;
                for (let e of entities) {
                    let box = e.getBoundingBox().inflate(0.3);
                    let hit = box.clip(pos, end);
                    if (hit.isPresent()) {
                        let dist = pos.distanceToSqr(hit.get());
                        if (dist < minDistance) {
                            minDistance = dist;
                            closest = e;
                        }
                    }
                }
                if (closest) return closest;
            } catch (ignoredRaycast) {}
        }

        // 3. 在玩家附近 32 格内按实体名/CustomName 匹配
        try {
            let radius = 32.0;
            let nearby = [];
            if (typeof level.getEntities === 'function') {
                nearby = level.getEntities(player, player.getBoundingBox().inflate(radius));
            } else if (typeof level.getEntitiesWithin === 'function') {
                nearby = level.getEntitiesWithin(player.getBoundingBox().inflate(radius));
            }
            for (let e of nearby) {
                if (e === player) continue;
                let name = e.getName().getString();
                let customName = e.getCustomName() ? e.getCustomName().getString() : null;
                if (name.equalsIgnoreCase(s) || (customName && customName.equalsIgnoreCase(s))) {
                    return e;
                }
            }
            // 包含匹配
            for (let e of nearby) {
                if (e === player) continue;
                let name = e.getName().getString();
                let customName = e.getCustomName() ? e.getCustomName().getString() : null;
                if (name.toLowerCase().includes(s.toLowerCase()) || (customName && customName.toLowerCase().includes(s.toLowerCase()))) {
                    return e;
                }
            }
        } catch (ignoredScan) {}
        return null;
    }

    function resolveEntityId(player, targetStr) {
        let entity = resolveEntity(player, targetStr);
        if (entity) return entity.getUuid().toString();
        // 如果未在附近找到实体，但参数本身符合 UUID 格式，则原样返回
        let s = String(targetStr).trim();
        if (s.length === 36 && s.indexOf('-') > 0) return s;
        return null;
    }

    function toJavaList(jsArrayOrList) {
        if (!jsArrayOrList) return new ArrayList();
        if (jsArrayOrList instanceof ArrayList) return jsArrayOrList;
        let list = new ArrayList();
        if (Array.isArray(jsArrayOrList)) {
            for (let item of jsArrayOrList) {
                if (item) list.add(String(item));
            }
        } else if (jsArrayOrList && typeof jsArrayOrList.forEach === 'function') {
            jsArrayOrList.forEach(item => {
                if (item) list.add(String(item));
            });
        } else {
            list.add(String(jsArrayOrList));
        }
        return list;
    }

    // 当前类型化 API 是唯一启动路径；失败不能退回会丢失间隔参数的旧签名。
    function safeStartTopic(observer, participants, topic, directorPrompt, turns, minIntervalMs, allowPlayerInterrupt, replyWindowMs) {
        try {
            let pList = toJavaList(participants);
            let ScriptedConversationApi = Java.loadClass('com.owlmaddie.api.ScriptedConversationApi');
            let LlmBillingPlan = Java.loadClass('com.owlmaddie.llm.LlmBillingPlan');
            let safeTurns = Math.max(1, Math.min(parseInt(turns) || 3, 8));
            let callCount = Math.max(2, Math.min(safeTurns + pList.size() + 2, 16));
            return ScriptedConversationApi.startTopicConversation(observer, pList,
                String(topic || '附近的日常见闻'), String(directorPrompt || ''), safeTurns,
                minIntervalMs, allowPlayerInterrupt, replyWindowMs, LlmBillingPlan.scriptSystem(callCount));
        } catch (error) {
            console.error('[cchat-hybrid] Topic API unavailable or rejected: ' + (error.message || error));
            return null;
        }
    }

    /**
     * 启动一段混合交谈（集成 World Director 场景指示）
     * @param {ServerPlayerEntity} observer 旁观/发起交谈的玩家
     * @param {string} npcIdA 参与者 A 的 UUID 字符串
     * @param {string} npcIdB 参与者 B 的 UUID 字符串
     * @param {string} topic 探讨的话题
     * @param {string} directorPrompt 世界导演指示（舞台情境、氛围与动作指示）
     * @param {number} turnsPerChunk 每次切片对话轮数（默认使用全局配置）
     * @param {number} maxChunks 最大切片数（默认使用全局配置）
     */
    function findSession(sid) {
        if (!sid) return null;
        let s = String(sid);
        if (activeSessions.has(s)) return activeSessions.get(s);
        for (let [k, v] of activeSessions.entries()) {
            if (String(k) === s || (v && String(v.sessionId) === s)) {
                return v;
            }
        }
        for (let execution of activeExecutions.values()) {
            if (!execution) continue;
            if (execution.sessionId === s) return execution.sessionContext;
            let ctx = execution.sessionContext;
            if (ctx) {
                if (String(ctx.sessionId) === s) return ctx;
                if (ctx.internalHandoverSids && ctx.internalHandoverSids.has(s)) return ctx;
            }
        }
        return null;
    }

    function extractResultPayload(result) {
        if (!result) return null;
        if (typeof result.getPayload === 'function') return result.getPayload();
        if (typeof result.getValue === 'function') return result.getValue();
        if (result.payload !== undefined) return result.payload;
        if (result.value !== undefined) return result.value;
        return null;
    }

    // Java may synchronously interrupt a newly allocated session before start returns
    // (for example persona_unresolved). Retain only events from this start call,
    // then replay them after its returned sessionId has been attached to our execution.
    let startingChunkEvents = null;
    function startTrackedChunk(observer, participants, topic, director, turns, minIntervalMs, allowPlayerInterrupt, replyWindowMs) {
        let previous = startingChunkEvents;
        let events = [];
        startingChunkEvents = events;
        try {
            // 向交谈现场周围的旁观 NPC 广播公开对白话题，抬升社交 Urge
            if (participants && participants.length >= 2) {
                let mobA = getEntityByUuid(participants[0]);
                let mobB = getEntityByUuid(participants[1]);
                if (mobA && mobB) {
                    stimulateBystanders(mobA, mobB, true, null, topic);
                }
            }
            return { result: safeStartTopic(observer, participants, topic, director, turns, minIntervalMs, allowPlayerInterrupt, replyWindowMs), events: events };
        } finally {
            startingChunkEvents = previous;
        }
    }

    function replayStartEvents(started, sessionId) {
        for (let entry of started.events) {
            if (String(entry.event.sessionId()) !== String(sessionId)) continue;
            if (entry.kind === 'interrupt') handleConversationInterrupt(entry.event);
            else handleConversationEnd(entry.event);
        }
    }

    function launchHybridConversation(observer, npcIdA, npcIdB, topic, directorPrompt, turnsPerChunk, maxChunks, explicitExecutionId, minIntervalMs, allowPlayerInterrupt, replyWindowMs) {
        if (!isCurrentGeneration()) return null;
        if (!observer || !npcIdA || !npcIdB) {
            console.warn('[cchat-hybrid] Missing observer or participants for hybrid talk');
            if (explicitExecutionId) {
                recordTerminalExecution({
                    id: explicitExecutionId,
                    status: 'failed',
                    reason: 'missing_arguments',
                    sessionId: null,
                    participants: [npcIdA || '', npcIdB || '']
                });
            }
            return null;
        }

        // 检查实体是否已经在交谈中
        if (isExecutionParticipantBusy(npcIdA) || isExecutionParticipantBusy(npcIdB)
            || CChat.isScriptedConversationBusy(npcIdA) || CChat.isScriptedConversationBusy(npcIdB)) {
            tellObserver(observer, '§e[NPCTalk]§c 其中一方正忙于交谈，稍后再试。');
            if (explicitExecutionId) {
                recordTerminalExecution({
                    id: explicitExecutionId,
                    status: 'failed',
                    reason: 'participants_busy',
                    sessionId: null,
                    participants: [npcIdA, npcIdB]
                });
            }
            return null;
        }

        const turnsSetting = turnsPerChunk || config.chunkTurns;
        const safeTurns = resolveTurnCount(turnsSetting);
        const safeMaxChunks = Math.max(1, Math.min(maxChunks || config.maxChunks, 10));
        const interruptible = allowPlayerInterrupt === undefined ? true : allowPlayerInterrupt;
        if (typeof interruptible !== "boolean") {
            if (explicitExecutionId) recordTerminalExecution({ id: explicitExecutionId, status: "failed",
                reason: "invalid_allow_player_interrupt", participants: [npcIdA, npcIdB] });
            return null;
        }
        const interval = Number(minIntervalMs === undefined ? DEFAULT_MIN_INTERVAL_MS : minIntervalMs);
        if (!Number.isInteger(interval) || interval < 0 || interval > 60000) {
            if (explicitExecutionId) recordTerminalExecution({ id: explicitExecutionId, status: 'failed',
                reason: 'invalid_min_interval_ms', participants: [npcIdA, npcIdB] });
            tellObserver(observer, '§c[NPCTalk] 最低间隔须为 0~60000 毫秒的整数。');
            return null;
        }
        const replyWindow = Number(replyWindowMs === undefined ? DEFAULT_REPLY_WINDOW_MS : replyWindowMs);
        if (!Number.isInteger(replyWindow) || replyWindow < 0 || replyWindow > 60000) {
            if (explicitExecutionId) recordTerminalExecution({ id: explicitExecutionId, status: 'failed',
                reason: 'invalid_reply_window_ms', participants: [npcIdA, npcIdB] });
            tellObserver(observer, '§c[NPCTalk] 接话等待须为 0~60000 毫秒的整数。');
            return null;
        }
        const safeTopic = (topic && topic.trim()) ? topic.trim() : '附近的日常见闻';
        let safeDirector = (directorPrompt !== undefined && directorPrompt !== null && directorPrompt.trim())
            ? directorPrompt.trim()
            : (config.directorPrompt || '');

        // 原生写手统一拥有发言数、speed/pause 与输出协议；脚本只传作者要求。
        // 范围已抽定为 safeTurns，不能再向 director 写入另一套范围或收尾下限。

        // 启动第一切片
        const started = startTrackedChunk(
            observer,
            [npcIdA, npcIdB],
            safeTopic,
            safeDirector,
            safeTurns,
            interval,
            interruptible,
            replyWindow
        );
        const result = started.result;
        if (!result || !result.isSuccess()) {
            let msg = result ? (typeof result.getMessage === 'function' ? result.getMessage() : result.message) : 'unknown error';
            console.warn('[cchat-hybrid] Failed to start first chunk: ' + msg);
            tellObserver(observer, '§c[NPCTalk] 会话启动失败: ' + msg);
            if (explicitExecutionId) {
                recordTerminalExecution({
                    id: explicitExecutionId,
                    status: 'failed',
                    reason: 'start_failed: ' + msg,
                    sessionId: null,
                    participants: [npcIdA, npcIdB]
                });
            }
            return null;
        }

        const sessionId = extractResultPayload(result);
        if (!sessionId) return null;
        if (!isCurrentGeneration()) {
            cancelJavaSession(sessionId);
            return null;
        }
        const sessionIdStr = String(sessionId);

        const execId = explicitExecutionId ? String(explicitExecutionId) : generateExecutionId();

        const executionRecord = {
            id: execId,
            status: 'running',
            reason: '',
            sessionId: sessionIdStr,
            participants: [npcIdA, npcIdB],
            sessionContext: null,
            scriptGen: currentScriptGen,
            contextEpoch: contextEpoch
        };

        let observerUuid = '';
        try {
            if (observer) {
                if (typeof observer.getUuid === 'function') observerUuid = String(observer.getUuid());
                else if (typeof observer.getUuidAsString === 'function') observerUuid = String(observer.getUuidAsString());
                else if (observer.uuid) observerUuid = String(observer.uuid);
            }
        } catch (e) {}

        const sessionContext = {
            executionId: execId,
            sessionId: sessionIdStr,
            observer: observer,
            observerUuid: observerUuid,
            participants: [npcIdA, npcIdB],
            initialTopic: safeTopic,
            currentTopic: safeTopic,
            directorPrompt: safeDirector,
            currentChunk: 1,
            maxChunks: safeMaxChunks,
            chunkTurns: safeTurns,
            minIntervalMs: interval,
            allowPlayerInterrupt: interruptible,
            replyWindowMs: replyWindow,
            turnsSetting: turnsSetting,
            fullTranscript: [],
            currentTurnIndex: 0,
            isGenerating: false,
            pendingInterventions: [],
            internalHandoverSids: new Set()
        };

        executionRecord.sessionContext = sessionContext;
        activeExecutions.set(execId, executionRecord);

        activeSessions.set(sessionIdStr, sessionContext);
        entityToSession.set(npcIdA, sessionIdStr);
        entityToSession.set(npcIdB, sessionIdStr);

        replayStartEvents(started, sessionIdStr);

        console.info('[cchat-hybrid] Started hybrid conversation [' + sessionIdStr + '] (exec=' + execId + ') chunk 1/' + safeMaxChunks + ' turns=' + safeTurns + ' topic="' + safeTopic + '" director="' + safeDirector + '"');
        if (isRunningExecution(executionRecord)) {
            tellObserver(observer, '§a[NPCTalk] 对话已启动！§7[切片 1/' + safeMaxChunks + '，每次 ' + safeTurns + ' 轮] 话题: §f' + safeTopic);
        }
        return sessionId;
    }

    // 暴露为全局函数供外部脚本调用（保留旧入口签名与默认行为，仍返回首次 Java sessionId）
    global.startNpcHybridTalk = function (player, npc1, npc2, topic, directorPrompt, turnsPerChunk, maxChunks, minIntervalMs, allowPlayerInterrupt, replyWindowMs) {
        return launchHybridConversation(player, npc1, npc2, topic, directorPrompt, turnsPerChunk, maxChunks, undefined, minIntervalMs, allowPlayerInterrupt, replyWindowMs);
    };

    // Ambient policy shares the Director's existing reservations. A session
    // must not take an actor while a Story owns it or its action is approaching.
    function encounterAvailable(entityId) {
        if (!isCurrentGeneration() || !entityId || isExecutionParticipantBusy(entityId)) return false;
        if (global.cchatStoryTaskLeases && global.cchatStoryTaskLeases[entityId]) return false;
        if (CChat.isScriptedConversationBusy && CChat.isScriptedConversationBusy(entityId)) return false;
        try {
            const nativeControl = Java.loadClass('com.owlmaddie.api.NativeCapabilityControlApi');
            if (nativeControl.dialoguePaused(getEntityByUuid(entityId))) return false;
        } catch (nativeControlUnavailable) {}
        const runtime = global.cchatDirectorRuntime;
        if (runtime && typeof runtime.list === 'function' && runtime.list().some(run =>
            ['running', 'paused'].indexOf(run.status) >= 0 &&
            (run.actor_uuid === entityId || run.target_uuid === entityId))) return false;
        return true;
    }

    function startExecutionResult(observer, npcIdA, npcIdB, topic, directorPrompt, turnsPerChunk, maxChunks, minIntervalMs, allowPlayerInterrupt, replyWindowMs) {
            let execId = generateExecutionId();
            let sid = launchHybridConversation(observer, npcIdA, npcIdB, topic, directorPrompt, turnsPerChunk, maxChunks, execId, minIntervalMs, allowPlayerInterrupt, replyWindowMs);
            let failed = terminalExecutions.get(execId);
            return { execution_id: sid ? execId : null, reason: sid ? '' : (failed ? failed.reason : 'conversation_start_unavailable') };
    }
    // 增加 global.cchatHybridTalk 对外 API（供外部 FSM / Director 等统一等待与取消）
    global.cchatHybridTalk = {
        startResult: startExecutionResult,
        start: function (observer, npcIdA, npcIdB, topic, directorPrompt, turnsPerChunk, maxChunks, minIntervalMs, allowPlayerInterrupt, replyWindowMs) {
            return startExecutionResult(observer, npcIdA, npcIdB, topic, directorPrompt, turnsPerChunk, maxChunks, minIntervalMs, allowPlayerInterrupt, replyWindowMs).execution_id;
        },
        status: function (executionId) {
            return getExecutionStatus(executionId);
        },
        isBusy: function (entityId) {
            return isExecutionParticipantBusy(entityId);
        },
        encounterAvailable: encounterAvailable,
        encounterCandidates: searchNpcCandidates,
        startEncounter: function (observer, actorId, targetId, topic, director, turns, chunks, minIntervalMs) {
            // Recheck at dispatch, not just during the candidate scan.
            if (!encounterAvailable(actorId) || !encounterAvailable(targetId)) return null;
            let executionId = global.cchatHybridTalk.start(observer, actorId, targetId, topic, director, turns, chunks, minIntervalMs);
            let execution = activeExecutions.get(executionId);
            if (execution && execution.sessionContext) execution.sessionContext.isAutonomous = true;
            return executionId;
        },
        cancel: function (executionId, reason) {
            return cancelExecution(executionId, reason);
        },
        dispose: function (reason) {
            return disposeExecutions(reason);
        }
    };

    // 授权并注册感知夹具生产者 (在对话轮次提示词尾部注入周围 NPC 候选 A, B, C...)
    try {
        if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.registerPerceptionProducer) {
            CreatureChatEvents.registerPerceptionProducer('cchat:npc_candidates', 'P1_LOCAL_ENHANCED', 60000);
        } else if (typeof KubeJSEventHelper !== 'undefined' && KubeJSEventHelper.registerPerceptionProducer) {
            KubeJSEventHelper.registerPerceptionProducer('cchat:npc_candidates', 'P1_LOCAL_ENHANCED', 60000);
        }
        console.info('[cchat-hybrid] 注册感知生产者 cchat:npc_candidates 成功');
    } catch (e) {
        console.warn('[cchat-hybrid] 注册感知生产者失败: ' + e);
    }

    let npcCandidatesByNpc = {}; // npcId -> { 'A': { entity, uuid, name, summary }, ... }

    function getDirectionZh(dx, dz) {
        let absX = Math.abs(dx || 0);
        let absZ = Math.abs(dz || 0);
        if (absX < 0.4 && absZ < 0.4) return '身旁';

        let angle = Math.atan2(dz || 0, dx || 0) * 180 / Math.PI;
        if (isNaN(angle)) return (dx || 0) >= 0 ? '东边' : '西边';

        if (angle >= -22.5 && angle < 22.5) return '东边';
        if (angle >= 22.5 && angle < 67.5) return '东南';
        if (angle >= 67.5 && angle < 112.5) return '南边';
        if (angle >= 112.5 && angle < 157.5) return '西南';
        if (angle >= 157.5 || angle < -157.5) return '西边';
        if (angle >= -157.5 && angle < -112.5) return '西北';
        if (angle >= -112.5 && angle < -67.5) return '北边';
        if (angle >= -67.5 && angle < -22.5) return '东北';
        return (dx || 0) >= 0 ? '东边' : '西边';
    }

    /**
     * 严格校验实体是否属于 CreatureChat 系统活跃/受管辖的可对话 NPC
     */
    /**
     * 严格校验实体是否属于 CreatureChat 系统活跃/受管辖的可对话 NPC
     */
    function isCchatEntity(entity) {
        if (!entity) return false;
        let isAlive = (typeof entity.isAlive === 'function') ? entity.isAlive() : (entity.alive !== undefined ? !!entity.alive : true);
        if (!isAlive) return false;
        let isPlayer = (typeof entity.isPlayer === 'function') ? entity.isPlayer() : (entity.player !== undefined ? !!entity.player : false);
        if (isPlayer) return false;

        // 排除掉掉落物、投掷物、盔甲架、展示框、标记点等非生物
        let typeStr = entity.getType ? String(entity.getType()) : (entity.type ? String(entity.type) : '');
        if (typeStr.indexOf('armor_stand') >= 0 || typeStr.indexOf('item_frame') >= 0 || typeStr.indexOf('marker') >= 0 || typeStr.indexOf('experience_orb') >= 0 || typeStr.indexOf('item') >= 0) {
            return false;
        }

        let eid = '';
        if (entity.getStringUUID) {
            eid = String(entity.getStringUUID());
        } else if (entity.getUuid) {
            eid = String(entity.getUuid());
        } else if (entity.uuid) {
            eid = String(entity.uuid);
        }

        // 1. CreatureChat API: CharacterSheet 存在性校验
        if (eid && CChat && typeof CChat.hasCharacterSheet === 'function') {
            try {
                if (CChat.hasCharacterSheet(eid)) return true;
            } catch (e) {}
        }

        // 2. ChatDataManager 活跃记忆/对话表校验
        if (eid) {
            try {
                let ChatDataManager = Java.loadClass('com.owlmaddie.chat.ChatDataManager');
                let serverMgr = ChatDataManager.getServerInstance();
                if (serverMgr && serverMgr.entityChatDataMap && serverMgr.entityChatDataMap.containsKey(eid)) {
                    return true;
                }
            } catch (e) {}
        }

        // 3. 原生实体白名单准入校验 (CreatureChatConfigService)
        try {
            let rawEntity = entity.minecraftEntity ? entity.minecraftEntity : (entity.rawEntity ? entity.rawEntity : entity);
            let ConfigService = Java.loadClass('com.owlmaddie.service.CreatureChatConfigService');
            if (ConfigService && typeof ConfigService.isEntityAllowed === 'function') {
                if (ConfigService.isEntityAllowed(rawEntity)) return true;
            }
        } catch (e) {}

        return false;
    }

    function searchNpcCandidates(initiator, radius) {
        if (!initiator) return [];
        let level = initiator.level || (initiator.getLevel ? initiator.getLevel() : null);
        if (!level) return [];
        let r = radius || 16.0;
        let aabb = initiator.getBoundingBox ? initiator.getBoundingBox().inflate(r) : null;
        if (!aabb) return [];

        let nearby = [];
        try {
            if (typeof level.getEntities === 'function') {
                nearby = level.getEntities(initiator, aabb);
            } else if (typeof level.getEntitiesWithin === 'function') {
                nearby = level.getEntitiesWithin(aabb);
            }
        } catch (e) {
            try {
                if (typeof level.getEntitiesWithin === 'function') {
                    nearby = level.getEntitiesWithin(aabb);
                }
            } catch (e2) {}
        }

        let candidates = [];
        let initiatorUuid = initiator.getUuid ? initiator.getUuid().toString() : String(initiator.uuid || '');

        for (let e of nearby) {
            if (!e) continue;
            let uuid = e.getUuid ? e.getUuid().toString() : String(e.uuid || '');
            if (!uuid || uuid === initiatorUuid) continue; // 排除自身
            if (!isCchatEntity(e)) continue;       // 严格过滤：必须是 cchat 系统活跃可对话 NPC

            // 如果对方已处于正在进行的脚本对话中，暂不列入发起交谈候选
            if (CChat.isScriptedConversationBusy && CChat.isScriptedConversationBusy(uuid)) {
                continue;
            }

            let name = (e.getName && typeof e.getName().getString === 'function') ? e.getName().getString() : '';
            let customName = (e.getCustomName && e.getCustomName() && typeof e.getCustomName().getString === 'function')
                ? e.getCustomName().getString()
                : (e.customName ? String(e.customName) : null);
            let displayName = customName || name || (e.displayName ? (e.displayName.string || String(e.displayName)) : (e.type || 'NPC'));

            let ex = (typeof e.getX === 'function') ? e.getX() : (e.x || 0);
            let ez = (typeof e.getZ === 'function') ? e.getZ() : (e.z || 0);
            let ix = (typeof initiator.getX === 'function') ? initiator.getX() : (initiator.x || 0);
            let iz = (typeof initiator.getZ === 'function') ? initiator.getZ() : (initiator.z || 0);
            let dx = ex - ix;
            let dz = ez - iz;
            let distSq = dx * dx + dz * dz;
            let dist = Math.round(Math.sqrt(distSq) * 10) / 10;
            let dir = getDirectionZh(dx, dz);

            candidates.push({
                entity: e,
                uuid: uuid,
                name: displayName,
                typeId: e.getType ? e.getType().toString() : '',
                distance: dist,
                dir: dir,
                summary: displayName + ' (' + dir + ' ' + dist + '格)'
            });
        }
        candidates.sort((a, b) => a.distance - b.distance);
        return candidates;
    }

    // =========================================================================
    // 旁观者交谈感知与冲动跃迁系统 (Bystander Speech & Urge Resonance System)
    // =========================================================================
    function stimulateBystanders(sourceEntity, targetEntity, isPublic, contentSnippet, topic) {
        if (!sourceEntity || config.enableSpeechUrgeResonance === false) return;
        try {
            let radius = isPublic ? (config.publicTalkRadius || 12.0) : (config.whisperRadius || 8.0);
            let bystanders = searchNpcCandidates(sourceEntity, radius);
            if (!bystanders || bystanders.length === 0) return;

            let sourceId = sourceEntity.getUuid ? sourceEntity.getUuid().toString() : String(sourceEntity.uuid || '');
            let targetId = targetEntity ? (targetEntity.getUuid ? targetEntity.getUuid().toString() : String(targetEntity.uuid || '')) : '';
            let sourceName = (sourceEntity.getName && typeof sourceEntity.getName().getString === 'function')
                ? sourceEntity.getName().getString() : 'Someone';
            let targetName = targetEntity ? ((targetEntity.getName && typeof targetEntity.getName().getString === 'function')
                ? targetEntity.getName().getString() : 'NPC') : 'NPC';

            let baseUrge = isPublic ? (config.publicTalkUrgeBase || 10.0) : (config.whisperUrgeBase || 18.0);

            for (let cand of bystanders) {
                let bId = cand.uuid;
                if (!bId || bId === sourceId || bId === targetId) continue;
                let bEntity = cand.entity;
                if (!bEntity) continue;

                // 视线检查：被实心方块完全遮挡则无法目击/听到清晰交谈
                if (!bEntity.hasLineOfSight(sourceEntity)) continue;

                // 几何距离衰减: 越近好奇与冲动加成越高
                let dist = cand.distance || 5.0;
                let factor = Math.max(0.3, 1.0 - (dist / radius) * 0.6);
                let urgeDelta = Math.round(baseUrge * factor * 10) / 10;

                // 1. 抬升旁观 NPC 的 talkUrge (社交冲动/好奇心)
                if (typeof KubeJSEventHelper !== 'undefined' && typeof KubeJSEventHelper.addTalkUrge === 'function') {
                    KubeJSEventHelper.addTalkUrge(bId, urgeDelta);
                }

                // 2. 写入事实记录 (私聊严格隐藏正文，公聊保留话题/梗概)
                let factSummary = '';
                if (!isPublic) {
                    factSummary = '目击 ' + sourceName + ' 与 ' + targetName + ' 在近距离低声耳语，似乎在避开他人，听不清具体说了什么。';
                } else if (topic) {
                    factSummary = '在近处听到 ' + sourceName + ' 正在与 ' + targetName + ' 公开讨论关于「' + topic + '」的事。';
                } else if (contentSnippet) {
                    let shortSnippet = contentSnippet.length > 25 ? (contentSnippet.substring(0, 22) + '...') : contentSnippet;
                    factSummary = '在近处听到 ' + sourceName + ' 对 ' + targetName + ' 说: "' + shortSnippet + '"。';
                } else {
                    factSummary = '在近处听到 ' + sourceName + ' 与 ' + targetName + ' 正在交谈。';
                }

                if (typeof KubeJSEventHelper !== 'undefined' && typeof KubeJSEventHelper.logNearbyEvent === 'function') {
                    KubeJSEventHelper.logNearbyEvent(bId, factSummary, 0);
                }

                // 3. 注入高置信度感知固件 (Perception Fixture: 30秒情境有效)
                let dimensionStr = 'minecraft:overworld';
                if (bEntity.level && bEntity.level.dimension) {
                    dimensionStr = String(bEntity.level.dimension.location ? bEntity.level.dimension.location() : bEntity.level.dimension);
                }
                let fixtureObj = {
                    fixtureId: 'speech_witness_' + bId,
                    producer: isPublic ? 'cchat:public_speech_witness' : 'cchat:whisper_witness',
                    subject: { type: 'world', id: 'minecraft:speech' },
                    observerNpcId: bId,
                    playerId: '',
                    observedAt: Date.now(),
                    expiresAt: Date.now() + 30000,
                    dimension: dimensionStr,
                    authority: 'P1_LOCAL_ENHANCED',
                    confidence: 1.0,
                    summary: factSummary
                };
                if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.emitPerceptionFixture) {
                    CreatureChatEvents.emitPerceptionFixture(bId, JSON.stringify(fixtureObj));
                } else if (typeof KubeJSEventHelper !== 'undefined' && KubeJSEventHelper.emitPerceptionFixture) {
                    KubeJSEventHelper.emitPerceptionFixture(bId, JSON.stringify(fixtureObj));
                }
            }
        } catch (err) {
            console.warn('[cchat-hybrid] 旁观交谈刺激处理异常: ' + (err.message || err));
        }
    }


    // 玩家发话时注入当前感知
    let onMsgRegister = (typeof KubeJSEventHelper !== 'undefined' && KubeJSEventHelper.onPlayerSendMessage)
        ? KubeJSEventHelper.onPlayerSendMessage
        : ((typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.onPlayerSendMessage) ? CreatureChatEvents.onPlayerSendMessage : null);

    if (onMsgRegister) {
        onMsgRegister(event => {
            try {
                let npcId = event.entityId;
                let initiator = getEntityByUuid(npcId);
                // 若该 NPC 正在参与自发微型闲聊，打断当前会话以优先响应玩家交互 (Barge-in)
                if (entityToSession.has(String(npcId))) {
                    let activeSid = entityToSession.get(String(npcId));
                    let sess = findSession(activeSid);
                    if (sess && sess.isAutonomous) {
                        try {
                            if (typeof CChat.cancelScriptedConversation === "function") {
                                CChat.cancelScriptedConversation(activeSid, "player_barge_in");
                            }
                        } catch (cancelErr) {}
                    }
                }
                if (!initiator) {
                    console.warn('[cchat-hybrid] onPlayerSendMessage: 无法找到发起者 NPC: ' + npcId);
                    return;
                }

                let candidates = searchNpcCandidates(initiator, 16.0);
                let letters = ['A', 'B', 'C', 'D', 'E', 'F'];
                let options = {};
                let descList = [];
                let count = Math.min(letters.length, candidates.length);
                for (let i = 0; i < count; i++) {
                    let ch = candidates[i];
                    let letter = letters[i];
                    options[letter] = ch;
                    descList.push('[' + letter + '] ' + ch.summary);
                }
                npcCandidatesByNpc[npcId] = options;

                console.info('[cchat-hybrid] 玩家对 NPC ' + npcId + ' 发起对话，周围可交谈 NPC 候选: ' + (descList.length > 0 ? descList.join(', ') : '无'));

                let summaryText = '';
                if (descList.length > 0) {
                    summaryText = '附近可交谈NPC: ' + descList.slice(0, 3).join('; ') + '。若发起交谈，请调用 cchat:talk_to_npc 并在参数指定选项字母(如 target=A; topic=...)。';
                } else {
                    summaryText = '附近16格内未见其他可交谈NPC。';
                }
                if (summaryText.length > 250) {
                    summaryText = summaryText.substring(0, 247) + '...';
                }

                let dimensionStr = 'minecraft:overworld';
                if (initiator.level && initiator.level.dimension) {
                    dimensionStr = String(initiator.level.dimension.location ? initiator.level.dimension.location() : initiator.level.dimension);
                }

                let fixtureObj = {
                    fixtureId: 'npc_candidates_' + npcId,
                    producer: 'cchat:npc_candidates',
                    subject: { type: 'world', id: 'minecraft:npcs' },
                    observerNpcId: npcId,
                    playerId: '',
                    observedAt: Date.now(),
                    expiresAt: 0,
                    dimension: dimensionStr,
                    authority: 'P1_LOCAL_ENHANCED',
                    confidence: 1.0,
                    summary: summaryText
                };

                let emitRes = null;
                if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.emitPerceptionFixture) {
                    emitRes = CreatureChatEvents.emitPerceptionFixture(npcId, JSON.stringify(fixtureObj));
                } else if (typeof KubeJSEventHelper !== 'undefined' && KubeJSEventHelper.emitPerceptionFixture) {
                    emitRes = KubeJSEventHelper.emitPerceptionFixture(npcId, JSON.stringify(fixtureObj));
                }
                if (emitRes) {
                    console.info('[cchat-hybrid] 注入感知夹具结果: success=' + emitRes.isSuccess() + ' detail=' + emitRes.getMessage());
                }
            } catch (err) {
                console.warn('[cchat-hybrid] onPlayerSendMessage 处理 NPC 夹具异常: ' + (err.stack || err));
            }
        });
    }

    // -------------------------------------------------------------------------
    // 注册顶部扩展动作: cchat:talk_to_npc (结合 A/B/C/D 候选池)
    // -------------------------------------------------------------------------
    const registerExt = (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.registerExtensionAction)
        ? CreatureChatEvents.registerExtensionAction
        : (typeof KubeJSEventHelper !== 'undefined' ? KubeJSEventHelper.registerExtensionAction : null);

    function parseTalkToNpcArgument(raw) {
        let target = '';
        let topic = '最近发生了什么';
        let s = String(raw || '').trim();
        if (!s) return { target: target, topic: topic };

        let parts = s.split(/[;,]/);
        for (let part of parts) {
            let p = part.trim();
            let eqIdx = p.indexOf('=');
            if (eqIdx < 0) eqIdx = p.indexOf(':');
            if (eqIdx > 0) {
                let key = p.substring(0, eqIdx).trim().toLowerCase();
                let val = p.substring(eqIdx + 1).trim();
                if (key === 'target' || key === 'npc' || key === 'to') {
                    target = val;
                } else if (key === 'topic' || key === 'about' || key === 'content') {
                    topic = val;
                }
            }
        }
        if (!target) {
            if (parts.length >= 2) {
                target = parts[0].trim();
                topic = parts.slice(1).join(',').trim();
            } else {
                target = s;
            }
        }
        target = target.replace(/[\[\]]/g, '').trim();
        return { target: target, topic: topic };
    }

    if (registerExt) {
        registerExt(
            'cchat',
            'talk_to_npc',
            'STRING',
            'Walk up to and converse with a nearby NPC about a topic. Argument format: "target=OPTION_LETTER; topic=TOPIC" (e.g. "target=A; topic=最近过得咋样"). Check the [cchat:npc_candidates] perception fixture for available NPC letters (A, B, C...). Always speak natural spoken dialogue first.',
            context => {
                let npcId = (typeof context.entityId === 'function') ? context.entityId() : context.entityId;
                let playerId = (typeof context.playerId === 'function') ? context.playerId() : context.playerId;
                let arg = (typeof context.stringArgument === 'function') ? context.stringArgument() : (context.stringArgument || '');

                let parsed = parseTalkToNpcArgument(arg);
                let targetRaw = parsed.target;
                let topic = parsed.topic || '最近发生了什么';

                let initiator = getEntityByUuid(npcId);
                let player = getPlayerByUuid(playerId);
                if (!player) {
                    let server = getServer();
                    if (server && server.getPlayerList) {
                        let players = server.getPlayerList().getPlayers();
                        if (players && !players.isEmpty()) {
                            player = players.get(0);
                        }
                    }
                }
                if (!player && initiator && initiator.level) {
                    try {
                        let pNearby = initiator.level.getNearestPlayer(initiator, 32.0);
                        if (pNearby) player = pNearby;
                    } catch (e) {}
                }

                if (!initiator) {
                    return JSON.stringify({ success: false, detail: 'initiator_not_found', perception: '' });
                }

                let targetEntity = null;
                let targetId = null;
                let targetDisplayName = '';

                // 1. 优先从本轮 A/B/C/D 候选池中查找 (零歧义、跨多语言和翻译键)
                let upperTarget = targetRaw.toUpperCase();
                let options = npcCandidatesByNpc[npcId] || {};
                let candidate = options[upperTarget];

                if (candidate) {
                    targetEntity = candidate.entity;
                    targetId = candidate.uuid;
                    targetDisplayName = candidate.name;
                    console.info('[cchat-hybrid] Matched target from candidate pool [' + upperTarget + ']: ' + targetDisplayName);
                } else {
                    // 2. 降级回退：按名字、准星或 UUID 查找
                    targetEntity = resolveEntity(initiator, targetRaw);
                    if (!targetEntity && player) {
                        targetEntity = resolveEntity(player, targetRaw);
                    }
                    if (targetEntity) {
                        targetId = targetEntity.getUuid().toString();
                        targetDisplayName = (targetEntity.getName && typeof targetEntity.getName().getString === 'function')
                            ? targetEntity.getName().getString()
                            : targetRaw;
                        console.info('[cchat-hybrid] Matched target from fallback resolveEntity: ' + targetDisplayName);
                    }
                }

                if (!targetEntity || !targetId) {
                    let failMsg = '未在附近找到名为或选项代号为 [' + targetRaw + '] 的交谈目标。';
                    return JSON.stringify({
                        success: false,
                        detail: 'target_not_found',
                        perception: failMsg
                    });
                }

                let sid = launchHybridConversation(
                    player,
                    npcId,
                    targetId,
                    topic,
                    config.directorPrompt,
                    config.chunkTurns,
                    config.maxChunks
                );

                if (sid) {
                    return JSON.stringify({
                        success: true,
                        detail: 'started_talk:' + sid,
                        perception: '你已走向 ' + targetDisplayName + ' 并开启关于 "' + topic + '" 的交谈。'
                    });
                } else {
                    return JSON.stringify({
                        success: false,
                        detail: 'failed_to_launch',
                        perception: '当前无法启动交谈（可能对方正忙或处于对话中）。'
                    });
                }
            }
        );
        console.info('[cchat-hybrid] Successfully registered extension action cchat:talk_to_npc');
    }


    // =========================================================================
    // Hybrid 响应式会话引擎：未竟台本截取 + 外界扰动信箱 + 软硬上限自主散场
    // =========================================================================

    function resolveNpcName(entityId) {
        if (!entityId) return 'NPC';
        let ent = getEntityByUuid(entityId);
        if (ent && ent.getName && typeof ent.getName().getString === 'function') {
            return ent.getName().getString();
        }
        return String(entityId).substring(0, 8);
    }

    function getDistance(e1, e2) {
        if (!e1 || !e2) return 999;
        try {
            let p1 = e1.blockPosition ? e1.blockPosition() : (e1.position ? e1.position() : null);
            let p2 = e2.blockPosition ? e2.blockPosition() : (e2.position ? e2.position() : null);
            if (!p1 || !p2) return 999;
            let dx = (p1.getX ? p1.getX() : p1.x) - (p2.getX ? p2.getX() : p2.x);
            let dy = (p1.getY ? p1.getY() : p1.y) - (p2.getY ? p2.getY() : p2.y);
            let dz = (p1.getZ ? p1.getZ() : p1.z) - (p2.getZ ? p2.getZ() : p2.z);
            return Math.sqrt(dx * dx + dy * dy + dz * dz);
        } catch (e) {
            return 999;
        }
    }

    // Public transcript contains displayed turns only, never unplayed plan text.
    function getSpokenTranscript(session) {
        try {
            const entries = CChat.getScriptedConversationTranscript(UUID.fromString(String(session.sessionId)));
            const count = entries && typeof entries.size === 'function' ? entries.size() : 0;
            const lines = [];
            for (let i = Math.max(0, count - 3); i < count; i++) {
                const entry = entries.get(i);
                lines.push(resolveNpcName(String(entry.speakerId())) + ' [已说]: ' + JSON.stringify(String(entry.text())));
            }
            if (lines.length) return lines;
        } catch (transcriptUnavailable) {}
        return session.fullTranscript.slice(-3).map(e => e.speakerName + ' [已说]: ' + JSON.stringify(e.text));
    }

    function handleIntervention(session, intervention) {
        if (!session) return false;

        let execId = session.executionId;
        let execution = activeExecutions.get(execId);
        if (!isRunningExecution(execution)) {
            console.info('[cchat-hybrid] Execution [' + execId + '] is cancelled/terminal; ignoring intervention.');
            return false;
        }

        // 1. 单飞行锁：若当前正处于异步请求中，将事件存入待命信箱（Pending Mailbox），绝不丢消息
        if (session.isGenerating) {
            console.info(`[cchat-hybrid] In-flight generating: buffered pending intervention: [${intervention.type}] ${intervention.content}`);
            session.pendingInterventions.push(intervention);
            return true;
        }

        // 2. 硬上限防爆检查
        if (session.currentChunk >= session.maxChunks) {
            console.info(`[cchat-hybrid] Session [${session.sessionId}] has reached hard maxChunks limit (${session.maxChunks}).`);
            let obs = (session.observer && (typeof session.observer.isRemoved !== 'function' || !session.observer.isRemoved())) ? session.observer : getPlayerByUuid(session.observerUuid);
            tellObserver(obs, '§7[NPCTalk] 对话已达到最大切片上限，NPC 准备各自离去。');
            return false;
        }

        session.isGenerating = true;

        // 3. Only actually displayed speech may seed a reactive chunk.
        let spokenList = getSpokenTranscript(session);

        // 4. 立即叫停 Java 正在运行的旧 Script（内部交接，记录至 internalHandoverSids）
        let oldSid = session.sessionId;
        if (session.internalHandoverSids) {
            session.internalHandoverSids.add(oldSid);
        }
        cancelJavaSession(oldSid);

        // 清理旧 sid 映射
        activeSessions.delete(oldSid);
        for (let p of session.participants) {
            if (String(entityToSession.get(p)) === oldSid) {
                entityToSession.delete(p);
            }
        }

        // 5. 组装纯事实客观上下文流（Zero-LLM Assembly）
        let facts = [];
        facts.push('[SCENE STATUS: INTERRUPTED BY EXTERNAL DELTA]');
        if (spokenList.length > 0) {
            facts.push(`- 已播对白: ${spokenList.join('；')}`);
        }
        // 合并本次打断与先前积压未处理的扰动
        let allInterventions = [intervention].concat(session.pendingInterventions || []);
        session.pendingInterventions = [];

        facts.push('[INTERRUPTIONS & EXTERNAL DELTA]');
        for (let ev of allInterventions) {
            let spk = ev.speakerName || '玩家';
            if (ev.type === 'whisper') {
                facts.push(`- [私聊耳语] ${spk} 悄悄对 ${ev.targetName || '目标NPC'} 说: "${ev.content}"（注意：其他NPC并未听见此耳语）`);
            } else if (ev.type === 'action') {
                facts.push(`- [动作/行为] ${spk} 做出动作: ${ev.content}`);
            } else {
                facts.push(`- [公开插话] ${spk} 在附近公开说道: "${ev.content}"`);
            }
        }

        let nextChunk = session.currentChunk + 1;
        let isLastChunk = (nextChunk >= session.maxChunks);

        let reactiveDirector = (session.directorPrompt ? session.directorPrompt + '\n' : '') + facts.join('\n') + '\n\n' +
            '【导演指令】：以此突发事件为转折点，重塑接下来的新对白。\n' +
            '1. 自然体现角色对变故的即时反应与情绪（如被食物吸引、被私聊提醒后的微调、或回应插话）。\n' +
            (isLastChunk
                ? '2. 【终极收尾】：本轮为最终轮次，请在此轮内自然礼貌地告别并结束整场交谈。\n'
                : '2. 推动对话走向新的互动焦点，请勿重复开篇套话。\n');

        let reactiveTopic = `突发变故转折：${intervention.content}`;
        // 动态 Chunk 大小：响应插话时，2~3 轮短促有力、最自然
        let turns = isLastChunk ? 2 : 3;

        let server = getServer();
        if (server) {
            let CompletableFuture = Java.loadClass('java.util.concurrent.CompletableFuture');
            let TimeUnit = Java.loadClass('java.util.concurrent.TimeUnit');
            CompletableFuture.runAsync(() => {
                server.execute(() => {
                    try {
                        // 外部取消整场必须阻止 400ms 后续接续
                        if (!isRunningExecution(execution)) {
                            console.info('[cchat-hybrid] Delayed reactive chunk cancelled for execution [' + execId + '].');
                            return;
                        }

                        let observer = (session.observer && (typeof session.observer.isRemoved !== 'function' || !session.observer.isRemoved()))
                            ? session.observer
                            : getPlayerByUuid(session.observerUuid);

                        if (!observer) {
                            session.isGenerating = false;
                            console.warn('[cchat-hybrid] Observer absent during reactive chunk launch for execution [' + execId + '].');
                            finishExecution(execution, 'failed', 'observer_absent');
                            return;
                        }

                        console.info(`[cchat-hybrid] Launching reactive Chunk ${nextChunk}/${session.maxChunks} [topic: ${reactiveTopic}]`);
                        let started = startTrackedChunk(
                            observer,
                            session.participants,
                            reactiveTopic,
                            reactiveDirector,
                            turns,
                            session.minIntervalMs,
                            session.allowPlayerInterrupt,
                            session.replyWindowMs
                        );
                        let nextResult = started.result;

                        if (nextResult && nextResult.isSuccess()) {
                            let newSid = extractResultPayload(nextResult);
                            if (!newSid) {
                                finishExecution(execution, 'failed', 'reactive_chunk_missing_session');
                                return;
                            }
                            if (!isRunningExecution(execution)) {
                                cancelJavaSession(newSid);
                                return;
                            }
                            let newSidStr = String(newSid);
                            session.sessionId = newSidStr;
                            session.currentChunk = nextChunk;
                            session.currentTopic = reactiveTopic;
                            session.currentTurnIndex = 0;
                            session.isGenerating = false;
                            activeSessions.set(newSidStr, session);
                            for (let p of session.participants) {
                                entityToSession.set(p, newSidStr);
                            }
                            execution.sessionId = newSidStr;
                            replayStartEvents(started, newSidStr);
                            console.info(`[cchat-hybrid] Successfully transitioned to reactive Chunk ${nextChunk}/${session.maxChunks} [${newSidStr}]`);
                        } else {
                            session.isGenerating = false;
                            let errMsg = nextResult ? (typeof nextResult.getMessage === 'function' ? nextResult.getMessage() : nextResult.message) : 'error';
                            console.warn('[cchat-hybrid] Reactive chunk refused: ' + errMsg);
                            finishExecution(execution, 'failed', 'reactive_chunk_failed: ' + errMsg);
                        }
                    } catch (err) {
                        session.isGenerating = false;
                        console.error('[cchat-hybrid] Error launching reactive chunk: ' + err);
                        finishExecution(execution, 'failed', 'reactive_chunk_error: ' + (err.message || err));
                    }
                });
            }, CompletableFuture.delayedExecutor(400, TimeUnit.MILLISECONDS)); // 400ms 人类听觉汇聚停顿
            return true;
        }
        session.isGenerating = false;
        finishExecution(execution, 'failed', 'server_not_available');
        return false;
    }

    // 监听每轮对白：记录播放指针与上下文历史
    CChat.onScriptedConversationTurn(event => {
        if (!isCurrentGeneration()) return;
        let sid = event.sessionId() ? String(event.sessionId()) : '';
        let session = findSession(sid);
        if (session && String(session.sessionId) === sid && !session.internalHandoverSids.has(sid)
            && isRunningExecution(activeExecutions.get(session.executionId))) {
            session.currentTurnIndex = event.turnIndex() + 1;
            let speakerId = String(event.speakerEntityId());
            let speakerName = resolveNpcName(speakerId);
            session.fullTranscript.push({
                speaker: speakerId,
                speakerName: speakerName,
                text: event.text(),
                turnIndex: event.turnIndex(),
                chunk: session.currentChunk
            });
            console.debug(`[cchat-hybrid] [${sid}] Chunk ${session.currentChunk} Turn ${event.turnIndex()}: ${speakerName} -> "${event.text()}"`);
        }
    });

    // 监听会话结束：无外界干预自然散场；有积压信箱则接续消费
    function handleConversationEnd(event) {
        if (!isCurrentGeneration()) return;
        try {
            let sid = event.sessionId() ? String(event.sessionId()) : '';
            let reason = String(event.reason());
            let turnsCompleted = (typeof event.turnCount === "function") ? event.turnCount() : ((typeof event.turnsCompleted === "function") ? event.turnsCompleted() : (event.turnCount || 0));
            console.info(`[cchat-hybrid] onScriptedConversationEnd received: sid=${sid} reason=${reason} turns=${turnsCompleted} activeSessions=${activeSessions.size}`);

            let session = findSession(sid);
            if (!session) {
                if (startingChunkEvents) startingChunkEvents.push({ kind: 'end', event: event });
                return;
            }

            let execId = session.executionId;
            let execution = activeExecutions.get(execId);

            // 清理实体映射
            for (let p of session.participants) {
                if (String(entityToSession.get(p)) === sid) {
                    entityToSession.delete(p);
                }
            }
            activeSessions.delete(sid);

            // 若整场逻辑执行已被取消或已为终态，不重复推进
            if (!isRunningExecution(execution)) {
                return;
            }

            // 若由打断交接引起（handleIntervention 内部交接），无需整场结束
            if (session.internalHandoverSids && session.internalHandoverSids.has(sid)) {
                console.info(`[cchat-hybrid] Session [${sid}] ended due to internal handover.`);
                return;
            }

            // 检查播放期间是否有积压未处理的扰动事件（Mailbox）
            if (session.pendingInterventions && session.pendingInterventions.length > 0) {
                let pendingEv = session.pendingInterventions.shift();
                console.info(`[cchat-hybrid] Consuming pending intervention from mailbox: [${pendingEv.type}] ${pendingEv.content}`);
                let consumed = handleIntervention(session, pendingEv);
                if (consumed) {
                    return;
                }
            }

            // 【软上限自然散场 (Soft Limit)】：
            // 无任何外界打扰，小节播完即自然告一段落，绝不自动循环复读话题！
            console.info(`[cchat-hybrid] Natural conclusion reached for session [${sid}] (chunk ${session.currentChunk}/${session.maxChunks}).`);
            let observer = (session.observer && (typeof session.observer.isRemoved !== 'function' || !session.observer.isRemoved()))
                ? session.observer
                : getPlayerByUuid(session.observerUuid);
            // Java onEnd 无 pendingInterventions 时才 succeeded
            finishExecution(execution, 'succeeded', reason || 'script_complete');
            tellObserver(observer, '§7[NPCTalk] 对话自然告一段落，双方停止了交谈。');
        } catch (err) {
            console.error('[cchat-hybrid] Error in onScriptedConversationEnd handler: ' + err);
        }
    }
    CChat.onScriptedConversationEnd(handleConversationEnd);

    // 监听底层打断事件：外部 onInterrupt 非内部 handover 则 cancelled/failed
    function handleConversationInterrupt(event) {
        if (!isCurrentGeneration()) return;
        let sid = event.sessionId() ? String(event.sessionId()) : '';
        let session = findSession(sid);
        if (!session) {
            if (startingChunkEvents) startingChunkEvents.push({ kind: 'interrupt', event: event });
            return;
        }

        let reason = String(event.reason());
        console.info(`[cchat-hybrid] Session [${sid}] received interrupt event: ${reason}`);

        // 内部交接引起的中断不作为整场取消
        if (session.internalHandoverSids && session.internalHandoverSids.has(sid)) {
            return;
        }
        if (session.isGenerating && session.sessionId !== sid) {
            return;
        }

        let execId = session.executionId;
        let execution = activeExecutions.get(execId);
        if (isRunningExecution(execution)) {
            let isCancel = (reason === 'cancelled' || reason === 'player_interrupted' || reason === 'stopped'
                || reason === 'forced_end' || reason === 'context_closed');
            let termStatus = isCancel ? 'cancelled' : 'failed';
            finishExecution(execution, termStatus, reason || 'interrupted');
        }
        // 彻底清理实体映射与会话映射，防止残留为僵尸 Session
        for (let p of session.participants) {
            if (String(entityToSession.get(p)) === sid) {
                entityToSession.delete(p);
            }
        }
        activeSessions.delete(sid);
    }
    CChat.onScriptedConversationInterrupt(handleConversationInterrupt);

    if (CChat.onPlayerSendMessage) {
        CChat.onPlayerSendMessage(event => {
            try {
                let player = event.getPlayer();
                let message = String(event.getMessage() || "").trim();
                let targetEntityId = String(event.getEntityId() || "");
                if (!player || !message) return;

                let isPublic = (typeof event.isPublicSpeech === "function") ? event.isPublicSpeech() : false;
                let targetMob = (typeof event.getEntity === "function") ? event.getEntity() : getEntityByUuid(targetEntityId);

                // 无论是否进入多轮剧本，均向周围旁观 NPC 辐射交谈刺激与耳语感知
                stimulateBystanders(player, targetMob, isPublic, message, null);

                // 原生会话在玩家输入入口完成抢占、重规划及 CHAT 去重；脚本不再另起一场。

            } catch (e) {
                console.error("[cchat-hybrid] Error in onPlayerSendMessage handler: " + e);
            }
        });
    }


        // =========================================================================
    // 统一脚本指令体系：/cchat_script
    // =========================================================================

    /**
     * 开放子指令挂载能力：任何脚本均可通过此 API 向 /cchat_script 挂载子命令
     * @param {string} subcommandName 子指令名称（例如 'spar', 'quest'）
     * @param {function(rootNode, Commands, Arguments, event)} builder 构建器函数
     */
    global.registerCchatScriptSubcommand = function (subcommandName, builder) {
        if (!global.cchatScriptSubcommandBuilders) {
            global.cchatScriptSubcommandBuilders = [];
        }
        global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (item) {
            return item.name !== subcommandName;
        });
        global.cchatScriptSubcommandBuilders.push({ name: subcommandName, builder: builder });
    };

    /**
     * 注册 NPCTalk 专属子指令分支：/cchat_script npctalk ...
     */
    function buildNpcTalkBranch(rootNode, Commands, Arguments, event) {
        let npctalkNode = Commands.literal('npctalk')
            .executes(ctx => {
                let player = ctx.getSource().getPlayer();
                let tell = (msg) => player ? player.tell(msg) : console.info(msg);
                tell('§6=== CreatureChat NPCTalk 指令帮助 ===');
                tell('§e/cchat_script npctalk config §7- 查看当前切片轮数、最大切片数与导演提示词');
                tell('§e/cchat_script npctalk set_turns <min> [max] §7- 设置切片轮数（可填单一固定值或两个参数设定随机范围，如 3 5）');
                tell('§e/cchat_script npctalk set_chunks <1~10> §7- 设置最大切片数量');
                tell('§e/cchat_script npctalk set_director <提示词> §7- 设置世界导演场景指令');
                tell('§e/cchat_script npctalk clear_director §7- 清除世界导演提示词');
                tell('§e/cchat_script npctalk start <npc1> <npc2> [topic] §7- 使用当前配置发起交谈');
                tell('§e/cchat_script npctalk direct <npc1> <npc2> <turns> <chunks> <topic> <director> §7- 单次全参数指定发起');
                tell('§e/cchat_script npctalk whisper <npc> <内容> §7- 对交谈中的 NPC 发送悄悄话（信息差干预）');
                tell('§e/cchat_script npctalk interrupt <npc> <内容> §7- 在交谈圈内公聊插话');
                tell('§e/cchat_script npctalk action <npc> <动作> §7- 做动作吸引 NPC 注意（Urge/动作干预）');
                tell('§e/cchat_script npctalk stop <npc> §7- 强制中止该 NPC 参与的对话');
                tell('§e/cchat_script npctalk status [npc] §7- 查看活跃会话状态及对白转录');
                tell('§7提示: <npc> 参数支持实体名称、视线目标(target)、或完整UUID');
                return 1;
            });

        // 1. 查看配置
        npctalkNode.then(
            Commands.literal('config')
                .executes(ctx => {
                    let player = ctx.getSource().getPlayer();
                    let tell = (msg) => player ? player.tell(msg) : console.info(msg);
                    tell('§6[NPCTalk] 当前全局配置:');
                    tell(`§7- 单一切片轮数 (chunkTurns): §f${config.chunkTurns}`);
                    tell(`§7- 最大切片数量 (maxChunks): §f${config.maxChunks}`);
                    tell(`§7- 世界导演提示词 (directorPrompt): §f${config.directorPrompt ? config.directorPrompt : '§8(未设置)'}`);
                    tell(`§7- 当前活跃 Hybrid 会话数: §f${activeSessions.size}`);
                    return 1;
                })
        );
        // 2. 设置单一切片轮数: set_turns <min|range> [max]
        // 支持: /cchat_script npctalk set_turns 3 5  或者  /cchat_script npctalk set_turns 3-5 / 7~9
        npctalkNode.then(
            Commands.literal('set_turns')
                .then(Commands.argument('arg1', Arguments.STRING.create(event))
                    .executes(ctx => {
                        let arg1 = Arguments.STRING.getResult(ctx, 'arg1').trim();
                        let player = ctx.getSource().getPlayer();
                        let match = arg1.match(/^(\d+)\s*[-~至到]\s*(\d+)$/);
                        if (match) {
                            let min = parseInt(match[1]);
                            let max = parseInt(match[2]);
                            if (min > max) { let t = min; min = max; max = t; }
                            min = Math.max(2, Math.min(min, 8));
                            max = Math.max(2, Math.min(max, 8));
                            config.chunkTurns = (min === max) ? min : (min + '-' + max);
                            let msg = "§a[NPCTalk] 已更新每次切片对话轮数为随机范围: §e" + config.chunkTurns + " §a轮";
                            if (player) player.tell(msg); else console.info(msg);
                        } else {
                            let single = parseInt(arg1);
                            if (isNaN(single)) single = 4;
                            let turns = Math.max(2, Math.min(single, 8));
                            config.chunkTurns = turns;
                            let msg = "§a[NPCTalk] 已更新每次切片对话轮数为固定: §e" + turns + " §a轮";
                            if (player) player.tell(msg); else console.info(msg);
                        }
                        return 1;
                    })
                    .then(Commands.argument('arg2', Arguments.STRING.create(event))
                        .executes(ctx => {
                            let arg1 = Arguments.STRING.getResult(ctx, 'arg1').trim();
                            let arg2 = Arguments.STRING.getResult(ctx, 'arg2').trim();
                            let min = parseInt(arg1) || 3;
                            let max = parseInt(arg2) || 5;
                            if (min > max) { let t = min; min = max; max = t; }
                            min = Math.max(2, Math.min(min, 8));
                            max = Math.max(2, Math.min(max, 8));
                            config.chunkTurns = (min === max) ? min : (min + '-' + max);
                            let player = ctx.getSource().getPlayer();
                            let msg = "§a[NPCTalk] 已更新每次切片对话轮数为随机范围: §e" + config.chunkTurns + " §a轮";
                            if (player) player.tell(msg); else console.info(msg);
                            return 1;
                        })
                    )
                )
        );

        // 3. 设置最大切片数
        npctalkNode.then(
            Commands.literal('set_chunks')
                .then(Commands.argument('chunks', Arguments.INTEGER.create(event))
                    .executes(ctx => {
                        let chunks = Arguments.INTEGER.getResult(ctx, 'chunks');
                        config.maxChunks = Math.max(1, Math.min(chunks, 10));
                        let player = ctx.getSource().getPlayer();
                        let msg = `§a[NPCTalk] 已更新最大切片数为: §e${config.maxChunks}`;
                        if (player) player.tell(msg); else console.info(msg);
                        return 1;
                    })
                )
        );

        // 开关自主偶遇闲聊: set_auto <true|false>
        npctalkNode.then(
            Commands.literal('set_auto')
                .then(Commands.argument('enabled', Arguments.BOOLEAN.create(event))
                    .executes(ctx => {
                        let en = Arguments.BOOLEAN.getResult(ctx, 'enabled');
                        let player = ctx.getSource().getPlayer();
                        if (!global.cchatNpcEncounterConfig) {
                            let unavailable = '§c[NPCTalk] 未安装独立 npc_talk_encounters.js。';
                            if (player) player.tell(unavailable); else console.warn(unavailable);
                            return 0;
                        }
                        global.cchatNpcEncounterConfig.enableAutonomousEncounter = en;
                        let msg = `§a[NPCTalk] 已${en ? "开启" : "关闭"}自主偶遇微型闲聊。`;
                        if (player) player.tell(msg); else console.info(msg);
                        return 1;
                    })
                )
        );

        // 4. 设置世界导演提示词
        npctalkNode.then(
            Commands.literal('set_director')
                .then(Commands.argument('director', Arguments.GREEDY_STRING.create(event))
                    .executes(ctx => {
                        let dir = Arguments.GREEDY_STRING.getResult(ctx, 'director');
                        config.directorPrompt = dir ? dir.trim() : '';
                        let player = ctx.getSource().getPlayer();
                        let msg = `§a[NPCTalk] 已更新世界导演提示词为: §f${config.directorPrompt}`;
                        if (player) player.tell(msg); else console.info(msg);
                        return 1;
                    })
                )
        );

        // 5. 清除世界导演提示词
        npctalkNode.then(
            Commands.literal('clear_director')
                .executes(ctx => {
                    config.directorPrompt = '';
                    let player = ctx.getSource().getPlayer();
                    let msg = '§a[NPCTalk] 已清除世界导演提示词。';
                    if (player) player.tell(msg); else console.info(msg);
                    return 1;
                })
        );

        // 6. 发起交谈：start <npc1> <npc2> [topic]
        npctalkNode.then(
            Commands.literal('start')
                .then(Commands.argument('npc1', Arguments.STRING.create(event))
                    .then(Commands.argument('npc2', Arguments.STRING.create(event))
                        .executes(ctx => {
                            let player = ctx.getSource().getPlayer();
                            if (!player) return 0;
                            let raw1 = Arguments.STRING.getResult(ctx, 'npc1');
                            let raw2 = Arguments.STRING.getResult(ctx, 'npc2');
                            let id1 = resolveEntityId(player, raw1);
                            let id2 = resolveEntityId(player, raw2);
                            if (!id1) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw1}`); return 0; }
                            if (!id2) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw2}`); return 0; }
                            let sid = launchHybridConversation(player, id1, id2, '附近的日常见闻', config.directorPrompt, config.chunkTurns, config.maxChunks);
                            return sid ? 1 : 0;
                        })
                        .then(Commands.argument('topic', Arguments.GREEDY_STRING.create(event))
                            .executes(ctx => {
                                let player = ctx.getSource().getPlayer();
                                if (!player) return 0;
                                let raw1 = Arguments.STRING.getResult(ctx, 'npc1');
                                let raw2 = Arguments.STRING.getResult(ctx, 'npc2');
                                let topic = Arguments.GREEDY_STRING.getResult(ctx, 'topic');
                                let id1 = resolveEntityId(player, raw1);
                                let id2 = resolveEntityId(player, raw2);
                                if (!id1) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw1}`); return 0; }
                                if (!id2) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw2}`); return 0; }
                                let sid = launchHybridConversation(player, id1, id2, topic, config.directorPrompt, config.chunkTurns, config.maxChunks);
                                return sid ? 1 : 0;
                            })
                        )
                    )
                )
        );

        // 7. 单次全参数指定发起：direct <npc1> <npc2> <turns> <chunks> <topic> <director>
        npctalkNode.then(
            Commands.literal('direct')
                .then(Commands.argument('npc1', Arguments.STRING.create(event))
                    .then(Commands.argument('npc2', Arguments.STRING.create(event))
                        .then(Commands.argument('turns', Arguments.STRING.create(event))
                            .then(Commands.argument('chunks', Arguments.INTEGER.create(event))
                                .then(Commands.argument('topic', Arguments.STRING.create(event))
                                    .executes(ctx => {
                                        let player = ctx.getSource().getPlayer();
                                        if (!player) return 0;
                                        let raw1 = Arguments.STRING.getResult(ctx, 'npc1');
                                        let raw2 = Arguments.STRING.getResult(ctx, 'npc2');
                                        let turns = Arguments.STRING.getResult(ctx, 'turns');
                                        let chunks = Arguments.INTEGER.getResult(ctx, 'chunks');
                                        let topic = Arguments.STRING.getResult(ctx, 'topic');
                                        let id1 = resolveEntityId(player, raw1);
                                        let id2 = resolveEntityId(player, raw2);
                                        if (!id1) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw1}`); return 0; }
                                        if (!id2) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw2}`); return 0; }
                                        let sid = launchHybridConversation(player, id1, id2, topic, '', turns, chunks);
                                        return sid ? 1 : 0;
                                    })
                                    .then(Commands.argument('director', Arguments.GREEDY_STRING.create(event))
                                        .executes(ctx => {
                                            let player = ctx.getSource().getPlayer();
                                            if (!player) return 0;
                                            let raw1 = Arguments.STRING.getResult(ctx, 'npc1');
                                            let raw2 = Arguments.STRING.getResult(ctx, 'npc2');
                                            let turns = Arguments.STRING.getResult(ctx, 'turns');
                                            let chunks = Arguments.INTEGER.getResult(ctx, 'chunks');
                                            let topic = Arguments.STRING.getResult(ctx, 'topic');
                                            let director = Arguments.GREEDY_STRING.getResult(ctx, 'director');
                                            let id1 = resolveEntityId(player, raw1);
                                            let id2 = resolveEntityId(player, raw2);
                                            if (!id1) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw1}`); return 0; }
                                            if (!id2) { player.tell(`§c[NPCTalk] 无法解析目标 NPC: ${raw2}`); return 0; }
                                            let sid = launchHybridConversation(player, id1, id2, topic, director, turns, chunks);
                                            return sid ? 1 : 0;
                                        })
                                    )
                                )
                            )
                        )
                    )
                )
        );

        // 7b. 悄悄话干预：whisper <npc> <内容>
        npctalkNode.then(
            Commands.literal('whisper')
                .then(Commands.argument('npc', Arguments.STRING.create(event))
                    .then(Commands.argument('message', Arguments.GREEDY_STRING.create(event))
                        .executes(ctx => {
                            let player = ctx.getSource().getPlayer();
                            if (!player) return 0;
                            let raw = Arguments.STRING.getResult(ctx, 'npc');
                            let message = Arguments.GREEDY_STRING.getResult(ctx, 'message');
                            let targetEntity = resolveEntity(player, raw);
                            let targetId = targetEntity ? String(targetEntity.getUuid()) : (resolveEntityId(player, raw) || raw);
                            let sid = entityToSession.get(targetId) || CChat.getActiveScriptedConversationId(targetId);
                            if (!sid) {
                                player.tell(`§e[NPCTalk] 未找到目标 NPC [${raw}] 相关的活跃交谈。`);
                                return 0;
                            }
                            let targetName = targetEntity ? targetEntity.getName().getString() : raw;
                            player.tell(`§d[耳语->${targetName}] "${message}"`);
                            Java.loadClass("com.owlmaddie.api.ScriptedConversationApi")
                                .redirectPlayerMessage(player, targetId, message, false);
                            return 1;
                        })
                    )
                )
        );

        // 7c. 公聊插话：interrupt <npc> <内容>
        npctalkNode.then(
            Commands.literal('interrupt')
                .then(Commands.argument('npc', Arguments.STRING.create(event))
                    .then(Commands.argument('message', Arguments.GREEDY_STRING.create(event))
                        .executes(ctx => {
                            let player = ctx.getSource().getPlayer();
                            if (!player) return 0;
                            let raw = Arguments.STRING.getResult(ctx, 'npc');
                            let message = Arguments.GREEDY_STRING.getResult(ctx, 'message');
                            let targetEntity = resolveEntity(player, raw);
                            let targetId = targetEntity ? String(targetEntity.getUuid()) : (resolveEntityId(player, raw) || raw);
                            let sid = entityToSession.get(targetId) || CChat.getActiveScriptedConversationId(targetId);
                            if (!sid) {
                                player.tell(`§e[NPCTalk] 未找到目标 NPC [${raw}] 相关的活跃交谈。`);
                                return 0;
                            }
                            let targetName = targetEntity ? targetEntity.getName().getString() : raw;
                            player.tell(`§6[插话] "${message}"`);
                            Java.loadClass("com.owlmaddie.api.ScriptedConversationApi")
                                .redirectPlayerMessage(player, targetId, message, true);
                            return 1;
                        })
                    )
                )
        );

        // 7d. 动作扰动：action <npc> <动作描述>
        npctalkNode.then(
            Commands.literal('action')
                .then(Commands.argument('npc', Arguments.STRING.create(event))
                    .then(Commands.argument('action_desc', Arguments.GREEDY_STRING.create(event))
                        .executes(ctx => {
                            let player = ctx.getSource().getPlayer();
                            if (!player) return 0;
                            let raw = Arguments.STRING.getResult(ctx, 'npc');
                            let actionDesc = Arguments.GREEDY_STRING.getResult(ctx, 'action_desc');
                            let targetEntity = resolveEntity(player, raw);
                            let targetId = targetEntity ? String(targetEntity.getUuid()) : (resolveEntityId(player, raw) || raw);
                            let sid = entityToSession.get(targetId) || CChat.getActiveScriptedConversationId(targetId);
                            let session = findSession(sid);
                            if (!session) {
                                player.tell(`§e[NPCTalk] 未找到目标 NPC [${raw}] 相关的活跃交谈。`);
                                return 0;
                            }
                            player.tell(`§a[动作] ${player.getName().getString()} ${actionDesc}`);
                            handleIntervention(session, {
                                type: 'action',
                                speakerName: player.getName().getString(),
                                content: actionDesc,
                                timestamp: Date.now()
                            });
                            return 1;
                        })
                    )
                )
        );

        // 8. 强制停止：stop <npc>
        npctalkNode.then(
            Commands.literal('stop')
                .then(Commands.argument('npc', Arguments.STRING.create(event))
                    .executes(ctx => {
                        let player = ctx.getSource().getPlayer();
                        let raw = Arguments.STRING.getResult(ctx, 'npc');
                        let id = resolveEntityId(player, raw) || raw;
                        let sid = entityToSession.get(id) || CChat.getActiveScriptedConversationId(id);
                        if (!sid) {
                            let msg = `§e[NPCTalk] 未找到 NPC [${raw}] 相关的活跃会话。`;
                            if (player) player.tell(msg); else console.info(msg);
                            return 0;
                        }
                        let sess = findSession(sid);
                        if (sess && sess.executionId) {
                            cancelExecution(sess.executionId, 'command_stop');
                        }
                        let uuid = null;
                        try { uuid = UUID.fromString(String(sid)); } catch (e) {}
                        let result = null;
                        if (uuid && CChat.cancelScriptedConversation) {
                            result = CChat.cancelScriptedConversation(uuid);
                        } else if (uuid && CChat.forceEndScriptedConversation) {
                            result = CChat.forceEndScriptedConversation(uuid);
                        } else if (CChat.stopScriptedConversation) {
                            result = CChat.stopScriptedConversation(sid);
                        }
                        let msg = (result && result.isSuccess())
                            ? `§a[NPCTalk] 已成功中止会话 [${sid}]。`
                            : `§c[NPCTalk] 中止会话失败: ${result ? result.getMessage() : '未知错误'}`;
                        if (player) player.tell(msg); else console.info(msg);
                        return 1;
                    })
                )
        );

        // 9. 查看状态：status [npc]
        npctalkNode.then(
            Commands.literal('status')
                .executes(ctx => {
                    let player = ctx.getSource().getPlayer();
                    let tell = (msg) => player ? player.tell(msg) : console.info(msg);
                    if (activeSessions.size === 0) {
                        tell('§7[NPCTalk] 当前无活跃的 Hybrid 会话。');
                        return 1;
                    }
                    tell(`§6[NPCTalk] 共有 §e${activeSessions.size}§6 个活跃会话:`);
                    activeSessions.forEach((sess, sid) => {
                        tell(`§7- [${sid.substring(0, 8)}] 阶段: §f${sess.currentChunk}/${sess.maxChunks} §7话题: §f${sess.currentTopic}`);
                    });
                    return 1;
                })
                .then(Commands.argument('npc', Arguments.STRING.create(event))
                    .executes(ctx => {
                        let player = ctx.getSource().getPlayer();
                        let tell = (msg) => player ? player.tell(msg) : console.info(msg);
                        let raw = Arguments.STRING.getResult(ctx, 'npc');
                        let id = resolveEntityId(player, raw) || raw;
                        let sid = entityToSession.get(id) || CChat.getActiveScriptedConversationId(id);
                        if (!sid) {
                            tell(`§e[NPCTalk] 未找到 NPC [${raw}] 相关的活跃会话。`);
                            return 1;
                        }
                        let sess = activeSessions.get(sid);
                        tell(`§6=== 会话 [${sid.substring(0, 8)}] 详情 ===`);
                        if (sess) {
                            tell(`§7- 话题: §f${sess.currentTopic}`);
                            tell(`§7- 进度: §f第 ${sess.currentChunk}/${sess.maxChunks} 切片`);
                            tell(`§7- 转录历史 (${sess.fullTranscript.length} 轮):`);
                            sess.fullTranscript.slice(-6).forEach((t, i) => {
                                tell(`  §8[${i + 1}] §e${t.speaker.substring(0, 8)}: §f${t.text}`);
                            });
                        } else {
                            tell(`§7- 处于底层原生/脚本调度中。`);
                        }
                        return 1;
                    })
                )
        );

        rootNode.then(npctalkNode);
    }


    // -------------------------------------------------------------------------
    // TalkNpcGoal 独立实机测试子系统
    // -------------------------------------------------------------------------
    function runTalkNpcGoalTest(ctx, speed, Arguments) {
        let player = ctx.getSource().getPlayer();
        let e1 = null;
        let e2 = null;
        let raw1 = 'npc1';
        let raw2 = 'npc2';

        try {
            e1 = Arguments.ENTITY.getResult(ctx, 'npc1');
        } catch (ignored) {
            try {
                raw1 = Arguments.STRING.getResult(ctx, 'npc1');
                e1 = resolveEntity(player, raw1);
            } catch (e) {}
        }

        try {
            e2 = Arguments.ENTITY.getResult(ctx, 'npc2');
        } catch (ignored) {
            try {
                raw2 = Arguments.STRING.getResult(ctx, 'npc2');
                e2 = resolveEntity(player, raw2);
            } catch (e) {}
        }
        if (!e1) {
            let msg = '§c[TalkGoalTest] 无法解析发起方实体 npc1: [' + raw1 + '] (提示: 可用准星对准NPC后输入 ^)';
            if (player) player.tell(msg); else console.warn(msg);
            return 0;
        }
        if (!e2) {
            let msg = '§c[TalkGoalTest] 无法解析目标方实体 npc2: [' + raw2 + '] (提示: 可用准星对准NPC后输入 ^)';
            if (player) player.tell(msg); else console.warn(msg);
            return 0;
        }

        try {
            let EntityBehaviorManager = Java.loadClass('com.owlmaddie.goals.EntityBehaviorManager');
            let TalkNpcGoal = Java.loadClass('com.owlmaddie.goals.TalkNpcGoal');
            let GoalPriority = Java.loadClass('com.owlmaddie.goals.GoalPriority');

            // 先清理可能残余的旧目标
            EntityBehaviorManager.removeGoal(e1, TalkNpcGoal);
            EntityBehaviorManager.removeGoal(e2, TalkNpcGoal);

            let spd = Number(speed || 1.0);
            // e1: 发起者，主动寻路靠近
            let goal1 = new TalkNpcGoal(e1, e2, null, true, spd);
            // e2: 受访者，原地驻足并对视
            let goal2 = new TalkNpcGoal(e2, e1, null, false, spd);

            EntityBehaviorManager.addGoal(e1, goal1, GoalPriority.TALK_NPC);
            EntityBehaviorManager.addGoal(e2, goal2, GoalPriority.TALK_NPC);

            let n1 = e1.getName().getString();
            let n2 = e2.getName().getString();
            let msg = '§a[TalkGoalTest] 成功为双实体挂载 TalkNpcGoal！\n'
                + '§e- 发起方 [' + n1 + ']：主动寻路走向 [' + n2 + '] (速度修饰: ' + spd + ')，2.5格内驻足\n'
                + '§e- 接收方 [' + n2 + ']：原地等待并转向注视 [' + n1 + ']\n'
                + '§7(测试结束可执行 §f/cchat_script talknpcgoal stop ' + raw1 + '§7 移除控制)';
            if (player) player.tell(msg); else console.info(msg);
            return 1;
        } catch (err) {
            let errMsg = '§c[TalkGoalTest] 挂载 Goal 失败: ' + err;
            if (player) player.tell(errMsg); else console.error(errMsg);
            return 0;
        }
    }

    function stopTalkNpcGoal(player, entity) {
        if (!entity) return 0;
        let mob = entity.minecraftEntity ? entity.minecraftEntity : (entity.rawEntity ? entity.rawEntity : entity);
        try {
            let EntityBehaviorManager = Java.loadClass('com.owlmaddie.goals.EntityBehaviorManager');
            let TalkNpcGoal = Java.loadClass('com.owlmaddie.goals.TalkNpcGoal');
            EntityBehaviorManager.removeGoal(mob, TalkNpcGoal);
            if (mob.getNavigation) mob.getNavigation().stop();
            let name = (mob.getName && typeof mob.getName().getString === 'function') ? mob.getName().getString() : 'NPC';
            if (player) player.tell('§a[TalkGoalTest] 已清除 [' + name + '] 的 TalkNpcGoal 控制。');
            return 1;
        } catch (err) {
            if (player) player.tell('§c[TalkGoalTest] 清除失败: ' + err);
            return 0;
        }
    }

    function buildTalkNpcGoalBranch(rootNode, Commands, Arguments, event) {
        let talkGoalNode = Commands.literal('talknpcgoal')
            .executes(ctx => {
                let player = ctx.getSource().getPlayer();
                let tell = msg => player ? player.tell(msg) : console.info(msg);
                tell('§6=== TalkNpcGoal 独立实机测试 (/cchat_script talknpcgoal) ===');
                tell('§e/cchat_script talknpcgoal <npc1> <npc2> [speed] §7- 让 npc1 走向 npc2 并对视 (支持 Tab 实体补全/选择器)');
                tell('§e/cchat_script talknpcgoal stop <npc>             §7- 移除该实体的 TalkNpcGoal 并恢复自由');
                tell('§7参数提示：支持原生选择器 (@e, @p) 或直接按 Tab 补全附近实体 UUID；亦可输入 ^ 准星目标。');
                return 1;
            });

        // 1. stop 子分支：优先 ENTITY 选择器（支持 Tab），再落回 STRING
        let stopNode = Commands.literal('stop');
        if (Arguments.ENTITY) {
            stopNode.then(
                Commands.argument('npc', Arguments.ENTITY.create(event))
                    .executes(ctx => {
                        let player = ctx.getSource().getPlayer();
                        let e = Arguments.ENTITY.getResult(ctx, 'npc');
                        return stopTalkNpcGoal(player, e);
                    })
            );
        }
        stopNode.then(
            Commands.argument('npc_str', Arguments.STRING.create(event))
                .executes(ctx => {
                    let player = ctx.getSource().getPlayer();
                    let raw = Arguments.STRING.getResult(ctx, 'npc_str');
                    let e = resolveEntity(player, raw);
                    if (!e) {
                        if (player) player.tell('§c[TalkGoalTest] 未找到实体: ' + raw);
                        return 0;
                    }
                    return stopTalkNpcGoal(player, e);
                })
        );
        talkGoalNode.then(stopNode);

        // 2. 主测试分支：使用 Arguments.ENTITY（支持 Tab 补全与实体选择器）
        if (Arguments.ENTITY) {
            talkGoalNode.then(
                Commands.argument('npc1', Arguments.ENTITY.create(event))
                    .then(Commands.argument('npc2', Arguments.ENTITY.create(event))
                        .executes(ctx => {
                            return runTalkNpcGoalTest(ctx, 1.0, Arguments);
                        })
                        .then(Commands.argument('speed', Arguments.DOUBLE ? Arguments.DOUBLE.create(event) : Arguments.STRING.create(event))
                            .executes(ctx => {
                                let spd = 1.0;
                                try {
                                    spd = Arguments.DOUBLE ? Arguments.DOUBLE.getResult(ctx, 'speed') : parseFloat(Arguments.STRING.getResult(ctx, 'speed'));
                                } catch (e) { spd = 1.0; }
                                return runTalkNpcGoalTest(ctx, spd, Arguments);
                            })
                        )
                    )
            );
        }

        // 3. 字符串兜底分支：by_name <npc1> <npc2> [speed]
        talkGoalNode.then(
            Commands.literal('by_name')
                .then(Commands.argument('npc1', Arguments.STRING.create(event))
                    .then(Commands.argument('npc2', Arguments.STRING.create(event))
                        .executes(ctx => {
                            return runTalkNpcGoalTest(ctx, 1.0, Arguments);
                        })
                        .then(Commands.argument('speed', Arguments.STRING.create(event))
                            .executes(ctx => {
                                let rawSpeed = Arguments.STRING.getResult(ctx, 'speed');
                                let spd = parseFloat(rawSpeed) || 1.0;
                                return runTalkNpcGoalTest(ctx, spd, Arguments);
                            })
                        )
                    )
                )
        );

        rootNode.then(talkGoalNode);
    }

    // 默认注册 talknpcgoal 子命令
    global.registerCchatScriptSubcommand('talknpcgoal', buildTalkNpcGoalBranch);


    // 默认注册 npctalk 子命令
    global.registerCchatScriptSubcommand('npctalk', buildNpcTalkBranch);

    // 注册根指令 /cchat_script
    ServerEvents.commandRegistry(event => {
        let Commands = event.commands;
        let Arguments = event.arguments;

        let rootNode = Commands.literal('cchat_script')
            .executes(ctx => {
                let player = ctx.getSource().getPlayer();
                let tell = (msg) => player ? player.tell(msg) : console.info(msg);
                tell('§6=== CreatureChat 统一脚本根指令 (/cchat_script) ===');
                if (global.cchatScriptSubcommandBuilders && global.cchatScriptSubcommandBuilders.length > 0) {
                    tell('§7当前已挂载子系统:');
                    for (let item of global.cchatScriptSubcommandBuilders) {
                        tell(`§e/cchat_script ${item.name} §7- 运行 ${item.name} 玩法指令`);
                    }
                } else {
                    tell('§7当前无已挂载的子系统分支。');
                }
                return 1;
            });

        // 挂载所有已注册的子命令分支
        if (global.cchatScriptSubcommandBuilders) {
            for (let item of global.cchatScriptSubcommandBuilders) {
                try {
                    item.builder(rootNode, Commands, Arguments, event);
                    console.info(`[cchat-script] Registered subcommand /cchat_script ${item.name}`);
                } catch (err) {
                    console.error(`[cchat-script] Failed to register subcommand ${item.name}: ` + err);
                }
            }
        }

        rootNode.requires(src => src.hasPermission(0));
        event.register(rootNode);
    });

    function syncCommandsToPlayers(server) {
        try {
            if (!server) return;
            let playerList = server.getPlayerList ? server.getPlayerList() : null;
            if (playerList) {
                let players = playerList.getPlayers ? playerList.getPlayers() : [];
                let size = (typeof players.size === 'function') ? players.size() : players.length;
                for (let i = 0; i < size; i++) {
                    let p = (typeof players.get === 'function') ? players.get(i) : players[i];
                    if (p && server.getCommands && server.getCommands().sendCommands) {
                        server.getCommands().sendCommands(p);
                    }
                }
            }
        } catch (ignored) {}
    }

    let syncedClientCommands = false;
    ServerEvents.tick(event => {
        if (!isCurrentGeneration() || syncedClientCommands) return;
        syncedClientCommands = true;
        syncCommandsToPlayers(event.server);
    });

    console.info('[cchat-hybrid] CreatureChat NPCTalk Hybrid & /cchat_script root system initialized.');
})();
