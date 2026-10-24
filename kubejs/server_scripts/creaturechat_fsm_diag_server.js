// SPDX-License-Identifier: MIT
// CreatureChat & NPC State Machine Diagnostics - Server Data Provider
// Exports read-only FSM facts to client UI (LDLib) and debug command.

(function () {
    var panelRequests = Object.create(null);
    var YsmPresentation = null;
    try { YsmPresentation = Java.loadClass('rip.ysm.api.entity.EntityPresentationAPI'); } catch (missingApi) {}
    var OysmPresets = null;
    try { OysmPresets = Java.loadClass('rip.ysm.api.ExternalPresetAPI'); } catch (missingOysm) {}
    function presetCatalog(modelId) {
        if (!OysmPresets) throw new Error('OYSM_PRESET_API_MISSING');
        return JSON.parse(String(OysmPresets.catalogJson(modelId)));
    }

    var UUIDClass = Java.loadClass('java.util.UUID');
    var ArrayListClass = Java.loadClass('java.util.ArrayList');
    var LinkedHashMapClass = Java.loadClass('java.util.LinkedHashMap');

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

    function currentYsmModel(entity) {
        return entity && YsmPresentation ? text(YsmPresentation.model(entity)) : '';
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

    function collectYsmDiagnostics(entity) {
        var empty = { available: false, reason: 'target_has_no_ysm_support', modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] };
        if (!entity || !YsmPresentation) return empty;
        try {
            if (!YsmPresentation.supports(entity)) return empty;
            var modelId = currentYsmModel(entity);
            if (!modelId) {
                empty.reason = 'target_has_no_current_ysm_model';
                return empty;
            }
            var animation = text(YsmPresentation.getAnimation(entity));
            var animationTicksRemaining = Number(YsmPresentation.getAnimationTicksRemaining(entity));
            if (!isFinite(animationTicksRemaining)) animationTicksRemaining = 0;
            var parameters = JSON.parse(String(YsmPresentation.stateJson(entity))).parameters || [];

            var presets = [];
            var ids = JSON.parse(String(YsmPresentation.catalogJson(entity))).presets.map(function (preset) { return preset.id; });
            var profile = null;
            try { profile = presetCatalog(modelId); } catch (ignoredProfile) {}
            var profilePresets = {};
            (profile && profile.presets || []).forEach(function (preset) { profilePresets[preset.id] = preset; });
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

    function sendYsmResult(player, uuid, message) {
        var diag = collectDiagnostics(Utils.server);
        sendPanel(player, diag, '灵梦状态与 YSM 表现', [message], uuid, 'ysm');
    }

    var placeRegistry = null;
    function places() {
        if (!placeRegistry) placeRegistry = Java.loadClass('com.owlmaddie.place.PlaceRegistryService').INSTANCE;
        return placeRegistry;
    }

    function panelTarget(player, uuid) {
        var target = findEntityByUuid(Utils.server, uuid);
        return target && sameDimension(target, player) && withinPanelRange(target, player)
            && String(target.type) === 'youkaishomecoming:shrine_maiden' ? target : null;
    }

    function knownPlaces(player, uuid) {
        var viewer = text(player.uuid).trim();
        // A blank viewer is the registry's privileged internal context.
        if (!viewer) throw new Error('无法读取查询玩家的 UUID');
        var result = [];
        var records = new ArrayListClass(places().listKnownToNpc(uuid, viewer));
        for (var ri = 0; ri < records.size(); ri++) result.push(records.get(ri));
        return result;
    }

    function unbindBlocked(record, uuid) {
        if (text(record.ownerNpcId()) !== uuid) return '';
        if (text(record.scope()) !== 'NPC_PRIVATE' || places().grantCount(record.id()) > 1) {
            return '此地点有共享归属，请先在地点管理中调整';
        }
        return '';
    }

    function collectLocations(player, entity, uuid) {
        var result = { available: false, entries: [], disabled: [], home: null, reason: '' };
        try {
            var helper = global.reimuLocationHelper;
            if (!entity || !helper || !helper.getHome || !helper.getDisabledAutoLocations) {
                result.reason = '目标不在附近，或位置脚本尚未就绪';
                return result;
            }
            result.home = helper.getHome(entity);
            result.disabled = helper.getDisabledAutoLocations(entity);
            var records = knownPlaces(player, uuid);
            for (var i = 0; i < records.length; i++) {
                var record = records[i];
                result.entries.push({
                    id: text(record.placeIdString()), name: text(record.displayName()),
                    dimension: text(record.dimension()), x: Number(record.x()), y: Number(record.y()), z: Number(record.z()),
                    blocked: unbindBlocked(record, uuid)
                });
            }
            result.entries.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); });
            result.available = true;
        } catch (error) {
            result.reason = '位置读取失败，请查看服务端日志';
            console.warn('[CChatDiag] Location read failed: ' + error);
        }
        return result;
    }

    function unbindPlace(player, target, uuid, placeId) {
        var records = knownPlaces(player, uuid);
        var record = null;
        for (var i = 0; i < records.length; i++) {
            if (text(records[i].placeIdString()) === placeId) record = records[i];
        }
        if (!record) throw new Error('绑定已变化，请查看最新列表');
        var blocked = unbindBlocked(record, uuid);
        if (blocked) throw new Error(blocked);
        if (text(record.ownerNpcId()) === uuid) {
            // An owner implicitly knows the place even without a grant. Only
            // remove private records; retain a complete snapshot until every
            // grant is verified so another NPC's binding cannot be deleted.
            var removed = places().takePlace(record.id());
            if (!removed.isPresent()) throw new Error('地点已不存在');
            var snapshot = removed.get();
            try {
                var grants = new ArrayListClass(snapshot.knowledge());
                for (var gi = 0; gi < grants.size(); gi++) {
                    if (text(grants.get(gi).npcId()) !== uuid) {
                        throw new Error('其他 NPC 仍绑定此地点，已保留原记录');
                    }
                }
            } catch (error) {
                if (!places().restorePlace(snapshot)) throw new Error('共享地点恢复失败，请查看地点管理');
                throw error;
            }
        } else if (!places().revokeFromNpc(record.id(), uuid)) {
            throw new Error('绑定已变化，请查看最新列表');
        }
        global.reimuLocationHelper.pauseAutoLocation(target, text(record.displayName()));
        return '§a已解除：§f' + text(record.displayName()) + ' §7（自动绑定已暂停）';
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
        var playerId = String(player.uuid || player.getUUID && player.getUUID() || '');
        var requestId = playerId ? panelRequests[playerId] || '' : '';
        var payload;
        try {
            var diagnostics = diag || collectDiagnostics(Utils.server);
            var ysm = uuid ? collectYsmDiagnostics(findEntityByUuid(Utils.server, uuid)) : null;
            payload = {
                serverTick: diagnostics.serverTick || 0,
                tasks: (diagnostics.tasks || []).filter(function (task) {
                    return task && (!uuid || String(task.uuid) === String(uuid));
                }),
                title: title || 'CChat 状态信息',
                lines: lines || [],
                uuid: uuid ? String(uuid) : '',
                view: view || 'overview',
                request_id: requestId,
                locations: uuid ? collectLocations(player, panelTarget(player, String(uuid)), String(uuid)) : null,
                speech: uuid && typeof global.cchatNpcSpeechInfo === 'function' ? global.cchatNpcSpeechInfo(String(uuid)) : null,
                ysm: ysm || { available: false, reason: 'no_target_selected', modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] }
            };
        } catch (error) {
            console.error('[CChatDiag] Failed to collect panel data: ' + String(error && error.stack || error));
            payload = {
                serverTick: Utils.server ? Number(Utils.server.tickCount) : 0,
                tasks: [],
                title: title || 'CChat 状态信息',
                lines: (lines || []).concat(['§c诊断数据采集失败: ' + String(error && error.message || error)]),
                uuid: uuid ? String(uuid) : '',
                view: view || 'overview',
                request_id: requestId,
                ysm: { available: false, reason: 'diagnostics_collection_failed', modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] }
            };
        }
        try {
            player.sendData('cchat:fsm_diag_data', { json: JSON.stringify(payload) });
            if (requestId) delete panelRequests[playerId];
            return true;
        } catch (error) {
            console.error('[CChatDiag] Failed to send panel data: ' + String(error && error.stack || error));
            return false;
        }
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
            var requestId = String(data.getString('request_id') || '');
            var playerId = String(player.uuid || player.getUUID && player.getUUID() || '');
            if (playerId && requestId) panelRequests[playerId] = requestId;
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
            if (view === 'locations') {
                sendPanel(player, null, '灵梦位置绑定', [], uuid, view);
                return;
            }
            if (view === 'ysm') {
                var ysmTarget = findEntityByUuid(Utils.server, uuid);
                if (!ysmTarget || !sameDimension(ysmTarget, player) || !withinPanelRange(ysmTarget, player)
                        || String(ysmTarget.type).indexOf('shrine_maiden') < 0) {
                    sendPanel(player, null, '灵梦状态与 YSM 表现', ['§c目标灵梦未加载或已离开当前维度。'], uuid, view);
                    return;
                }
                sendPanel(player, null, '灵梦状态与 YSM 表现', [], uuid, view);
                return;
            }
            if (view !== 'feed') {
                sendPanel(player, null, 'CChat 状态机监测', ['§c不支持的诊断视图: ' + view], uuid, view);
                return;
            }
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

        NetworkEvents.dataReceived('cchat:location_action', function (event) {
            if (!event || !event.player) return;
            var player = event.player;
            var data = event.getData();
            var uuid = text(data.getString('uuid')).trim();
            var target = panelTarget(player, uuid);
            var message;
            try {
                if (!target) throw new Error('目标灵梦未加载、距离超过 64 格或不在当前维度');
                var helper = global.reimuLocationHelper;
                if (!helper || !helper.pauseAutoLocation || !helper.resumeAutoLocation) throw new Error('位置脚本尚未就绪');
                var action = text(data.getString('action'));
                var name = text(data.getString('name'));
                if (action === 'unbind') {
                    message = unbindPlace(player, target, uuid, text(data.getString('id')));
                } else if (action === 'unbind_home') {
                    var home = helper.getHome(target);
                    if (!home || home.name !== name) throw new Error('家的绑定已变化，请查看最新列表');
                    helper.pauseAutoLocation(target, home.name);
                    message = '§a已解除家的绑定并暂停自动认家；地点记录仍保留。';
                } else if (action === 'resume') {
                    if (helper.getDisabledAutoLocations(target).indexOf(name) < 0) throw new Error('此地点未暂停自动绑定');
                    helper.resumeAutoLocation(target, name);
                    message = '§a已恢复自动发现：§f' + name + ' §7（满足扫描条件时重新绑定）';
                } else {
                    throw new Error('未知位置操作');
                }
            } catch (error) {
                message = '§c位置操作失败：' + text(error).substring(0, 220);
            }
            sendPanel(player, null, '灵梦位置绑定', [message], uuid, 'locations');
        });

        NetworkEvents.dataReceived('cchat:ysm_action', function (event) {
            if (!event || !event.player) return;
            var player = event.player;
            var data = event.getData();
            var action = text(data.getString('action')).trim().toLowerCase();
            var uuid = text(data.getString('uuid')).trim();
            var model = text(data.getString('model')).trim();
            var preset = text(data.getString('preset')).trim();
            var target = findEntityByUuid(Utils.server, uuid);
            if (!target || !sameDimension(target, player) || !withinPanelRange(target, player) || String(target.type).indexOf('shrine_maiden') < 0) {
                sendPanel(player, null, '灵梦状态与 YSM 表现', ['§c目标灵梦未加载或实体类型不匹配。'], uuid, 'ysm');
                return;
            }
            var message = '';
            try {
                if (!YsmPresentation || !YsmPresentation.supports(target)) throw new Error('目标不支持 YsmPresentation');
                var currentModel = currentYsmModel(target);
                if (!currentModel || (model && model !== currentModel)) throw new Error('模型已变化，请重新刷新面板');
                if (action === 'apply') {
                    if (!preset) throw new Error('未指定 preset');
                    var allowed = JSON.parse(String(YsmPresentation.catalogJson(target))).presets.map(function (value) { return value.id; });
                    if (allowed.indexOf(preset) < 0) throw new Error('preset 不属于当前模型');
                    YsmPresentation.applyPreset(target, preset);
                    message = '§a已应用 YSM preset: §f' + preset;
                } else if (action === 'clear') {
                    YsmPresentation.clear(target);
                    message = '§a已清除 YSM 显式表现请求。';
                } else {
                    throw new Error('未知 YSM 操作');
                }
            } catch (error) {
                message = '§cYSM 操作失败: ' + text(error).substring(0, 220);
                console.warn('[CChatDiag] YH action failed: ' + error);
            }
            sendPanel(player, null, '灵梦状态与 YSM 表现', [message], uuid, 'ysm');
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
