// priority: 110
// SPDX-License-Identifier: AGPL-3.0-or-later
// scene-1 is an executable contract, never a permissive draft normalizer.
(function () {
    function fail(code, path) { throw new Error(code + (path ? ':' + path : '')); }
    function object(value, fields, path) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) fail('EXPECTED_OBJECT', path);
        Object.keys(value).forEach(function (key) { if (fields.indexOf(key) < 0) fail('UNKNOWN_FIELD', path + '.' + key); });
    }
    function list(value, path) { if (!Array.isArray(value) || value.length > 256) fail('INVALID_LIST', path); return value; }
    function text(value, path) { if (typeof value !== 'string' || !value.length || value.length > 256) fail('INVALID_TEXT', path); }
    function integer(value, min, max, path) { if (!Number.isInteger(value) || value < min || value > max) fail('INVALID_TICK_OR_VERSION', path); }
    function choice(value, allowed, path) { if (allowed.indexOf(value) < 0) fail('UNSUPPORTED_VALUE', path); }
    function index(items, path) {
        var result = Object.create(null);
        list(items, path).forEach(function (item) {
            if (!item || typeof item.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(item.id) || result[item.id]) fail('INVALID_OR_DUPLICATE_ID', path);
            result[item.id] = item;
        }); return result;
    }
    function unique(values, path) {
        list(values, path); var seen = Object.create(null);
        values.forEach(function (value) { text(value, path); if (seen[value]) fail('DUPLICATE_REFERENCE', path); seen[value] = true; });
    }
    function jsonString(value) {
        var result = '"', escapes = { 8: '\\b', 9: '\\t', 10: '\\n', 12: '\\f', 13: '\\r' };
        for (var i = 0; i < value.length; i++) {
            // Installed KubeJS Rhino charCodeAt returns a boxed Java Character.
            // It is not a JS number: escapes[code] turns ordinary '8'/'9' into
            // backspace/tab, and strict quote/control comparisons fail. Its
            // codePointAt returns a numeric value on both Rhino and browsers.
            var code = value.codePointAt(i);
            if (code === 34) result += '\\"';
            else if (code === 92) result += '\\\\';
            else if (escapes[code]) result += escapes[code];
            else if (code < 32) result += '\\u' + ('0000' + code.toString(16)).slice(-4);
            else if (code > 0xFFFF) {
                result += value.slice(i, i + 2); i++;
            } else if (code >= 0xD800 && code <= 0xDFFF) result += '\\u' + code.toString(16);
            else result += value.slice(i, i + 1);
        }
        return result + '"';
    }
    function canonical(value) {
        if (value === null || typeof value === 'boolean') return String(value);
        // Rhino also escapes Unicode line separators differently from browsers.
        // Use the JSON string rules explicitly, including lone surrogate escapes.
        if (typeof value === 'string') return jsonString(value);
        // Installed KubeJS Rhino JSON.stringify emits Java Double spellings
        // (1.0, 1.0E-7, -0.0). String(number) follows JS numeric formatting and
        // agrees with browser JSON after explicitly normalizing negative zero.
        if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? '0' : String(value);
        if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
        if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(function (key) {
            return jsonString(key) + ':' + canonical(value[key]);
        }).join(',') + '}';
        fail('NON_JSON_VALUE');
    }
    function bundleContent(value) { var copy = Object.assign({}, value); delete copy.source_hash; return canonical(copy); }
    function hash(value, path) { if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value)) fail('INVALID_HASH', path); }
    function flowPorts(node) {
        if (root.CchatFsmNumeric && root.CchatFsmNumeric.isNumeric(node)) return ['success', 'fallback'];
        if (node.type === 'end') return [];
        if (['snapshot_capture', 'snapshot_restore', 'tasks_clear', 'task_mode_enter', 'task_mode_exit'].indexOf(node.type) >= 0) return ['success', 'failure'];
        if (node.type === 'condition') return ['true', 'false'];
        if (node.type === 'choice') return (node.options || []).map(function (option) { return option.id; }).concat(['timeout']);
        if (node.type === 'track') return ['success', 'fallback', 'cancelled'];
        if (node.type === 'ready') return ['success', 'timeout'];
        return ['success'];
    }
    function validateFlow(flow, scene) {
        object(flow, ['version', 'time_basis', 'entry', 'nodes', 'edges'], 'flow');
        if ([1,2].indexOf(flow.version) < 0) fail('FLOW_VERSION_UNSUPPORTED');
        if (flow.time_basis !== 'scene_elapsed') fail('FLOW_TIME_BASIS_UNSUPPORTED');
        var nodes = index(flow.nodes, 'flow.nodes'), edges = index(flow.edges, 'flow.edges'), used = {}, incoming = {}, outgoing = {};
        if (!nodes[flow.entry]) fail('FLOW_ENTRY_REQUIRED');
        if (scene.sync_points.length) fail('FLOW_EXPLICIT_JOIN_REQUIRED');
        function ref(items, id, path) { var found = items.filter(function (item) { return item.id === id; })[0]; if (!found) fail('FLOW_REFERENCE_MISSING', path); return found; }
        function slot(id, kind, path) { var p = ref(scene.participants, id, path); if (!p.required || p.kind === 'system' || kind && p.kind !== kind) fail('FLOW_PARTICIPANT_INVALID', path); }
        flow.nodes.forEach(function (node) {
            var fields = ['id', 'name', 'type', 'timeout_ticks'];
            var perType = { track: ['ref'], dialogue: ['ref'], ready: ['ref'], wait: ['ticks'], condition: ['condition'], choice: ['participant_id', 'prompt', 'options'], fork: [], join: [], end: ['result'],
                snapshot_capture: ['participants'], snapshot_restore: ['participants', 'snapshot_node_id'], tasks_clear: ['participants'], task_mode_enter: ['participants'], task_mode_exit: ['participants'] };
            if (root.CchatFsmNumeric && root.CchatFsmNumeric.isNumeric(node)) {
                if (flow.version !== 2) fail('FLOW_NUMERIC_VERSION_REQUIRED', node.id);
                perType[node.type] = root.CchatFsmNumeric.fields(node.type);
                root.CchatFsmNumeric.validate(node);
            }
            if (!perType[node.type]) fail('FLOW_NODE_UNSUPPORTED', node.id);
            object(node, fields.concat(perType[node.type]), 'flow.' + node.id);
            if (node.timeout_ticks !== undefined) {
                if (['choice', 'ready', 'dialogue', 'join', 'snapshot_restore', 'tasks_clear', 'task_mode_enter', 'task_mode_exit'].indexOf(node.type) < 0) fail('FLOW_TIMEOUT_UNSUPPORTED', node.id);
                integer(node.timeout_ticks, 1, 72000, node.id + '.timeout_ticks');
            }
            incoming[node.id] = []; outgoing[node.id] = [];
            if (node.type === 'track' || node.type === 'dialogue') {
                ref(node.type === 'track' ? scene.tracks : scene.dialogue.lines, node.ref, node.id);
                var key = node.type + ':' + node.ref;
                if (used[key]) fail('FLOW_DUPLICATE_CALL', node.id); used[key] = node.id;
            }
            if (node.type === 'ready' && ref(scene.tracks, node.ref, node.id).channel !== 'camera') fail('FLOW_READY_CAMERA_REQUIRED', node.id);
            if (node.type === 'wait') integer(node.ticks, 0, 72000, node.id + '.ticks');
            if (node.type === 'end') choice(node.result, ['succeeded', 'failed', 'cancelled'], node.id + '.result');
            if (['snapshot_capture', 'snapshot_restore', 'tasks_clear', 'task_mode_enter', 'task_mode_exit'].indexOf(node.type) >= 0) {
                if (!Array.isArray(node.participants) || !node.participants.length || node.participants.some(function (id, index) { return typeof id !== 'string' || node.participants.indexOf(id) !== index; })) fail('FLOW_CONTROL_PARTICIPANTS_INVALID', node.id);
                node.participants.forEach(function (id) { slot(id, ['task_mode_enter', 'task_mode_exit', 'tasks_clear'].indexOf(node.type) >= 0 ? 'agent' : null, node.id); });
                if (node.type === 'snapshot_restore') {
                    if (typeof node.snapshot_node_id !== 'string' || !node.snapshot_node_id) fail('FLOW_SNAPSHOT_SOURCE_REQUIRED', node.id);
                    var capture = nodes[node.snapshot_node_id];
                    if (!capture || capture.type !== 'snapshot_capture') fail('FLOW_SNAPSHOT_SOURCE_INVALID', node.id);
                    if (capture.participants.length !== node.participants.length || node.participants.some(function (id) { return capture.participants.indexOf(id) < 0; })) fail('FLOW_SNAPSHOT_PARTICIPANTS_MISMATCH', node.id);
                }
            }
            if (node.type === 'condition') {
                var c = node.condition;
                if (!c || !c.type) fail('FLOW_CONDITION_REQUIRED', node.id);
                if (c.type === 'track_result') { object(c, ['type', 'track_id', 'result'], node.id); ref(scene.tracks, c.track_id, node.id); choice(c.result, ['succeeded', 'failed', 'cancelled'], node.id); }
                else if (c.type === 'participant_distance') {
                    object(c, ['type', 'participant_id', 'target_participant_id', 'max_distance'], node.id);
                    slot(c.participant_id, null, node.id); slot(c.target_participant_id, null, node.id);
                    if (typeof c.max_distance !== 'number' || !Number.isFinite(c.max_distance) || c.max_distance < 0 || c.max_distance > 256) fail('FLOW_INVALID_DISTANCE', node.id);
                } else if (c.type === 'region_contains') {
                    object(c, ['type', 'participant_id', 'location_id'], node.id); slot(c.participant_id, null, node.id);
                    if (ref(scene.locations, c.location_id, node.id).kind !== 'region') fail('FLOW_REGION_REQUIRED', node.id);
                } else fail('FLOW_CONDITION_UNSUPPORTED', node.id);
            }
            if (node.type === 'choice') {
                slot(node.participant_id, 'player', node.id); text(node.prompt, node.id + '.prompt');
                var options = index(node.options, node.id + '.options');
                if (!node.options.length || node.options.length > 16 || options.timeout) fail('FLOW_CHOICE_OPTIONS_INVALID', node.id);
                node.options.forEach(function (option) { object(option, ['id', 'name'], node.id); text(option.name, node.id); });
            }
        });
        var portEdges = {};
        flow.edges.forEach(function (edge) {
            object(edge, ['id', 'source', 'port', 'target'], 'flow.edge.' + edge.id);
            if (!nodes[edge.source] || !nodes[edge.target] || flowPorts(nodes[edge.source]).indexOf(edge.port) < 0) fail('FLOW_EDGE_INVALID', edge.id);
            var key = edge.source + ':' + edge.port;
            if (portEdges[key] && nodes[edge.source].type !== 'fork') fail('FLOW_PORT_ALREADY_CONNECTED', key);
            if ((outgoing[edge.source] || []).some(function (prior) { return prior.target === edge.target && prior.port === edge.port; })) fail('FLOW_DUPLICATE_EDGE', edge.id);
            portEdges[key] = true; incoming[edge.target].push(edge); outgoing[edge.source].push(edge);
        });
        var degree = {}, queue = [], order = [];
        Object.keys(nodes).forEach(function (id) { degree[id] = incoming[id].length; if (!degree[id]) queue.push(id); });
        while (queue.length) { var id = queue.shift(); order.push(id); outgoing[id].forEach(function (edge) { if (--degree[edge.target] === 0) queue.push(edge.target); }); }
        if (order.length !== flow.nodes.length) fail('FLOW_CYCLE_UNSUPPORTED');
        if (incoming[flow.entry].length) fail('FLOW_ENTRY_HAS_PREDECESSOR');
        var reached = {}; queue = scene.interface ? scene.interface.entries.map(function (port) { return port.node_id; }) : [flow.entry];
        while (queue.length) { var next = queue.shift(); if (reached[next]) continue; reached[next] = true; outgoing[next].forEach(function (edge) { queue.push(edge.target); }); }
        Object.keys(nodes).forEach(function (id) {
            if (!reached[id]) fail('FLOW_UNREACHABLE_NODE', id);
            var node = nodes[id], ports = flowPorts(node);
            if (node.type !== 'end' && !outgoing[id].length) fail('FLOW_UNCONNECTED_NODE', id);
            if (node.type === 'condition' && ports.some(function (port) { return !portEdges[id + ':' + port]; })) fail('FLOW_CONDITION_BRANCH_REQUIRED', id);
            if (node.type === 'choice' && node.options.some(function (option) { return !portEdges[id + ':' + option.id]; })) fail('FLOW_CHOICE_BRANCH_REQUIRED', id);
        });
        // A restore must be dominated by its capture in the Scene flow. This
        // keeps an atomic Scene deterministic even when it has branches.
        var dominators = {};
        order.forEach(function (id) {
            var parents = incoming[id].map(function (edge) { return edge.source; });
            if (id === flow.entry) dominators[id] = [id];
            else {
                var common = parents.length ? (dominators[parents[0]] || []).filter(function (candidate) { return parents.every(function (parent) { return (dominators[parent] || []).indexOf(candidate) >= 0; }); }) : [];
                dominators[id] = common.concat([id]);
            }
            var node = nodes[id];
            if (node.type === 'snapshot_restore' && dominators[id].indexOf(node.snapshot_node_id) < 0) fail('FLOW_SNAPSHOT_NOT_DOMINATING', id);
        });
        scene.tracks.forEach(function (track) {
            if (!used['track:' + track.id]) fail('FLOW_TRACK_NOT_CALLED', track.id);
            if (track.on_complete !== 'continue' || track.completion_sync_id) fail('FLOW_USE_RESULT_PORTS', track.id);
        });
        scene.dialogue.lines.forEach(function (line) { if (!used['dialogue:' + line.id]) fail('FLOW_DIALOGUE_NOT_CALLED', line.id); });
        return { nodes: nodes, incoming: incoming, outgoing: outgoing, order: order };
    }
    function validate(bundle) {
        object(bundle, ['schemaVersion', 'runtimeVersion', 'kind', 'assetId', 'generation', 'source_hash', 'scene', 'dependencies', 'requirements', 'policy'], 'bundle');
        if (bundle.schemaVersion !== '1.2.0' || ['scene-1', 'scene-2', 'scene-3', 'scene-4'].indexOf(bundle.runtimeVersion) < 0 || bundle.kind !== 'scene') fail('SCENE_VERSION_UNSUPPORTED');
        var flowVersion = bundle.runtimeVersion !== 'scene-1';
        text(bundle.assetId, 'assetId'); integer(bundle.generation, 1, 2147483647, 'generation'); hash(bundle.source_hash, 'source_hash');
        object(bundle.policy, ['max_ticks', 'barrier_timeout_ticks', 'control_timeout_ticks', 'wait_mode', 'failure_policy', 'failure_exit_id'], 'policy');
        if (bundle.policy.failure_policy !== undefined) choice(bundle.policy.failure_policy, ['FLOW', 'FAIL_ANY'], 'policy.failure_policy');
        if (bundle.policy.failure_exit_id !== undefined && bundle.policy.failure_policy !== 'FAIL_ANY') fail('SCENE_FAILURE_EXIT_REQUIRES_FAIL_ANY');
        if (bundle.policy.wait_mode !== undefined && (bundle.policy.wait_mode !== 'persistent-v1' || !bundle.scene.flow)) fail('SCENE_WAIT_MODE_INVALID');
        ['max_ticks', 'barrier_timeout_ticks', 'control_timeout_ticks'].forEach(function (key) { integer(bundle.policy[key], 1, 72000, 'policy.' + key); });
        var scene = bundle.scene;
        if (bundle.policy.failure_policy === 'FAIL_ANY' && (!scene.interface || !bundle.policy.failure_exit_id)) fail('SCENE_FAILURE_EXIT_REQUIRED');
        if (bundle.policy.failure_policy === 'FAIL_ANY' && scene.interface) {
            var failureExit = (scene.interface.exits || []).filter(function (exit) { return exit.id === bundle.policy.failure_exit_id; })[0];
            var failureEnd = failureExit && scene.flow && scene.flow.nodes.filter(function (node) { return node.id === failureExit.node_id; })[0];
            if (!failureEnd || failureEnd.type !== 'end' || failureEnd.result !== 'failed') fail('SCENE_FAILURE_EXIT_REQUIRED');
        } else if (bundle.policy.failure_exit_id !== undefined) fail('SCENE_FAILURE_EXIT_INTERFACE_REQUIRED');
        object(scene, ['id', 'name', 'timeline', 'participants', 'tracks', 'sync_points', 'dialogue', 'controls', 'locations', 'numeric_values'].concat(flowVersion ? ['flow'] : []).concat(['scene-3','scene-4'].indexOf(bundle.runtimeVersion)>=0 ? ['interface'] : []).concat(bundle.runtimeVersion==='scene-4'?['data_interface']:[]), 'scene');
        if(bundle.runtimeVersion==='scene-4')root.CchatFsmNumeric.dataInterface(scene.data_interface);
        text(scene.id, 'scene.id'); object(scene.timeline, ['start_tick', 'end_tick', 'timezone'], 'timeline');
        if (scene.timeline.timezone !== 'scene_elapsed') fail('SCENE_CLOCK_MIGRATION_REQUIRED');
        if (scene.timeline.start_tick !== 0) fail('SCENE_ELAPSED_MUST_START_AT_ZERO');
        integer(scene.timeline.end_tick, 1, 72000, 'timeline.end_tick');
        ['controls', 'numeric_values'].concat(flowVersion ? [] : ['locations']).forEach(function (key) { if (list(scene[key], key).length) fail('SCENE_FEATURE_UNSUPPORTED', key); });
        if (flowVersion) Object.keys(index(scene.locations, 'locations')).forEach(function (id) {
            var location = scene.locations.filter(function (item) { return item.id === id; })[0];
            object(location, ['id', 'name', 'kind', 'place_id', 'dimension', 'revision'], 'locations.' + id);
            choice(location.kind, ['location', 'region'], id + '.kind'); text(location.place_id, id + '.place_id'); text(location.dimension, id + '.dimension'); text(location.revision, id + '.revision');
        });
        var participants = index(scene.participants, 'participants'), tracks = index(scene.tracks, 'tracks'), syncs = index(scene.sync_points, 'sync_points');
        var flowOnlyControl = flowVersion && scene.flow && scene.flow.nodes.some(function (node) {
            return ['snapshot_capture', 'snapshot_restore', 'tasks_clear', 'task_mode_enter', 'task_mode_exit'].indexOf(node.type) >= 0 || root.CchatFsmNumeric && root.CchatFsmNumeric.isNumeric(node);
        });
        // Scripted dialogue is executable without an actor FSM track. The line,
        // recipient and flow validators below still reject invalid references.
        if (!scene.tracks.length && !flowOnlyControl && !list(scene.dialogue && scene.dialogue.lines, 'dialogue.lines').length) fail('EMPTY_SCENE');
        Object.keys(participants).forEach(function (key) {
            var p = participants[key]; object(p, ['id', 'name', 'kind', 'role_id', 'binding', 'uuid', 'required', 'dimension_policy'], 'participants.' + key);
            choice(p.kind, ['agent', 'player', 'system'], key + '.kind'); choice(p.binding, ['runtime_select', 'fixed_uuid'], key + '.binding');
            if (p.dimension_policy !== 'same_dimension') fail('SCENE_FEATURE_UNSUPPORTED', key + '.dimension_policy');
            if (typeof p.required !== 'boolean') fail('INVALID_REQUIRED', key);
            if (p.binding === 'fixed_uuid' && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.uuid || '')) fail('INVALID_UUID', key);
        });
        object(bundle.dependencies, ['fsms', 'cameras'], 'dependencies'); var dependencies = index(bundle.dependencies.fsms, 'dependencies.fsms');
        Object.keys(dependencies).forEach(function (key) {
            var dep = dependencies[key]; object(dep, ['id', 'hash', 'generation', 'asset'], 'dependencies.' + key); hash(dep.hash, key + '.hash');
            integer(dep.generation, 1, 2147483647, key + '.generation');
            if (!dep.asset || dep.asset.generation !== dep.generation || dep.asset.assetId !== dep.id) fail('FSM_IDENTITY_MISMATCH', key);
            choice(dep.asset.runtimeVersion, ['actions-1', 'actions-2'], key + '.runtimeVersion');
        });
        var cameraKeys = Object.create(null);
        list(bundle.dependencies.cameras, 'dependencies.cameras').forEach(function (camera) {
            object(camera, ['source', 'scene', 'revision'], 'camera_dependency'); text(camera.source, 'camera.source'); text(camera.scene, 'camera.scene'); text(camera.revision, 'camera.revision');
            var key = camera.source + ':' + camera.scene; if (cameraKeys[key]) fail('DUPLICATE_CAMERA_DEPENDENCY', key); cameraKeys[key] = camera;
        });
        function participant(id, kind, path) {
            var p = participants[id]; if (!p || (kind && p.kind !== kind)) fail('INVALID_PARTICIPANT_REFERENCE', path);
            if (!p.required && p.kind !== 'system') fail('OPTIONAL_PARTICIPANT_REQUIRED_BY_TRACK', path); return p;
        }
        Object.keys(tracks).forEach(function (key) {
            var track = tracks[key]; object(track, ['id', 'participant_id', 'graph_id', 'dependency_id', 'entry', 'start_tick', 'end_tick', 'channel', 'mode', 'on_complete', 'completion_sync_id', 'target_participant_id', 'viewer_participant_ids'].concat(flowVersion ? ['location_bindings'] : []).concat(bundle.runtimeVersion==='scene-4'?['numeric_inputs','numeric_outputs']:[]), 'tracks.' + key);
            if (track.location_bindings !== undefined) {
                if (!track.location_bindings || typeof track.location_bindings !== 'object' || Array.isArray(track.location_bindings)) fail('FLOW_LOCATION_BINDINGS_INVALID', key);
                Object.keys(track.location_bindings).forEach(function (input) {
                    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(input) || !scene.locations.some(function (location) { return location.id === track.location_bindings[input] && location.kind === 'location'; })) fail('FLOW_LOCATION_INPUT_INVALID', key + '.' + input);
                });
            }
            choice(track.channel, bundle.runtimeVersion==='scene-4'?['behavior','camera','context']:['behavior','camera'], key + '.channel'); choice(track.mode, ['parallel', 'sequence'], key + '.mode');
            choice(track.on_complete, ['continue', 'wait_sync', 'cancel_scene'], key + '.on_complete');
            if(track.channel==='behavior' || track.participant_id)participant(track.participant_id, track.channel === 'behavior' ? 'agent' : null, key);
            var dep = dependencies[track.dependency_id];
            if(bundle.runtimeVersion==='scene-4' && dep)root.CchatFsmNumeric.mappings(track.numeric_inputs,track.numeric_outputs,dep.asset.data_interface); if (!dep || !dep.asset.stages || !dep.asset.stages[track.entry]) fail('FSM_ENTRY_NOT_LOADED', key);
            var inputs = {};
            Object.keys(dep.asset.stages).forEach(function (stageId) {
                var stage = dep.asset.stages[stageId], actions = [stage.action].concat(stage.on_enter || []);
                (stage.hooks || []).forEach(function (hook) { actions = actions.concat(hook.effects || []); });
                actions.forEach(function (action) { if (action && action.type === 'resolve_location_input') inputs[action.input_id] = true; });
            });
            Object.keys(inputs).forEach(function (input) { if (!track.location_bindings || !track.location_bindings[input]) fail('FLOW_LOCATION_INPUT_REQUIRED', key + '.' + input); });
            Object.keys(track.location_bindings || {}).forEach(function (input) { if (!inputs[input]) fail('FLOW_LOCATION_INPUT_UNKNOWN', key + '.' + input); });
            integer(track.start_tick, 0, scene.timeline.end_tick - 1, key + '.start_tick'); integer(track.end_tick, track.start_tick + 1, scene.timeline.end_tick, key + '.end_tick');
            if (track.target_participant_id) participant(track.target_participant_id, null, key + '.target');
            if (track.viewer_participant_ids) { unique(track.viewer_participant_ids, key + '.viewers'); track.viewer_participant_ids.forEach(function (id) { participant(id, 'player', key + '.viewers'); }); }
            if (track.channel === 'camera' && (!track.viewer_participant_ids || !track.viewer_participant_ids.length)) fail('CAMERA_VIEWERS_REQUIRED', key);
            if (track.on_complete === 'wait_sync') {
                var sync = syncs[track.completion_sync_id]; if (!sync || !Array.isArray(sync.track_ids) || sync.track_ids.indexOf(key) < 0) fail('INVALID_COMPLETION_BARRIER', key);
            } else if (track.completion_sync_id) fail('UNUSED_COMPLETION_BARRIER', key);
        });
        Object.keys(syncs).forEach(function (key) {
            var sync = syncs[key]; object(sync, ['id', 'name', 'tick', 'mode', 'track_ids'], 'sync_points.' + key);
            if (sync.mode !== 'all') fail('SCENE_FEATURE_UNSUPPORTED', key + '.mode'); integer(sync.tick, 0, scene.timeline.end_tick, key + '.tick');
            unique(sync.track_ids, key + '.track_ids'); if (!sync.track_ids.length) fail('EMPTY_BARRIER', key);
            sync.track_ids.forEach(function (id) { if (!tracks[id] || tracks[id].start_tick > sync.tick) fail('FUTURE_OR_MISSING_BARRIER_TRACK', key + '.' + id); });
        });
        // A prior barrier freezes the clock. A later wait_sync cannot make a
        // prior barrier depend on its own release; barriers consume action results.
        object(scene.dialogue, ['mode', 'lines'], 'dialogue'); if (scene.dialogue.mode !== 'scripted') fail('SCENE_FEATURE_UNSUPPORTED', 'dialogue.mode');
        var lines = index(scene.dialogue.lines, 'dialogue.lines');
        Object.keys(lines).forEach(function (key) {
            var line = lines[key]; object(line, ['id', 'participant_id', 'text', 'at_tick', 'wait_ticks', 'viewer_participant_ids', 'ready_track_id'], 'dialogue.' + key);
            participant(line.participant_id, 'agent', key); if (typeof line.text !== 'string' || !line.text.trim() || line.text.length > 32767) fail('INVALID_TEXT', key);
            integer(line.at_tick, 0, scene.timeline.end_tick - 1, key + '.at_tick'); integer(line.wait_ticks, 0, scene.timeline.end_tick - line.at_tick, key + '.wait_ticks');
            unique(line.viewer_participant_ids, key + '.viewers'); if (!line.viewer_participant_ids.length) fail('TEXT_RECIPIENTS_REQUIRED', key);
            line.viewer_participant_ids.forEach(function (id) { participant(id, 'player', key); });
            if (line.ready_track_id) { var camera = tracks[line.ready_track_id]; if (!camera || camera.channel !== 'camera' || camera.start_tick > line.at_tick || camera.end_tick <= line.at_tick) fail('INVALID_CAMERA_READY_DEPENDENCY', key); }
        });
        object(bundle.requirements, ['actions', 'camera_modes'], 'requirements');
        var actions = Object.create(null); list(bundle.requirements.actions, 'requirements.actions').forEach(function (action) {
            object(action, ['type', 'version'], 'requirements.action'); text(action.type, 'requirements.type'); integer(action.version, 1, 2147483647, 'requirements.version');
            if (actions[action.type]) fail('DUPLICATE_CAPABILITY', action.type); actions[action.type] = action.version;
        });
        unique(bundle.requirements.camera_modes, 'requirements.camera_modes'); bundle.requirements.camera_modes.forEach(function (mode) { choice(mode, ['PATH', 'TRACKING', 'CLOSEUP', 'SHOULDER'], 'camera_modes'); });
        if (bundle.runtimeVersion === 'scene-3' || bundle.runtimeVersion==='scene-4' && scene.interface) validateInterface(scene);
        if (flowVersion) validateFlow(scene.flow, scene);
        if (['scene-3','scene-4'].indexOf(bundle.runtimeVersion)>=0 && scene.interface) scene.interface.entries.forEach(function (entry) { selectFlow(scene, entry.id, 'scene'); });
        canonical(bundle); return bundle;
    }
    function request(value) {
        object(value, ['request_id', 'asset_id', 'generation', 'source_hash', 'context_id', 'bindings', 'entry_id', 'mode', 'flow_node_id', 'story_run_id', 'numeric_inputs'], 'request');
        ['request_id', 'asset_id', 'context_id'].forEach(function (key) { text(value[key], key); }); integer(value.generation, 1, 2147483647, 'request.generation'); hash(value.source_hash, 'request.source_hash');
        if (!value.bindings || typeof value.bindings !== 'object' || Array.isArray(value.bindings)) fail('INVALID_BINDINGS');
        if (value.mode != null && ['scene', 'node'].indexOf(value.mode) < 0) fail('SCENE_MODE_INVALID');
        if ((value.mode === 'node') !== (value.flow_node_id != null)) fail('SCENE_NODE_MODE_REQUIRED');
        ['entry_id', 'flow_node_id', 'story_run_id'].forEach(function (field) { if (value[field] != null) text(value[field], field); });
    }
    function validateInterface(scene) {
        var value = scene.interface; object(value, ['version', 'entries', 'exits'], 'interface');
        if (value.version !== 1) fail('SCENE_INTERFACE_VERSION');
        var nodes = index(scene.flow.nodes, 'flow.nodes'), entries = index(value.entries, 'interface.entries'), exits = index(value.exits, 'interface.exits'), declared = {};
        if (!value.entries.length || !value.exits.length) fail('SCENE_INTERFACE_EMPTY');
        value.entries.concat(value.exits).forEach(function (port) { object(port, ['id', 'name', 'node_id'], 'interface.port'); text(port.name, 'port.name'); if (!nodes[port.node_id]) fail('SCENE_INTERFACE_NODE', port.id); });
        value.exits.forEach(function (port) { if (nodes[port.node_id].type !== 'end' || declared[port.node_id]) fail('SCENE_INTERFACE_EXIT', port.id); declared[port.node_id] = port.id; });
        scene.flow.nodes.forEach(function (node) { if (node.type === 'end' && !declared[node.id]) fail('SCENE_EXIT_UNDECLARED', node.id); });
        if (!value.entries.some(function (port) { return port.node_id === scene.flow.entry; })) fail('SCENE_DEFAULT_ENTRY_UNDECLARED');
        return { entries: entries, exits: exits, endExits: declared };
    }
    function selectFlow(scene, entryId, mode, nodeId) {
        var ports = validateInterface(scene), entry = entryId ? ports.entries[entryId] : scene.interface.entries.filter(function (port) { return port.node_id === scene.flow.entry; })[0];
        if (!entry) fail('SCENE_ENTRY_UNKNOWN', entryId);
        var selected = {}, nodes = index(scene.flow.nodes, 'flow.nodes'), start = mode === 'node' ? nodeId : entry.node_id, queue = [start], calls = {};
        if (!nodes[start]) fail('SCENE_ENTRY_UNKNOWN', start);
        while (queue.length) { var id = queue.shift(); if (selected[id]) continue; selected[id] = true; if (mode !== 'node') scene.flow.edges.filter(function (edge) { return edge.source === id; }).forEach(function (edge) { queue.push(edge.target); }); }
        Object.keys(selected).forEach(function (id) { if (nodes[id].type === 'track') calls[nodes[id].ref] = true; });
        Object.keys(selected).forEach(function (id) {
            var node = nodes[id], dependency = node.type === 'ready' ? node.ref : node.type === 'condition' && node.condition.type === 'track_result' ? node.condition.track_id : null;
            if (node.type === 'dialogue') { var line = scene.dialogue.lines.filter(function (item) { return item.id === node.ref; })[0]; dependency = line && line.wait_for_camera_track_id; }
            if (dependency && !calls[dependency]) fail('SCENE_ENTRY_DEPENDENCY_MISSING', id + ':' + dependency);
            if (mode === 'node' && ['ready', 'join', 'fork', 'end'].indexOf(node.type) >= 0) fail('SCENE_NODE_DEBUG_UNSUPPORTED', id);
        });
        if (mode !== 'node') {
            // An end activates when any incoming taken path reaches it. A path
            // records exclusive result-port decisions; fork edges are concurrent.
            // Compatible paths to different exits would make a transition ambiguous.
            var paths = [{ id: start, decisions: {} }], endings = [], visits = 0;
            while (paths.length) {
                if (++visits > 4096) fail('SCENE_FLOW_PATH_LIMIT');
                var path = paths.pop(), current = nodes[path.id];
                if (current.type === 'end') { endings.push(path); continue; }
                scene.flow.edges.filter(function (edge) { return edge.source === path.id; }).forEach(function (edge) {
                    var decisions = Object.assign({}, path.decisions);
                    if (current.type !== 'fork') decisions[current.id] = edge.port;
                    paths.push({ id: edge.target, decisions: decisions });
                });
            }
            endings.forEach(function (left, i) { endings.slice(i + 1).forEach(function (right) {
                if (left.id !== right.id && Object.keys(left.decisions).every(function (key) { return right.decisions[key] === undefined || right.decisions[key] === left.decisions[key]; })) fail('SCENE_EXIT_AMBIGUOUS', left.id + ':' + right.id);
            }); });
        }
        return { selected: selected, entry: start, entry_id: entry.id, exits: ports.endExits };
    }
    var root = typeof globalThis !== 'undefined' ? globalThis : global;
    root.CchatSceneContract = { validate: validate, validateFlow: validateFlow, validateInterface: validateInterface, selectFlow: selectFlow, flowPorts: flowPorts, request: request, canonical: canonical, bundleContent: bundleContent, object: object, fail: fail };
    if (typeof global !== 'undefined') global.CchatSceneContract = root.CchatSceneContract;
})();
