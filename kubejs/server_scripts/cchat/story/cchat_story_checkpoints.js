// priority: 95
// SPDX-License-Identifier: AGPL-3.0-or-later
// Checkpoints are data, never serialized goals, leases or running controllers.
(function () {
    function copy(value) { return JSON.parse(JSON.stringify(value)); }
    function key(value) { if (!value || !/^[A-Za-z0-9_.-]+$/.test(String(value))) throw new Error('CHECKPOINT_INVALID_ID'); return String(value); }
    function stable(value) { if (value && typeof value === 'object' && !Array.isArray(value)) { var out = {}; Object.keys(value).sort().forEach(function (k) { out[k] = stable(value[k]); }); return out; } return Array.isArray(value) ? value.map(stable) : value; }
    function signature(value) { return JSON.stringify(stable(value)); }
    function create(host) {
        var adapter = host.adapter || global.createCchatStoryEntityAdapter();
        function get(id) { var record = host.read(key(id)); if (!record) throw new Error('CHECKPOINT_NOT_FOUND'); if (record.version !== 1) throw new Error('CHECKPOINT_VERSION_UNSUPPORTED'); return copy(record); }
        function save(record) { host.write(key(record.id), copy(record)); }
        function capture(request, authority) {
            request = copy(request); key(request.id); key(request.owner);
            if (['scene', 'story', 'node'].indexOf(request.scope) < 0 || !request.bindings || !request.revision) throw new Error('CHECKPOINT_INVALID_REQUEST');
            host.authorize(authority, request);
            if (request.world) throw new Error('WORLD_ADAPTER_UNAVAILABLE');
            var instance = String(host.instanceId()); if (!instance) throw new Error('CHECKPOINT_INSTANCE_REQUIRED');
            var identity = signature({ request: request, instance_id: instance });
            var old = host.read(request.id);
            if (old) { if (old.identity !== identity) throw new Error('CHECKPOINT_IDENTITY_CONFLICT'); return copy(old); }
            var entities = [], seen = {};
            Object.keys(request.bindings).sort().forEach(function (slot) {
                var binding = request.bindings[slot]; if (!binding || !binding.uuid || !binding.dimension) throw new Error('CHECKPOINT_BINDING_REQUIRED:' + slot);
                if (seen[binding.uuid]) {
                    var previous = seen[binding.uuid];
                    if (previous.binding.dimension !== binding.dimension) throw new Error('CHECKPOINT_BINDING_CONFLICT');
                    if (binding.observe_only !== true && previous.binding.observe_only === true) {
                        var bodyConflict = (host.captureConflict || host.conflict)(binding, request.owner); if (bodyConflict) throw new Error('CHECKPOINT_OWNER_CONFLICT:' + binding.uuid + ':' + bodyConflict);
                        previous.binding.observe_only = false;
                        if (previous.capture_status !== 'identity_only') { previous.state = adapter.capture(host.entity(binding),binding,{owner:request.owner}); previous.state.observe_only = false; }
                    }
                    return;
                }
                var conflict = (host.captureConflict || host.conflict)(binding, request.owner); if (conflict) throw new Error('CHECKPOINT_OWNER_CONFLICT:' + binding.uuid + ':' + conflict);
                var entity = host.entity(binding), item;
                if (!entity) {
                    var known = host.identity && host.identity(binding);
                    if (!known) throw new Error('CHECKPOINT_ENTITY_UNAVAILABLE:' + binding.uuid);
                    item = { binding: copy(binding), state: null, capture_status: 'identity_only',
                        identity: { id: known.id, presence: known.presence, body_loaded: known.body_loaded },
                        restore_status: 'unavailable', reason: 'BODY_NOT_LOADED_AT_CAPTURE' };
                } else item = { binding: copy(binding), state: adapter.capture(entity, binding, {owner:request.owner}), capture_status: 'captured', restore_status: 'pending' };
                seen[binding.uuid] = item; entities.push(item);
            });
            if (!entities.length) throw new Error('CHECKPOINT_BINDINGS_EMPTY');
            var record = { version: 1, adapter: adapter.version || 'entity-transform-1', id: request.id, owner: request.owner, scope: request.scope,
                instance_id: instance, context_id: String(host.contextId()), captured_tick: host.now(), revision: request.revision,
                identity: identity, status: 'captured', entities: entities, coverage: adapter.coverage || {}, restores: {} };
            // A synchronous durable host write must succeed before any caller starts actions.
            save(record); return copy(record);
        }
        function restore(id, requestId, authority, options) {
            key(requestId); var record = get(id); host.authorize(authority, record);
            if (record.instance_id !== String(host.instanceId())) throw new Error('CHECKPOINT_INSTANCE_MISMATCH');
            if (record.restores[requestId] && record.restores[requestId].status === 'restored') return copy(record.restores[requestId]);
            if (host.cleanup(record.owner, options && options.active_owner) !== 'confirmed') throw new Error('CHECKPOINT_CLEANUP_UNCONFIRMED');
            record.entities.forEach(function (item) { if (item.capture_status === 'identity_only' || item.restore_status === 'restored' && !(options && options.reapply===true && !record.restores[requestId])) return; var conflict = host.conflict(item.binding, record.owner); if (conflict) throw new Error('CHECKPOINT_OWNER_CONFLICT:' + item.binding.uuid + ':' + conflict); });
            if(options && options.reapply===true && !record.restores[requestId])record.entities.forEach(function(item){item.restore_status='pending';item.reason='';});
            var result = { request_id: requestId, checkpoint_id: id, status: 'restoring', entities: [] };
            record.restores[requestId] = result; save(record);
            record.entities.forEach(function (item) {
                if (item.capture_status === 'identity_only') {
                    item.restore_status = 'unavailable'; item.reason = 'IDENTITY_ONLY_CHECKPOINT_NOT_RESTORABLE';
                    result.entities.push({ uuid: item.binding.uuid, status: item.restore_status, reason: item.reason }); return;
                }
                if (item.restore_status !== 'restored') {
                    try {
                        var entity = host.entity(item.binding); if (!entity) throw new Error('CHECKPOINT_ENTITY_UNAVAILABLE');
                        // Persist intent before assignment. Absolute field writes are idempotent if a process dies here.
                        item.restore_status = 'restoring'; save(record);
                        var outcome = adapter.restore(entity, copy(item.state), item.binding, {owner:record.owner,active:!!(options && options.active_owner===record.owner)});
                        item.restore_status = outcome && outcome.complete === false ? 'partial' : 'restored'; item.reason = outcome && outcome.reason || '';
                        item.fields = outcome && outcome.fields || null;
                    } catch (error) { item.restore_status = 'failed'; item.reason = String(error.message || error); }
                    save(record);
                }
                result.entities.push({ uuid: item.binding.uuid, status: item.restore_status, reason: item.reason || '', fields: item.fields || null });
            });
            result.status = record.entities.every(function (item) { return item.restore_status === 'restored'; }) ? 'restored' : 'partial';
            record.status = result.status; save(record); return copy(result);
        }
        return { capture: capture, restore: restore, get: get };
    }
    function entityAdapter(nativeControl) {
        function nativeCapture(entity,binding,context){
            if(binding.observe_only || binding.kind==='player' || String(entity.type)==='minecraft:player')return {excluded:true};
            if(!nativeControl || !nativeControl.available())return {unavailable:'NATIVE_CAPABILITY_API_V1_REQUIRED'};
            if(!context || !context.owner)throw Error('NATIVE_SNAPSHOT_OWNER_REQUIRED');
            return nativeControl.capture(context.owner,String(binding.uuid));
        }
        function nativeRestore(entity,state,binding,context){
            if(!Object.prototype.hasOwnProperty.call(state,'native_capabilities'))return 'legacy_not_captured';
            var value=state.native_capabilities;
            if(value && value.excluded===true && (binding.kind==='player' || String(entity.type)==='minecraft:player'))return 'excluded';
            if(!value || value.unavailable || !nativeControl || !nativeControl.available())throw Error('NATIVE_CAPABILITY_API_V1_REQUIRED');
            if(!context || !context.owner)throw Error('NATIVE_SNAPSHOT_OWNER_REQUIRED');
            return nativeControl.restore(context.owner,String(binding.uuid),value,context.active===true);
        }
        function controllers(entity) { return global.cchatActorControl.inspect(entity); }
        function validate(entity, binding, restoresBody) {
            if (!entity || !entity.isAlive()) throw new Error('CHECKPOINT_ENTITY_DEAD_OR_MISSING');
            if (String(entity.getUuid ? entity.getUuid() : entity.uuid) !== String(binding.uuid)) throw new Error('CHECKPOINT_ENTITY_ID_MISMATCH');
            var dimension = String(entity.level.dimension);
            if (dimension !== String(binding.dimension)) throw new Error('CHECKPOINT_DIMENSION_MISMATCH');
            if (restoresBody) {
                var passenger = entity.isPassenger(), vehicle = entity.isVehicle();
                if (passenger || vehicle) throw new Error('CHECKPOINT_RIDING_UNSUPPORTED:' + binding.uuid + ':' + (passenger && vehicle ? 'passenger_and_vehicle' : passenger ? 'passenger' : 'vehicle'));
            }
        }
        function finite(value) { value = Number(value); if (!isFinite(value)) throw new Error('CHECKPOINT_NONFINITE_TRANSFORM'); return value; }
        return { version: 'entity-state-3', coverage: { supported: ['position_same_dimension', 'rotation', 'velocity', 'living_nonplayer_health'].concat(nativeControl && nativeControl.available()?['native_capability_owner_restrictions']:[]), unavailable:nativeControl && nativeControl.available()?[]:['native_capability_owner_restrictions'],
            audited: ['actor_controller_state'],
            unsupported: ['player_health', 'death', 'inventory', 'equipment', 'riding', 'persistent_data', 'tags', 'daily_controller_state', 'world'],
            note: '能力限制只恢复仍活跃的本运行贡献，外部 owner 仅诊断；终态只释放。不是任意 Goal 内部进度、LLM 会话、导航、镜头或背包恢复。旧快照缺能力字段时不改限制，结果为 partial。' },
            capture: function (entity, binding, context) { validate(entity, binding, binding.observe_only !== true); return {
                x: finite(entity.getX()), y: finite(entity.getY()), z: finite(entity.getZ()), yaw: finite(entity.getYaw()), pitch: finite(entity.getPitch()),
                vx: finite(entity.getMotionX()), vy: finite(entity.getMotionY()), vz: finite(entity.getMotionZ()), observe_only: binding.observe_only === true,
                health: String(entity.type) !== 'minecraft:player' && binding.kind !== 'player' && typeof entity.getHealth === 'function' ? finite(entity.getHealth()) : null,
                max_health: String(entity.type) !== 'minecraft:player' && binding.kind !== 'player' && typeof entity.getMaxHealth === 'function' ? finite(entity.getMaxHealth()) : null,
                native_capabilities:nativeCapture(entity,binding,context),controllers: controllers(entity) }; },
            restore: function (entity, state, binding, context) {
                validate(entity, binding, state.observe_only !== true);
                // Merely watching a Scene never authorizes body rollback.
                if (state.observe_only) return;
                ['x','y','z','yaw','pitch','vx','vy','vz'].forEach(function (field) { finite(state[field]); });
                if (state.health != null && (state.health <= 0 || state.health > Number(entity.getMaxHealth()) || state.max_health !== Number(entity.getMaxHealth()))) throw new Error('CHECKPOINT_HEALTH_RANGE_CHANGED');
                entity.teleportTo(state.x, state.y, state.z); entity.setYaw(state.yaw); entity.setPitch(state.pitch);
                entity.setMotion(state.vx, state.vy, state.vz);
                if (state.health != null) entity.setHealth(state.health);
                var fields={transform:'restored',health:state.health==null?'excluded':'restored',controllers:signature(state.controllers)===signature(controllers(entity))?'unchanged':'changed_not_restored'},reasons=[];
                if(fields.controllers!=='unchanged')reasons.push('ACTOR_CONTROLLER_RESTORE_UNSUPPORTED');
                try{fields.native_capabilities=nativeRestore(entity,state,binding,context);if(fields.native_capabilities==='legacy_not_captured')reasons.push('NATIVE_STATE_NOT_CAPTURED');}
                catch(error){fields.native_capabilities='failed';reasons.push(String(error.message||error));}
                return {complete:reasons.length===0,reason:reasons.join(';'),fields:fields};
            }
        };
    }
    global.createCchatStoryCheckpoints = create;
    global.createCchatStoryEntityAdapter = entityAdapter;
    global.createCchatStoryCheckpointHost = function (runtime, options) {
        if (!options.cleanup || !options.authorize) throw new Error('CHECKPOINT_HOST_OPTIONS_REQUIRED');
        var Store = Java.loadClass('com.owlmaddie.studio.StoryCheckpointStore');
        var store = new Store(runtime.worldId());
        return { instanceId: function () { return String(store.instanceId()); }, contextId: function () { return runtime.contextId; }, now: function () { return Number(runtime.server().tickCount); },
            read: function (id) { var value = store.read(key(id)); return value == null ? null : JSON.parse(String(value)); },
            write: function (id, value) { store.write(key(id), JSON.stringify(value)); },
            entity: function (binding) { return runtime.find(binding.uuid); },
            identity: function (binding) { return runtime.worldInstances && (runtime.worldInstances() || []).filter(function (row) { return row.id === binding.uuid && !(row.conflicts || []).length; })[0]; },
            conflict: function (binding, owner) { if (binding.observe_only) return ''; return runtime.sceneActionHost(true).conflict(binding.uuid, owner); },
            captureConflict: options.captureConflict, cleanup: options.cleanup, authorize: options.authorize, adapter: entityAdapter(runtime.nativeControl) };
    };
})();
