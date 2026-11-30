// priority: 100
// SPDX-License-Identifier: AGPL-3.0-or-later
// The same graph runner serves published routines and the Web acceptance workspace.
(function () {
    function createRuntime(host, registryOverride) {
        var runs = {}, owners = {}, serial = 0, runSerial = 0;
        var registry = registryOverride || global.cchatCapabilities;
        if (!registry) throw new Error('Capability registry not loaded');
        var music = global.createCchatMusicContextBridge ? global.createCchatMusicContextBridge(host) : null;
        function sceneChildren(r) {
            var status = 'confirmed';
            (r.sceneChildren || []).forEach(function (id) {
                var child = host.sceneInvocation && host.sceneInvocation.get(id);
                if (!child || child.cleanup_status === 'unconfirmed') status = 'unconfirmed';
                else if (status !== 'unconfirmed' && (['running','paused','pausing','resuming','waiting_sync'].indexOf(child.status) >= 0 || child.cleanup_status !== 'confirmed')) status = 'pending';
            });
            return status;
        }
        function finishNative(r) {
            var children = sceneChildren(r);
            if (children !== 'confirmed') { r.nativeCleanupStatus = children; return; }
            if (host.nativeControl) { try { host.nativeControl.close(r.id); r.nativeCleanupStatus = 'confirmed'; r.nativeCleanupError = null; } catch (error) { r.nativeCleanupStatus = 'unconfirmed'; r.nativeCleanupError = String(error.message || error); } }
            else r.nativeCleanupStatus = 'confirmed';
        }
        function checkCondition(c) {
            global.CchatFsmContract.condition(c);
        }
        function readLifecycle(value) {
            if (value == null) return null;
            if (typeof value !== 'object' || Array.isArray(value) || !Number.isInteger(value.max_ticks)
                || value.max_ticks < 1 || value.max_ticks > 72000) throw new Error('Invalid lifecycle.max_ticks (integer: 1 .. 72000)');
            var lifecycle = { max_ticks: value.max_ticks };
            ['entry_condition', 'exit_condition'].forEach(function (key) {
                if (value[key] != null) {
                    checkCondition(value[key]);
                    lifecycle[key] = global.CchatFsmContract.condition(value[key]);
                }
            });
            return lifecycle;
        }
        // actions-2 retains graph boundaries inside a published role asset.
        // Resolve the selected graph before binding targets or reading lifecycle.
        function executionAsset(asset, graph) {
            var selected = Object.assign({}, asset, { runtimeVersion: 'actions-1', entry: graph.entry, stages: {}, transitions: [] });
            selected.trace_graph_id = Object.keys(asset.execution_graphs).find(function(id){return asset.execution_graphs[id]===graph;}) || null;
            delete selected.execution_graphs;
            delete selected.lifecycle;
            delete selected.source_migration;
            if (graph.source_migration) selected.source_migration = graph.source_migration;
            if (graph.behavior_mode) selected.behavior_mode = graph.behavior_mode;
            if (graph.lifecycle !== undefined) selected.lifecycle = graph.lifecycle;
            graph.stage_keys.forEach(function (key) { selected.stages[key] = asset.stages[key]; });
            selected.transitions = (asset.transitions || []).filter(function (edge) { return graph.stage_keys.indexOf(edge.from) >= 0; });
            return selected;
        }
        function graphForEntry(asset, entry) {
            var graphs = asset.execution_graphs || {};
            return Object.keys(graphs).map(function (id) { return graphs[id]; }).find(function (graph) { return graph.stage_keys.indexOf(entry) >= 0; });
        }
        function inspectResources(asset, entry) {
            if (asset.runtimeVersion === 'actions-2') asset = executionAsset(asset, graphForEntry(asset, entry));
            var result = { body: false, camera: false, actor_required: false, observer_required: false, target_body: false, dialogue: false, display: false, pure_camera: false };
            function inspectCondition(c) {
                if (c && c.type && c.type.indexOf('player_') === 0) result.observer_required = true;
            }
            function inspectAction(a) {
                if (!a) return;
                var installed = registry.get(a.type);
                var profile = installed ? global.CchatCapabilityContract.executionProfile(installed.descriptor) : {actor:'required',resources:['body']};
                profile.resources.forEach(function (resource) { result[resource] = true; });
                if (profile.actor === 'required') result.actor_required = true;
                var meta = installed && installed.descriptor.runtime || {};
                if (!installed || !installed.builtin || meta.contract === 'cchat_behavior' ||
                    ['talk_to_npc', 'npc_talk_focus', 'offer_navigation'].indexOf(a.type) >= 0 ||
                    a.search_origin === 'observer' || a.type === 'yh_flight_companion' && (!a.companion_ref || a.companion_ref === 'observer')) result.observer_required = true;
                if (a.type === 'talk_to_npc' || installed && !installed.builtin && installed.descriptor.uses_target) result.target_body = true;
                if (a.type === 'talk_to_npc' || a.type === 'npc_talk_focus') result.dialogue = true;
                if (a.guard || a.condition || a.until_condition) result.actor_required = true;
                [a.guard, a.condition, a.until_condition, a.leader_condition].forEach(inspectCondition);
            }
            Object.keys(asset.stages || {}).forEach(function (key) {
                var stage = asset.stages[key]; inspectAction(stage.action);
                if (stage.music_context && stage.music_context.enabled !== false) result.actor_required = true;
                (stage.on_enter || []).concat(stage.on_exit || []).forEach(inspectAction);
                (stage.hooks || []).forEach(function (hook) { result.actor_required = true; inspectCondition(hook.condition); (hook.effects || []).forEach(inspectAction); });
            });
            if (asset.lifecycle && (asset.lifecycle.entry_condition || asset.lifecycle.exit_condition)) result.actor_required = true;
            if (asset.lifecycle) [asset.lifecycle.entry_condition, asset.lifecycle.exit_condition].forEach(inspectCondition);
            result.pure_camera = result.camera && !result.body && !result.actor_required;
            return result;
        }
        function validate(asset, entry) {
            if (asset && asset.runtimeVersion === 'actions-2') {
                if (asset.schemaVersion !== '1.2.0' || !asset.stages || !asset.stages[entry] || !asset.execution_graphs || Array.isArray(asset.execution_graphs)) throw new Error('Invalid engine asset');
                (asset.transitions || []).forEach(function (edge) {
                    if (!edge || !asset.stages[edge.from] || !asset.stages[edge.to]) throw new Error('Dangling engine transition');
                });
                var covered = {};
                Object.keys(asset.execution_graphs).forEach(function (id) {
                    var graph = asset.execution_graphs[id];
                    if (!graph || !Array.isArray(graph.stage_keys) || graph.stage_keys.indexOf(graph.entry) < 0) throw new Error('Invalid execution graph');
                    graph.stage_keys.forEach(function (key) {
                        if (covered[key] || !asset.stages[key]) throw new Error('Invalid graph partition');
                        covered[key] = true;
                    });
                    validate(executionAsset(asset, graph), graph.entry);
                });
                if (Object.keys(covered).length !== Object.keys(asset.stages).length) throw new Error('Unowned engine stage');
                return;
            }
            if (!asset || asset.schemaVersion !== '1.2.0' || asset.runtimeVersion !== 'actions-1' || !asset.stages || !asset.stages[entry]) throw new Error('Missing or incompatible asset / entry');
            readLifecycle(asset.lifecycle);
            var keys = Object.keys(asset.stages);
            if (keys.length > 256) throw new Error('Too many stages');
            keys.forEach(function (key) {
                global.CchatFsmContract.schedulePolicy((asset.stages[key].schedule || {}).window_end_policy);
                global.CchatFsmContract.extensions(asset.stages[key], function (item) { return registry.normalize(item.action); }, keys);
                var a = asset.stages[key].action;
                if (!a) return;
                var capability = registry.get(a.type);
                if (!capability || !(registry.canExecute ? registry.canExecute(a.type) : capability.implemented)) throw new Error('Unsupported / unimplemented action: ' + a.type);
                if (a.capability_version != null && !global.CchatCapabilityContract.acceptsVersion(capability.descriptor, a)) throw new Error('Capability version mismatch: ' + a.type);
                var descriptorRuntime = capability.descriptor.runtime || {};
                if (a.preset_duration_ticks != null && (!Number.isInteger(a.preset_duration_ticks) || a.preset_duration_ticks < 0)) throw new Error('Invalid preset presentation duration');
                if (descriptorRuntime.kind === 'camera' || descriptorRuntime.kind === 'behavior' || descriptorRuntime.kind === 'compat_goal' || descriptorRuntime.kind === 'location' || descriptorRuntime.kind === 'fsm_primitive' || descriptorRuntime.kind === 'numeric' || descriptorRuntime.kind === 'native_control' || descriptorRuntime.kind === 'tactile' || !capability.builtin)
                    registry.normalize(a);
                if (descriptorRuntime.kind === 'numeric' && (!asset.lifecycle || !global.CchatFsmNumeric)) throw new Error('Numeric actions require bounded lifecycle and cchat_fsm_numeric.js');
                if (descriptorRuntime.kind === 'native_control' && !asset.lifecycle) throw new Error('Native control requires bounded lifecycle');
                if (descriptorRuntime.kind === 'camera' && !asset.lifecycle) throw new Error('Camera requires bounded lifecycle');
                if (a.type === 'hold_presentation' && a.duration_ticks == null && !a.until_condition) throw new Error('Presentation requires duration or completion condition');
                if (descriptorRuntime.kind === 'location') {
                    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(a.location_id || '')) throw new Error('Invalid location id');
                    if (a.type === 'search_block') global.CchatLocationEngine.createSearch({ x: 0, y: 0, z: 0, dimension: 'validation' }, registry.normalize(a));
                }
                ['on_success_branch', 'on_fallback_branch'].forEach(function (b) {
                    if (a[b] && !asset.stages[a[b]]) throw new Error('Dangling branch: ' + a[b]);
                });
                if (a.guard) checkCondition(a.guard);
                if (a.type === 'wait_condition') checkCondition(a.condition);
                if (a.until_condition) checkCondition(a.until_condition);
                if (a.type === 'yh_flight_companion' && !asset.lifecycle) throw new Error('Flight companion requires bounded lifecycle');
                if (a.type === 'npc_talk_focus' && !asset.lifecycle) throw new Error('Focused conversation requires bounded lifecycle');
                if (a.type === 'yh_flight_companion' && a.locomotion_mode === 'MATCH_LEADER'
                    && ['entry_state', 'entity_state'].indexOf(a.companion_ref) < 0) throw new Error('Leader locomotion requires entity-state binding');
                if (a.type === 'yh_flight_companion' && a.companion_ref === 'entry_state'
                    && (!asset.lifecycle.entry_condition || asset.lifecycle.entry_condition.type !== 'entity_state_matches')) throw new Error('Entry companion requires entity-state entry condition');
                if (a.type === 'approach_target' || a.type === 'talk_to_npc') {
                    if (a.type === 'talk_to_npc') global.CchatCapabilityContract.talkOptions(a);
                    if (!(a.speed > 0 && a.speed <= 4) || !(a.radius > 0 && a.radius <= 32) ||
                        !Number.isInteger(a.timeout_ticks) || a.timeout_ticks < 1 || a.timeout_ticks > 72000)
                        throw new Error('Invalid navigation / conversation limits');
                    if (a.target_ref && ['target', 'location'].indexOf(a.target_ref) < 0) throw new Error('Unsupported target binding');
                    if (a.target_ref === 'location' && (a.type !== 'approach_target' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(a.location_id || ''))) throw new Error('Invalid navigation location');
                    if (a.type === 'approach_target' && !a.target_ref && !a.target_selector &&
                        ![a.x, a.y, a.z].every(Number.isFinite)) throw new Error('Missing navigation target');
                    if (a.type === 'talk_to_npc' && ['APPROACH_AND_FACE', 'RECALL_TARGET'].indexOf(a.locomotion_mode || 'APPROACH_AND_FACE') < 0)
                        throw new Error('Conversation movement policy not implemented');
                }
                if (['wait', 'meal_action', 'play_animation'].indexOf(a.type) >= 0 &&
                    (!Number.isInteger(a.duration_ticks) || a.duration_ticks < 0 || a.duration_ticks > 72000)) throw new Error('Invalid duration');
                if (['wait', 'meal_action', 'play_animation'].indexOf(a.type) >= 0 && a.timeout_ticks != null && a.timeout_ticks < a.duration_ticks) throw new Error('Deadline shorter than duration');
            });
            var edgeKeys = {};
            (asset.transitions || []).forEach(function (e) {
                if (!asset.stages[e.from] || !asset.stages[e.to] || ['success', 'fallback'].indexOf(e.type) < 0 || e.event ||
                    (e.condition && e.condition !== 'true') || (e.param && e.param !== 'true')) throw new Error('Unsupported transition');
                var k = e.from + ':' + e.type;
                if (edgeKeys[k]) throw new Error('Duplicate transition');
                edgeKeys[k] = true;
            });
        }
        function snapshot(r) {
            return { id: r.id, debug_id: r.debugId, label: r.label, status: r.status, stage_key: r.stageKey, reason: r.reason,
                native_behavior_coverage: r.nativeBehaviorCoverage || null,
                source_hash: r.sourceHash || null, source_updated_at: r.asset.updated_at == null ? null : r.asset.updated_at,
                source_revision: r.asset.source_revision || null, asset_id: r.asset.assetId,
                graph_id: r.asset.trace_graph_id || null,
                source_admission_scene_id:r.asset.authoring&&r.asset.authoring.admission_sources&&r.asset.authoring.admission_sources[r.asset.trace_graph_id]&&r.asset.authoring.admission_sources[r.asset.trace_graph_id].scene_id || null,
                source_admission_node_id:r.asset.authoring&&r.asset.authoring.admission_sources&&r.asset.authoring.admission_sources[r.asset.trace_graph_id]&&r.asset.authoring.admission_sources[r.asset.trace_graph_id].node_id || null,
                source_scene_id:r.asset.authoring&&r.asset.authoring.scene_projections&&r.asset.authoring.scene_projections[r.asset.trace_graph_id] || null, actor: r.asset.actor || null, history_dropped: r.historyDropped || 0,
                priority: r.priority, base_priority: r.basePriority, manual_priority_boost: r.manualPriorityBoost,
                started_tick: r.started, entered_tick: r.entered, lifecycle: readLifecycle(r.lifecycle),
                stage_started_tick: r.task ? r.task.started : null, ended_tick: r.ended == null ? null : r.ended,
                stage_entered_tick: r.observedStageKey === r.stageKey ? r.observedStageTick : null, failure_origin: r.failureOrigin || null,
                action_type: (r.asset.stages[r.stageKey].action || {}).type || null, pause_reason: r.pauseReason || '',
                actor_uuid: r.bindings.actor_uuid, target_uuid: r.bindings.target_uuid || null,
                music_context: r.musicContext || {status:'inactive'},
                admission_reason: r.admissionReason || '',
                sub_state: r.status === 'running' && r.entered === null ? r.admissionReason ? 'waiting_resource' : 'waiting_entry' : (r.task ? r.task.phase : 'pending'), navigation_id: r.task ? r.task.navigationId || null : null,
                conversation_id: r.task ? r.task.conversationId || null : null,
                focused_conversation: r.focusedConversation || null,
                operation_result: r.operationContext.result ? JSON.parse(JSON.stringify(r.operationContext.result)) : null,
                presentation: r.task && r.task.presentation && host.presentationStatus ? host.presentationStatus(r.bindings.actor_uuid, r.task.presentation) : null,
                precondition: r.task ? r.task.precondition || null : null,
                camera_execution_ids: (r.cameraExecutions || []).slice(),
                scene_run_id: r.sceneRunId || null, scene_track_id: r.sceneTrackId || null, story_run_id: r.storyRunId || null,
                children:(r.sceneChildren || []).map(function(id){return host.sceneInvocation.get(id);}),
                cleanup_status:r.taskCleanupError || r.runCleanupError || r.releaseCleanupError || r.nativeCleanupStatus==='unconfirmed'?'unconfirmed':['running','paused'].indexOf(r.status)>=0 || sceneChildren(r)==='pending'?'pending':'confirmed',native_cleanup_status:r.nativeCleanupStatus || 'pending',native_cleanup_error:r.nativeCleanupError || null,
                cleanup_error:r.taskCleanupError || r.runCleanupError || r.releaseCleanupError || r.nativeCleanupError || null,
                resources: Object.assign({}, r.resources), body_entities: r.entities.slice(),
                runtime_variables: r.numeric ? r.numeric.snapshot() : Object.assign({}, r.finalVariables || {}), runtime_variables_released: !r.numeric,
                instance_outputs: JSON.parse(JSON.stringify(r.instanceOutputs || {})),
                last_failure: r.lastFailure || null, last_result: r.lastResult || null, conflict_details: r.conflictDetails || null, history: r.history.slice(), asset_id: r.asset.assetId,
                companion: r.task && r.task.flight ? { player_uuid: r.task.flight.companion_uuid, leader_uuid: r.task.leader ? r.task.leader.uuid : null,
                    goal_running: r.task.flightRunning === true, locomotion: r.task.flight.locomotion || 'FLIGHT', active: true } : null,
                generation: r.asset.generation, source_migration: r.asset.source_migration || null,
                seat_lease: r.seatLease ? { actor_uuid: r.seatLease.actor_uuid, seat_uuid: r.seatLease.seat_uuid,
                    owner: r.seatLease.owner, created: r.seatLease.created } : null,
                locations: JSON.parse(JSON.stringify(r.locations)), searches: JSON.parse(JSON.stringify(r.searches)) };
        }
        function controlRequest(r) { return {run_id:r.id,asset:r.asset,entry:r.stageKey,bindings:r.bindings}; }
        function retainsSeat(action) {
            if (!action || action.posture === 'stand') return false;
            if (['hold_presentation', 'play_animation'].indexOf(action.type) >= 0)
                return !action.posture || action.posture === 'sit' || action.posture === 'keep';
            return ['speak', 'wait', 'wait_condition'].indexOf(action.type) >= 0;
        }
        function cleanTask(r, nextAction) {
            var t = r.task;
            var keepSeat = !!r.seatLease && retainsSeat(nextAction);
            if (!t && !r.seatLease) return r.taskCleanupError || '';
            r.task = null;
            // Keep failed operations with their original handles. A terminal
            // retry only repeats unfinished cleanup, never the action itself.
            var pending = r.pendingTaskCleanup || [];
            function attempt(fn) { pending.push(fn); }
            if (t) {
                if (t.sceneChild) attempt(function () { host.sceneInvocation.cancel(t.sceneChild, r.id); });
                // Java supervisor, not this task, retains the original handles and polls cleanup.
                if (t.cameraId) attempt(function () { host.cameraDetach(t.cameraId, r.reason || (r.lastResult && r.lastResult.reason) || 'action_exit'); });
                if (t.custom) attempt(function () {
                    r.cleaningTask = t;
                    try { t.custom.executor.cleanup(t.context, t.params, t.state, r.cleanupReason || r.reason || (r.lastResult && r.lastResult.reason) || 'action_exit'); }
                    finally { r.cleaningTask = null; }
                });
                (t.customNavigation || []).forEach(function (id) { attempt(function () { host.cancelNavigation(r.bindings.actor_uuid, id); }); });
                if (t.navigationId) attempt(function () { host.cancelNavigation(t.mover, t.navigationId); });
                if (t.conversationId) attempt(function () { host.cancelConversation(t.conversationId, r.reason || 'action_exit'); });
                if (t.focusedId) attempt(function () { r.focusedConversation = host.focusedTalk.cancel(t.focusedId); });
                if (t.speechId) attempt(function () { host.cancelSpeech(r.id, t.speechId); });
                if (t.presentation) attempt(function () {
                    var retained = host.releasePresentation(r.bindings.actor_uuid, t.presentation, { retain_seat: keepSeat });
                    r.seatLease = keepSeat ? retained : null;
                });
                if (host.externalGoals) attempt(function () { host.externalGoals.releaseExecution(t.executionId); });
                else if (t.flight) attempt(function () { host.releaseYhFlightCompanion(r.bindings.actor_uuid, t.flight); });
            }
            if (r.seatLease && !keepSeat && !(t && t.presentation)) attempt(function () {
                host.releasePresentation(r.bindings.actor_uuid, { seat_lease: r.seatLease });
                r.seatLease = null;
            });
            r.pendingTaskCleanup = pending;
            return retryTaskCleanup(r);
        }
        function retryTaskCleanup(r) {
            var errors = [];
            r.pendingTaskCleanup = (r.pendingTaskCleanup || []).filter(function (operation) {
                try { operation(); return false; }
                catch (error) { errors.push(String(error.message || error)); return true; }
            });
            r.taskCleanupError = errors.join('; ');
            return r.taskCleanupError;
        }
        function release(r) {
            var errors = [];
            try { if (host.releaseSpeechOwner) host.releaseSpeechOwner(r.id); }
            catch (error) { return String(error.message || error); }
            r.entities.forEach(function (id) {
                if (owners[id] !== r.id) return;
                try { host.release(id, r.id); delete owners[id]; }
                catch (error) { errors.push(String(error.message || error)); }
            });
            return errors.join('; ');
        }
        function finishCleanup(r, retry) {
            if (r.cleanupComplete) return '';
            if (retry) retryTaskCleanup(r);
            if ((r.pendingTaskCleanup || []).length) {
                r.nativeCleanupStatus = 'pending';
                return r.taskCleanupError;
            }
            if (!r.runCleanupDone) {
                try {
                    if (r.runCleanup) r.runCleanup(r.cleanupReason || r.reason, {run_id:r.id, entered_tick:r.entered});
                    r.runCleanupDone = true; r.runCleanupError = '';
                } catch (error) { r.runCleanupError = String(error.message || error); return r.runCleanupError; }
            }
            if (r.nativeCleanupStatus !== 'confirmed') finishNative(r);
            if (r.nativeCleanupStatus !== 'confirmed') return r.nativeCleanupError || '';
            r.releaseCleanupError = release(r);
            if (!r.releaseCleanupError) r.cleanupComplete = true;
            return r.releaseCleanupError;
        }
        function end(r, status, reason) {
            if (music) music.release(r.id);
            r.musicContext = {status:'inactive',recipients:0};
            if (r.status !== 'running' && r.status !== 'paused') {
                finishCleanup(r, true);
                return;
            }
            if (status === 'failed' && r.observedStageKey === r.stageKey && (r.asset.stages[r.stageKey].action || !r.lastFailure))
                r.failureOrigin = {stage:r.stageKey,outcome:'failed',reason:reason,tick:host.now()};
            r.status = status; r.reason = reason; r.cleanupReason = reason; r.ended = host.now();
            var cleanupError = cleanTask(r) || r.taskCleanupError;
            if (status !== 'succeeded') r.remembered.slice().reverse().forEach(function (record) {
                try { host.rollbackLocation(r.bindings.actor_uuid, record); }
                catch (error) {
                    cleanupError = (cleanupError || '') + '; LOCATION_CLEANUP: ' + String(error.message || error);
                    r.pendingTaskCleanup = r.pendingTaskCleanup || [];
                    r.pendingTaskCleanup.push(function () { host.rollbackLocation(r.bindings.actor_uuid, record); });
                }
            });
            r.taskCleanupError=cleanupError;
            cleanupError = finishCleanup(r, false) || cleanupError;
            if (r.numeric) { r.finalVariables = r.numeric.snapshot(); r.numeric.release(); r.numeric = null; }
            if (cleanupError) { r.status = 'failed'; r.reason = 'CLEANUP_FAILED: ' + cleanupError; if (!r.failureOrigin) r.failureOrigin={stage:r.stageKey,outcome:'failed',reason:r.reason,tick:host.now()}; }
            if (host.ended) { try { host.ended(snapshot(r)); } catch (error) { r.status = 'failed'; r.reason = 'COMPLETION_RECEIPT_FAILED:' + String(error.message || error); } }
        }
        function transition(r, success, reason, nextOverride, eventOutcome, eventPort) {
            if (r.task && r.task.sceneChild) {
                var child = host.sceneInvocation.get(r.task.sceneChild);
                if (!child || child.cleanup_status !== 'confirmed' || ['succeeded','failed','cancelled'].indexOf(child.status) < 0) {
                    host.sceneInvocation.cancel(r.task.sceneChild, r.id);
                    r.pendingSceneTransition = [success,reason,nextOverride,eventOutcome,eventPort]; return;
                }
            }
            r.pendingSceneTransition = null;
            var stage = r.asset.stages[r.stageKey], act = stage.action || {};
            var outcome = eventOutcome || (success ? 'success' : 'fallback');
            // A test node uses the fallback edge as its false branch. It is a
            // routing result, not an action failure, and must remain visible in
            // the trace without poisoning the run's failure receipt.
            var branchKind = act.operation === 'test' || act.type === 'numeric_compare' && (reason === 'NUMERIC_TRUE' || reason === 'NUMERIC_FALSE')
                ? 'condition' : outcome;
            r.lastResult = { stage: r.stageKey, outcome: outcome, reason: reason, tick: host.now(),
                action_type: act.type || null, capability_version: act.capability_version == null ? null : act.capability_version,
                branch_kind: branchKind, started_tick: r.task ? r.task.started : null, duration_ticks: r.task ? host.now() - r.task.started : null };
            if (r.task && r.task.presenceReceipt) r.lastResult.presence = r.task.presenceReceipt;
            if (outcome === 'fallback' && branchKind !== 'condition') r.lastFailure = r.lastResult;
            r.history.push(r.lastResult);
            if (r.history.length > 24) { r.history.shift(); r.historyDropped=(r.historyDropped || 0)+1; }
            var next = act[success ? 'on_success_branch' : 'on_fallback_branch'];
            if (!next) {
                var edge = (r.asset.transitions || []).find(function (e) { return e.from === r.stageKey && e.type === outcome; });
                next = edge && edge.to;
            }
            if (nextOverride !== undefined) next = nextOverride;
            var cleanupError = cleanTask(r, next ? r.asset.stages[next].action : null);
            if (cleanupError) { end(r, 'failed', 'CLEANUP_FAILED: ' + cleanupError); return; }
            // A proposed fallback is not a traversed edge if cleanup failed.
            r.lastResult.port = eventPort || (outcome === 'event' ? null : success ? 'success' : 'fallback');
            r.lastResult.target_stage = next || null;
            // Failed paths use the Java path retry interval; do not spin on a
            // permanently rejected navigation while a loop's guard stays true.
            if (next) { r.stageKey = next; r.nextTick = host.now() + (r.immediate ? 0 : success || reason === 'CONDITION_LOST' ? 1 : 20); }
            else end(r, success || act.type === 'numeric_compare' && reason === 'NUMERIC_FALSE' ? 'succeeded' : 'failed', reason);
        }
        function condition(r, c) {
            if (c.type === 'environment_matches') {
                if (!host.environmentMatches) throw Error('ENVIRONMENT_CONDITIONS_UNAVAILABLE');
                return host.environmentMatches(r.bindings.actor_uuid, c);
            }
            if (c.type.indexOf('entity_state_') === 0) {
                var observed = host.observeEntityState(r.bindings.actor_uuid, c);
                if (r.lifecycle && c === r.lifecycle.entry_condition && c.type === 'entity_state_matches') r.entryEntity = observed ? { state: observed, condition: c } : null;
                return c.type === 'entity_state_matches' ? !!observed : !observed;
            }
            if (c.type.indexOf('day_time_') === 0) {
                var time = ((host.dayTime(r.bindings.actor_uuid) % 24000) + 24000) % 24000;
                var inside = time >= c.start_tick && time < c.end_tick;
                return c.type === 'day_time_in_range' ? inside : !inside;
            }
            var nearby = host.playerNearby(r.bindings.observer_uuid, r.bindings.actor_uuid, c.radius);
            return c.type === 'player_not_nearby' ? !nearby : nearby;
        }
        function runEffect(r, action, optional) {
            if (action.type === 'interrupt_speech' || action.type === 'speak' && action.busy_policy === 'wait') throw new Error('SPEECH_LIFECYCLE_REQUIRES_ACTION_NODE');
            try { host.performEffect(r.bindings.actor_uuid, registry.normalize(action)); }
            catch (error) {
                // Entry/hook barks use DROP_IF_BUSY and may deliberately yield.
                // Do not tear down the actor's pose and restart its whole FSM.
                // A standalone speak action still requires actual submission.
                if (!optional || action.type !== 'speak' || String(error.message || error) !== 'SPEECH_NOT_SUBMITTED') throw error;
                r.history.push({ stage: r.stageKey, outcome: 'effect_skipped', effect: 'speak', reason: 'SPEECH_NOT_SUBMITTED', tick: host.now() });
                if (r.history.length > 24) { r.history.shift(); r.historyDropped=(r.historyDropped || 0)+1; }
            }
        }
        function beginPresentation(r, t, action) {
            try {
                t.presentation = host.presentation(r.bindings.actor_uuid, action,
                    { owner: r.id, seat_lease: r.seatLease });
            } catch (error) {
                if (error.presentation_receipt) {
                    t.presentation = error.presentation_receipt;
                    if (t.presentation.seat_lease) r.seatLease = t.presentation.seat_lease;
                }
                throw error;
            }
            if (t.presentation.seat_lease) r.seatLease = t.presentation.seat_lease;
        }
        function tickHooks(r, stage, t) {
            if (!stage.hooks || !stage.hooks.length) { r.eventCursor = host.eventCursor ? host.eventCursor() : r.eventCursor; return false; }
            var events = host.eventsSince(r.bindings.actor_uuid, t.eventCursor);
            t.eventCursor = host.eventCursor(); r.eventCursor = t.eventCursor;
            for (var i = 0; i < events.length; i++) {
                for (var j = 0; j < stage.hooks.length; j++) {
                    var hook = stage.hooks[j], event = events[i];
                    if (hook.event !== event.type || (hook.condition && !condition(r, hook.condition)) || (hook.ignore_sneak_empty && event.sneak_empty) || (hook.defer_llm && event.llm_ready)) continue;
                    var hookKey = r.stageKey + ':' + hook.id;
                    if (r.hookTicks[hookKey] != null && host.now() - r.hookTicks[hookKey] < hook.cooldown_ticks) continue;
                    r.hookTicks[hookKey] = host.now();
                    (hook.effects || []).forEach(function (a) { runEffect(r, a, true); });
                    if (hook.target) { transition(r, true, 'EVENT:' + hook.event, hook.target, 'event', 'event:' + hook.id); return true; }
                    r.history.push({ stage: r.stageKey, outcome: 'event', reason: 'EVENT:' + hook.event, tick: host.now() });
                    if (r.history.length > 24) { r.history.shift(); r.historyDropped=(r.historyDropped || 0)+1; }
                }
            }
            return false;
        }
        function tickPrimitive(r, a, t) {
            var p = registry.normalize(a);
            if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
            if (a.type === 'interrupt_speech') {
                if (!host.interruptSpeech) throw new Error('SPEECH_LIFECYCLE_API_UNAVAILABLE');
                host.interruptSpeech(r.id, r.bindings.actor_uuid); r.speechHandoff = true;
                transition(r, true, 'SPEECH_INTERRUPTED'); return;
            }
            if (a.type === 'speak' && (p.busy_policy === 'wait' || r.speechHandoff)) {
                if (!p.barks.length) { if (r.speechHandoff) host.releaseSpeechOwner(r.id); r.speechHandoff = false; transition(r,true,'NO_BARKS'); return; }
                if (!host.queueSpeech || !host.speechStatus) throw new Error('SPEECH_LIFECYCLE_API_UNAVAILABLE');
                if (!t.speechId) t.speechId = host.queueSpeech(r.id, r.bindings.actor_uuid, p);
                var speech = host.speechStatus(r.id,t.speechId);
                if (!speech) throw new Error('SPEECH_RECEIPT_MISSING');
                if (speech.state === 'QUEUED' || speech.state === 'DELIVERED') return;
                t.speechId = null; r.speechHandoff = false;
                transition(r,speech.state === 'COMPLETED',speech.reason || speech.state); return;
            }
            if (a.type === 'resolve_location_input') {
                var supplied = r.bindings.location_inputs && r.bindings.location_inputs[p.input_id];
                if (!supplied || !supplied.dimension || (r.bindings.dimension && supplied.dimension !== r.bindings.dimension) || ![supplied.x, supplied.y, supplied.z].every(Number.isFinite)) { transition(r, false, 'LOCATION_INPUT_UNAVAILABLE'); return; }
                if (!r.bindings.dimension) r.bindings.dimension = supplied.dimension;
                r.locations[p.location_id] = { name: supplied.name, x: supplied.x, y: supplied.y, z: supplied.z, dimension: supplied.dimension, bound_input: p.input_id };
                transition(r, true, 'LOCATION_INPUT_RESOLVED'); return;
            }
            if (a.type === 'offer_navigation') {
                if (!global.CchatXaeroNavigation) throw new Error('NAVIGATION_ADAPTER_UNAVAILABLE');
                var destination = r.locations[p.location_id];
                if (!destination || !r.bindings.observer_uuid) throw new Error('NAVIGATION_BINDING_REQUIRED');
                global.CchatXaeroNavigation.create().offer(r.bindings.observer_uuid, destination);
                transition(r, true, 'NAVIGATION_SUBMITTED'); return;
            }
            if (a.type === 'resolve_known_location') {
                var point = host.resolveKnownLocation(r.bindings.actor_uuid, p);
                if (!point) { transition(r, false, 'LOCATION_NOT_FOUND'); return; }
                r.locations[p.location_id] = point;
                transition(r, true, 'LOCATION_RESOLVED'); return;
            }
            if (a.type !== 'hold_presentation') { runEffect(r, p); transition(r, true, 'EFFECT_APPLIED'); return; }
            if (t.phase === 'init') {
                beginPresentation(r, t, p);
                t.phase = 'executing';
                (r.asset.stages[r.stageKey].on_enter || []).forEach(function (effect) { runEffect(r, effect, true); });
            }
            host.maintainPresentation(r.bindings.actor_uuid, p, t.presentation, host.now());
            if (p.until_condition && condition(r, p.until_condition)) { transition(r, true, 'CONDITION_MET'); return; }
            if (p.duration_ticks != null && host.now() - t.started >= p.duration_ticks) transition(r, true, 'DURATION_ELAPSED');
        }
        function behaviorArgument(r, a) {
            if (a.location_name != null) return String(a.location_name);
            if (a.item_hint != null) return String(a.item_hint);
            if (a.target_ref === 'target') {
                if (!r.bindings.target_uuid) throw new Error('TARGET_BINDING_REQUIRED');
                return String(r.bindings.target_uuid);
            }
            if (a.target_ref === 'hint') return String(a.beneficiary_hint || '');
            return '';
        }
        function tickNativeAdapter(r, a, capability) {
            var t = r.task, meta = capability.descriptor.runtime || {};
            if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
            if (meta.contract === 'yh_flight_companion') { tickFlightCompanion(r, registry.normalize(a), t); return; }
            if (meta.completion === 'navigation' && t.navigationId) {
                var result = host.navigationResult(t.navigationId);
                if (!result) { t.phase = 'moving'; return; }
                t.navigationId = null;
                transition(r, result === 'ARRIVED', result); return;
            }
            if (t.phase !== 'init') return;
            var accepted;
            if (meta.contract === 'cchat_behavior') {
                if (!r.bindings.observer_uuid) throw new Error('OBSERVER_REQUIRED_FOR_CCHAT_BEHAVIOR');
                accepted = host.executeBehavior(r.bindings.observer_uuid, r.bindings.actor_uuid,
                    meta.behavior, behaviorArgument(r, a));
            } else throw new Error('Unknown native adapter contract: ' + meta.contract);
            if (!accepted) { transition(r, false, 'ADAPTER_REJECTED'); return; }
            if (meta.completion === 'navigation') {
                t.mover = r.bindings.actor_uuid;
                t.navigationId = host.activeNavigationId(t.mover);
                if (!t.navigationId) { transition(r, false, 'NAVIGATION_HANDLE_MISSING'); return; }
                t.phase = 'moving'; return;
            }
            t.phase = 'accepted';
            transition(r, true, meta.contract === 'yh_flight_companion' ? 'COMPAT_GOAL_ACTIVATED' : 'BEHAVIOR_ACCEPTED');
        }
        function tickJevDecision(r, a, capability) {
            var t = r.task, params = registry.normalize(a);
            if (!global.jevEngine || typeof global.jevEngine.evaluateDecision !== 'function') {
                transition(r, false, 'JEV_ENGINE_UNAVAILABLE'); return;
            }
            if (t.phase === 'init') {
                t.phase = 'waiting';
                t.started = host.now();
                var actor = r.bindings.actor_uuid;
                var observer = r.bindings.observer_uuid || '';
                var contextLines = [];
                (params.context_keys || []).forEach(function (key) {
                    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(key)) return;
                    var value = r.operationContext[key];
                    if (value === undefined) return;
                    contextLines.push(key + '=' + String(value).slice(0, 512));
                });
                var decisionPrompt = String(params.prompt || '')
                    + (contextLines.length ? '\n\n上下文快照：\n' + contextLines.join('\n') : '');
                var accepted = global.jevEngine.evaluateDecision(actor, observer, decisionPrompt, params.timeout_ticks,
                    function (receipt) {
                        if (r.status !== 'running' || r.task !== t || t.phase !== 'waiting') return;
                        t.receipt = receipt || { status: 'fallback', reason: 'EMPTY_DECISION' };
                    });
                if (!accepted) { transition(r, false, 'JEV_DISPATCH_REJECTED'); return; }
            }
            if (t.receipt) {
                var receipt = t.receipt;
                r.operationContext.result = { status: receipt.status, reason: receipt.reason || '', decision: receipt.decision || '' };
                if (receipt.status === 'success') transition(r, true, receipt.reason || 'JEV_DECISION_RECEIVED');
                else transition(r, false, receipt.reason || 'JEV_DECISION_FALLBACK');
                return;
            }
            if (host.now() - t.started >= params.timeout_ticks) {
                transition(r, false, 'JEV_DECISION_TIMEOUT');
            }
        }
        function tickFlightCompanion(r, a, t) {
            if (a.type === 'yh_flight_companion_stop') {
                // Leaving the previous sustained node already cleans its lease.
                // An independent stop node must not remove another writer's tag.
                transition(r, true, 'COMPAT_GOAL_RELEASED'); return;
            }
            var arrivalLocation = a.destination_location_id || a.until_location_id;
            if (arrivalLocation) {
                if (!t.destination) {
                    var destination = r.locations[arrivalLocation];
                    if (!destination || ![destination.x,destination.y,destination.z].every(Number.isFinite) || !destination.dimension) { transition(r,false,'LOCATION_UNRESOLVED:'+arrivalLocation);return; }
                    t.destination = JSON.parse(JSON.stringify(destination));
                }
                var position = host.position(r.bindings.actor_uuid), point = t.destination;
                if (position.dimension !== point.dimension) { transition(r,false,'DESTINATION_DIFFERENT_DIMENSION');return; }
                var dx = position.x-point.x, dy = position.y-point.y, dz = position.z-point.z;
                var actorArrived = dx*dx+dy*dy+dz*dz <= a.arrival_radius*a.arrival_radius;
                // Following completes only when both the bound player and actor arrive.
                if (a.until_location_id) {
                    var playerId = a.companion_ref === 'observer' ? r.bindings.observer_uuid : r.bindings.target_uuid;
                    if (!playerId || !host.activePlayer(playerId, point.dimension)) { transition(r,false,'COMPANION_PLAYER_UNAVAILABLE');return; }
                    var playerPosition = host.position(playerId);
                    dx = playerPosition.x-point.x; dy = playerPosition.y-point.y; dz = playerPosition.z-point.z;
                    actorArrived = actorArrived && dx*dx+dy*dy+dz*dz <= a.arrival_radius*a.arrival_radius;
                }
                if (actorArrived) { transition(r,true,'ARRIVED');return; }
                if (host.now()-t.started >= a.timeout_ticks) { transition(r,false,'YH_COMPANION_TRAVEL_TIMEOUT');return; }
            }
            if (a.until_condition && condition(r, a.until_condition)) { transition(r, true, 'CONDITION_MET'); return; }
            // Rhino/KubeJS must see the leader observation in the whole tick.
            // Do not declare it only inside the conditional block: MATCH_LEADER
            // consumes the same snapshot after the block has completed.
            var leader = null;
            if (t.phase === 'init') {
                var companion;
                if (a.companion_ref === 'entity_state' || a.companion_ref === 'entry_state') {
                    t.leaderCondition = a.companion_ref === 'entry_state' ? r.entryEntity && r.entryEntity.condition : a.leader_condition;
                    t.leader = a.companion_ref === 'entry_state' ? r.entryEntity && r.entryEntity.state : host.observeEntityState(r.bindings.actor_uuid, t.leaderCondition);
                    if (!t.leader) { transition(r, false, 'LEADER_UNAVAILABLE'); return; }
                    companion = t.leader.companion_uuid;
                } else companion = a.companion_ref === 'target' ? r.bindings.target_uuid
                    : a.companion_ref === 'nearest' ? host.nearestFlightPlayer(r.bindings.actor_uuid) : r.bindings.observer_uuid;
                var flightAction = a;
                if (a.until_location_id) flightAction = Object.assign({},a,{configure_flight:true,target_mode:'LEGACY'});
                if (t.destination && a.destination_location_id) flightAction = Object.assign({},a,{configure_flight:true,target_mode:'ABSOLUTE',x:t.destination.x,y:t.destination.y,z:t.destination.z,dimension:t.destination.dimension});
                t.flight = host.beginYhFlightCompanion(r.bindings.actor_uuid, companion, t.executionId, flightAction);
                t.phase = 'waiting_goal';
            }
            if (t.leader) {
                leader = host.readEntityState(r.bindings.actor_uuid, t.leader.uuid, t.leaderCondition.source);
                if (!leader || leader.blocked || leader.state !== t.leaderCondition.state) { transition(r, true, leader && leader.blocked ? 'LEADER_COMBAT' : 'LEADER_EXITED'); return; }
                if (leader.companion_uuid !== t.flight.companion_uuid) { transition(r, true, 'LEADER_COMPANION_CHANGED'); return; }
            }
            if (!host.activePlayer(t.flight.companion_uuid, r.bindings.dimension)) { transition(r, !t.destination, 'COMPANION_PLAYER_UNAVAILABLE'); return; }
            if (t.leader && a.locomotion_mode === 'MATCH_LEADER') host.updateYhCompanionLocomotion(r.bindings.actor_uuid, t.flight, leader.locomotion, leader.ground_policy);
            var flight = host.yhFlightState(r.bindings.actor_uuid, t.flight);
            if (!flight.active) { transition(r, false, 'YH_COMPANION_INACTIVE'); return; }
            if (t.flight.locomotion === 'WALK') { t.flightRunning = false; t.phase = 'companion_walk'; return; }
            if (flight.running) { t.flightRunning = true; t.phase = flight.target_status === 'BLOCKED_TARGET' ? 'companion_target_blocked' : 'companion_active'; return; }
            if (t.flightRunning) { transition(r, false, 'YH_COMPANION_STOPPED'); return; }
            t.phase = 'waiting_goal';
            if (host.now() - t.flight.awaiting_since >= a.timeout_ticks) transition(r, false, 'YH_COMPANION_START_TIMEOUT');
        }
        function checkClaim(r) {
            if (r.autoResume && host.automaticBarrier) {
                var barrier = host.automaticBarrier(r.bindings.actor_uuid);
                if (barrier) throw Error(barrier);
            }
            r.entities.forEach(function (id) {
                if (!host.available(id, r.bindings.dimension)) throw new Error('Participant unavailable / different dimension');
                var owner = owners[id], previous = owner && runs[owner];
                if (previous && previous !== r && ['running','paused'].indexOf(previous.status) < 0)
                    throw Error('PREEMPT_CLEANUP_UNCONFIRMED:' + previous.id);
                if (previous && previous !== r && previous.priority >= r.priority) {
                    var required = previous.priority - r.priority + 1;
                    throw new Error('Participant busy: ' + previous.label +
                        ' (priority ' + previous.priority + ', request ' + r.priority +
                        '; requires +' + required + ' priority)');
                }
                var conflict = host.conflict(id, owner, r.id, { allow_runtime_preempt: !!previous && previous !== r && previous.priority < r.priority,
                    request: controlRequest(r) });
                if (conflict) throw new Error(conflict);
            });
        }
        function enter(r) {
            // The complete participant set has passed checkClaim before any prior
            // run is preempted or any entity is claimed on the server thread.
            r.entities.forEach(function (id) {
                var prior = runs[owners[id]];
                if (prior && prior !== r) {
                    if (prior.autoResume) suspend(prior.id, 'PREEMPTED');
                    else end(prior, 'cancelled', 'PREEMPTED');
                    if (owners[id] === prior.id || prior.taskCleanupError || prior.nativeCleanupStatus === 'unconfirmed') throw Error('PREEMPT_CLEANUP_UNCONFIRMED:' + prior.id);
                }
            });
            r.entities.forEach(function (id) { if (owners[id] !== r.id) { owners[id] = r.id; host.claim(id, r.id, { request: controlRequest(r) }); } });
            if (r.entered === null) r.entered = host.now();
        }
        function stageResources(asset, key) {
            var stages = {}; stages[key] = asset.stages[key];
            return inspectResources({ stages: stages }, key);
        }
        function stageEntities(asset, key, resources, bindings) {
            var stage = asset.stages[key], actions = [stage.action].concat(stage.on_enter || [], stage.on_exit || [],
                (stage.hooks || []).reduce(function (all, hook) { return all.concat(hook.effects || []); }, []));
            var entities = resources.body ? [bindings.actor_uuid] : [];
            if (resources.actor_required || resources.body) {
                if (!bindings.actor_uuid) throw new Error('Actor required for body or contextual actions');
                if (!host.available(bindings.actor_uuid)) throw new Error('Actor unavailable');
                var dimension = host.position(bindings.actor_uuid).dimension;
                if (bindings.dimension && bindings.dimension !== dimension) throw new Error('DIMENSION_MISMATCH');
                bindings.dimension = dimension;
            }
            var talk = actions.filter(function (action) { return action && action.type === 'talk_to_npc'; });
            if (talk.length && !bindings.target_uuid) {
                var resolved = host.resolveTarget(bindings.actor_uuid, talk[0].target_selector || '');
                if (!resolved || talk.some(function (action) { return action.target_selector && host.resolveTarget(bindings.actor_uuid, action.target_selector) !== resolved; })) throw new Error('Target unavailable or ambiguous');
                bindings.target_uuid = resolved;
            }
            if (resources.target_body && bindings.target_uuid) {
                if (bindings.target_uuid === bindings.actor_uuid) throw new Error('Actor and target must differ');
                entities.push(bindings.target_uuid);
            }
            return entities;
        }
        function enterStageResources(r) {
            var oldEntities = r.entities, oldResources = r.resources;
            var resources = stageResources(r.asset, r.stageKey);
            if (r.seatLease) resources.body = true;
            if (r.refreshDimension && (resources.actor_required || resources.body) && host.available(r.bindings.actor_uuid)) r.bindings.dimension = host.position(r.bindings.actor_uuid).dimension;
            r.entities = stageEntities(r.asset, r.stageKey, resources, r.bindings); r.resources = resources;
            try { checkClaim(r); }
            catch (error) { r.entities = oldEntities; r.resources = oldResources; throw error; }
            // Keep shared claims across adjacent physical stages. Release only
            // the old owner's no-longer-needed resources before virtual work.
            try { oldEntities.forEach(function (id) { if (r.entities.indexOf(id) < 0 && owners[id] === r.id) { host.release(id, r.id); delete owners[id]; } }); }
            catch (error) { r.entities = oldEntities.concat(r.entities.filter(function (id) { return oldEntities.indexOf(id) < 0; })); throw error; }
            enter(r); r.resourceStage = r.stageKey;
        }
        function lifecycleCondition(r, c) {
            // A missing body is unknown, not proof of a negative condition.
            // Virtual stages can restore it; entry keeps its existing timeout.
            return host.available(r.bindings.actor_uuid) && condition(r, c);
        }
        function checkLifecycle(r) {
            if (!r.lifecycle) return false;
            if (r.entered !== null && r.lifecycle.exit_condition && lifecycleCondition(r, r.lifecycle.exit_condition)) {
                end(r, 'cancelled', 'EXIT_CONDITION'); return true;
            }
            // Waiting and entered execution have separate budgets of max_ticks.
            // Neither budget is extended by pausing a run or retrying a stage.
            if (!r.persistentWait && host.now() - (r.entered === null ? r.started : r.entered) >= r.lifecycle.max_ticks) {
                end(r, 'cancelled', r.entered === null ? 'ENTRY_TIMEOUT' : 'MAX_TICKS'); return true;
            }
            return false;
        }
        function target(r, a) {
            if (a.target_ref === 'target' || (a.type === 'talk_to_npc' && r.bindings.target_uuid)) return r.bindings.target_uuid;
            if (a.target_selector) return host.resolveTarget(r.bindings.actor_uuid, a.target_selector);
            return null;
        }
        function tickRun(r) {
            if (r.status !== 'running' && r.status !== 'paused') { finishCleanup(r, true); return; }
            try {
                if (r.pendingSceneTransition) {
                    var pending = r.pendingSceneTransition;
                    if (checkLifecycle(r)) return;
                    if (sceneChildren(r) === 'unconfirmed') { end(r,'failed','SCENE_CHILD_CLEANUP_UNCONFIRMED'); return; }
                    if (sceneChildren(r) === 'confirmed') transition(r,pending[0],pending[1],pending[2],pending[3],pending[4]);
                    return;
                }
                if (r.autoResume && host.automaticBarrier && host.automaticBarrier(r.bindings.actor_uuid)) {
                    if (r.status === 'running') suspend(r.id, host.automaticBarrier(r.bindings.actor_uuid));
                    return;
                }
                if (r.refreshDimension && (r.resources.actor_required || r.resources.body) && host.available(r.bindings.actor_uuid)) r.bindings.dimension = host.position(r.bindings.actor_uuid).dimension;
                if (checkLifecycle(r) || r.status === 'paused' && !(r.task && r.task.cameraId)) return;
                if (r.entered === null) {
                    if ((r.resources.actor_required || r.resources.body) && r.bindings.actor_uuid && !host.available(r.bindings.actor_uuid, r.bindings.dimension)) { end(r, 'failed', 'ENTITY_UNAVAILABLE'); return; }
                    if (r.lifecycle.entry_condition && !lifecycleCondition(r, r.lifecycle.entry_condition)) return;
                    try { checkClaim(r); enter(r); r.admissionReason = ''; }
                    catch (entryError) {
                        var entryReason = String(entryError.message || entryError);
                        if (r.autoResume && /^(Participant busy:|BODY_BUSY$|BUSY_[A-Z_]+$|CONVERSATION_BUSY$|TASK_BUSY$)/.test(entryReason)) {
                            r.admissionReason = entryReason; return;
                        }
                        end(r, 'failed', entryReason); return;
                    }
                    // An exit condition may already hold when entry first becomes
                    // possible. It must win before the first action starts.
                    if (checkLifecycle(r)) return;
                }
                if (host.now() < r.nextTick) return;
                if (r.resourceStage !== r.stageKey) enterStageResources(r);
                for (var i = 0; i < r.entities.length; i++) {
                    if (!host.available(r.entities[i], r.bindings.dimension)) { end(r, 'failed', 'ENTITY_UNAVAILABLE'); return; }
                    var conflict = host.conflict(r.entities[i], r.id, r.id, { request: controlRequest(r) });
                    if (conflict) { r.conflictDetails = host.conflictDetails ? host.conflictDetails(r.entities[i], r.id, r.id, conflict) : null; end(r, 'cancelled', conflict); return; }
                }
                var stage = r.asset.stages[r.stageKey], a = stage.action;
                if (r.speechHandoff && (!a || a.type !== 'speak' && a.type !== 'interrupt_speech')) { host.releaseSpeechOwner(r.id); r.speechHandoff = false; }
                // Optional presentation does not block, change results, or claim the actor's body.
                if (music) {
                    try { r.musicContext = music.update(r.id, r.bindings, a && !r.musicPaused ? stage.music_context : null); }
                    catch (musicError) { r.musicContext = {status:'error',reason:String(musicError.message || musicError)}; music.release(r.id); }
                }
                if (!r.task) {
                    r.observedStageKey = r.stageKey; r.observedStageTick = host.now();
                    r.task = { started: r.resumedStarted == null ? host.now() : r.resumedStarted, phase: 'init', executionId: r.id + ':' + (++serial), eventCursor: r.eventCursor };
                    r.resumedStarted = null;
                    if (a && host.reconcilePreconditions && global.CchatCapabilityContract && typeof global.CchatCapabilityContract.preconditions === 'function') {
                        var required = global.CchatCapabilityContract.preconditions(a);
                        if (required && (required.standing || required.waiting_free || required.empty_hand || required.seat_compatible)) {
                            var mover = a.type === 'talk_to_npc' && a.locomotion_mode === 'RECALL_TARGET' ? r.bindings.target_uuid : r.bindings.actor_uuid;
                            var gate = host.reconcilePreconditions(mover, a, { owner: r.id, run_id: r.id, handoff: 'runtime', allow_preempt: true, reason: 'runtime_action_start' });
                            r.task.precondition = { success: !!(gate && gate.success === true), reason: gate && gate.reason || 'PRECONDITION_REJECTED',
                                plan: gate && gate.plan || [], receipts: gate && gate.receipts || [],
                                transitions: gate && gate.transitions || [], detail: gate && gate.detail || '' };
                            if (!r.task.precondition.success) { transition(r, false, r.task.precondition.reason); return; }
                        }
                    }
                    // Presentation entry effects describe an established pose;
                    // only emit them once its adapter has accepted the pose.
                    if (!r.resumeTask && (!a || a.type !== 'hold_presentation')) (stage.on_enter || []).forEach(function (effect) { runEffect(r, effect, true); });
                    r.resumeTask = false;
                }
                var t = r.task;
                if (tickHooks(r, stage, t)) return;
                if (!a) {
                    var failed = stage.terminal_outcome === 'fail' || (!stage.terminal_outcome && r.lastResult && r.lastResult.outcome === 'fallback' && r.lastResult.reason !== 'NUMERIC_FALSE');
                    var result = failed ? r.lastFailure : r.lastResult;
                    end(r, failed ? 'failed' : 'succeeded', result ? result.reason : failed ? 'TERMINAL_FAIL' : 'COMPLETED'); return;
                }
                var capability = t.custom || registry.get(a.type);
                if ((capability.descriptor.runtime || {}).kind === 'scene_invocation') {
                    if (!host.sceneInvocation) throw Error('SCENE_INVOCATION_HOST_UNAVAILABLE');
                    var call = JSON.parse(a.call_json);
                    if (!call.bundle || !Number.isInteger(call.deadline_ticks) || call.deadline_ticks < 1 || call.deadline_ticks > 720000) throw Error('SCENE_INVOCATION_INVALID');
                    if (!t.sceneChild) {
                        if (r.entities.length) throw Error('SCENE_PARENT_BODY_NOT_RELEASED');
                        var inputs = call.numeric_inputs ? global.CchatFsmNumeric.resolveInputs(r.numeric || (r.numeric=global.CchatFsmNumeric.create()),call.numeric_inputs) : {};
                        var started = host.sceneInvocation.start(r.id,call,r.bindings,inputs,{scene_run_id:r.sceneRunId,story_run_id:r.storyRunId,stage_key:r.stageKey});
                        t.sceneChild=started.id; r.sceneChildren=r.sceneChildren || [];
                        if(r.sceneChildren.length>=24)r.sceneChildren=r.sceneChildren.filter(function(id,index){var prior=host.sceneInvocation.get(id);return index>=r.sceneChildren.length-23||!prior||prior.cleanup_status!=='confirmed';});
                        r.sceneChildren.push(started.id);t.phase='scene_running';
                    }
                    var child = host.sceneInvocation.get(t.sceneChild);
                    if (!child) throw Error('SCENE_CHILD_RECORD_MISSING');
                    if (host.now()-t.started>=call.deadline_ticks && ['succeeded','failed','cancelled'].indexOf(child.status)<0) {t.sceneDeadline=true;host.sceneInvocation.cancel(t.sceneChild,r.id);}
                    if (child.cleanup_status==='unconfirmed') {end(r,'failed','SCENE_CHILD_CLEANUP_UNCONFIRMED');return;}
                    if (['succeeded','failed','cancelled'].indexOf(child.status)<0 || child.cleanup_status!=='confirmed')return;
                    if (call.numeric_outputs && !t.sceneDeadline) {
                        var outputMap={};Object.keys(call.numeric_outputs).forEach(function(key){var exits=call.output_exits&&call.output_exits[key];if(exits?exits.indexOf(child.exit_id)>=0:child.status==='succeeded')outputMap[key]=call.numeric_outputs[key];});
                        global.CchatFsmNumeric.copyOutputs(r.numeric || (r.numeric=global.CchatFsmNumeric.create()),outputMap,child.runtime_variables||{});
                    }
                    if(child.instance_outputs){r.instanceOutputs=r.instanceOutputs||{};Object.keys(child.instance_outputs).forEach(function(key){r.instanceOutputs[r.stageKey+'/'+key]=child.instance_outputs[key];});}
                    var callSuccess=child.status==='succeeded'&&!t.sceneDeadline;
                    var resultPort=t.sceneDeadline?'fallback':call.result_ports&&call.result_ports[child.exit_id] || (callSuccess?'success':child.status==='cancelled'?'cancelled':'fallback');
                    var resultTarget=call.result_targets&&call.result_targets[resultPort];
                    transition(r,callSuccess,t.sceneDeadline?'SCENE_CALL_DEADLINE':child.reason||'SCENE_CALL_COMPLETED',resultTarget,undefined,resultPort);return;
                }
                if ((capability.descriptor.runtime || {}).kind === 'tactile') {
                    if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
                    if (typeof host.tactileAction !== 'function') { transition(r, false, 'TACTILE_API_V1_REQUIRED'); return; }
                    var tactileResult;
                    try { tactileResult = host.tactileAction(registry.normalize(a), r.bindings); }
                    catch (tactileFailure) { transition(r, false, String(tactileFailure.message || tactileFailure)); return; }
                    transition(r, tactileResult && tactileResult.success === true,
                        tactileResult && tactileResult.reason || 'TACTILE_ACTION_FAILED'); return;
                }
                if ((capability.descriptor.runtime || {}).kind === 'presence') {
                    if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
                    if (typeof host.presenceAction !== 'function') { transition(r, false, 'PRESENCE_RUNTIME_UNAVAILABLE'); return; }
                    var presenceResult;
                    try {
                        var presenceParams = registry.normalize(a);
                        if (a.type === 'npc_recall' && a.destination_location_id) {
                            var recallKey = a.destination_location_id;
                            var recallPoint = r.locations[recallKey];
                            if (!recallPoint || !recallPoint.dimension || ![recallPoint.x,recallPoint.y,recallPoint.z].every(Number.isFinite)) { transition(r,false,'LOCATION_UNRESOLVED:'+recallKey);return; }
                            presenceParams = Object.assign({}, presenceParams, {dimension:recallPoint.dimension,x:recallPoint.x,y:recallPoint.y,z:recallPoint.z});
                        }
                        presenceResult = host.presenceAction(presenceParams, r.bindings, { run_id: r.id, scene_run_id: r.sceneRunId, story_run_id: r.storyRunId }); }
                    catch (presenceFailure) { transition(r, false, String(presenceFailure.message || presenceFailure)); return; }
                    if (presenceResult) r.task.presenceReceipt = JSON.parse(JSON.stringify(presenceResult));
                    // Keep committed identities independently of the bounded history.
                    // Behaviour attachment failure must not erase a created body.
                    if (a.type === 'npc_branch_fork' && presenceResult && presenceResult.native_committed === true && presenceResult.instance_result) {
                        if (!r.instanceOutputs) r.instanceOutputs = {};
                        r.instanceOutputs[r.stageKey] = JSON.parse(JSON.stringify(presenceResult.instance_result));
                    }
                    transition(r, presenceResult && presenceResult.success === true,
                        presenceResult && presenceResult.reason || 'PRESENCE_ACTION_FAILED'); return;
                }
                if ((capability.descriptor.runtime || {}).kind === 'numeric') {
                    if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
                    var numericResult;
                    try { numericResult = r.numeric.execute(registry.normalize(a)); }
                    catch (numericError) {
                        // An invalid comparison is never the false outcome.
                        if (a.type === 'numeric_compare') transition(r, false, String(numericError.message || numericError), '');
                        else transition(r, false, String(numericError.message || numericError));
                        return;
                    }
                    transition(r, numericResult.success, numericResult.reason); return;
                }
                if ((capability.descriptor.runtime || {}).kind === 'native_control') {
                    if(a.guard && !condition(r,a.guard)){transition(r,false,'CONDITION_LOST');return;}
                    if (!host.nativeControl) throw new Error('NATIVE_CAPABILITY_API_V1_REQUIRED');
                    var nativeResult=host.nativeControl.apply(r.id,r.bindings.actor_uuid,registry.normalize(a));
                    r.nativeBehaviorCoverage=nativeResult.coverage ? Object.assign({},nativeResult.coverage,{
                        observed_tick:host.now(),stage_key:r.stageKey,action_type:a.type,requested_capability:a.capability
                    }) : null;
                    transition(r,nativeResult.success,nativeResult.reason);return;
                }
                if ((capability.descriptor.runtime || {}).kind === 'camera') { tickCamera(r, registry.normalize(a), t); return; }
                if ((capability.descriptor.runtime || {}).kind === 'fsm_primitive') { tickPrimitive(r, a, t); return; }
                if (capability.builtin && (capability.descriptor.runtime || {}).kind === 'script_capability') {
                    if (capability.descriptor.runtime.contract === 'focused_conversation_v1') {
                        if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
                        if (!host.focusedTalk || !host.focusedTalk.available()) { transition(r, false, 'FOCUSED_CONVERSATION_API_UNAVAILABLE'); return; }
                        var focusParams = registry.normalize(a);
                        if (!t.focusedId) t.focusedId = host.focusedTalk.start(r.bindings, focusParams);
                        var focusState = host.focusedTalk.state(t.focusedId);
                        r.focusedConversation = focusState;
                        t.phase = focusState.waiting_for_reply ? 'waiting_player_reply' : 'focused_conversation';
                        if (focusState.running && focusParams.close_after_inputs != null && !t.focusedClosing) {
                            var inputs = host.focusedTalk.evidence(t.focusedId).filter(function (entry) { return entry.kind === 'player_input' || entry.kind === 'whisper'; }).length;
                            if (inputs >= focusParams.close_after_inputs) { host.focusedTalk.close(t.focusedId); t.focusedClosing = true; }
                        }
                        if (!focusState.running) {
                            r.focusedConversation = host.focusedTalk.receipt(t.focusedId);
                            r.operationContext.result = { status: r.focusedConversation.completed ? 'success' : 'fallback',
                                reason: focusState.reason, focused_conversation: r.focusedConversation };
                            transition(r, r.focusedConversation.completed, focusState.reason);
                        }
                        return;
                    }
                    if (capability.descriptor.runtime.contract === 'jev_decision_v1') { tickJevDecision(r, a, capability); return; }
                    transition(r, false, 'SCRIPT_CAPABILITY_UNSUPPORTED'); return;
                }
                if (!capability.builtin) {
                    if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
                    if (!t.custom) {
                        t.custom = capability; t.params = registry.normalize(a); t.state = {}; t.customNavigation = [];
                        // Rhino does not reliably bind block-level declarations
                        // into the closures retained by custom action contexts.
                        var requireExecution = function () {
                            if (r.status !== 'running' || r.task !== t) throw new Error('EXECUTION_ENDED');
                        };
                        var requireBody = function () {
                            requireExecution();
                            if (!r.resources.body || owners[r.bindings.actor_uuid] !== r.id) throw new Error('Body not owned by this action');
                        };
                        t.context = Object.assign({}, r.operationContext, {
                            runId: r.id, shared: r.operationContext,
                            executionId: t.executionId, bindings: Object.assign({}, r.bindings), now: function () { return host.now(); },
                            numeric:{read:function(operand){requireExecution();if(!r.numeric)r.numeric=global.CchatFsmNumeric.create();return r.numeric.read(operand);},write:function(id,value){requireExecution();if(!r.numeric)r.numeric=global.CchatFsmNumeric.create();r.numeric.write(id,value);}},
                            location: function (id) { return r.locations[id] || null; },
                            startGoal:function(adapter,params){
                                requireBody();
                                if(!host.externalGoals)throw Error('EXTERNAL_GOAL_HOST_UNAVAILABLE');
                                return host.externalGoals.start(adapter,r.bindings.actor_uuid,t.executionId,params);
                            },
                            goalStatus:function(handle){return host.externalGoals.status(r.bindings.actor_uuid,handle,t.executionId);},
                            stopGoal:function(handle){return host.externalGoals.stop(r.bindings.actor_uuid,handle,t.executionId);},
                            rememberLocation: function (id, point) {
                                requireExecution();
                                if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(id) || !point || ![point.x, point.y, point.z].every(Number.isFinite) || point.dimension !== r.bindings.dimension) throw new Error('Invalid operation location');
                                r.locations[id] = Object.assign({}, point); return r.locations[id];
                            },
                            entity: function (uuid) {
                                if (owners[uuid] !== r.id || !(r.cleaningTask === t || r.task === t && r.status === 'running')) throw new Error('Entity not owned by this action');
                                return host.entity(uuid);
                            },
                            navigate: function (pos, options) {
                                options = options || {};
                                requireBody();
                                if (!pos || ![pos.x, pos.y, pos.z].every(Number.isFinite) || pos.dimension !== r.bindings.dimension)
                                    throw new Error('Invalid custom navigation destination');
                                if (!(options.speed > 0 && options.speed <= 4) || !(options.radius > 0 && options.radius <= 32))
                                    throw new Error('Invalid custom navigation limits');
                                if (t.customNavigation.length) throw new Error('Previous custom navigation has not been consumed');
                                var deadline = Math.max(1, r.lifecycle.max_ticks - (host.now() - r.entered));
                                var id = host.navigate(r.bindings.actor_uuid, pos, options, deadline);
                                t.customNavigation.push(id); return id;
                            },
                            navigationResult: function (id) {
                                requireExecution();
                                if (t.customNavigation.indexOf(id) < 0) throw new Error('Navigation not owned by this action');
                                var result = host.navigationResult(id);
                                if (result) t.customNavigation.splice(t.customNavigation.indexOf(id), 1);
                                return result;
                            }
                        });
                        // Business results are shared, execution helpers never are.
                        Object.defineProperty(t.context, 'result', { enumerable: true,
                            get: function () { return r.operationContext.result; },
                            set: function (value) { requireExecution(); r.operationContext.result = value; } });
                        t.phase = 'executing';
                        var initial = capability.executor.start(t.context, t.params, t.state);
                        customResult(r, initial); return;
                    }
                    customResult(r, capability.executor.tick(t.context, t.params, t.state)); return;
                }
                if (['behavior', 'compat_goal'].indexOf((capability.descriptor.runtime || {}).kind) >= 0) {
                    tickNativeAdapter(r, a, capability); return;
                }
                if ((capability.descriptor.runtime || {}).kind === 'location') {
                    if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
                    var params = registry.normalize(a);
                    if (a.type === 'search_block') {
                        if (host.now() - t.started >= params.timeout_ticks) { transition(r, false, 'SEARCH_TIMEOUT'); return; }
                        if (!t.search) {
                            var originId = params.search_origin === 'observer' ? r.bindings.observer_uuid : r.bindings.actor_uuid;
                            if (!originId || !host.available(originId, r.bindings.dimension)) { transition(r, false, 'SEARCH_ORIGIN_UNAVAILABLE'); return; }
                            // Clear a prior pass before searching so a failed loop cannot reuse stale results.
                            delete r.locations[params.location_id];
                            t.search = global.CchatLocationEngine.createSearch(host.position(originId), params);
                        }
                        t.phase = 'searching';
                        var searched = global.CchatLocationEngine.advance(t.search,
                            function (block) { return host.blockId(r.bindings.actor_uuid, block); },
                            function (block) { return host.standPosition(r.bindings.actor_uuid, block); });
                        r.searches[params.location_id] = { stage: r.stageKey, block_id: params.block_id, origin: t.search.origin,
                            radius: params.radius, min_y: params.min_y, max_y: params.max_y, checked: searched.checked,
                            matched: searched.matched, unavailable: searched.unavailable, unsafe: searched.unsafe, done: searched.done };
                        if (searched.done) {
                            if (searched.position) r.locations[params.location_id] = searched.position;
                            var searchReason = searched.position ? 'BLOCK_FOUND' : searched.matched > 0 ? 'NO_SAFE_STAND_POSITION'
                                : searched.unavailable === searched.checked ? 'SEARCH_AREA_UNAVAILABLE' : 'BLOCK_NOT_FOUND';
                            transition(r, !!searched.position, searchReason);
                        }
                    } else if (a.type === 'forget_location') {
                        var forgotten = host.forgetLocation(r.bindings.actor_uuid, r.asset.assetId, params.location_id);
                        delete r.locations[params.location_id];
                        // Explicit deletion commits the author's intent. A later failure
                        // must not resurrect an older value from our write journal.
                        r.remembered = r.remembered.filter(function (record) { return record.name !== forgotten.name; });
                        transition(r, true, forgotten.removed ? 'LOCATION_FORGOTTEN' : 'LOCATION_ALREADY_ABSENT');
                    } else if (a.type === 'remember_location') {
                        var location = r.locations[params.location_id];
                        if (!location || !host.locationValid(r.bindings.actor_uuid, location)) { transition(r, false, 'LOCATION_MISSING_OR_CHANGED'); return; }
                        var record = host.rememberLocation(r.bindings.actor_uuid, r.asset.assetId, params.location_id, location);
                        r.remembered.push(record); location.saved_name = record.location_name || params.location_id; location.saved_id = record.name;
                        transition(r, true, 'LOCATION_RECORDED');
                    } else throw new Error('Unsupported location executor: ' + a.type);
                    return;
                }
                if (a.type === 'wait_condition') {
                    t.phase = 'waiting_condition';
                    if (condition(r, a.condition)) transition(r, true, 'CONDITION_MET');
                    return;
                }
                if (a.guard && !condition(r, a.guard)) { transition(r, false, 'CONDITION_LOST'); return; }
                if (['wait', 'meal_action', 'play_animation'].indexOf(a.type) >= 0) {
                    if (t.phase === 'init') {
                        if (a.type === 'play_animation') {
                            beginPresentation(r, t, a);
                        }
                        t.phase = 'executing';
                    }
                    if (host.now() - t.started >= a.duration_ticks) transition(r, true, 'DURATION_ELAPSED');
                    return;
                }
                if (a.type === 'talk_to_npc' && t.conversationId) {
                    var conversation = host.conversation(t.conversationId);
                    if (!conversation) { transition(r, false, 'CONVERSATION_LOST'); return; }
                    if (conversation.status !== 'running') {
                        t.conversationId = null;
                        transition(r, conversation.status === 'succeeded', conversation.reason || conversation.status);
                    }
                    return;
                }
                // The technical deadline covers approach/admission. Once admitted,
                // native NPCtalk owns generation, streaming and reply-window timing.
                if (host.now() - t.started >= a.timeout_ticks) { transition(r, false, 'TIMEOUT'); return; }
                if (!t.targetResolved) { t.target = target(r, a); t.targetResolved = true; }
                if ((a.target_ref === 'target' || a.target_selector || a.type === 'talk_to_npc') && !t.target) { transition(r, false, 'TARGET_NOT_FOUND_OR_AMBIGUOUS'); return; }
                if (t.target && !host.available(t.target, r.bindings.dimension)) { transition(r, false, 'TARGET_UNAVAILABLE'); return; }
                t.mover = a.type === 'talk_to_npc' && a.locomotion_mode === 'RECALL_TARGET' ? t.target : r.bindings.actor_uuid;
                var destination = a.type === 'talk_to_npc' && a.locomotion_mode === 'RECALL_TARGET' ? r.bindings.actor_uuid : t.target;
                var pos = a.target_ref === 'location' ? r.locations[a.location_id]
                    : destination ? host.position(destination) : { x: a.x, y: a.y, z: a.z, dimension: a.dimension || r.bindings.dimension };
                if (!pos || (a.target_ref === 'location' && !host.locationValid(r.bindings.actor_uuid, pos))) { transition(r, false, 'LOCATION_MISSING_OR_CHANGED'); return; }
                if (pos.dimension !== r.bindings.dimension) { transition(r, false, 'DIMENSION_MISMATCH'); return; }
                if (t.navigationId) {
                    var result = host.navigationResult(t.navigationId);
                    if (!result) { t.phase = 'moving'; return; }
                    t.navigationId = null;
                    if (result !== 'ARRIVED') { transition(r, false, result); return; }
                    if (!destination || host.distance(t.mover, pos) <= a.radius) t.arrived = true;
                }
                // A moving target can leave the sampled destination. Reissue only
                // after the old task's terminal event, under the original deadline.
                if (!t.arrived) {
                    t.navigationId = host.navigate(t.mover, pos, a, Math.max(1, a.timeout_ticks - (host.now() - t.started)));
                    t.phase = 'moving'; return;
                }
                if (a.type === 'approach_target') { transition(r, true, 'ARRIVED'); return; }
                t.conversationId = host.startConversation(r.bindings.observer_uuid, r.bindings.actor_uuid, t.target, a);
                if (!t.conversationId) { transition(r, false, 'CONVERSATION_REJECTED'); return; }
                t.phase = 'talking';
            } catch (e) { transition(r, false, String(e.message || e)); }
        }
        function tickCamera(r, action, task) {
            if (!host.cameraStart || !host.cameraQuery) throw new Error('CAMERA_BRIDGE_UNAVAILABLE');
            if (!task.cameraId) {
                if (action.type === 'cmdcam_stop_scene') {
                    host.cameraControl(r.bindings.actor_uuid, action.camera_execution_id, 'STOP');
                    task.cameraId = action.camera_execution_id; task.cameraStop = true;
                } else {
                    task.cameraId = task.executionId;
                    host.cameraStart(task.cameraId, Object.assign({}, r.bindings, { fsm_run_id: r.id,
                        scene_run_id: r.sceneRunId, scene_track_id: r.sceneTrackId }), action);
                }
                r.cameraExecutions = r.cameraExecutions || [];
                if (r.cameraExecutions.indexOf(task.cameraId) < 0) r.cameraExecutions.push(task.cameraId);
            }
            var view = host.cameraQuery(task.cameraId), players = view.players || [];
            task.phase = 'camera_' + view.cleanup_status;
            if (view.desired_control === 'PAUSE' && players.length && players.every(function (p) { return p.state === 'PAUSED' && !p.pendingControl; })) r.status = 'paused';
            if (view.desired_control === 'RESUME' && players.length && players.every(function (p) { return p.state === 'PLAYING' && !p.pendingControl; })) r.status = 'running';
            if (task.cameraStop) {
                if (view.cleanup_status === 'confirmed') { r.status = 'running'; transition(r, true, 'CAMERA_STOP_CONFIRMED'); }
                else if (view.cleanup_status === 'unconfirmed') { r.status = 'running'; transition(r, false, 'CAMERA_CLEANUP_UNCONFIRMED'); }
            } else if (view.business_status !== 'running') { r.status = 'running'; transition(r, view.business_status === 'succeeded', view.reason); }
        }
        function customResult(r, result) {
            if (!result || ['running', 'success', 'fallback'].indexOf(result.status) < 0) throw new Error('Invalid custom action result');
            if (result.reason != null && (typeof result.reason !== 'string' || result.reason.length > 256)) throw new Error('Custom result reason must be a string of at most 256 characters');
            if (result.status !== 'running') transition(r, result.status === 'success', result.reason || result.status);
        }
        function flush(id) {
            var r = runs[id]; if (!r) return null;
            for (var budget = 0; budget < 256; budget++) {
                var previousStage = r.stageKey, previousTask = r.task;
                tickRun(r);
                if (!r.immediate || r.status !== 'running' || host.now() < r.nextTick ||
                    (r.stageKey === previousStage && (r.task === previousTask || r.task))) return snapshot(r);
            }
            end(r, 'failed', 'IMMEDIATE_GRAPH_STEP_LIMIT');
            return snapshot(r);
        }
        function start(asset, entry, bindings, options) {
            if (host.checkDeployment) host.checkDeployment(asset, entry);
            options = options || {}; asset = JSON.parse(JSON.stringify(asset)); validate(asset, entry);
            if (asset.runtimeVersion === 'actions-2') asset = executionAsset(asset, graphForEntry(asset, entry));
            if (asset.behavior_mode && asset.behavior_mode.active !== true && !options.manual_test && !options.scene_run_id) throw Error('BEHAVIOR_MODE_INACTIVE');
            if (Object.keys(runs).filter(function (id) { return ['running', 'paused'].indexOf(runs[id].status) >= 0; }).length >= 16) throw new Error('Too many active runs');
            bindings = JSON.parse(JSON.stringify(bindings || {}));
            var plannedResources = inspectResources(asset, entry), resources = stageResources(asset, entry);
            var usesNumeric = Object.keys(asset.stages).some(function (key) {
                var capability = registry.get((asset.stages[key].action || {}).type);
                return capability && (capability.descriptor.runtime || {}).kind === 'numeric';
            });
            var lifecycle = readLifecycle(asset.lifecycle);
            if (lifecycle && (lifecycle.entry_condition || lifecycle.exit_condition) && !bindings.actor_uuid) throw new Error('Lifecycle condition requires actor_uuid');
            if(asset.data_interface)global.CchatFsmNumeric.inputValues(options.numeric_inputs || {},asset.data_interface);
            if(Object.keys(asset.stages).some(function(k){return (registry.get((asset.stages[k].action||{}).type)||{}).descriptor && (registry.get(asset.stages[k].action.type).descriptor.runtime || {}).kind==='native_control';}) && (!host.nativeControl || !host.nativeControl.available()))throw new Error('NATIVE_CAPABILITY_API_V1_REQUIRED');
            var executionContext=options.story_run_id?'story':options.scene_run_id?'scene':'fsm';
            Object.keys(asset.stages).forEach(function(key){var stage=asset.stages[key];[stage.action].concat(stage.on_enter || [],stage.on_exit || [],(stage.hooks || []).reduce(function(all,h){return all.concat(h.effects || []);},[])).forEach(function(a){if(a && global.CchatCapabilityContract.executionProfile(registry.get(a.type).descriptor).contexts.indexOf(executionContext)<0)throw new Error('CAPABILITY_CONTEXT_UNSUPPORTED:'+a.type);});});
            if (Object.keys(asset.stages).some(function (k) { var a = asset.stages[k].action; return a && !registry.get(a.type).builtin; }) && !lifecycle)
                throw new Error('Custom actions require bounded lifecycle');
            if (Object.keys(asset.stages).some(function (k) { var a = asset.stages[k].action; return a && !registry.get(a.type).builtin && registry.get(a.type).descriptor.uses_target; }) && !bindings.target_uuid)
                throw new Error('Capability requires target binding');
            if (lifecycle && [lifecycle.entry_condition, lifecycle.exit_condition].some(function (c) { return c && c.type.indexOf('player_') === 0; }) && !bindings.observer_uuid) throw new Error('Lifecycle condition requires observer_uuid');
            // Logical presence identities remain valid without a loaded body.
            // Only actions that actually need the actor may pin its dimension.
            if (bindings.actor_uuid && (resources.actor_required || resources.body)) {
                if (!host.available(bindings.actor_uuid)) throw new Error('Actor unavailable');
                var actorDimension = host.position(bindings.actor_uuid).dimension;
                if (bindings.dimension && bindings.dimension !== actorDimension) throw new Error('DIMENSION_MISMATCH');
                bindings.dimension = actorDimension;
            } else if (!bindings.actor_uuid && (plannedResources.actor_required || plannedResources.body)) throw new Error('Actor required for body or contextual actions');
            if (plannedResources.camera && !bindings.camera && options.scene_run_id) throw new Error('Fixed camera binding required');
            if (options.camera_only && !plannedResources.pure_camera) throw new Error('CAMERA_ONLY_RESOURCE_VIOLATION');
            if (bindings.camera) {
                var camera = bindings.camera;
                if (!Array.isArray(camera.viewer_uuids) || !camera.viewer_uuids.length || !camera.dimension ||
                    camera.viewer_uuids.some(function (id, index) { return typeof id !== 'string' || !id || camera.viewer_uuids.indexOf(id) !== index; })) throw new Error('INVALID_FIXED_CAMERA_BINDING');
                if (bindings.dimension && bindings.dimension !== camera.dimension) throw new Error('DIMENSION_MISMATCH');
                bindings.dimension = camera.dimension;
            }
            if (options.scene_run_id) {
                var fixedCondition = function (condition) { if (condition && condition.selector) throw new Error('SCENE_FIXED_BINDING_REQUIRED'); };
                if (asset.lifecycle) { fixedCondition(asset.lifecycle.entry_condition); fixedCondition(asset.lifecycle.exit_condition); }
                Object.keys(asset.stages).forEach(function (key) {
                    var stage = asset.stages[key];
                    [stage.action].concat(stage.on_enter || [], stage.on_exit || []).forEach(function (action) {
                        if (!action) return;
                        if (action.target_ref === 'hint' || ['nearest', 'entity_state', 'entry_state'].indexOf(action.companion_ref) >= 0) throw new Error('SCENE_FIXED_BINDING_REQUIRED');
                        fixedCondition(action.guard); fixedCondition(action.condition); fixedCondition(action.until_condition); fixedCondition(action.leader_condition);
                    });
                    (stage.hooks || []).forEach(function (hook) { fixedCondition(hook.condition); });
                });
            }
            if (options.scene_run_id) Object.keys(asset.stages).forEach(function (key) {
                var a = asset.stages[key].action || {};
                if (a.target_selector || a.players_selector || ['cmdcam_start_scene', 'cmdcam_stop_scene'].indexOf(a.type) >= 0) throw new Error('SCENE_FIXED_BINDING_REQUIRED');
                if (a.type === 'cmdcam_start_bound' && (!bindings.camera || a.mode !== 'path' && !bindings.camera.target_uuid || a.mode === 'path' && bindings.camera.target_uuid)) throw new Error('INVALID_FIXED_CAMERA_TARGET');
            });
            var entities = stageEntities(asset, entry, resources, bindings);
            var basePriority = Number.isFinite(options.priority) ? options.priority : 0;
            var manualPriorityBoost = options.manual_test === true && options.manual_priority_boost != null ? Number(options.manual_priority_boost) : 0;
            if (!Number.isInteger(manualPriorityBoost) || manualPriorityBoost < 0 || manualPriorityBoost > 1000)
                throw new Error('Invalid manual priority boost');
            var priority = basePriority + manualPriorityBoost;
            var id = host.id ? host.id() : 'run-' + (++serial);
            var r = { id: id, debugId: 'R' + (++runSerial), label: options.label || asset.assetId, asset: asset, bindings: bindings, sourceHash:asset.hash || options.source_hash || null,
                entities: entities, priority: priority, basePriority: basePriority, manualPriorityBoost: manualPriorityBoost, autoResume: options.auto_resume === true,
                resources: resources, resourceStage: entry, plannedResources: plannedResources, persistentWait:options.persistent_wait === true && !!options.scene_run_id, sceneRunId: options.scene_run_id || null, storyRunId: options.story_run_id || null, sceneTrackId: options.scene_track_id || null, pinned: !!options.scene_run_id,
                stageKey: entry, status: 'running', reason: '',
                started: host.now(), entered: null, lifecycle: lifecycle, nextTick: host.now(), history: [], task: null,
                locations: {}, searches: {}, remembered: [], hookTicks: {}, immediate: options.immediate === true,
                numeric: usesNumeric || options.numeric_inputs ? global.CchatFsmNumeric.create(options.numeric_inputs) : null, finalVariables: {},
                runCleanup: typeof options.cleanup === 'function' ? options.cleanup : null, seatLease: null,
                refreshDimension: options.refresh_dimension === true, operationContext: options.context || {}, eventCursor: host.eventCursor ? host.eventCursor() : 0 };
            // Old assets retain synchronous admission and ownership. Lifecycle
            // assets are accepted without touching native AI until entry succeeds.
            if (!lifecycle) checkClaim(r);
            try { if(host.nativeControl)host.nativeControl.open('fsm',id,options.scene_run_id || options.story_run_id); }
            catch(error) { release(r); throw error; }
            runs[id] = r;
            try { if (!lifecycle) enter(r); }
            catch (e) { end(r, 'failed', String(e.message || e)); throw e; }
            var terminal = Object.keys(runs).filter(function (key) { return !runs[key].pinned && runs[key].cleanupComplete && runs[key].nativeCleanupStatus==='confirmed' && sceneChildren(runs[key])==='confirmed' && ['running', 'paused'].indexOf(runs[key].status) < 0; });
            while (terminal.length > 32) delete runs[terminal.shift()];
            return id;
        }
        // Automatic mounts can resume bounded waits or re-enter an interrupted
        // navigation task. Side-effect actions are never restarted implicitly.
        function suspend(id, reason) {
            var r = runs[id]; if (!r || r.status !== 'running') return false;
            var a = r.asset.stages[r.stageKey].action || {};
            var nativeEffects = Object.keys(r.asset.stages).some(function (key) {
                var stage = r.asset.stages[key];
                return [stage.action].concat(stage.on_enter || [], stage.on_exit || [], (stage.hooks || []).reduce(function (all, hook) { return all.concat(hook.effects || []); }, [])).some(function (action) {
                    return action && ['native_capability_pause', 'native_capability_release'].indexOf(action.type) >= 0;
                });
            });
            if (nativeEffects || r.entered !== null && ['wait', 'meal_action', 'play_animation', 'approach_target', 'wait_condition'].indexOf(a.type) < 0) {
                end(r, 'cancelled', (reason || 'PREEMPTED') + ':REENTRY_UNSUPPORTED'); return false;
            }
            r.elapsed = r.task ? host.now() - r.task.started : r.resumedStarted == null ? 0 : host.now() - r.resumedStarted;
            r.resumeTask = r.resumeTask || !!r.task;
            var cleanupError = cleanTask(r);
            if (cleanupError) { r.taskCleanupError = cleanupError; end(r, 'failed', 'CLEANUP_FAILED:' + cleanupError); return false; }
            r.releaseCleanupError = release(r);
            if (r.releaseCleanupError) { end(r, 'failed', 'CLEANUP_FAILED:' + r.releaseCleanupError); return false; }
            if (music) music.release(r.id);
            r.musicContext = {status:'inactive',recipients:0};
            r.status = 'paused'; r.pausedAt = host.now(); r.pauseReason = reason || 'PREEMPTED'; return true;
        }
        return {
            start: start, validate: validate, inspectResources: inspectResources, suspend: suspend,
            restartSafe: function (asset, entry) {
                if (asset.runtimeVersion === 'actions-2') asset = executionAsset(asset, graphForEntry(asset, entry));
                // Re-admit only graphs with no durable or communicative effects.
                // All other interrupted admissions retain their ledger receipt.
                return Object.keys(asset.stages).every(function (key) {
                    var stage=asset.stages[key], action=stage.action;
                    return !stage.music_context && !(stage.on_enter || []).length && !(stage.on_exit || []).length && !(stage.hooks || []).length &&
                        (!action || ['wait','wait_condition','approach_target','play_animation','end'].indexOf(action.type)>=0);
                });
            },
            executionAsset: function (asset, graphId) {
                var graph = asset.execution_graphs && asset.execution_graphs[graphId];
                if (!graph) throw Error('EXECUTION_GRAPH_NOT_FOUND:' + graphId);
                validate(asset, graph.entry); return executionAsset(asset, graph);
            },
            pin: function (id) { if (runs[id]) runs[id].pinned = true; },
            unpin: function (id) { if (runs[id]) runs[id].pinned = false; },
            preflightControl: function (id, control) {
                var r = runs[id], expected = control === 'PAUSE' ? 'running' : 'paused';
                if (['PAUSE', 'RESUME'].indexOf(control) < 0 || !r || r.status !== expected) return { supported: false, reason: 'INVALID_STATE' };
                if (r.task && r.task.cameraId) {
                    var view = host.cameraQuery(r.task.cameraId), players = view.players || [], state = control === 'PAUSE' ? 'PLAYING' : 'PAUSED';
                    return { supported: view.business_status === 'running' && players.length > 0 && players.every(function (p) { return p.state === state && !p.pendingControl && p.started; }), reason: 'CAMERA_STATE_REQUIRES_CONFIRMATION' };
                }
                var action = r.asset.stages[r.stageKey].action || {};
                var supported = r.entered === null || ['wait', 'meal_action', 'invoke_scene'].indexOf(action.type) >= 0;
                if (control === 'RESUME' && r.entities.some(function (entity) { return owners[entity] || !host.available(entity, r.bindings.dimension) || host.conflict(entity, null, r.id, {request:controlRequest(r)}); })) supported = false;
                return { supported: supported, reason: supported ? '' : 'ACTION_CONTROL_UNSUPPORTED' };
            },
            matchesEntry: function (asset, bindings) {
                var c = readLifecycle(asset.lifecycle).entry_condition;
                if (!c) throw new Error('CONDITION_MOUNT_REQUIRES_ENTRY');
                return condition({ bindings: bindings }, c);
            },
            tick: function () { Object.keys(runs).forEach(function (id) { flush(id); }); },
            flush: flush,
            operationResult: function (id) { return runs[id] ? runs[id].operationContext.result || null : null; },
            get: function (id) { return runs[id] ? snapshot(runs[id]) : null; },
            list: function (filter) { return Object.keys(runs).filter(function (id) { return typeof filter !== 'function' || filter(runs[id]); }).map(function (id) { return snapshot(runs[id]); }); },
            owns: function (id) { return !!owners[id]; },
            ownsFlightLease: function (actorId, leaseOwner) {
                var r = runs[owners[actorId]];
                return !!(r && r.status === 'running' && r.task && r.task.flight && r.task.flight.owner === leaseOwner);
            },
            cancel: function (id, reason) { if (runs[id]) end(runs[id], 'cancelled', reason || 'CANCELLED'); },
            pause: function (id) {
                var r = runs[id]; if (!r || r.status !== 'running') return false;
                if (r.task && r.task.cameraId) {
                    var result = host.cameraControl(r.bindings.actor_uuid, r.task.cameraId, 'PAUSE');
                    var accepted = !!(result.control_results && result.control_results.length && result.control_results.every(function (c) { return c.accepted; }));
                    if (accepted) { r.musicPaused=true; if (music) music.release(r.id); r.musicContext={status:'inactive',recipients:0}; }
                    return accepted;
                }
                if (r.entered === null) { r.status = 'paused'; r.pausedAt = host.now(); return true; }
                var a = r.asset.stages[r.stageKey].action;
                if(a&&a.type==='invoke_scene'&&r.task&&r.task.sceneChild){var childPause=host.sceneInvocation.control(r.task.sceneChild,r.id,'PAUSE');if(!childPause.accepted)return false;r.status='paused';r.pausedAt=host.now();return true;}
                if (!a || ['wait', 'meal_action', 'play_animation'].indexOf(a.type) < 0) { end(r, 'cancelled', 'PREEMPTED'); return false; }
                r.elapsed = r.task ? host.now() - r.task.started : r.resumedStarted == null ? 0 : host.now() - r.resumedStarted;
                r.resumeTask = r.resumeTask || !!r.task;
                var cleanupError = cleanTask(r);
                if (cleanupError) { end(r, 'failed', 'CLEANUP_FAILED:' + cleanupError); return false; }
                r.releaseCleanupError = release(r);
                if (r.releaseCleanupError) { end(r, 'failed', 'CLEANUP_FAILED:' + r.releaseCleanupError); return false; }
                if (music) music.release(r.id);
                r.musicContext = {status:'inactive',recipients:0};
                r.status = 'paused'; r.pausedAt = host.now(); return true;
            },
            resume: function (id) {
                var r = runs[id]; if (!r || r.status !== 'paused') return false;
                if (r.autoResume && host.automaticBarrier && host.automaticBarrier(r.bindings.actor_uuid)) return false;
                if (r.task && r.task.cameraId) {
                    var result = host.cameraControl(r.bindings.actor_uuid, r.task.cameraId, 'RESUME');
                    var accepted = !!(result.control_results && result.control_results.length && result.control_results.every(function (c) { return c.accepted; }));
                    if (accepted) r.musicPaused=false;
                    return accepted;
                }
                if (checkLifecycle(r)) return false;
                if(r.task&&r.task.sceneChild){var childResume=host.sceneInvocation.control(r.task.sceneChild,r.id,'RESUME');if(!childResume.accepted)return false;r.task.started+=host.now()-r.pausedAt;r.status='running';r.nextTick=host.now();return true;}
                if (r.autoResume && r.lifecycle && r.lifecycle.entry_condition && !condition(r, r.lifecycle.entry_condition)) return false;
                if (r.entered === null) { r.status = 'running'; r.nextTick = host.now(); return true; }
                if (r.entities.some(function (entity) { return owners[entity] || !host.available(entity, r.bindings.dimension) || host.conflict(entity, null, r.id, {request:controlRequest(r)}); })) return false;
                try { r.entities.forEach(function (entity) { owners[entity] = id; host.claim(entity, id, {request:controlRequest(r)}); }); }
                catch (error) { end(r, 'failed', String(error.message || error)); return false; }
                r.status = 'running'; r.pauseReason = ''; r.nextTick = host.now();
                // Normal task initialization retains the saved timer but must
                // not replay the stage's already-applied entry effects.
                r.resumedStarted = host.now() - r.elapsed; r.task = null; return true;
            },
            dispose: function (reason) {
                var pending = [];
                Object.keys(runs).forEach(function (id) {
                    end(runs[id], 'cancelled', reason || 'CONTEXT_CLOSED');
                    if (snapshot(runs[id]).cleanup_status !== 'confirmed') pending.push(id);
                });
                if (pending.length) throw Error('RUNTIME_CLEANUP_UNCONFIRMED:' + pending.join(','));
            }
        };
    }
    global.createCchatActionRuntime = createRuntime;
})();
