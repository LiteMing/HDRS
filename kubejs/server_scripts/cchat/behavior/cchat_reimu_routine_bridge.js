// SPDX-License-Identifier: AGPL-3.0-or-later
// Compatibility/storage adapter. Scheduling is owned by cchat_schedule_engine;
// the published actor and stages are data, not hardcoded Reimu execution logic.
(function (globalThis) {
    var engine = null, takenOver = false;
    var lastRoutineAssetText = null, lastRoutineSnapshotText = '';
    var routineLoadError = '', routineControlError = '';
    var observedPublication = null;
    var missingController = { loaded: function () { return false; }, status: function () { return { graphs: [], generation: null }; }, list: function () { return []; }, graph: function () { return null; } };
    globalThis.ReimuRoutineMemory = { loaded: false, asset: null, currentStageKey: null };
    function runtime() { return globalThis.cchatDirectorRuntime; }
    function sourceEngine() {
        var controller = globalThis.cchatActorControl.controller();
        if (controller && controller.loaded && controller.loaded()) {
            if (engine) { engine.dispose(); engine = null; }
            takenOver = true;
        }
        return takenOver ? controller || missingController : null;
    }
    function sourceGraphs(controller) {
        return controller && controller.status ? (controller.status().graphs || []).map(function (id) { return { id: id, graph: controller.graph(id) }; }).filter(function (item) { return !!item.graph; }) : [];
    }
    function graphPrefixes(item) {
        return [item.id, item.graph.id, item.graph.assetId, String(item.graph.assetId || '').replace(/_daily_fsm$/, '')].filter(function (value) { return !!value; });
    }
    function sourceState(controller) {
        var info = controller.status(), graphs = sourceGraphs(controller), runs = controller.list();
        var running = runs.filter(function (run) { return run.status === 'running' || run.status === 'paused'; });
        var run = running.length ? running[running.length - 1] : runs.length ? runs[runs.length - 1] : null;
        var selected = run && graphs.find(function (item) { return run.source_migration && item.id === run.source_migration.id; });
        var graph = selected ? selected.graph : graphs.length ? graphs[0].graph : null;
        var publication = info.publication || {};
        var diagnostic = controller.diagnostics ? controller.diagnostics() : {};
        return { generation: publication.generation == null ? info.generation : publication.generation, hash: publication.hash || '', manual: !!info.paused,
            asset: graph, graphs: graphs.map(function (item) { return item.graph; }),
            actor: publication.actor || graph && graph.actor || null,
            active_stage_key: run ? run.stage_key : null, run: run, run_id: run ? run.id : null, runs: runs, automatic_blocks: diagnostic.automatic_blocks || [] };
    }
    function state() { var controller = sourceEngine(); return controller ? sourceState(controller) : scheduler().state(); }
    function halt(reason) {
        var controller = sourceEngine();
        if (controller) {
            if (!controller.pause) throw new Error('ENGINE_PAUSE_UNAVAILABLE');
            var result = controller.pause(reason); if (result && result.success === false) throw new Error(result.reason);
        } else scheduler().halt(reason);
    }
    function resume() {
        var controller = sourceEngine();
        if (controller) {
            if (!controller.resume) throw new Error('ENGINE_RESUME_UNAVAILABLE');
            var result = controller.resume(); if (result && result.success === false) throw new Error(result.reason);
        } else scheduler().resume();
    }
    function actor(asset) {
        var found = [], server = runtime().server();
        if (!asset.actor) throw new Error('没有可执行的已发布资产');
        for (var level of server.getAllLevels()) for (var entity of level.getEntities()) {
            if (String(entity.type) === asset.actor.entity_id && entity.isAlive()
                && typeof runtime().hasCchatIdentity === 'function' && runtime().hasCchatIdentity(String(entity.uuid)) === true
                && !(runtime().isBranch && runtime().isBranch(entity))) found.push(entity);
        }
        if (found.length !== 1) throw new Error('主控实体不存在或有多个同类型实体；请在实机验收面板明确绑定');
        return found[0];
    }
    function scheduler() {
        if (!engine) engine = globalThis.createCchatScheduleEngine(runtime(), {
            bindings: function (asset, observer) {
                var entity = actor(asset), nearest = observer || null, nearestDistance = 24 * 24;
                if (!nearest) for (var player of entity.level.players) {
                    var distance = entity.distanceToSqr(player);
                    if (distance < nearestDistance) { nearest = player; nearestDistance = distance; }
                }
                return { actor_uuid: runtime().entityId(entity), observer_uuid: nearest ? runtime().entityId(nearest) : '' };
            }
        });
        return engine;
    }
    function stop(reason) { scheduler().stop(reason); globalThis.ReimuRoutineMemory.currentStageKey = null; }
    function begin(server, key, observer) {
        var controller = sourceEngine();
        if (!controller) return scheduler().trigger(key, observer);
        if (!controller.loaded()) throw new Error('ENGINE_GRAPHS_UNAVAILABLE');
        var matches = [];
        sourceGraphs(controller).forEach(function (item) {
            var graph = item.graph, entry = null;
            if (graphPrefixes(item).indexOf(key) >= 0) entry = graph.entry;
            else if (graph.stages[key]) entry = key;
            else {
                var prefix = graphPrefixes(item).find(function (value) { return key.indexOf(value + '::') === 0; });
                if (prefix) entry = key.substring(prefix.length + 2);
            }
            if (entry) matches.push({ source: item.id, graph: graph, entry: entry });
        });
        if (matches.length !== 1) throw new Error(matches.length ? '阶段键不唯一，请使用来源ID::阶段键' : '阶段不存在：' + key);
        var selected = matches[0], publication = controller.status().publication || {};
        var entity = actor({ actor: selected.graph.actor || publication.actor });
        var result = controller.start(selected.source, entity, { manual: true, entry: selected.entry, server: server, payload: observer ? { player: observer } : {} });
        if (!result || !result.success) throw new Error(result && result.reason || 'ENGINE_START_REJECTED');
        return result.runId || result.run_id;
    }
    function load(force) {
        try {
            var controller = sourceEngine();
            if (controller) {
                if (force && !controller.reload) return { success: false, msg: 'ENGINE_RELOAD_UNAVAILABLE' };
                var result = force && controller.reload ? controller.reload() : { success: controller.loaded(), generation: controller.status().generation };
                if (!result.success) return { success: false, msg: result.reason || 'ENGINE_GRAPHS_UNAVAILABLE' };
                var current = sourceState(controller);
                globalThis.ReimuRoutineMemory.loaded = true; globalThis.ReimuRoutineMemory.asset = current.asset;
                globalThis.ReimuRoutineMemory.data = { action_graphs: current.graphs };
                globalThis.ReimuRoutineMemory.currentStageKey = current.active_stage_key;
                return result;
            }
            var rawText = (runtime().readJsonText ? runtime().readJsonText('kubejs/exported/cchat_reimu_routine_asset.json') : null);
            if (rawText !== null && rawText === lastRoutineAssetText && globalThis.ReimuRoutineMemory.loaded) {
                return { success: true };
            }
            var assetObj = rawText !== null ? JSON.parse(rawText) : runtime().readJson('kubejs/exported/cchat_reimu_routine_asset.json');
            var result = scheduler().load(assetObj);
            var data = scheduler().state().asset;
            lastRoutineAssetText = rawText;
            globalThis.ReimuRoutineMemory.loaded = true;
            globalThis.ReimuRoutineMemory.asset = data;
            globalThis.ReimuRoutineMemory.data = { variables: data.stages };
            return result;
        } catch (error) { return { success: false, msg: String(error.message || error) }; }
    }
    globalThis.getReimuRoutineBarks = function (key, fallback) {
        var controller = sourceEngine();
        if (controller) {
            var candidates = [];
            sourceGraphs(controller).forEach(function (item) {
                Object.keys(item.graph.stages || {}).forEach(function (stageKey) {
                    if (stageKey === key || item.id + '::' + stageKey === key) {
                        var stage = item.graph.stages[stageKey];
                        if (Array.isArray(stage.barks) && stage.barks.length) candidates.push(stage.barks);
                        else if (stage.action && Array.isArray(stage.action.barks)) candidates.push(stage.action.barks);
                        else {
                            var spoken = (stage.on_enter || []).filter(function (effect) { return effect.type === 'speak'; });
                            if (spoken.length) candidates.push(spoken.reduce(function (all, effect) { return all.concat(effect.barks || []); }, []));
                            else if (Array.isArray(stage.barks)) candidates.push(stage.barks);
                        }
                    }
                });
            });
            return candidates.length === 1 ? candidates[0] : fallback;
        }
        var asset = engine && engine.state().asset;
        return asset && asset.stages[key] && Array.isArray(asset.stages[key].barks) ? asset.stages[key].barks : fallback;
    };
    function snapshot(server, error) {
        var current = state(), run = current.run, running = run && run.status === 'running';
        globalThis.ReimuRoutineMemory.currentStageKey = current.active_stage_key;
        var payload = {
            timestamp: Date.now(), context_id: runtime().contextId, game_tick: server.overworld().dayTime() % 24000,
            loaded_generation: current.generation, loaded_hash: current.hash, active_stage_key: current.active_stage_key,
            actor: current.actor || (current.asset ? current.asset.actor : null), error: error || '',
            engine_runs: current.runs || [],
            automatic_blocks: current.automatic_blocks || [],
            session: { active: !!running, stage_key: run ? run.stage_key : null, sub_state: run ? run.sub_state : 'idle',
                status: run ? run.status : 'idle', reason: run ? run.reason : '', run_id: current.run_id,
                last_result: run ? run.last_result : null }
        };
        var text = JSON.stringify(payload);
        if (text !== lastRoutineSnapshotText) {
            lastRoutineSnapshotText = text;
            runtime().writeJson('kubejs/exported/runtime_snapshot.json', payload);
        }
    }
    ServerEvents.commandRegistry(function (event) {
        var Commands = event.commands, Arguments = event.arguments;
        var Component = Java.loadClass('net.minecraft.network.chat.Component');
        function reply(ctx, fn) {
            try { var message = fn(ctx.source.server); ctx.source.sendSuccess(function () { return Component.literal(message); }, false); return 1; }
            catch (err) { ctx.source.sendFailure(Component.literal(String(err.message || err))); return 0; }
        }
        var registerSub = function(name, builder) {
            if (typeof globalThis.registerCchatScriptSubcommand === 'function') {
                globalThis.registerCchatScriptSubcommand(name, builder);
            } else {
                globalThis.cchatScriptSubcommandBuilders = globalThis.cchatScriptSubcommandBuilders || [];
                globalThis.cchatScriptSubcommandBuilders.push({ name: name, builder: builder });
            }
        };
        registerSub('routine', function (rootNode, Commands, Arguments, event) {
            rootNode.then(Commands.literal('routine').requires(function (src) { return src.hasPermission(2); })
            .then(Commands.literal('reload').executes(function (ctx) { return reply(ctx, function () { var res = load(true); if (!res.success) throw new Error(res.msg); return '已加载 Gen ' + res.generation; }); }))
            .then(Commands.literal('status').executes(function (ctx) { return reply(ctx, function () { var current = state(); return JSON.stringify({ generation: current.generation, manual: current.manual, run: current.run }); }); }))
            .then(Commands.literal('stop').executes(function (ctx) { return reply(ctx, function () { halt('MANUAL_STOP'); return '已停止；resume 恢复日程'; }); }))
            .then(Commands.literal('resume').executes(function (ctx) { return reply(ctx, function () { resume(); return '已恢复日程'; }); }))
            .then(Commands.literal('trigger').then(Commands.argument('stage_key', Arguments.STRING.create(event)).executes(function (ctx) {
                return reply(ctx, function (server) { return '已受理运行 ' + begin(server, Arguments.STRING.getResult(ctx, 'stage_key'), ctx.source.player); });
            }))));
        });
    });
    ServerEvents.tick(function (event) {
        var server = event.server;
        if (!runtime()) return;
        var publication = runtime().publicationRevision ? runtime().publicationRevision() : '';
        var updated = publication !== observedPublication; observedPublication = publication;
        if (updated || server.tickCount % 40 === 0) {
            var loaded = load(); routineLoadError = loaded.success ? '' : loaded.msg;
            routineControlError = '';
        }
        try {
            if (server.tickCount % 2 === 0) {
                var request = runtime().readJson('kubejs/exported/debug_request.json');
                if (request && request.action) {
                    routineControlError = '';
                    try {
                        halt('WEB_DEBUG');
                        if (request.action === 'trigger_stage') begin(server, request.stage_key, null);
                    } finally { runtime().removeJson('kubejs/exported/debug_request.json'); }
                }
            }
            if ((updated || server.tickCount % 40 === 0) && !sourceEngine()) scheduler().tick(Number(server.overworld().dayTime()));
        } catch (err) { routineControlError = String(err.message || err); }
        if (server.tickCount % 40 !== 0) return;
        try { snapshot(server, routineControlError || routineLoadError); } catch (err) { console.warn('[Director snapshot] ' + err); }
    });
    ServerEvents.unloaded(function () {
        if (engine) engine.dispose(); engine = null; takenOver = false;
        globalThis.ReimuRoutineMemory = { loaded: false, asset: null, currentStageKey: null };
    });
})(typeof global !== 'undefined' ? global : globalThis);
