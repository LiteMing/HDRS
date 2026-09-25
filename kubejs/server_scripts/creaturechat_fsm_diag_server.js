// SPDX-License-Identifier: MIT
// CreatureChat & NPC State Machine Diagnostics - Server Data Provider
// Exports read-only FSM facts to client UI (LDLib) and debug command.

(function () {
    var UUIDClass = Java.loadClass('java.util.UUID');

    function text(value) {
        return value === null || value === undefined ? '' : String(value);
    }

    function findEntityByUuid(server, uuid) {
        if (!server || !uuid) return null;
        var parsed;
        try { parsed = UUIDClass.fromString(String(uuid)); } catch (ignored) { return null; }
        try {
            var levels = server.getAllLevels();
            var iterator = levels.iterator();
            while (iterator.hasNext()) {
                var level = iterator.next();
                var entity = level.getEntity(parsed);
                if (entity) return entity;
            }
        } catch (error) {
            console.warn('[CChatDiag] entity lookup failed: ' + error);
        }
        return null;
    }

    function sameDimension(first, second) {
        if (!first || !second) return false;
        try { if (first.level === second.level) return true; } catch (ignoredLevel) {}
        function key(entity) {
            try {
                var level = entity.level;
                var dimension = level && (typeof level.dimension === 'function' ? level.dimension() : level.dimension);
                return dimension && typeof dimension.location === 'function'
                    ? String(dimension.location()) : String(dimension);
            } catch (ignored) { return ''; }
        }
        var a = key(first);
        var b = key(second);
        return a !== '' && a === b;
    }

    function withinPanelRange(entity, player) {
        try {
            var dx = Number(entity.x) - Number(player.x);
            var dy = Number(entity.y) - Number(player.y);
            var dz = Number(entity.z) - Number(player.z);
            return dx * dx + dy * dy + dz * dz <= 64 * 64;
        } catch (ignored) { return false; }
    }

    function currentYhModel(entity) {
        if (!entity) return '';
        try {
            if (typeof entity.currentYsmModel === 'function') {
                var current = text(entity.currentYsmModel()).trim();
                if (current) return current;
            }
        } catch (ignoredCurrent) {}
        try {
            if (typeof entity.getYsmModelOverride === 'function') {
                return text(entity.getYsmModelOverride()).trim();
            }
        } catch (ignoredOverride) {}
        return '';
    }

    function javaListToArray(value) {
        var result = [];
        if (!value) return result;
        try {
            var iterator = value.iterator();
            while (iterator.hasNext()) result.push(text(iterator.next()));
            return result;
        } catch (ignoredIterator) {}
        try {
            var size = typeof value.size === 'function' ? value.size() : value.length;
            for (var i = 0; i < size; i++) result.push(text(typeof value.get === 'function' ? value.get(i) : value[i]));
        } catch (ignoredArray) {}
        return result;
    }

    function collectYhsmDiagnostics(entity) {
        var empty = { available: false, reason: 'target_has_no_yh_ysm_support', modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] };
        if (!entity || typeof YHModel === 'undefined') return empty;
        try {
            if (!YHModel.supports(entity)) return empty;
            var modelId = currentYhModel(entity);
            if (!modelId) {
                empty.reason = 'target_has_no_current_ysm_model';
                return empty;
            }
            var animation = text(YHModel.getAnimation(entity));
            var animationTicksRemaining = Number(YHModel.getAnimationTicksRemaining(entity));
            if (!isFinite(animationTicksRemaining)) animationTicksRemaining = 0;
            var parameters = [];
            try {
                var state = typeof entity.getYsmPresentation === 'function' ? entity.getYsmPresentation() : null;
                var values = state && state.parameters ? state.parameters() : null;
                if (values && values.entrySet) {
                    var entries = values.entrySet().iterator();
                    var now = typeof entity.getYsmPresentationTime === 'function' ? Number(entity.getYsmPresentationTime()) : 0;
                    while (entries.hasNext()) {
                        var entry = entries.next();
                        var name = text(entry.getKey());
                        var value = entry.getValue();
                        var remaining = 0;
                        try {
                            var end = Number(value.expiresAt());
                            remaining = end === 0 ? -1 : Math.max(0, end - now);
                        } catch (ignoredRemaining) {}
                        var active = true;
                        try { active = value.active(now); } catch (ignoredActive) {}
                        if (!active) continue;
                        parameters.push({
                            name: name,
                            value: Number(value.value()),
                            remaining: remaining,
                            source: text(value.source())
                        });
                    }
                }
            } catch (parameterError) {
                console.warn('[CChatDiag] YH parameter read failed: ' + parameterError);
            }

            var presets = [];
            var ids = javaListToArray(YHModel.listPresets(entity, modelId));
            var profile = null;
            try { profile = JSON.parse(text(YHModel.profileJson(entity, modelId))); } catch (ignoredProfile) {}
            var profilePresets = profile && profile.presets ? profile.presets : {};
            for (var i = 0; i < ids.length; i++) {
                var id = ids[i];
                var raw = profilePresets[id] || {};
                var parameterNames = [];
                var rawParameters = raw.parameters || {};
                for (var parameterName in rawParameters) {
                    if (Object.prototype.hasOwnProperty.call(rawParameters, parameterName)) parameterNames.push(parameterName);
                }
                var description = text(raw.description).replace(/[\r\n]+/g, ' ').substring(0, 96);
                var ticks = Number(raw.ticks || 0);
                presets.push({ id: id, description: description, clip: text(raw.clip), ticks: isFinite(ticks) ? ticks : 0, parameterNames: parameterNames.slice(0, 16) });
            }
            return {
                available: true,
                modelId: modelId,
                animation: animation,
                animationTicksRemaining: animationTicksRemaining,
                parameters: parameters,
                presets: presets
            };
        } catch (error) {
            console.warn('[CChatDiag] YH diagnostics failed: ' + error);
            return { available: false, reason: 'yh_diagnostics_failed', detail: text(error).substring(0, 256), modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] };
        }
    }

    function sendYhsmResult(player, uuid, message) {
        var diag = collectDiagnostics(Utils.server);
        sendPanel(player, diag, '灵梦状态与 YH 表现', [message], uuid, 'yhsm');
    }

    function collectDiagnostics(server) {
        var list = [];
        var currentTick = server ? server.tickCount : 0;

        // 1. 灵梦用餐与下厨状态机 (Reimu Feed / Cook)
        if (typeof global !== 'undefined' && global.reimuFeed && typeof global.reimuFeed.getTasks === 'function') {
            try {
                var feedTasks = global.reimuFeed.getTasks() || {};
                for (var uuid in feedTasks) {
                    var s = feedTasks[uuid];
                    if (!s) continue;
                    var isCooking = !!(s.phase && s.phase.indexOf('cook') !== -1);
                    var domain = isCooking ? '烹饪下厨 (Cooking)' : '进餐品尝 (Dining)';
                    
                    var targetStr = '无';
                    if (s.targetPos) {
                        targetStr = Math.floor(s.targetPos.x) + ',' + Math.floor(s.targetPos.y) + ',' + Math.floor(s.targetPos.z);
                    } else if (s.diningSpot) {
                        targetStr = Math.floor(s.diningSpot.x) + ',' + Math.floor(s.diningSpot.y) + ',' + Math.floor(s.diningSpot.z);
                    }

                    var heldDesc = '空手';
                    if (s.pending && s.pending.itemId) {
                        heldDesc = s.pending.itemId.replace(/^.+:/, '');
                    } else if (s.lastFoodEaten) {
                        heldDesc = s.lastFoodEaten.replace(/^.+:/, '');
                    }

                    var lastErr = 'NONE';
                    if (s.fallback) lastErr = 'SEAT_FALLBACK_ACTIVE';
                    if (s.lastError) lastErr = String(s.lastError);

                    var tickLeft = 0;
                    if (s.nextActionTick && s.nextActionTick > currentTick) {
                        tickLeft = s.nextActionTick - currentTick;
                    }

                    list.push({
                        id: 'feed_' + uuid,
                        domain: domain,
                        name: '博丽灵梦',
                        uuid: String(uuid),
                        phase: s.phase || 'idle',
                        label: s.label || (isCooking ? '下厨' : '进食'),
                        held: heldDesc,
                        target: targetStr,
                        seated: !!s.seated,
                        fallback: !!s.fallback,
                        stuck: !!(s.handBlockedSinceTick && currentTick - s.handBlockedSinceTick > 100),
                        error: lastErr,
                        tickLeft: tickLeft
                    });
                }
            } catch (e1) {
                console.warn('[CChatDiag] Error collecting feed tasks: ' + e1);
            }
        }

        // 2. 灵梦日常作息状态机 (Daily Routine)
        if (typeof global !== 'undefined' && global.reimuRoutine && typeof global.reimuRoutine.getAllStates === 'function') {
            try {
                var routineStates = global.reimuRoutine.getAllStates() || {};
                for (var rUuid in routineStates) {
                    var r = routineStates[rUuid];
                    if (!r) continue;

                    var rTargetStr = '无';
                    if (r.target) {
                        rTargetStr = Math.floor(r.target.x) + ',' + Math.floor(r.target.y) + ',' + Math.floor(r.target.z);
                    }

                    var rTickLeft = 0;
                    if (r.travelDeadline && r.travelDeadline > currentTick) {
                        rTickLeft = r.travelDeadline - currentTick;
                    }

                    list.push({
                        id: 'routine_' + rUuid,
                        domain: '日常作息 (Routine)',
                        name: '博丽灵梦',
                        uuid: String(rUuid),
                        phase: r.phase || 'idle',
                        label: r.phase === 'resting' ? '就寝' : (r.phase === 'traveling_rest' ? '前往卧室' : (r.phase === 'traveling_chore' ? '前往赛钱箱' : (r.phase === 'sweeping' ? '打扫' : '闲逛'))),
                        held: r.phase === 'sweeping' ? '扫帚' : '无',
                        target: rTargetStr,
                        seated: r.phase === 'resting',
                        fallback: false,
                        stuck: (r.stuckCount || 0) > 2,
                        error: r.lastError || 'NONE',
                        tickLeft: rTickLeft
                    });
                }
            } catch (e2) {
                console.warn('[CChatDiag] Error collecting routine tasks: ' + e2);
            }
        }

        return {
            serverTick: currentTick,
            tasks: list
        };
    }

    // Common bridge for every Reimu status/debug entry point.  The client owns
    // presentation; server scripts only send structured data and optional
    // diagnostic lines.
    function sendPanel(player, diag, title, lines, uuid, view) {
        if (!player || typeof player.sendData !== 'function') return false;
        var payload = diag || collectDiagnostics(Utils.server);
        var ysm = null;
        if (uuid) {
            ysm = collectYhsmDiagnostics(findEntityByUuid(Utils.server, uuid));
        }
        payload = {
            serverTick: payload.serverTick || 0,
            tasks: (payload.tasks || []).filter(function (task) {
                return !uuid || String(task.uuid) === String(uuid);
            }),
            title: title || 'CChat 状态信息',
            lines: lines || [],
            uuid: uuid ? String(uuid) : '',
            view: view || 'overview',
            ysm: ysm || { available: false, reason: 'no_target_selected', modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] }
        };
        player.sendData('cchat:fsm_diag_data', { json: JSON.stringify(payload) });
        return true;
    }

    // 注册指令 /cchat status 与 /cchat diag
    if (typeof ServerEvents !== 'undefined' && ServerEvents.commandRegistry) {
        ServerEvents.commandRegistry(function (event) {
            var Commands = event.getCommands();
            event.register(Commands.literal('cchat')
                .then(Commands.literal('status')
                    .executes(function (ctx) {
                        var player = null;
                        try { player = ctx.source.getPlayer(); } catch (e) {}
                        var server = Utils.server;
                        var diag = collectDiagnostics(server);

                        if (player) {
                            sendPanel(player, diag, 'CChat 状态机监测', []);
                        } else {
                            console.info('[CChatDiag] Server Tick ' + diag.serverTick + ' | Active Tasks: ' + diag.tasks.length);
                            diag.tasks.forEach(function (t) {
                                console.info('  - [' + t.domain + '] ' + t.name + ' phase=' + t.phase + ' target=' + t.target + ' err=' + t.error);
                            });
                        }
                        return 1;
                    })
                )
                .then(Commands.literal('diag')
                    .executes(function (ctx) {
                        var player = null;
                        try { player = ctx.source.getPlayer(); } catch (e) {}
                        var server = Utils.server;
                        var diag = collectDiagnostics(server);
                        if (player) {
                            sendPanel(player, diag, 'CChat 状态机监测', []);
                        }
                        return 1;
                    })
                )
            );
        });
    }

    // 客户端主动拉取诊断数据包
    if (typeof NetworkEvents !== 'undefined' && NetworkEvents.dataReceived) {
        NetworkEvents.dataReceived('cchat:request_fsm_diag', function (event) {
            if (!event || !event.player) return;
            var player = event.player;
            var data = event.getData();
            var view = String(data.getString('view') || 'overview');
            var uuid = String(data.getString('uuid') || '');
            if (!uuid || view === 'overview') {
                sendPanel(player, null, 'CChat 状态机监测', []);
                return;
            }
            if (view === 'status' || view === 'motion') {
                if (global.reimuDebug && typeof global.reimuDebug.openReport === 'function') {
                    global.reimuDebug.openReport(player, view, uuid);
                } else {
                    sendPanel(player, null, '灵梦调试', ['§c调试脚本尚未就绪，请重新加载 server_scripts。'], uuid, view);
                }
                return;
            }
            if (view === 'yhsm') {
                var yhsmTarget = findEntityByUuid(Utils.server, uuid);
                if (!yhsmTarget || !sameDimension(yhsmTarget, player) || !withinPanelRange(yhsmTarget, player)
                        || String(yhsmTarget.type).indexOf('shrine_maiden') < 0) {
                    sendPanel(player, null, '灵梦状态与 YH 表现', ['§c目标灵梦未加载或已离开当前维度。'], uuid, view);
                    return;
                }
                sendPanel(player, null, '灵梦状态与 YH 表现', [], uuid, view);
                return;
            }
            if (view !== 'feed') return;
            try {
                var UUID = Java.loadClass('java.util.UUID');
                var reimu = player.level.getEntity(UUID.fromString(uuid));
                if (!reimu || String(reimu.type) !== 'youkaishomecoming:shrine_maiden') {
                    sendPanel(player, null, '灵梦状态信息', ['§7目标灵梦未加载或已离开当前维度。'], uuid, view);
                    return;
                }
                sendPanel(player, null, '灵梦状态信息',
                    global.reimuFeedQuest.statusLines(Utils.server, player, reimu), uuid, view);
            } catch (error) {
                console.error('[CChatDiag] 刷新灵梦信息失败: ' + error);
                sendPanel(player, null, '灵梦状态信息', ['§c刷新失败，请查看服务端日志。'], uuid, view);
            }
        });

        NetworkEvents.dataReceived('cchat:yhsm_action', function (event) {
            if (!event || !event.player) return;
            var player = event.player;
            var data = event.getData();
            var action = text(data.getString('action')).trim().toLowerCase();
            var uuid = text(data.getString('uuid')).trim();
            var model = text(data.getString('model')).trim();
            var preset = text(data.getString('preset')).trim();
            var target = findEntityByUuid(Utils.server, uuid);
            if (!target || !sameDimension(target, player) || !withinPanelRange(target, player) || String(target.type).indexOf('shrine_maiden') < 0) {
                sendPanel(player, null, '灵梦状态与 YH 表现', ['§c目标灵梦未加载或实体类型不匹配。'], uuid, 'yhsm');
                return;
            }
            var message = '';
            try {
                if (typeof YHModel === 'undefined' || !YHModel.supports(target)) throw new Error('目标不支持 YHModel');
                var currentModel = currentYhModel(target);
                if (!currentModel || (model && model !== currentModel)) throw new Error('模型已变化，请重新刷新面板');
                if (action === 'apply') {
                    if (!preset) throw new Error('未指定 preset');
                    var allowed = javaListToArray(YHModel.listPresets(target, currentModel));
                    if (allowed.indexOf(preset) < 0) throw new Error('preset 不属于当前模型');
                    YHModel.applyPreset(target, currentModel, preset);
                    message = '§a已应用 YH preset: §f' + preset;
                } else if (action === 'clear') {
                    YHModel.clear(target);
                    message = '§a已清除 YH 显式表现请求。';
                } else {
                    throw new Error('未知 YH 操作');
                }
            } catch (error) {
                message = '§cYH 操作失败: ' + text(error).substring(0, 220);
                console.warn('[CChatDiag] YH action failed: ' + error);
            }
            sendPanel(player, null, '灵梦状态与 YH 表现', [message], uuid, 'yhsm');
        });
    }

    // 导出全局采集函数便于其他脚本直接读取
    if (typeof global !== 'undefined') {
        global.collectFsmDiagnostics = collectDiagnostics;
        global.cchatDiag = {
            collect: collectDiagnostics,
            sendPanel: sendPanel
        };
    }
})();
