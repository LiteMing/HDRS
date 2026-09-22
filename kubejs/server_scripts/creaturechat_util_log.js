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
            var entries = root.has('entries') && root.get('entries').isJsonArray()
                ? root.getAsJsonArray('entries') : new JsonArray();
            var item = new JsonObject();
            item.addProperty('timestamp', entry.timestamp);
            item.addProperty('tag', entry.tag);
            item.addProperty('message', entry.message);
            item.addProperty('error', entry.error);
            try {
                entries['add(com.google.gson.JsonElement)'](item);
            } catch (addErr) {
                try { entries.add(item.toString()); } catch (addErr2) {}
            }
            while (entries.size() > 256) entries.remove(0);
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
        if (detail.indexOf('no online audience within hearing range') !== -1) {
            return false;
        }
        llmLogError(tag, (context || 'operation') + ' failed (' + detail + ')');
        return false;
    }

    // Script presentation has a deliberate LOD: nearby chatbar, then a bounded
    // same-dimension chatbar audience. The API has no showBubble option; bubble
    // rendering belongs to the normal NPC reply path.
    function publishNpcMessageSafe(entity, message, label, nearRadius, farRadius) {
        if (!entity || !message) return false;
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

        var options = { audience: 'NEARBY', radius: near, label: label || '日常' };
        var nearby = false;
        for (var i = 0; i < players.length; i++) {
            try {
                if (entity.distanceToSqr(players[i]) <= near * near) { nearby = true; break; }
            } catch (ignored3) {}
        }
        if (!nearby) {
            options = { audience: 'PLAYERS', recipients: [] , label: label || '日常' };
            for (var p = 0; p < players.length; p++) {
                try { options.recipients.push(String(players[p].uuid)); } catch (ignored4) {}
            }
            if (!options.recipients.length) return false;
        }

        var entityId = '';
        try { entityId = String(entity.uuid); } catch (ignored5) {}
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
            llmLogError('PRESENTATION', 'publishNpcMessage failed npc=' + entityId
                + ' (' + (resultDetail(fallback) || firstFailure || 'no result') + ')');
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
        global.forEachSafe = forEachSafe;
        global.getNearbyPlayersSafe = getNearbyPlayersSafe;
    }
})();
