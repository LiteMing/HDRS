// priority: -10
// SPDX-License-Identifier: AGPL-3.0-or-later
(function (root) {
    function publishedGraphs(asset) {
        if (!asset || asset.runtimeVersion !== 'actions-2' || !asset.execution_graphs) return null;
        var ids = Object.keys(asset.execution_graphs).filter(function (key) { var graph = asset.execution_graphs[key]; return graph.source_migration && graph.source_migration.id; });
        if (!ids.length) return null;
        return { generation: asset.generation, hash: asset.hash || '', actor: asset.actor || null, graphs: ids.map(function (key) {
            var graph = asset.execution_graphs[key], stages = {};
            graph.stage_keys.forEach(function (stageKey) { stages[stageKey] = asset.stages[stageKey]; });
            return { schemaVersion: asset.schemaVersion, runtimeVersion: 'actions-1', assetId: asset.assetId + ':' + key, id: key, actor: asset.actor || null,
                trace_graph_id: key, hash: asset.hash || '', updated_at: asset.updated_at, source_revision: asset.source_revision,
                generation: asset.generation, name: graph.name || key, entry: graph.entry, priority: graph.priority,
                lifecycle: graph.lifecycle, schedule: graph.schedule, source_migration: graph.source_migration, stages: stages,
                transitions: (asset.transitions || []).filter(function (edge) { return graph.stage_keys.indexOf(edge.from) >= 0; }) };
        }) };
    }
    function createReimuEngine(runtime, host) {
        var graphs = {}, records = {}, active = {}, errors = {}, automaticBlocks = {}, generation = null, loadCount = 0, disposed = false, paused = false;
        var publication = { generation: null, hash: '', actor: null };
        var aliases = { reimu_meal: 'source_meal', reimu_cooking: 'source_cooking', reimu_held_feed: 'source_held_feed' };
        function id(entity) { return String(entity.uuid); }
        function sourceKey(source) { return graphs[source] ? source : aliases[source] || source; }
        function running(run) { return !!run && (run.status === 'running' || run.status === 'paused'); }
        function returnRunFor(actor) {
            var tracked = Object.keys(records).map(function (key) { return records[key]; }).find(function (record) {
                return !record.cleaned && record.actor === actor
                    && /^(reimu_adventure_stop|reimu_adventure_exhausted)$/.test(record.source)
                    && running(runtime.get(record.runId));
            }) || null;
            if (tracked) return tracked;
            if (!runtime.list) return null;
            var external = runtime.list().find(function (run) {
                var source = run.source_migration && run.source_migration.id;
                return run.actor_uuid === actor && running(run)
                    && /^(reimu_adventure_stop|reimu_adventure_exhausted)$/.test(String(source || ''));
            });
            return external ? { runId: external.id, source: external.source_migration.id, actor: actor, external: true } : null;
        }
        function adapter(name) { return host.adapter ? host.adapter(name) : null; }
        function error(source, entity, exception) {
            var result = { success: false, reason: String(exception && exception.message || exception), source_id: source, actor_uuid: entity ? id(entity) : '', tick: host.now() };
            errors[source + ':' + result.actor_uuid] = result;
            if (host.error) host.error(result);
            return result;
        }
        function priority(source, graph) {
            if (Number.isFinite(graph.priority)) return graph.priority;
            if (['source_meal', 'source_cooking', 'source_held_feed'].indexOf(source) >= 0) return 100;
            return source.indexOf('reimu_adventure_') === 0 || source === 'source_promise' ? 90 : 50;
        }
        function blockAutomatic(source, entity, snapshot) {
            var reason = String(snapshot && snapshot.reason || '');
            // Contract faults cannot recover by restarting every tick. Gameplay
            // path/target/timeouts retain their existing retry policy.
            if (!/^(SCRIPT_CAPABILITY_UNSUPPORTED|YSM_PRESET_MISSING:|Capability unavailable:|Capability version mismatch:|SOURCE_ADAPTER_UNAVAILABLE:)/.test(reason)) return;
            automaticBlocks[source + ':' + id(entity)] = { source_id: source, actor_uuid: id(entity),
                reason: reason, run_id: snapshot.id || '', stage: snapshot.last_failure && snapshot.last_failure.stage || snapshot.stage_key || '',
                tick: host.now(), generation: generation };
        }
        function finish(record, snapshot) {
            if (!record || record.cleaned || running(snapshot)) return;
            record.cleaned = true; record.snapshot = snapshot;
            if (active[record.actor] === record.runId) delete active[record.actor];
            if (record.feed) {
                var feed = adapter('feed');
                if (feed && feed.end) {
                    try { feed.end(record.entity, snapshot ? snapshot.reason : 'RUN_DISAPPEARED'); }
                    catch (e) { error(record.source, record.entity, e); }
                }
            }
            if (snapshot && snapshot.status === 'failed') {
                blockAutomatic(record.source, record.entity, snapshot);
                error(record.source, record.entity, snapshot.reason);
            }
            if (record.manual && snapshot && snapshot.status === 'succeeded') delete automaticBlocks[record.source + ':' + record.actor];
        }
        function reap() {
            Object.keys(records).forEach(function (key) { var record = records[key]; if (!record.cleaned) finish(record, runtime.get(key)); });
            var complete = Object.keys(records).filter(function (key) { return records[key].cleaned; });
            while (complete.length > 64) delete records[complete.shift()];
        }
        function stop(sourceOrRun, entityOrReason, reason) {
            var record = records[sourceOrRun];
            if (!record && entityOrReason && typeof entityOrReason === 'object') {
                var source = sourceKey(sourceOrRun), actor = id(entityOrReason);
                record = Object.keys(records).map(function (key) { return records[key]; }).find(function (r) { return r.actor === actor && r.source === source && !r.cleaned; });
            }
            if (!record) return { success: false, reason: 'RUN_NOT_FOUND' };
            var why = reason || (typeof entityOrReason === 'string' ? entityOrReason : 'CANCELLED');
            try {
                runtime.cancel(record.runId, why);
                var snapshot = runtime.get(record.runId); finish(record, snapshot);
                return { success: !!snapshot && !running(snapshot) && snapshot.reason.indexOf('CLEANUP_FAILED') !== 0, runId: record.runId, run_id: record.runId, reason: snapshot ? snapshot.reason : 'RUN_DISAPPEARED' };
            } catch (e) { return error(record.source, record.entity, e); }
        }
        function start(sourceId, entity, options) {
            options = options || {};
            var source = sourceKey(sourceId), graph = graphs[source];
            if (disposed) return error(source, entity, 'ENGINE_DISPOSED');
            if (paused && !options.manual) return { success: false, reason: 'ENGINE_PAUSED' };
            if (!graph) return error(source, entity, 'GRAPH_UNAVAILABLE:' + source);
            if (!entity) return error(source, entity, 'ACTOR_UNAVAILABLE');
            var blocked = automaticBlocks[source + ':' + id(entity)];
            if (blocked && !options.manual) return { success: false, reason: blocked.reason, automatic_blocked: true, run_id: blocked.run_id };
            if(root.cchatStoryTaskControl && root.cchatStoryTaskControl.owner(id(entity)))return error(source,entity,'STORY_TASK_MODE_ACTIVE');
            var entry = options.entry || graph.entry || Object.keys(graph.stages)[0];
            if (!graph.stages[entry] && options.entry && graph.entry) {
                var separator = graph.entry.lastIndexOf(':');
                var qualified = separator >= 0 ? graph.entry.substring(0, separator + 1) + options.entry : options.entry;
                if (graph.stages[qualified]) entry = qualified;
            }
            if (!graph.stages[entry]) return error(source, entity, 'ENTRY_NOT_IN_GRAPH:' + entry);
            reap();
            var actor = id(entity), existing = records[active[actor]], rank = priority(source, graph);
            if (existing && running(runtime.get(existing.runId))) {
                if (existing.source === source) return { success: false, runId: existing.runId, run_id: existing.runId, reason: 'ALREADY_RUNNING' };
                var strollYield = existing.source === 'source_daily_stroll' && /^source_daily_(chore|rest)$/.test(source);
                var returnControl = /^(reimu_adventure_stop|reimu_adventure_exhausted)$/.test(source)
                    && existing.source === 'reimu_adventure_tick';
                if (existing.priority >= rank && !strollYield && !returnControl) return { success: false, reason: 'HIGHER_PRIORITY_RUNNING', runId: existing.runId, run_id: existing.runId };
                var released = stop(existing.runId, 'PREEMPTED_BY:' + source);
                if (!released.success) return released;
            }
            var context = options.context || Object.assign({}, options.payload || {});
            context.entity = entity; context.server = context.server || options.server || (host.server && host.server());
            var runId;
            try {
                var bindings = { actor_uuid: actor };
                if (source === 'source_promise') {
                    var promise = adapter('promise'), task = promise && promise.read ? promise.read(entity) : null;
                    if (task && task.playerId) bindings.observer_uuid = String(task.playerId);
                }
                runId = runtime.start(graph, entry, bindings,
                    { priority: rank, label: graph.name || source, immediate: true, context: context, refresh_dimension: true, owner_module: 'reimu_engine' });
                var record = { runId: runId, source: source, actor: actor, entity: entity, priority: rank, manual: options.manual === true,
                    feed: ['source_meal', 'source_cooking', 'source_held_feed'].indexOf(source) >= 0, cleaned: false, context: context };
                records[runId] = record; active[actor] = runId;
                if (options.synchronous) {
                    if (typeof runtime.flush !== 'function') throw new Error('SYNCHRONOUS_RUNTIME_UNAVAILABLE');
                    runtime.flush(runId);
                }
                var snapshot = runtime.get(runId);
                var business = typeof runtime.operationResult === 'function' ? runtime.operationResult(runId) : context.result;
                finish(record, snapshot);
                if (options.synchronous) {
                    if (running(snapshot)) { stop(runId, 'SYNCHRONOUS_EVENT_PENDING'); return error(source, entity, 'SYNCHRONOUS_EVENT_PENDING'); }
                    var success = !!snapshot && snapshot.status === 'succeeded' && (!business || business.success === true);
                    if (success && context.afterComplete) {
                        var callbacks = context.afterComplete; context.afterComplete = [];
                        callbacks.forEach(function (callback) { callback(); });
                    }
                    return Object.assign({}, business || {}, { success: success, runId: runId, run_id: runId, reason: business && business.reason || snapshot && snapshot.reason || 'RUN_DISAPPEARED' });
                }
                return { success: !!snapshot && (running(snapshot) || snapshot.status === 'succeeded'), runId: runId, run_id: runId, reason: snapshot && snapshot.reason || 'RUN_ACCEPTED' };
            } catch (e) {
                if (runId) { try { runtime.cancel(runId, 'START_FAILED'); finish(records[runId], runtime.get(runId)); } catch (cleanupError) { error(source, entity, cleanupError); } }
                blockAutomatic(source, entity, { reason: String(e.message || e), id: runId || '', stage_key: entry });
                return error(source, entity, e);
            }
        }
        function schedules(graph) {
            var entries = [];
            if (graph.schedule && graph.schedule.is_active === true) return [{ id: graph.assetId || graph.id, name: graph.name || graph.assetId || graph.id, schedule: graph.schedule }];
            Object.keys(graph.stages || {}).forEach(function (key) {
                var stage = graph.stages[key];
                if (stage.schedule && stage.schedule.is_active === true && !stage.is_passive_hook && !stage.is_fallback_branch)
                    entries.push({ id: key, name: stage.phase_title || stage.name || key, schedule: stage.schedule });
            });
            return entries;
        }
        function load(document) {
            try {
                if (!document || !Array.isArray(document.graphs)) throw new Error('ENGINE_GRAPH_DOCUMENT_INVALID');
                var next = {};
                document.graphs.forEach(function (graph) {
                    var source = graph.source_migration && graph.source_migration.id;
                    if (!source || next[source]) throw new Error('ENGINE_GRAPH_SOURCE_MISSING_OR_DUPLICATE:' + source);
                    var entry = graph.entry || Object.keys(graph.stages || {})[0];
                    runtime.validate(graph, entry); next[source] = graph;
                });
                Object.keys(records).forEach(function (key) { if (!records[key].cleaned) stop(key, 'SCRIPT_RELOAD'); });
                graphs = next; automaticBlocks = {}; generation = document.generation == null ? null : document.generation; loadCount++; disposed = false;
                publication = { generation: generation, hash: typeof document.hash === 'string' ? document.hash : '', actor: document.actor || null };
                var feed = adapter('feed');
                if (feed) {
                    feed.configureSchedules(next.source_meal ? schedules(next.source_meal) : []);
                    feed.bind({ start: function (entity, flow, payload) { return start(flow, entity, { payload: payload }); }, stop: stop });
                }
                return { success: true, generation: generation, count: Object.keys(graphs).length };
            } catch (e) {
                Object.keys(records).forEach(function (key) { if (!records[key].cleaned) stop(key, 'SCRIPT_RELOAD'); });
                graphs = {};
                generation = null; publication = { generation: null, hash: '', actor: null };
                var failedFeed = adapter('feed');
                if (failedFeed) { try { failedFeed.configureSchedules([]); } catch (cleanupError) { error('graph_load', null, cleanupError); } }
                return error('graph_load', null, e);
            }
        }
        function inWindow(graph, entity) {
            var time = ((host.dayTime(entity) % 24000) + 24000) % 24000;
            return schedules(graph).some(function (entry) {
                var s = entry.schedule;
                return s.is_active === true && Number.isInteger(s.start_tick) && Number.isInteger(s.end_tick)
                    && (s.start_tick <= s.end_tick ? time >= s.start_tick && time < s.end_tick : time >= s.start_tick || time < s.end_tick);
            });
        }
        function tick() {
            if (disposed || paused) return;
            reap();
            (host.entities() || []).forEach(function (entity) {
                try {
                    if(root.cchatStoryTaskControl && root.cchatStoryTaskControl.owner(id(entity)))return;
                    var mode = adapter('mode'), adventure = mode && mode.getStatus ? mode.getStatus(entity, host.server && host.server()) : null;
                    if (adventure && (adventure.mode === 'ADVENTURE' || adventure.adventureActive)) {
                        // A manual/exhaustion return owns the actor until its
                        // teleport and cleanup finish. Do not launch a second
                        // companion tick into the hand-off window.
                        if (adventure.returnRequested || returnRunFor(id(entity))) return;
                        start('reimu_adventure_tick', entity, { synchronous: true });
                        return;
                    }
                    // Clear a stale bedtime seat before polling new work. The
                    // old waiting tag otherwise makes meal admission report
                    // BODY_BUSY even though no daily run owns the actor.
                    var daily = adapter('daily');
                    if (daily && daily.recoverOrphanedRest) {
                        var recoveredRest = daily.recoverOrphanedRest(entity, host.server && host.server());
                        if (recoveredRest && recoveredRest.success === false) return;
                    }
                    var feed = adapter('feed'), request = feed && feed.poll ? feed.poll(entity, host.now()) : null;
                    if (request) {
                        var accepted = feed.request ? feed.request(entity, request.flow, request.payload) : start(request.flow, entity, { payload: request.payload });
                        if ((!accepted || !accepted.success) && !(accepted && accepted.automatic_blocked)) error(request.flow, entity, accepted && (accepted.reason || accepted.message) || 'FEED_REQUEST_REJECTED');
                    }
                    var promise = adapter('promise'), currentPromise = records[active[id(entity)]];
                    if (promise && graphs.source_promise && (!currentPromise || currentPromise.source !== 'source_promise') && promise.available(entity)) start('source_promise', entity);
                    if (!daily) return;
                    var current = records[active[id(entity)]];
                    if (current && !current.cleaned && current.priority >= 90) return;
                    // An existing stroll is owned by this module; availability may
                    // otherwise report its own navigation as an external conflict.
                    if (!(current && current.source === 'source_daily_stroll') && !daily.available(entity)) return;
                    var selected = ['source_daily_chore', 'source_daily_rest'].find(function (source) {
                        return graphs[source] && inWindow(graphs[source], entity) && !daily.mark(entity, source);
                    });
                    if (selected) {
                        if (!current || current.source !== selected) start(selected, entity);
                    } else if ((!current || current.cleaned) && graphs.source_daily_stroll && daily.strollReady(entity, host.now())) start('source_daily_stroll', entity);
                } catch (e) { error('world_tick', entity, e); }
            });
        }
        return {
            start: start, stop: stop, tick: tick, load: load,
            pause: function (reason) {
                paused = true;
                var results = Object.keys(records).filter(function (key) { return !records[key].cleaned; }).map(function (key) { return stop(key, reason || 'ENGINE_PAUSED'); });
                return { success: results.every(function (r) { return r.success; }), paused: true, reason: reason || 'ENGINE_PAUSED' };
            },
            resume: function () { if (disposed) return { success: false, reason: 'ENGINE_DISPOSED' }; paused = false; return { success: true, paused: false }; },
            reload: function () {
                if (!host.readGraphs) return error('graph_load', null, 'GRAPH_READER_UNAVAILABLE');
                try { return load(host.readGraphs()); } catch (e) { return error('graph_load', null, e); }
            },
            loadPublished: function (asset) { var document = publishedGraphs(asset); return document ? load(document) : { success: false, reason: 'NO_PUBLISHED_SOURCE_GRAPHS' }; },
            loaded: function () { return !disposed && Object.keys(graphs).length > 0; },
            list: function () { reap(); return Object.keys(records).map(function (key) { return runtime.get(key) || records[key].snapshot; }).filter(Boolean); },
            owns: function (actorUuid, runId, source) {
                var record = records[runId];
                if (!record || record.cleaned || record.actor !== String(actorUuid)) return false;
                if (source === 'adventure' && !/^reimu_adventure_(start|tick|stop|exhausted|dimension)$/.test(record.source)) return false;
                if (source && source !== 'adventure' && record.source !== sourceKey(source)) return false;
                return running(runtime.get(runId));
            },
            returning: function (entity) { return !!entity && !!returnRunFor(id(entity)); },
            graph: function (source) { return graphs[sourceKey(source)] || null; },
            dispatch: function (source, context) { return start(source, context.entity, { context: context, synchronous: true }); },
            status: function (source, entity) {
                if (!source) return { loaded: !disposed && Object.keys(graphs).length > 0, paused: paused, generation: generation, publication: Object.assign({}, publication), reload_count: loadCount, graphs: Object.keys(graphs) };
                reap(); var key = sourceKey(source), actor = entity ? id(entity) : '';
                var found = Object.keys(records).map(function (runId) { return records[runId]; }).filter(function (r) { return r.source === key && r.actor === actor; });
                var record = found.length ? found[found.length - 1] : null;
                return { generation: generation, loaded: !!graphs[key], run: record ? runtime.get(record.runId) || record.snapshot : null, error: errors[key + ':' + actor] || null, automatic_block: automaticBlocks[key + ':' + actor] || null };
            },
            diagnostics: function () { return { generation: generation, publication: Object.assign({}, publication), paused: paused, reload_count: loadCount, graphs: Object.keys(graphs), errors: Object.keys(errors).map(function (key) { return errors[key]; }), automatic_blocks: Object.keys(automaticBlocks).map(function (key) { return automaticBlocks[key]; }) }; },
            dispose: function (reason) {
                Object.keys(records).forEach(function (key) { if (!records[key].cleaned) stop(key, reason || 'ENGINE_UNLOADED'); });
                disposed = true;
            }
        };
    }
    root.createReimuEngine = createReimuEngine;
    root.cchatReimuPublishedGraphs = publishedGraphs;
    if (typeof ServerEvents === 'undefined') return;
    // /reload rebuilds server scripts without another ServerEvents.loaded.
    // Retire the old controller and initialize this script instance on its first tick.
    if (root.cchatReimuEngine && root.cchatReimuEngine.dispose) root.cchatReimuEngine.dispose('SCRIPT_RELOAD');
    var currentServer = null, controller = null, serialized = null;
    var path = 'kubejs/exported/cchat_reimu_engine_graphs.json';
    var publishedPath = 'kubejs/exported/cchat_reimu_routine_asset.json';
    function readGraphs(runtime) { return publishedGraphs(runtime.readJson(publishedPath)) || runtime.readJson(path); }
    function report(result) { console.error('[cchat-reimu-engine] ' + JSON.stringify(result)); }
    function bootstrap(server) {
        currentServer = server;
        var runtime = root.cchatDirectorRuntime;
        if (!runtime) throw new Error('DIRECTOR_RUNTIME_UNAVAILABLE');
        if (controller) controller.dispose('SCRIPT_RELOAD');
        var cachedEntities = [], lastScan = -40;
        controller = createReimuEngine(runtime, {
            now: function () { return Number(currentServer.getTickCount ? currentServer.getTickCount() : currentServer.tickCount); },
            server: function () { return currentServer; },
            readGraphs: function () { var document = readGraphs(runtime); serialized = JSON.stringify(document); return document; },
            dayTime: function (entity) { return Number(typeof entity.level.dayTime === 'function' ? entity.level.dayTime() : entity.level.dayTime); },
            adapter: function (name) { return name === 'daily' ? root.cchatReimuDailyEngine : name === 'feed' ? root.cchatReimuFeedEngine : name === 'promise' ? root.cchatReimuPromiseEngine : root.reimuMode; },
            error: report,
            entities: function () {
                var tick = Number(currentServer.getTickCount ? currentServer.getTickCount() : currentServer.tickCount);
                if (tick - lastScan >= 40 || !cachedEntities.length) {
                    lastScan = tick; cachedEntities = [];
                    for (var level of currentServer.getAllLevels()) for (var entity of level.getEntities()) {
                        if (String(entity.type) === 'youkaishomecoming:shrine_maiden') cachedEntities.push(entity);
                    }
                }
                cachedEntities = cachedEntities.map(function (entity) { return runtime.find ? runtime.find(String(entity.uuid)) || entity : entity; });
                return cachedEntities.filter(function (entity) { return (!entity.isAlive || entity.isAlive()) && (!entity.isRemoved || !entity.isRemoved()); });
            }
        });
        root.cchatReimuEngine = controller;
        root.cchatEngineEvents = { dispatch: controller.dispatch };
        controller.reload();
    }
    ServerEvents.loaded(function (event) { try { bootstrap(event.server); } catch (e) { report({ source_id: 'bootstrap', reason: String(e) }); } });
    ServerEvents.tick(function (event) {
        currentServer = event.server;
        try {
            if (!controller) bootstrap(currentServer);
            // Reload cadence is an I/O throttle, never a gameplay schedule.
            if (Number(currentServer.tickCount) % 20 === 0) {
                var document = readGraphs(root.cchatDirectorRuntime), next = JSON.stringify(document);
                if (next !== serialized) { serialized = next; controller.load(document); }
            }
            controller.tick();
        } catch (e) { report({ source_id: 'tick', reason: String(e) }); }
    });
    ServerEvents.unloaded(function () { if (controller) controller.dispose('CONTEXT_CLOSED'); currentServer = null; });
})(typeof global !== 'undefined' ? global : globalThis);
