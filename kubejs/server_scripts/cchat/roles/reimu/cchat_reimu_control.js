// priority: -11
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional role policy. Core runners never inspect these role APIs or tags.
(function (root) {
    function supports(entity) { return !!entity && ['youkaishomecoming:shrine_maiden','gensokyolegacy:reimu'].indexOf(String(entity.type))>=0; }
    function adventure(request) {
        // Authoring an explicit role capability requests that role's controller.
        // Source filenames, migration labels and arbitrary NBT do not grant it.
        return !!(request && request.asset && request.bindings && request.bindings.actor_uuid &&
            request.asset.stages[request.entry] && (request.asset.stages[request.entry].action || {}).type === 'reimu_adventure_operation');
    }
    function has(entity,tag) { return !!entity.tags && entity.tags.contains(tag); }
    function status(entity) { return root.reimuRoutine && root.reimuRoutine.getStatus ? root.reimuRoutine.getStatus(entity) : {}; }
    root.cchatActorControl.register('reimu',{
        supports:supports,
        admission:function(entity,request){
            // Keep type-only provider selection so owned cleanup remains reachable.
            var runtime=root.cchatDirectorRuntime;
            try {
                if(!runtime || typeof runtime.hasCchatIdentity!=='function' || runtime.hasCchatIdentity(String(entity.uuid))!==true)
                    return {reason:'CCHAT_IDENTITY_REQUIRED'};
            } catch(ignoredIdentity) { return {reason:'CCHAT_IDENTITY_REQUIRED'}; }
            var uuid=String(entity.uuid), run=request && request.run_id;
            var source = request && request.asset && request.asset.source_migration;
            if (source && request.bindings && request.bindings.actor_uuid === uuid && root.cchatReimuShrineRoutine.appliesTo(source.id)) {
                var blocked = root.cchatReimuShrineRoutine.blocked(entity);
                if (blocked) return blocked;
            }
            var control=adventure(request) && request.bindings.actor_uuid===uuid, result={allow_combat:control};
            if(root.reimuFeedQuest && root.reimuFeedQuest.isBusy && root.reimuFeedQuest.isBusy(uuid)
                && !(run && root.cchatReimuFeedEngine && root.cchatReimuFeedEngine.owns(uuid,run))) result.reason='BUSY_MEAL';
            else if(String(entity.persistentData.getString('cchat_reimu_outer_mode'))==='ADVENTURE' && !control) result.reason='BUSY_ADVENTURE';
            else if(!(request && request.owned) && (has(entity,'cchat_seating_nav') || has(entity,'cchat_waiting') && !(has(entity,'cchat_reimu_resting') && status(entity).phase==='resting'))) result.reason='BODY_BUSY';
            return result;
        },
        claim:function(entity,request){
            if(!(adventure(request) && request.bindings.actor_uuid===String(entity.uuid)) && root.reimuRoutine && root.reimuRoutine.suspendForDirector) {
                var result=root.reimuRoutine.suspendForDirector(entity,request.run_id);
                if(result && result.success===false)throw Error(result.reason || 'ROLE_CLEANUP_UNCONFIRMED');
            }
        },
        inspect:function(entity){
            var routine=status(entity), busy=root.reimuFeedQuest && root.reimuFeedQuest.busyInfo ? root.reimuFeedQuest.busyInfo(String(entity.uuid)) : null;
            return {mode:String(entity.persistentData.getString('cchat_reimu_outer_mode')),phase:routine.phase || '',busy:busy,
                tags:['cchat_waiting','cchat_seating_nav','cchat_reimu_resting'].filter(function(tag){return has(entity,tag);})};
        },
        clear:function(entity,reason){
            var errors=[];
            function attempt(fn){try{var result=fn();if(result && result.success===false)throw Error(result.reason || result.message || 'ROLE_CLEANUP_UNCONFIRMED');}catch(error){errors.push(String(error.message || error));}}
            if(root.cchatPromiseTasks && root.cchatPromiseTasks.cancel)attempt(function(){return root.cchatPromiseTasks.cancel(entity,reason);});
            if(root.reimuFeed && root.reimuFeed.stop)attempt(function(){return root.reimuFeed.stop(entity);});
            if(root.reimuMode && root.reimuMode.reset)attempt(function(){return root.reimuMode.reset(entity);});
            if(root.reimuRoutine && root.reimuRoutine.suspendForDirector){
                attempt(function(){return root.reimuRoutine.suspendForDirector(entity,'');});
            }
            if(errors.length)throw Error(errors.join(';'));
        },
        releaseGraphs:function(entity,ids){if(root.cchatReimuEngine && root.cchatReimuEngine.releaseGraphs)root.cchatReimuEngine.releaseGraphs(String(entity.uuid),ids);},
        controller:function(){return root.cchatReimuEngine || null;},
        handoffs:{daily_rest:function(entity,server){
            if(!root.reimuRoutine || !root.reimuRoutine.resumeRestAfterDirector)throw Error('ROLE_REST_UNAVAILABLE');
            return root.reimuRoutine.resumeRestAfterDirector(entity,server);
        }}
    });
    root.cchatEntityStateSources.reimu_adventure = {
        id: 'reimu_adventure', name: '灵梦冒险模式', states: ['SHRINE', 'ADVENTURE', 'COMPANION_ACTIVE'],
        available: function () { return !!(root.reimuMode && root.reimuMode.getStatus); },
        supports: function (entity) { return String(entity.type) === 'youkaishomecoming:shrine_maiden'; },
        read: function (entity, server) {
            if (!this.available()) throw new Error('ENTITY_STATE_SOURCE_UNAVAILABLE:reimu_adventure');
            var status = root.reimuMode.getStatus(entity, server);
            return { state: status.mode === 'ADVENTURE' && status.adventureActive === true ? 'COMPANION_ACTIVE' : String(status.mode),
                entry_ready: status.companionActive === true, companion_uuid: String(status.companionId || ''),
                locomotion: String(status.locomotion || ''), ground_policy: status.groundPolicy,
                is_flying: status.isFlying === true };
        }
    };
})(typeof global !== 'undefined' ? global : globalThis);
