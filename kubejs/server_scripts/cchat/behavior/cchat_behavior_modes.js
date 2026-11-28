// priority: 87
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional generic adapter: persisted author bindings, no character policy.
(function (root) {
    if (root.cchatBehaviorModes) root.cchatBehaviorModes.dispose();
    var records = {}, states = {}, context = '', admissions = {}, disposed = false;
    var observedPublication = null, observedBindings = {}, fragmentHandles = {};
    function rt() { return root.cchatDirectorRuntime; }
    var registryPath = 'kubejs/exported/cchat_behavior_modes.json';
    function registry() { return rt().readJson(registryPath) || { version: 1, bindings: {} }; }
    function matchesWorld(world) { return rt().matchesWorld ? rt().matchesWorld(world) : world === rt().worldId(); }
    function worldScope() { return rt().worldScope ? rt().worldScope() : rt().worldId(); }
    function branchKey(uuid, document) {
        var scope = worldScope();
        if (!scope) throw Error('WORLD_IDENTITY_UNAVAILABLE');
        var found = Object.keys(document.bindings || {}).filter(function (key) {
            var record = document.bindings[key];
            return matchesWorld(record.world_id) && record.id === 'branch:' + uuid;
        });
        if (found.length > 1) throw Error('WORLD_BINDING_MIGRATION_CONFLICT');
        return found[0] || scope + '|branch:' + uuid;
    }
    function stop(id, reason) {
        var control = fragmentHandles[id] || observedBindings[id] && observedBindings[id].manual_control;
        if (control && control.run_id) rt().cancel(control.run_id, reason);
        (records[id] || []).forEach(function (engine) { engine.halt(reason); });
        delete records[id];
    }
    function runIds(id) {
        var control = fragmentHandles[id] || observedBindings[id] && observedBindings[id].manual_control;
        var found = control ? (control.prior_run_ids || []).concat(control.run_id ? [control.run_id] : []) : [];
        (records[id] || []).forEach(function (engine) { var state = engine.state();
            (state.run_ids || (state.run_id ? [state.run_id] : [])).forEach(function (run) { if (found.indexOf(run) < 0) found.push(run); });
        });
        return found;
    }
    function pendingCleanup(record) {
        var pending = record.cleanup_pending;
        if (!pending) return [];
        if (pending.context_id !== rt().contextId) return (pending.run_ids || []).map(function (id) { return 'RUNTIME_CLEANUP_CONTEXT_CHANGED:' + id; });
        var errors = [];
        (pending.run_ids || []).forEach(function (id) {
            try { rt().cancel(id, 'INSTANCE_MODE_DISABLED'); } catch (error) { errors.push(String(error.message || error)); }
            var run = rt().get(id);
            if (!run || ['running','paused'].indexOf(run.status) >= 0 || run.cleanup_status !== 'confirmed') errors.push('RUNTIME_CLEANUP_UNCONFIRMED:' + id);
        });
        return errors;
    }
    function releaseBranchBindings(document, master, session) {
        var selected = Object.keys(document.bindings).filter(function (key) {
            var record = document.bindings[key];
            return matchesWorld(record.world_id) && record.branch && record.branch.master_uuid === master && record.branch.session_id === session;
        });
        if (!selected.length) return;
        selected.forEach(function (key) {
            var record = document.bindings[key], ids = runIds(key);
            if (!record.cleanup_pending) record.cleanup_pending = { context_id: rt().contextId, run_ids: ids };
            else ids.forEach(function (id) { if (record.cleanup_pending.run_ids.indexOf(id) < 0) record.cleanup_pending.run_ids.push(id); });
            if (record.active) record.control_revision = (record.control_revision || 0) + 1;
            record.active = false;
        });
        // Persist the admission barrier and handles before a halt can fail.
        rt().writeJson(registryPath, document);
        var errors = [];
        selected.forEach(function (key) {
            try { stop(key, 'BRANCH_MERGE_CLEANUP'); } catch (error) { errors.push(String(error.message || error)); }
            pendingCleanup(document.bindings[key]).forEach(function (error) { errors.push(error); });
        });
        if (errors.length) throw Error(errors.join('; '));
        selected.forEach(function (key) { delete states[key]; delete admissions[key]; delete document.bindings[key]; });
        rt().writeJson(registryPath, document);
        rt().writeJson(rt().worldId() + '/cchat-behavior-admissions.json', { version: 1, entries: admissions });
    }
    function barrier(uuid) {
        if (root.cchatStoryTaskControl && root.cchatStoryTaskControl.owner(uuid)) return 'STORY_TASK_MODE_ACTIVE';
        if (root.cchatSingletonTransit && root.cchatSingletonTransit.holds(uuid)) return 'SINGLETON_TRANSIT_ACTIVE';
        return '';
    }
    function bindings(record, asset, entry) {
        var actor = rt().find(record.bindings.actor_uuid), observer = rt().find(record.bindings.observer_uuid);
        if (!actor || !actor.isAlive() || String(actor.type) !== asset.actor.entity_id) throw Error('BEHAVIOR_ACTOR_UNAVAILABLE');
        if (record.branch) observer = (record.branch.participant_uuids || [record.bindings.observer_uuid]).map(function (uuid) { return rt().find(uuid); }).filter(function (player) {
            return player && player.isAlive() && String(player.level.dimension) === String(actor.level.dimension);
        })[0];
        var observerAvailable = observer && observer.isAlive() && String(observer.level.dimension) === String(actor.level.dimension);
        if (!observerAvailable && rt().inspectResources(asset, entry || asset.entry).observer_required) throw Error('BEHAVIOR_OBSERVER_UNAVAILABLE');
        return Object.assign({}, record.bindings, { observer_uuid: observerAvailable ? rt().entityId(observer) : null, dimension: String(actor.level.dimension) });
    }
    function instanceSelection(p, fields) {
        if (!p || Object.keys(p).sort().join(',') !== fields || !Number.isInteger(p.expected_generation) || p.expected_generation < 1 || !Number.isInteger(p.expected_control_revision) || p.expected_control_revision < 0) throw Error('INVALID_INSTANCE_MODE_CONTROL');
        if (!worldScope() || p.world_id !== worldScope()) throw Error('INSTANCE_WORLD_CHANGED');
        var document = registry(), selected, key;
        Object.keys(document.bindings).forEach(function (id) {
            var record = document.bindings[id];
            if (matchesWorld(record.world_id) && record.id === p.binding_id) {
                if (selected) throw Error('WORLD_BINDING_MIGRATION_CONFLICT');
                selected = record; key = id;
            }
        });
        if (!selected || selected.bindings.actor_uuid !== p.entity_uuid) throw Error('INSTANCE_BINDING_CHANGED');
        if (selected.generation !== p.expected_generation || (selected.control_revision || 0) !== p.expected_control_revision) throw Error('INSTANCE_MODE_REVISION_STALE');
        if (selected.branch) {
            var branch = rt().branchStatus(selected.branch.master_uuid, selected.branch.session_id);
            if (!branch || branch.state !== 'ACTIVE' || branch.branch_uuid !== p.entity_uuid) throw Error('INSTANCE_BRANCH_STATE_CHANGED');
        }
        return {document:document,record:selected,key:key};
    }
    function advanceFragment(id, record, document, retired, disabled) {
        var c = fragmentHandles[id] = record.manual_control, state = states[id] = {id:record.id,actor:record.actor,actor_uuid:record.bindings.actor_uuid,mode_id:record.mode_id,generation:record.generation,graph_ids:Object.keys(record.asset.execution_graphs),active:record.active===true,status:'manual_cleanup',error:''};
        function save() { rt().writeJson(registryPath, document); }
        function finish() { delete fragmentHandles[id]; delete record.manual_control; record.control_revision=(record.control_revision||0)+1; save(); state.status='waiting_automatic'; state.error=''; }
        // A closed runtime cannot retain resources or replay an old manual ticket.
        if (c.context_id !== rt().contextId) { finish(); return; }
        var graph = record.asset.execution_graphs[c.graph_id], blocked = barrier(record.bindings.actor_uuid);
        if (!record.active || disabled || retired.indexOf(c.graph_id)>=0 || blocked) c.cancel_requested = true;
        try {
            function awaitingCleanup(runId) {
                rt().cancel(runId,'MODE_FRAGMENT_HANDOFF');
                var run=rt().get(runId);
                return !run || ['running','paused'].indexOf(run.status)>=0 || run.cleanup_status!=='confirmed';
            }
            var prior = c.prior_run_ids || [], unconfirmed = prior.filter(awaitingCleanup);
            // Persist confirmed handoffs before their terminal runs can be evicted.
            if (unconfirmed.length !== prior.length) { c.prior_run_ids=unconfirmed.slice(); save(); }
            if (c.run_id && c.cancel_requested && awaitingCleanup(c.run_id)) unconfirmed.push(c.run_id);
            if (unconfirmed.length) { state.error='RUNTIME_CLEANUP_UNCONFIRMED:'+unconfirmed.join(','); return; }
            if (c.cancel_requested) { finish(); return; }
            if (!c.run_id) {
                var partition=rt().executionAsset(record.asset,c.graph_id);
                if(partition.behavior_mode)partition.behavior_mode=Object.assign({},partition.behavior_mode,{active:record.active===true});
                // Retain lifecycle guards; manual admission bypasses only the clock.
                c.run_id=rt().start(partition,graph.entry,bindings(record,record.asset,graph.entry),{label:graph.behavior_entry.name,priority:graph.priority,auto_resume:false});
                c.phase='running'; save();
            }
            var current=rt().get(c.run_id);
            if (!current) throw Error('MODE_FRAGMENT_RUN_MISSING');
            state.status='manual_'+current.status;
            if (['running','paused'].indexOf(current.status)<0 && current.cleanup_status==='confirmed') finish();
        } catch (error) {
            state.status='manual_failed'; state.error=String(error.message||error);
            // Hold admission until the operator requests a cleanup/retry.
        }
    }
    function reconcile() {
        if (context !== rt().contextId) { Object.keys(records).forEach(function (id) { stop(id, 'CONTEXT_CLOSED'); }); states={}; context = rt().contextId; var saved = rt().readJson(rt().worldId() + '/cchat-behavior-admissions.json'); admissions = saved && saved.version === 1 ? saved.entries || {} : {}; }
        var document = rt().readJson('kubejs/exported/cchat_behavior_modes.json'), desired = {}, reclaimed = false;
        // Monitoring projects the last reconciled configuration, without reading
        // the deployment registry again for each snapshot or list consumer.
        observedBindings = document && document.version === 1 ? document.bindings || {} : {};
        if (document && document.version === 1) Object.keys(document.bindings || {}).forEach(function (id) {
            var record = document.bindings[id];
            if (!record || !matchesWorld(record.world_id)) return;
            // Never mount two different deployments claiming the same binding.
            if (Object.keys(document.bindings).some(function (other) { return other !== id && matchesWorld(document.bindings[other].world_id) && document.bindings[other].id === record.id; })) {
                stop(id, 'WORLD_BINDING_MIGRATION_CONFLICT');
                states[id] = { id: record.id, actor: record.actor, actor_uuid: record.bindings.actor_uuid, mode_id: record.mode_id, graph_ids: [], generation: record.generation, active: record.active === true, status: 'blocked', error: 'WORLD_BINDING_MIGRATION_CONFLICT' };
                desired[id] = true; return;
            }
            if (record.branch) {
                var nativeRecord = rt().branchStatus(record.branch.master_uuid, record.branch.session_id);
                if (nativeRecord && nativeRecord.state === 'MERGED' && nativeRecord.branch_uuid === record.bindings.actor_uuid) {
                    try { releaseBranchBindings(document, record.branch.master_uuid, record.branch.session_id); }
                    catch (error) { desired[id] = true; states[id] = { id: record.id, actor: record.actor, actor_uuid: record.bindings.actor_uuid, mode_id: record.mode_id, graph_ids: [], generation: record.generation, active: false, status: 'blocked', cleanup_pending: true, error: String(error.message || error) }; }
                    return;
                }
                if (!nativeRecord || nativeRecord.state !== 'ACTIVE' || nativeRecord.branch_uuid !== record.bindings.actor_uuid) return;
            }
            desired[id] = true;
            if (fragmentHandles[id] && (!record.manual_control || fragmentHandles[id].run_id && fragmentHandles[id].run_id !== record.manual_control.run_id)) {
                var displaced = fragmentHandles[id], pending = (displaced.prior_run_ids||[]).concat(displaced.run_id?[displaced.run_id]:[]);
                var uncleared = pending.filter(function (runId) { rt().cancel(runId,'MODE_FRAGMENT_REPLACED'); var r=rt().get(runId); return r && (['running','paused'].indexOf(r.status)>=0||r.cleanup_status!=='confirmed'); });
                if (uncleared.length) { states[id]={id:record.id,actor:record.actor,actor_uuid:record.bindings.actor_uuid,mode_id:record.mode_id,graph_ids:[],generation:record.generation,active:record.active,status:'blocked',error:'RUNTIME_CLEANUP_UNCONFIRMED:'+uncleared.join(',')}; return; }
                delete fragmentHandles[id];
            }
            if (record.cleanup_pending) {
                var cleanupErrors = pendingCleanup(record);
                if (cleanupErrors.length) {
                    try { stop(id, 'INSTANCE_MODE_CLEANUP_PENDING'); } catch (error) { cleanupErrors.push(String(error.message || error)); }
                    states[id] = { id: record.id, actor: record.actor, actor_uuid: record.bindings.actor_uuid, mode_id: record.mode_id, graph_ids: [], generation: record.generation, active: record.active === true, status: 'blocked', cleanup_pending: true, error: cleanupErrors.join('; ') };
                    return;
                }
                delete record.cleanup_pending; reclaimed = true;
            }
            if (record.active && Object.keys(document.bindings).some(function (other) {
                var candidate = document.bindings[other];
                return other !== id && matchesWorld(candidate.world_id) && candidate.cleanup_pending && candidate.bindings.actor_uuid === record.bindings.actor_uuid;
            })) {
                stop(id, 'INSTANCE_MODE_CLEANUP_PENDING');
                states[id] = { id: record.id, actor: record.actor, actor_uuid: record.bindings.actor_uuid, mode_id: record.mode_id, graph_ids: [], generation: record.generation, active: true, status: 'blocked', error: 'INSTANCE_MODE_CLEANUP_PENDING' };
                return;
            }
            if (record.active && Object.keys(document.bindings).some(function (other) {
                var candidate = document.bindings[other];
                return other !== id && matchesWorld(candidate.world_id) && candidate.active && candidate.bindings.actor_uuid === record.bindings.actor_uuid;
            })) {
                stop(id, 'BEHAVIOR_BODY_BINDING_CONFLICT');
                states[id] = { id: record.id, actor: record.actor, actor_uuid: record.bindings.actor_uuid, mode_id: record.mode_id, graph_ids: [], generation: record.generation, active: true, status: 'blocked', error: 'BEHAVIOR_BODY_BINDING_CONFLICT' };
                return;
            }
            var retired = Object.keys(record.asset.execution_graphs || {}).filter(function (graphId) { var author=record.asset.authoring||{},source=author.scene_projections&&author.scene_projections[graphId],origin=author.admission_sources&&author.admission_sources[graphId];return rt().deployments && (rt().deployments.blocked('fsm', graphId)||source&&rt().deployments.blocked('scene',source)||origin&&rt().deployments.blocked('scene',origin.scene_id)); });
            var disabled = rt().deployments && rt().deployments.blocked('mode', record.mode_id);
            if (record.manual_control) { advanceFragment(id,record,document,retired,disabled); return; }
            var token = JSON.stringify([record, retired, disabled]);
            if (states[id] && states[id].token === token) return;
            stop(id, 'BEHAVIOR_MODE_CHANGED');
            states[id] = { token: token, id: record.id, actor: record.actor, actor_uuid: record.bindings.actor_uuid, mode_id: record.mode_id, generation: record.generation, graph_ids: Object.keys(record.asset.execution_graphs || {}), active: record.active === true, status: record.active ? 'loading' : 'inactive', error: '', engines: [] };
            try { root.cchatActorControl.releaseGraphs(rt().find(record.bindings.actor_uuid), states[id].graph_ids); }
            catch(error) { delete states[id].token; states[id].status='blocked'; states[id].error=String(error.message || error); return; }
            if (disabled) { states[id].status = rt().deployments.withdrawn('mode', record.mode_id) ? 'withdrawn' : 'disabled'; return; }
            if (!record.active) return;
            try {
                var asset = JSON.parse(JSON.stringify(record.asset));
                Object.keys(asset.execution_graphs || {}).forEach(function (graphId) { if (asset.execution_graphs[graphId].behavior_mode) asset.execution_graphs[graphId].behavior_mode.active = true; });
                // Withdrawn graphs never remount from a stale registry file.
                Object.keys(asset.execution_graphs || {}).forEach(function (graphId) {
                    var graph = asset.execution_graphs[graphId];
                    if (retired.indexOf(graphId)>=0) {
                        (graph.stage_keys || []).forEach(function (key) { delete asset.stages[key]; });
                        asset.transitions = (asset.transitions || []).filter(function (edge) { return graph.stage_keys.indexOf(edge.from) < 0; });
                        delete asset.execution_graphs[graphId];
                    }
                });
                states[id].mounted_graph_ids = Object.keys(asset.execution_graphs);
                records[id] = [];
                if (!Object.keys(asset.execution_graphs || {}).length) { states[id].status = 'withdrawn'; return; }
                var scheduled = Object.keys(asset.stages).some(function (key) { return asset.stages[key].schedule && asset.stages[key].schedule.is_active; });
                if (scheduled) {
                    var engine = root.createCchatScheduleEngine(rt(), {
                        bindings: function (value, observer, entry) { return bindings(record, value, entry); },
                        didRun: function (day, entry) {
                            var saved = admissions[id];
                            if (!saved || saved.generation !== record.generation || saved.day !== day || saved.entries.indexOf(entry)<0) return false;
                            var prior=saved.runs && saved.runs[entry], run=prior && prior.context_id===rt().contextId && rt().get(prior.id);
                            if (run && (run.status==='succeeded' || run.cleanup_status!=='confirmed')) return true;
                            if (rt().restartSafe(asset,entry)) return false;
                            throw Error('AUTOMATIC_RECOVERY_UNSUPPORTED:'+entry);
                        },
                        onAdmitted: function (day, entry, runId) {
                            var prior = admissions[id], next = prior && prior.generation === record.generation && prior.day === day ? { generation: record.generation, day: day, entries: prior.entries.concat([entry]) } : { generation: record.generation, day: day, entries: [entry] };
                            next.entries=next.entries.filter(function(value,index,all){return all.indexOf(value)===index;});
                            next.runs=Object.assign({},prior && prior.generation===record.generation && prior.day===day && prior.runs || {});
                            next.runs[entry]={id:runId,context_id:rt().contextId};
                            admissions[id] = next;
                            try { rt().writeJson(rt().worldId() + '/cchat-behavior-admissions.json', { version: 1, entries: admissions }); }
                            catch (error) { if (prior) admissions[id] = prior; else delete admissions[id]; throw error; }
                        }
                    });
                    engine.load(asset); records[id].push(engine);
                }
                Object.keys(asset.execution_graphs).forEach(function (graphId) {
                    var graph = asset.execution_graphs[graphId];
                    if (!graph.lifecycle || !graph.lifecycle.entry_condition) return;
                    // A scheduled graph already evaluates its lifecycle entry
                    // condition; mounting it again races two owners of one FSM.
                    if (graph.stage_keys.some(function (key) { var stage = asset.stages[key]; return stage.schedule && stage.schedule.is_active && !stage.is_passive_hook && !stage.is_fallback_branch; })) return;
                    var partition = rt().executionAsset(asset, graphId);
                    var condition = root.createCchatConditionEngine(rt(), { name: graph.name || graphId, priority: graph.priority, bindings: function (value) { return bindings(record, value); } });
                    condition.load(partition); records[id].push(condition);
                });
                states[id].status = 'mounted';
            } catch (error) { stop(id, 'BEHAVIOR_LOAD_FAILED'); states[id].status = 'failed'; states[id].error = String(error.message || error); }
        });
        Object.keys(states).forEach(function (id) { if (!desired[id]) { stop(id, 'BEHAVIOR_UNPUBLISHED'); delete states[id]; } });
        if (reclaimed) { rt().writeJson(registryPath, document); rt().writeJson(rt().worldId() + '/cchat-behavior-admissions.json', { version: 1, entries: admissions }); }
    }
    var api = {
        // Explicit branch selection reuses a published, validated mode asset.
        // No default mode or master binding is inherited or changed.
        prepareBranch: function (action, master) {
            var document = registry(), existing = document.bindings[branchKey(action.branch_uuid, document)];
            var mode = action.behavior_mode_id || '';
            if (existing && (!existing.branch || existing.mode_id !== mode || existing.branch.master_uuid !== master || existing.branch.session_id !== action.branch_session_id))
                throw Error('BRANCH_BEHAVIOR_CONFLICT');
            if (!mode) return null;
            if (rt().deployments && rt().deployments.blocked('mode', mode)) throw Error('BEHAVIOR_MODE_DISABLED');
            if (existing) return JSON.parse(JSON.stringify(existing));
            var candidates = Object.keys(document.bindings).map(function (key) { return document.bindings[key]; }).filter(function (record) {
                return !record.branch && matchesWorld(record.world_id) && record.mode_id === mode;
            });
            var local = candidates.filter(function (record) { return record.bindings.actor_uuid === master; });
            if (local.length) candidates = local;
            if (candidates.length !== 1) throw Error(candidates.length ? 'BEHAVIOR_MODE_BINDING_AMBIGUOUS' : 'BEHAVIOR_MODE_NOT_DEPLOYED');
            var source = candidates[0], body = rt().find(master);
            if (!body || String(body.type) !== source.asset.actor.entity_id) throw Error('BEHAVIOR_ACTOR_TYPE_MISMATCH');
            if (Object.keys(source.asset.execution_graphs || {}).some(function (id) { return rt().deployments && rt().deployments.blocked('fsm', id); }))
                throw Error('BEHAVIOR_GRAPH_DISABLED');
            var record = JSON.parse(JSON.stringify(source));
            record.id = 'branch:' + action.branch_uuid; record.actor = action.branch_uuid; record.active = true; record.control_revision = 0;
            record.world_id = worldScope();
            record.bindings = { actor_uuid: action.branch_uuid, observer_uuid: action.participant_uuids[0], dimension: action.dimension };
            record.branch = { master_uuid: master, session_id: action.branch_session_id, participant_uuids: action.participant_uuids.slice() };
            return record;
        },
        attachBranch: function (record) {
            var document = registry(), key = branchKey(record.bindings.actor_uuid, document); document.bindings[key] = record;
            rt().writeJson(registryPath, document); reconcile();
            var state = states[key];
            if (!state || state.status !== 'mounted') throw Error(state && state.error || 'BEHAVIOR_NOT_MOUNTED');
        },
        releaseBranch: function (master, session) {
            releaseBranchBindings(registry(), master, session);
        },
        // Optional author scripts choose transitions; the adapter only performs
        // the persisted selection and normal owned-run cleanup on next tick.
        activate: function (bindingId) {
            if (!rt()) throw Error('DIRECTOR_RUNTIME_UNAVAILABLE');
            var path = 'kubejs/exported/cchat_behavior_modes.json', document = rt().readJson(path), selected = null;
            Object.keys(document && document.bindings || {}).forEach(function (key) { var record = document.bindings[key]; if (matchesWorld(record.world_id) && record.id === bindingId) { if (selected) throw Error('WORLD_BINDING_MIGRATION_CONFLICT'); selected = record; } });
            if (!selected) throw Error('BEHAVIOR_BINDING_NOT_DEPLOYED');
            Object.keys(document.bindings).forEach(function (key) { var record = document.bindings[key]; if (matchesWorld(record.world_id) && (record.actor === selected.actor || record.bindings.actor_uuid === selected.bindings.actor_uuid) && record.active !== (record === selected)) { record.active = record === selected; record.control_revision = (record.control_revision || 0) + 1; } });
            rt().writeJson(path, document); reconcile();
            return api.list();
        },
        deactivate: function (bindingId) {
            if (!rt()) throw Error('DIRECTOR_RUNTIME_UNAVAILABLE');
            var path = 'kubejs/exported/cchat_behavior_modes.json', document = rt().readJson(path), found = false;
            Object.keys(document && document.bindings || {}).forEach(function (key) { var record = document.bindings[key]; if (matchesWorld(record.world_id) && record.id === bindingId) { if (record.active) record.control_revision = (record.control_revision || 0) + 1; record.active = false; found = true; } });
            if (!found) throw Error('BEHAVIOR_BINDING_NOT_DEPLOYED');
            rt().writeJson(path, document); reconcile(); return api.list();
        },
        setInstanceMode: function (p) {
            if (!p || Object.keys(p).sort().join(',') !== 'active,binding_id,entity_uuid,expected_control_revision,expected_generation,world_id' ||
                typeof p.active !== 'boolean' || !Number.isInteger(p.expected_generation) || p.expected_generation < 1 ||
                !Number.isInteger(p.expected_control_revision) || p.expected_control_revision < 0 ||
                typeof p.entity_uuid !== 'string' || !p.entity_uuid || typeof p.binding_id !== 'string' || !p.binding_id) throw Error('INVALID_INSTANCE_MODE_CONTROL');
            if (!worldScope() || p.world_id !== worldScope()) throw Error('INSTANCE_WORLD_CHANGED');
            var document = registry(), selected = null;
            Object.keys(document.bindings).forEach(function (key) { var record = document.bindings[key];
                if (matchesWorld(record.world_id) && record.id === p.binding_id) { if (selected) throw Error('WORLD_BINDING_MIGRATION_CONFLICT'); selected = record; }
            });
            if (!selected || selected.bindings.actor_uuid !== p.entity_uuid) throw Error('INSTANCE_BINDING_CHANGED');
            if (selected.generation !== p.expected_generation || (selected.control_revision || 0) !== p.expected_control_revision) throw Error('INSTANCE_MODE_REVISION_STALE');
            if (selected.branch) {
                var branch = rt().branchStatus(selected.branch.master_uuid, selected.branch.session_id);
                if (!branch || branch.state !== 'ACTIVE' || branch.branch_uuid !== p.entity_uuid) throw Error('INSTANCE_BRANCH_STATE_CHANGED');
            }
            if (p.active && rt().deployments && rt().deployments.blocked('mode', selected.mode_id)) throw Error('BEHAVIOR_MODE_DISABLED');
            var changed = [], priorRuns = [], affected = [];
            Object.keys(document.bindings).forEach(function (key) {
                var record = document.bindings[key];
                if (!matchesWorld(record.world_id) || !(record === selected || p.active && (record.actor === selected.actor || record.bindings.actor_uuid === selected.bindings.actor_uuid))) return;
                if (p.active && record.cleanup_pending) throw Error('INSTANCE_MODE_CLEANUP_PENDING');
            });
            Object.keys(document.bindings).forEach(function (key) {
                var record = document.bindings[key];
                if (!matchesWorld(record.world_id) || !(record === selected || p.active && (record.actor === selected.actor || record.bindings.actor_uuid === selected.bindings.actor_uuid))) return;
                var next = record === selected ? p.active : false;
                if (record.cleanup_pending) {
                    affected.push(record);
                    (record.cleanup_pending.run_ids || []).forEach(function (id) { if (priorRuns.indexOf(id) < 0) priorRuns.push(id); });
                }
                if (record.active === next) return;
                var ids = runIds(key);
                ids.forEach(function (id) { if (priorRuns.indexOf(id) < 0) priorRuns.push(id); });
                if (ids.length && !record.cleanup_pending) record.cleanup_pending = { context_id: rt().contextId, run_ids: ids };
                if (affected.indexOf(record) < 0) affected.push(record);
                record.active = next; record.control_revision = (record.control_revision || 0) + 1;
                changed.push({ binding_id: record.id, entity_uuid: record.bindings.actor_uuid, active: next, control_revision: record.control_revision });
            });
            // Persist intent before stopping a mount; a reload must not revive it.
            if (changed.length) rt().writeJson(registryPath, document);
            var errors = [];
            try { reconcile(); } catch (error) { errors.push(String(error.message || error)); }
            affected.forEach(function (record) { pendingCleanup(record).forEach(function (error) { if (errors.indexOf(error) < 0) errors.push(error); }); });
            return { entity_uuid: p.entity_uuid, binding_id: p.binding_id, generation: selected.generation, control_revision: selected.control_revision || 0,
                active: selected.active, configuration_committed: true, changed_bindings: changed, previous_runs: priorRuns,
                success: !errors.length, partial: !!errors.length, cleanup_status: errors.length ? 'unconfirmed' : 'confirmed', errors: errors,
                reason: errors.length ? '配置已保存；部分运行清理尚未确认' : p.active ? '已启用此实例行为配置；等待条件与调度准入' : '已禁用此实例行为配置并确认所属运行清理' };
        },
        triggerFragment: function (p) {
            var selected=instanceSelection(p,'binding_id,entity_uuid,entry_id,expected_control_revision,expected_generation,world_id'),record=selected.record;
            if (!record.active || record.cleanup_pending || record.manual_control) throw Error('MODE_FRAGMENT_CONTROL_BUSY');
            if (barrier(p.entity_uuid)) throw Error(barrier(p.entity_uuid));
            var graphId=Object.keys(record.asset.execution_graphs||{}).find(function(id){var g=record.asset.execution_graphs[id];return g.behavior_entry&&g.behavior_entry.id===p.entry_id;});
            if (!graphId) throw Error('MODE_FRAGMENT_ENTRY_NOT_PUBLISHED');
            var graph=record.asset.execution_graphs[graphId],author=record.asset.authoring||{},origin=author.admission_sources&&author.admission_sources[graphId],source=author.scene_projections&&author.scene_projections[graphId];
            if (rt().deployments && (rt().deployments.blocked('mode',record.mode_id)||rt().deployments.blocked('fsm',graphId)||source&&rt().deployments.blocked('scene',source)||origin&&rt().deployments.blocked('scene',origin.scene_id))) throw Error('MODE_FRAGMENT_WITHDRAWN');
            bindings(record,record.asset,graph.entry);
            record.manual_control={entry_id:p.entry_id,graph_id:graphId,context_id:rt().contextId,phase:'cleanup',prior_run_ids:runIds(selected.key)};
            record.control_revision=(record.control_revision||0)+1;
            rt().writeJson(registryPath,selected.document);
            // Capture every owned handle before removing the automatic mounts.
            var cleanupError='';
            try { stop(selected.key,'MODE_FRAGMENT_HANDOFF'); } catch (error) { cleanupError=String(error.message||error); }
            reconcile();
            var live=observedBindings[selected.key] && observedBindings[selected.key].manual_control;
            return {run_id:live&&live.run_id||null,cleanup_error:cleanupError,reason:'片段播放请求已接受；结束并确认清理后恢复当前模式自动准入',binding_id:record.id,entry_id:p.entry_id,control_revision:record.control_revision,accepted:true};
        },
        resumeAutomatic: function (p) {
            var selected=instanceSelection(p,'binding_id,entity_uuid,expected_control_revision,expected_generation,world_id'),record=selected.record;
            if (record.manual_control) { record.manual_control.cancel_requested=true; record.control_revision=(record.control_revision||0)+1; rt().writeJson(registryPath,selected.document); reconcile(); }
            var remaining=observedBindings[selected.key] && observedBindings[selected.key].manual_control;
            return {reason:remaining?'等待片段资源清理，尚未恢复自动准入':'已恢复自动准入；按当前游戏时间重新评估',binding_id:record.id,cleanup_status:remaining?'unconfirmed':'confirmed'};
        },
        owns: function (actorUuid, graphId) {
            return Object.keys(states).some(function (id) { var s = states[id]; return s.actor_uuid === actorUuid && s.graph_ids.indexOf(graphId) >= 0; });
        },
        list: function (filter) { return Object.keys(states).filter(function (id) { return typeof filter !== 'function' || filter(states[id]); }).map(function (id) { var s = states[id], binding = observedBindings[id] || {}; return { id: s.id, actor: s.actor, actor_uuid: s.actor_uuid, mode_id: s.mode_id, graph_ids: s.graph_ids, mounted_graph_ids: s.mounted_graph_ids || [], generation: s.generation, control_revision: binding.control_revision || 0, cleanup_pending: !!binding.cleanup_pending, active: s.active, status: s.status, error: s.error, run_ids: runIds(id), manual_control: binding.manual_control || null, fragment_entries: Object.keys(binding.asset && binding.asset.execution_graphs || {}).map(function(key){var g=binding.asset.execution_graphs[key];return g.behavior_entry?{id:g.behavior_entry.id,name:g.behavior_entry.name,graph_id:key}:null;}).filter(Boolean) }; }); },
        dispose: function () { disposed=true; Object.keys(observedBindings).forEach(function (id) { stop(id, 'CONTEXT_CLOSED'); }); states = {}; observedBindings = {}; context = ''; }
    };
    root.cchatBehaviorModes = api;
    ServerEvents.tick(function (event) {
        if (disposed || event.server.tickCount % 2 !== 0 || !rt()) return;
        var publication = rt().publicationRevision ? rt().publicationRevision() : '';
        if (publication === observedPublication && event.server.tickCount % 20 !== 0) return;
        observedPublication = publication;
        reconcile();
        Object.keys(records).forEach(function (id) {
            try {
                if (!states[id] || states[id].cleanup_pending || observedBindings[id] && observedBindings[id].manual_control) return;
                var blocked = barrier(states[id].actor_uuid);
                if (blocked) {
                    records[id].forEach(function (engine) { engine.yield(blocked); });
                    states[id].status = 'blocked'; states[id].error = blocked; return;
                }
                var actor = rt().find(states[id].actor_uuid);
                if (!actor) throw Error('BEHAVIOR_ACTOR_UNAVAILABLE');
                records[id].forEach(function (engine) { engine.tick(Number(actor.level.dayTime())); });
                states[id].error = ''; states[id].status = 'mounted';
            } catch (error) { states[id].error = String(error.message || error); }
        });
    });
    ServerEvents.unloaded(api.dispose);
})(typeof global !== 'undefined' ? global : globalThis);
