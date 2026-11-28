// priority: 1
// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// 可选的定时偶遇策略。Web：自由脚本 → 游戏安装文件 → npc_talk_encounters.js。
// 修改参数、保存项目并安装后执行 /reload；不自动发布剧情或修改用户文档。
// 先于默认优先级的 hybrid 注册回执，接住它清理上一代会话时发出的 Interrupt。
(function () {
    // 原偶遇脚本的真实默认值；Web 自由脚本参数面板直接编辑此对象。
    const config = {
        enableAutonomousEncounter: true,
        autonomousCooldownSeconds: 300,
        globalAutonomousCooldownSeconds: 45,
        autonomousScanIntervalTicks: 100,
        autonomousMaxDistance: 6.5,
        autonomousPlayerMaxDistance: 24.0
    };
    const generation = (global._cchatNpcEncounterGeneration || 0) + 1;
    global._cchatNpcEncounterGeneration = generation;
    // 保留静态 config 供 Web 参数面板编辑；命令只调整当前加载实例。
    const policy = Object.assign({}, config);
    global.cchatNpcEncounterConfig = policy;
    const CChat = typeof CreatureChatEvents !== 'undefined' ? CreatureChatEvents
        : (typeof KubeJSEventHelper !== 'undefined' ? KubeJSEventHelper : null);
    if (!CChat) {
        console.warn('[cchat-encounter] CreatureChat script API unavailable; policy disabled.');
        return;
    }
    // =========================================================================
    // 自主偶遇闲聊系统 (Autonomous Ambient/Encounter NPCTalk)
    // =========================================================================
    if (!global._cchatAutonomousPairCooldowns) {
        global._cchatAutonomousPairCooldowns = new Map();
    }
    const pairCooldowns = global._cchatAutonomousPairCooldowns;
    const sessions = new Map();

    function participantIds(list) {
        if (!list) return [];
        let ids = [];
        let count = typeof list.size === 'function' ? list.size() : list.length;
        for (let i = 0; i < count; i++) ids.push(String(typeof list.get === 'function' ? list.get(i) : list[i]));
        return ids;
    }

    function recordConversation(ids) {
        let now = Date.now();
        for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
            pairCooldowns.set(getPairKey(ids[i], ids[j]), now);
        }
    }

    CChat.onScriptedConversationStart(event => {
        if (global._cchatNpcEncounterGeneration !== generation) return;
        let ids = participantIds(event.participants());
        sessions.set(String(event.sessionId()), ids);
        recordConversation(ids);
    });
    function conversationFinished(event) {
        if (global._cchatNpcEncounterGeneration !== generation) return;
        let key = String(event.sessionId());
        let ids = sessions.get(key);
        if (!ids) {
            // 包含脚本重载前已启动、重载后才结束的原生会话。
            let result = CChat.getScriptedConversation(event.sessionId());
            if (result && result.isSuccess()) ids = participantIds(result.getPayload().participants());
        }
        sessions.delete(key);
        if (ids) recordConversation(ids);
    }
    CChat.onScriptedConversationEnd(conversationFinished);
    CChat.onScriptedConversationInterrupt(conversationFinished);

    function getPairKey(idA, idB) {
        let sA = String(idA);
        let sB = String(idB);
        return sA < sB ? (sA + "#" + sB) : (sB + "#" + sA);
    }

    // Topic selection owns factual grouping and pending-request suppression. No random fallback topics.
    function checkAndTriggerAutonomousEncounters(server) {
        if (!server || global._cchatNpcEncounterGeneration !== generation) return;
        if (!global.cchatTopicUrge) return;
        const now = Date.now();
        const cooldownMs = policy.autonomousCooldownSeconds * 1000;
        for (let [key, lastTime] of pairCooldowns.entries())
            if (now - lastTime >= cooldownMs) pairCooldowns.delete(key);
        global.cchatTopicUrge.scan(server, policy, pairCooldowns);
    }

    let ticks = 0;
    ServerEvents.loaded(() => {
        if (global._cchatNpcEncounterGeneration !== generation) return;
        pairCooldowns.clear(); sessions.clear(); ticks = 0;
    });
    if (typeof ServerEvents.unloaded === 'function') ServerEvents.unloaded(() => {
        if (global._cchatNpcEncounterGeneration !== generation) return;
        pairCooldowns.clear(); sessions.clear(); ticks = 0;
    });
    ServerEvents.tick(event => {
        if (global._cchatNpcEncounterGeneration !== generation || !global.cchatHybridTalk) return;
        if (++ticks < policy.autonomousScanIntervalTicks) return;
        ticks = 0;
        if (!policy.enableAutonomousEncounter) return;
        try { checkAndTriggerAutonomousEncounters(event.server); }
        catch (error) { console.warn('[cchat-encounter] ' + (error.message || error)); }
    });
})();
