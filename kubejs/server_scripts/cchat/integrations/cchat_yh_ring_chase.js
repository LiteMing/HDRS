// priority: 95
// SPDX-License-Identifier: AGPL-3.0-or-later
// Engine-owned transport, not another scheduler. YH owns flight, collision,
// spell movement overrides and chunk leases. No character IDs or map content.
(function (root) {
    var definition = root.cchatActionDefinitions.yh_ring_chase;
    var UUID, Config, Stg, available = false;
    try {
        UUID = Java.loadClass('java.util.UUID');
        Config = Java.loadClass('dev.xkmc.youkaishomecoming.init.data.YHModConfig');
        Stg = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgApi');
        available = typeof YHFlight !== 'undefined' && Number(YHFlight.getApiVersion()) === 2
            && typeof YHFlight.activate === 'function' && typeof YHFlight.deactivate === 'function'
            && typeof YHFlight.getStatusJson === 'function' && typeof Stg.getOpponentIds === 'function'
            && typeof YHCompanion !== 'undefined' && typeof YHCompanion.isActive === 'function';
    } catch (missingIntegration) { available = false; }
    function status(actor) { return JSON.parse(String(YHFlight.getStatusJson(actor))); }
    function owned(receipt, owner) { return receipt.mode === 'ROUTE' && receipt.owner === owner; }
    function dimension(entity) { return String(entity.level.dimension); }
    function inSession(player, actorId) {
        var ids = Stg.getOpponentIds(player);
        // NativeJavaList.slice() is not supported by the installed Rhino.
        for (var id of ids) if (String(id) === actorId) return true;
        return false;
    }
    function settings(params) {
        var c = Config.COMMON, maximum = Number(c.flightCombatMaxSpeed.get());
        var result = {
            cruise_speed: Math.min(Number(c.flightCruiseSpeed.get()), Number(c.flightMaxSpeed.get()), maximum),
            max_speed: maximum, max_acceleration: Number(c.flightCombatMaxAcceleration.get()),
            look_ahead: Number(c.flightLookAhead.get()), arrival_radius: Number(c.flightArrivalRadius.get()),
            target_distance: Number(c.flightCombatTargetDistance.get()),
            distance_speed_factor: Number(c.flightCombatDistanceSpeedFactor.get()), facing: params.facing
        };
        Object.keys(result).forEach(function (key) { if (params[key] != null) result[key] = params[key]; });
        definition.parameters.forEach(function (field) { if (result[field.id] !== undefined) root.CchatCapabilityContract.checkValue(field, result[field.id]); });
        if (result.cruise_speed > result.max_speed) throw Error('CRUISE_EXCEEDS_MAX_SPEED');
        return result;
    }
    function result(ctx, state, reason) {
        ctx.result = { reason: reason || '', owner: ctx.executionId, entry_waypoint: state.entry + 1,
            joining_route: state.joining, battle_started: state.battleStarted,
            completed_waypoints: state.completed, completed_laps: Math.floor(state.completed / state.points.length),
            route_submissions: state.submissions, settings: state.settings, flight: state.receipt };
        if (state.segment) {
            delete ctx.result.completed_laps;
            ctx.result.destination = state.points[0];
            ctx.result.preview_waypoints = state.points.length - 1;
        }
    }
    function submit(ctx, params, state, actor) {
        var points = [], count = params.loop ? state.points.length * 2 + 2 : state.points.length;
        // The first distant start includes the entry itself. This prefix is
        // transit, not a completed ring edge; subsequent submissions have none.
        state.prefix = state.joining ? 1 : 0;
        if (state.prefix) points.push(state.points[state.anchor]);
        for (var i = 1; i <= count; i++) points.push(state.points[(state.anchor + i) % state.points.length]);
        if (state.segment) { points = state.points.slice(); state.prefix = 0; }
        state.queueCount = points.length;
        var route = Object.assign({ dimension: params.dimension, waypoints: points }, state.settings);
        // Same-owner activation continues from the actual native position/velocity.
        // Mark before calling: cleanup must also run if activate throws after taking control.
        state.actor = actor; state.attempted = true;
        if (!YHFlight.activate(actor, ctx.executionId, JSON.stringify(route))) throw Error('FLIGHT_ACTIVATION_REJECTED');
        state.submissions++; state.seen = 0; state.receipt = status(actor);
        if (!owned(state.receipt, ctx.executionId)) throw Error('FLIGHT_ACTIVATION_UNCONFIRMED');
    }
    var executor = {
        implemented: available,
        start: function (ctx, params, state) {
            if (!available) throw Error('YH_FLIGHT_API_REQUIRED');
            if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(params.dimension)) throw Error('INVALID_ROUTE_DIMENSION');
            var actor = ctx.entity(ctx.bindings.actor_uuid), player = root.cchatDirectorRuntime.server().getPlayerList().getPlayer(UUID.fromString(ctx.bindings.observer_uuid || ''));
            if (!player || !player.isAlive() || player.isSpectator()) throw Error('LIVING_PLAYER_REQUIRED');
            if (dimension(actor) !== params.dimension || dimension(player) !== params.dimension) throw Error('CHASE_DIMENSION_REQUIRED');
            if (!actor.isAlive() || actor.isRemoved() || actor.isBeaten()) throw Error('BOSS_NOT_AVAILABLE');
            var target = actor.getTarget();
            if (target && String(target.uuid) !== String(player.uuid)) throw Error('BOSS_TARGET_IS_OTHER_PLAYER');
            if (status(actor).mode === 'ROUTE') throw Error('FLIGHT_ROUTE_BUSY');
            if (YHCompanion.isActive(actor)) throw Error('COMPANION_FLIGHT_BUSY');
            state.points = root.CchatCapabilityContract.parseWaypoints(params.waypoints);
            state.settings = settings(params);
            var best = Infinity, entry = 0;
            state.points.forEach(function (p, i) {
                var d = Math.pow(actor.x-p.x,2) + Math.pow(actor.y-p.y,2) + Math.pow(actor.z-p.z,2);
                if (d < best) { best = d; entry = i; }
                var q = state.points[i+1] || (state.segment ? null : state.points[0]);
                if (!q) return;
                var separation = Math.sqrt(Math.pow(p.x-q.x,2)+Math.pow(p.y-q.y,2)+Math.pow(p.z-q.z,2));
                if (separation <= 2*state.settings.arrival_radius) throw Error('CHECKPOINT_ARRIVAL_SPHERES_OVERLAP:' + (i+1));
                if (params.loop && separation <= state.settings.look_ahead + state.settings.max_speed*state.settings.max_speed/(2*state.settings.max_acceleration))
                    throw Error('CHECKPOINTS_TOO_CLOSE_FOR_CONFIGURED_LOOKAHEAD:' + (i+1));
            });
            state.entry = state.segment ? 0 : entry; state.anchor = state.entry; state.seen = 0; state.completed = 0; state.submissions = 0;
            state.joining = !state.segment && Math.sqrt(best) > state.settings.arrival_radius;
            state.battleStarted = false; state.receipt = status(actor);
            // Validate the complete request and native ownership before starting
            // combat. Reuse an existing exact-boss session without resetting it.
            // Do not set the player's permanent admin/forced-combat flag.
            var session = inSession(player, String(actor.uuid));
            // Segments in one FSM run share the battle lifecycle. A battle
            // ending during a waypoint event must not restart on the next leg.
            if (state.segment && ctx.shared.yhFlightSession && !session) throw Error('BATTLE_SESSION_ENDED');
            if (!session) {
                if (typeof actor.setTargetAndInitSession !== 'function') throw Error('YH_BATTLE_START_API_REQUIRED');
                actor.setTargetAndInitSession(player);
                if (!inSession(player, String(actor.uuid))) throw Error('BATTLE_START_REJECTED');
                state.battleStarted = true;
            }
            if (state.segment) ctx.shared.yhFlightSession = true;
            result(ctx, state);
            submit(ctx, params, state, actor); result(ctx, state);
            return { status: 'running' };
        },
        tick: function (ctx, params, state) {
            var actor = ctx.entity(ctx.bindings.actor_uuid), player = root.cchatDirectorRuntime.server().getPlayerList().getPlayer(UUID.fromString(ctx.bindings.observer_uuid));
            var reason = '';
            if (actor.isBeaten()) reason = 'BOSS_DEFEATED';
            else if (!player || !player.isAlive() || player.isSpectator()) reason = 'PLAYER_UNAVAILABLE';
            else if (dimension(actor) !== params.dimension || dimension(player) !== params.dimension) reason = 'DIMENSION_CHANGED';
            else if (!inSession(player, String(actor.uuid))) reason = 'BATTLE_SESSION_ENDED';
            else { var target = actor.getTarget(); if (target && String(target.uuid) !== String(player.uuid)) reason = 'TARGET_CHANGED'; }
            state.receipt = status(actor);
            if (reason) { result(ctx, state, reason); return { status: 'fallback', reason: reason }; }
            var completed = !params.loop && state.receipt.route_status === 'COMPLETED' && state.receipt.owner === ctx.executionId;
            if (!completed && !owned(state.receipt, ctx.executionId)) throw Error('FLIGHT_CONTROL_LOST:' + state.receipt.route_status);
            var reached = Number(state.receipt.reached_waypoints);
            if (!Number.isInteger(reached) || reached < state.seen || reached > state.queueCount) throw Error('INVALID_FLIGHT_CURSOR');
            if (state.segment && reached >= 1) {
                state.completed = 1; state.seen = reached; result(ctx, state, 'WAYPOINT_REACHED');
                return { status: 'success', reason: 'WAYPOINT_REACHED' };
            }
            // Exclude the initial joining leg from ring/lap accounting. Keep
            // the raw native cursor for monotonicity and spell-resume checks.
            var ringReached = Math.max(0, reached-state.prefix);
            state.completed += ringReached-Math.max(0, state.seen-state.prefix); state.seen = reached;
            if (reached >= state.prefix) state.joining = false;
            // A terminal receipt can survive handback; never continue from its old cursor.
            if (completed && !state.segment) {
                state.completed = state.points.length; result(ctx, state, 'ROUTE_COMPLETED');
                return { status: 'success', reason: 'ROUTE_COMPLETED' };
            }
            if (['COMPLETED','CANCELLED','DEFEATED','DIMENSION_CHANGED','INTERRUPTED','REMOVED'].indexOf(state.receipt.route_status) >= 0)
                throw Error('FLIGHT_TERMINATED:' + state.receipt.route_status);
            // Spells own the higher movement priority. Resume also checks an
            // unchanged cursor so crossing the renewal boundary while yielding is safe.
            if (params.loop && ringReached >= state.points.length && state.receipt.route_status !== 'YIELDING_SPELL') {
                state.anchor = (state.anchor+ringReached)%state.points.length;
                submit(ctx, params, state, actor);
            }
            result(ctx, state);
            return { status: 'running' };
        },
        cleanup: function (ctx, params, state, reason) {
            if (!state.attempted) return;
            // Retain the actual native handle acquired at activation. Removed
            // actors disappear from world UUID lookup, but YHFlight still accepts
            // their server-side handle and exposes remove()'s terminal receipt.
            // Never infer successful release merely from lookup absence.
            var actor = state.actor || ctx.entity(ctx.bindings.actor_uuid);
            if (!actor) throw Error('FLIGHT_RELEASE_ENTITY_UNAVAILABLE');
            var receipt = status(actor);
            if (owned(receipt, ctx.executionId)) YHFlight.deactivate(actor, ctx.executionId);
            state.receipt = status(actor);
            if (owned(state.receipt, ctx.executionId)) throw Error('FLIGHT_RELEASE_UNCONFIRMED');
            // Keep the final native receipt after stop. Shared context remains
            // readable during cleanup; ctx.result's setter only accepts live execution.
            if (ctx.shared.result) { ctx.shared.result.flight = state.receipt; ctx.shared.result.termination_reason = reason; }
        }
    };
    root.cchatCapabilities.register(definition, executor);
    root.cchatCapabilities.register(root.cchatActionDefinitions.yh_flight_segment, {
        implemented: available,
        start: function (ctx, params, state) { state.segment = true; return executor.start(ctx, params, state); },
        tick: executor.tick,
        cleanup: executor.cleanup
    });
    if (available) root.cchatActorControl.register('yh_ring_chase', {
        supports: function (entity) { return !!entity; },
        admission: function (entity, request) {
            var stage = request.asset && request.asset.stages[request.entry];
            return { allow_combat: !!(stage && stage.action && [definition.id, 'yh_flight_segment'].indexOf(stage.action.type) >= 0
                && request.bindings && String(request.bindings.actor_uuid) === String(entity.uuid)) };
        }
    });
})(global);
