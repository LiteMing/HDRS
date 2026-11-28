// priority: 95
// SPDX-License-Identifier: AGPL-3.0-or-later
(function (root) {
    var clone = function (v) { return JSON.parse(JSON.stringify(v)); };
    function terminal(s) { return ['succeeded','failed','cancelled'].indexOf(s) >= 0; }
    root.createCchatStoryRuntime = function (host) {
        var loaded = {}, runs = {}, requests = {}, settled = {}, disposed = false;
        function snapshot(run) {
            // Project before copying: the immutable bundle can contain every
            // nested Scene/FSM and is never part of the public run snapshot.
            var out = {};
            Object.keys(run).forEach(function (key) {
                if (['bundle','authority','restore_authority','numeric'].indexOf(key) < 0) out[key] = run[key];
            });
            out.mode_id = run.bundle.authoring && run.bundle.authoring.source_mode_id || null;
            out.deployment_dependencies = (run.bundle.dependencies.scenes || []).map(function (scene) {
                return { scene_id: scene.assetId, graph_ids: (scene.dependencies.fsms || []).map(function (dep) { return dep.asset.trace_graph_id || dep.id; }) };
            });
            out.runtime_variables = run.numeric ? run.numeric.snapshot() : run.finalVariables || {};
            out.runtime_variables_released = !run.numeric;
            return clone(out);
        }
        function collectInstances(run) {
            run.children.forEach(function (child) {
                var view = host.scene.get(child.scene_run_id);
                Object.keys(view && view.instance_outputs || {}).forEach(function (slot) {
                    var value = view.instance_outputs[slot];
                    if (!value || value.native_committed !== true) return;
                    var declaration = (run.bundle.story.participants || []).filter(function (p) { return p.binding === 'runtime_result' && p.result_source.node_id === child.node_id && p.result_source.participant_id === slot; })[0];
                    if (!run.lifecycle_outputs) run.lifecycle_outputs = {};
                    var key = JSON.stringify([value.master_uuid, value.branch_session_id, value.uuid]);
                    if (!run.lifecycle_outputs[key]) run.lifecycle_outputs[key] = Object.assign({}, clone(value), { lifetime: declaration && declaration.lifetime || value.lifetime || 'persistent', owner_id: run.id });
                    else if(declaration)run.lifecycle_outputs[key].lifetime=declaration.lifetime||'persistent';
                    if (!declaration || !terminal(view.status)) return;
                    if (!run.instance_outputs) run.instance_outputs = {};
                    if (run.bindings[declaration.id] && run.bindings[declaration.id].uuid !== value.uuid) throw Error('STORY_INSTANCE_REBIND_FORBIDDEN:' + declaration.id);
                    run.instance_outputs[declaration.id] = run.lifecycle_outputs[key];
                    run.bindings[declaration.id] = { uuid: value.uuid, dimension: value.dimension, kind: 'agent' };
                });
            });
        }
        function record(run) {
            delete settled[run.id];
            collectInstances(run);
            if (terminal(run.status)) {
                if (run.numeric) { run.finalVariables = run.numeric.snapshot(); run.numeric.release(); run.numeric = null; }
                if (run.children.every(function (c) { var child = host.scene.get(c.scene_run_id); return child && terminal(child.status) && child.cleanup_status === 'confirmed'; })) {
                    try {
                        if (host.scene.finishInstanceOutputs) host.scene.finishInstanceOutputs(run.lifecycle_outputs || {}, { story_run_id: run.id });
                        else if (Object.keys(run.lifecycle_outputs || {}).some(function (key) { return run.lifecycle_outputs[key].lifetime === 'temporary'; })) throw Error('INSTANCE_LIFECYCLE_API_UNAVAILABLE');
                        if (host.finish) host.finish(run);
                        run.cleanup_status = 'confirmed'; run.native_cleanup_status = 'confirmed'; run.native_cleanup_error = null;
                    } catch (error) { run.native_cleanup_status = 'unconfirmed'; run.native_cleanup_error = String(error.message || error); run.cleanup_status = 'unconfirmed'; }
                } else run.cleanup_status = 'unconfirmed';
            }
            if (host.record) host.record(snapshot(run));
            // Stop polling only after cleanup AND publication succeeded. Late
            // cleanup and pending restores must still be retried on later ticks.
            if (terminal(run.status) && run.cleanup_status === 'confirmed' && run.native_cleanup_status === 'confirmed'
                    && !(run.restore_result && run.restore_result.status === 'waiting_cleanup')) settled[run.id] = true;
        }
        function failRun(run,error){
            run.reason=String(error.message || error);run.cancel_result='failed';run.status=run.children.length?'cancelling':'failed';
            run.children.forEach(function(c){try{host.scene.cancel(c.scene_run_id,Object.assign({},run.authority,{cleanup_only:true}));}catch(cancelError){run.cleanup_status='unconfirmed';run.cleanup_error=String(cancelError.message || cancelError);}});
            if(!run.children.length)run.ended_tick=host.now();
            try{record(run);}catch(journalError){run.journal_error=String(journalError.message || journalError);}
        }
        function authorize(a) { if (!a || !host.authorize(a)) throw new Error('STORY_AUTHORIZATION_REQUIRED'); }
        function own(run, a) { authorize(a); if (!run || (!a.server_command && (run.creator_id !== a.creator_id || (run.device_id && run.device_id !== a.device_id)))) throw new Error('STORY_OWNER_MISMATCH'); }
        function traceExit(run, source, port, edge, kind, reason) {
            run.transitions.push({source:source,port:port,target:edge?edge.target:null,edge_id:edge?edge.id:null,entry_id:edge?edge.entry_id:null,tick:host.now(),branch_kind:kind,reason:reason || ''});
            if(run.transitions.length>256){run.transitions.shift();run.transitions_dropped++;}
        }
        function rememberUnsuccessful(run,status,reason) {
            // Cleanup controls may succeed without recovering the failed Story work.
            // Keep the first failure, upgrading a cancellation if recovery itself fails.
            if(!run.unresolved_result || (run.unresolved_result.status!=='failed' && status==='failed'))
                run.unresolved_result={status:status,reason:reason || '',node_id:run.node_id};
        }
        function load(bundle) {
            root.CchatStoryContract.validate(bundle);
            var unhashed = clone(bundle); delete unhashed.source_hash;
            if (host.sha256(root.CchatSceneContract.canonical(unhashed)) !== bundle.source_hash) throw new Error('STORY_HASH_MISMATCH');
            var receipts = bundle.dependencies.scenes.map(function (s) { return host.scene.load(s); });
            var ready = receipts.every(function (r) { return r.status === 'loaded' && r.execution_supported === true; });
            var result = {asset_id:bundle.assetId,generation:bundle.generation,source_hash:bundle.source_hash,runtimeVersion:bundle.runtimeVersion,context_id:host.contextId(),status:ready?'loaded':'rejected',execution_supported:ready,scenes:receipts};
            if (!ready) {
                result.reasons = [];
                receipts.forEach(function (r) {
                    if (r.status === 'loaded' && r.execution_supported === true) return;
                    var reasons = (r.reasons || []).slice();
                    if (r.reason && reasons.indexOf(r.reason) < 0) reasons.push(r.reason);
                    if (!reasons.length) reasons.push('SCENE_LOAD_REJECTED');
                    reasons.forEach(function (reason) { result.reasons.push(r.asset_id + ':' + reason); });
                });
                result.reason = result.reasons.join('; ');
            }
            if (ready) loaded[bundle.source_hash] = clone(bundle);
            return result;
        }
        function child(run, nodeId, entryId) {
            var plan = root.CchatStoryContract.validate(run.bundle), node = plan.nodes[nodeId], bundle = plan.scenes[node.scene_id], bindings = {};
            run.node_id=nodeId;
            if(root.CchatStoryContract.isControl(node)){
                run.control={node_id:nodeId,request_id:host.id(),status:'pending'};run.steps.push(run.control);record(run);return;
            }
            run.control=null;
            Object.keys(node.bindings).forEach(function (slot) {
                var declaration=(bundle.scene && bundle.scene.participants || []).filter(function(p){return p.id===slot;})[0];
                if(declaration && declaration.binding==='runtime_result')return;
                var value = run.bindings[node.bindings[slot]];
                // Internal resolved bindings include kind; Scene requests accept
                // only the identity fields and resolve kind from their declaration.
                if (value) bindings[slot] = { uuid: value.uuid, dimension: value.dimension };
            });
            // Journal the request before admission. A journal failure cannot replay effects.
            var requestId = host.id(); run.node_id = nodeId; run.pending_child_request_id = requestId; record(run);
            var request = {request_id:requestId,asset_id:bundle.assetId,generation:bundle.generation,source_hash:bundle.source_hash,
                context_id:run.context_id,bindings:bindings,entry_id:entryId || node.entry_id,mode:run.mode==='node'?'node':'scene',
                story_run_id:run.id};
            if(node.numeric_inputs){if(!run.numeric)run.numeric=root.CchatFsmNumeric.create();request.numeric_inputs=root.CchatFsmNumeric.resolveInputs(run.numeric,node.numeric_inputs);}
            if(run.mode==='node')request.flow_node_id=run.flow_node_id;
            var result = host.scene.start(request, run.authority);
            run.children.push({node_id:nodeId,scene_run_id:result.id || result.scene_run_id,request_id:requestId});
            run.pending_child_request_id = null; record(run);
        }
        function start(request, authority) {
            var deployment = root.cchatDirectorRuntime && root.cchatDirectorRuntime.deployments;
            if (deployment) deployment.assertDocument('story', request.asset_id);
            authorize(authority); if (disposed) throw new Error('STORY_DISPOSED');
            root.CchatSceneContract.object(request,['request_id','asset_id','generation','source_hash','context_id','bindings','mode','node_id','flow_node_id'],'story.request');
            if (!request.request_id || request.context_id !== host.contextId()) throw new Error('STORY_CONTEXT_MISMATCH');
            var key = authority.creator_id + ':' + (authority.device_id || '') + ':' + request.request_id, fingerprint = root.CchatSceneContract.canonical(request);
            if (requests[key]) { if (requests[key].fingerprint !== fingerprint) throw new Error('STORY_REQUEST_REUSED'); return snapshot(runs[requests[key].id]); }
            var bundle = loaded[request.source_hash];
            if(deployment&&bundle&&bundle.authoring&&bundle.authoring.source_mode_id)deployment.assertDocument('mode',bundle.authoring.source_mode_id);
            if (!bundle || bundle.assetId !== request.asset_id || bundle.generation !== request.generation) throw new Error('STORY_NOT_LOADED');
            if (deployment) (bundle.dependencies.scenes || []).forEach(function (scene) {
                deployment.assertScene(scene);
            });
            var mode = request.mode || 'chain', plan = root.CchatStoryContract.validate(bundle), node = request.node_id || bundle.story.entry;
            if (['chain','scene','node'].indexOf(mode)<0 || !plan.nodes[node] || (mode==='node' && (!request.flow_node_id || root.CchatStoryContract.isControl(plan.nodes[node]))) || (mode!=='node' && request.flow_node_id)) throw new Error('STORY_MODE_INVALID');
            var bindings = clone(request.bindings || {}), required = {};
            var generated={};(bundle.story.participants || []).forEach(function(p){if(p.binding==='runtime_result')generated[p.id]=p;});
            (bundle.story.participants || []).forEach(function(p){required[p.id]=true;});
            bundle.story.nodes.forEach(function (n) { Object.keys(n.bindings || {}).forEach(function (slot) { required[n.bindings[slot]]=true; }); });
            Object.keys(required).forEach(function (slot) {
                if(generated[slot]){if(bindings[slot])throw new Error('STORY_INSTANCE_CANNOT_SUPPLY:'+slot);return;}
                if (!bindings[slot] || !bindings[slot].uuid || !bindings[slot].dimension) throw new Error('STORY_BINDING_REQUIRED:'+slot);
            });
            // Starting a test inside a later Scene cannot bypass creation.
            Object.keys(plan.nodes[node].bindings || {}).forEach(function(local){var p=generated[plan.nodes[node].bindings[local]];if(p && p.result_source.node_id!==node)throw new Error('STORY_INSTANCE_NOT_AVAILABLE:'+p.id);});
            (plan.nodes[node].participants||[]).forEach(function(slot){if(generated[slot])throw new Error('STORY_INSTANCE_NOT_AVAILABLE:'+slot);});
            Object.keys(bindings).forEach(function (slot) { if (!required[slot]) throw new Error('STORY_UNKNOWN_BINDING:'+slot); });
            if (host.validateBindings) host.validateBindings(bundle,bindings,authority);
            var run = {id:host.id(),story_run_id:null,asset_id:bundle.assetId,generation:bundle.generation,source_hash:bundle.source_hash,context_id:request.context_id,
                creator_id:authority.creator_id,device_id:authority.device_id || '',operator_uuid:authority.operator_uuid || '',request_id:request.request_id,
                status:'running',reason:'',mode:mode,flow_node_id:request.flow_node_id || null,node_id:node,started_tick:host.now(),ended_tick:null,
                cleanup_status:'confirmed',bindings:bindings,steps:[],transitions:[],transitions_dropped:0,named_checkpoints:{},children:[],checkpoints:[],bundle:clone(bundle),authority:clone(authority)};
            run.story_run_id=run.id;
            // Required host checkpoint is durable before any Scene can produce effects.
            if (!host.capture) throw new Error('STORY_CHECKPOINT_UNAVAILABLE');
            if(host.open)host.open(run);
            try{var checkpoint = host.capture(run,authority); run.checkpoints.push(checkpoint.id || checkpoint);record(run);}
            catch(error){if(host.finish)host.finish(run);throw error;}
            runs[run.id]=run; requests[key]={fingerprint:fingerprint,id:run.id};
            try { child(run,node); } catch(error) { failRun(run,error); }
            return snapshot(run);
        }
        function advance(run,port,kind,reason) {
            var source=run.node_id;
            var edges=root.CchatStoryContract.validate(run.bundle).outgoing[run.node_id].filter(function(e){return e.port===port;});
            if(run.mode==='chain'&&edges.length===1)child(run,edges[0].target,edges[0].entry_id);
            else {var unresolved=run.failure || run.unresolved_result;run.status=unresolved?(unresolved.status || 'failed'):['failure','fallback'].indexOf(port)>=0?'failed':'succeeded';run.exit_id=port;run.ended_tick=host.now();if(unresolved)run.reason=unresolved.reason;}
            traceExit(run,source,port,run.mode==='chain'&&edges.length===1?edges[0]:null,kind,reason);
        }
        function tickRun(run) {
            if (settled[run.id]) return;
            if(run.control && !terminal(run.status)){
                if(run.status==='cancelling'){run.status=run.cancel_result||'cancelled';run.ended_tick=host.now();record(run);return;}
                if(run.bundle.story.policy.wait_mode!=='persistent-v1' && host.now()-run.started_tick>run.bundle.story.policy.max_ticks){cancel(run.id,run.authority,'STORY_TIMEOUT');return;}
                authorize(run.authority);
                var node=root.CchatStoryContract.validate(run.bundle).nodes[run.node_id],result;
                var numeric = root.CchatFsmNumeric && root.CchatFsmNumeric.isNumeric(node);
                try {
                    if(numeric){if(!run.numeric)run.numeric=root.CchatFsmNumeric.create();var outcome=run.numeric.execute(node);result={status:'succeeded',reason:outcome.reason,port:outcome.success?'success':'fallback'};}
                    else {if(!host.control)throw new Error('STORY_CONTROL_UNAVAILABLE');result=host.control(run,node,run.control,run.authority);}
                }
                catch(error){result={status:'failed',reason:String(error.message||error)};}
                if(!result || result.status==='pending'){record(run);return;}
                if(['succeeded','failed'].indexOf(result.status)<0)throw new Error('STORY_CONTROL_RESULT_INVALID');
                Object.assign(run.control,result);if(result.reason)run.reason=result.reason;record(run);
                if(result.status==='failed')rememberUnsuccessful(run,'failed',result.reason);
                if(numeric && node.type==='numeric_compare' && result.status==='failed'){failRun(run,Error(result.reason));return;}
                advance(run,result.port || (result.status==='succeeded'?'success':numeric?'fallback':'failure'),numeric&&node.type==='numeric_compare'?'condition':result.status==='failed'?'failure':'success',result.reason);record(run);return;
            }
            var current = run.children.length ? host.scene.get(run.children[run.children.length-1].scene_run_id) : null;
            if (current) run.cleanup_status=current.cleanup_status;
            if (current && terminal(current.status)) {
                collectInstances(run);
                // Recovery nodes can restore actors, but cannot turn FAIL_ANY into business success.
                if (current.status==='failed' && current.failure_policy==='FAIL_ANY' && !run.failure) run.failure={scene_run_id:current.id || current.scene_run_id,reason:current.reason};
                if(current.status!=='succeeded')rememberUnsuccessful(run,current.status,current.reason);
                Object.assign(run.children[run.children.length-1],{status:current.status,reason:current.reason,exit_id:current.exit_id || null,source_hash:current.source_hash,generation:current.generation,asset_id:current.asset_id || current.scene_id});
                // Also retain cancellation/timeout receipts while cleanup completes.
                run.children[run.children.length-1].receipt=clone(current);
            }
            if (terminal(run.status)) {
                if(run.restore_request_id && run.cleanup_status==='confirmed' && (!run.restore_result || run.restore_result.status==='waiting_cleanup'))performRestore(run);
                record(run);return;
            }
            if (!current) { run.status='failed';run.reason='STORY_CHILD_MISSING';run.ended_tick=host.now();record(run);return; }
            if (run.status!=='cancelling' && run.bundle.story.policy.wait_mode!=='persistent-v1' && host.now()-run.started_tick > run.bundle.story.policy.max_ticks) cancel(run.id,run.authority,'STORY_TIMEOUT');
            if (run.status==='cancelling') {
                if (terminal(current.status) && current.cleanup_status==='confirmed') { run.status=run.cancel_result || 'cancelled';run.ended_tick=host.now(); }
                record(run);return;
            }
            if (!terminal(current.status) || current.cleanup_status!=='confirmed') { record(run);return; }
            if (current.status!=='succeeded' && !current.exit_id) {run.status='failed';run.reason='STORY_CHILD_FAILED:'+current.reason;}
            else if(run.mode!=='node' && !current.exit_id) {run.status='failed';run.reason='STORY_EXIT_UNCONFIRMED';}
            else {
                // An authored successful Scene can recover FLOW/control failures;
                // FAIL_ANY remains sticky in run.failure. Cleanup alone cannot do this.
                if(current.status==='succeeded'){delete run.unresolved_result;if(!run.failure)run.reason='';}
                var source=run.node_id;
                var plan=root.CchatStoryContract.validate(run.bundle), node=plan.nodes[run.node_id];
                if(node.numeric_outputs && (!node.numeric_output_exits || node.numeric_output_exits.indexOf(current.exit_id)>=0)){if(!run.numeric)run.numeric=root.CchatFsmNumeric.create();root.CchatFsmNumeric.copyOutputs(run.numeric,node.numeric_outputs,current.runtime_variables);}
                var edges=plan.outgoing[run.node_id].filter(function(e){return e.port===current.exit_id;});
                if (run.mode==='chain' && edges.length===1) { try {child(run,edges[0].target,edges[0].entry_id);traceExit(run,source,current.exit_id,edges[0],'scene',current.reason);} catch(error){failRun(run,error);} }
                else {var unresolved=run.failure || run.unresolved_result;run.status=unresolved?(unresolved.status || 'failed'):current.status;run.reason=unresolved?unresolved.reason:current.status==='succeeded'?'':current.reason;run.exit_id=current.exit_id || null;if(current.exit_id)traceExit(run,source,current.exit_id,null,'scene',current.reason);}
            }
            if(terminal(run.status))run.ended_tick=host.now();record(run);
        }
        function cancel(id,authority,reason) {
            var run=runs[id];own(run,authority);return cancelRun(run,reason);
        }
        function cancelRun(run,reason) {
            if(terminal(run.status))return snapshot(run);
            run.status='cancelling';run.reason=reason || 'MANUAL_CANCEL';run.cancel_result=reason==='STORY_TIMEOUT'?'failed':'cancelled';
            run.children.forEach(function(c){host.scene.cancel(c.scene_run_id,Object.assign({},run.authority,{cleanup_only:true}));});
            if(!run.children.length || run.children.every(function(c){var child=host.scene.get(c.scene_run_id);return child && terminal(child.status) && child.cleanup_status==='confirmed';})){run.status=run.cancel_result;run.ended_tick=host.now();}
            record(run);return snapshot(run);
        }
        function performRestore(run){
            delete settled[run.id];
            try{run.restore_result=host.restore(run.checkpoints[0],run.restore_request_id,run.restore_authority);}
            catch(error){run.restore_result={status:String(error.message||error).indexOf('CLEANUP_UNCONFIRMED')>=0?'waiting_cleanup':'failed',reason:String(error.message||error)};}
            record(run);return run.restore_result;
        }
        return {load:load,start:start,tick:function(){Object.keys(runs).forEach(function(id){try{tickRun(runs[id]);}catch(error){failRun(runs[id],error);}});},cancel:cancel,
            get:function(id){return runs[id]?snapshot(runs[id]):null;},
            list:function(filter){return Object.keys(runs).filter(function(id){return typeof filter!=='function'||filter(runs[id]);}).map(function(id){return snapshot(runs[id]);});},
            restore:function(id,requestId,authority){var run=runs[id];own(run,authority);if(!terminal(run.status))cancel(id,authority,'RESTORE_REQUESTED');
                run.restore_request_id=requestId;run.restore_authority=clone(authority);run.restore_result={status:'waiting_cleanup'};
                return performRestore(run);},
            // Internal shutdown owns these runs even after the request context
            // expires. Public cancellation still goes through own/authorize.
            dispose:function(reason){disposed=true;Object.keys(runs).forEach(function(id){if(!terminal(runs[id].status))cancelRun(runs[id],reason || 'SCRIPT_RELOAD');});}};
    };
})(typeof global !== 'undefined' ? global : globalThis);
