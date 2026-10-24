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
    let lastGlobalAutonomousTick = 0;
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

    function hasLineOfSightSafe(e1, e2) {
        try {
            if (e1 && typeof e1.hasLineOfSight === "function") return e1.hasLineOfSight(e2);
            if (e1 && typeof e1.canSee === "function") return e1.canSee(e2);
        } catch (e) {}
        return true;
    }

    function generateAmbientTopic(level, nameA, nameB) {
        let isRaining = null;
        let isNight = null;
        try {
            if (level && typeof level.isRaining === 'function') isRaining = !!level.isRaining();
            if (level && typeof level.getDayTime === 'function') {
                let time = level.getDayTime() % 24000;
                isNight = time >= 13000 && time <= 23000;
            }
        } catch (e) {}

        if (typeof global.cchatNpcEncounterTopic === 'function') {
            let selected = global.cchatNpcEncounterTopic(nameA, nameB, {isRaining: isRaining, isNight: isNight});
            if (selected) return String(selected);
        }

        if (isRaining) {
            return "这讨厌的下雨天与附近的避雨处";
        } else if (isNight) {
            return "夜幕降临时的巡视与周围潜伏的危险";
        } else {
            let general = [
                "今天周围的新鲜动静与各自手头的事",
                "附近的见闻与闲散漫谈",
                "偶遇时的随口问候与日常吐槽"
            ];
            return general[Math.floor(Math.random() * general.length)];
        }
    }

    function checkAndTriggerAutonomousEncounters(server) {
        if (!server || global._cchatNpcEncounterGeneration !== generation) return;
        let playerList = server.getPlayerList ? server.getPlayerList() : null;
        if (!playerList) return;
        let players = playerList.getPlayers ? playerList.getPlayers() : [];
        let pCount = (typeof players.size === "function") ? players.size() : players.length;
        if (!players || pCount === 0) return;

        let currentTick = server.getTickCount ? server.getTickCount() : Math.floor(Date.now() / 50);
        let globalCooldownTicks = (policy.globalAutonomousCooldownSeconds || 45) * 20;
        if (currentTick - lastGlobalAutonomousTick < globalCooldownTicks) return;

        let playerMaxDist = policy.autonomousPlayerMaxDistance || 24.0;
        let npcMaxDist = policy.autonomousMaxDistance || 6.5;
        let cooldownMs = (policy.autonomousCooldownSeconds || 300) * 1000;
        let now = Date.now();
        for (let [key, lastTime] of pairCooldowns.entries()) {
            if (now - lastTime >= cooldownMs) pairCooldowns.delete(key);
        }

        for (let pIdx = 0; pIdx < pCount; pIdx++) {
            let player = (typeof players.get === "function") ? players.get(pIdx) : players[pIdx];
            if (!player) continue;
            let pAlive = (typeof player.isAlive === "function") ? player.isAlive() : true;
            if (!pAlive) continue;

            let candidates = global.cchatHybridTalk.encounterCandidates(player, playerMaxDist);
            if (!candidates || candidates.length < 2) continue;

            for (let i = 0; i < candidates.length; i++) {
                let candA = candidates[i];
                let entA = candA.entity;
                let idA = candA.uuid;
                if (!entA || !idA) continue;
                if (!global.cchatHybridTalk.encounterAvailable(idA)) {
                    continue;
                }

                for (let j = i + 1; j < candidates.length; j++) {
                    let candB = candidates[j];
                    let entB = candB.entity;
                    let idB = candB.uuid;
                    if (!entB || !idB) continue;
                    if (!global.cchatHybridTalk.encounterAvailable(idB)) {
                        continue;
                    }

                    let ax = (typeof entA.getX === "function") ? entA.getX() : (entA.x || 0);
                    let ay = (typeof entA.getY === "function") ? entA.getY() : (entA.y || 0);
                    let az = (typeof entA.getZ === "function") ? entA.getZ() : (entA.z || 0);
                    let bx = (typeof entB.getX === "function") ? entB.getX() : (entB.x || 0);
                    let by = (typeof entB.getY === "function") ? entB.getY() : (entB.y || 0);
                    let bz = (typeof entB.getZ === "function") ? entB.getZ() : (entB.z || 0);

                    if (Math.abs(ay - by) > 2.5) continue;
                    let dx = ax - bx;
                    let dz = az - bz;
                    let distSq = dx * dx + dz * dz;
                    if (distSq < 1.8 * 1.8 || distSq > npcMaxDist * npcMaxDist) continue;

                    if (!hasLineOfSightSafe(entA, entB)) continue;

                    let pairKey = getPairKey(idA, idB);
                    let lastTime = pairCooldowns.get(pairKey) || 0;
                    if (now - lastTime < cooldownMs) continue;

                    // 概率激活：约 35%
                    if (Math.random() > 0.35) continue;

                    let topic = generateAmbientTopic(player.level, candA.name, candB.name);
                    let encounterDirector = "【偶遇微型闲聊】两人在漫步偶遇时的简短随性搭话。" +
                        "短小生动，一人随口询问或调侃，另一人回应，在本轮发言上限内自然结束；时间、天气与活动以当前场景为准。";

                    let pName = (player.getName && typeof player.getName().getString === "function")
                        ? player.getName().getString() : "Player";
                    console.info("[cchat-hybrid] 触发自主偶遇微型闲聊: " + candA.name + " <-> " + candB.name + ", 话题: " + topic + ", 观察者: " + pName);

                    let execution = global.cchatHybridTalk.startEncounter(
                        player,
                        idA,
                        idB,
                        topic,
                        encounterDirector,
                        "2-3",
                        1
                    );
                    if (execution) {
                        pairCooldowns.set(pairKey, now);
                        lastGlobalAutonomousTick = currentTick;
                    }
                    return;
                }
            }
        }
    }

    let ticks = 0;
    ServerEvents.loaded(() => {
        if (global._cchatNpcEncounterGeneration !== generation) return;
        pairCooldowns.clear(); sessions.clear(); lastGlobalAutonomousTick = 0; ticks = 0;
    });
    if (typeof ServerEvents.unloaded === 'function') ServerEvents.unloaded(() => {
        if (global._cchatNpcEncounterGeneration !== generation) return;
        pairCooldowns.clear(); sessions.clear(); lastGlobalAutonomousTick = 0; ticks = 0;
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
