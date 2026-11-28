// priority: 20
// SPDX-License-Identifier: AGPL-3.0-or-later
// Reusable singleton choreography. No actor, coordinate, dialogue or timetable defaults.
(function (root) {
    root = typeof global !== 'undefined' ? global : root;
    // Recover the Java-backed global left by older unload hooks.
    if (typeof root.get === 'function' && root.get('cchatSingletonTransit') === null) delete root.cchatSingletonTransit;
    function create(host) {
        var jobs = host.read() || {};
        function save() { host.write(jobs); }
        function terminal(job) { return job.state === 'DONE' || job.state === 'CANCELLED'; }
        function schedule(ref) {
            var entries = host.schedules(ref.source_id);
            var matches = entries.filter(function (entry) { return entry.id === ref.schedule_id; });
            if (matches.length !== 1) throw new Error('SCHEDULE_UNAVAILABLE:' + ref.schedule_id);
            var s = matches[0].schedule;
            if (!s || s.is_active !== true || !Number.isInteger(s.start_tick) || !Number.isInteger(s.end_tick)
                || s.start_tick < 0 || s.end_tick > 24000 || s.start_tick >= s.end_tick) throw new Error('SCHEDULE_INVALID');
            return s;
        }
        function window(job) {
            var after = schedule(job.after), back = schedule(job.back);
            if (after.end_tick >= back.start_tick) throw new Error('NO_FREE_INTERVAL');
            return { start: after.end_tick, end: back.start_tick };
        }
        function mark(job, state, reason) { job.state = state; job.reason = reason || ''; save(); }
        function stop(job) { if (job.navigation_id) host.stop(job.actor_uuid, job.navigation_id); job.navigation_id = null; }
        function cancel(job, reason) { stop(job); mark(job, 'CANCELLED', reason); }
        function navigationFailure(job, fallback) {
            var result = host.navigationResult && host.navigationResult(job.navigation_id);
            // Java clears the active handle before END_SERVER_TICK dispatches the
            // terminal callback. Give that callback one server tick to arrive.
            if (!result && host.navigationResult && host.tick() - job.started_tick < job.timeout_ticks) {
                if (job.navigation_ended_tick == null) { job.navigation_ended_tick = host.tick(); return; }
                if (host.tick() <= job.navigation_ended_tick) return;
            }
            if (!result && host.tick() - job.started_tick >= job.timeout_ticks) result = 'TIMEOUT';
            job.navigation_result = result || 'UNKNOWN';
            if (host.position) job.last_position = host.position(job.actor_uuid);
            job.failed_tick = host.tick();
            cancel(job, result ? fallback + ':' + result : fallback);
        }
        function startNavigation(job, point, state) {
            var result = host.go(job.actor_uuid, point, job);
            if (!result.success) { job.reason = result.reason; job.next_retry_tick = host.tick() + job.retry_ticks; save(); return false; }
            job.navigation_id = result.id; job.started_tick = host.tick();
            delete job.navigation_ended_tick;
            mark(job, state); return true;
        }
        function begin(config) {
            var job = JSON.parse(JSON.stringify(config));
            if (!job.actor_uuid || !job.journey_id || !job.region_id || !job.exit || !job.entry || !job.after || !job.back
                || !(job.speed > 0) || !(job.arrival_radius > 0) || !Number.isInteger(job.timeout_ticks) || job.timeout_ticks <= 0
                || !Number.isInteger(job.retry_ticks) || job.retry_ticks <= 0)
                throw new Error('TRANSIT_CONFIG_REQUIRED');
            [job.exit, job.entry].forEach(function (point) {
                if (![point.x, point.y, point.z].every(Number.isFinite)) throw new Error('TRANSIT_POINT_INVALID');
            });
            window(job);
            var existing = jobs[job.actor_uuid];
            if (existing && (!terminal(existing) || existing.journey_id === job.journey_id)) return status(job.actor_uuid);
            if (host.presence(job.actor_uuid) !== 'PHYSICAL') throw new Error('RECOVER_EXISTING_JOURNEY_FIRST');
            host.validate(job);
            job.day = Math.floor(host.dayTime(job) / 24000);
            job.state = 'WAITING'; job.reason = ''; job.navigation_id = null;
            jobs[job.actor_uuid] = job;
            try { save(); } catch (failure) {
                if (existing) jobs[job.actor_uuid] = existing; else delete jobs[job.actor_uuid];
                throw failure;
            }
            return status(job.actor_uuid);
        }
        function status(id) { return jobs[id] ? JSON.parse(JSON.stringify(jobs[id])) : null; }
        // KubeJS Rhino does not initialize block-scoped function declarations.
        // Keep recursive comparison in the controller's function scope.
        function same(value, expected) {
            return expected && typeof expected === 'object'
                ? value && Object.keys(expected).every(function (key) { return same(value[key], expected[key]); })
                : value === expected;
        }
        function action(params, bindings) {
            var actor = params.actor_uuid || bindings && bindings.actor_uuid;
            if (!actor) return { success: false, reason: 'ACTOR_UUID_REQUIRED' };
            var job = status(actor);
            if (params.type === 'singleton_transit_begin') {
                var config = { actor_uuid: actor, journey_id: params.journey_id, region_id: params.region_id,
                    after: { source_id: params.after_source_id, schedule_id: params.after_schedule_id },
                    back: { source_id: params.back_source_id, schedule_id: params.back_schedule_id },
                    exit: { x: params.exit_x, y: params.exit_y, z: params.exit_z },
                    entry: { x: params.entry_x, y: params.entry_y, z: params.entry_z },
                    speed: params.speed, arrival_radius: params.arrival_radius,
                    timeout_ticks: params.timeout_ticks, retry_ticks: params.retry_ticks };
                if (job && job.journey_id === config.journey_id) {
                    var original = {};
                    Object.keys(config).forEach(function (key) { original[key] = job[key]; });
                    if (!same(original, config)) return { success: false, reason: 'JOURNEY_CONFIG_CONFLICT' };
                } else if (job && !terminal(job)) return { success: false, reason: 'JOURNEY_CONFLICT' };
                job = begin(config);
                if (job.state === 'CANCELLED') return { success: false, reason: 'JOURNEY_CANCELLED' + (job.reason ? ':' + job.reason : ''), state: job.state, journey_id: job.journey_id };
                if (job.state === 'DONE') return { success: true, reason: 'ALREADY_RETURNED', state: job.state, journey_id: job.journey_id };
                return { success: true, reason: 'JOURNEY_REGISTERED', state: job.state, journey_id: job.journey_id };
            }
            if (!job || job.journey_id !== params.journey_id) return { success: false, reason: 'JOURNEY_NOT_FOUND' };
            if (params.type === 'singleton_transit_check') return {
                success: job.state === params.expected_state,
                reason: job.state === params.expected_state ? 'TRANSIT_STATE_MATCH' : 'TRANSIT_STATE_MISMATCH:' + job.state + (job.reason ? ':' + job.reason : ''), state: job.state
            };
            if (params.type !== 'singleton_transit_return') return { success: false, reason: 'UNKNOWN_PRESENCE_ACTION' };
            if (job.state === 'CANCELLED') return { success: false, reason: 'JOURNEY_CANCELLED' + (job.reason ? ':' + job.reason : '') };
            if (job.state !== 'DONE') {
                var previous = jobs[actor].force_return;
                jobs[actor].force_return = true;
                try { save(); } catch (failure) {
                    if (previous === undefined) delete jobs[actor].force_return; else jobs[actor].force_return = previous;
                    throw failure;
                }
            }
            return { success: true, reason: job.state === 'DONE' ? 'ALREADY_RETURNED' : 'RETURN_REQUESTED', state: job.state };
        }
        function advance(job) {
            var presence = host.presence(job.actor_uuid);
            var authoritativeJourney = host.journey ? host.journey(job.actor_uuid) : null;
            if ((presence === 'VIRTUAL' || presence === 'RETURNING') && authoritativeJourney != null
                && authoritativeJourney !== job.journey_id) {
                stop(job); job.reason = 'JOURNEY_AUTHORITY_MISMATCH'; save(); return;
            }
            // Java journal owns the physical handoff; script state may lag after a crash.
            if (presence === 'VIRTUAL' && job.state !== 'VIRTUAL') mark(job, 'VIRTUAL');
            if (presence === 'RETURNING' && job.state !== 'RESTORING') mark(job, 'RESTORING');
            if (presence === 'PHYSICAL' && (['VIRTUAL', 'RESTORING'].indexOf(job.state) >= 0
                || authoritativeJourney === job.journey_id && ['WAITING', 'DEPARTING'].indexOf(job.state) >= 0)) mark(job, 'ARRIVING');
            if (terminal(job)) return;
            if (job.next_retry_tick && host.tick() < job.next_retry_tick) return;
            var dayTime = host.dayTime(job), day = Math.floor(dayTime / 24000), time = ((dayTime % 24000) + 24000) % 24000;
            var interval;
            try { interval = window(job); }
            catch (error) {
                // Schedule failure must not destroy the only return record.
                if (presence === 'PHYSICAL' && job.state === 'DEPARTING') cancel(job, String(error.message));
                else if (job.force_return || job.state === 'RESTORING') interval = { start: 0, end: 0 };
                else { job.reason = String(error.message); save(); }
                if (!interval) return;
            }
            var due = day !== job.day || time >= interval.end || job.force_return === true;
            if (job.state === 'WAITING') {
                if (due) return cancel(job, 'DEPARTURE_WINDOW_MISSED');
                if (time < interval.start || host.busy(job)) return;
                if (host.prepare && host.prepare(job) === false) return;
                startNavigation(job, job.exit, 'DEPARTING');
            } else if (job.state === 'DEPARTING') {
                if (due || host.preempted(job)) return cancel(job, due ? 'RETURN_DUE' : 'HIGH_PRIORITY_OCCUPANCY');
                if (!host.loaded(job.actor_uuid)) { stop(job); mark(job, 'WAITING', 'BODY_UNLOADED'); return; }
                if (host.outside(job)) {
                    stop(job);
                    var departed = host.virtualize(job);
                    if (departed.success) mark(job, 'VIRTUAL');
                    else cancel(job, departed.reason);
                } else if (host.tick() - job.started_tick >= job.timeout_ticks || !host.navigating(job)) navigationFailure(job, 'DEPARTURE_NAVIGATION_FAILED');
            } else if (job.state === 'VIRTUAL' || job.state === 'RESTORING') {
                if (!due && job.state === 'VIRTUAL') return;
                var returned = host.materialize(job);
                if (!returned.success) { job.reason = returned.reason; job.next_retry_tick = host.tick() + job.retry_ticks; save(); return; }
                // Persist the next state before starting a new transient navigation owner.
                job.navigation_id = null; mark(job, 'ARRIVING');
            } else if (job.state === 'ARRIVING') {
                if (!host.loaded(job.actor_uuid)) { job.reason = 'RETURN_BODY_UNLOADED'; save(); return; }
                if (host.inside(job)) { stop(job); mark(job, 'DONE'); return; }
                if (host.preempted(job)) { stop(job); job.reason = 'RETURN_PREEMPTED'; save(); return; }
                if (!job.navigation_id) { startNavigation(job, job.entry, 'ARRIVING'); return; }
                if (host.tick() - job.started_tick >= job.timeout_ticks || !host.navigating(job)) {
                    stop(job); job.reason = 'RETURN_PATH_BLOCKED'; save();
                }
            }
        }
        function tick() { Object.keys(jobs).forEach(function (id) {
            try { advance(jobs[id]); } catch (e) { jobs[id].reason = String(e.message || e); save(); }
        }); }
        // Navigation leases do not survive script reload. Reconcile ownership without deleting journals.
        Object.keys(jobs).forEach(function (id) {
            var job = jobs[id];
            stop(job);
            job.next_retry_tick = 0;
            if (job.state === 'DEPARTING') job.state = 'WAITING';
        });
        return { begin: begin, tick: tick, status: status, action: action,
            holds: function (id) { var job = jobs[id]; return !!job && ['DEPARTING', 'VIRTUAL', 'RESTORING', 'ARRIVING'].indexOf(job.state) >= 0; },
            returnNow: function (id) { if (!jobs[id]) return false; jobs[id].force_return = true; save(); return true; }
        };
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
    if (typeof ServerEvents === 'undefined') return;
    var api = typeof CreatureChatEvents !== 'undefined' ? CreatureChatEvents : null, controller = null, server = null;
    var globals = typeof global !== 'undefined' ? global : root;
    function entity(id) { return api.getLoadedPresenceEntity(id); }
    function ok(result) { return { success: result.isSuccess(), reason: String(result.getMessage()), id: result.getPayload() == null ? null : String(result.getPayload()) }; }
    function region(job) { var r = api.getPlaceForAuthoring(job.region_id); if (!r || !r.isRegion() || !r.hasValidGeometry()) throw new Error('REGION_UNAVAILABLE'); return r; }
    function contains(job) {
        var relation = Number(api.getNpcRegionRelation(job.actor_uuid, job.region_id));
        return relation === 0 ? null : relation > 0;
    }
    function occupied(job, ownNavigation) {
        var mob = entity(job.actor_uuid);
        if (!mob) return true;
        if (globals.cchatStoryTaskLeases && globals.cchatStoryTaskLeases[job.actor_uuid]) return true;
        if (globals.reimuFeedQuest && globals.reimuFeedQuest.isBusy(job.actor_uuid)) return true;
        if (globals.cchatHybridTalk && (typeof globals.cchatHybridTalk.isBusy !== 'function' || globals.cchatHybridTalk.isBusy(job.actor_uuid))) return true;
        if (mob.getTarget() || mob.tags.contains('cchat_reimu_adventure') || mob.tags.contains('cchat_waiting')
            || mob.tags.contains('cchat_reimu_cooking') || mob.tags.contains('cchat_seating_nav')
            || String(mob.persistentData.getString('cchat_reimu_outer_mode')) === 'ADVENTURE') return true;
        if (api.isScriptedConversationBusy(job.actor_uuid)) return true;
        var rt = globals.cchatDirectorRuntime;
        var runs = rt ? rt.list().filter(function (run) { return run.actor_uuid === job.actor_uuid && (run.status === 'running' || run.status === 'paused'); }) : [];
        var ambient = runs.length === 1 && runs[0].source_migration && runs[0].source_migration.id === 'source_daily_stroll';
        if (runs.length && !ambient) return true;
        var active = api.getActiveNavigationId(job.actor_uuid);
        return !!active && (!ownNavigation || String(active) !== job.navigation_id) && !ambient;
    }
    function init() {
        controller = create({
            read: function () { return JSON.parse(String(api.readNpcTransitIntents())); },
            write: function (jobs) { if (!api.writeNpcTransitIntents(JSON.stringify(jobs))) throw new Error('TRANSIT_INTENT_WRITE_FAILED'); },
            schedules: function (source) { var engine = globals.cchatReimuEngine || root.cchatReimuEngine; return engine && engine.schedules ? engine.schedules(source) : []; },
            dayTime: function (job) { return Number(api.getNpcRegionDayTime(job.region_id)); },
            tick: function () { var tick = Number(server.getTickCount ? server.getTickCount() : server.tickCount); if (!Number.isFinite(tick)) throw new Error('SERVER_TICK_UNAVAILABLE'); return tick; },
            validate: function (job) { var r = region(job), mob = entity(job.actor_uuid); if (!mob || String(mob.level.dimension) !== String(r.dimension()) || contains(job) !== true) throw new Error('ACTOR_REGION_MISMATCH'); },
            loaded: function (id) { return !!entity(id); },
            presence: function (id) { return String(api.getNpcPresence(id)); },
            journey: function (id) { return String(api.getNpcPresenceJourney(id)); },
            busy: function (job) { return occupied(job, false); }, preempted: function (job) { return occupied(job, true); },
            prepare: function (job) {
                var rt = globals.cchatDirectorRuntime, engine = globals.cchatReimuEngine;
                if (rt && engine) rt.list().filter(function (run) { return run.actor_uuid === job.actor_uuid
                    && (run.status === 'running' || run.status === 'paused') && run.source_migration
                    && run.source_migration.id === 'source_daily_stroll'; }).forEach(function (run) { engine.stop(run.id, 'SINGLETON_DEPARTURE'); });
                return !occupied(job, false);
            },
            outside: function (job) { return contains(job) === false; }, inside: function (job) { return contains(job) === true; },
            go: function (id, point, job) { return ok(api.gotoPosition(id, point.x, point.y, point.z, job.speed, job.arrival_radius, job.timeout_ticks)); },
            stop: function (id, navigationId) { api['stopGoto(java.lang.String,java.lang.String)'](String(id), String(navigationId)); },
            navigating: function (job) { var active = api.getActiveNavigationId(job.actor_uuid); return active && String(active) === job.navigation_id; },
            navigationResult: function (id) {
                var rt = globals.cchatDirectorRuntime, actionHost = rt && rt.sceneActionHost && rt.sceneActionHost(false);
                return actionHost && actionHost.navigationResult ? actionHost.navigationResult(id) : null;
            },
            position: function (id) {
                var mob = entity(id);
                return mob ? { x: Number(mob.x), y: Number(mob.y), z: Number(mob.z), dimension: String(mob.level.dimension) } : null;
            },
            virtualize: function (job) { return ok(api.virtualizeNpc(job.actor_uuid, job.region_id, job.journey_id)); },
            materialize: function (job) { return ok(api.materializeNpc(job.actor_uuid, job.journey_id, job.exit.x, job.exit.y, job.exit.z)); }
        });
        globals.cchatSingletonTransit = controller;
        root.cchatSingletonTransit = controller;
    }
    ServerEvents.tick(function (event) {
        server = event.server;
        if (!api) { try { api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (unavailable) { return; } }
        if (!controller) init();
        controller.tick();
    });
    ServerEvents.unloaded(function () { controller = null; server = null; delete globals.cchatSingletonTransit; });
})(typeof global !== 'undefined' ? global : globalThis);
