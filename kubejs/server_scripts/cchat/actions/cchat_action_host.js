// priority: 90
// SPDX-License-Identifier: AGPL-3.0-or-later
(function () {
    // KubeJS global is a Java Map. Old unload hooks left a present null key,
    // whose property read crashes Rhino before JavaScript can catch it.
    if (typeof global.get === 'function' && global.get('cchatSourceCompletions') === null) delete global.cchatSourceCompletions;
    var previousRuntime = global.cchatDirectorRuntime;
    var CChat = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
    var UUID = Java.loadClass('java.util.UUID');
    var focusedTalk = global.createCchatFocusedTalkEngine ? global.createCchatFocusedTalkEngine({ api: CChat, entity: find,
        uuid: function (value) { return UUID.fromString(String(value)); },
        list: function (values) { var List = Java.loadClass('java.util.ArrayList'), result = new List(); values.forEach(function (value) { result.add(String(value)); }); return result; },
        defaults: function () { return Java.loadClass('com.owlmaddie.api.ScriptedConversationOptions').defaults(); }
    }) : null;
    var CameraApi = global.createCchatCameraCompat ? global.createCchatCameraCompat({ find: find, position: function (entity) { return position(id(entity)); } }) : null;
    var cameraHostId = String(UUID.randomUUID()), cameraAttached = false, cameraHostError = '';
    var CompanionApi = null;
    try { CompanionApi = Java.loadClass('dev.xkmc.youkaishomecoming.compat.kubejs.YHCompanionApi'); }
    catch (optionalApiMissing) {}
    var LevelResource = Java.loadClass('net.minecraft.world.level.storage.LevelResource');
    var JsonFiles = Java.loadClass('dev.latvian.mods.kubejs.util.JsonIO');
    var SnapshotApi = null, InstanceApi = null, snapshotOwner = '';
    try { SnapshotApi = Java.loadClass('com.owlmaddie.api.ScriptSnapshotApi'); } catch (snapshotApiMissing) {}
    try { InstanceApi = Java.loadClass('com.owlmaddie.api.WorldInstanceApi'); } catch (instanceApiMissing) {}
    var KubeJSPaths = Java.loadClass('dev.latvian.mods.kubejs.KubeJSPaths');
    var currentServer = null, claims = {}, navigationResults = {}, navigationOrder = [];
    var presenceCycles = null, presenceCycleWorld = '';
    var contextId = String(UUID.randomUUID());
    var externalGoals=global.createCchatExternalGoals(contextId);
    externalGoals.register('youkai_homecoming:companion',createYhGoalAdapter());
    var NativeApi=null;
    try { NativeApi=Java.loadClass('com.owlmaddie.api.NativeCapabilityControlApi'); if(Number(NativeApi.version())!==1)NativeApi=null; } catch(nativeApiUnavailable) {}
    var nativeCapabilities=[];
    if(NativeApi){
        nativeCapabilities=['autonomous_dialogue'];
        var hasNativeCapabilityList=false;
        try { hasNativeCapabilityList=typeof NativeApi.supportedCapabilitiesJson==='function'; } catch(legacyNativeApi) {}
        if(hasNativeCapabilityList){
            try {
                var advertised=JSON.parse(String(NativeApi.supportedCapabilitiesJson()));
                nativeCapabilities=Array.isArray(advertised)?advertised.filter(function(cap){return ['autonomous_dialogue','tactile_perception','autonomous_movement','autonomous_look','autonomous_targeting','brain_activity'].indexOf(cap)>=0;}):[];
            } catch(invalidNativeCapabilities){nativeCapabilities=[];}
        }
    }
    var nativeCoverageAvailable=false;
    if(NativeApi)try{nativeCoverageAvailable=typeof NativeApi.behaviorCoverageJson==='function';}catch(legacyNativeCoverage){}
    var TactileApi=null;
    try { TactileApi=Java.loadClass('com.owlmaddie.api.TactilePerceptionApi'); if(Number(TactileApi.version())!==1)TactileApi=null; } catch(tactileApiUnavailable) {}
    var nativeControl=global.createCchatNativeCapabilities({contextId:contextId,available:function(){return !!NativeApi;},
        capabilities:function(){return nativeCapabilities;},
        coverage:function(uuid){return nativeCoverageAvailable?JSON.parse(String(NativeApi.behaviorCoverageJson(server(),uuid))):null;},
        open:function(owner){NativeApi.openOwner(server(),owner);},close:function(owner){NativeApi.closeOwner(server(),owner);},
        pause:function(owner,uuid,caps){NativeApi.pause(server(),owner,uuid,JSON.stringify(caps));},
        release:function(owner,uuid,caps){NativeApi.release(server(),owner,uuid,JSON.stringify(caps));},
        capture:function(owner,uuid){return JSON.parse(String(NativeApi.captureJson(server(),owner,uuid)));},
        restore:function(owner,uuid,state,active){
            var json = JSON.stringify(state).replace(/"version":\s*1(?:\.0+)?(?=,|}|")/g, "\"version\":1");
            return String(NativeApi.restoreJson(server(),owner,uuid,json,active));
        }});
    var actionEvents = [], eventSerial = 0;
    function recordEvent(actorUuid, type, details) {
        actionEvents.push(Object.assign({ serial: ++eventSerial, actor_uuid: actorUuid, type: type }, details || {}));
        if (actionEvents.length > 256) actionEvents.shift();
    }
    ItemEvents.entityInteracted(function (event) {
        if (String(event.hand) !== 'MAIN_HAND') return;
        var actor = event.target;
        recordEvent(id(actor), 'actor_interacted', { sneak_empty: !!(event.player && event.player.isShiftKeyDown() && event.item && event.item.isEmpty()),
            llm_ready: !!(global.canLlmConductNow && global.canLlmConductNow(actor)) });
    });
    EntityEvents.hurt(function (event) { recordEvent(id(event.entity), 'actor_hurt'); });
    function sourceAdapter(key, entity) {
        var adapter = global.cchatSourceAdapters && global.cchatSourceAdapters[key];
        if (!adapter || !adapter.supports(entity)) throw new Error('SOURCE_ADAPTER_UNAVAILABLE:' + key);
        return adapter;
    }
    function server() { return currentServer || (typeof Utils !== 'undefined' ? Utils.server : null); }
    function id(e) {
        if (!e) return '';
        try {
            if (typeof e.stringUuid !== 'undefined' && e.stringUuid) return String(e.stringUuid);
            if (typeof e.getStringUUID === 'function') return String(e.getStringUUID());
            if (typeof e.getUUID === 'function') return String(e.getUUID());
            if (typeof e.getUuid === 'function') return String(e.getUuid());
            if (typeof e.UUID !== 'undefined' && e.UUID) return String(e.UUID);
            if (typeof e.uuid !== 'undefined' && e.uuid) return String(e.uuid);
        } catch (ignored) {}
        return '';
    }
    function find(uuid, indexedOnly) {
        if (!uuid || !server() || uuid === 'undefined' || uuid === 'null') return null;
        try {
            var str = String(uuid);
            var parsed = UUID.fromString(str);
            var p = server().getPlayerList().getPlayer(parsed);
            if (p) return p;
            for (var level of server().getAllLevels()) {
                try {
                    var e = level.getEntity(parsed);
                    if (e) return e;
                } catch (ignoredLevel) {}
            }
            if (indexedOnly) return null;
            for (var level of server().getAllLevels()) {
                for (var e of level.getEntities()) {
                    if (id(e) === str) return e;
                }
            }
        } catch (ignored) {}
        return null;
    }
    function dimension(e) { return String(e.level.dimension); }
    function position(uuid) {
        var e = find(uuid); if (!e) throw new Error('ENTITY_UNAVAILABLE');
        return { x: Number(e.x), y: Number(e.y), z: Number(e.z), dimension: dimension(e) };
    }
    function available(uuid, dim) {
        var e = find(uuid);
        return !!e && e.isAlive() && (!dim || dimension(e) === dim);
    }
    function has(e, tag) { return !!e.tags && e.tags.contains(tag); }
    function conflict(uuid, owner, candidate, options) {
        options = options || {};
        var runtimePreempt = options.allow_runtime_preempt === true && claims[uuid] === owner;
        var e = find(uuid); if (!e) return 'ENTITY_UNAVAILABLE';
        var request = Object.assign({},options.request || {},{run_id:candidate || owner || '',owned:!!(claims[uuid] && claims[uuid]===owner)});
        var admission = global.cchatActorControl.admission(e,request);
        if (admission.reason) return admission.reason;
        try { var enemy = e.getTarget && e.getTarget(); if (enemy && enemy.isAlive() && !admission.allow_combat) return 'BUSY_COMBAT'; } catch (ignored) {}
        if (claims[uuid] && claims[uuid] === owner) return '';
        if (has(e,'cchat_director_occupied') && !runtimePreempt) return 'BODY_BUSY';
        if (global.cchatHybridTalk && global.cchatHybridTalk.isBusy && global.cchatHybridTalk.isBusy(uuid) && !runtimePreempt) return 'CONVERSATION_BUSY';
        if ((CChat.isNavigating(uuid) || CChat.isScriptedConversationBusy(uuid)) && !runtimePreempt) return 'TASK_BUSY';
        return '';
    }
    function conflictDetails(uuid, owner, candidate, reason) {
        return Object.assign({reason:reason,entity_uuid:String(uuid),source:'director'},runtime.actorState(uuid));
    }
    function claim(uuid, owner, options) {
        var e = find(uuid); if (!e) throw new Error('ENTITY_UNAVAILABLE');
        global.cchatActorControl.claim(e,Object.assign({},options && options.request || {},{run_id:owner}));
        claims[uuid] = owner;
        e.persistentData.putString('cchat_director_body_owner', contextId + ':' + owner);
        e.tags.add('cchat_director_occupied');
    }
    function release(uuid, owner) {
        if (claims[uuid] !== owner) return;
        var e = find(uuid);
        if (e && e.tags && String(e.persistentData.getString('cchat_director_body_owner')) === contextId + ':' + owner) {
            e.tags.remove('cchat_director_occupied'); e.persistentData.remove('cchat_director_body_owner');
        }
        delete claims[uuid];
    }
    function recordNavigation(event) {
        var key = String(event.navigationId());
        navigationResults[key] = String(event.result()); navigationOrder.push(key);
        while (navigationOrder.length > 128) delete navigationResults[navigationOrder.shift()];
    }
    CChat.onArrival(recordNavigation); CChat.onNavigationFailed(recordNavigation);
    function resolveTarget(actorId, selector) {
        var actor = find(actorId); if (!actor || !selector) return null;
        var query = String(selector).toLowerCase(), matches = [];
        for (var entity of actor.level.getEntities()) {
            if (id(entity) === actorId || !entity.isAlive()) continue;
            var name = String(entity.name.string || entity.name).toLowerCase(), type = String(entity.type).toLowerCase();
            if (id(entity) === query || type === query || name === query) matches.push(id(entity));
        }
        return matches.length === 1 ? matches[0] : null;
    }
    function cancelNavigation(entityId, taskId) {
        try {
            // An outdated mod is rejected at start; never fall back to entity-wide stop.
            // Rhino cannot choose between the UUID and String overloads here.
            CChat['stopGoto(java.lang.String,java.lang.String)'](String(entityId), String(taskId));
            var active = CChat.getActiveNavigationId(String(entityId));
            if (active && String(active) === String(taskId)) throw Error('NAVIGATION_CLEANUP_UNCONFIRMED:' + taskId);
        } catch (error) { console.warn('[Director] navigation cancellation failed: ' + error); throw error; }
    }
    function executeBehavior(observerUuid, actorUuid, behaviorName, argument) {
        var observer = find(observerUuid);
        if (!observer || typeof observer.getGameProfile !== 'function') throw new Error('OBSERVER_UNAVAILABLE');
        var result = argument == null || String(argument).trim() === ''
            ? CChat.executeBehavior(observer, String(actorUuid), String(behaviorName))
            : CChat.executeBehavior(observer, String(actorUuid), String(behaviorName), String(argument));
        return !!result;
    }
    function behaviorState(actorUuid) {
        if (typeof CChat.getBehaviorStateJson !== 'function') throw new Error('MOD_UPDATE_REQUIRED');
        return JSON.parse(String(CChat.getBehaviorStateJson(String(actorUuid))));
    }

    function persistentString(entity, key) {
        try { return entity && entity.persistentData ? String(entity.persistentData.getString(key) || '') : ''; }
        catch (ignored) { return ''; }
    }

    function handItemId(stack) {
        if (!stack) return '';
        try { if (typeof stack.isEmpty === 'function' && stack.isEmpty()) return ''; } catch (ignoredEmpty) {}
        try { if (stack.id !== undefined) return String(stack.id); } catch (ignoredId) {}
        try {
            if (typeof stack.getItem === 'function') {
                var item = stack.getItem();
                if (item && typeof item.getId === 'function') return String(item.getId());
                if (item) return String(item);
            }
        } catch (ignoredItem) {}
        return '';
    }

    function getMainHandFacts(entity) {
        var stack = null;
        try {
            if (global.cchatBackpack && typeof global.cchatBackpack.getMainHandItem === 'function') stack = global.cchatBackpack.getMainHandItem(entity);
            else if (typeof entity.getMainHandItem === 'function') stack = entity.getMainHandItem();
        } catch (ignoredHand) {}
        var itemId = handItemId(stack), tx = null;
        try { if (global.cchatBackpack && typeof global.cchatBackpack.getHandTransaction === 'function') tx = global.cchatBackpack.getHandTransaction(entity); }
        catch (ignoredTx) {}
        if (tx && tx.tx_id) return { kind: 'transaction_leased', item_id: itemId, transaction: tx };
        return { kind: itemId ? 'occupied_unmanaged' : 'empty', item_id: itemId, transaction: null };
    }

    function waitingFacts(entity) {
        var tags = [], owners = [];
        ['cchat_waiting', 'cchat_seating_nav', 'cchat_reimu_cooking', 'cchat_reimu_resting', 'cchat_promise_task'].forEach(function (tag) { if (has(entity, tag)) tags.push(tag); });
        ['cchat_waiting_owner', 'cchat_jev_wait_owner', 'cchat_feed_wait_owner', 'cchat_daily_wait_owner'].forEach(function (key) {
            var value = persistentString(entity, key);
            if (value) owners.push({ key: key, owner: value });
        });
        return { locked: has(entity, 'cchat_waiting'), tags: tags, owners: owners };
    }

    function observeActorFacts(uuid) {
        var entity = find(uuid);
        if (!entity) return { unavailable: true, entity_uuid: String(uuid), error: 'ENTITY_UNAVAILABLE' };
        var actorUuid = id(entity), vehicle = null, riding = false;
        try { riding = typeof entity.isPassenger === 'function' ? !!entity.isPassenger() : !!entity.vehicle; } catch (ignoredRide) {}
        try { vehicle = typeof entity.getVehicle === 'function' ? entity.getVehicle() : entity.vehicle; } catch (ignoredVehicle) {}
        var lease = null;
        try { var leaseText = persistentString(entity, 'cchat_seat_lease'); lease = leaseText ? JSON.parse(leaseText) : null; } catch (ignoredLease) {}
        var seatApi = global.creatureChatSeat || global.cchatSeatBridge;
        var seatState = 'unseated';
        try { if (seatApi && typeof seatApi.observe === 'function') seatState = String(seatApi.observe(entity)); }
        catch (ignoredObserve) {}
        var posture = !riding ? 'standing' : (seatState === 'seated' && lease && vehicle && String(vehicle.uuid) === String(lease.seat_uuid) ? 'sitting_owned' : 'mounted_external');
        var seat = lease ? { owner: lease.owner || '', token: lease.token || '', seat_uuid: lease.seat_uuid || '', lease: lease,
            vehicle_uuid: vehicle && vehicle.uuid ? String(vehicle.uuid) : '', vehicle_type: vehicle && vehicle.type ? String(vehicle.type) : '' } : null;
        var hand = getMainHandFacts(entity), waiting = waitingFacts(entity), navigationId = null;
        try { if (typeof CChat.getActiveNavigationId === 'function') { var active = CChat.getActiveNavigationId(actorUuid); navigationId = active == null ? null : String(active); } } catch (ignoredNavigation) {}
        var activeGoals = [];
        try { activeGoals = (externalGoals.active ? externalGoals.active() : []).filter(function (row) { return String(row.actor_uuid) === actorUuid; }); } catch (ignoredGoals) {}
        var behavior = null;
        try { if (typeof CChat.getBehaviorStateJson === 'function') behavior = behaviorState(actorUuid); } catch (ignoredBehavior) {}
        var locomotion = waiting.locked ? 'waiting_locked' : activeGoals.length ? 'external_goal' : navigationId ? 'navigating' : 'idle';
        var nativeStatus = { available: !!NativeApi, capabilities: nativeCapabilities.slice(), behavior_state: behavior };
        return {
            entity_uuid: actorUuid,
            posture: posture,
            seat: seat,
            main_hand: hand.kind,
            main_hand_item_id: hand.item_id,
            main_hand_transaction: hand.transaction,
            locomotion: locomotion,
            navigation_id: navigationId,
            external_goals: activeGoals,
            waiting_locked: waiting.locked,
            waiting_tags: waiting.tags,
            waiting_owners: waiting.owners,
            native_control: nativeStatus,
            director_owner: claims[actorUuid] || '',
            director_body_owner: persistentString(entity, 'cchat_director_body_owner')
        };
    }

    function releaseWaitingForReconcile(actorUuid, facts, options) {
        var entity = find(actorUuid), opts = options || {};
        if (!entity || !facts || !facts.waiting_locked) return { success: true, owner: '' };
        // Seat leases own the waiting tag through the lease token. Leave it for
        // the strict seat release path below, which can verify the exact token.
        if (facts.posture === 'sitting_owned' && facts.seat && facts.seat.lease && facts.seat.lease.waiting_added)
            return { success: true, owner: facts.seat.lease.token, deferred_to_seat: true };
        var ownerEntry = facts.waiting_owners && facts.waiting_owners[0], owner = ownerEntry ? String(ownerEntry.owner) : '';
        var preempt = opts.allow_preempt === true;
        try {
            if (preempt && (owner === 'reimu_feed' || owner === 'feed') && global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                var stopped = global.reimuFeed.stop(entity);
                if (!stopped || stopped.success !== true) return { success: false, reason: 'FEED_WAITING_CLEANUP_UNCONFIRMED' };
            } else if (preempt && ownerEntry && ownerEntry.key === 'cchat_jev_wait_owner') {
                entity.tags.remove('cchat_waiting'); entity.persistentData.remove(ownerEntry.key);
            } else if (owner === 'stand_still' && String(opts.owner || '').indexOf('jev:') === 0) {
                entity.tags.remove('cchat_waiting'); entity.persistentData.remove(ownerEntry.key);
            } else if (owner && String(opts.owner || '') !== owner && String(opts.run_id || '') !== owner) {
                return { success: false, reason: 'WAITING_LOCK_CONFLICT', owner: owner };
            } else {
                entity.tags.remove('cchat_waiting'); if (ownerEntry) entity.persistentData.remove(ownerEntry.key);
            }
        } catch (error) { return { success: false, reason: 'WAITING_CLEANUP_UNCONFIRMED', detail: String(error.message || error) }; }
        return has(entity, 'cchat_waiting') ? { success: false, reason: 'WAITING_CLEANUP_UNCONFIRMED', owner: owner } : { success: true, owner: owner };
    }

    function rollbackHandForReconcile(actorUuid, transaction, options) {
        var entity = find(actorUuid), api = global.cchatBackpack;
        if (!entity || !api || typeof api.rollbackHandTransaction !== 'function' || !transaction || !transaction.tx_id)
            return { success: false, reason: 'HAND_TRANSACTION_API_UNAVAILABLE' };
        try { return api.rollbackHandTransaction(entity, transaction.tx_id, options && options.reason || 'precondition_reconcile'); }
        catch (error) { return { success: false, reason: 'HAND_TRANSACTION_ROLLBACK_UNCONFIRMED', detail: String(error.message || error) }; }
    }

    function releaseSeatForReconcile(actorUuid, lease) {
        var entity = find(actorUuid), seat = global.creatureChatSeat || global.cchatSeatBridge;
        if (!entity || !seat || typeof seat.release !== 'function') return { success: false, reason: 'SEAT_RECONCILER_UNAVAILABLE' };
        try {
            var ok = seat.release(entity, lease);
            return ok === true && !(typeof entity.isPassenger === 'function' && entity.isPassenger())
                ? { success: true } : { success: false, reason: 'SEAT_CLEANUP_UNCONFIRMED' };
        } catch (error) { return { success: false, reason: 'SEAT_CLEANUP_UNCONFIRMED', detail: String(error.message || error) }; }
    }

    var stateReconciler = null;
    function reconcilePreconditions(actorUuid, action, options) {
        if (!stateReconciler && typeof global.createCchatPreconditionReconciler === 'function') {
            stateReconciler = global.createCchatPreconditionReconciler({
                observeActorFacts: observeActorFacts,
                releaseWaiting: releaseWaitingForReconcile,
                rollbackHand: rollbackHandForReconcile,
                releaseSeat: releaseSeatForReconcile
            });
        }
        if (!stateReconciler) return { success: false, reason: 'PRECONDITION_RECONCILER_UNAVAILABLE' };
        options = options || {};
        var currentOwner = claims[String(actorUuid)] || '';
        var storyOwner = global.cchatStoryTaskLeases && global.cchatStoryTaskLeases[String(actorUuid)] || '';
        if (currentOwner && currentOwner !== String(options.owner || '')) return { success: false, reason: 'BODY_OWNER_CONFLICT', owner: currentOwner };
        if (storyOwner && options.handoff === 'jev') return { success: false, reason: 'STORY_OWNER_CONFLICT', owner: storyOwner };
        return stateReconciler.reconcile(String(actorUuid), action, options);
    }
    function entityTargetUuid(actorUuid) {
        var entity = find(actorUuid), target = entity && entity.getTarget ? entity.getTarget() : null;
        return target && target.getUuid ? String(target.getUuid()) : '';
    }
    function isYhEntity(entity) {
        if (!entity) return false;
        var type = String(entity.type || '').toLowerCase();
        return type.indexOf('youkaishomecoming:') === 0 && !!entity.persistentData && !!entity.tags;
    }
    function entityStateSource(key) {
        var source = global.cchatEntityStateSources && global.cchatEntityStateSources[key];
        if (!source || !source.available()) throw new Error('ENTITY_STATE_SOURCE_UNAVAILABLE:' + key);
        return source;
    }
    function readEntityState(actorUuid, entityUuid, sourceKey) {
        var actor = find(actorUuid), entity = find(entityUuid), source = entityStateSource(sourceKey);
        if (!actor || !entity || !entity.isAlive() || dimension(actor) !== dimension(entity) || !source.supports(entity)) return null;
        var state = source.read(entity, server()), enemy = entity.getTarget && entity.getTarget();
        return Object.assign({}, state, { uuid: id(entity), blocked: !!(enemy && enemy.isAlive()) });
    }
    function observeEntityState(actorUuid, condition) {
        var actor = find(actorUuid), source = entityStateSource(condition.source), candidates = [];
        if (!actor) return null;
        for (var entity of actor.level.getEntities()) {
            if (id(entity) === actorUuid || !entity.isAlive() || !source.supports(entity)) continue;
            var query = condition.selector.toLowerCase(), name = String(entity.name.string || entity.name).toLowerCase();
            if (query !== id(entity).toLowerCase() && query !== String(entity.type).toLowerCase() && query !== name) continue;
            var dx = Number(entity.x) - Number(actor.x), dy = Number(entity.y) - Number(actor.y), dz = Number(entity.z) - Number(actor.z);
            var distance = dx * dx + dy * dy + dz * dz;
            if (distance > condition.radius * condition.radius) continue;
            var state = readEntityState(actorUuid, id(entity), condition.source);
            if (state && !state.blocked && state.entry_ready !== false && state.state === condition.state) candidates.push({ state: state, distance: distance });
        }
        candidates.sort(function (a, b) { return a.distance - b.distance || a.state.uuid.localeCompare(b.state.uuid); });
        return candidates.length ? candidates[0].state : null;
    }
    function activePlayer(uuid, dim) {
        var player = find(uuid);
        return !!(player && typeof player.getGameProfile === 'function' && player.isAlive() && dimension(player) === dim
            && (!player.isSpectator || !player.isSpectator()));
    }
    function nearestFlightPlayer(actorUuid) {
        var actor = find(actorUuid), selected = '', best = 64 * 64;
        if (!actor) return '';
        for (var player of actor.level.players) {
            if (!activePlayer(id(player), dimension(actor))) continue;
            var distance = actor.distanceToSqr(player);
            if (distance < best) { best = distance; selected = id(player); }
        }
        return selected;
    }
    function stopWrapped(wrapped) {
        if (!wrapped) return;
        if (wrapped.stop) wrapped.stop(); else wrapped.m_8041_();
    }
    function walkEntity(entity) { entity.setWalking(); entity.setNoGravity(false); }
    function updateYhCompanionLocomotion(actorUuid, lease, locomotion, policy) {
        var entity = find(actorUuid), state = yhFlightState(actorUuid, lease);
        if (locomotion !== 'FLIGHT' && locomotion !== 'WALK') throw new Error('LEADER_LOCOMOTION_UNAVAILABLE');
        if (locomotion === 'FLIGHT') {
            if (!state.active) throw new Error('YH_COMPANION_INACTIVE');
            if (lease.locomotion === 'WALK') { CompanionApi.activate(entity, lease.owner, UUID.fromString(lease.companion_uuid), lease.json); lease.locomotion = 'FLIGHT'; lease.awaiting_since = server().tickCount; }
            return;
        }
        if (!policy || ![policy.radius, policy.near_speed, policy.middle_speed, policy.far_speed, policy.middle_distance, policy.far_distance].every(function (value) { return Number.isFinite(value) && value > 0; }))
            throw new Error('LEADER_GROUND_POLICY_UNAVAILABLE');
        if (lease.locomotion !== 'WALK') {
            CompanionApi.deactivate(entity, lease.owner);
            entity.navigation.stop();
            lease.locomotion = 'WALK'; walkEntity(entity);
        }
        // The source adapter supplies its actual ground-follow policy. The
        // linked actor shares the leader's stable locomotion decision.
        var player = find(lease.companion_uuid), dx = player.x - entity.x, dz = player.z - entity.z;
        var distance = Math.sqrt(dx * dx + dz * dz);
        if (distance > policy.radius) entity.navigation.moveTo(Number(player.x), Number(player.y), Number(player.z),
            distance > policy.far_distance ? policy.far_speed : distance > policy.middle_distance ? policy.middle_speed : policy.near_speed);
        else { entity.navigation.stop(); if (entity.lookControl) entity.lookControl.setLookAt(player, 15, 15); }
    }
    function beginYhFlightCompanion(actorUuid, companionUuid, executionId, action) {
        if (!CompanionApi || Number(CompanionApi.getApiVersion()) < 2) throw new Error('YH_COMPANION_API_REQUIRES_JAR_UPDATE');
        return externalGoals.start('youkai_homecoming:companion',actorUuid,executionId,{companion_uuid:companionUuid,action:action});
    }
    function createYhGoalAdapter(){return {
        available:function(){return !!CompanionApi&&Number(CompanionApi.getApiVersion())>=2;},
        start:function(actor,owner,params){return activateYhFlightCompanion(actor,params.companion_uuid,owner,params.action);},
        status:function(actor,lease){return readYhFlightState(actor,lease);},
        stop:function(actor,lease){deactivateYhFlightCompanion(actor,lease);return true;}
    };}
    function activateYhFlightCompanion(actorUuid, companionUuid, owner, action) {
        var entity = find(actorUuid);
        if (!isYhEntity(entity)) throw new Error('YH_ENTITY_REQUIRED');
        if (!activePlayer(companionUuid, dimension(entity))) throw new Error('COMPANION_PLAYER_UNAVAILABLE');
        if (behaviorState(actorUuid).following) throw new Error('COMPAT_GOAL_ALREADY_OWNED');
        var lease = { owner: owner, companion_uuid: companionUuid, locomotion: 'FLIGHT', awaiting_since: server().tickCount, json: '{}' };
        if (!CompanionApi || Number(CompanionApi.getApiVersion()) < 2) throw new Error('YH_COMPANION_API_REQUIRES_JAR_UPDATE');
        var configuration = {};
        if (action && action.movement_mode) configuration.movement_mode = action.movement_mode;
        if (action && action.configure_flight) {
            ['target_mode', 'x', 'y', 'z', 'dimension', 'max_speed', 'update_interval_ticks', 'facing_mode'].forEach(function (key) {
                if (action[key] !== undefined && action[key] !== null && action[key] !== '') configuration[key] = action[key];
            });
        }
        lease.json = JSON.stringify(configuration);
        if (!CompanionApi.activate(entity, lease.owner, UUID.fromString(companionUuid), lease.json)) throw new Error('YH_COMPANION_CONFIG_ALREADY_OWNED');
        lease.configured = true;
        return lease;
    }
    function releaseYhFlightCompanion(actorUuid, lease) {
        return externalGoals.stop(actorUuid,lease);
    }
    function deactivateYhFlightCompanion(actorUuid, lease) {
        var entity = find(actorUuid);
        if (!entity || !lease || !CompanionApi) return;
        var released = CompanionApi.deactivate(entity, lease.owner);
        if (!released && CompanionApi.isActive(entity)) throw new Error('YH_COMPANION_RELEASE_UNCONFIRMED');
        entity.navigation.stop();
        walkEntity(entity);
    }
    function yhFlightState(actorUuid, lease) {
        return externalGoals.status(actorUuid,lease);
    }
    function readYhFlightState(actorUuid, lease) {
        var entity = find(actorUuid);
        var active = !!(entity && lease && (lease.locomotion === 'WALK' || CompanionApi && CompanionApi.isActive(entity)));
        return { active: active, running: !!(active && lease.locomotion !== 'WALK' && CompanionApi && CompanionApi.isRunning(entity)),
            target_status: CompanionApi && lease.locomotion !== 'WALK' ? String(CompanionApi.getStatus(entity)) : '' };
    }
    function sweepFlightLeases() {
        for (var level of server().getAllLevels()) for (var entity of level.getEntities()) {
            if (entity.persistentData && entity.tags) {
                var bodyOwner = String(entity.persistentData.getString('cchat_director_body_owner'));
                if (bodyOwner && bodyOwner !== contextId + ':' + (claims[id(entity)] || '')) {
                    entity.tags.remove('cchat_director_occupied'); entity.persistentData.remove('cchat_director_body_owner');
                }
            }
            if (global.cchatStoryTaskLeases && global.cchatStoryTaskLeases[id(entity)]) {
                if (entity.goalSelector) {
                    var goals = entity.goalSelector.getAvailableGoals ? entity.goalSelector.getAvailableGoals() : entity.goalSelector.m_148105_();
                    for (var goal of goals) {
                        var base = goal.getGoal ? goal.getGoal() : goal.m_26015_(), name = String(base.getClass().getSimpleName());
                        if (name.indexOf('RandomStroll') >= 0 || name.indexOf('WaterAvoiding') >= 0) {
                            if (typeof goal.stop === 'function') goal.stop();
                            else goal.m_8041_();
                        }
                    }
                }
            }
            if (!isYhEntity(entity)) continue;
        }
    }
    function blockId(actorUuid, point) {
        var entity = find(actorUuid); if (!entity || dimension(entity) !== point.dimension) return null;
        var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
        var pos = new BlockPos(Math.floor(point.x), Math.floor(point.y), Math.floor(point.z));
        // Do not load chunks or clamp all dimensions to Overworld height.
        if (pos.getY() < entity.level.getMinBuildHeight() || pos.getY() >= entity.level.getMaxBuildHeight() || !entity.level.hasChunkAt(pos)) return null;
        var block = entity.level.getBlock(pos);
        return block ? String(block.id) : null;
    }
    function air(id) { return ['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'].indexOf(id) >= 0; }
    function standPosition(actorUuid, block) {
        // Reuse the existing solver's headroom/support rule, including adjacent
        // seats/stoves. Prefer standing on top for solid floor-marker blocks.
        var candidates = [{ x: block.x, y: block.y + 1, z: block.z },
            { x: block.x, y: block.y, z: block.z + 1 }, { x: block.x, y: block.y, z: block.z - 1 },
            { x: block.x + 1, y: block.y, z: block.z }, { x: block.x - 1, y: block.y, z: block.z }];
        for (var i = 0; i < candidates.length; i++) {
            var p = candidates[i]; p.dimension = block.dimension;
            var support = blockId(actorUuid, { x: p.x, y: p.y - 1, z: p.z, dimension: p.dimension });
            if (air(blockId(actorUuid, p)) && air(blockId(actorUuid, { x: p.x, y: p.y + 1, z: p.z, dimension: p.dimension })) &&
                support && !air(support) && support !== 'minecraft:water' && support !== 'minecraft:lava')
                return { x: p.x + 0.5, y: p.y, z: p.z + 0.5, dimension: p.dimension };
        }
        return null; // A solid/blocked candidate is never presented as a safe destination.
    }
    function locationValid(actorUuid, location) {
        // Named inputs were frozen by the caller before admission. They are
        // coordinates, not a discovered block or a live named-place lookup.
        if (location.bound_input) {
            var entity = find(actorUuid);
            return !!entity && location.dimension === dimension(entity) && [location.x, location.y, location.z].every(Number.isFinite);
        }
        if (location.known_location) {
            var resolved = resolveKnownLocation(actorUuid, location.known_location);
            return !!resolved && ['x', 'y', 'z', 'dimension'].every(function (key) { return resolved[key] === location[key]; });
        }
        return !!location.block && blockId(actorUuid, Object.assign({ dimension: location.dimension }, location.block)) === location.block_id;
    }
    function resolveKnownLocation(actorUuid, p) {
        var entity = find(actorUuid), point;
        if (!entity) throw new Error('ENTITY_UNAVAILABLE');
        if (p.source_adapter) point = sourceAdapter(p.source_adapter, entity).location(entity, p.location_name, p.fallback_name || '');
        else {
            var coordinates = CChat.getLocation(actorUuid, p.location_name);
            var location = p.location_name;
            if (!coordinates && p.fallback_name) { location = p.fallback_name; coordinates = CChat.getLocation(actorUuid, location); }
            if (coordinates) point = { x: Number(coordinates[0]), y: Number(coordinates[1]), z: Number(coordinates[2]), dimension: String(CChat.getLocationDimension(actorUuid, location)) };
        }
        if (!point) return null;
        if (![point.x, point.y, point.z].every(Number.isFinite) || point.dimension !== dimension(entity)) throw new Error('INVALID_KNOWN_LOCATION');
        return Object.assign({}, point, { known_location: { location_id: p.location_id, location_name: p.location_name, fallback_name: p.fallback_name || '', source_adapter: p.source_adapter || '' } });
    }
    function performEffect(actorUuid, a) {
        var entity = find(actorUuid), adapter = a.source_adapter ? sourceAdapter(a.source_adapter, entity) : null;
        if (!entity) throw new Error('ENTITY_UNAVAILABLE');
        if (a.type === 'speak') {
            if (!a.barks.length) return;
            var text = a.barks[Math.floor(Math.random() * a.barks.length)];
            var speech = {};
            if (a.mode) speech.mode = a.mode;
            if (a.chat_display === 'show' || a.chat_display === 'hide') speech.showInChat = a.chat_display === 'show';
            if (adapter) {
                if (Object.keys(speech).length && adapter.fixed_speech_version !== 1) throw new Error('SOURCE_ADAPTER_FIXED_SPEECH_UNSUPPORTED');
                if (adapter.say(entity, text, undefined, undefined, speech) === false) throw new Error('SPEECH_NOT_SUBMITTED');
            }
            else if (Object.keys(speech).length && global.publishCchatFixedSpeech) {
                if (!global.publishCchatFixedSpeech(entity, text, '', 24.0, 96.0, 'DROP_IF_BUSY', speech)) throw new Error('SPEECH_NOT_SUBMITTED');
            }
            else if (Object.keys(speech).length) throw new Error('FIXED_SPEECH_API_UNAVAILABLE');
            else if (global.publishNpcMessageSafe) global.publishNpcMessageSafe(entity, text, '', 24.0, 96.0, 'DROP_IF_BUSY', { typewriter: true, typewriterSpeedMs: 40 });
            else if (global.publishCchatFixedSpeech) {
                if (!global.publishCchatFixedSpeech(entity, text, '', 24.0, 96.0, 'DROP_IF_BUSY', {})) throw new Error('SPEECH_NOT_SUBMITTED');
            }
            else throw new Error('SPEECH_ADAPTER_UNAVAILABLE');
        } else if (a.type === 'play_sound') {
            if (adapter) adapter.sound(entity, a.sound_id, a.pitch);
            else entity.level.playSound(null, entity.x, entity.y, entity.z, a.sound_id, entity.soundSource, 1.0, a.pitch);
        } else if (a.type === 'record_activity') adapter.activity(entity, a.summary, a.event_key);
        else throw new Error('UNSUPPORTED_EFFECT:' + a.type);
    }
    var placeApi = null;
    function places() {
        if (!placeApi) placeApi = {
            registry: Java.loadClass('com.owlmaddie.place.PlaceRegistryService').INSTANCE,
            Id: Java.loadClass('com.owlmaddie.place.PlaceId'), Record: Java.loadClass('com.owlmaddie.place.PlaceRecord'),
            Scope: Java.loadClass('com.owlmaddie.place.PlaceScope'), Visibility: Java.loadClass('com.owlmaddie.place.PlaceVisibility'),
            Grant: Java.loadClass('com.owlmaddie.place.DiscoveryGrant')
        };
        return placeApi;
    }
    function locationName(assetId, locationId) {
        if (!/^[A-Za-z0-9_]+$/.test(assetId || '') || !/^[A-Za-z][A-Za-z0-9_]*$/.test(locationId || '')) throw new Error('INVALID_LOCATION_ASSET_NAMESPACE');
        return 'director/' + assetId + '/' + locationId;
    }
    function placeId(actorUuid, name) {
        // Keep the existing registry identity so old prefixed locations are
        // adopted in place. Human names are independent of this private key.
        return new (places().Id)('cchat', 'npc_known/' + String(actorUuid) + '/' + String(name).toLowerCase());
    }
    function getPlace(actorUuid, name) {
        var value = places().registry.get(placeId(actorUuid, name));
        if (!value.isPresent()) return null;
        var record = value.get();
        if (String(record.ownerNpcId()) !== String(actorUuid) || String(record.scope()) !== 'NPC_PRIVATE') throw new Error('LOCATION_SCOPE_MISMATCH');
        return record;
    }
    function getLocation(actorUuid, name) {
        var record = getPlace(actorUuid, name);
        return record ? { x: Number(record.x()), y: Number(record.y()), z: Number(record.z()), dimension: String(record.dimension()), name: String(record.displayName()) } : null;
    }
    function forgetLocation(actorUuid, assetId, locationId) {
        var name = locationName(assetId, locationId), prior = getLocation(actorUuid, name);
        if (!prior) return { name: name, removed: false };
        if (!places().registry.removePlace(placeId(actorUuid, name))) throw new Error('LOCATION_REMOVE_REJECTED');
        if (getLocation(actorUuid, name)) throw new Error('LOCATION_REMOVE_READBACK_FAILED');
        return { name: name, removed: true };
    }
    function rememberLocation(actorUuid, assetId, locationId, point) {
        var api = places(), name = locationName(assetId, locationId), prior = getPlace(actorUuid, name), priorSnapshot = null;
        if (prior) {
            var taken = api.registry.takePlace(placeId(actorUuid, name));
            if (!taken.isPresent()) throw new Error('LOCATION_CHANGED_BEFORE_WRITE');
            priorSnapshot = taken.get();
            if (!api.registry.restorePlace(priorSnapshot)) throw new Error('LOCATION_SNAPSHOT_RESTORE_REJECTED');
        }
        var entry = new api.Record(placeId(actorUuid, name), String(locationId), point.dimension, point.x, point.y, point.z,
            api.Scope.NPC_PRIVATE, api.Visibility.OWNER_ONLY, '', String(actorUuid), 'kubejs', String(assetId));
        var record = { name: name, location_name: String(locationId), prior: priorSnapshot, position: { x: point.x, y: point.y, z: point.z, dimension: point.dimension } };
        if (!api.registry.upsertAndGrant(entry, String(actorUuid), api.Grant.script('director:' + assetId))) throw new Error('LOCATION_WRITE_REJECTED');
        var saved = getLocation(actorUuid, name);
        if (!saved || saved.name !== String(locationId) || saved.dimension !== point.dimension || saved.x !== point.x || saved.y !== point.y || saved.z !== point.z) {
            rollbackLocation(actorUuid, record); throw new Error('LOCATION_READBACK_FAILED');
        }
        return record;
    }
    function rollbackLocation(actorUuid, record) {
        var current = getLocation(actorUuid, record.name), p = record.position;
        // A later external edit owns its result. Roll back only our exact write.
        if (!current || current.name !== record.location_name || current.dimension !== p.dimension || current.x !== p.x || current.y !== p.y || current.z !== p.z) return;
        if (record.prior) {
            if (!places().registry.removePlace(placeId(actorUuid, record.name)) || !places().registry.restorePlace(record.prior)) throw new Error('LOCATION_ROLLBACK_REJECTED');
        } else if (!places().registry.removePlace(placeId(actorUuid, record.name))) throw new Error('LOCATION_REMOVE_REJECTED');
    }
    if (previousRuntime) {
        // Old closures may still contain the ambiguous call. Cancel only the
        // captured task IDs before disposing their ownership on script reload.
        previousRuntime.list().forEach(function (run) {
            if (!run.navigation_id) return;
            cancelNavigation(run.actor_uuid, run.navigation_id);
            if (run.target_uuid) cancelNavigation(run.target_uuid, run.navigation_id);
        });
        previousRuntime.dispose('SCRIPT_RELOAD');
    }
    var host = {
        id: function () { return String(UUID.randomUUID()); },
        now: function () { return server() ? Number(server().tickCount) : 0; },
        available: available, position: position, conflict: conflict, conflictDetails: conflictDetails, claim: claim, release: release,
        automaticBarrier: function (uuid) {
            if (global.cchatStoryTaskControl && global.cchatStoryTaskControl.owner(uuid)) return 'STORY_TASK_MODE_ACTIVE';
            if (global.cchatSingletonTransit && global.cchatSingletonTransit.holds(uuid)) return 'SINGLETON_TRANSIT_ACTIVE';
            return '';
        },
        resolveTarget: resolveTarget,
        executeBehavior: executeBehavior, behaviorState: behaviorState, entityTargetUuid: entityTargetUuid,
        observeEntityState: observeEntityState, readEntityState: readEntityState,
        observeActorFacts: observeActorFacts, reconcilePreconditions: reconcilePreconditions,
        environmentMatches: function (actorUuid, condition) {
            var actor = find(actorUuid);
            if (!actor) throw Error('ENVIRONMENT_ACTOR_UNAVAILABLE');
            if (!global.CchatEnvironmentSources) throw Error('ENVIRONMENT_CONDITIONS_UNAVAILABLE');
            return global.CchatEnvironmentSources.matches(condition, actor.level, server());
        },
        externalGoals:externalGoals,
        beginYhFlightCompanion: beginYhFlightCompanion, releaseYhFlightCompanion: releaseYhFlightCompanion,
        updateYhCompanionLocomotion: updateYhCompanionLocomotion,
        yhFlightState: yhFlightState, nearestFlightPlayer: nearestFlightPlayer, activePlayer: activePlayer,
        blockId: blockId, standPosition: standPosition, locationValid: locationValid,
        rememberLocation: rememberLocation, forgetLocation: forgetLocation, rollbackLocation: rollbackLocation,
        resolveKnownLocation: resolveKnownLocation, performEffect: performEffect,
        queueSpeech: function(owner,actor,a) {
            var entity=find(actor), adapter=a.source_adapter?sourceAdapter(a.source_adapter,entity):null;
            var speech={},text=a.barks[Math.floor(Math.random()*a.barks.length)];
            if(a.mode)speech.mode=a.mode;
            if(a.chat_display==='show'||a.chat_display==='hide')speech.showInChat=a.chat_display==='show';
            if(adapter) {
                if(typeof adapter.queueSay!=='function')throw new Error('SOURCE_ADAPTER_RETAINED_SPEECH_UNSUPPORTED');
                return adapter.queueSay(owner,entity,text,speech);
            }
            if(!global.publishCchatFixedSpeech||!global.publishCchatFixedSpeech.queue)throw new Error('SPEECH_LIFECYCLE_API_UNAVAILABLE');
            var id=global.publishCchatFixedSpeech.queue(owner,entity,text,'',24.0,96.0,speech);
            if(!id)throw new Error('SPEECH_NOT_QUEUED');
            return id;
        },
        speechStatus: function(owner,request) {
            var receipt=CChat.getNpcMessage(owner,request);
            return receipt?{state:String(receipt.state()),reason:String(receipt.reason()),recipients:Number(receipt.recipients())}:null;
        },
        cancelSpeech: function(owner,request) { CChat.cancelNpcMessage(owner,request); },
        releaseSpeechOwner: function(owner) { if(typeof CChat.releaseNpcSpeechOwner==='function')CChat.releaseNpcSpeechOwner(owner); },
        interruptSpeech: function(owner,actor) {
            var result=CChat.interruptNpcSpeech(owner,actor);if(!result.isSuccess())throw new Error(String(result.getMessage()));
        },
        finishInstanceOutputs: function (outputs, execution) {
            Object.keys(outputs || {}).forEach(function (key) {
                var value = outputs[key];
                if (!value || value.native_committed !== true) return;
                var receipt = value.lifecycle_receipt;
                if (receipt && receipt.status === 'confirmed') return;
                if (value.lifetime !== 'temporary') {
                    value.lifecycle_receipt = { status: 'confirmed', result: 'handed_off', owner_id: execution.story_run_id || execution.scene_run_id };
                    return;
                }
                value.lifecycle_receipt = { status: 'unconfirmed', result: 'merge_pending', owner_id: execution.story_run_id || execution.scene_run_id };
                try {
                    if (!value.master_uuid || !value.branch_session_id || !value.uuid) throw Error('BRANCH_RESULT_IDENTITY_REQUIRED');
                    var current = JSON.parse(String(CChat.getNpcForkStatus(value.master_uuid, value.branch_session_id)));
                    if (!current || current.branch_uuid !== value.uuid) throw Error('BRANCH_RESULT_IDENTITY_CHANGED');
                    var result = host.presenceAction({ type: 'npc_branch_merge', master_uuid: value.master_uuid, branch_session_id: value.branch_session_id, episode_summary: '' }, {}, execution);
                    if (!result || result.success !== true) throw Error(result && result.reason || 'BRANCH_MERGE_UNCONFIRMED');
                    value.lifecycle_receipt = { status: 'confirmed', result: 'merged', owner_id: execution.story_run_id || execution.scene_run_id };
                } catch (error) { value.lifecycle_receipt.reason = String(error.message || error); throw error; }
            });
        },
        presenceAction: function (action, bindings, execution) {
            if (action.type === 'npc_store' || action.type === 'npc_recall') {
                var identity = action.actor_uuid || bindings && bindings.actor_uuid;
                if (!identity) return { success: false, reason: 'ACTOR_UUID_REQUIRED' };
                if (action.type === 'npc_recall' && action.player_ref) {
                    var playerId = bindings && bindings[action.player_ref === 'observer' ? 'observer_uuid' : 'target_uuid'];
                    if (!playerId) return { success: false, reason: 'RECALL_PLAYER_REQUIRED' };
                    var player = find(playerId);
                    if (!player || !activePlayer(playerId, dimension(player))) return { success: false, reason: 'RECALL_PLAYER_UNAVAILABLE' };
                    action = Object.assign({}, action, position(playerId));
                }
                var operation = action.type === 'npc_store' ? 'storeNpc' : 'recallNpc';
                if (!CChat || typeof CChat[operation] !== 'function') return { success: false, reason: 'NPC_STORAGE_API_UNAVAILABLE' };
                var receipt = action.type === 'npc_store' ? CChat.storeNpc(identity)
                    : CChat.recallNpc(identity, action.dimension, action.x, action.y, action.z);
                return { success: receipt.isSuccess(), reason: String(receipt.getMessage()),
                    instance_result: receipt.isSuccess() ? { kind: 'agent', uuid: identity, dimension: action.dimension || '' } : null };
            }
            if (action.cycle_key) {
                if (!global.createCchatPresenceCycles) return { success: false, reason: 'PRESENCE_CYCLES_UNAVAILABLE' };
                var world = runtime.worldId();
                if (!world) return { success: false, reason: 'PRESENCE_WORLD_UNAVAILABLE' };
                if (!presenceCycles || presenceCycleWorld !== world) {
                    var path = world + '/cchat_presence_cycles.json';
                    presenceCycles = global.createCchatPresenceCycles({
                        read: function () { return runtime.readJson(path); },
                        write: function (value) { runtime.writeJson(path, value); },
                        id: function () { return String(UUID.randomUUID()); },
                        branch: function (actor, session) { return JSON.parse(String(CChat.getNpcForkStatus(actor, session))); },
                        transit: function (actor) {
                            if (!global.cchatSingletonTransit) throw new Error('PRESENCE_RUNTIME_UNAVAILABLE');
                            return global.cchatSingletonTransit.status(actor);
                        },
                        execute: function (resolved, resolvedBindings, currentExecution) { return host.presenceAction(resolved, resolvedBindings, currentExecution); }
                    });
                    presenceCycleWorld = world;
                }
                return presenceCycles.action(action, bindings, execution);
            }
            if (action.type.indexOf('npc_branch_') === 0) {
                if (typeof CChat.forkNpc !== 'function' || typeof CChat.mergeNpcBranch !== 'function' || typeof CChat.getNpcForkStatus !== 'function')
                    return { success: false, reason: 'FORK_MERGE_API_UNAVAILABLE' };
                var master = action.master_uuid || bindings && bindings.actor_uuid;
                if (!master) return { success: false, reason: 'MASTER_UUID_REQUIRED' };
                if (action.type === 'npc_branch_check') {
                    var record = JSON.parse(String(CChat.getNpcForkStatus(master, action.branch_session_id)));
                    return { success: !!record && record.state === action.expected_state,
                        reason: !record ? 'BRANCH_NOT_FOUND' : record.state === action.expected_state ? 'BRANCH_STATE_MATCH' : 'BRANCH_STATE_MISMATCH' };
                }
                var result;
                if (action.type === 'npc_branch_fork') {
                    // Native fork is idempotent and validates the entire original
                    // request on retry, including position and participant identities.
                    var nativeRecord = JSON.parse(String(CChat.getNpcForkStatus(master, action.branch_session_id)));
                    var committedState = nativeRecord && nativeRecord.state;
                    if (nativeRecord && (['ACTIVE', 'PREPARED'].indexOf(nativeRecord.state) < 0 || nativeRecord.branch_uuid !== action.branch_uuid))
                        return { success: false, reason: 'BRANCH_RETRY_IDENTITY_OR_STATE_MISMATCH' };
                    // KubeJS Rhino does not initialize declarations inside this
                    // conditional block. Assign explicitly before any receipt path.
                    var forkReceipt = function (success, reason, attachment) {
                        return { success: success, reason: reason, partial: !success,
                            native_committed: true, native_state: committedState, body_created: committedState === 'ACTIVE', master_uuid: master, branch_uuid: action.branch_uuid,
                            branch_session_id: action.branch_session_id, behavior_attachment: attachment,
                            instance_result: { kind: 'agent', uuid: action.branch_uuid, dimension: action.dimension,
                                master_uuid: master, branch_session_id: action.branch_session_id, native_committed: true } };
                    };
                    var modePlan = null;
                    try {
                        if (global.cchatBehaviorModes) modePlan = global.cchatBehaviorModes.prepareBranch(action, master);
                        else if (action.behavior_mode_id) return nativeRecord ? forkReceipt(false, 'BEHAVIOR_MODES_UNAVAILABLE', 'failed') : { success: false, reason: 'BEHAVIOR_MODES_UNAVAILABLE' };
                    } catch (error) { return nativeRecord ? forkReceipt(false, String(error.message || error), 'failed') : { success: false, reason: String(error.message || error) }; }
                    result = CChat.forkNpc(master, action.branch_uuid, action.branch_session_id,
                        action.dimension, action.x, action.y, action.z, JSON.stringify(action.participant_uuids));
                    if (!result.isSuccess()) return { success: false, reason: String(result.getMessage()),
                        native_state: nativeRecord && nativeRecord.state || 'unknown', branch_uuid: action.branch_uuid, branch_session_id: action.branch_session_id };
                    committedState = 'ACTIVE';
                    if (modePlan) {
                        try { global.cchatBehaviorModes.attachBranch(modePlan); }
                        catch (error) { return forkReceipt(false, 'BRANCH_BEHAVIOR_ATTACH_FAILED:' + String(error.message || error), 'failed'); }
                    }
                    return forkReceipt(true, nativeRecord ? 'BRANCH_ACTIVE_RECONCILED' : String(result.getMessage()), modePlan ? 'mounted' : 'none');
                }
                else if (action.type === 'npc_branch_merge') {
                    var merging = JSON.parse(String(CChat.getNpcForkStatus(master, action.branch_session_id)));
                    if (merging && merging.state === 'ACTIVE') {
                        var branchUuid = merging.branch_uuid, before = runtime.actorState(branchUuid);
                        var parent = execution && (execution.story_run_id || execution.scene_run_id);
                        if (before.story_owner && before.story_owner !== parent) return { success: false, reason: 'BRANCH_FOREIGN_STORY:' + before.story_owner };
                        if (global.cchatBehaviorModes) global.cchatBehaviorModes.releaseBranch(master, action.branch_session_id);
                        var remaining = runtime.monitorRuns().filter(function (run) { return activeRun(run) && involves(run, branchUuid) && (!execution || run.id !== execution.run_id); });
                        if (remaining.length) return { success: false, reason: 'BRANCH_ACTIVE_RUNS:' + remaining.map(function (run) { return run.id; }).join(',') };
                        var after = runtime.actorState(branchUuid);
                        if (after.conflict || after.body_owner || after.body_owner_record || after.occupied) return { success: false, reason: 'BRANCH_RESOURCES_REMAINING:' + (after.conflict || after.body_owner || after.body_owner_record || 'OCCUPIED') };
                        if ((typeof CChat.isNpcBusy === 'function' && CChat.isNpcBusy(branchUuid)) || (typeof CChat.isNpcSpeaking === 'function' && CChat.isNpcSpeaking(branchUuid)) || CChat.isScriptedConversationBusy(branchUuid))
                            return { success: false, reason: 'BRANCH_SPEECH_BUSY' };
                    }
                    result = CChat.mergeNpcBranch(master, action.branch_session_id, action.episode_summary || '');
                }
                else return { success: false, reason: 'UNKNOWN_PRESENCE_ACTION' };
                if (result.isSuccess() && action.type === 'npc_branch_merge' && global.cchatBehaviorModes)
                    global.cchatBehaviorModes.releaseBranch(master, action.branch_session_id);
                return { success: result.isSuccess(), reason: String(result.getMessage()) };
            }
            var transit = global.cchatSingletonTransit;
            if (!transit || typeof transit.action !== 'function') return { success: false, reason: 'PRESENCE_RUNTIME_UNAVAILABLE' };
            return transit.action(action, bindings);
        },
        tactileAction: function(action, bindings){
            if(!TactileApi)return {success:false,reason:'TACTILE_API_V1_REQUIRED'};
            if(action.type!=='tactile_contact_check')return {success:false,reason:'TACTILE_ACTION_INVALID'};
            var result=TactileApi.checkContact(bindings && bindings.actor_uuid,action.contact_state);
            return {success:result.isSuccess(),reason:String(result.getMessage())};
        },
        dayTime: function (actorUuid) { return Number(find(actorUuid).level.dayTime()); },
        eventCursor: function () { return eventSerial; },
        eventsSince: function (actorUuid, cursor) { return actionEvents.filter(function (event) { return event.serial > cursor && event.actor_uuid === actorUuid; }); },
        distance: function (uuid, p) { var e = find(uuid); return Math.sqrt(Math.pow(e.x-p.x,2)+Math.pow(e.y-p.y,2)+Math.pow(e.z-p.z,2)); },
        playerNearby: function (playerId, actorId, radius) {
            var p = find(playerId), e = find(actorId);
            return !!p && !!e && p.isAlive() && dimension(p) === dimension(e) && e.distanceToSqr(p) <= radius * radius;
        },
        navigate: function (uuid, p, action, remaining) {
            if (typeof CChat.getActiveNavigationId !== 'function') throw new Error('MOD_UPDATE_REQUIRED');
            var response = CChat.gotoPosition(uuid, p.x, p.y, p.z, action.speed, action.radius, remaining);
            if (!response || !response.isSuccess()) throw new Error(response ? String(response.getMessage()) : 'NAVIGATION_REJECTED');
            return String(response.getPayload());
        },
        activeNavigationId: function (uuid) { var value = CChat.getActiveNavigationId(String(uuid)); return value == null ? null : String(value); },
        navigationResult: function (taskId) { var result = navigationResults[taskId]; if (result) delete navigationResults[taskId]; return result; },
        nativeControl:nativeControl,
        sceneInvocation:{
            start:function(parent,call,bindings,inputs,execution){
                var scenes=global.cchatEnsureSceneRuntime && global.cchatEnsureSceneRuntime();
                if(!scenes)throw Error('SCENE_RUNTIME_UNAVAILABLE');
                return scenes.invokeFromFsm(parent,call,bindings,inputs,execution);
            },
            control:function(id,parent,command){if(!global.cchatSceneRuntime)throw Error('SCENE_RUNTIME_UNAVAILABLE');return global.cchatSceneRuntime.controlFromFsm(parent,id,command);},
            get:function(id){return global.cchatSceneRuntime && global.cchatSceneRuntime.get(id);},
            cancel:function(id,parent){if(!global.cchatSceneRuntime)throw Error('SCENE_RUNTIME_UNAVAILABLE');return global.cchatSceneRuntime.cancelFromFsm(parent,id);}
        },
        cancelNavigation: cancelNavigation,
        startConversation: function (observerId, actorId, targetId, a) {
            var observer = find(observerId);
            if (!observer || !global.cchatHybridTalk) throw new Error('OBSERVER_OR_HYBRID_ADAPTER_UNAVAILABLE');
            var params = global.CchatCapabilityContract.talkOptions(a);
            if (typeof global.cchatHybridTalk.startResult === 'function') {
                var result = global.cchatHybridTalk.startResult(observer, actorId, targetId, a.topic || '', a.context_prompt || '', params.chunk_turns, params.max_chunks, params.min_interval_ms, params.allow_player_interrupt, params.reply_window_ms);
                if (!result.execution_id) throw new Error(result.reason || 'CONVERSATION_REJECTED');
                return result.execution_id;
            }
            return global.cchatHybridTalk.start(observer, actorId, targetId, a.topic || '', a.context_prompt || '', params.chunk_turns, params.max_chunks, params.min_interval_ms, params.allow_player_interrupt, params.reply_window_ms);
        },
        conversation: function (executionId) { return global.cchatHybridTalk ? global.cchatHybridTalk.status(executionId) : null; },
        cancelConversation: function (executionId, reason) { if (global.cchatHybridTalk) global.cchatHybridTalk.cancel(executionId, reason); },
        focusedTalk: focusedTalk,
        presentation: function (actorId, a, options) {
            options = options || {};
            var e = find(actorId), result = { seated: false, tags: [], source_adapter: a.source_adapter || '' };
            try {
                if (!e || !claims[actorId]) throw new Error('PRESENTATION_BODY_OWNER_REQUIRED');
                if (a.source_adapter) {
                    var provider = sourceAdapter(a.source_adapter, e);
                    Object.defineProperty(result, 'source_provider', { value: provider });
                    result.source = provider.presentation(e, a);
                } else {
                    if (a.lock_movement) throw new Error('MOVEMENT_LOCK_REQUIRES_SOURCE_ADAPTER');
                    if (a.yaw_interval_ticks) throw new Error('YAW_CONTROL_REQUIRES_SOURCE_ADAPTER');
                }
                var seat = global.creatureChatSeat || global.cchatSeatBridge;
                if (a.posture === 'sit') {
                    if (!seat || typeof seat.acquire !== 'function') throw new Error('SEAT_LEASE_API_UNAVAILABLE');
                    result.seat_lease = seat.acquire(e, options.owner, options.seat_lease || null);
                    result.seated = true;
                } else if (a.posture === 'keep' && options.seat_lease) {
                    if (!seat || typeof seat.acquire !== 'function') throw new Error('SEAT_LEASE_API_UNAVAILABLE');
                    result.seat_lease = seat.acquire(e, options.owner, options.seat_lease);
                    result.seated = true;
                } else if (a.posture === 'stand' && options.seat_lease) {
                    if (!seat || !seat.release(e, options.seat_lease)) throw new Error('STAND_REJECTED');
                    result.seated = false;
                } else if (a.posture === 'stand' && e.isPassenger()) {
                    if (!seat || typeof seat.standUpExternal !== 'function' || !seat.standUpExternal(e))
                        throw new Error('STAND_REJECTED');
                }
                result.tags = (a.tags || []).filter(function (tag) { return !e.tags.contains(tag); });
                result.tags.forEach(function (tag) { e.tags.add(tag); });
                if (a.preset) {
                    if (!global.cchatYsmExternal) throw new Error('YSM_ADAPTER_UNAVAILABLE');
                    result.preset_request = global.cchatYsmExternal.apply(e, a.preset, a.preset_duration_ticks);
                }
                return result;
            } catch (err) {
                try { host.releasePresentation(actorId, result); }
                catch (cleanupError) {
                    var failure = new Error(String(err.message || err) + '; CLEANUP_FAILED:' + cleanupError);
                    failure.presentation_receipt = result;
                    throw failure;
                }
                throw err;
            }
        },
        releasePresentation: function (actorId, p, options) {
            options = options || {};
            var e = find(actorId);
            var request = p.preset_request || (p.source && p.source.preset_request);
            var errors = [];
            if (request) { try {
                if (!global.cchatYsmExternal) throw new Error('YSM_ADAPTER_UNAVAILABLE');
                global.cchatYsmExternal.release(e, request);
            } catch (error) { errors.push('PRESET_RELEASE_REJECTED:' + error); } }
            if (!e || !claims[actorId]) {
                if (request || p.tags && p.tags.length || p.source || p.seat_lease) errors.push('PRESENTATION_OWNER_UNAVAILABLE');
                if (errors.length) throw new Error(errors.join(';'));
                return null;
            }
            (p.tags || []).forEach(function (tag) { e.tags.remove(tag); });
            if (p.source_adapter && p.source) { try { (p.source_provider || sourceAdapter(p.source_adapter, e)).releasePresentation(e, p.source); }
                catch (error) { errors.push(String(error.message || error)); } }
            if (p.seat_lease && !options.retain_seat) { try {
                var seat = global.creatureChatSeat || global.cchatSeatBridge;
                if (!seat || typeof seat.release !== 'function' || !seat.release(e, p.seat_lease)) throw new Error('STAND_REJECTED');
            } catch (error) { errors.push(String(error.message || error)); } }
            if (errors.length) throw new Error(errors.join(';'));
            return options.retain_seat ? p.seat_lease || null : null;
        }
    };
    host.presentationStatus = function (actorId, receipt) {
        var request = receipt.preset_request || (receipt.source && receipt.source.preset_request);
        if (!request) return null;
        try { return global.cchatYsmExternal.status(find(actorId), request); }
        catch (error) { return Object.assign({}, request, { available: false, error: String(error.message || error) }); }
    };
    host.maintainPresentation = function (actorId, a, state, tick) {
        var e = find(actorId);
        if (a.source_adapter) (state.source_provider || sourceAdapter(a.source_adapter, e)).maintainPresentation(e, a, state.source, tick);
        if (a.retry_sit_ticks && !e.isPassenger() && (state.last_sit == null || tick - state.last_sit >= a.retry_sit_ticks)) {
            state.last_sit = tick;
            var seat = global.creatureChatSeat || global.cchatSeatBridge;
            if (!seat || typeof seat.acquire !== 'function') throw new Error('SEAT_LEASE_API_UNAVAILABLE');
            if (state.seat_lease && !seat.release(e, state.seat_lease)) throw new Error('SEAT_CLEANUP_UNCONFIRMED');
            state.seat_lease = seat.acquire(e, state.seat_lease ? state.seat_lease.owner : '', null);
            state.seated = true;
        }
    };
    host.entity = find;
    function attachCamera() {
        if (!CameraApi || !server()) throw new Error('CAMERA_BRIDGE_UNAVAILABLE');
        if (!cameraAttached) { CameraApi.replaceHost(server(), cameraHostId); cameraAttached = true; }
    }
    function cameraStart(execution, bindings, action, diagnostic) {
        if (!diagnostic && (action.type !== 'cmdcam_start_bound' || !bindings.scene_run_id || !bindings.scene_track_id || !bindings.fsm_run_id))
            throw new Error('CAMERA_SCENE_CONTEXT_REQUIRED');
        attachCamera();
        var method = action.type === 'cmdcam_start_bound' ? 'startSceneJson' : 'startDiagnosticJson';
        if (typeof CameraApi[method] !== 'function') throw new Error('CAMERA_ADAPTER_UPDATE_REQUIRED');
        return JSON.parse(String(CameraApi[method](server(), execution, JSON.stringify({ host_id: cameraHostId,
            actor_uuid: bindings.actor_uuid, observer_uuid: bindings.observer_uuid, action: action,
            scene_run_id: bindings.scene_run_id, scene_track_id: bindings.scene_track_id, fsm_run_id: bindings.fsm_run_id,
            fixed_binding: bindings.camera, options: global.CchatCapabilityContract.cameraOptions(action) }))));
    }
    host.cameraStart = function (execution, bindings, action) { return cameraStart(execution, bindings, action, false); };
    host.cameraQuery = function (execution) { attachCamera(); return JSON.parse(String(CameraApi.queryJson(server(), execution))); };
    host.cameraControl = function (actor, execution, control) { attachCamera(); return JSON.parse(String(actor ? CameraApi.controlJson(server(), actor, execution, control) : CameraApi.controlOwnedJson(server(), cameraHostId, execution, control))); };
    host.cameraDetach = function (execution, reason) { attachCamera(); CameraApi.detach(server(), execution, reason); };
    host.ended = function (run) {
        if (!run.source_migration) return;
        var entity = find(run.actor_uuid);
        Object.keys(global.cchatSourceAdapters || {}).forEach(function (id) {
            var adapter = global.cchatSourceAdapters[id];
            if (entity && adapter.supports(entity) && adapter.onRunEnded) adapter.onRunEnded(entity, run);
        });
    };
    var deploymentRegistry = global.createCchatDeploymentRegistry ? global.createCchatDeploymentRegistry({
        read: function (path) { return runtime.readJson(path); }, tick: function () { return Number(server().tickCount); }
    }) : null;
    if (deploymentRegistry) host.checkDeployment = deploymentRegistry.assertAsset;
    var runtime = global.createCchatActionRuntime(host);
    runtime.observeActorFacts = observeActorFacts;
    runtime.reconcilePreconditions = reconcilePreconditions;
    global.cchatPreconditionReconciler = {
        observeActorFacts: observeActorFacts,
        requirements: global.CchatCapabilityContract.preconditions,
        reconcile: reconcilePreconditions
    };
    runtime.deployments = deploymentRegistry;
    var diagnosticHost = Object.assign({}, host, { cameraStart: function (execution, bindings, action) {
        return cameraStart(execution, bindings, action, true);
    } });
    var diagnosticRegistry = global.cchatCapabilities.withOptions({ camera_diagnostics: true });
    var cameraDiagnostics = global.createCchatActionRuntime(diagnosticHost, diagnosticRegistry);
    var disposeBusiness = runtime.dispose;
    runtime.dispose = function (reason) {
        var errors=[];
        function attempt(fn){try{fn();}catch(error){errors.push(String(error.message||error));}}
        attempt(function(){disposeBusiness(reason);});
        attempt(function(){cameraDiagnostics.dispose(reason);});
        // Runners retain failed cleanup handles and their claims for retry.
        // Do not tear down shared owners or adapters while they are still live.
        if(errors.length)throw Error('HOST_DISPOSE_CLEANUP_FAILED:'+errors.join(';'));
        attempt(function(){nativeControl.dispose();});
        attempt(function(){externalGoals.dispose();});
        attempt(function(){if (snapshotOwner && SnapshotApi && server()) SnapshotApi.close(server(), snapshotOwner); snapshotOwner = '';});
        attempt(function(){if(CameraApi && cameraAttached && server())CameraApi.releaseHost(server(),cameraHostId);});
        attempt(function(){sceneJournal.stop(reason || 'SCRIPT_RELOAD');});
        if(errors.length)throw Error('HOST_DISPOSE_CLEANUP_FAILED:'+errors.join(';'));
    };
    runtime.cameraRuns = function () {
        try { return CameraApi && server() ? JSON.parse(String(CameraApi.listJson(server()))) : []; }
        catch (error) { cameraHostError = String(error.message || error); return []; }
    };
    runtime.cameraCapabilities = function () {
        try { return CameraApi && server() ? JSON.parse(String(CameraApi.capabilitiesJson(server()))) : { implementation_available: false, environment_available: false, acceptance_verified: false, executable: false, reason: 'CAMERA_BRIDGE_UNAVAILABLE' }; }
        catch (error) { return { environment_available: false, executable: false, reason: String(error.message || error) }; }
    };
    runtime.cameraDiagnosticRuns = function (filter) { return cameraDiagnostics.list(filter).map(function (run) { run.camera_diagnostic = !run.scene_run_id; return run; }); };
    function activeRun(run) { return ['running', 'paused'].indexOf(run.status) >= 0; }
    function involves(run, uuid) { return run.actor_uuid === uuid || run.target_uuid === uuid || (run.body_entities || []).indexOf(uuid) >= 0; }
    runtime.monitorRuns = function (filter) {
        return runtime.list(filter).map(function (run) { run.runtime_source = 'fsm'; return run; })
            .concat(runtime.cameraDiagnosticRuns(filter).map(function (run) { run.runtime_source = run.scene_run_id ? 'scene' : 'camera_diagnostic'; return run; }));
    };
    // Same read-only active-persona predicate that writes entity NBT CCUUID.
    // A Minecraft UUID or a blank chat-map entry is not a CChat identity.
    runtime.hasCchatIdentity = function (uuid) {
        return !!uuid && typeof CChat.hasCharacterSheet === 'function' && CChat.hasCharacterSheet(String(uuid)) === true;
    };
    // Shared by the Web snapshot and the existing LDLib diagnostic report.
    // Legacy phase=idle does not imply that the runner has released this actor.
    runtime.actorState = function (uuid, knownRuns, knownSpeech) {
        var entity = find(uuid); if (!entity) return { unavailable: true, active_run_ids: [], error: 'ENTITY_UNAVAILABLE' };
        var runs = (knownRuns || runtime.monitorRuns()).filter(function (run) { return activeRun(run) && involves(run, uuid); });
        var owner = claims[uuid] || '', owning = runs.filter(function (run) { return run.id === owner; })[0];
        var controllers=global.cchatActorControl.inspect(entity), mode='', phase='';
        controllers.forEach(function(row){if(row.value.mode)mode=String(row.value.mode);if(row.value.phase)phase=String(row.value.phase);});
        var storyOwner = global.cchatStoryTaskLeases && global.cchatStoryTaskLeases[uuid] || '';
        var tags = ['cchat_director_occupied'].filter(function (tag) { return has(entity,tag); });
        var features = [];
        // Read-only queries: looking at a nearby mob must not create a persona
        // or enrol it in CChat. Binding candidates and monitored NPCs differ.
        var initialized = runtime.hasCchatIdentity(uuid);
        if (initialized) features.push('persona');
        var speech = arguments.length >= 3 ? knownSpeech : typeof global.cchatNpcSpeechInfo === 'function' ? global.cchatNpcSpeechInfo(uuid) : null;
        if (speech) features.push('speech');
        if ((typeof CChat.isNpcBusy === 'function' && CChat.isNpcBusy(uuid)) || (typeof CChat.isNpcSpeaking === 'function' && CChat.isNpcSpeaking(uuid)) || CChat.isScriptedConversationBusy(uuid)) features.push('dialogue');
        if (runs.length) features.push('fsm');
        if (storyOwner) features.push('story');
        if (owner || tags.length || String(entity.persistentData.getString('cchat_director_body_owner'))) features.push('body');
        if (mode || (phase && phase !== 'idle')) features.push('routine');
        if (typeof CChat.getBehaviorStateJson === 'function') {
            var nativeState = behaviorState(uuid);
            if (['following', 'protecting', 'sparring', 'fleeing', 'navigating', 'leading'].some(function (key) { return nativeState[key] === true; })) features.push('native_behavior');
        }
        if (CChat.isNavigating(uuid) && features.indexOf('native_behavior') < 0) features.push('native_behavior');
        return { body_owner: owner, body_owner_record: String(entity.persistentData.getString('cchat_director_body_owner')),
            occupied: has(entity, 'cchat_director_occupied'), run_id: owning ? owning.id : '',
            phase: owning ? owning.stage_key : '', label: owning ? owning.label : '',
            active_run_ids: runs.map(function (run) { return run.id; }),
            story_owner: storyOwner, cchat_features: features,
            cchat_initialized: initialized,
            controllers:controllers, outer_mode: mode,
            routine_phase: phase || '', conflict: conflict(uuid, ''),
            tags: tags,
            actor_facts: observeActorFacts(uuid) };
    };
    function cleanupReceipt(runner, runId) {
        var done = runner.get(runId);
        if (!done || activeRun(done) || done.cleanup_status !== 'confirmed') throw Error('RUNTIME_CLEANUP_UNCONFIRMED:' + runId);
        return done;
    }
    runtime.stopRuntimeRun = function (runId) {
        var runner = runtime.get(runId) ? runtime : cameraDiagnostics, run = runner.get(runId);
        if (!run) throw Error('RUN_NOT_FOUND');
        if (run.scene_run_id) throw Error('RUNTIME_PARENT_SCENE_REQUIRED:' + run.scene_run_id);
        runner.cancel(runId, 'ADMIN_RUNTIME_STOP');
        var done = cleanupReceipt(runner, runId);
        return { run_id: runId, cleanup_status: done.cleanup_status, reason: '已停止运行并确认资源清理' };
    };
    runtime.clearActorTasks = function (uuid) {
        var entity = find(uuid); if (!entity || !entity.isAlive() || !entity.navigation) throw Error('ENTITY_UNAVAILABLE');
        var before = runtime.actorState(uuid), affected = runtime.monitorRuns().filter(function (run) { return activeRun(run) && involves(run, uuid); });
        // A Scene/Story must be cancelled through its parent and its authority.
        // Reject before cancelling anything, including another actor in a talk.
        if (before.story_owner) throw Error('RUNTIME_PARENT_STORY_REQUIRED:' + before.story_owner);
        var scene = affected.filter(function (run) { return !!run.scene_run_id; })[0];
        if (scene) throw Error('RUNTIME_PARENT_SCENE_REQUIRED:' + scene.scene_run_id);
        var cancelled = [];
        affected.forEach(function (run) { runtime.stopRuntimeRun(run.id); cancelled.push(run.id); });
        global.cchatActorControl.clear(entity,'ADMIN_TASK_CLEAR','');
        var state = runtime.actorState(uuid);
        // Never manufacture success by deleting an unknown owner's tags or goals.
        if (state.conflict || state.active_run_ids.length || state.body_owner || state.occupied) throw Error('RUNTIME_TASKS_REMAINING:' + (state.conflict || state.body_owner || 'ACTIVE_RUN'));
        return { entity_uuid: uuid, cancelled_runs: cancelled, cleanup_status: 'confirmed', actor_state: state,
            reason: '已清理角色当前任务并确认释放；日常调度仍可进入新任务' };
    };
    runtime.cameraHostError = function () { return cameraHostError; };
    // Internal connector API: authenticated server sessions, never payload flags,
    // select the diagnostic runner while ordinary acceptance stays closed.
    runtime.sceneRunner = function (diagnostic) { return diagnostic === true ? cameraDiagnostics : runtime; };
    runtime.sceneActionHost = function (diagnostic) { return diagnostic === true ? diagnosticHost : host; };
    runtime.sceneCapabilities = function () {
        var facts = runtime.capabilities(), camera = runtime.cameraCapabilities();
        var actions = diagnosticRegistry.catalog().actions.map(function (d) {
            var kind = (d.runtime || {}).kind, available = d.implemented === true;
            if (kind === 'presence') available = available && (['npc_store', 'npc_recall'].indexOf(d.id) >= 0
                ? typeof CChat.storeNpc === 'function' && typeof CChat.recallNpc === 'function'
                : d.id.indexOf('npc_branch_') === 0
                ? typeof CChat.forkNpc === 'function' && typeof CChat.mergeNpcBranch === 'function' && typeof CChat.getNpcForkStatus === 'function'
                : !!global.cchatSingletonTransit && typeof global.cchatSingletonTransit.action === 'function');
            if (kind === 'camera') available = d.implementation_available === true && camera.environment_available === true;
            if (kind === 'behavior') available = available && facts.native_behavior;
            if (d.id === 'approach_target') available = available && facts.navigation_handles && typeof CChat.gotoPosition === 'function';
            if (d.id === 'talk_to_npc') available = available && facts.navigation_handles && facts.hybrid_lifecycle;
            if (d.id === 'npc_talk_focus') available = available && facts.focused_conversation;
            if (kind === 'native_control') available = available && !!NativeApi;
            if (kind === 'tactile') available = available && !!TactileApi;
            if (kind === 'location') available = available && facts.location_actions && (d.id === 'search_block' || facts.location_identity_names);
            if (d.id === 'yh_flight_companion') available = available && facts.yh_companion_config;
            if (d.id === 'offer_navigation') available = available && !!global.CchatXaeroNavigation;
            if (d.id === 'play_animation') available = available && !!(facts.ysm && facts.ysm.available);
            return { id: d.id, version: d.version, available: !!available };
        });
        return { environment_available: !!server() && !!sceneJournal, actions: actions,
            camera_modes: camera.environment_available && camera.runtime ? camera.runtime.modes || [] : [], camera: camera, host: facts };
    };
    runtime.sceneActionSupport = function (action, bindings) {
        var facts = runtime.sceneCapabilities(), base = facts.actions.filter(function (item) { return item.id === action.type; })[0];
        if (!base || !base.available) return { available: false, reason: 'ACTION_HOST_UNAVAILABLE:' + action.type };
        try {
            if ((action.type==='interrupt_speech'||action.type==='speak'&&action.busy_policy==='wait')
                    && (typeof CChat.queueNpcMessage!=='function'||typeof CChat.interruptNpcSpeech!=='function')) throw new Error('SPEECH_LIFECYCLE_API_UNAVAILABLE');
            if ((action.type==='native_capability_pause' || action.type==='native_capability_release') && (!nativeControl.available() || bindings && bindings.actor_uuid && String(find(bindings.actor_uuid).type)==='minecraft:player')) throw new Error('NATIVE_CAPABILITY_API_V1_AGENT_REQUIRED');
            if ((action.type==='native_capability_pause' || action.type==='native_capability_release') && !nativeControl.supports(action.capability)) throw new Error('NATIVE_CAPABILITY_UNSUPPORTED:'+action.capability);
            if (action.source_adapter) {
                var adapter = (global.cchatSourceAdapters || {})[action.source_adapter];
                var method = { speak: action.busy_policy === 'wait' ? 'queueSay' : 'say', play_sound: 'sound', record_activity: 'activity', resolve_known_location: 'location', hold_presentation: 'presentation' }[action.type];
                if (!adapter || method && typeof adapter[method] !== 'function') throw new Error('SOURCE_ADAPTER_UNAVAILABLE:' + action.source_adapter);
                if (bindings && bindings.actor_uuid && (!adapter.supports || !adapter.supports(find(bindings.actor_uuid)))) throw new Error('SOURCE_ADAPTER_ACTOR_UNSUPPORTED');
            }
            if (action.type === 'speak' && (action.barks || []).length && !action.source_adapter && typeof global.publishNpcMessageSafe !== 'function' && typeof global.publishCchatFixedSpeech !== 'function') throw new Error('SPEECH_ADAPTER_UNAVAILABLE');
            if (action.type === 'speak' && (action.mode || action.chat_display && action.chat_display !== 'inherit')) {
                if (action.source_adapter && (global.cchatSourceAdapters || {})[action.source_adapter].fixed_speech_version !== 1) throw new Error('SOURCE_ADAPTER_FIXED_SPEECH_UNSUPPORTED');
                if (typeof global.publishCchatFixedSpeech !== 'function') throw new Error('FIXED_SPEECH_API_UNAVAILABLE');
            }
            if (action.type === 'resolve_known_location' && !action.source_adapter && (typeof CChat.getLocation !== 'function' || typeof CChat.getLocationDimension !== 'function')) throw new Error('LOCATION_API_UNAVAILABLE');
            if (action.type === 'hold_presentation' || action.type === 'play_animation') {
                if (!action.source_adapter && (action.lock_movement || action.yaw_interval_ticks)) throw new Error('PRESENTATION_REQUIRES_SOURCE_ADAPTER');
                if (!action.source_adapter && ['sit', 'stand'].indexOf(action.posture) >= 0 && !global.creatureChatSeat && !global.cchatSeatBridge) throw new Error('SEAT_UNAVAILABLE');
                if (action.preset && (!facts.host.ysm || !facts.host.ysm.available || !facts.host.ysm.owned_requests)) throw new Error('YSM_ADAPTER_UNAVAILABLE');
                if (action.preset && bindings && bindings.actor_uuid) {
                    var profile = runtime.presetCatalog(find(bindings.actor_uuid));
                    if (!profile.available) throw new Error('YSM_UNAVAILABLE:' + profile.reason);
                    if (!profile.presets.some(function (p) { return p.id === action.preset; })) throw new Error('YSM_PRESET_MISSING:' + action.preset);
                    if (action.preset_duration_ticks > profile.max_duration_ticks) throw new Error('INVALID_YSM_DURATION:0..' + profile.max_duration_ticks);
                }
            }
            return { available: true, reason: '' };
        } catch (error) { return { available: false, reason: String(error.message || error) }; }
    };
    runtime.cameraAssets = function (request) { attachCamera(); return JSON.parse(String(CameraApi.assetsJson(server(), request.dimension, request.name || ''))); };
    runtime.cameraClient = function (player) { attachCamera(); return JSON.parse(String(CameraApi.clientJson(server(), player))); };
    var sceneJournal = global.createCchatSceneJournal(cameraHostId);
    runtime.sceneRecord = function (snapshot) { sceneJournal.record(snapshot); };
    runtime.sceneRecords = function (filter) { return sceneJournal.list(filter); };
    runtime.cameraReleaseScene = function (sceneId, reason) { attachCamera(); CameraApi.releaseScene(server(), cameraHostId, sceneId, reason); };
    // KubeJS deliberately filters direct java.io/java.nio class access. Its
    // built-in helpers own file operations; decode Gson into native JS data at
    // this boundary so Array.isArray and action validation see real JS values.
    runtime.readJson = function (path) {
        var value = JsonFiles.readJson(String(path));
        return value == null ? null : JSON.parse(String(value));
    };
    var updateRevision = '', updateRevisionTick = null;
    runtime.publicationRevision = function () {
        var tick = Math.floor((server() ? Number(server().tickCount) : 0) / 2);
        if (tick !== updateRevisionTick) {
            var notice = runtime.readJson('kubejs/exported/cchat_runtime_updates.json');
            updateRevision = notice && notice.version === 1 && typeof notice.revision === 'string' ? notice.revision : '';
            updateRevisionTick = tick;
        }
        return updateRevision;
    };
    runtime.writeJson = function (path, value) { JsonFiles.write(String(path), value); };
    function openSnapshots() {
        if (!SnapshotApi || Number(SnapshotApi.version()) !== 1) throw Error('ASYNC_SNAPSHOT_API_V1_REQUIRED');
        if (snapshotOwner !== runtime.contextId) {
            if (snapshotOwner) SnapshotApi.close(server(), snapshotOwner);
            SnapshotApi.open(server(), runtime.contextId); snapshotOwner = runtime.contextId;
        }
    }
    runtime.writeDisplaySnapshot = function (path, value) {
        openSnapshots();
        // JsonIO.of walks JS on this thread; the native API copies its resulting
        // Gson tree before enqueueing. No Rhino object reaches the writer.
        SnapshotApi.submit(server(), snapshotOwner, String(path), JsonFiles.of(value));
    };
    runtime.displaySnapshotReceipt = function (path) {
        openSnapshots();
        var receipt = SnapshotApi.receipt(server(), snapshotOwner, String(path));
        return { submitted: Number(receipt.submitted()), published: Number(receipt.published()), error: String(receipt.error()) };
    };
    runtime.captureWorldInstances = function () {
        if (!InstanceApi || Number(InstanceApi.version()) < 3) throw Error('WORLD_INSTANCE_API_V3_REQUIRED');
        var captured = InstanceApi.capture(server());
        return { ready: !!captured.ready(), rows: captured.rows(), initialized: JSON.parse(String(captured.initializedJson())),
            index: { revision: Number(captured.indexRevision()), error: String(captured.indexError()) } };
    };
    runtime.removeJson = function (path) { JsonFiles.write(String(path), null); };
    runtime.ensureDirectory = function (path) { KubeJSPaths.dir(String(path)); };
    runtime.ensureDirectory('kubejs/exported');
    runtime.nativeControl=nativeControl;
    runtime.find = find; runtime.entityId = id; runtime.position = position; runtime.server = server;
    runtime.findLoaded = function (uuid) { return find(uuid, true); };
    // Native fork identity is serialized by NpcForkService, independently of
    // copied entity type/name and of this script's reload lifetime.
    runtime.isBranch = function (entity) {
        var nbt = entity && entity.nbt;
        return !!(nbt && String(nbt.getString('master_identity') || '') && String(nbt.getString('branch_session_id') || ''));
    };
    runtime.branchStatus = function (master, session) { return JSON.parse(String(CChat.getNpcForkStatus(master, session))); };
    runtime.resolveTarget = resolveTarget;
    runtime.environmentSnapshot = function (actorUuid, sourceKey) {
        var actor = find(actorUuid);
        if (!actor) throw Error('ENVIRONMENT_ACTOR_UNAVAILABLE');
        if (!global.CchatEnvironmentSources) throw Error('ENVIRONMENT_CONDITIONS_UNAVAILABLE');
        return global.CchatEnvironmentSources.read(sourceKey, actor.level, server());
    };
    runtime.contextId = contextId;
    runtime.worldId = function () { return server() ? String(server().getWorldPath(LevelResource.ROOT).toAbsolutePath().normalize()) : ''; };
    // Keep worldId's storage-path contract for checkpoints, schedules and journals.
    runtime.worldIdentity = function () {
        if (typeof CChat.getWorldIdentityJson !== 'function') return { version: 0, id: '', status: 'legacy', legacy_world_id: runtime.worldId(), legacy_world_ids: [runtime.worldId()] };
        return JSON.parse(String(CChat.getWorldIdentityJson()));
    };
    runtime.worldScope = function () {
        var world = runtime.worldIdentity();
        if (world.version === 0) return runtime.worldId();
        return world.status === 'confirmed' ? world.id : '';
    };
    runtime.matchesWorld = function (worldId) {
        var world = runtime.worldIdentity();
        if (world.version === 0) return worldId === runtime.worldId();
        return world.status === 'confirmed' && (worldId === world.id || (world.legacy_world_ids || []).indexOf(worldId) >= 0);
    };
    runtime.worldInstances = function () {
        return typeof CChat.getWorldInstancesJson === 'function' ? JSON.parse(String(CChat.getWorldInstancesJson())) : null;
    };
    runtime.capabilities = function () { return {
        native_capability_control: {version:1,available:!!NativeApi,capabilities:nativeControl.capabilities()},
        tactile_perception: {version:1,available:!!TactileApi},
        focused_conversation: !!focusedTalk && focusedTalk.available(),
        navigation_handles: typeof CChat.getActiveNavigationId === 'function' && typeof CChat['stopGoto(java.lang.String,java.lang.String)'] === 'function',
        native_behavior: typeof CChat.executeBehavior === 'function' && typeof CChat.getBehaviorStateJson === 'function',
        hybrid_lifecycle: !!global.cchatHybridTalk, graph_lifecycle: true, location_actions: !!global.CchatLocationEngine,
        schedule_mounts: !!global.cchatSchedules, condition_mounts: !!global.cchatSchedules, linked_companion_locomotion: true, native_navigation_completion: true,
        location_identity_names: (function () { try { return !!places().registry; } catch (ignored) { return false; } })()
        ,fsm_state_hooks: true, fsm_terminal_outcome: true, fsm_time_conditions: true, music_context_v1: !!global.createCchatMusicContextBridge, source_adapters: Object.keys(global.cchatSourceAdapters || {}),
        entity_state_conditions: true, owned_flight_companion: true,
        environment_conditions: !!global.CchatEnvironmentSources,
        environment_catalog: global.CchatEnvironmentSources ? global.CchatEnvironmentSources.catalog() : [],
        yh_companion_config: !!CompanionApi, yh_companion_defaults: CompanionApi ? JSON.parse(String(CompanionApi.getDefaultsJson())) : null,
        ysm: global.cchatYsmExternal ? global.cchatYsmExternal.capabilities() : { available: false, owned_requests: false },
        presentation_extensions: runtime.presentationExtensions(),
        integration_extensions: runtime.integrationExtensions(),
        entity_state_sources: Object.keys(global.cchatEntityStateSources || {}).filter(function (key) { return global.cchatEntityStateSources[key].available(); }),
        entity_state_catalog: Object.keys(global.cchatEntityStateSources || {}).filter(function (key) { return global.cchatEntityStateSources[key].available(); }).map(function (key) {
            var source = global.cchatEntityStateSources[key]; return { id: source.id, name: source.name, states: source.states, deprecated: source.deprecated || undefined };
        })
    }; };
    runtime.capabilityCatalog = function () {
        var catalog = global.cchatCapabilities.catalog();
        catalog.actions.forEach(function (descriptor) {
            if ((descriptor.runtime || {}).kind === 'tactile' && !TactileApi) {
                descriptor.implemented = false;
                descriptor.disabled_reason = '当前游戏 JAR 未安装 TactilePerceptionApi v1';
            }
            if ((descriptor.runtime || {}).kind === 'native_control') {
                descriptor.parameters.forEach(function(field){
                    if(field.id==='capability' && nativeControl.capabilities().length)field.options=field.options.filter(function(option){return nativeControl.supports(option.id);});
                });
                if(!NativeApi || !nativeControl.capabilities().length){descriptor.implemented=false;descriptor.disabled_reason='NATIVE_CAPABILITY_API_V1_REQUIRED';}
            }
            if (descriptor.id === 'npc_talk_focus' && (!focusedTalk || !focusedTalk.available())) {
                descriptor.implemented = false;
                descriptor.disabled_reason = '当前游戏未安装专注谈话原生接口或引擎传输模块';
            }
        });
        return catalog;
    };
    // Descriptor references are the schema source; do not maintain a second
    // invented list of animation IDs, camera modes or parameter defaults.
    runtime.presentationExtensions = function () {
        var camera = runtime.cameraCapabilities(), ysm = global.cchatYsmExternal ? global.cchatYsmExternal.capabilities() : { available: false, owned_requests: false };
        var descriptors = runtime.capabilityCatalog().actions;
        return { schema_version: 1, extensions: [
            { id: 'cmdcam', name: 'CMDCam', available: camera.environment_available === true, scope: 'scene',
                actions: descriptors.filter(function (d) { return d.id === 'cmdcam_start_bound'; }).map(function (d) { return { id: d.id, version: d.version, parameters: d.parameters || [] }; }),
                modes: camera.runtime ? camera.runtime.modes || [] : [], script_api_version: camera.runtime ? camera.runtime.scriptApiVersion : null,
                reason: camera.reason || '', receipt: 'per_player_runtime' },
            { id: 'ysm', name: 'YSM', available: ysm.available === true && ysm.owned_requests === true, scope: 'actor',
                actions: descriptors.filter(function (d) { return (d.parameters || []).some(function (p) { return p.option_source === 'ysm_presets'; }); }).map(function (d) { return { id: d.id, version: d.version, parameters: d.parameters || [] }; }),
                preset_source: 'bound_entity.ysm', max_duration_ticks: ysm.max_duration_ticks, receipt: 'server_owned_request',
                reason: !ysm.available ? 'ysm_api_missing' : !ysm.owned_requests ? 'owned_presentation_api_missing' : '' }
        ] };
    };
    runtime.integrationExtensions = function () {
        var manifest = runtime.presentationExtensions(), descriptors = runtime.capabilityCatalog().actions;
        var navigation = descriptors.filter(function (d) { return d.id === 'offer_navigation'; });
        manifest.extensions.push({ id: 'xaero', name: 'Xaero waypoint sharing',
            available: !!global.CchatXaeroNavigation, scope: 'bound_player',
            actions: navigation.map(function (d) { return { id: d.id, version: d.version, parameters: d.parameters || [] }; }),
            delivery: 'chat_protocol', result: 'submitted', client_add_confirmation: false,
            coordinate_fallback: true, reason: global.CchatXaeroNavigation ? '' : 'navigation_adapter_missing' });
        return manifest;
    };
    runtime.numericCatalog = function () { return global.CchatNumericContract.numericDefinitions; };
    runtime.presetCatalog = function (entity) {
        return global.cchatYsmExternal ? global.cchatYsmExternal.catalog(entity)
            : { available: false, presets: [], reason: 'ysm_adapter_missing', owned_requests: false };
    };
    runtime.presetOptions = function (entity) { return runtime.presetCatalog(entity).presets; };
    global.cchatDirectorRuntime = runtime;
    ServerEvents.loaded(function (event) {
        currentServer = event.server;
        runtime.contextId = String(UUID.randomUUID());
        navigationResults = {}; navigationOrder = [];
        actionEvents = []; eventSerial = 0;
    });
    ServerEvents.tick(function (event) {
        currentServer = event.server;
        if (CameraApi && !cameraAttached) { try { attachCamera(); cameraHostError = ''; } catch (error) { cameraHostError = String(error.message || error); } }
        if (cameraAttached && CameraApi && typeof CameraApi.heartbeat === 'function') CameraApi.heartbeat(server(), cameraHostId);
        if (event.server.tickCount % 20 === 0) sweepFlightLeases(); runtime.tick(); cameraDiagnostics.tick();
    });
    ServerEvents.unloaded(function () {
        runtime.dispose('CONTEXT_CLOSED'); cameraDiagnostics.dispose('CONTEXT_CLOSED');
        if (CameraApi && cameraAttached && server()) CameraApi.releaseHost(server(), cameraHostId);
        sceneJournal.stop('CONTEXT_CLOSED');
        cameraAttached = false; delete global.cchatSourceCompletions; actionEvents = []; eventSerial = 0; currentServer = null;
    });
    // Separate, permissioned diagnostic FSM; neither the catalog nor publication gate is opened.
    ServerEvents.commandRegistry(function (event) {
        var C = event.commands, StringArgument = Java.loadClass('com.mojang.brigadier.arguments.StringArgumentType');
        var Component = Java.loadClass('net.minecraft.network.chat.Component');
        function reply(ctx, fn) { try { var value = fn(); ctx.source.sendSuccess(function () { return Component.literal(JSON.stringify(value)); }, false); return 1; }
            catch (error) { ctx.source.sendFailure(Component.literal(String(error.message || error))); return 0; } }
        var registerSub = function(name, builder) {
            if (typeof global.registerCchatScriptSubcommand === 'function') {
                global.registerCchatScriptSubcommand(name, builder);
            } else {
                global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders || [];
                global.cchatScriptSubcommandBuilders.push({ name: name, builder: builder });
            }
        };
        registerSub('camera_test', function (rootNode, C, A, ev) {
            rootNode.then(C.literal('camera_test').requires(function (source) { return source.hasPermission(4); })
            .then(C.literal('start').then(C.argument('json', StringArgument.greedyString()).executes(function (ctx) { return reply(ctx, function () {
                currentServer = ctx.source.server;
                var p = JSON.parse(String(StringArgument.getString(ctx, 'json'))), action = p.action;
                if (!action || ['cmdcam_start_scene','cmdcam_stop_scene'].indexOf(action.type) < 0) throw new Error('Only camera diagnostic actions are accepted');
                var asset = { schemaVersion: '1.2.0', runtimeVersion: 'actions-1', assetId: 'camera_diagnostic', lifecycle: { max_ticks: 72000 },
                    stages: { CAMERA: { action: Object.assign({}, action, { on_success_branch: 'END', on_fallback_branch: 'END' }) }, END: {} }, transitions: [] };
                var runId = cameraDiagnostics.start(asset, 'CAMERA', { actor_uuid: p.actor_uuid, observer_uuid: id(ctx.source.player) });
                cameraDiagnostics.flush(runId); return { run_id: runId, run: cameraDiagnostics.get(runId), cameras: runtime.cameraRuns() };
            }); })))
            .then(C.literal('status').executes(function (ctx) { return reply(ctx, function () { return { capabilities: runtime.cameraCapabilities(), runs: cameraDiagnostics.list(), cameras: runtime.cameraRuns() }; }); }))
            .then(C.literal('cancel').then(C.argument('run', StringArgument.word()).executes(function (ctx) { return reply(ctx, function () { var run = String(StringArgument.getString(ctx,'run')); cameraDiagnostics.cancel(run,'DIAGNOSTIC_CANCEL'); return cameraDiagnostics.get(run); }); })))
            .then(C.literal('pause').then(C.argument('run', StringArgument.word()).executes(function (ctx) { return reply(ctx, function () { return { accepted: cameraDiagnostics.pause(String(StringArgument.getString(ctx,'run'))) }; }); })))
            .then(C.literal('resume').then(C.argument('run', StringArgument.word()).executes(function (ctx) { return reply(ctx, function () { return { accepted: cameraDiagnostics.resume(String(StringArgument.getString(ctx,'run'))) }; }); })))
            .then(C.literal('assets').then(C.argument('json', StringArgument.greedyString()).executes(function (ctx) { return reply(ctx, function () { attachCamera(); var p=JSON.parse(String(StringArgument.getString(ctx,'json'))); return JSON.parse(String(CameraApi.assetsJson(server(),p.dimension,p.name || ''))); }); })))
            );
        });
    });
})();
