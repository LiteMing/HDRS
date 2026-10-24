// priority: 91
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional editor/action compatibility. No CreatureChat Java camera classes.
(function () {
    var Native = null;
    try { Native = Java.loadClass('team.creative.cmdcam.server.CameraScripts'); } catch (missing) {}
    var records = global.cchatCameraCompatRecords || (global.cchatCameraCompatRecords = {});
    function copy(value) { return JSON.parse(JSON.stringify(value)); }
    global.createCchatCameraCompat = function (env) {
        var scope = '';
        function native() { if (!Native) throw new Error('CMDCAM_SCRIPT_API_UNAVAILABLE'); return Native; }
        function read(value) { return JSON.parse(String(value)); }
        function record(id) { if (!records[id]) throw new Error('CAMERA_RECORD_MISSING'); return records[id]; }
        function decorate(id, view) {
            var item = record(id), input = item.input;
            view.input = copy(input);
            ['scene_run_id', 'scene_track_id', 'fsm_run_id', 'host_id'].forEach(function (key) { if (input[key]) view[key] = input[key]; });
            item.last = copy(view); return view;
        }
        function query(server, id) { var item = record(id); return decorate(id, read(native().queryJson(server, item.input.host_id, id))); }
        function resolve(server, input) {
            var a = input.action, fixed = input.fixed_binding;
            var dim, viewers, target;
            if (a.type === 'cmdcam_start_bound') {
                if (a.capability_version !== 3 || !fixed || a.players_selector || a.target_selector) throw new Error('SCENE_FIXED_BINDING_REQUIRED');
                if (!input.scene_run_id || !input.scene_track_id || !input.fsm_run_id) throw new Error('SCENE_CORRELATION_REQUIRED');
                dim = fixed.dimension; viewers = fixed.viewer_uuids; target = fixed.target_uuid;
            } else {
                // Selector-based legacy diagnostics retain their original
                // operator gate. Scene viewers are frozen by the authorized
                // Scene host, independently of the player's command level.
                var observer = env.find(input.observer_uuid);
                if (!observer || !observer.createCommandSourceStack().hasPermission(4)) throw new Error('CAMERA_DIAGNOSTIC_PERMISSION_REQUIRED');
                if (a.capability_version !== 2) throw new Error('CAMERA_MIGRATION_REQUIRED');
                var actor = env.find(input.actor_uuid);
                if (!actor || !actor.isAlive()) throw new Error('ACTOR_MISSING');
                dim = env.position(actor).dimension;
                var source = observer.createCommandSourceStack().withLevel(actor.level).withPosition(actor.position());
                var Parser = Java.loadClass('net.minecraft.commands.arguments.selector.EntitySelectorParser'), Reader = Java.loadClass('com.mojang.brigadier.StringReader');
                function select(selector, players) {
                    var reader = new Reader(selector), parsed = new Parser(reader).parse();
                    if (reader.canRead()) throw new Error('INVALID_SELECTOR_TRAILING_INPUT');
                    var result = [], entities = players ? parsed.findPlayers(source) : parsed.findEntities(source);
                    for (var e of entities) result.push(String(e.getUUID()));
                    return result;
                }
                viewers = select(a.players_selector, true);
                if (a.mode !== 'path') { var targets = select(a.target_selector, false); if (targets.length !== 1) throw new Error('TARGET_MISSING_OR_AMBIGUOUS'); target = targets[0]; }
            }
            if (!Array.isArray(viewers) || !viewers.length || viewers.some(function (id, i) { return viewers.indexOf(id) !== i; })) throw new Error('INVALID_FIXED_CAMERA_BINDING');
            if (fixed) {
                viewers.forEach(function (uuid) {
                    var player = env.find(uuid);
                    if (!player || !player.isAlive() || typeof player.getGameProfile !== 'function' || env.position(player).dimension !== dim)
                        throw new Error('CAMERA_VIEWER_UNAVAILABLE:' + uuid);
                });
                if (target) {
                    var entity = env.find(target);
                    if (!entity || !entity.isAlive() || env.position(entity).dimension !== dim) throw new Error('CAMERA_TARGET_UNAVAILABLE');
                }
            }
            var request = { mode: ({ path: 'PATH', tracking: 'TRACKING', preset_closeup: 'CLOSEUP', preset_shoulder: 'SHOULDER' })[a.mode], dimension: dim, players: viewers.slice(), options: input.options };
            if (!request.mode) throw new Error('INVALID_MODE');
            if (a.soft_release === true) {
                if (read(native().capabilitiesJson(server)).softRelease !== true) throw new Error('CMDCAM_SOFT_RELEASE_UNAVAILABLE');
                request.soft_release = true;
            }
            if (a.mode === 'path' && target) throw new Error('PATH rejects target');
            if (a.mode !== 'path') { if (!target) throw new Error('TARGET_MISSING'); request.target = { uuid: target, dimension: dim }; }
            if (a.mode === 'path' || a.mode === 'tracking') {
                var result = read(native().assetsJson(server, dim, a.scene_name)), asset = result.value;
                if (result.error !== 'NONE' || !asset) throw new Error(result.error || 'SCENE_MISSING');
                if (a.type === 'cmdcam_start_bound' && (!a.scene_revision || !a.scene_source)) throw new Error('CAMERA_REVISION_REQUIRED');
                if (a.scene_revision && a.scene_revision !== asset.revision || a.scene_source && a.scene_source !== asset.source) throw new Error('STALE_REVISION');
                request.scene = a.scene_name; request.revision = asset.revision; request.source = asset.source;
            }
            if (a.duration_ms != null) request.duration_ms = a.duration_ms;
            if (a.loop != null) request.loop = a.loop;
            return request;
        }
        function start(server, id, json, sceneOnly) {
            var input = JSON.parse(json), old = records[id];
            if (sceneOnly && (input.action.type !== 'cmdcam_start_bound' || !input.scene_run_id || !input.scene_track_id || !input.fsm_run_id))
                throw new Error('CAMERA_SCENE_CONTEXT_REQUIRED');
            if (old && JSON.stringify(old.input) !== JSON.stringify(input)) throw new Error('IDEMPOTENCY_CONFLICT');
            if (!old && Object.keys(records).length >= 1024) {
                Object.keys(records).some(function (key) { var v = records[key].last; if (v && v.business_status !== 'running' && v.cleanup_status === 'confirmed') { delete records[key]; return true; } return false; });
                if (Object.keys(records).length >= 1024) throw new Error('CAMERA_COMPAT_CAPACITY');
            }
            var request = old ? old.request : resolve(server, input);
            if (!old) records[id] = { input: copy(input), request: request };
            return JSON.stringify(decorate(id, read(native().startJson(server, input.host_id, id, JSON.stringify(request)))));
        }
        return {
            replaceHost: function (server, id) { native().openScope(server, id); scope = id; },
            heartbeat: function (server, id) { native().heartbeat(server, id); },
            releaseHost: function (server, id) { if (Native && scope) Native.releaseScope(server, id); },
            capabilitiesJson: function (server) {
                var facts = { implementation_available: true, environment_available: false, acceptance_verified: false, executable: false };
                try { facts.runtime = read(native().capabilitiesJson(server)); if (facts.runtime.scriptApiVersion !== 1) throw new Error('CMDCAM_SCRIPT_API_VERSION_MISMATCH'); facts.environment_available = true; facts.executable = true; facts.scope = 'scene'; }
                catch (error) { facts.reason = String(error.message || error); } return JSON.stringify(facts);
            },
            startDiagnosticJson: function (server, id, json) {
                return start(server, id, json, false);
            },
            startSceneJson: function (server, id, json) { return start(server, id, json, true); },
            queryJson: function (server, id) { return JSON.stringify(query(server, id)); },
            listJson: function (server) { return JSON.stringify(Object.keys(records).map(function (id) {
                try { return query(server, id); } catch (error) { var view = copy(records[id].last || { execution_id: id }); if (view.cleanup_status !== 'confirmed') view.cleanup_status = 'unconfirmed'; view.record_missing = true; return view; }
            })); },
            controlJson: function (server, actor, id, control) { var item = record(id); if (actor !== item.input.actor_uuid) throw new Error('WRONG_CAMERA_ACTOR'); return JSON.stringify(decorate(id, read(native().controlJson(server, item.input.host_id, id, control)))); },
            controlOwnedJson: function (server, owner, id, control) { if (record(id).input.host_id !== owner) throw new Error('WRONG_CAMERA_HOST'); return JSON.stringify(decorate(id, read(native().controlJson(server, owner, id, control)))); },
            detach: function (server, id, reason) { native().detach(server, record(id).input.host_id, id, reason); },
            releaseScene: function (server, owner, scene, reason) { Object.keys(records).forEach(function (id) { var item = records[id]; if (item.input.host_id === owner && item.input.scene_run_id === scene) native().detach(server, owner, id, reason); }); },
            assetsJson: function (server, dimension, name) { return String(native().assetsJson(server, dimension, name)); },
            clientJson: function (server, player) { return String(native().clientJson(server, player)); }
        };
    };
})();
