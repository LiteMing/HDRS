// priority: 88
// SPDX-License-Identifier: AGPL-3.0-or-later
// World-bound mounting adapter for reusable FSM assets. No role-specific logic.
(function () {
    var previous = global.cchatSchedules;
    if (previous) previous.dispose('SCRIPT_RELOAD');
    var mounts = {}, definitions = {}, context = '', errors = [];
    function rt() { return global.cchatDirectorRuntime; }
    function storage() { return rt().worldId() + '/cchat-schedules.json'; }
    function write() { rt().writeJson(storage(), { schema_version: 1, mounts: Object.keys(definitions).map(function (key) { return definitions[key]; }) }); }
    function check(definition) {
        if (!definition || !definition.asset || !definition.bindings || !definition.asset.actor || !definition.asset.lifecycle) throw new Error('INVALID_SCHEDULE_ASSET');
        var stage = definition.asset.stages && definition.asset.stages[definition.entry], sch = stage && stage.schedule;
        if (definition.trigger !== undefined && ['schedule', 'condition'].indexOf(definition.trigger) < 0) throw new Error('INVALID_MOUNT_TRIGGER');
        if (definition.trigger === 'condition') {
            if (!definition.asset.lifecycle.entry_condition) throw new Error('CONDITION_MOUNT_REQUIRES_ENTRY');
        } else if (!sch || !sch.is_active || !Number.isInteger(sch.start_tick) || !Number.isInteger(sch.end_tick) || sch.start_tick < 0 || sch.end_tick > 24000 || sch.start_tick >= sch.end_tick) throw new Error('INVALID_SCHEDULE_WINDOW');
        rt().validate(definition.asset, definition.entry);
        if (!/^[A-Za-z0-9_]+$/.test(definition.asset.assetId || '') || !definition.bindings.actor_uuid) throw new Error('INVALID_SCHEDULE_IDENTITY');
        return definition.asset.assetId + ':' + definition.bindings.actor_uuid;
    }
    function mount(definition) {
        if (definition.trigger === 'condition') {
            var conditionEngine = global.createCchatConditionEngine(rt(), {
                name: definition.name, priority: definition.priority,
                bindings: function (asset) {
                    var actor = rt().find(definition.bindings.actor_uuid);
                    if (!actor || !actor.isAlive() || String(actor.type) !== asset.actor.entity_id) throw new Error('SCHEDULE_ACTOR_UNAVAILABLE');
                    return Object.assign({}, definition.bindings, { dimension: String(actor.level.dimension) });
                },
                onAdmitted: function (runId) { if (global.cchatActionTests && global.cchatActionTests.trackRun) global.cchatActionTests.trackRun(runId); }
            });
            conditionEngine.load(definition.asset); return conditionEngine;
        }
        var engine = global.createCchatScheduleEngine(rt(), {
            didRun: function (day, entry) { return definition.last_day === day && (definition.admitted_entries || []).indexOf(entry) >= 0; },
            onAdmitted: function (day, entry, runId) {
                var previousDay = definition.last_day, previousEntries = definition.admitted_entries;
                definition.admitted_entries = definition.last_day === day ? (definition.admitted_entries || []).concat([entry]) : [entry];
                definition.last_day = day;
                try { write(); } catch (error) { definition.last_day = previousDay; definition.admitted_entries = previousEntries; throw error; }
                if (global.cchatActionTests && global.cchatActionTests.trackRun) global.cchatActionTests.trackRun(runId);
            },
            bindings: function (asset, ignoredObserver, entry) {
                var actor = rt().find(definition.bindings.actor_uuid);
                if (!actor || !actor.isAlive() || String(actor.type) !== asset.actor.entity_id) throw new Error('SCHEDULE_ACTOR_UNAVAILABLE');
                var observer = rt().find(definition.bindings.observer_uuid);
                var observerAvailable = observer && observer.isAlive() && String(observer.level.dimension) === String(actor.level.dimension);
                if (!observerAvailable && rt().inspectResources(asset, entry || asset.entry).observer_required) throw new Error('SCHEDULE_OBSERVER_UNAVAILABLE');
                return Object.assign({}, definition.bindings, { observer_uuid: observerAvailable ? rt().entityId(observer) : null, dimension: String(actor.level.dimension) });
            }
        });
        engine.load(definition.asset);
        return engine;
    }
    function initialize() {
        if (context === rt().contextId) return;
        Object.keys(mounts).forEach(function (id) { mounts[id].dispose(); });
        mounts = {}; definitions = {}; errors = []; context = rt().contextId;
        var saved = rt().readJson(storage());
        if (!saved || saved.schema_version !== 1 || !Array.isArray(saved.mounts)) return;
        saved.mounts.slice(0, 16).forEach(function (definition) {
            try { var id = check(definition); definitions[id] = definition; if (definition.enabled) mounts[id] = mount(definition); }
            catch (error) { errors.push(String(error.message || error)); }
        });
    }
    var api = {
        shouldDeferSource: function (actorUuid, sourceId, localTime) {
            initialize(); return Object.keys(definitions).some(function (id) {
                var d = definitions[id], schedule = d.asset.stages[d.entry].schedule;
                return d.enabled && !(rt().deployments && rt().deployments.blocked('fsm', rt().deployments.graphId(d.asset, d.entry))) && d.trigger !== 'condition' && d.bindings.actor_uuid === actorUuid && d.asset.source_migration && d.asset.source_migration.id === sourceId && localTime >= schedule.start_tick && localTime < schedule.end_tick;
            });
        },
        enable: function (payload) {
            initialize();
            if (rt().deployments) rt().deployments.assertAsset(payload.asset, payload.entry);
            var definition = JSON.parse(JSON.stringify({ asset: payload.asset, entry: payload.entry, bindings: payload.bindings, name: payload.label || payload.asset.assetId, trigger: payload.trigger || 'schedule', priority: payload.priority, enabled: true }));
            definition.asset.entry = definition.entry;
            var id = check(definition);
            if (!definitions[id] && Object.keys(definitions).length >= 16) throw new Error('TOO_MANY_SCHEDULES');
            var engine = mount(definition);
            // Persist configuration before replacing the active instance.
            var prior = definitions[id]; definitions[id] = definition;
            if (prior) { definition.last_day = prior.last_day; definition.admitted_entries = prior.admitted_entries; }
            try { write(); } catch (error) { if (prior) definitions[id] = prior; else delete definitions[id]; throw error; }
            if (mounts[id]) mounts[id].dispose(); mounts[id] = engine;
            return id;
        },
        disable: function (id) {
            initialize();
            if (!definitions[id]) throw new Error('UNKNOWN_SCHEDULE');
            if (mounts[id]) { mounts[id].halt('SCHEDULE_DISABLED'); delete mounts[id]; }
            definitions[id].enabled = false; write();
        },
        disableAll: function () {
            initialize();
            Object.keys(mounts).forEach(function (id) { mounts[id].halt('SCHEDULE_DISABLED'); });
            mounts = {}; Object.keys(definitions).forEach(function (id) { definitions[id].enabled = false; }); write();
        },
        list: function () {
            initialize(); return Object.keys(definitions).map(function (id) {
                var definition = definitions[id], state = mounts[id] && mounts[id].state();
                return { id: id, name: definition.name, actor_uuid: definition.bindings.actor_uuid, asset_id: definition.asset.assetId,
                    graph_id: rt().deployments ? rt().deployments.graphId(definition.asset, definition.entry) : definition.asset.trace_graph_id || definition.asset.assetId,
                    enabled: definition.enabled, trigger: definition.trigger || 'schedule', phase: state ? state.phase || '' : definition.enabled ? 'suspended' : 'disabled', condition: definition.asset.lifecycle.entry_condition,
                    schedule: definition.asset.stages[definition.entry].schedule, run_id: state ? state.run_id : null, error: mounts[id] ? mounts[id].lastError || '' : '' };
            });
        },
        errors: function () { return errors.slice(); },
        dispose: function () { Object.keys(mounts).forEach(function (id) { mounts[id].dispose(); }); mounts = {}; context = ''; }
    };
    global.cchatSchedules = api;
    var observedPublication = null;
    ServerEvents.tick(function (event) {
        if (event.server.tickCount % 2 !== 0 || !rt()) return;
        var publication = rt().publicationRevision ? rt().publicationRevision() : '';
        if (publication === observedPublication && event.server.tickCount % 20 !== 0) return;
        observedPublication = publication;
        initialize();
        Object.keys(definitions).forEach(function (id) {
            var d = definitions[id];
            if (d.enabled && rt().deployments && rt().deployments.withdrawn('fsm', rt().deployments.graphId(d.asset, d.entry))) api.disable(id);
            else if (d.enabled) {
                var blocked = rt().deployments && rt().deployments.disabled('fsm', rt().deployments.graphId(d.asset, d.entry));
                if (blocked && mounts[id]) { mounts[id].halt('DEPLOYMENT_DISABLED'); delete mounts[id]; }
                else if (!blocked && !mounts[id]) {
                    try { mounts[id] = mount(d); } catch (error) { errors.push(String(error.message || error)); }
                }
            }
        });
        Object.keys(mounts).forEach(function (id) {
            try {
                var uuid = definitions[id].bindings.actor_uuid;
                var blocked = global.cchatStoryTaskControl && global.cchatStoryTaskControl.owner(uuid) ? 'STORY_TASK_MODE_ACTIVE'
                    : global.cchatSingletonTransit && global.cchatSingletonTransit.holds(uuid) ? 'SINGLETON_TRANSIT_ACTIVE' : '';
                if (blocked) { mounts[id].yield(blocked); mounts[id].lastError = blocked; return; }
                mounts[id].tick(Number(rt().find(uuid).level.dayTime())); mounts[id].lastError = '';
            }
            catch (error) { mounts[id].lastError = String(error.message || error); }
        });
    });
    ServerEvents.unloaded(api.dispose);
})();
