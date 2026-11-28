// priority: 111
// SPDX-License-Identifier: AGPL-3.0-or-later
(function (root) {
    function fail(message) { throw new Error(message); }
    function id(value) { if (typeof value !== 'string' || !/^[a-z][a-z0-9_]*$/.test(value)) fail('STORY_INVALID_ID:' + value); }
    function index(items) {
        if (!Array.isArray(items) || items.length > 256) fail('STORY_INVALID_LIST');
        var result = Object.create(null); items.forEach(function (item) { id(item.id); if (result[item.id]) fail('STORY_DUPLICATE_ID:' + item.id); result[item.id] = item; }); return result;
    }
    function sceneInterface(scene) {
        if(!scene || !scene.flow)fail('SCENE_INTERFACE_REQUIRED');
        var value = scene.interface, nodes = index(scene.flow.nodes);
        if (!value || value.version !== 1) fail('SCENE_INTERFACE_REQUIRED');
        var entries = index(value.entries), exits = index(value.exits);
        if (!value.entries.length || !value.exits.length) fail('SCENE_INTERFACE_EMPTY');
        value.entries.concat(value.exits).forEach(function (port) {
            if (typeof port.name !== 'string' || !port.name || !nodes[port.node_id]) fail('SCENE_INTERFACE_NODE:' + port.id);
            if (Object.keys(port).some(function (key) { return ['id', 'name', 'node_id'].indexOf(key) < 0; })) fail('SCENE_INTERFACE_FIELD');
        });
        var seen = {};
        value.exits.forEach(function (port) { if (nodes[port.node_id].type !== 'end' || seen[port.node_id]) fail('SCENE_INTERFACE_EXIT:' + port.id); seen[port.node_id] = true; });
        scene.flow.nodes.forEach(function (node) { if (node.type === 'end' && !seen[node.id]) fail('SCENE_EXIT_UNDECLARED:' + node.id); });
        return { entries: entries, exits: exits };
    }
    function slice(scene, entry, mode) {
        var nodes = index(scene.flow.nodes), selected = {}, queue = [entry];
        if (!nodes[entry]) fail('SCENE_ENTRY_UNKNOWN:' + entry);
        while (queue.length) { var current = queue.shift(); if (selected[current]) continue; selected[current] = true;
            if (mode !== 'node') scene.flow.edges.filter(function (e) { return e.source === current; }).forEach(function (e) { queue.push(e.target); });
        }
        var called = {};
        Object.keys(selected).forEach(function (key) { if (nodes[key].type === 'track') called[nodes[key].ref] = true; });
        Object.keys(selected).forEach(function (key) {
            var node = nodes[key], dependency = node.type === 'ready' ? node.ref : node.type === 'condition' && node.condition.type === 'track_result' ? node.condition.track_id : null;
            if (node.type === 'dialogue') { var line = scene.dialogue.lines.filter(function (l) { return l.id === node.ref; })[0]; dependency = line && line.ready_track_id; }
            if (dependency && !called[dependency]) fail('SCENE_ENTRY_DEPENDENCY_MISSING:' + key + ':' + dependency);
            if (mode === 'node' && ['ready', 'join', 'fork', 'end'].indexOf(node.type) >= 0) fail('SCENE_NODE_DEBUG_UNSUPPORTED:' + key);
        }); return selected;
    }
    var controls = [
        {id:'snapshot_capture',name:'记录实体状态快照'}, {id:'snapshot_restore',name:'恢复实体状态快照'},
        {id:'tasks_clear',name:'清理角色旧任务'}, {id:'task_mode_enter',name:'进入任务临时模式'}, {id:'task_mode_exit',name:'退出任务临时模式'}
    ];
    function isNumeric(node) { return !!(root.CchatFsmNumeric && root.CchatFsmNumeric.isNumeric(node)); }
    function isControl(node) { return isNumeric(node) || !!node && controls.some(function(c){return c.id===node.type;}); }
    function controlPorts(node) { return isNumeric(node) ? ['success','fallback'] : ['success','failure']; }
    function validate(bundle) {
        var c = root.CchatSceneContract;
        c.object(bundle, ['schemaVersion','runtimeVersion','kind','assetId','generation','source_hash','authoring','story','dependencies'], 'story');
        if (bundle.schemaVersion !== '1.2.0' || ['story-1','story-2','story-3','story-4'].indexOf(bundle.runtimeVersion)<0 || bundle.kind !== 'story') fail('STORY_VERSION_UNSUPPORTED');
        id(bundle.assetId);
        if (!Number.isSafeInteger(bundle.generation) || bundle.generation < 1 || !/^sha256:[a-f0-9]{64}$/.test(bundle.source_hash)) fail('STORY_IDENTITY_INVALID');
        var story = bundle.story;
        c.object(story,['id','name','entry','nodes','edges','policy'].concat(bundle.runtimeVersion==='story-4'?['participants']:[]),'story');
        var scenes = {}, nodes = index(story.nodes), edges = index(story.edges), ports = {}, outgoing = {}, incoming = {},slotKinds={};
        if(bundle.runtimeVersion==='story-4' && story.participants){index(story.participants);story.participants.forEach(function(p){
            c.object(p,['id','name','kind','binding','required','dimension_policy','role_id','uuid','result_source','lifetime'],'story.participant');
            if(['agent','player'].indexOf(p.kind)<0 || ['runtime_select','fixed_uuid','runtime_result'].indexOf(p.binding)<0 || p.dimension_policy!=='same_dimension' || p.required!==true)fail('STORY_PARTICIPANT_INVALID:'+p.id);
            if(p.binding==='runtime_result'){
                if(p.kind!=='agent'||p.uuid!==undefined)fail('STORY_INSTANCE_RESULT_INVALID:'+p.id);
                if(p.lifetime!==undefined && ['temporary','persistent'].indexOf(p.lifetime)<0)fail('STORY_INSTANCE_LIFETIME_INVALID:'+p.id);
                c.object(p.result_source,['node_id','participant_id'],'story.result_source');id(p.result_source.node_id);id(p.result_source.participant_id);
            }else if(p.result_source!==undefined || p.lifetime!==undefined)fail('STORY_INSTANCE_RESULT_UNEXPECTED:'+p.id);
            if(p.binding==='fixed_uuid'&&!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.uuid||''))fail('STORY_PARTICIPANT_UUID:'+p.id);slotKinds[p.id]=p.kind;
        });}
        if (story.id !== bundle.assetId || !nodes[story.entry]) fail('STORY_ENTRY_REQUIRED');
        if (!story.policy || !Number.isInteger(story.policy.max_ticks) || story.policy.max_ticks < 1 || story.policy.max_ticks > 720000) fail('STORY_POLICY_REQUIRED');
        c.object(story.policy,['max_ticks','wait_mode'],'story.policy');
        if (story.policy.wait_mode !== undefined && story.policy.wait_mode !== 'persistent-v1') fail('STORY_WAIT_MODE_INVALID');
        c.object(bundle.dependencies,['scenes'],'dependencies');
        if (!Array.isArray(bundle.dependencies.scenes) || bundle.dependencies.scenes.length > 256) fail('STORY_DEPENDENCIES_REQUIRED');
        bundle.dependencies.scenes.forEach(function (s) { c.validate(s); if (['scene-3','scene-4','scene-5'].indexOf(s.runtimeVersion)<0 || scenes[s.assetId]) fail('STORY_SCENE_INTERFACE_REQUIRED:' + s.assetId); if (story.policy.wait_mode === 'persistent-v1' && s.policy.wait_mode !== 'persistent-v1') fail('STORY_WAIT_POLICY_MISMATCH:' + s.assetId); scenes[s.assetId] = s; ports[s.assetId] = sceneInterface(s.scene); });
        story.nodes.forEach(function (n) {
            outgoing[n.id]=[]; incoming[n.id]=[];
            if(isControl(n)) {
                if (isNumeric(n)) {
                    if (['story-3','story-4'].indexOf(bundle.runtimeVersion)<0) fail('STORY_NUMERIC_VERSION_REQUIRED');
                    c.object(n,['id','name','type'].concat(root.CchatFsmNumeric.fields(n.type)),'story.numeric');
                    root.CchatFsmNumeric.validate(n); return;
                }
                if(['story-2','story-3','story-4'].indexOf(bundle.runtimeVersion)<0)fail('STORY_CONTROL_VERSION_REQUIRED');
                c.object(n,['id','name','type','participants','snapshot_node_id'],'story.control');
                if(!Array.isArray(n.participants)||!n.participants.length||n.participants.some(function(p,i){id(p);return n.participants.indexOf(p)!==i;}))fail('STORY_CONTROL_PARTICIPANTS:'+n.id);
                if(n.type==='snapshot_restore')id(n.snapshot_node_id);
                else if(n.snapshot_node_id!==undefined)fail('STORY_CONTROL_SNAPSHOT_UNEXPECTED');
                return;
            }
            c.object(n,['id','name','scene_id','entry_id','bindings'].concat(bundle.runtimeVersion==='story-4'?['numeric_inputs','numeric_outputs','numeric_output_exits']:[]),'story.node');
            var scene = scenes[n.scene_id]; if (!scene || !ports[n.scene_id].entries[n.entry_id]) fail('STORY_SCENE_ENTRY_UNKNOWN:' + n.id);
            if(n.numeric_output_exits && (!Array.isArray(n.numeric_output_exits)||n.numeric_output_exits.some(function(e){return !ports[n.scene_id].exits[e];})))fail('STORY_OUTPUT_EXIT_INVALID');
            if(bundle.runtimeVersion==='story-4')root.CchatFsmNumeric.mappings(n.numeric_inputs,n.numeric_outputs,scene.scene.data_interface);
            c.object(n.bindings,Object.keys(n.bindings || {}),'story.bindings');
            var slotIds=scene.scene.participants.filter(function(s){return s.kind!=='system';}).map(function(s){return s.id;});
            Object.keys(n.bindings).forEach(function (key) { if(slotIds.indexOf(key)<0) fail('STORY_UNKNOWN_SLOT:'+key); id(n.bindings[key]); });
            scene.scene.participants.forEach(function (slot) { if(slot.kind!=='system' && slot.required && !n.bindings[slot.id]) fail('STORY_BINDING_REQUIRED:'+n.id+':'+slot.id); });
            scene.scene.participants.forEach(function(slot){var mapped=n.bindings[slot.id];if(!mapped)return;
                if(slotKinds[mapped] && slotKinds[mapped]!==slot.kind)fail('STORY_SLOT_KIND_CONFLICT:'+mapped);slotKinds[mapped]=slot.kind;
            });
            outgoing[n.id]=[]; incoming[n.id]=[];
        });
        var connected={}; story.edges.forEach(function(e){
            c.object(e,['id','source','port','target','entry_id'],'story.edge');
            if(!nodes[e.source]||!nodes[e.target]||!(isControl(nodes[e.source]) ? controlPorts(nodes[e.source]).indexOf(e.port)>=0 : ports[nodes[e.source].scene_id].exits[e.port])||!(isControl(nodes[e.target]) ? e.entry_id==='in' : ports[nodes[e.target].scene_id].entries[e.entry_id])) fail('STORY_EDGE_INVALID:'+e.id);
            if(connected[e.source+':'+e.port]) fail('STORY_EXIT_AMBIGUOUS:'+e.source+':'+e.port);
            connected[e.source+':'+e.port]=true;outgoing[e.source].push(e);incoming[e.target].push(e);
        });
        var degree={},queue=[],order=[];Object.keys(nodes).forEach(function(k){degree[k]=incoming[k].length;if(!degree[k])queue.push(k);});
        while(queue.length){var k=queue.shift();order.push(k);outgoing[k].forEach(function(e){if(--degree[e.target]===0)queue.push(e.target);});}
        if(order.length!==story.nodes.length)fail('STORY_CYCLE_UNSUPPORTED');
        var reached={};queue=[story.entry];while(queue.length){var k=queue.shift();if(reached[k])continue;reached[k]=true;outgoing[k].forEach(function(e){queue.push(e.target);});}
        Object.keys(nodes).forEach(function(k){if(!reached[k])fail('STORY_UNREACHABLE:'+k);});
        var dominators={};
        order.forEach(function(k){
            var parents=incoming[k].map(function(e){return e.source;});
            var common=k===story.entry?[]:(parents.length?(dominators[parents[0]]||[]).filter(function(d){return parents.every(function(p){return (dominators[p]||[]).indexOf(d)>=0;});}):[]);
            dominators[k]=common.concat([k]);
            var n=nodes[k];if(!isControl(n)||isNumeric(n))return;
            n.participants.forEach(function(slot){if(!slotKinds[slot])fail('STORY_CONTROL_SLOT_UNKNOWN:'+k+':'+slot);if(n.type.indexOf('snapshot_')!==0&&slotKinds[slot]!=='agent')fail('STORY_CONTROL_AGENT_REQUIRED:'+slot);});
            if(n.type==='snapshot_restore'){
                var source=nodes[n.snapshot_node_id];
                if(!source||source.type!=='snapshot_capture'||common.indexOf(source.id)<0||n.participants.some(function(p){return source.participants.indexOf(p)<0;}))fail('STORY_SNAPSHOT_NOT_DOMINATING:'+k);
                // Failure paths never guarantee a captured snapshot.
                function reaches(start){var seen={},pending=[start];while(pending.length){var current=pending.pop();if(current===k)return true;if(seen[current])continue;seen[current]=true;outgoing[current].forEach(function(e){pending.push(e.target);});}return false;}
                if(outgoing[source.id].some(function(e){return e.port==='failure'&&reaches(e.target);}))fail('STORY_SNAPSHOT_FAILURE_PATH:'+k);
                if(n.participants.length!==source.participants.length)fail('STORY_SNAPSHOT_PARTICIPANTS_MISMATCH:'+k);
            }
        });
        if(Object.keys(scenes).some(function(key){return !story.nodes.some(function(n){return n.scene_id===key;});}))fail('STORY_UNUSED_DEPENDENCY');
        var generated = {};
        (story.participants || []).filter(function(p){return p.binding==='runtime_result';}).forEach(function(p){
            var source=nodes[p.result_source.node_id],scene=source&&scenes[source.scene_id];
            var slot=scene&&scene.scene.participants.filter(function(s){return s.id===p.result_source.participant_id;})[0];
            if(!slot||slot.binding!=='runtime_result'||source.bindings[slot.id]!==p.id)fail('STORY_INSTANCE_PRODUCER_INVALID:'+p.id);
            generated[p.id]=p;
            Object.keys(nodes).forEach(function(k){
                var node=nodes[k],uses=(node.participants||[]).indexOf(p.id)>=0;
                Object.keys(node.bindings||{}).forEach(function(local){
                    if(node.bindings[local]===p.id && !(k===source.id && local===slot.id))uses=true;
                });
                if(uses&&(k===source.id||dominators[k].indexOf(source.id)<0))fail('STORY_INSTANCE_NOT_DOMINATING:'+p.id+':'+k);
            });
        });
        story.nodes.forEach(function(n){if(isControl(n))return;scenes[n.scene_id].scene.participants.forEach(function(p){
            if(p.binding==='runtime_result'){var output=generated[n.bindings[p.id]];if(!output||output.result_source.node_id!==n.id||output.result_source.participant_id!==p.id)fail('STORY_INSTANCE_OUTPUT_UNDECLARED:'+n.id+':'+p.id);}
        });});
        return {nodes:nodes,scenes:scenes,ports:ports,outgoing:outgoing};
    }
    root.CchatStoryContract={validate:validate,sceneInterface:sceneInterface,slice:slice,controls:controls,isControl:isControl,controlPorts:controlPorts};
})(typeof global !== 'undefined' ? global : globalThis);
