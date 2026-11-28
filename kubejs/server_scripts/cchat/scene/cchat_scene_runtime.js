// priority: 94
// SPDX-License-Identifier: AGPL-3.0-or-later
// Server-tick Scene coordinator. Child FSMs and cameras retain their own clocks.
(function () {
    function createRuntime(host) {
        var contract = global.CchatSceneContract, loaded = Object.create(null), runs = Object.create(null), requests = Object.create(null), settled = Object.create(null), disposed = false;
        function clone(value) { return JSON.parse(JSON.stringify(value)); }
        function terminal(status) { return ['succeeded', 'failed', 'cancelled'].indexOf(status) >= 0; }
        function persistent(run) { return run.bundle.policy.wait_mode === 'persistent-v1'; }
        function failAny(run) { return run.bundle.policy.failure_policy === 'FAIL_ANY'; }
        function failTrack(run, track) {
            if (failAny(run) && run.mode !== 'node' && run.bundle.scene.interface) {
                var exit = run.bundle.scene.interface.exits.filter(function (item) { return item.id === run.bundle.policy.failure_exit_id; })[0];
                run.exitId = exit.id;
                var state = run.flow.nodes[exit.node_id];
                state.status = 'completed'; state.result = 'failed'; state.completed_tick = run.elapsed;
            }
            finish(run, 'failed', track.result_missing ? 'FSM_RECORD_MISSING:' + track.id : 'TRACK_FAILED:' + track.id + ':' + (track.reason || track.action_status));
        }
        function waitExpired(run, node, elapsed) {
            // Explicit node deadlines remain opt-in; default narrative waits do not expire.
            return (!persistent(run) || node.timeout_ticks != null) && elapsed >= (node.timeout_ticks || run.bundle.policy.barrier_timeout_ticks);
        }
        function identity(value) { return value.assetId + ':' + value.generation + ':' + value.source_hash; }
        function sourceId(bundle){return bundle.authoring && bundle.authoring.source_scene_id || bundle.assetId;}
        function sourceDependencies(bundle){var ids=[sourceId(bundle)];(bundle.dependencies.scenes || []).forEach(function(child){ids=ids.concat(sourceDependencies(child));});(bundle.dependencies.fsms || []).forEach(function(dep){Object.keys(dep.asset.stages||{}).forEach(function(key){var a=dep.asset.stages[key].action;if(a&&a.type==='invoke_scene')ids=ids.concat(sourceDependencies(JSON.parse(a.call_json).bundle));});});return ids.filter(function(id,i){return ids.indexOf(id)===i;});}
        function snapshot(run) {
            return clone({ id: run.id, scene_run_id: run.id, scene_id: sourceId(run.bundle), scene_dependencies:sourceDependencies(run.bundle), asset_id: run.bundle.assetId, generation: run.bundle.generation, source_hash: run.bundle.source_hash,
                deployment_dependencies: (run.bundle.dependencies.fsms || []).map(function (dep) { return dep.asset.trace_graph_id || dep.id; }),
                context_id: run.contextId, request_id: run.requestId, creator_id: run.authority.creator_id, operator_uuid: run.authority.operator_uuid,
                diagnostic: run.authority.diagnostic_authorized === true, admission_succeeded: true,
                status: run.status, reason: run.reason, elapsed_tick: run.elapsed, started_tick: run.started, ended_tick: run.ended,
                cleanup_status: run.cleanup, body_cleanup_status: run.bodyCleanup, bindings: run.bindings, tracks: run.tracks, sync_points: run.syncs, lines: run.lines,
                runtime_variables:run.numeric?run.numeric.snapshot():run.finalVariables || {}, runtime_variables_released:!run.numeric,
                instance_outputs: run.instanceOutputs || {},
                runtimeVersion: run.bundle.runtimeVersion, flow: run.flow || null, locations: run.places || {},
                failure_policy: run.bundle.policy.failure_policy || 'FLOW',
                story_run_id: run.storyRunId || null, device_id: run.authority.device_id || null, entry_id: run.entryId || null, exit_id: run.exitId || null,
                parent_run_id: run.parentRunId || null, call_node_id: run.callNodeId || null, children: run.children || {},
                mode: run.mode || 'scene', checkpoint_id: run.checkpointId || null,
                restore_result: run.restoreResult || null,
                native_cleanup_error:run.nativeCleanupError || null, notification_error:run.notificationError || null, support: run.support, journal_error: run.journalError || null,
                named_checkpoints: run.namedCheckpoints || {} });
        }
        function record(run) {
            delete settled[run.id];
            try { host.record(snapshot(run)); }
            catch (error) { run.journalError = String(error.message || error); throw error; }
            // Stop polling only after cleanup and journal publication succeeded.
            // An explicit restore records a new waiting state and wakes this run.
            if (terminal(run.status) && run.cleanup === 'confirmed' && run.finishConfirmed
                    && !(run.restoreResult && run.restoreResult.status === 'waiting_cleanup')) settled[run.id] = true;
        }
        function load(bundle) {
            bundle = clone(bundle); var support = host.verify(bundle), result = Object.assign({ status: support.execution_supported ? 'loaded' : 'rejected',
                asset_id: bundle.assetId, generation: bundle.generation, source_hash: bundle.source_hash, context_id: host.contextId(), runtimeVersion: bundle.runtimeVersion }, support);
            if (support.execution_supported) {
                (bundle.dependencies.scenes || []).forEach(load);
                loaded[identity(bundle)] = { bundle: bundle, support: clone(support), result: clone(result) };
            }
            return clone(result);
        }
        function owned(id, authority) {
            host.authorize(authority); var run = runs[id]; if (!run) throw new Error('SCENE_RUN_NOT_FOUND');
            if (authority.server_command !== true && (run.authority.creator_id !== authority.creator_id || (run.authority.device_id && run.authority.device_id !== authority.device_id))) throw new Error('SCENE_OWNER_MISMATCH'); return run;
        }
        function rememberCameras(track, view) {
            (view.camera_execution_ids || []).forEach(function (id) { if (track.camera_execution_ids.indexOf(id) < 0) track.camera_execution_ids.push(id); });
        }
        function queryTrack(track) {
            // Once both business and cleanup facts were copied and the pin was
            // released, child history eviction must not erase that evidence.
            if (!track.fsm_run_id || track.released) return;
            var view;
            try { view = host.queryTrack(track.fsm_run_id); } catch (error) { track.query_error = String(error.message || error); }
            if (!view) { track.result_missing = true; track.body_cleanup_status = 'unconfirmed'; return; }
            track.result_missing = false; rememberCameras(track, view); track.fsm = clone(view);
            // Persist identities even if FAIL_ANY or cancellation prevents a next node.
            if (view.instance_outputs) track.instance_outputs = clone(view.instance_outputs);
            track.admitted = view.entered_tick != null; track.body_cleanup_status = terminal(view.status) ? (view.cleanup_status || (/CLEANUP_FAILED/.test(view.reason || '') ? 'unconfirmed' : 'confirmed')) : 'pending';
            track.ready = false; track.cameras = []; var natural = true, cleanup = 'confirmed';
            track.camera_execution_ids.forEach(function (id) {
                var camera;
                try { camera = host.cameraQuery(id); } catch (error) { camera = { execution_id: id, cleanup_status: 'unconfirmed', reason: String(error.message || error) }; }
                if (!camera) camera = { execution_id: id, cleanup_status: 'unconfirmed', reason: 'CAMERA_RECORD_MISSING' };
                track.cameras.push(clone(camera));
                if (camera.cleanup_status !== 'confirmed') cleanup = camera.cleanup_status === 'unconfirmed' || cleanup === 'unconfirmed' ? 'unconfirmed' : 'pending';
                var players = camera.players || [];
                if (camera.business_status !== 'succeeded' || camera.cleanup_status !== 'confirmed' || !players.length || !players.every(function (p) {
                    return p.started === true && (p.reason === 'NATURAL_END' || camera.input && camera.input.action && camera.input.action.soft_release === true && ['INPUT_RELEASED', 'DAMAGE_RELEASED'].indexOf(p.reason) >= 0) && p.cleanupConfirmed === true;
                })) natural = false;
                if (camera.business_status === 'failed' || camera.business_status === 'cancelled' || camera.cleanup_status === 'unconfirmed') track.camera_failure = camera.reason || 'CAMERA_CLEANUP_UNCONFIRMED';
            });
            if (track.camera_required && !track.camera_execution_ids.length && !terminal(view.status)) cleanup = 'pending';
            track.camera_cleanup_status = cleanup;
            if (track.cameras.length) {
                var latest = track.cameras[track.cameras.length - 1], players = latest.players || [];
                track.ready = latest.business_status === 'running' && players.length > 0 && players.every(function (p) { return p.started === true && p.state === 'PLAYING' && !p.pendingControl; });
            }
            if (view.status === 'succeeded' && (!track.camera_required || (track.camera_execution_ids.length > 0 && natural))) track.action_status = 'succeeded';
            else if (view.status === 'failed' || view.status === 'cancelled') { track.action_status = view.status; track.reason = view.reason || view.status; }
            else if (track.camera_failure) { track.action_status = 'failed'; track.reason = track.camera_failure; }
        }
        function cleanup(run) {
            var body = 'confirmed', camera = 'confirmed';
            var choiceSuspended = ['pausing', 'paused', 'resuming'].indexOf(run.status) >= 0;
            Object.keys(run.flow && run.flow.nodes || {}).forEach(function (nodeId) {
                var state = run.flow.nodes[nodeId], node = run.flowPlan.nodes[nodeId];
                if (node.type === 'choice' && state.offered && choiceSuspended && state.status === 'active') state.choice_suspend_pending = true;
                if (node.type !== 'choice' || !state.offered || state.choice_closed
                        || !terminal(run.status) && !state.choice_suspend_pending && ['completed', 'skipped'].indexOf(state.status) < 0) return;
                try {
                    if (host.closeChoice && host.closeChoice({ scene_run_id: run.id, node_id: nodeId,
                            player_uuid: run.bindings[node.participant_id].uuid }) !== true) throw new Error('FLOW_CHOICE_CLOSE_FAILED');
                    if (state.choice_suspend_pending && !terminal(run.status) && state.status === 'active') state.offered = false;
                    else state.choice_closed = true;
                    delete state.choice_close_error; delete state.choice_suspend_pending;
                } catch (error) { state.choice_close_error = String(error.message || error); body = 'unconfirmed'; }
            });
            Object.keys(run.children || {}).forEach(function (nodeId) {
                var info = run.children[nodeId], child = runs[info.id];
                if (!child) { info.cleanup_status = 'unconfirmed'; body = 'unconfirmed'; return; }
                info.status = child.status; info.cleanup_status = child.cleanup;
                if (child.cleanup !== 'confirmed') body = child.cleanup === 'unconfirmed' || body === 'unconfirmed' ? 'unconfirmed' : 'pending';
                if (terminal(run.status) && !terminal(child.status)) body = 'pending';
                Object.keys(child.instanceOutputs || {}).forEach(function (key) {
                    if (!run.instanceOutputs) run.instanceOutputs = {};
                    var declarations=run.bundle.scene.participants.filter(function(p){return p.binding==='runtime_result'&&p.result_source.node_id===nodeId&&p.result_source.participant_id===key;});
                    if(declarations.length)declarations.forEach(function(slot){if(!run.instanceOutputs[slot.id])run.instanceOutputs[slot.id]=Object.assign({},clone(child.instanceOutputs[key]),{lifetime:slot.lifetime||'persistent',owner_id:run.storyRunId||run.id});});
                    else run.instanceOutputs[nodeId + '/' + key] = clone(child.instanceOutputs[key]);
                });
            });
            run.tracks.forEach(function (track) {
                // Native creation is durable even when cancellation, FAIL_ANY
                // or pending cleanup prevents the producer's flow from advancing.
                run.bundle.scene.participants.filter(function (p) { return p.binding === 'runtime_result' && p.result_source.track_id === track.id; }).forEach(function (slot) {
                    var value = track.instance_outputs && track.instance_outputs[slot.result_source.stage_key];
                    if (!value || value.native_committed !== true) return;
                    if (!run.instanceOutputs) run.instanceOutputs = {};
                    if (!run.instanceOutputs[slot.id]) run.instanceOutputs[slot.id] = Object.assign({}, clone(value), { lifetime: slot.lifetime || 'persistent', owner_id: run.storyRunId || run.id });
                });
                if (!track.fsm_run_id) return;
                if (track.body_cleanup_status !== 'confirmed') body = track.body_cleanup_status === 'unconfirmed' || body === 'unconfirmed' ? 'unconfirmed' : 'pending';
                if (track.camera_cleanup_status !== 'confirmed') camera = track.camera_cleanup_status === 'unconfirmed' || camera === 'unconfirmed' ? 'unconfirmed' : 'pending';
            });
            run.bodyCleanup = body; run.cleanup = body === 'unconfirmed' || camera === 'unconfirmed' ? 'unconfirmed' : body === 'pending' || camera === 'pending' ? 'pending' : 'confirmed';
            if (terminal(run.status) && run.cleanup === 'confirmed') {
                try {
                    if (!run.finishConfirmed && host.finish) host.finish(run);
                    if (host.nativeControl) host.nativeControl.close(run.id);
                    run.finishConfirmed = true; run.nativeCleanupError = null;
                } catch (error) { run.cleanup = 'unconfirmed'; run.nativeCleanupError = String(error.message || error); }
            }
            if (terminal(run.status) && run.cleanup === 'confirmed') run.tracks.forEach(function (track) {
                if (track.fsm_run_id && !track.released) { host.releaseTrack(track.fsm_run_id); track.released = true; }
            });
        }
        function advanceLine(run,event,line) {
            if(line.status==='completed')return true;
            if(line.status==='pending') {
                line.status='submitting';record(run);
                line.receipt=clone(host.publishText(run.bundle,event,run.bindings,run.id));
                if(!line.receipt||!line.receipt.request_id)throw new Error('TEXT_QUEUE_REJECTED:'+event.id);
                line.status='queued';
            }
            var receipt=line.receipt;
            if(receipt.state==='QUEUED'||receipt.state==='DELIVERED') {
                receipt=host.textStatus(run.id,receipt.request_id);
                if(!receipt)throw new Error('TEXT_RECEIPT_MISSING:'+event.id);
                line.receipt=clone(receipt);
            }
            if(receipt.state==='QUEUED'||receipt.state==='DELIVERED') {line.status=receipt.state==='DELIVERED'?'submitted':'queued';return false;}
            if(receipt.state!=='COMPLETED'||receipt.recipients!==event.viewer_participant_ids.length||!(receipt.recipients>0))throw new Error(receipt.reason||'TEXT_NOT_COMPLETED:'+event.id);
            line.status='completed';line.completed_tick=run.elapsed;line.pacing_until_tick=run.elapsed+event.wait_ticks;
            return true;
        }
        function finish(run, status, reason) {
            if (terminal(run.status)) return;
            if(host.releaseTextOwner)host.releaseTextOwner(run.id);
            run.status = status; run.reason = reason || status; run.ended = host.now();
            Object.keys(run.children || {}).forEach(function (nodeId) {
                var child = runs[run.children[nodeId].id];
                if (child && !terminal(child.status)) finish(child, 'cancelled', 'PARENT_' + run.reason);
            });
            if (status === 'failed' && host.reportFailure) {
                try { host.reportFailure(run.bundle.scene.id, run.reason, run.bindings, snapshot(run)); }
                catch (notificationError) { run.notificationError = String(notificationError.message || notificationError); }
            }
            if (run.numeric) { run.finalVariables=run.numeric.snapshot(); run.numeric.release(); run.numeric = null; }
            if (run.flow && status !== 'succeeded') Object.keys(run.flow.nodes).forEach(function (id) {
                var state = run.flow.nodes[id]; if (state.status === 'active') { state.status = status; state.reason = run.reason; state.completed_tick = run.elapsed; }
            });
            if (status !== 'succeeded') run.tracks.forEach(function (track) {
                if (!track.fsm_run_id) {
                    if (track.action_status === 'pending') { track.action_status = 'cancelled'; track.reason = run.reason; }
                    return;
                }
                queryTrack(track);
                if (track.fsm && !terminal(track.fsm.status)) {
                    try { host.cancelTrack(track.fsm_run_id, 'SCENE_' + run.reason); }
                    catch (error) { track.cleanup_error = String(error.message || error); track.body_cleanup_status = 'unconfirmed'; }
                }
                queryTrack(track);
            });
            cleanup(run);
            if (status === 'succeeded' && host.reportCompletion) {
                try { host.reportCompletion(snapshot(run)); }
                catch (notificationError) { run.notificationError = String(notificationError.message || notificationError); }
            }
            // A failed independent journal cannot prevent local cancellation or
            // supervision of the original handles. Keep the error in snapshots.
            try { record(run); } catch (journalFailure) {}
        }
        function start(request, authority, parent, callNodeId) {
            var deployment = global.cchatDirectorRuntime && global.cchatDirectorRuntime.deployments;
            if (deployment) deployment.assertDocument('scene', request.asset_id);
            contract.request(request); host.authorize(authority);
            if (disposed || request.context_id !== host.contextId()) throw new Error('SCENE_CONTEXT_STALE');
            var key = contract.canonical([authority.creator_id, authority.device_id || '', request.request_id]), fingerprint = contract.canonical(request), previous = requests[key];
            if (previous) { if (previous.fingerprint !== fingerprint) throw new Error('SCENE_IDEMPOTENCY_CONFLICT'); return snapshot(runs[previous.id]); }
            var asset = loaded[request.asset_id + ':' + request.generation + ':' + request.source_hash];
            if (!asset) throw new Error('SCENE_NOT_LOADED');
            if (deployment) deployment.assertScene(asset.bundle);
            if (['scene-3','scene-4','scene-5'].indexOf(asset.bundle.runtimeVersion)<0 && (request.entry_id || request.flow_node_id || request.story_run_id)) throw new Error('SCENE_INTERFACE_VERSION_REQUIRED');
            var selection = asset.bundle.scene.interface ? contract.selectFlow(asset.bundle.scene, request.entry_id, request.mode || 'scene', request.flow_node_id) : null;
            var support = host.verify(asset.bundle);
            if (!support.execution_supported || !support.assets_loaded) throw new Error('SCENE_EXECUTION_UNSUPPORTED:' + support.reasons.join(';'));
            if (!support.acceptance_verified && authority.diagnostic_authorized !== true) throw new Error('SCENE_ACCEPTANCE_REQUIRED');
            if(request.numeric_inputs && ['scene-4','scene-5'].indexOf(asset.bundle.runtimeVersion)<0)throw new Error('SCENE_DATA_VERSION_REQUIRED');
            var initial=asset.bundle.scene.data_interface || request.numeric_inputs ? global.CchatFsmNumeric.inputValues(request.numeric_inputs || {},asset.bundle.scene.data_interface) : {};
            if (parent && (terminal(parent.status) || parent.contextId !== host.contextId())) throw Error('SCENE_PARENT_ENDED');
            var bindings = host.bind(asset.bundle, request.bindings, authority), now = host.now(), id = host.id();
            if (!id || runs[id]) throw new Error('SCENE_ID_COLLISION');
            // Admission is bounded. Retained unresolved records are never evicted
            // merely to make space for another run.
            if (Object.keys(runs).filter(function (id) { return !terminal(runs[id].status) || runs[id].cleanup !== 'confirmed'; }).length >= 16) throw new Error('SCENE_ACTIVE_LIMIT');
            var run = { numeric:Object.keys(initial).length?global.CchatFsmNumeric.create(initial):null, finalVariables:{}, id: id, requestId: request.request_id, contextId: host.contextId(), bundle: clone(asset.bundle), authority: clone(authority), bindings: bindings, support: support,
                storyRunId: request.story_run_id || null, entryId: selection && selection.entry_id, mode: request.mode || 'scene',
                status: 'running', reason: '', elapsed: 0, started: now, lastTick: now, ended: null, cleanup: 'confirmed', bodyCleanup: 'confirmed', namedCheckpoints: {},
                tracks: asset.bundle.scene.tracks.map(function (track) { return { id: track.id, action_status: 'pending', admitted: false, fsm_run_id: null,
                    camera_required: support.resources[track.id].camera === true, camera_execution_ids: [], cameras: [], ready: false, camera_cleanup_status: 'confirmed', body_cleanup_status: 'confirmed', barrier_released: track.on_complete !== 'wait_sync' }; }),
                syncs: asset.bundle.scene.sync_points.map(function (sync) { return { id: sync.id, status: 'pending', waiting_since_tick: null }; }),
                lines: asset.bundle.scene.dialogue.lines.map(function (line) { return { id: line.id, status: 'pending', submitted_tick: null, pacing_until_tick: null }; }) };
            if (asset.bundle.scene.flow) {
                run.places = host.bindLocations ? host.bindLocations(run.bundle, run.bindings, run.authority) : {};
                run.flowPlan = contract.validateFlow(asset.bundle.scene.flow, asset.bundle.scene);
                run.flowEntry = selection ? selection.entry : asset.bundle.scene.flow.entry;
                run.exitMap = selection ? selection.exits : null;
                run.flow = { nodes: {}, edges: {} };
                asset.bundle.scene.flow.nodes.forEach(function (node) {
                    var skipped = selection && !selection.selected[node.id];
                    run.flow.nodes[node.id] = { id: node.id, status: skipped ? 'skipped' : 'pending', active_tick: null, completed_tick: null, result: null };
                    if (skipped && node.type === 'track') trackById(run, node.ref).action_status = 'skipped';
                    if (skipped && node.type === 'dialogue') run.lines.filter(function (line) { return line.id === node.ref; })[0].status = 'skipped';
                    if (selection) {
                        run.flowPlan.incoming[node.id] = run.flowPlan.incoming[node.id].filter(function (edge) { return selection.selected[edge.source] && selection.selected[edge.target] && run.mode !== 'node'; });
                        run.flowPlan.outgoing[node.id] = run.flowPlan.outgoing[node.id].filter(function (edge) { return selection.selected[edge.source] && selection.selected[edge.target] && run.mode !== 'node'; });
                    }
                });
                asset.bundle.scene.flow.edges.forEach(function (edge) { run.flow.edges[edge.id] = selection && (run.mode === 'node' || !selection.selected[edge.source] || !selection.selected[edge.target]) ? 'skipped' : 'pending'; });
            }
            run.parentRunId = parent && parent.id; run.callNodeId = callNodeId || null; run.children = {};
            if(host.nativeControl)host.nativeControl.open('scene',id,run.parentRunId || run.storyRunId);
            try {
                if (host.captureCheckpoint) { var checkpoint = host.captureCheckpoint(run, authority); if (checkpoint) run.checkpointId = checkpoint.id; }
                record(run);
            } catch(error) {if(host.nativeControl)host.nativeControl.close(id);throw error;}
            runs[id] = run; requests[key] = { fingerprint: fingerprint, id: id }; return snapshot(run);
        }
        function trackById(run, id) { return run.tracks.filter(function (track) { return track.id === id; })[0]; }
        function resolveFlowNode(run, node, state, port, skipped) {
            state.status = skipped ? 'skipped' : 'completed'; state.result = skipped ? null : port; state.completed_tick = run.elapsed;
            if(!skipped&&run.bundle.scene.flow.session_semantics&&['snapshot_capture','snapshot_restore','tasks_clear','task_mode_enter','task_mode_exit'].indexOf(node.type)>=0&&port!=='success')run.unresolvedResult={status:'failed',reason:state.reason||'SESSION_CONTROL_FAILED:'+node.id};
            var edges = run.flowPlan.outgoing[node.id], selected = 0;
            edges.forEach(function (edge) { var taken = !skipped && edge.port === port; run.flow.edges[edge.id] = taken ? 'taken' : 'skipped'; if (taken) selected++; });
            if (skipped && node.type === 'track') trackById(run, node.ref).action_status = 'skipped';
            if (skipped && node.type === 'dialogue') run.lines.filter(function (line) { return line.id === node.ref; })[0].status = 'skipped';
            if (!skipped && run.mode === 'node' && ((node.type === 'track' && port !== 'success') || ['timeout', 'failure'].indexOf(port) >= 0)) finish(run, port === 'cancelled' ? 'cancelled' : 'failed', 'SCENE_NODE_RESULT:' + node.id + ':' + port);
            if (!skipped && run.mode === 'node' && port === 'fallback' && ['numeric_set','numeric_operation'].indexOf(node.type)>=0) finish(run,'failed',state.reason);
            if (!skipped && node.type !== 'end' && !selected && run.mode !== 'node') finish(run, 'failed', 'FLOW_RESULT_UNHANDLED:' + node.id + ':' + port);
        }
        function evaluateFlowCondition(run, condition) {
            if (condition.type === 'track_result') {
                var track = trackById(run, condition.track_id);
                if (!track || !terminal(track.action_status)) throw new Error('FLOW_RESULT_NOT_AVAILABLE:' + condition.track_id);
                return track.action_status === condition.result;
            }
            if (!host.evaluateCondition) throw new Error('FLOW_CONDITION_HOST_UNAVAILABLE');
            return host.evaluateCondition(condition, run.bindings, run.places || {}) === true;
        }
        function flowTrack(run, node, state) {
            var current = trackById(run, node.ref), spec = run.bundle.scene.tracks.filter(function (track) { return track.id === node.ref; })[0];
            if (current.result_missing) { finish(run, 'failed', 'FSM_RECORD_MISSING:' + node.ref); return null; }
            if (!persistent(run) && !terminal(current.action_status) && run.elapsed >= spec.end_tick) {
                current.deadline = true; current.reason = 'TRACK_WINDOW_DEADLINE';
                if (current.fsm_run_id) { host.cancelTrack(current.fsm_run_id, 'SCENE_TRACK_WINDOW_DEADLINE'); queryTrack(current); }
                current.action_status = 'failed';
            }
            if (current.action_status === 'pending' && run.elapsed >= spec.start_tick) {
                if (spec.channel === 'camera') {
                    var viewers = spec.viewer_participant_ids.map(function (id) { return run.bindings[id].uuid; });
                    if (run.tracks.some(function (other, index) {
                        var prior = run.bundle.scene.tracks[index];
                        return other.fsm_run_id && prior.channel === 'camera' && other.camera_cleanup_status !== 'confirmed'
                            && prior.viewer_participant_ids.some(function (id) { return viewers.indexOf(run.bindings[id].uuid) >= 0; });
                    })) return null;
                }
                try {
                    if(spec.numeric_inputs && Object.keys(spec.numeric_inputs).length && !run.numeric)run.numeric=global.CchatFsmNumeric.create();
                    var input=spec.numeric_inputs?global.CchatFsmNumeric.resolveInputs(run.numeric,spec.numeric_inputs):undefined;
                    current.fsm_run_id = host.startTrack(run.bundle, spec, run.bindings, run.authority, run.id, run.places,input,run.storyRunId);
                    current.action_status = 'running'; current.body_cleanup_status = 'pending'; current.camera_cleanup_status = current.camera_required ? 'pending' : 'confirmed'; queryTrack(current);
                } catch (error) { current.action_status = 'failed'; current.reason = String(error.message || error); }
            }
            if (current.deadline) current.action_status = 'failed';
            if (terminal(current.action_status) && current.body_cleanup_status === 'confirmed' && current.camera_cleanup_status === 'confirmed' && !current.instances_copied) {
                run.bundle.scene.participants.filter(function (p) { return p.binding === 'runtime_result' && p.result_source.track_id === spec.id; }).forEach(function (slot) {
                    var value = current.instance_outputs && current.instance_outputs[slot.result_source.stage_key];
                    if (!value || value.native_committed !== true) return;
                    if (!host.resolveInstanceResult) throw new Error('INSTANCE_RESULT_RESOLVER_UNAVAILABLE');
                    var binding = host.resolveInstanceResult(slot, value, run.authority);
                    if (run.bindings[slot.id]) throw new Error('INSTANCE_RESULT_REBIND_FORBIDDEN:' + slot.id);
                    run.bindings[slot.id] = binding;
                    if (!run.instanceOutputs) run.instanceOutputs = {};
                    run.instanceOutputs[slot.id] = Object.assign({}, clone(value), binding, { lifetime: slot.lifetime || 'persistent', owner_id: run.storyRunId || run.id });
                });
                current.instances_copied = true;
            }
            if (failAny(run) && ['failed', 'cancelled'].indexOf(current.action_status) >= 0) { failTrack(run, current); return null; }
            if (!terminal(current.action_status)) return null;
            if (current.fsm && !terminal(current.fsm.status)) { host.cancelTrack(current.fsm_run_id, 'SCENE_FLOW_TRACK_FAILED'); queryTrack(current); }
            if (current.body_cleanup_status === 'unconfirmed' || current.camera_cleanup_status === 'unconfirmed') {
                finish(run, 'failed', 'FLOW_TRACK_CLEANUP_UNCONFIRMED:' + node.ref); return null;
            }
            if (current.body_cleanup_status !== 'confirmed' || current.camera_cleanup_status !== 'confirmed') return null;
            if (current.deadline) current.action_status = 'failed';
            if(current.action_status==='succeeded' && spec.numeric_outputs && !current.outputs_copied){
                try{if(!run.numeric)run.numeric=global.CchatFsmNumeric.create();global.CchatFsmNumeric.copyOutputs(run.numeric,spec.numeric_outputs,current.fsm.runtime_variables);current.outputs_copied=true;}
                catch(error){current.action_status='failed';current.reason=String(error.message||error);}
            }
            if (failAny(run) && current.action_status === 'failed') { failTrack(run, current); return null; }
            return current.action_status === 'succeeded' ? 'success' : current.action_status === 'cancelled' && !current.deadline ? 'cancelled' : 'fallback';
        }
        function advanceSceneCall(run, node, state) {
            if (!state.child_run_id) {
                var bound = {};
                Object.keys(node.bindings).forEach(function (key) {
                    var value = run.bindings[node.bindings[key]];
                    if (value) bound[key] = { uuid: value.uuid, dimension: value.dimension };
                });
                if (node.numeric_inputs && !run.numeric) run.numeric = global.CchatFsmNumeric.create();
                var request = { request_id: host.id(), context_id: run.contextId, asset_id: node.asset_id,
                    generation: node.generation, source_hash: node.source_hash, bindings: bound };
                if (state.entry_id || node.entry_id) request.entry_id = state.entry_id || node.entry_id;
                if (run.storyRunId) request.story_run_id = run.storyRunId;
                if (node.numeric_inputs) request.numeric_inputs = global.CchatFsmNumeric.resolveInputs(run.numeric, node.numeric_inputs);
                try {
                    var child = start(request, run.authority, run, node.id);
                    state.child_run_id = child.id;
                    run.children[node.id] = { id: child.id, scene_id: node.asset_id, generation: node.generation, source_hash: node.source_hash, status: child.status, cleanup_status: child.cleanup_status };
                } catch (error) { state.reason = String(error.message || error); return 'fallback'; }
            }
            var current = runs[state.child_run_id];
            if (!current) throw Error('SCENE_CHILD_RECORD_MISSING:' + node.id);
            if (!terminal(current.status) && host.now() - state.active_server_tick >= node.deadline_ticks) {
                state.deadline = true; finish(current, 'cancelled', 'SCENE_CALL_DEADLINE:' + node.id);
            }
            if (!terminal(current.status) || current.cleanup !== 'confirmed') {
                if (current.cleanup === 'unconfirmed') { finish(run, 'failed', 'SCENE_CHILD_CLEANUP_UNCONFIRMED:' + node.id); }
                return null;
            }
            state.child_exit_id = current.exitId || null; state.reason = current.reason;
            if(run.bundle.scene.flow.session_semantics){
                if(current.status==='failed'&&current.bundle.policy.failure_policy==='FAIL_ANY'&&!run.stickyFailure)run.stickyFailure={status:'failed',reason:current.reason};
                if(current.status==='succeeded')run.unresolvedResult=null;
                else if(!run.unresolvedResult||current.status==='failed')run.unresolvedResult={status:current.status,reason:current.reason};
            }
            if(!state.instances_copied){
                run.bundle.scene.participants.filter(function(p){return p.binding==='runtime_result'&&p.result_source.node_id===node.id;}).forEach(function(slot){
                    var value=current.instanceOutputs&&current.instanceOutputs[slot.result_source.participant_id];
                    if(!value||value.native_committed!==true)return;
                    if(!host.resolveInstanceResult)throw Error('INSTANCE_RESULT_RESOLVER_UNAVAILABLE');
                    var binding=host.resolveInstanceResult(slot,value,run.authority);
                    if(run.bindings[slot.id]&&run.bindings[slot.id].uuid!==binding.uuid)throw Error('INSTANCE_RESULT_REBIND_FORBIDDEN:'+slot.id);
                    run.bindings[slot.id]=binding;run.instanceOutputs=run.instanceOutputs||{};
                    run.instanceOutputs[slot.id]=Object.assign({},clone(value),binding,{lifetime:slot.lifetime||'persistent',owner_id:run.storyRunId||run.id});
                });state.instances_copied=true;
            }
            if (node.numeric_outputs && !state.outputs_copied && !state.deadline) {
                if (!run.numeric) run.numeric = global.CchatFsmNumeric.create();
                var outputMap={};Object.keys(node.numeric_outputs).forEach(function(key){var exits=node.output_exits&&node.output_exits[key];if(exits?exits.indexOf(current.exitId)>=0:current.status==='succeeded')outputMap[key]=node.numeric_outputs[key];});
                global.CchatFsmNumeric.copyOutputs(run.numeric, outputMap, current.finalVariables || {}); state.outputs_copied = true;
            }
            if (state.deadline) return 'fallback';
            return node.result_ports && node.result_ports[current.exitId] || (current.status === 'succeeded' ? 'success' : current.status === 'cancelled' ? 'cancelled' : 'fallback');
        }
        function updateFlow(run, delta) {
            run.elapsed += delta;
            if (!persistent(run) && run.elapsed >= run.bundle.scene.timeline.end_tick) { finish(run, 'failed', 'SCENE_WINDOW_DEADLINE'); return; }
            var plan = run.flowPlan, flow = run.flow;
            for (var i = 0; i < plan.order.length && !terminal(run.status); i++) {
                var node = plan.nodes[plan.order[i]], state = flow.nodes[node.id];
                if (state.status === 'completed' || state.status === 'skipped') continue;
                if (state.status === 'pending') {
                    var incoming = plan.incoming[node.id];
                    if (node.id !== run.flowEntry) {
                        if (incoming.some(function (edge) { return flow.edges[edge.id] === 'pending'; })) {
                            if (incoming.some(function (edge) { return flow.edges[edge.id] === 'taken'; })) {
                                if (state.waiting_since_tick == null) state.waiting_since_tick = host.now();
                                if (waitExpired(run, node, host.now() - state.waiting_since_tick)) { finish(run, 'failed', 'FLOW_JOIN_DEADLINE:' + node.id); return; }
                            }
                            continue;
                        }
                        if (!incoming.some(function (edge) { return flow.edges[edge.id] === 'taken'; })) { resolveFlowNode(run, node, state, null, true); continue; }
                    }
                    var entries=incoming.filter(function(edge){return flow.edges[edge.id]==='taken'&&edge.entry_id;}).map(function(edge){return edge.entry_id;});
                    if(entries.some(function(entry){return entry!==entries[0];}))throw Error('SCENE_ENTRY_AMBIGUOUS:'+node.id);
                    state.entry_id=entries[0]||node.entry_id;
                    state.status = 'active'; state.active_tick = run.elapsed; state.active_server_tick = host.now();
                }
                var elapsed = run.elapsed - state.active_tick, waiting = host.now() - state.active_server_tick, timeout = node.timeout_ticks || run.bundle.policy.barrier_timeout_ticks, port = null;
                if (node.type === 'track') port = flowTrack(run, node, state);
                else if (node.type === 'fork' || node.type === 'join') port = 'success';
                else if (node.type === 'wait') { if (elapsed >= node.ticks) port = 'success'; }
                else if (node.type === 'condition') port = evaluateFlowCondition(run, node.condition) ? 'true' : 'false';
                else if (global.CchatFsmNumeric && global.CchatFsmNumeric.isNumeric(node)) {
                    // Same finite, instance-local evaluator as FSM. Compare errors
                    // terminate; assignment/arithmetic errors follow fallback.
                    if (!run.numeric) run.numeric = global.CchatFsmNumeric.create();
                    try { var numericResult = run.numeric.execute(node); port = numericResult.success ? 'success' : 'fallback'; state.reason = numericResult.reason; }
                    catch (numericError) { state.reason = String(numericError.message || numericError); if (node.type === 'numeric_compare') throw numericError; port = 'fallback'; }
                }
                else if (node.type === 'scene_call') port = advanceSceneCall(run, node, state);
                else if (node.type === 'ready') {
                    if (trackById(run, node.ref).ready) port = 'success';
                    else if (waiting >= timeout) port = 'timeout';
                } else if (node.type === 'choice') {
                    if (!state.offered) {
                        if (!host.offerChoice || host.offerChoice({ scene_run_id: run.id, node_id: node.id, player_uuid: run.bindings[node.participant_id].uuid, prompt: node.prompt, options: clone(node.options) }) !== true) throw new Error('FLOW_CHOICE_DELIVERY_FAILED:' + node.id);
                        state.offered = true;
                    }
                    if (state.answer) port = state.answer;
                    else if (waitExpired(run, node, waiting)) port = 'timeout';
                } else if (['snapshot_capture', 'snapshot_restore', 'tasks_clear', 'task_mode_enter', 'task_mode_exit'].indexOf(node.type) >= 0) {
                    if (!state.request_id) state.request_id = host.id();
                    try {
                        if (!host.control) throw new Error('SCENE_CONTROL_UNAVAILABLE');
                        var controlResult = host.control(run, node, state, run.authority);
                        state.control_result = controlResult && clone(controlResult);
                        if (controlResult && controlResult.status === 'pending') {
                            if (waitExpired(run, node, waiting)) { state.reason = 'FLOW_CONTROL_DEADLINE'; port = 'failure'; }
                        } else if (!controlResult || controlResult.status !== 'succeeded') {
                            state.reason = controlResult && controlResult.reason || 'FLOW_CONTROL_FAILED'; port = 'failure';
                        } else port = 'success';
                    } catch (error) { state.reason = String(error.message || error); port = 'failure'; }
                } else if (node.type === 'dialogue') {
                    var event = run.bundle.scene.dialogue.lines.filter(function (line) { return line.id === node.ref; })[0], lineState = run.lines.filter(function (line) { return line.id === node.ref; })[0];
                    if (run.elapsed >= event.at_tick && state.ready_wait_server_tick == null) state.ready_wait_server_tick = host.now();
                    if(run.elapsed>=event.at_tick&&(!event.ready_track_id||trackById(run,event.ready_track_id).ready)) {
                        try{advanceLine(run,event,lineState);}catch(error){lineState.status='failed';lineState.reason=String(error.message||error);throw error;}
                    }
                    if(lineState.status==='completed'&&run.elapsed>=lineState.pacing_until_tick)port='success';
                    else if(lineState.status!=='completed'&&state.ready_wait_server_tick!=null&&waitExpired(run,node,host.now()-state.ready_wait_server_tick)){finish(run,'failed','FLOW_DIALOGUE_DEADLINE:'+node.id);return;}
                } else if (node.type === 'end') {
                    if (run.exitMap) {
                        var exit = run.exitMap[node.id];
                        if (run.exitId && run.exitId !== exit) { finish(run, 'failed', 'SCENE_EXIT_AMBIGUOUS'); return; }
                        run.exitId = exit;
                    }
                    if (node.result !== 'succeeded') { state.result = node.result; state.status = 'completed'; finish(run, node.result, 'FLOW_END:' + node.id); return; }
                    port = 'success';
                }
                if (port !== null && !terminal(run.status)) resolveFlowNode(run, node, state, port, false);
            }
            if (terminal(run.status)) return;
            cleanup(run);
            if (Object.keys(flow.nodes).every(function (id) { return ['completed', 'skipped'].indexOf(flow.nodes[id].status) >= 0; }) && run.cleanup === 'confirmed') {var unresolved=run.stickyFailure||run.unresolvedResult;finish(run,unresolved?unresolved.status:'succeeded',unresolved?unresolved.reason:'SCENE_FLOW_COMPLETED');}
            else { run.status = 'running'; record(run); }
        }
        function choose(id, nodeId, answer, playerUuid) {
            var run = runs[id], node = run && run.flowPlan && run.flowPlan.nodes[nodeId], state = run && run.flow && run.flow.nodes[nodeId];
            if (!run || terminal(run.status) || !node || node.type !== 'choice' || !state || ['active', 'completed'].indexOf(state.status) < 0 || !state.offered) throw new Error('FLOW_CHOICE_STATE');
            if (run.contextId !== host.contextId() || !host.available(run.bindings[node.participant_id])) throw new Error('FLOW_CHOICE_STATE');
            if (run.bindings[node.participant_id].uuid !== String(playerUuid).toLowerCase()) throw new Error('FLOW_CHOICE_PLAYER');
            var option = node.options.filter(function (item) { return item.id === answer; })[0];
            if (state.answer) { if (state.answer !== answer) throw new Error('FLOW_CHOICE_ALREADY_ANSWERED'); return { accepted: true, scene_run_id: id, node_id: nodeId, answer: answer, name: option.name }; }
            if (state.status !== 'active' || run.status !== 'running' || waitExpired(run, node, host.now() - state.active_server_tick)
                || !persistent(run) && host.now() - run.started >= run.bundle.policy.max_ticks) throw new Error('FLOW_CHOICE_STATE');
            if (!option) throw new Error('FLOW_CHOICE_OPTION');
            state.answer = answer; state.answer_player_uuid = playerUuid; record(run);
            return { accepted: true, scene_run_id: id, node_id: nodeId, answer: answer, name: option.name };
        }
        function controlConfirmed(track, control) {
            if (!track.fsm || terminal(track.fsm.status)) return true;
            if (track.fsm.status !== (control === 'PAUSE' ? 'paused' : 'running')) return false;
            if (!track.cameras.length) return true;
            var active = track.cameras.filter(function (camera) { return camera.cleanup_status !== 'confirmed'; });
            return active.every(function (camera) { return (camera.players || []).length && camera.players.every(function (player) {
                return player.state === (control === 'PAUSE' ? 'PAUSED' : 'PLAYING') && !player.pendingControl;
            }); });
        }
        function update(run) {
            if (settled[run.id]) return;
            run.tracks.forEach(queryTrack); cleanup(run);
            if (terminal(run.status)) { advanceRestore(run); record(run); return; }
            var now = host.now(), delta = Math.max(0, now - run.lastTick); run.lastTick = now;
            if (run.contextId !== host.contextId()) { finish(run, 'cancelled', 'CONTEXT_CHANGED'); return; }
            if (!persistent(run) && now - run.started >= run.bundle.policy.max_ticks) { finish(run, 'failed', 'SCENE_SUPERVISION_DEADLINE'); return; }
            // Child capabilities, text, input and control nodes validate their
            // own live participants. An inactive/virtual identity is not a lost Scene.
            var failed = run.tracks.filter(function (track) { return track.result_missing || (!run.flow || failAny(run)) && ['failed', 'cancelled'].indexOf(track.action_status) >= 0; })[0];
            if (failed) { failTrack(run, failed); return; }
            if (run.status === 'pausing' || run.status === 'resuming') {
                var control = run.status === 'pausing' ? 'PAUSE' : 'RESUME';
                if (now - run.controlStarted >= run.bundle.policy.control_timeout_ticks) { finish(run, 'failed', 'CONTROL_CONFIRMATION_DEADLINE'); return; }
                var childrenReady = Object.keys(run.children || {}).every(function (nodeId) { var child = runs[run.children[nodeId].id]; return child && (terminal(child.status) || child.status === (control === 'PAUSE' ? 'paused' : 'running')); });
                if (childrenReady && run.tracks.every(function (track) { return !track.fsm_run_id || controlConfirmed(track, control); })) run.status = control === 'PAUSE' ? 'paused' : (run.beforePause || 'running');
                record(run); return;
            }
            if (run.status === 'paused') { record(run); return; }
            if (run.flow) { updateFlow(run, delta); return; }
            if (run.status !== 'waiting_sync') {
                var next = run.elapsed + delta;
                run.bundle.scene.sync_points.forEach(function (sync, index) { if (run.syncs[index].status !== 'released' && sync.tick >= run.elapsed && sync.tick < next) next = sync.tick; });
                run.elapsed = next;
            }
            // Query actual results before checking half-open track windows.
            for (var i = 0; i < run.tracks.length; i++) {
                var state = run.tracks[i], track = run.bundle.scene.tracks[i];
                if (state.action_status !== 'succeeded' && run.elapsed >= track.end_tick) { finish(run, 'failed', 'TRACK_WINDOW_DEADLINE:' + track.id); return; }
                if (state.action_status === 'succeeded' && !state.completion_handled) {
                    state.completion_handled = true;
                    if (track.on_complete === 'cancel_scene') { finish(run, 'cancelled', 'TRACK_COMPLETION_CANCEL:' + track.id); return; }
                }
            }
            if (run.elapsed >= run.bundle.scene.timeline.end_tick && (run.tracks.some(function (track) { return track.action_status !== 'succeeded'; }) || run.lines.some(function (line) { return line.status === 'pending'; }))) {
                finish(run, 'failed', 'SCENE_WINDOW_DEADLINE'); return;
            }
            for (var j = 0; j < run.tracks.length; j++) {
                var current = run.tracks[j], spec = run.bundle.scene.tracks[j];
                if (current.action_status !== 'pending' || spec.start_tick > run.elapsed) continue;
                // Another camera segment for the same actual player must release
                // its native lease first. Channel names confer no permission.
                if (spec.channel === 'camera') {
                    var viewers = spec.viewer_participant_ids.map(function (id) { return run.bindings[id].uuid; });
                    var waiting = run.tracks.some(function (other, index) {
                        var prior = run.bundle.scene.tracks[index];
                        return other.fsm_run_id && prior.channel === 'camera' && other.camera_cleanup_status !== 'confirmed'
                            && prior.viewer_participant_ids.some(function (id) { return viewers.indexOf(run.bindings[id].uuid) >= 0; });
                    });
                    if (waiting) continue;
                }
                try {
                    current.fsm_run_id = host.startTrack(run.bundle, spec, run.bindings, run.authority, run.id, run.places, undefined, run.storyRunId);
                    current.action_status = 'running'; current.body_cleanup_status = 'pending'; current.camera_cleanup_status = current.camera_required ? 'pending' : 'confirmed';
                    queryTrack(current);
                } catch (error) { current.action_status = 'failed'; current.reason = String(error.message || error); finish(run, 'failed', 'TRACK_ADMISSION_FAILED:' + spec.id + ':' + current.reason); return; }
                if (current.result_missing || ['failed', 'cancelled'].indexOf(current.action_status) >= 0) { finish(run, 'failed', 'TRACK_ADMISSION_FAILED:' + spec.id); return; }
            }
            for (var k = 0; k < run.lines.length; k++) {
                var line = run.lines[k], event = run.bundle.scene.dialogue.lines[k];
                if (line.status === 'completed' || event.at_tick > run.elapsed) continue;
                if (event.ready_track_id && !trackById(run, event.ready_track_id).ready) {
                    var ready = trackById(run, event.ready_track_id);
                    if (ready.action_status === 'succeeded') { finish(run, 'failed', 'CAMERA_READY_MISSED:' + event.id); return; }
                    continue;
                }
                try { advanceLine(run,event,line); }
                catch(error){line.status='failed';line.reason=String(error.message||error);finish(run,'failed','TEXT_PUBLISH_FAILED:'+event.id);return;}
            }

            var blocked = false;
            run.bundle.scene.sync_points.forEach(function (sync, index) {
                var state = run.syncs[index]; if (state.status === 'released' || sync.tick > run.elapsed) return;
                if (sync.track_ids.every(function (id) { return trackById(run, id).action_status === 'succeeded'; })) {
                    state.status = 'released'; state.released_tick = now;
                    run.bundle.scene.tracks.forEach(function (track, index) { if (track.completion_sync_id === sync.id) run.tracks[index].barrier_released = true; });
                } else {
                    blocked = true; state.status = 'waiting'; if (state.waiting_since_tick == null) state.waiting_since_tick = now;
                    if (now - state.waiting_since_tick >= run.bundle.policy.barrier_timeout_ticks) finish(run, 'failed', 'BARRIER_DEADLINE:' + sync.id);
                }
            });
            if (terminal(run.status)) return;
            run.status = blocked ? 'waiting_sync' : 'running'; cleanup(run);
            if (run.tracks.every(function (track) { return track.action_status === 'succeeded' && track.barrier_released; })
                && run.syncs.every(function (sync) { return sync.status === 'released'; })
                && run.lines.every(function (line) { return line.status === 'completed' && run.elapsed >= line.pacing_until_tick; }) && run.cleanup === 'confirmed') finish(run, 'succeeded', 'SCENE_COMPLETED');
            else record(run);
        }
        function control(id, authority, command) {
            var run = owned(id, authority);
            if (command === 'RESUME') {
                var deployment = global.cchatDirectorRuntime && global.cchatDirectorRuntime.deployments;
                if (deployment) {
                    deployment.assertScene(run.bundle);
                }
            }
            if ((command === 'PAUSE' && ['running', 'waiting_sync'].indexOf(run.status) < 0) || (command === 'RESUME' && run.status !== 'paused')) return { accepted: false, reason: 'SCENE_CONTROL_STATE', scene_run_id: id };
            run.tracks.forEach(queryTrack);
            var active = run.tracks.filter(function (track) { return track.fsm_run_id && track.fsm && !terminal(track.fsm.status); });
            for (var i = 0; i < active.length; i++) {
                var check = host.preflightControl(active[i].fsm_run_id, command);
                if (!check || check.supported !== true) return { accepted: false, reason: check && check.reason || 'CONTROL_UNSUPPORTED', track_id: active[i].id, scene_run_id: id };
            }
            if (command === 'PAUSE') run.beforePause = run.status;
            var childIds = Object.keys(run.children || {});
            for (var c = 0; c < childIds.length; c++) {
                var child = runs[run.children[childIds[c]].id];
                if (!child || terminal(child.status) || child.status === (command === 'PAUSE' ? 'paused' : 'running')) continue;
                var response = control(child.id, authority, command);
                if (!response.accepted) { finish(run, 'failed', 'SCENE_CHILD_CONTROL_FAILED:' + child.id); return response; }
            }
            run.status = command === 'PAUSE' ? 'pausing' : 'resuming'; run.controlStarted = host.now();
            cleanup(run);
            for (var j = 0; j < active.length; j++) {
                try { if (host.controlTrack(active[j].fsm_run_id, command) !== true) throw new Error('CONTROL_REJECTED'); }
                catch (error) { finish(run, 'failed', 'PARTIAL_CONTROL_FAILURE:' + active[j].id + ':' + String(error.message || error)); return { accepted: false, reason: run.reason, scene_run_id: id }; }
            }
            try { record(run); } catch (error) { finish(run, 'failed', 'SCENE_JOURNAL_FAILED:' + String(error.message || error)); return { accepted: false, reason: run.reason, scene_run_id: id }; }
            return { accepted: true, status: run.status, scene_run_id: id };
        }
        function advanceRestore(run) {
            if (!run.restoreResult || run.restoreResult.status !== 'waiting_cleanup' || run.cleanup !== 'confirmed') return;
            try {
                host.authorize(run.restoreAuthority);
                run.restoreResult = Object.assign({ request_id: run.restoreResult.request_id, checkpoint_id: run.checkpointId }, host.restoreCheckpoint(run.checkpointId, run.restoreResult.request_id, run.restoreAuthority));
            } catch (error) { run.restoreResult = { request_id: run.restoreResult.request_id, status: 'failed', reason: String(error.message || error) }; }
        }
        function restore(id, requestId, authority) {
            var run = owned(id, authority);
            if (!requestId || !run.checkpointId || !host.restoreCheckpoint) throw new Error('CHECKPOINT_UNAVAILABLE');
            if (run.restoreResult && run.restoreResult.request_id === requestId && run.restoreResult.status === 'restored') return clone(run.restoreResult);
            if (run.restoreResult && run.restoreResult.status === 'waiting_cleanup' && run.restoreResult.request_id !== requestId) throw new Error('CHECKPOINT_RESTORE_BUSY');
            if (!terminal(run.status)) finish(run, 'cancelled', 'CHECKPOINT_RESTORE');
            run.restoreAuthority = clone(authority); run.restoreResult = { request_id: requestId, checkpoint_id: run.checkpointId, status: 'waiting_cleanup' };
            cleanup(run); record(run); advanceRestore(run); record(run); return clone(run.restoreResult);
        }
        return {
            finishInstanceOutputs: function (outputs, execution) {
                if (!host.finishInstanceOutputs && Object.keys(outputs || {}).length) throw Error('INSTANCE_LIFECYCLE_API_UNAVAILABLE');
                if (host.finishInstanceOutputs) host.finishInstanceOutputs(outputs, execution);
            },
            bindParticipants:function(participants,bindings,authority){host.authorize(authority);return host.bind({scene:{participants:participants}},bindings,authority);},
            prepare: function (bundle, bindings, authority) { host.authorize(authority); var support = host.verify(bundle); if (!support.execution_supported || !support.assets_loaded) throw new Error('SCENE_EXECUTION_UNSUPPORTED:' + support.reasons.join(';')); return { support: support, bindings: host.bind(bundle, bindings, authority) }; },
            prepareDeferred: function (bundle, bindings, authority, deferred) {
                host.authorize(authority); var support = host.verify(bundle);
                if (!support.execution_supported || !support.assets_loaded) throw new Error('SCENE_EXECUTION_UNSUPPORTED:' + support.reasons.join(';'));
                var projected = clone(bundle);
                projected.scene.participants = projected.scene.participants.filter(function (p) { return deferred.indexOf(p.id) < 0; });
                return {support: support, bindings: host.bind(projected, bindings, authority)};
            },
            restore: restore,
            invokeFromFsm: function (parentId, call, bindings, numericInputs, execution) {
                var parent = host.queryFsmParent && host.queryFsmParent(parentId);
                if (!parent || parent.status !== 'running' || parent.action_type !== 'invoke_scene' || parent.body_entities.length) throw Error('SCENE_FSM_PARENT_INVALID');
                var owner = parent.scene_run_id && runs[parent.scene_run_id];
                var authority = owner ? clone(owner.authority) : {creator_id:'behavior:'+parentId,server_command:true,context_id:host.contextId()};
                var result = load(call.bundle);
                if(result.status!=='loaded')throw Error('SCENE_CHILD_LOAD_REJECTED:'+result.reasons.join(';'));
                var bound = {}, sources = bindings.participant_bindings || {};
                if(bindings.actor_uuid)sources.self={uuid:bindings.actor_uuid,dimension:bindings.dimension};
                if(bindings.observer_uuid)sources.observer={uuid:bindings.observer_uuid,dimension:bindings.dimension};
                if(bindings.target_uuid)sources.target={uuid:bindings.target_uuid,dimension:bindings.dimension};
                Object.keys(call.bindings || {}).forEach(function(key){var value=sources[call.bindings[key]];if(value)bound[key]={uuid:value.uuid,dimension:value.dimension};});
                var request = {request_id:host.id(),context_id:host.contextId(),asset_id:call.bundle.assetId,generation:call.bundle.generation,source_hash:call.bundle.source_hash,bindings:bound};
                if(Object.keys(numericInputs || {}).length)request.numeric_inputs=numericInputs;
                if(call.entry_id)request.entry_id=call.entry_id;
                if(execution.story_run_id)request.story_run_id=execution.story_run_id;
                return start(request,authority,{id:parentId,contextId:host.contextId(),status:parent.status},execution.stage_key);
            },
            controlFromFsm: function(parentId,id,command){var run=runs[id];if(!run||run.parentRunId!==parentId)throw Error('SCENE_PARENT_OWNER_MISMATCH');return control(id,run.authority,command);},
            cancelFromFsm: function (parentId, id) {
                var run = runs[id];
                if(!run || run.parentRunId!==parentId)throw Error('SCENE_PARENT_OWNER_MISMATCH');
                if(!terminal(run.status))finish(run,'cancelled','FSM_PARENT_CANCELLED');
                return snapshot(run);
            },
            load: load, start: function (request, authority) { return start(request, authority, null, null); }, choose: choose, get: function (id) { return runs[id] ? snapshot(runs[id]) : null; },
            list: function (filter) { return Object.keys(runs).filter(function (id) { return typeof filter !== 'function' || filter(runs[id]); }).map(function (id) { return snapshot(runs[id]); }); },
            loaded: function () { return Object.keys(loaded).map(function (key) { return clone(loaded[key].result); }); },
            tick: function () { Object.keys(runs).forEach(function (id) { try { update(runs[id]); } catch (error) { finish(runs[id], 'failed', 'SCENE_HOST_ERROR:' + String(error.message || error)); } }); },
            cancel: function (id, authority) { var run = owned(id, authority); finish(run, 'cancelled', 'USER_CANCELLED'); return snapshot(run); },
            pause: function (id, authority) { return control(id, authority, 'PAUSE'); }, resume: function (id, authority) { return control(id, authority, 'RESUME'); },
            dispose: function (reason) { disposed = true; Object.keys(runs).forEach(function (id) { finish(runs[id], 'cancelled', reason || 'SCRIPT_DISPOSED'); }); }
        };
    }
    global.createCchatSceneRuntime = createRuntime;
})();
