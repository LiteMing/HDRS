// priority: 85
// SPDX-License-Identifier: AGPL-3.0-or-later
// World-bound acceptance requests. This file only binds/starts assets; the
// published routine and tests share cchat_action_runtime.js for all execution.
(function () {
    var UUID = Java.loadClass('java.util.UUID');
    var root = 'kubejs/exported/cchat_action_tests/';
    var settings = { points: {}, bedtime: { enabled: false } }, processed = {}, handoffs = {};
    var initializedWorld = '', initializedContext = '', acceptanceRuns = {}, lastError = '', missingRequests = {};
    var sceneRuntime = null, sceneContext = '', sceneLoaded = [];
    var oldScenes = global.cchatSceneArchive || [];
    if (global.cchatSceneRuntime && oldScenes.indexOf(global.cchatSceneRuntime) < 0) oldScenes.push(global.cchatSceneRuntime);
    global.cchatSceneArchive = oldScenes;
    oldScenes.forEach(function (scene) { scene.dispose('SCRIPT_RELOAD'); });
    function rt() { return global.cchatDirectorRuntime; }
    function settingsPath() { return rt().worldId() + '/cchat-director-tests.json'; }
    function save() { rt().writeJson(settingsPath(), settings); }
    function initialize() {
        var world = rt().worldId(); if (!world || (world === initializedWorld && initializedContext === rt().contextId)) return;
        var data = rt().readJson(settingsPath());
        rt().ensureDirectory(root + 'acks');
        settings = data && data.points && data.bedtime ? data : { points: {}, bedtime: { enabled: false } };
        initializedWorld = world;
        initializedContext = rt().contextId; processed = {}; acceptanceRuns = {}; handoffs = {}; missingRequests = {};
    }
    function player(uuid) {
        var p = rt().server().getPlayerList().getPlayer(UUID.fromString(String(uuid)));
        if (!p) throw new Error('PLAYER_UNAVAILABLE');
        return p;
    }
    function sceneAuthority(request) {
        if (!request.authorization || !request.authorization.device_id) throw new Error('SCENE_AUTHORIZATION_REQUIRED');
        return global.cchatStoryAccess.verify(request);
    }
    function sceneCapabilities() {
        if (!sceneRuntime) return { implementation_available: false, environment_available: false, acceptance_verified: false };
        if (sceneRuntime.capabilities) return sceneRuntime.capabilities();
        var caps = rt().sceneCapabilities ? rt().sceneCapabilities() : {};
        return { implementation_available: true, environment_available: caps.environment_available === true, acceptance_verified: false };
    }
    function scenePlaceCatalog() {
        // This public authoring snapshot never exports NPC/player-private places.
        // Scene v2 references existing world places; it does not register or
        // delete persistent world data when a run starts or gets cancelled.
        try {
            var api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'), list = [], contract = global.CchatSceneContract;
            if (typeof api.listPlacesForAuthoring !== 'function' || !contract) return { available: false, places: [] };
            var Digest = Java.loadClass('java.security.MessageDigest'), JString = Java.loadClass('java.lang.String');
            for (var place of api.listPlacesForAuthoring()) {
                if (String(place.visibility()) !== 'WORLD' || String(place.scope()) !== 'WORLD_PUBLIC') continue;
                var value = { place_id: String(place.placeIdString()), name: String(place.name()), kind: place.isRegion() ? 'region' : 'location', dimension: String(place.dimension()), region_id: String(place.regionId()), updated_at: Number(place.updatedAt()) };
                if (place.isRegion()) {
                    var b = place.bounds(); if (!b) continue;
                    value.bounds = { minX: Number(b.minX()), minY: Number(b.minY()), minZ: Number(b.minZ()), maxX: Number(b.maxX()), maxY: Number(b.maxY()), maxZ: Number(b.maxZ()) };
                } else { value.x = Number(place.x()); value.y = Number(place.y()); value.z = Number(place.z()); }
                var bytes = Digest.getInstance('SHA-256').digest(new JString(contract.canonical(value)).getBytes('UTF-8')), hex = '';
                for (var i = 0; i < bytes.length; i++) hex += ('0' + (Number(bytes[i]) & 255).toString(16)).slice(-2);
                value.revision = 'sha256:' + hex; list.push(value);
            }
            return { available: true, places: list };
        } catch (error) { return { available: false, places: [], reason: String(error.message || error) }; }
    }
    function ensureScene() {
        if (sceneRuntime && sceneContext === rt().contextId) return sceneRuntime;
        if (sceneRuntime) { sceneRuntime.dispose('CONTEXT_CHANGED'); oldScenes.push(sceneRuntime); }
        sceneRuntime = null; sceneContext = rt().contextId; sceneLoaded = [];
        rt().ensureDirectory(root.slice(0, -1));
        if (!global.createCchatSceneHost || !global.createCchatSceneRuntime || !rt().sceneRunner) return null;
        var director = rt(), runner = director.sceneRunner(true), actionHost = director.sceneActionHost(true);
        function actual(uuid, dimension, kind) {
            var entity = kind === 'player' ? player(uuid) : director.find(uuid);
            return entity && entity.isAlive() && String(entity.level.dimension) === dimension && (kind !== 'agent' || !!entity.navigation) ? entity : null;
        }
        var host = global.createCchatSceneHost({ runner: runner, actionHost: actionHost,
            contextId: function () { return director.contextId; }, now: function () { return Number(director.server().tickCount); },
            id: function () { return String(UUID.randomUUID()); },
            sha256: function (text) {
                var Digest = Java.loadClass('java.security.MessageDigest'), JString = Java.loadClass('java.lang.String');
                var bytes = Digest.getInstance('SHA-256').digest(new JString(text).getBytes('UTF-8')), hex = '';
                for (var i = 0; i < bytes.length; i++) hex += ('0' + (Number(bytes[i]) & 255).toString(16)).slice(-2);
                return 'sha256:' + hex;
            },
            capabilities: function () { return director.sceneCapabilities ? director.sceneCapabilities() : { environment_available: false, actions: [], camera_modes: [] }; },
            actionSupport: function (action, bindings) { return director.sceneActionSupport ? director.sceneActionSupport(action, bindings) : { available: false, reason: 'SCENE_ACTION_SUPPORT_UNAVAILABLE' }; },
            acceptance: function () { return false; },
            resolveBinding: function (slot, binding) { return actual(binding.uuid, binding.dimension, slot.kind) ? { uuid: binding.uuid, dimension: binding.dimension, kind: slot.kind } : null; },
            available: function (uuid, dimension, kind) { try { return !!actual(uuid, dimension, kind); } catch (missing) { return false; } },
            position: function (uuid) { return actionHost.position(uuid); },
            resolvePlace: function (reference) {
                var catalog = scenePlaceCatalog();
                if (!catalog.available) throw new Error('FLOW_LOCATION_API_UNAVAILABLE');
                return catalog.places.filter(function (place) { return place.place_id === reference.place_id; })[0] || null;
            },
            validateActor: function (asset, binding) {
                if (!asset.actor || !asset.actor.entity_id) return;
                var entity = director.find(binding.actor_uuid);
                if (!entity || String(entity.type) !== asset.actor.entity_id) throw new Error('ACTOR_TYPE_MISMATCH');
            },
            authorize: function (authority) {
                // Requests are verified above; cleanup remains available to its owner.
                try { return !!authority.creator_id && authority.context_id === director.contextId
                    && (authority.cleanup_only === true || authority.server_command === true || (authority.device_id && global.cchatStoryAccess.authorize(authority, 'play'))); }
                catch (expired) { return false; }
            },
            captureCheckpoint: function (run, authority) {
                var story = ensureStory();
                if (story) return story.captureScene(run, authority);
                // Standalone Scene1/2 installations predate the optional Story host.
                if (['scene-3','scene-4'].indexOf(run.bundle.runtimeVersion)>=0) throw new Error('STORY_CHECKPOINT_UNAVAILABLE');
                return null;
            },
            restoreCheckpoint: function (checkpoint, request, authority) { return ensureStory().restoreCheckpoint(checkpoint, request, authority); },
            control: function (run, node, state, authority) {
                var story = ensureStory();
                if (!story || !story.sceneControl) throw new Error('SCENE_CONTROL_UNAVAILABLE');
                return story.sceneControl(run, node, state, authority);
            },
            finish: function (run) { var story = ensureStory(); if (story && story.sceneFinish) story.sceneFinish(run); },
            reportFailure: function (sceneId, reason, bindings) {
                var message = '剧情场景「' + sceneId + '」执行失败：' + reason + '。可在编辑器检查运行详情并恢复场景或重新启动。';
                console.warn('[Scene] ' + message);
                var Component = Java.loadClass('net.minecraft.network.chat.Component');
                Object.keys(bindings).forEach(function (key) {
                    if (bindings[key].kind !== 'player') return;
                    var recipient = director.find(bindings[key].uuid);
                    if (recipient) recipient.sendSystemMessage(Component.literal(message));
                });
            },
            publishText: function (line) {
                var api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
                // Scripted Scene timing owns this utterance: a previous bubble's
                // speaking hold must not reject the next scheduled line.
                var result = api.publishNpcMessage(line.actor_uuid, line.text, JSON.stringify({ audience: 'PLAYERS', recipients: line.viewer_uuids, queuePolicy: 'FORCE' }));
                var count = result.isSuccess() ? Number(result.getPayload()) : 0;
                return { submitted: result.isSuccess() && count === line.viewer_uuids.length && count > 0, recipients: count,
                    reason: result.isSuccess() ? (count > 0 ? 'SUBMITTED_WITHOUT_DISPLAY_ACK' : 'NO_RECIPIENTS') : String(result.getMessage()) };
            },
            cameraAsset: function (dependency) {
                if (!director.cameraAssets) return false;
                for (var level of director.server().getAllLevels()) {
                    var dimension = String(level.dimension);
                    if (dependency.dimension && dependency.dimension !== dimension) continue;
                    var result = director.cameraAssets({ dimension: dimension, name: dependency.scene }), asset = result && result.value;
                    if (result && result.error === 'NONE' && asset && asset.source === dependency.source && asset.revision === dependency.revision) return true;
                }
                return false;
            },
            record: function (snapshot) { if (director.sceneRecord) director.sceneRecord(snapshot); }
        });
        sceneRuntime = global.createCchatSceneRuntime(host); global.cchatSceneRuntime = sceneRuntime;
        return sceneRuntime;
    }
    var storyBridge = null, storyContext = '';
    function ensureStory() {
        if (!global.createCchatStoryBridge || !ensureScene()) return null;
        if (storyBridge && storyContext === rt().contextId) return storyBridge;
        if (storyBridge) { storyBridge.dispose('CONTEXT_CHANGED'); global.cchatStoryArchive.push(storyBridge); }
        storyContext = rt().contextId;
        storyBridge = global.createCchatStoryBridge({scene: ensureScene(),scenes:sceneSnapshots,authority:sceneAuthority,
            cancelOwner:function(owner,a){[sceneRuntime].concat(oldScenes).forEach(function(s){s.list().forEach(function(r){if(r.id===owner || r.story_run_id===owner)s.cancel(r.id,a);});});},
            authorize:function(a){
                if (!a || !a.creator_id || a.context_id !== rt().contextId) return false;
                if(a.cleanup_only===true || a.server_command===true)return true;
                if(a.device_id)return global.cchatStoryAccess.authorize(a,'play');
                return false;
            }});
        if(global.cchatStoryAccess)global.cchatStoryAccess.onRevoked=function(a){
            var cleanup=Object.assign({},a,{cleanup_only:true});
            [storyBridge].concat(global.cchatStoryArchive || []).forEach(function(b){b.list().forEach(function(r){if(r.device_id===a.device_id)b.runtime.cancel(r.id,cleanup,'DEVICE_REVOKED');});});
            [sceneRuntime].concat(oldScenes).forEach(function(s){s.list().forEach(function(r){if(r.device_id===a.device_id)s.cancel(r.id,cleanup);});});
        };
        return storyBridge;
    }
    function performScene(request) {
        var p = request.payload || {}, scene = ensureScene();
        if (!scene) throw new Error('SCENE_IMPLEMENTATION_UNAVAILABLE');
        if (p.diagnostic !== undefined || p.execution_supported !== undefined || p.authorization !== undefined || p.asset !== undefined || p.operator_uuid !== undefined)
            throw new Error('UNTRUSTED_SCENE_FIELDS');
        var allowed = request.action === 'scene_load' ? ['asset_id', 'generation', 'source_hash']
            : request.action === 'scene_start' ? ['asset_id', 'generation', 'source_hash', 'bindings', 'entry_id', 'mode', 'flow_node_id'] : ['scene_run_id'];
        if (Object.keys(p).some(function (key) { return allowed.indexOf(key) < 0; })) throw new Error('UNKNOWN_SCENE_REQUEST_FIELD');
        if (request.action === 'scene_load') {
            if (typeof p.asset_id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(p.asset_id) || !Number.isInteger(p.generation) || p.generation < 1
                || !/^sha256:[a-f0-9]{64}$/.test(p.source_hash || '')) throw new Error('INVALID_SCENE_IDENTITY');
            var manifest = rt().readJson('kubejs/exported/cchat_scenes/manifests/' + p.asset_id + '.json');
            if (!manifest || manifest.asset_id !== p.asset_id || manifest.generation !== p.generation || manifest.source_hash !== p.source_hash)
                throw new Error('SCENE_PUBLICATION_NOT_CURRENT');
            var bundle = rt().readJson('kubejs/exported/cchat_scenes/bundles/' + p.source_hash.slice(7) + '.json');
            if (!bundle || bundle.assetId !== p.asset_id || bundle.generation !== p.generation || bundle.source_hash !== p.source_hash) throw new Error('SCENE_BUNDLE_IDENTITY_MISMATCH');
            var receipt = scene.load(bundle);
            sceneLoaded = sceneLoaded.filter(function (r) { return r.asset_id !== p.asset_id; }); sceneLoaded.push(receipt);
            return receipt;
        }
        var authority, result;
        if (request.action === 'scene_start') {
            authority = sceneAuthority(request);
            result = scene.start(Object.assign({},p,{ request_id: request.id,context_id: request.context_id }), authority);
            return { scene_run_id: typeof result === 'string' ? result : result.id, scene_run: result, admission_succeeded: true };
        }
        var method = { scene_cancel: 'cancel', scene_pause: 'pause', scene_resume: 'resume',scene_restore:'restore' }[request.action];
        if (!method || !p.scene_run_id) throw new Error('INVALID_SCENE_CONTROL');
        if(!scene.get(p.scene_run_id))scene=oldScenes.filter(function(old){return old.get(p.scene_run_id);})[0] || scene;
        var original = scene.get(p.scene_run_id), trusted = request.authorization;
        if (!trusted || !trusted.creator_id || !original || original.creator_id !== trusted.creator_id) throw new Error('SCENE_OWNER_MISMATCH');
        if(trusted.device_id){
            authority=sceneAuthority(request);
            result=method==='restore'?scene.restore(p.scene_run_id,request.id,authority):scene[method](p.scene_run_id,authority);
            return {scene_run_id:p.scene_run_id,result:result};
        }
        authority = { creator_id: trusted.creator_id, operator_uuid: original.operator_uuid, context_id: rt().contextId,
            diagnostic_authorized: false, cleanup_only: method === 'cancel' };
        result = method === 'restore' ? scene.restore(p.scene_run_id,request.id,authority) : scene[method](p.scene_run_id, authority);
        return { scene_run_id: p.scene_run_id, result: result };
    }
    function checkPayload(p) {
        if (!p || !p.asset || ['actions-1', 'actions-2'].indexOf(p.asset.runtimeVersion) < 0 || !p.bindings) throw new Error('INVALID_ASSET');
        rt().validate(p.asset, p.entry);
        var actor = rt().find(p.bindings.actor_uuid), observer = player(p.bindings.observer_uuid);
        if (!actor || !actor.isAlive() || String(actor.level.dimension) !== String(observer.level.dimension)) throw new Error('BINDING_UNAVAILABLE_OR_DIFFERENT_DIMENSION');
        if (!p.asset.actor || p.asset.actor.entity_id !== String(actor.type)) throw new Error('ACTOR_TYPE_MISMATCH');
        if (p.bindings.target_uuid) {
            var target = rt().find(p.bindings.target_uuid);
            if (!target || !target.isAlive() || String(target.level.dimension) !== String(actor.level.dimension)) throw new Error('TARGET_UNAVAILABLE_OR_DIFFERENT_DIMENSION');
        }
        if (p.handoff && p.handoff !== 'daily_rest') throw new Error('UNKNOWN_HANDOFF');
        if (p.handoff === 'daily_rest' && String(actor.type) !== 'youkaishomecoming:shrine_maiden') throw new Error('DAILY_REST_REQUIRES_REIMU');
        var caps = rt().capabilities();
        if (!caps.navigation_handles) throw new Error('MOD_UPDATE_REQUIRED: 完全重启游戏加载新模组');
        var hasNativeBehavior = Object.keys(p.asset.stages).some(function (k) {
            var action = p.asset.stages[k].action, kind = action && rt().capabilityCatalog().actions.find(function (item) { return item.id === action.type; });
            return kind && kind.runtime && kind.runtime.kind === 'behavior';
        });
        if (hasNativeBehavior && !caps.native_behavior) throw new Error('MOD_UPDATE_REQUIRED: 原生行为 API 尚未加载');
        if (Object.keys(p.asset.stages).some(function (k) { return p.asset.stages[k].action && p.asset.stages[k].action.type === 'talk_to_npc'; }) && !caps.hybrid_lifecycle) throw new Error('HYBRID_ADAPTER_UNAVAILABLE');
    }
    function start(p) {
        checkPayload(p);
        // A manual run uses the same arbiter as a scheduled run. The editor may
        // provide an explicit, temporary priority boost for this one admission;
        // schedule mounts and condition listeners never receive that boost.
        var run = rt().start(p.asset, p.entry, p.bindings, {
            priority: p.priority, manual_test: true, manual_priority_boost: p.manual_priority_boost, label: p.label
        });
        acceptanceRuns[run] = true;
        if (p.handoff === 'daily_rest') handoffs[run] = p.bindings.actor_uuid;
        return run;
    }
    function stopAll() {
        settings.bedtime.enabled = false;
        handoffs = {};
        Object.keys(acceptanceRuns).forEach(function (id) { rt().cancel(id, 'MANUAL_STOP'); });
        if (global.cchatSchedules) global.cchatSchedules.disableAll();
        save();
        return { reason: '已停止验收运行并停用每日召回' };
    }
    function perform(action, p) {
        if (action === 'set_point') {
            if (p.point !== 'a' && p.point !== 'b') throw new Error('UNKNOWN_POINT');
            player(p.player_uuid);
            settings.points[p.point] = rt().position(p.player_uuid); save();
            return { reason: '已记录测点 ' + p.point.toUpperCase() };
        }
        if (action === 'start') return { run_id: start(p), reason: '运行已受理；等待动作结果' };
        if (action === 'schedule_enable') {
            checkPayload(p);
            return { schedule_id: global.cchatSchedules.enable(p), reason: 'FSM 日程挂载已受理；等待排期与运行结果' };
        }
        if (action === 'schedule_disable') {
            global.cchatSchedules.disable(p.schedule_id);
            return { schedule_id: p.schedule_id, reason: '已停用 FSM 日程挂载并释放运行资源' };
        }
        if (action === 'stop') {
            if (acceptanceRuns[p.run_id] !== true) throw new Error('RUN_NOT_FOUND');
            rt().cancel(p.run_id, 'MANUAL_STOP'); delete handoffs[p.run_id];
            return { reason: '已停止指定运行', run_id: p.run_id };
        }
        if (action === 'stop_all') return stopAll();
        if (action === 'runtime_stop' || action === 'entity_tasks_clear') {
            var key = action === 'runtime_stop' ? 'run_id' : 'entity_uuid';
            if (Object.keys(p).length !== 1 || typeof p[key] !== 'string' || !p[key]) throw Error('INVALID_RUNTIME_CONTROL');
            var result = action === 'runtime_stop' ? rt().stopRuntimeRun(p.run_id) : rt().clearActorTasks(p.entity_uuid);
            if (action === 'runtime_stop') delete handoffs[p.run_id];
            else Object.keys(handoffs).forEach(function (id) { if (handoffs[id] === p.entity_uuid) delete handoffs[id]; });
            return result;
        }
        if (action === 'bedtime_disable') {
            if (settings.bedtime.run_id) { rt().cancel(settings.bedtime.run_id, 'SCHEDULE_DISABLED'); delete handoffs[settings.bedtime.run_id]; }
            settings.bedtime.enabled = false; save(); return { reason: '已停用每日召回' };
        }
        if (action === 'bedtime_enable') {
            checkPayload(p);
            var s = p.schedule;
            if (!s || !Number.isInteger(s.start_tick) || !Number.isInteger(s.end_tick) || s.start_tick < 0 || s.end_tick > 24000 || s.start_tick >= s.end_tick) throw new Error('INVALID_SCHEDULE');
            if (settings.bedtime.run_id) { rt().cancel(settings.bedtime.run_id, 'SCHEDULE_UPDATED'); delete handoffs[settings.bedtime.run_id]; }
            settings.bedtime = { enabled: true, payload: p, start_tick: s.start_tick, end_tick: s.end_tick, last_day: null, reason: '等待排期' };
            save(); return { reason: '排期已启用，等待游戏时段' };
        }
        throw new Error('UNKNOWN_ACTION');
    }
    function consume() {
        // The local connector owns directory enumeration and this atomic index.
        // The game only consumes named JSON requests and writes their receipts.
        var index = rt().readJson(root + 'pending.json');
        if (!index || !Array.isArray(index.requests)) return;
        var count = 0;
        for (var entry of index.requests.slice(0, 256)) {
            if (!entry || typeof entry.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(entry.id)) continue;
            var name = entry.id + '.json', requestPath = root + 'requests/' + name;
            var request = null, ack, ackPath = root + 'acks/' + name;
            // Retain the result before writing. If disk IO fails after start(),
            // retry the receipt instead of admitting the same run a second time.
            var cached = processed[entry.id];
            if (cached) {
                var retry = rt().readJson(requestPath);
                if (retry && cached.request && String(cached.request.action).indexOf('scene_') === 0
                    && (retry.context_id !== cached.request.context_id || retry.action !== cached.request.action
                        || JSON.stringify(retry.payload) !== JSON.stringify(cached.request.payload)
                        || (retry.authorization && retry.authorization.creator_id || '') !== (cached.creator_id || ''))) {
                    rt().writeJson(ackPath, { id: entry.id, context_id: rt().contextId, ok: false, reason: 'SCENE_IDEMPOTENCY_CONFLICT', timestamp: Date.now() });
                    rt().removeJson(requestPath); continue;
                }
                rt().writeJson(ackPath, cached); rt().removeJson(requestPath); continue;
            }
            var previous = rt().readJson(ackPath);
            if (previous && previous.id === entry.id) { rt().removeJson(requestPath); continue; }
            try {
                if (++count > 8) break;
                if (!Number.isInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > 262144) throw new Error('REQUEST_TOO_LARGE');
                request = rt().readJson(requestPath);
                // An index can outlive its file, and JsonIO can return null for
                // a temporarily unreadable file. Retry before writing a final
                // negative receipt; no task has been executed at this point.
                if (!request) {
                    missingRequests[entry.id] = (missingRequests[entry.id] || 0) + 1;
                    if (missingRequests[entry.id] < 3) continue;
                    throw new Error('REQUEST_PAYLOAD_UNAVAILABLE');
                }
                delete missingRequests[entry.id];
                if (String(request.id) + '.json' !== name) throw new Error('REQUEST_ID_MISMATCH');
                if (request.context_id !== rt().contextId) throw new Error('CONTEXT_CHANGED');
                var age = Date.now() - Number(request.requested_at);
                if (!Number.isFinite(age) || age < -1000 || age > 30000) throw new Error('REQUEST_EXPIRED');
                var result = String(request.action).indexOf('story_') === 0 ? ensureStory().perform(request) : String(request.action).indexOf('scene_') === 0 ? performScene(request) : perform(request.action, request.payload || {});
                ack = Object.assign({ id: request.id, context_id: rt().contextId, ok: true }, result);
            } catch (err) { ack = { id: entry.id, context_id: rt().contextId, ok: false, reason: String(err.message || err) }; }
            ack.request = request ? { id: request.id, context_id: request.context_id, action: request.action, payload: request.payload } : null;
            if (request && /^(scene|story)_/.test(String(request.action))) ack.creator_id = request.authorization && request.authorization.creator_id || '';
            ack.timestamp = Date.now(); processed[ack.id] = ack;
            rt().writeJson(ackPath, ack);
            rt().removeJson(requestPath);
        }
        var keys = Object.keys(processed); while (keys.length > 128) delete processed[keys.shift()];
        Object.keys(missingRequests).forEach(function (id) { if (!index.requests.some(function (entry) { return entry && entry.id === id; })) delete missingRequests[id]; });
    }
    function tickBedtime() {
        var b = settings.bedtime;
        if (!b.enabled || !b.payload) return;
        var actor = rt().find(b.payload.bindings.actor_uuid); if (!actor) { b.reason = '等待已绑定灵梦加载'; return; }
        var time = actor.level.dayTime(), day = Math.floor(time / 24000), local = time % 24000;
        if (b.last_day === day || local < b.start_tick || local >= b.end_tick) return;
        // Busy meals keep priority; retry admission only within this window.
        try { b.run_id = start(b.payload); b.last_day = day; b.reason = '已受理'; save(); }
        catch (error) { b.reason = String(error.message || error); }
    }
    function completeHandoffs() {
        Object.keys(handoffs).forEach(function (runId) {
            var run = rt().get(runId);
            if (!run || run.status === 'running' || run.status === 'paused') return;
            var entity = rt().find(handoffs[runId]); delete handoffs[runId];
            // Cancelling a test must never start another action as a side effect.
            if (run.status === 'cancelled' || !entity || !entity.isAlive()) return;
            if (global.reimuRoutine && global.reimuRoutine.resumeRestAfterDirector) {
                var result = global.reimuRoutine.resumeRestAfterDirector(entity, rt().server());
                settings.bedtime.reason = result.message;
            }
        });
    }
    function entityInfo(e, runs) {
        var catalog = { available: false, presets: [], reason: 'ysm_adapter_missing' };
        try { catalog = rt().presetCatalog(e); } catch (error) { lastError = 'Preset catalog: ' + error; catalog.reason = 'profile_read_failed'; }
        var speech = typeof global.cchatNpcSpeechInfo === 'function' ? global.cchatNpcSpeechInfo(rt().entityId(e)) : null;
        return Object.assign({ uuid: rt().entityId(e), name: String(e.name.string || e.name), type: String(e.type), ysm: catalog,
            speech: speech,
            fsm: e.navigation ? rt().actorState(rt().entityId(e), runs) : null }, rt().position(rt().entityId(e)));
    }
    function sceneSnapshots() {
        var byId = {};
        if (rt().sceneRecords) rt().sceneRecords().forEach(function (r) { byId[r.scene_run_id || r.id] = r; });
        oldScenes.forEach(function (scene) { scene.list().forEach(function (r) { byId[r.id] = Object.assign({}, byId[r.id] || {}, r); }); });
        if (sceneRuntime) sceneRuntime.list().forEach(function (r) { byId[r.id] = Object.assign({}, byId[r.id] || {}, r); });
        return Object.keys(byId).map(function (id) { return byId[id]; });
    }
    function writeSnapshot() {
        var players = [], entities = [], runs = rt().monitorRuns(), bound = {};
        runs.forEach(function (run) {
            if (['running', 'paused'].indexOf(run.status) < 0) return;
            if (run.actor_uuid) bound[run.actor_uuid] = true;
            if (run.target_uuid) bound[run.target_uuid] = true;
        });
        for (var level of rt().server().getAllLevels()) {
            for (var p of level.players) players.push(entityInfo(p));
            for (var e of level.getEntities()) {
                // Only live, navigable mobs are binding candidates. Bound entities
                // remain visible even when farther from the observer.
                if (!e.isAlive() || !e.navigation) continue;
                var tracked = bound[rt().entityId(e)] || rt().owns(rt().entityId(e)) || (global.cchatStoryTaskLeases || {})[rt().entityId(e)];
                if (!tracked && entities.length >= 128) continue;
                var nearby = false;
                for (var observer of level.players) { if (e.distanceToSqr(observer) <= 128 * 128) { nearby = true; break; } }
                if (!tracked && !nearby) continue;
                entities.push(entityInfo(e, runs));
            }
        }
        rt().writeJson('kubejs/exported/cchat_action_tests_snapshot.json', {
            timestamp: Date.now(), context_id: rt().contextId, world_id: initializedWorld,
            players: players, entities: entities, points: settings.points,
            runs: runs.map(function (run) { run.acceptance_run = acceptanceRuns[run.id] === true; return run; }),
            camera_runs: rt().cameraRuns ? rt().cameraRuns() : [], camera_capabilities: rt().cameraCapabilities ? rt().cameraCapabilities() : {},
            camera_error: rt().cameraHostError ? rt().cameraHostError() : '',
            scene_runs: sceneSnapshots(),
            story_runs: storyBridge ? storyBridge.list().concat.apply(storyBridge.list(), (global.cchatStoryArchive || []).map(function(b){return b.list();})) : [],
            story_loaded: storyBridge ? storyBridge.loaded() : [],
            story_restores: storyBridge ? storyBridge.restores() : [],
            scene_loaded: sceneLoaded, scene_capabilities: sceneCapabilities(), scene_places: scenePlaceCatalog(),
            bedtime: settings.bedtime, capabilities: rt().capabilities(), capability_catalog: rt().capabilityCatalog(), numeric_catalog: rt().numericCatalog(),
            schedules: global.cchatSchedules ? global.cchatSchedules.list() : [], error: lastError
        });
    }
    global.cchatActionTests = {
        trackRun: function (runId) { initialize(); if (rt().get(runId)) acceptanceRuns[runId] = true; },
        shouldDeferRest: function (actorId, local, day) {
            var b = settings.bedtime;
            return !!(b.enabled && b.payload && b.payload.bindings.actor_uuid === actorId && b.last_day !== day && local >= b.start_tick && local < b.end_tick);
        }
    };
    ServerEvents.tick(function (event) {
        if (!rt()) return;
        // Consume due controls before scheduling more Scene tracks this tick.
        try {
            var scene = ensureScene();
            var story = ensureStory();
            if (event.server.tickCount % 20 === 0) { initialize(); consume(); tickBedtime(); completeHandoffs(); lastError = ''; }
            if (scene) scene.tick(); oldScenes.forEach(function (old) { old.tick(); });
            if(story)story.tick(); (global.cchatStoryArchive || []).forEach(function(old){old.tick();});
        }
        catch (error) { lastError = String(error.message || error); console.warn('[Director acceptance] ' + lastError); }
        if (event.server.tickCount % 20 !== 0) return;
        try { writeSnapshot(); } catch (error) { console.warn('[Director snapshot] ' + error); }
    });
    ServerEvents.unloaded(function () { if (storyBridge) storyBridge.dispose('CONTEXT_CLOSED'); if (sceneRuntime) sceneRuntime.dispose('CONTEXT_CLOSED'); });
    ServerEvents.commandRegistry(function (event) {
        var C = event.commands, A = event.arguments, Component = Java.loadClass('net.minecraft.network.chat.Component');
        function command(fn) { return function (ctx) {
            try { initialize(); var result = fn(ctx); ctx.source.sendSuccess(Component.literal(result), false); return 1; }
            catch (error) { ctx.source.sendFailure(Component.literal(String(error.message || error))); return 0; }
        }; }
        var registerSub = function(name, builder) {
            if (typeof global.registerCchatScriptSubcommand === 'function') {
                global.registerCchatScriptSubcommand(name, builder);
            } else {
                global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders || [];
                global.cchatScriptSubcommandBuilders.push({ name: name, builder: builder });
            }
        };
        registerSub('scene_test', function (rootNode, C, A, ev) {
            rootNode.then(C.literal('scene_test').requires(function (s) { return s.hasPermission(4); })
                .then(C.literal('status').executes(command(function () { return JSON.stringify({ capabilities: sceneCapabilities(), loaded: sceneLoaded, runs: sceneRuntime ? sceneRuntime.list() : [] }); }))));
        });
        registerSub('action_test', function (rootNode, C, A, ev) {
            rootNode.then(C.literal('action_test').requires(function (s) { return s.hasPermission(2); })
                .then(C.literal('status').executes(command(function () { return JSON.stringify({ bedtime: settings.bedtime.reason, runs: rt().list() }); })))
                .then(C.literal('stop').executes(command(function () { return perform('stop_all', {}).reason; })))
                .then(C.literal('point').then(C.argument('point', A.STRING.create(event)).executes(command(function (ctx) {
                    return perform('set_point', { player_uuid: rt().entityId(ctx.source.player), point: A.STRING.getResult(ctx, 'point') }).reason;
                })))));
        });
    });
})();
