// priority: 90
// SPDX-License-Identifier: AGPL-3.0-or-later
(function () {
    var UUID = Java.loadClass('java.util.UUID'), bridge = null;
    var archived = global.cchatStoryArchive || [];
    if (global.cchatStoryBridge) { global.cchatStoryBridge.dispose('SCRIPT_RELOAD'); archived.push(global.cchatStoryBridge); }
    global.cchatStoryArchive = archived;
    function id() { return String(UUID.randomUUID()); }
    function rt() { return global.cchatDirectorRuntime; }
    function hash(text) {
        var Digest=Java.loadClass('java.security.MessageDigest'),S=Java.loadClass('java.lang.String'),bytes=Digest.getInstance('SHA-256').digest(new S(text).getBytes('UTF-8')),out='';
        for(var i=0;i<bytes.length;i++)out+=('0'+(Number(bytes[i])&255).toString(16)).slice(-2);return 'sha256:'+out;
    }
    global.createCchatStoryBridge = function (options) {
        var scene=options.scene, context=rt().contextId, loaded=[], runtime=null, checkpoints=null, lastRecords={},restores={};
        function authorize(a) { return options.authorize(a); }
        function allScenes(){return options.scenes();}
        function cleanup(owner,activeOwner){
            var selfActive=activeOwner && String(activeOwner)===String(owner), children=allScenes().filter(function(s){return s.id===owner || s.story_run_id===owner;});
            if(selfActive)children=children.filter(function(s){return String(s.id)!==String(activeOwner);});
            if(children.some(function(s){return s.cleanup_status==='unconfirmed';}))return 'unconfirmed';
            if(children.some(function(s){return s.cleanup_status!=='confirmed' || ['succeeded','failed','cancelled'].indexOf(s.status)<0;}))return 'pending';
            var rootRun=runtime && runtime.get(owner);
            if(selfActive && !rootRun)return 'confirmed';
            return children.length || rootRun ? 'confirmed':'unconfirmed';
        }
        function checkpointService(){
            if(!checkpoints)checkpoints=global.createCchatStoryCheckpoints(global.createCchatStoryCheckpointHost(rt(),{captureConflict:function(binding,owner){return foreignScene(binding.uuid,owner)?'FOREIGN_SCENE':'';},cleanup:cleanup,authorize:function(a,record){
                if(!authorize(a))throw new Error('CHECKPOINT_AUTHORIZATION_REQUIRED');
                if(record.entities && a.device_id)global.cchatStoryAccess.authorize(a,'restore');
                var revision=record.revision;
                if(!revision || (!a.server_command && (revision.creator_id!==a.creator_id || (revision.device_id && revision.device_id!==a.device_id))))throw new Error('CHECKPOINT_OWNER_MISMATCH');
            }}));return checkpoints;
        }
        function restoreCheckpoint(cp,request,a){
            var service=checkpointService(),record=service.get(cp),revision=record.revision;
            if(!authorize(a) || (!a.server_command && (revision.creator_id!==a.creator_id || (revision.device_id && revision.device_id!==a.device_id))))throw new Error('CHECKPOINT_OWNER_MISMATCH');
            if(a.device_id)global.cchatStoryAccess.authorize(a,'restore');
            var owner=record.owner,run=runtime.get(owner);if(run)runtime.cancel(owner,a,'RESTORE_REQUESTED');
            archived.forEach(function(b){if(b.runtime.get(owner))b.runtime.cancel(owner,a,'RESTORE_REQUESTED');});
            if(options.cancelOwner)options.cancelOwner(owner,a);
            try {var result=service.restore(cp,request,a);restores[request]={checkpoint_id:cp,request_id:request,result:result,authority:a};return result;}
            catch(error){if(String(error.message||error).indexOf('CLEANUP_UNCONFIRMED')<0)throw error;
                var result={checkpoint_id:cp,request_id:request,status:'waiting_cleanup'};restores[request]={checkpoint_id:cp,request_id:request,result:result,authority:a};return result;}
        }
        function capture(run,a,scope,bindings){
            return checkpointService().capture({id:id(),owner:run.story_run_id || run.id,scope:scope,bindings:bindings,
                revision:{asset_id:run.asset_id,generation:run.generation,source_hash:run.source_hash,creator_id:a.creator_id,device_id:a.device_id || ''}},a);
        }
        function sceneBindings(run){
            var bindings=JSON.parse(JSON.stringify(run.bindings));Object.keys(bindings).forEach(function(k){bindings[k].observe_only=true;});
            // Only declared body resources participate in restoration. Camera targets/viewers remain observers.
            var bundle=run.bundle;
            if(bundle)bundle.scene.tracks.forEach(function(t){if(run.support.resources[t.id] && run.support.resources[t.id].body && bindings[t.participant_id])bindings[t.participant_id].observe_only=false;});
            else if(run.body_participant_ids)run.body_participant_ids.forEach(function(k){if(bindings[k])bindings[k].observe_only=false;});
            return bindings;
        }
        function prepare(bundle,bindings,a){
            var generated={};(bundle.story.participants||[]).forEach(function(p){if(p.binding==='runtime_result')generated[p.id]=p;});
            var taskNodes=bundle.story.nodes.filter(function(n){return ['task_mode_enter','task_mode_exit','tasks_clear'].indexOf(n.type)>=0;});
            if(taskNodes.length)taskInterfaces(taskNodes.some(function(n){return n.type==='tasks_clear';}));
            var fixed={};
            if(bundle.story.participants && bundle.story.participants.length){
                if(!scene.bindParticipants)throw Error('STORY_PARTICIPANT_BINDING_UNAVAILABLE');
                var declared={},slots=bundle.story.participants.filter(function(p){return p.binding!=='runtime_result'||bindings[p.id];}).map(function(p){
                    if(p.binding!=='runtime_result')return p;
                    var resolved=Object.assign({},p,{binding:'runtime_select'});delete resolved.result_source;return resolved;
                });slots.forEach(function(p){if(bindings[p.id])declared[p.id]=bindings[p.id];});
                var resolved=scene.bindParticipants(slots,declared,a);
                Object.keys(resolved).forEach(function(k){fixed[k]=Object.assign({},resolved[k],{observe_only:true});});
            }
            bundle.story.nodes.forEach(function(n){
                if(global.CchatStoryContract.isControl(n))return;
                var dependency=bundle.dependencies.scenes.filter(function(s){return s.assetId===n.scene_id;})[0],mapped={};
                var deferred=[];
                Object.keys(n.bindings).forEach(function(k){
                    var local=(dependency.scene.participants || []).filter(function(p){return p.id===k;})[0];
                    if(local&&local.binding==='runtime_result')return;
                    if(bindings[n.bindings[k]])mapped[k]=bindings[n.bindings[k]];
                    else if(generated[n.bindings[k]])deferred.push(k);
                });
                if(deferred.length&&!scene.prepareDeferred)throw new Error('STORY_INSTANCE_PREPARE_UNAVAILABLE');
                var result=deferred.length?scene.prepareDeferred(dependency,mapped,a,deferred):scene.prepare(dependency,mapped,a);
                Object.keys(result.bindings).forEach(function(k){var rootSlot=n.bindings[k],b=result.bindings[k];if(!rootSlot)return;
                    if(fixed[rootSlot] && (fixed[rootSlot].uuid!==b.uuid || fixed[rootSlot].kind!==b.kind))throw new Error('STORY_BINDING_CONFLICT:'+rootSlot);
                    if(!fixed[rootSlot])fixed[rootSlot]=Object.assign({},b,{observe_only:true});
                    dependency.scene.tracks.forEach(function(t){if(t.participant_id===k && result.support.resources[t.id] && result.support.resources[t.id].body)fixed[rootSlot].observe_only=false;});
                });
            });
            bundle.story.nodes.forEach(function(n){if(global.CchatStoryContract.isControl(n))(n.participants || []).forEach(function(slot){if(fixed[slot])fixed[slot].observe_only=false;});});return fixed;
        }
        function foreignScene(uuid,owner){
            var scenes=allScenes(),ancestors={},cursor=owner;
            // A child executes inside its parents' session. Parent bindings are
            // not a competing Scene; sibling and unrelated runs still are.
            while(cursor && !ancestors[cursor]){
                ancestors[cursor]=true;
                var current=scenes.filter(function(s){return s.id===cursor;})[0];
                cursor=current && current.parent_run_id;
            }
            // Malformed cycles never grant a wider ownership exemption.
            if(cursor){ancestors={};ancestors[owner]=true;}
            return scenes.some(function(s){return s.story_run_id!==owner && !ancestors[s.id] && (s.cleanup_status!=='confirmed'||['succeeded','failed','cancelled'].indexOf(s.status)<0) && Object.keys(s.bindings||{}).some(function(k){return s.bindings[k].uuid===uuid;});});
        }
        var tasks=null;
        function taskInterfaces(clearing){
            function requireMethod(object,key,label){if(!object || typeof object[key]!=='function')throw Error('STORY_TASK_CONTROL_UNAVAILABLE:'+label+'.'+key);}
            if(!tasks)throw Error('STORY_TASK_CONTROL_UNAVAILABLE:cchat_story_tasks.js');
            var runner=rt();
            requireMethod(runner,'find','runtime');requireMethod(runner,'sceneActionHost','runtime');
            // Entity availability is shared by both hosts; use the ordinary host.
            // Keep the existing diagnostic conflict probe for legacy-task cleanup.
            var actionHost=runner.sceneActionHost(false);
            requireMethod(actionHost,'available','actionHost');
            if(clearing){
                ['list','cancel','get'].forEach(function(key){requireMethod(runner,key,'runtime');});
                requireMethod(runner.sceneActionHost(true),'conflict','actionHost');
            }
            return {runner:runner,host:actionHost};
        }
        if(!tasks && typeof global.createCchatStoryTaskControl==='function'){
            tasks=global.createCchatStoryTaskControl({
                leases:global.cchatStoryTaskLeases || (global.cchatStoryTaskLeases={}),
                entity:function(b){var api=taskInterfaces(false);return api.host.available(b.uuid,b.dimension)?api.runner.find(b.uuid):null;},foreign:foreignScene,
                runs:function(){return rt().list();},cancel:function(id,reason){rt().cancel(id,reason);},get:function(id){return rt().get(id);},
                conflict:function(uuid,owner){return rt().sceneActionHost(true).conflict(uuid,owner);},
                clearLegacy:function(entity,owner){
                    global.cchatActorControl.clear(entity,'STORY_TASK_CLEAR',owner);
                    if(global.cchatFSM && typeof global.cchatFSM.cancelOwnedActions==='function'){
                        var result=global.cchatFSM.cancelOwnedActions(entity,'STORY_TASK_CLEAR',owner);
                        if(!result || result.success!==true)throw Error('STORY_TASK_JEV_CLEAR_FAILED:'+(result && result.reason || 'MISSING_RECEIPT'));
                    }
                }
            });global.cchatStoryTaskControl=tasks;
        }
        function control(run,node,state,a){
            var fixed=prepare(run.bundle,run.bindings,a),selected={};
            node.participants.forEach(function(slot){selected[slot]=Object.assign({},fixed[slot],{observe_only:false});});
            if(node.type==='snapshot_capture'){
                var cp=checkpointService().capture({id:state.request_id,owner:run.id,scope:'node',bindings:selected,revision:{asset_id:run.asset_id,generation:run.generation,source_hash:run.source_hash,creator_id:a.creator_id,device_id:a.device_id||''}},a);
                run.named_checkpoints[node.id]=cp.id;return {status:'succeeded',checkpoint_id:cp.id};
            }
            if(node.type==='snapshot_restore'){
                var cpId=run.named_checkpoints[node.snapshot_node_id];if(!cpId)throw Error('STORY_SNAPSHOT_NOT_CAPTURED');
                try{var result=checkpointService().restore(cpId,state.request_id,a,{reapply:true,active_owner:run.id});return {status:result.status==='restored'?'succeeded':'failed',reason:result.status==='restored'?'':'STORY_SNAPSHOT_PARTIAL',checkpoint_id:cpId,restore_result:result};}
                catch(error){if(String(error.message||error).indexOf('CLEANUP_UNCONFIRMED')>=0)return {status:'pending'};throw error;}
            }
            if(!tasks)throw Error('STORY_TASK_CONTROL_UNAVAILABLE');
            if(node.type==='task_mode_enter')return tasks.enter(selected,run.id);
            if(node.type==='task_mode_exit')return tasks.exit(selected,run.id);
            if(node.type==='tasks_clear')return tasks.clear(selected,run.id);
            throw Error('STORY_CONTROL_UNSUPPORTED');
        }
        // Scene flow controls use the same checkpoint and task leases as Story,
        // but their owner is the atomic Scene run itself.
        function sceneControl(run,node,state,a){
            var selected={};
            (node.participants || []).forEach(function(slot){
                if(!run.bindings[slot])throw Error('SCENE_CONTROL_BINDING_REQUIRED:'+slot);
                selected[slot]=Object.assign({},run.bindings[slot],{observe_only:false});
            });
            if(node.type==='snapshot_capture'){
                var cp=checkpointService().capture({id:state.request_id,owner:run.id,scope:'node',bindings:selected,revision:{asset_id:run.bundle.assetId,generation:run.bundle.generation,source_hash:run.bundle.source_hash,creator_id:a.creator_id,device_id:a.device_id||''}},a);
                run.namedCheckpoints[node.id]=cp.id;return {status:'succeeded',checkpoint_id:cp.id};
            }
            if(node.type==='snapshot_restore'){
                var cpId=run.namedCheckpoints[node.snapshot_node_id];if(!cpId)throw Error('SCENE_SNAPSHOT_NOT_CAPTURED');
                try{var restored=checkpointService().restore(cpId,state.request_id,a,{reapply:true,active_owner:run.id});return {status:restored.status==='restored'?'succeeded':'failed',reason:restored.status==='restored'?'':'SCENE_SNAPSHOT_PARTIAL',checkpoint_id:cpId,restore_result:restored};}
                catch(error){if(String(error.message||error).indexOf('CLEANUP_UNCONFIRMED')>=0)return {status:'pending'};throw error;}
            }
            if(!tasks)taskInterfaces(node.type==='tasks_clear');
            if(node.type==='task_mode_enter')return tasks.enter(selected,run.id);
            if(node.type==='task_mode_exit')return tasks.exit(selected,run.id);
            if(node.type==='tasks_clear')return tasks.clear(selected,run.id);
            throw Error('SCENE_CONTROL_UNSUPPORTED');
        }
        runtime=global.createCchatStoryRuntime({scene:scene,id:id,now:function(){return Number(rt().server().tickCount);},contextId:function(){return context;},sha256:hash,authorize:authorize,
            validateBindings:function(bundle,bindings,a){prepare(bundle,bindings,a);},
            capture:function(run,a){return capture(run,a,'story',prepare(run.bundle,run.bindings,a));},
            control:control,sceneControl:sceneControl,sceneFinish:function(run){if(tasks)tasks.finish(run.id);},open:function(run){if(rt().nativeControl)rt().nativeControl.open('story',run.id);},finish:function(run){if(rt().nativeControl)rt().nativeControl.close(run.id);if(tasks)tasks.finish(run.id);},restore:restoreCheckpoint,
            record:function(run){var content=JSON.stringify(run);if(lastRecords[run.id]===content)return;
                rt().ensureDirectory('kubejs/exported/cchat_stories/runs');rt().writeJson('kubejs/exported/cchat_stories/runs/'+run.id+'.json',run);lastRecords[run.id]=content;}});
        function perform(request){
            var p=request.payload || {},a;
            if(['story_cancel','story_restore','story_status'].indexOf(request.action)>=0 && !runtime.get(p.story_run_id)){
                var originalBridge=archived.filter(function(b){return b.runtime.get(p.story_run_id);})[0];
                if(originalBridge)return originalBridge.perform(request);
            }
            var fields=request.action==='story_load'?['asset_id','generation','source_hash']:request.action==='story_start'?['asset_id','generation','source_hash','bindings','mode','node_id','flow_node_id']:request.action==='story_restore'?['story_run_id','scope']:['story_run_id'];
            global.CchatSceneContract.object(p,fields,'story.payload');
            if(request.action==='story_load'){
                if(!/^[a-z][a-z0-9_]*$/.test(p.asset_id) || !/^sha256:[a-f0-9]{64}$/.test(p.source_hash) || !Number.isInteger(p.generation))throw new Error('STORY_INVALID_IDENTITY');
                var manifest=rt().readJson('kubejs/exported/cchat_stories/manifests/'+p.asset_id+'.json');
                if(!manifest || manifest.generation!==p.generation || manifest.source_hash!==p.source_hash)throw new Error('STORY_PUBLICATION_NOT_CURRENT');
                var b=rt().readJson('kubejs/exported/cchat_stories/bundles/'+p.source_hash.slice(7)+'.json');
                if(!b || b.assetId!==p.asset_id || b.generation!==p.generation || b.source_hash!==p.source_hash)throw new Error('STORY_BUNDLE_IDENTITY_MISMATCH');
                var receipt=runtime.load(b);loaded=loaded.filter(function(r){return r.asset_id!==p.asset_id;});loaded.push(receipt);return receipt;
            }
            a=options.authority(request);
            if(request.action==='story_start'){var started=runtime.start(Object.assign({},p,{request_id:request.id,context_id:request.context_id}),a);return {story_run_id:started.id,story_run:started};}
            if(request.action==='story_status'){
                var status=runtime.get(p.story_run_id);if(!status || (!a.server_command && (status.creator_id!==a.creator_id || (status.device_id && status.device_id!==a.device_id))))throw new Error('STORY_OWNER_MISMATCH');return status;
            }
            if(request.action==='story_cancel')return runtime.cancel(p.story_run_id,a);
            if(request.action==='story_restore'){
                if(p.scope && ['scene','story'].indexOf(p.scope)<0)throw new Error('STORY_RESTORE_SCOPE_INVALID');
                if(p.scope==='scene'){
                    var original=runtime.get(p.story_run_id);
                    if(!original || !original.children.length)throw new Error('STORY_CHILD_MISSING');
                    runtime.cancel(p.story_run_id,a,'RESTORE_REQUESTED');
                    return scene.restore(original.children[original.children.length-1].scene_run_id,request.id,a);
                }
                return runtime.restore(p.story_run_id,request.id,a);
            }
            throw new Error('STORY_ACTION_UNSUPPORTED');
        }
        var api={runtime:runtime,perform:perform,loaded:function(){return loaded;},list:runtime.list,
            allRuns:function(){return runtime.list().concat.apply(runtime.list(),archived.map(function(b){return b.list();}));},
            cancel:function(runId,a){
                var owner=runtime.get(runId)?api:archived.filter(function(b){return b.runtime.get(runId);})[0];
                if(!owner)throw new Error('STORY_RUN_NOT_FOUND');
                return owner.runtime.cancel(runId,a);
            },
            captureScene:function(run,a){return capture({id:run.id,story_run_id:run.storyRunId,asset_id:run.bundle.assetId,generation:run.bundle.generation,source_hash:run.bundle.source_hash},a,run.mode==='node'?'node':'scene',sceneBindings(run));},
            sceneControl:sceneControl,sceneFinish:function(run){if(tasks)tasks.finish(run.id);},
            restoreCheckpoint:restoreCheckpoint,restores:function(){return Object.keys(restores).map(function(k){return restores[k].result;});},
            tick:function(){runtime.tick();Object.keys(restores).forEach(function(key){var item=restores[key];if(item.result.status!=='waiting_cleanup')return;
                try{item.result=checkpointService().restore(item.checkpoint_id,item.request_id,item.authority);}catch(error){if(String(error.message||error).indexOf('CLEANUP_UNCONFIRMED')<0)item.result={status:'failed',reason:String(error.message||error),checkpoint_id:item.checkpoint_id};}
            });},dispose:runtime.dispose,
            trigger:function(triggerId,eventId,a){
                if(!authorize(a))throw new Error('STORY_TRIGGER_AUTHORIZATION_REQUIRED');
                if(!/^[a-z][a-z0-9_]*$/.test(triggerId) || !eventId)throw new Error('STORY_TRIGGER_ID_REQUIRED');
                var config=rt().readJson('kubejs/config/cchat_story_triggers.json'),t=config && config.version===1 && config.triggers && config.triggers[triggerId];
                if(!t || t.enabled!==true || !t.request || !Number.isInteger(t.cooldown_ticks) || t.cooldown_ticks<0)throw new Error('STORY_TRIGGER_UNAVAILABLE');
                var statePath='kubejs/exported/cchat_stories/trigger_history.json',history=rt().readJson(statePath) || {events:{},triggers:{}};
                var key=triggerId+':'+eventId;if(history.events[key])return history.events[key];
                var previous=history.triggers[triggerId],now=Number(rt().server().tickCount);
                if(previous && previous.context_id===context && (now-previous.tick<t.cooldown_ticks || (runtime.get(previous.id) && ['succeeded','failed','cancelled'].indexOf(runtime.get(previous.id).status)<0)))throw new Error('STORY_TRIGGER_BUSY');
                // Persist intent first: reload never replays a previously consumed event.
                history.events[key]={status:'consumed',context_id:context};rt().ensureDirectory('kubejs/exported/cchat_stories');rt().writeJson(statePath,history);
                var request=Object.assign({},t.request,{request_id:id(),context_id:context});
                api.perform({action:'story_load',payload:{asset_id:request.asset_id,generation:request.generation,source_hash:request.source_hash}});
                var run=runtime.start(request,a);history.events[key]=run;history.triggers[triggerId]={id:run.id,tick:now,context_id:context};rt().writeJson(statePath,history);return run;
            }};
        bridge=api;global.cchatStoryBridge=api;return api;
    };
    // Server scripts call this with their own explicit authority and event identity.
    global.cchatStoryHooks={trigger:function(triggerId,eventId,authority){if(!bridge)throw new Error('STORY_RUNTIME_UNAVAILABLE');return bridge.trigger(triggerId,eventId,authority);},
        restore:function(checkpointId,requestId,authority){if(!bridge)throw new Error('STORY_RUNTIME_UNAVAILABLE');return bridge.restoreCheckpoint(checkpointId,requestId,authority);}};
    // Existing host-supported entity event. No proximity selectors or implicit participant discovery.
    EntityEvents.hurt(function(event){
        if(!bridge)return;
        var config=rt().readJson('kubejs/config/cchat_story_triggers.json');if(!config || config.version!==1 || !config.triggers)return;
        Object.keys(config.triggers).forEach(function(key){var t=config.triggers[key];
            if(t.enabled!==true || t.source!=='entity_hurt' || t.entity_uuid!==String(event.entity.getUUID()))return;
            try{bridge.trigger(key,id(),{creator_id:'server:trigger:'+key,operator_uuid:'',context_id:rt().contextId,server_command:true,diagnostic_authorized:true});}
            catch(error){console.warn('[Story trigger '+key+'] '+String(error.message||error));}
        });
    });
    ServerEvents.commandRegistry(function(event){
        var C=event.commands,A=event.arguments,Component=Java.loadClass('net.minecraft.network.chat.Component');
        function execute(fn){return function(ctx){try{if(!bridge)throw new Error('STORY_RUNTIME_UNAVAILABLE');var a={creator_id:'op:'+String(ctx.source.player?rt().entityId(ctx.source.player):'server'),operator_uuid:ctx.source.player?rt().entityId(ctx.source.player):'',context_id:rt().contextId,diagnostic_authorized:true,server_command:true};
            var result=fn(ctx,a);ctx.source.sendSuccess(Component.literal(JSON.stringify(result)),false);return 1;
        }catch(error){ctx.source.sendFailure(Component.literal(String(error.message||error)));return 0;}};}
        function suggest(values) { return function(ctx,builder) {
            try {
                var prefix=String(builder.getRemaining()).toLowerCase();
                values(ctx).forEach(function(value){value=String(value);if(value.toLowerCase().indexOf(prefix)===0)builder.suggest(value);});
            } catch(unavailable) {} // Runtime/config may not exist yet during startup.
            return builder.buildFuture();
        }; }
        function profileBundle(ctx) {
            var config=rt().readJson('kubejs/config/cchat_story_profiles.json');
            var p=config && config.version===1 && config.profiles[String(A.STRING.getResult(ctx,'profile'))];
            return p && /^sha256:[a-f0-9]{64}$/.test(p.source_hash) ? rt().readJson('kubejs/exported/cchat_stories/bundles/'+p.source_hash.slice(7)+'.json') : null;
        }
        var profiles=suggest(function(){var config=rt().readJson('kubejs/config/cchat_story_profiles.json');return config && config.version===1 ? Object.keys(config.profiles || {}) : [];});
        var modes=suggest(function(){return ['chain','scene','node'];});
        var nodes=suggest(function(ctx){var b=profileBundle(ctx);return b ? b.story.nodes.map(function(n){return n.id;}) : [];});
        var flows=suggest(function(ctx){
            if(String(A.STRING.getResult(ctx,'mode'))!=='node')return [];
            var b=profileBundle(ctx),node=b && b.story.nodes.filter(function(n){return n.id===String(A.STRING.getResult(ctx,'node'));})[0];
            var scene=node && b.dependencies.scenes.filter(function(s){return s.assetId===node.scene_id;})[0];
            return scene ? scene.scene.flow.nodes.map(function(n){return n.id;}) : [];
        });
        var runs=suggest(function(){return bridge ? bridge.allRuns().map(function(r){return r.id;}) : [];});
        function play(ctx,a){
                var name=String(A.STRING.getResult(ctx,'profile')),mode=String(A.STRING.getResult(ctx,'mode'));
                if(!/^[a-z][a-z0-9_]*$/.test(name))throw new Error('STORY_PROFILE_INVALID');
                var profiles=rt().readJson('kubejs/config/cchat_story_profiles.json'),p=profiles && profiles.version===1 && profiles.profiles[name];if(!p)throw new Error('STORY_PROFILE_NOT_FOUND');
                bridge.perform({action:'story_load',payload:{asset_id:p.asset_id,generation:p.generation,source_hash:p.source_hash}});
                var request=Object.assign({},p,{request_id:id(),context_id:rt().contextId,mode:mode});
                try{request.node_id=String(A.STRING.getResult(ctx,'node'));}catch(absent){}
                try{request.flow_node_id=String(A.STRING.getResult(ctx,'flow'));}catch(absent){}
                return bridge.runtime.start(request,a);
        }
        var registerSub = function(name, builder) {
            if (typeof global.registerCchatScriptSubcommand === 'function') {
                global.registerCchatScriptSubcommand(name, builder);
            } else {
                global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders || [];
                global.cchatScriptSubcommandBuilders.push({ name: name, builder: builder });
            }
        };
        registerSub('story', function (rootNode, C, A, ev) {
            rootNode.then(C.literal('story').requires(function(s){return s.hasPermission(4);})
                .then(C.literal('status').executes(execute(function(){return {loaded:bridge.loaded(),runs:bridge.allRuns()};})))
                .then(C.literal('play').then(C.argument('profile',A.STRING.create(event)).suggests(profiles).then(C.argument('mode',A.STRING.create(event)).suggests(modes).executes(execute(play))
                    .then(C.argument('node',A.STRING.create(event)).suggests(nodes).executes(execute(play)).then(C.argument('flow',A.STRING.create(event)).suggests(flows).executes(execute(play)))))))
                .then(C.literal('stop').then(C.argument('run',A.STRING.create(event)).suggests(runs).executes(execute(function(ctx,a){return bridge.cancel(String(A.STRING.getResult(ctx,'run')),a); }))))
                .then(C.literal('restore').then(C.argument('checkpoint',A.STRING.create(event)).executes(execute(function(ctx,a){return bridge.restoreCheckpoint(String(A.STRING.getResult(ctx,'checkpoint')),id(),a);})))));
        });
    });
})();
