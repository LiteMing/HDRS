// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Priority: 1000
// 基础工具库：提供安全玩家迭代器、专属 LLM 错误日志输出与环境适配

(function () {
    // KubeJS deliberately filters java.io/java.nio from server scripts. Keep
    // the file boundary inside the supported KubeJS helpers instead of
    // reaching for java.nio.file.Files directly.
    var KubeJSPaths = Java.loadClass('dev.latvian.mods.kubejs.KubeJSPaths');
    var JsonIO = Java.loadClass('dev.latvian.mods.kubejs.util.JsonIO');
    var JsonObject = Java.loadClass('com.google.gson.JsonObject');
    var JsonArray = Java.loadClass('com.google.gson.JsonArray');
    var logPath = 'logs/kubejs/llm.log.error';

    /**
     * 安全记录 LLM / 脚本严重异常至专门的日志文件 logs/kubejs/llm.log.error
     * 格式: [yyyy-MM-dd HH:mm:ss] [TAG] message [error detail]
     */
    function llmLogError(tag, message, err) {
        var timeStr = new Date().toISOString();
        var errDetail = '';
        if (err) errDetail = err.stack ? String(err.stack) : String(err);
        var entry = {
            timestamp: timeStr,
            tag: String(tag || 'LLM'),
            message: String(message || ''),
            error: errDetail
        };

        // 控制台打标
        console.error('[LLM-ERROR] [' + (tag || 'LLM') + '] ' + message + (err ? (' : ' + err) : ''));

        // JsonIO is the KubeJS-approved file boundary. Store an append-only
        // bounded JSON envelope; the Node checker also accepts legacy lines.
        try {
            KubeJSPaths.dir('logs/kubejs');
            var root = null;
            try { root = JsonIO.readJson(logPath); } catch (readError) {}
            if (!root || !root.isJsonObject()) root = new JsonObject();
            var previousEntries = root.has('entries') && root.get('entries').isJsonArray()
                ? root.getAsJsonArray('entries') : new JsonArray();
            var entries = new JsonArray();
            var previousCount = previousEntries.size();
            // KubeJS converts numbers to JsonElement: remove(0) selects removal
            // by value, returns false, and a size-based while loop never ends.
            // Copy at most 255 old records, then append the new one.
            for (var i = Math.max(0, previousCount - 255); i < previousCount; i++) {
                entries['add(com.google.gson.JsonElement)'](previousEntries.get(i));
            }
            var item = new JsonObject();
            item.addProperty('timestamp', entry.timestamp);
            item.addProperty('tag', entry.tag);
            item.addProperty('message', entry.message);
            item.addProperty('error', entry.error);
            entries['add(com.google.gson.JsonElement)'](item);
            root.addProperty('schemaVersion', '1');
            root.add('entries', entries);
            JsonIO.write(logPath, root);
        } catch (ioErr) {
            console.error('[LLM-ERROR] Failed to write to llm.log.error: ' + ioErr);
        }
    }

    function resultDetail(result) {
        if (!result) return 'no result';
        var code = '';
        var message = '';
        try { code = result.getCode ? String(result.getCode()) : ''; } catch (ignored) {}
        try { message = result.getMessage ? String(result.getMessage()) : ''; } catch (ignored2) {}
        return (code || 'UNKNOWN') + (message ? ': ' + message : '');
    }

    function reportResult(tag, result, context) {
        try {
            if (result && result.isSuccess && result.isSuccess()) return true;
        } catch (ignored) {}
        var detail = resultDetail(result);
        if (detail.indexOf('no online audience within hearing range') !== -1
                || detail.indexOf('already registered in this script round') !== -1) {
            return false;
        }
        llmLogError(tag, (context || 'operation') + ' failed (' + detail + ')');
        return false;
    }

    /**
     * 检查指定 NPC 是否正在进行 LLM 推理思考或当前气泡处于显示对白状态
     */
    function isNpcSpeakingSafe(entityOrId) {
        var entityId = safeEntityId(entityOrId);
        if (!entityId) return false;
        try {
            var helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
            return helper.isNpcSpeaking(entityId);
        } catch (e) {
            return false;
        }
    }

    /**
     * 检查指定 NPC 是否占用对话轮次（排队中或处理中）
     */
    function isNpcBusySafe(entityOrId) {
        var entityId = safeEntityId(entityOrId);
        if (!entityId) return false;
        try {
            var helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
            return helper.isNpcBusy(entityId);
        } catch (e) {
            return false;
        }
    }

    /**
     * 检查当前环境是否可以进行或正在进行 LLM 对话交互：
     * 1. NPC 正在进行 LLM 思考、排队、或当前有气泡处于展示 hold 期间 (isNpcSpeakingSafe || isNpcBusySafe)
     * 2. NPC 具有 LLM 角色设定 (hasCharacterSheet)，且近距离（16格对话/感知范围内）存在活着的非旁观玩家
     * 当满足任一条件时，意味着 LLM 交互随时可发生或正在发生，此时脚本对话应完全让位静默。
     */
    function canLlmConductNow(entityOrId) {
        var entityId = safeEntityId(entityOrId);
        if (!entityId) return false;

        // 1. NPC 正在进行 LLM 推理思考、排队、或正在气泡展示中
        if (isNpcSpeakingSafe(entityId) || isNpcBusySafe(entityId)) {
            return true;
        }

        // 2. 检查是否为具备 LLM 角色设定 (Character Sheet) 的智能 NPC
        var hasPersona = false;
        try {
            var helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
            hasPersona = helper.hasCharacterSheet(entityId);
        } catch (eH) {}

        if (!hasPersona) return false;

        // 3. 检查是否有玩家在近距离（16格对话/感知范围内）
        var hasNearbyPlayer = false;
        try {
            var entity = entityOrId && entityOrId.level ? entityOrId : null;
            if (!entity) {
                var server = null;
                try {
                    server = Java.loadClass('com.owlmaddie.workspace.CreatureChatServerContext').currentServer();
                } catch (eS) {}
                if (server) {
                    try {
                        var UUIDClass = Java.loadClass('java.util.UUID');
                        var u = UUIDClass.fromString(entityId);
                        for (var w of server.getAllLevels()) {
                            var e = w.getEntity(u);
                            if (e) { entity = e; break; }
                        }
                    } catch (eU) {}
                }
            }
            if (entity) {
                var level = entity.level || entity.world;
                if (level && level.players) {
                    forEachSafe(level.players, function (p) {
                        if (p && (!p.isSpectator || !p.isSpectator()) && entity.distanceToSqr(p) <= 256.0) { // 16格内
                            hasNearbyPlayer = true;
                        }
                    });
                }
            }
        } catch (eP) {}

        return hasNearbyPlayer;
    }

    // Rhino's `typeof` on a wrapped Minecraft entity can throw before any
    // event handler catches it. Prefer the UUID projection and only stringify
    // primitive fallbacks inside a guarded boundary.
    function safeEntityId(entityOrId) {
        try {
            if (entityOrId && entityOrId.uuid) return String(entityOrId.uuid);
            if (entityOrId == null) return '';
            return String(entityOrId);
        } catch (ignored) {
            return '';
        }
    }

    // Script presentation has a deliberate LOD: nearby chatbar, then a bounded
    // same-dimension chatbar audience.
    // Enhanced in 1.0.0-rc5: supports queuePolicy (default DROP_IF_BUSY) to prevent
    // eruptive overlapping messages when NPC is speaking or generating an LLM turn.
    function publishNpcMessageSafe(entity, message, label, nearRadius, farRadius, queuePolicy, extraOptions) {
        if (!entity || !message) return false;
        var policy = queuePolicy || 'DROP_IF_BUSY';

        var entityId = '';
        try { entityId = String(entity.uuid); } catch (ignoredId) {}
        if (!entityId) return false;

        // Fast-path mutual exclusion: if NPC is actively speaking or in an LLM turn, drop routine chatter
        if (policy === 'DROP_IF_BUSY' && isNpcSpeakingSafe(entityId)) {
            return false;
        }

        // LLM 优先互斥门控：当 LLM 请求正在进行或近距离可以进行时，绝不产生死板脚本对话
        var bypass = extraOptions && extraOptions.bypassLlmGate === true;
        if (!bypass && canLlmConductNow(entity)) {
            return false;
        }

        var near = Number(nearRadius || 24.0);
        var far = Number(farRadius || 96.0);
        var players = [];
        try {
            forEachSafe(entity.level && entity.level.players, function (player) {
                if (!player) return;
                try {
                    if (player.level === entity.level && entity.distanceToSqr(player) <= far * far) {
                        players.push(player);
                    }
                } catch (ignored) {}
            });
        } catch (ignored2) {}
        if (!players.length) return false;

        var options = {
            audience: 'NEARBY',
            radius: near,
            label: label || '日常',
            queuePolicy: policy,
            typewriter: true,
            typewriterSpeedMs: 40
        };
        if (extraOptions && typeof extraOptions === 'object') {
            if (typeof extraOptions.typewriter === 'boolean') options.typewriter = extraOptions.typewriter;
            if (typeof extraOptions.typewriterSpeedMs === 'number') options.typewriterSpeedMs = Math.round(extraOptions.typewriterSpeedMs);
        }
        var nearby = false;
        for (var i = 0; i < players.length; i++) {
            try {
                if (entity.distanceToSqr(players[i]) <= near * near) { nearby = true; break; }
            } catch (ignored3) {}
        }
        if (!nearby) {
            options = {
                audience: 'PLAYERS',
                recipients: [],
                label: label || '日常',
                queuePolicy: policy,
                typewriter: true,
                typewriterSpeedMs: 40
            };
            if (extraOptions && typeof extraOptions === 'object') {
                if (typeof extraOptions.typewriter === 'boolean') options.typewriter = extraOptions.typewriter;
                if (typeof extraOptions.typewriterSpeedMs === 'number') options.typewriterSpeedMs = Math.round(extraOptions.typewriterSpeedMs);
            }
            for (var p = 0; p < players.length; p++) {
                try { options.recipients.push(String(players[p].uuid)); } catch (ignored4) {}
            }
            if (!options.recipients.length) return false;
        }

        var firstFailure = '';
        try {
            var api = (typeof CreatureChatEvents !== 'undefined') ? CreatureChatEvents : null;
            var result = api && api.publishNpcMessage
                ? api.publishNpcMessage(entityId, message, JSON.stringify(options))
                : null;
            if (result && result.isSuccess && result.isSuccess()) return true;
            if (result) firstFailure = resultDetail(result);
        } catch (error) {
            firstFailure = 'threw: ' + String(error);
        }
        try {
            var helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
            var fallback = helper.publishNpcMessage(entityId, message, JSON.stringify(options));
            if (fallback && fallback.isSuccess && fallback.isSuccess()) return true;
            var detail = resultDetail(fallback) || firstFailure || 'no result';
            // CONFLICT is the expected outcome when DROP_IF_BUSY drops the speech; do not treat as an error
            if (detail.indexOf('CONFLICT') === -1 && detail.indexOf('REJECTED_BUSY') === -1) {
                llmLogError('PRESENTATION', 'publishNpcMessage failed npc=' + entityId + ' (' + detail + ')');
            }
        } catch (error2) {
            llmLogError('PRESENTATION', 'publishNpcMessage failed npc=' + entityId
                + ' (' + (firstFailure || 'no facade result') + ')', error2);
        }
        return false;
    }

    /**
     * 安全遍历 Java List / Collection / JS Array，兼容 Forge KubeJS 1.20.1 Rhino 运行环境
     */
    function forEachSafe(collection, callback) {
        if (!collection || typeof callback !== 'function') return;
        try {
            if (typeof collection.size === 'function') {
                var size = collection.size();
                for (var i = 0; i < size; i++) {
                    var item = collection.get(i);
                    if (callback(item, i) === false) break;
                }
                return;
            }
        } catch (e1) {}

        try {
            if (typeof collection.iterator === 'function') {
                var it = collection.iterator();
                var idx = 0;
                while (it.hasNext()) {
                    var itItem = it.next();
                    if (callback(itItem, idx++) === false) break;
                }
                return;
            }
        } catch (e2) {}

        try {
            var len = collection.length || 0;
            for (var j = 0; j < len; j++) {
                if (callback(collection[j], j) === false) break;
            }
        } catch (e3) {}
    }

    /**
     * 获取指定实体身旁 radius 格内的所有玩家（Java List / Array 安全迭代）
     */
    function getNearbyPlayersSafe(entity, radius) {
        var result = [];
        if (!entity || !entity.level) return result;
        var rSq = (radius || 24.0) * (radius || 24.0);

        var playerList = null;
        try {
            var server = entity.getServer ? entity.getServer() : (Utils && Utils.server);
            if (server && server.getPlayerList()) {
                playerList = server.getPlayerList().getPlayers();
            }
        } catch (e) {}

        if (!playerList && entity.level) {
            try { playerList = entity.level.players; } catch (e2) {}
        }

        if (playerList) {
            forEachSafe(playerList, function (p) {
                if (p && p.level === entity.level) {
                    try {
                        if (entity.distanceToSqr(p) <= rSq) {
                            result.push(p);
                        }
                    } catch (dErr) {}
                }
            });
        }
        return result;
    }

    /**
     * 导出到全局 global
     */
    if (typeof global !== 'undefined') {
        global.llmLogError = llmLogError;
        global.cchatLog = { error: llmLogError, result: reportResult };
        global.publishNpcMessageSafe = publishNpcMessageSafe;
        global.isNpcSpeakingSafe = isNpcSpeakingSafe;
        global.canLlmConductNow = canLlmConductNow;
        global.isNpcBusySafe = isNpcBusySafe;
        global.forEachSafe = forEachSafe;
        global.getNearbyPlayersSafe = getNearbyPlayersSafe;
    }
})();
