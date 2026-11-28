// priority: 94
// SPDX-License-Identifier: AGPL-3.0-or-later
(function(root){
    root.createCchatStoryTaskControl=function(host){
        var leases=host.leases||{};
        function owner(uuid){return leases[uuid]||'';}
        function check(bindings,run,requireBody){Object.keys(bindings).forEach(function(slot){var b=bindings[slot];if(owner(b.uuid)&&owner(b.uuid)!==run)throw Error('STORY_TASK_OWNER_CONFLICT:'+slot);if(host.foreign(b.uuid,run))throw Error('STORY_TASK_FOREIGN_SCENE:'+slot);if(requireBody!==false&&!host.entity(b))throw Error('STORY_TASK_ENTITY_UNAVAILABLE:'+slot);});}
        return {owner:owner,
            enter:function(bindings,run){check(bindings,run);Object.keys(bindings).forEach(function(slot){leases[bindings[slot].uuid]=run;});return {status:'succeeded'};},
            exit:function(bindings,run){check(bindings,run,false);Object.keys(bindings).forEach(function(slot){if(owner(bindings[slot].uuid)===run)delete leases[bindings[slot].uuid];});return {status:'succeeded'};},
            finish:function(run){Object.keys(leases).forEach(function(uuid){if(leases[uuid]===run)delete leases[uuid];});},
            clear:function(bindings,run){
                check(bindings,run);
                var receipts=[];
                Object.keys(bindings).forEach(function(slot){
                    var b=bindings[slot],entity=host.entity(b);
                    // Cancel through the original runner; never remove its tags/goals directly.
                    host.runs().filter(function(r){return (r.actor_uuid===b.uuid||r.target_uuid===b.uuid)&&['running','paused'].indexOf(r.status)>=0;}).forEach(function(r){
                        if(r.scene_run_id)throw Error('STORY_TASK_FOREIGN_SCENE:'+slot);
                        host.cancel(r.id,'STORY_TASK_CLEAR');
                        var done=host.get(r.id);if(!done||['running','paused'].indexOf(done.status)>=0||String(done.reason).indexOf('CLEANUP_FAILED')===0)throw Error('STORY_TASK_CLEANUP_UNCONFIRMED:'+r.id);
                        receipts.push(r.id);
                    });
                    host.clearLegacy(entity,run);
                    var conflict=host.conflict(b.uuid,run);if(conflict)throw Error('STORY_TASK_REMAINING:'+slot+':'+conflict);
                });return {status:'succeeded',cancelled_runs:receipts};
            }
        };
    };
})(typeof global!=='undefined'?global:globalThis);
