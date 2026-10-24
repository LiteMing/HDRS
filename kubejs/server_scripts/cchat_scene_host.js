// priority: 95
// SPDX-License-Identifier: AGPL-3.0-or-later
// Narrow adapters; the existing FSM runner owns execution and entity claims.
(function () {
    function createHost(options) {
        var contract = global.CchatSceneContract, runner = options.runner;
        if (!runner || !options.sha256 || !options.resolveBinding) throw new Error('SCENE_HOST_INCOMPLETE');
        var choice = !options.offerChoice && global.CchatSceneChoice ? global.CchatSceneChoice.create() : null;
        var offerChoice = options.offerChoice || choice && choice.offerChoice;
        function clone(value) { return JSON.parse(JSON.stringify(value)); }
        function contextId() { return typeof options.contextId === 'function' ? options.contextId() : options.contextId; }
        function capabilities() { return options.capabilities ? options.capabilities() : { environment_available: false, actions: [], camera_modes: [] }; }
        function actions(asset) {
            var result = [];
            Object.keys(asset.stages || {}).forEach(function (key) {
                var stage = asset.stages[key]; if (stage.action) result.push(stage.action);
                (stage.on_enter || []).forEach(function (action) { result.push(action); });
                (stage.hooks || []).forEach(function (hook) { (hook.effects || []).forEach(function (action) { result.push(action); }); });
            }); return result;
        }
        function resolvePlaces(bundle, bindings, authority) {
            var result = {};
            (bundle.scene.locations || []).forEach(function (reference) {
                if (!options.resolvePlace) throw new Error('FLOW_LOCATION_API_UNAVAILABLE');
                var place = options.resolvePlace(clone(reference), bindings, authority);
                if (!place || place.place_id !== reference.place_id || place.kind !== reference.kind || place.dimension !== reference.dimension || place.revision !== reference.revision) throw new Error('FLOW_LOCATION_REVISION_MISMATCH:' + reference.id);
                if (place.kind === 'location' && ![place.x, place.y, place.z].every(Number.isFinite)) throw new Error('FLOW_LOCATION_POSITION_INVALID:' + reference.id);
                if (place.kind === 'region') {
                    var b = place.bounds;
                    if (!b || !['minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ'].every(function (key) { return Number.isFinite(b[key]); }) || b.minX >= b.maxX || b.minY >= b.maxY || b.minZ >= b.maxZ) throw new Error('FLOW_REGION_BOUNDS_INVALID:' + reference.id);
                }
                if (bindings && Object.keys(bindings).some(function (id) { return bindings[id].dimension !== place.dimension; })) throw new Error('FLOW_LOCATION_DIMENSION_MISMATCH:' + reference.id);
                result[reference.id] = clone(place);
            }); return result;
        }
        function verify(bundle) {
            contract.validate(bundle);
            if (options.sha256(contract.bundleContent(bundle)) !== bundle.source_hash) throw new Error('SCENE_HASH_MISMATCH');
            var caps = capabilities(), reasons = [], resources = {}, requirements = {}, actualActions = {}, actualModes = {}, cameraDeps = {};
            bundle.requirements.actions.forEach(function (item) { requirements[item.type] = item.version; });
            bundle.dependencies.cameras.forEach(function (item) { cameraDeps[item.source + ':' + item.scene] = item.revision; });
            if (caps.environment_available !== true) reasons.push('SCENE_ENVIRONMENT_UNAVAILABLE');
            bundle.dependencies.fsms.forEach(function (dependency) {
                if (options.sha256(contract.canonical(dependency.asset)) !== dependency.hash) throw new Error('FSM_HASH_MISMATCH:' + dependency.id);
                actions(dependency.asset).forEach(function (action) {
                    var descriptor = (caps.actions || []).filter(function (item) { return (item.type || item.id) === action.type; })[0];
                    if (!descriptor || descriptor.version !== requirements[action.type] || (action.capability_version != null && action.capability_version !== descriptor.version)) reasons.push('ACTION_CAPABILITY_MISMATCH:' + action.type);
                    if (descriptor && descriptor.available === false) reasons.push('ACTION_ENVIRONMENT_UNAVAILABLE:' + action.type);
                    if (options.actionSupport) {
                        var available = options.actionSupport(action);
                        if (!available || available.available !== true) reasons.push('ACTION_ENVIRONMENT_UNAVAILABLE:' + action.type + ':' + (available && available.reason || 'UNKNOWN'));
                    }
                    actualActions[action.type] = true;
                    // v2 remains available to its diagnostic entry, never silently
                    // reinterpreted as fixed-binding Scene input.
                    if (action.type.indexOf('cmdcam_') === 0) {
                        if (action.type !== 'cmdcam_start_bound' || action.capability_version !== 3) reasons.push('SCENE_CAMERA_REQUIRES_V3:' + action.type);
                        var mode = { path: 'PATH', tracking: 'TRACKING', preset_closeup: 'CLOSEUP', preset_shoulder: 'SHOULDER' }[action.mode];
                        if (!mode || bundle.requirements.camera_modes.indexOf(mode) < 0 || (caps.camera_modes || []).indexOf(mode) < 0) reasons.push('CAMERA_MODE_UNAVAILABLE:' + action.mode);
                        actualModes[mode] = true;
                        if (mode === 'PATH' || mode === 'TRACKING') {
                            if (!action.scene_source || !action.scene_revision || cameraDeps[action.scene_source + ':' + action.scene_name] !== action.scene_revision) reasons.push('CAMERA_DEPENDENCY_MISMATCH:' + action.scene_name);
                        }
                    }
                    if (action.target_selector || action.players_selector) reasons.push('SCENE_DYNAMIC_SELECTOR_FORBIDDEN:' + action.type);
                    if (action.target_ref === 'hint' || ['nearest', 'entity_state', 'entry_state'].indexOf(action.companion_ref) >= 0) reasons.push('SCENE_DYNAMIC_BINDING_FORBIDDEN:' + action.type);
                    ['guard', 'condition', 'until_condition', 'leader_condition'].forEach(function (key) { if (action[key] && action[key].selector) reasons.push('SCENE_DYNAMIC_CONDITION_FORBIDDEN:' + action.type); });
                });
                if (dependency.asset.lifecycle) ['entry_condition', 'exit_condition'].forEach(function (key) { if (dependency.asset.lifecycle[key] && dependency.asset.lifecycle[key].selector) reasons.push('SCENE_DYNAMIC_LIFECYCLE_FORBIDDEN:' + dependency.id); });
                Object.keys(dependency.asset.stages || {}).forEach(function (key) {
                    var stage = dependency.asset.stages[key];
                    // Resource inspection recognizes on_exit conservatively, but
                    // the production FSM runner has no execution semantics for it.
                    if (Object.prototype.hasOwnProperty.call(stage, 'on_exit')) reasons.push('SCENE_FSM_ON_EXIT_UNSUPPORTED:' + dependency.id + ':' + key);
                    (stage.hooks || []).forEach(function (hook) {
                        if (hook.condition && hook.condition.selector) reasons.push('SCENE_DYNAMIC_HOOK_FORBIDDEN:' + dependency.id + ':' + key);
                    });
                });
            });
            Object.keys(requirements).forEach(function (type) { if (!actualActions[type]) reasons.push('UNUSED_ACTION_REQUIREMENT:' + type); });
            bundle.requirements.camera_modes.forEach(function (mode) { if (!actualModes[mode]) reasons.push('UNUSED_CAMERA_REQUIREMENT:' + mode); });
            bundle.dependencies.cameras.forEach(function (dependency) {
                if (!options.cameraAsset || options.cameraAsset(clone(dependency)) !== true) reasons.push('CAMERA_ASSET_NOT_LOADED:' + dependency.source + ':' + dependency.scene);
            });
            bundle.scene.tracks.forEach(function (track) {
                var dep = bundle.dependencies.fsms.filter(function (item) { return item.id === track.dependency_id; })[0];
                var inputs = {}, boundInputs = track.location_bindings || {};
                actions(dep.asset).forEach(function (action) { if (action.type === 'resolve_location_input') inputs[action.input_id] = true; });
                Object.keys(inputs).forEach(function (key) { if (!boundInputs[key]) reasons.push('FLOW_LOCATION_INPUT_REQUIRED:' + track.id + ':' + key); });
                Object.keys(boundInputs).forEach(function (key) { if (!inputs[key]) reasons.push('FLOW_LOCATION_INPUT_UNKNOWN:' + track.id + ':' + key); });
                try {
                    runner.validate(dep.asset, track.entry); var resource = runner.inspectResources(dep.asset, track.entry);
                    if (track.channel === 'camera' && (!resource.camera || resource.body || resource.actor_required)) throw new Error('CAMERA_TRACK_REQUIRES_PURE_CAMERA');
                    if (track.channel === 'context' && (resource.body || resource.actor_required || resource.camera)) throw new Error('CONTEXT_TRACK_RESOURCE_VIOLATION');
                    if (track.channel === 'behavior' && resource.camera) throw new Error('CAMERA_REQUIRES_CAMERA_TRACK');
                    resources[track.id] = resource;
                } catch (error) { reasons.push(track.id + ':' + String(error.message || error)); }
            });
            if (bundle.scene.flow) {
                resolvePlaces(bundle, null, null);
                bundle.scene.flow.nodes.forEach(function (node) {
                    if (node.type === 'choice' && !offerChoice) reasons.push('FLOW_CHOICE_API_UNAVAILABLE');
                    if (['snapshot_capture', 'snapshot_restore', 'tasks_clear', 'task_mode_enter', 'task_mode_exit'].indexOf(node.type) >= 0 && !options.control) reasons.push('SCENE_CONTROL_API_UNAVAILABLE');
                    if (node.type === 'condition' && node.condition.type !== 'track_result' && !options.position && !options.actionHost.position) reasons.push('FLOW_POSITION_API_UNAVAILABLE');
                });
            }
            return { implementation_available: true, environment_available: caps.environment_available === true, execution_supported: reasons.length === 0,
                acceptance_verified: options.acceptance ? options.acceptance(clone(bundle)) === true : false, assets_loaded: reasons.length === 0, reasons: reasons, resources: resources };
        }
        function freezeBindings(bundle, supplied, authority) {
            var result = {}, dimension = null, byId = {};
            bundle.scene.participants.forEach(function (slot) { byId[slot.id] = slot; });
            Object.keys(supplied).forEach(function (id) { if (!byId[id] || byId[id].kind === 'system') throw new Error('UNKNOWN_BINDING:' + id); });
            bundle.scene.participants.forEach(function (slot) {
                if (slot.kind === 'system') return;
                var binding = supplied[slot.id];
                if (!binding) { if (slot.required) throw new Error('REQUIRED_BINDING:' + slot.id); return; }
                contract.object(binding, ['uuid', 'dimension'], 'bindings.' + slot.id);
                if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(binding.uuid || '') || typeof binding.dimension !== 'string' || !binding.dimension) throw new Error('INVALID_BINDING:' + slot.id);
                if (slot.binding === 'fixed_uuid' && slot.uuid.toLowerCase() !== binding.uuid.toLowerCase()) throw new Error('FIXED_BINDING_MISMATCH:' + slot.id);
                var actual = options.resolveBinding(clone(slot), clone(binding), authority);
                if (!actual || String(actual.uuid).toLowerCase() !== binding.uuid.toLowerCase() || actual.dimension !== binding.dimension || actual.kind !== slot.kind) throw new Error('BINDING_UNAVAILABLE:' + slot.id);
                if (dimension && actual.dimension !== dimension) throw new Error('SCENE_DIFFERENT_DIMENSION'); dimension = actual.dimension;
                result[slot.id] = { uuid: String(actual.uuid).toLowerCase(), dimension: actual.dimension, kind: actual.kind };
            });
            return result;
        }
        function bindingsFor(bundle, track, bindings, authority) {
            var participant = bindings[track.participant_id], viewers = (track.viewer_participant_ids || []).map(function (id) { return bindings[id].uuid; });
            if (new Set(viewers).size !== viewers.length) throw new Error('DUPLICATE_ACTUAL_VIEWER');
            var target = bindings[track.target_participant_id], players = Object.keys(bindings).filter(function (id) { return bindings[id].kind === 'player'; }), binding = {};
            if (viewers.length === 1) binding.observer_uuid = viewers[0];
            else if (players.length === 1) binding.observer_uuid = bindings[players[0]].uuid;
            else if (authority.operator_uuid && players.some(function (id) { return bindings[id].uuid === authority.operator_uuid; })) binding.observer_uuid = authority.operator_uuid;
            if (participant && participant.kind === 'agent') binding.actor_uuid = participant.uuid;
            binding.dimension = participant ? participant.dimension : (target ? target.dimension : (bindings[(track.viewer_participant_ids || [])[0]] || {}).dimension);
            if (target) binding.target_uuid = target.uuid;
            if (track.channel === 'camera') binding.camera = { viewer_uuids: viewers, target_uuid: target ? target.uuid : null, dimension: binding.dimension };
            return binding;
        }
        return {
            contextId: contextId, now: options.now, id: options.id, verify: verify, bind: freezeBindings, bindLocations: resolvePlaces,
            reportFailure: options.reportFailure,
            available: function (binding) { return options.available ? options.available(binding.uuid, binding.dimension, binding.kind) === true : false; },
            authorize: function (authority) {
                if (!authority || (!authority.operator_uuid && !authority.device_id && authority.server_command !== true) || !authority.creator_id || authority.context_id !== contextId()) throw new Error('SCENE_AUTHORITY_OR_CONTEXT_INVALID');
                if (!authority.operator_uuid && !options.authorize) throw new Error('SCENE_AUTHORIZATION_REQUIRED');
                if (options.authorize && options.authorize(authority) !== true) throw new Error('SCENE_AUTHORIZATION_EXPIRED');
            },
            startTrack: function (bundle, track, bindings, authority, sceneId, places, numericInputs, storyId) {
                var dep = bundle.dependencies.fsms.filter(function (item) { return item.id === track.dependency_id; })[0];
                var bound = bindingsFor(bundle, track, bindings, authority);
                if (track.location_bindings) {
                    bound.location_inputs = {};
                    Object.keys(track.location_bindings).forEach(function (input) {
                        var point = places && places[track.location_bindings[input]];
                        if (!point || point.kind !== 'location' || point.dimension !== bound.dimension) throw new Error('FLOW_LOCATION_INPUT_UNAVAILABLE:' + input);
                        bound.location_inputs[input] = clone(point);
                    });
                }
                actions(dep.asset).forEach(function (action) {
                    if (options.actionSupport) {
                        var available = options.actionSupport(action, bound);
                        if (!available || available.available !== true) throw new Error('BOUND_ACTION_UNAVAILABLE:' + action.type + ':' + (available && available.reason || 'UNKNOWN'));
                    }
                    if (action.type === 'cmdcam_start_bound' && (action.mode === 'path' || action.mode === 'tracking')) {
                        if (!options.cameraAsset || options.cameraAsset({ source: action.scene_source, scene: action.scene_name, revision: action.scene_revision, dimension: bound.dimension }) !== true) throw new Error('BOUND_CAMERA_ASSET_REVISION_MISMATCH');
                    }
                });
                if (options.validateActor) options.validateActor(dep.asset, bound);
                var id = runner.start(dep.asset, track.entry, bound, { persistent_wait:bundle.policy.wait_mode === 'persistent-v1', source_hash:dep.hash, story_run_id:storyId, numeric_inputs:numericInputs, scene_run_id: sceneId, scene_track_id: track.id, camera_only: track.channel === 'camera', label: bundle.scene.id + '/' + track.id });
                if (runner.pin) runner.pin(id); return id;
            },
            queryTrack: function (id) { return runner.get(id); },
            cancelTrack: function (id, reason) { return runner.cancel(id, reason); },
            releaseTrack: function (id) { if (runner.unpin) runner.unpin(id); },
            preflightControl: function (id, control) { return runner.preflightControl ? runner.preflightControl(id, control) : { supported: false, reason: 'CONTROL_PREFLIGHT_UNAVAILABLE' }; },
            controlTrack: function (id, control) { return control === 'PAUSE' ? runner.pause(id) : runner.resume(id); },
            cameraQuery: function (id) { return options.actionHost.cameraQuery(id); },
            publishText: function (bundle, line, bindings, sceneId) {
                var viewers = line.viewer_participant_ids.map(function (id) { return bindings[id].uuid; });
                if (!options.publishText) throw new Error('TEXT_API_UNAVAILABLE');
                return options.publishText({ scene_run_id: sceneId, line_id: line.id, actor_uuid: bindings[line.participant_id].uuid, viewer_uuids: viewers, text: line.text });
            },
            offerChoice: function (request) { return offerChoice ? offerChoice(clone(request)) : false; },
            evaluateCondition: function (condition, bindings, places) {
                var binding = bindings[condition.participant_id], read = options.position || options.actionHost.position;
                if (!binding || !read) throw new Error('FLOW_POSITION_API_UNAVAILABLE');
                var point = read(binding.uuid);
                if (!point || point.dimension !== binding.dimension || ![point.x, point.y, point.z].every(Number.isFinite)) throw new Error('FLOW_POSITION_UNAVAILABLE');
                if (condition.type === 'participant_distance') {
                    var target = bindings[condition.target_participant_id], other = target && read(target.uuid);
                    if (!other || other.dimension !== point.dimension || ![other.x, other.y, other.z].every(Number.isFinite)) throw new Error('FLOW_POSITION_UNAVAILABLE');
                    return Math.pow(point.x - other.x, 2) + Math.pow(point.y - other.y, 2) + Math.pow(point.z - other.z, 2) <= condition.max_distance * condition.max_distance;
                }
                if (condition.type === 'region_contains') {
                    var region = places[condition.location_id], b = region && region.bounds;
                    if (!b || region.dimension !== point.dimension) throw new Error('FLOW_REGION_UNAVAILABLE');
                    return point.x >= b.minX && point.x < b.maxX && point.y >= b.minY && point.y < b.maxY && point.z >= b.minZ && point.z < b.maxZ;
                }
                throw new Error('FLOW_CONDITION_UNSUPPORTED');
            },
            // Optional independent identity journal; contains no scheduling logic.
            record: function (snapshot) { if (options.record) options.record(snapshot); },
            nativeControl: options.actionHost && options.actionHost.nativeControl,
            control: options.control,
            finish: options.finish,
            captureCheckpoint: options.captureCheckpoint,
            restoreCheckpoint: options.restoreCheckpoint
        };
    }
    global.createCchatSceneHost = createHost;
})();
