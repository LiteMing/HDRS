// priority: 111
// SPDX-License-Identifier: AGPL-3.0-or-later
// Trusted mod adapters own native details; the runner owns their lifetime.
(function(root){
    var adapters={};
    function validate(id,adapter){
        if(!/^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(id)||!adapter||
            ['available','start','status','stop'].some(function(key){return typeof adapter[key]!=='function';}))
            throw Error('EXTERNAL_GOAL_ADAPTER_INVALID:'+id);
    }
    root.registerCchatExternalGoalAdapter=function(id,adapter){validate(id,adapter);adapters[id]=adapter;};
    root.createCchatExternalGoals=function(contextId){
        var local=Object.assign({},adapters),leases=[];
        function find(actor,handle,execution){
            var record=leases.filter(function(row){return row.handle===handle;})[0];
            if(!record||record.actor!==actor||execution&&record.execution!==execution)throw Error('EXTERNAL_GOAL_NOT_OWNED');
            return record;
        }
        function stop(record){
            if(record.adapter.stop(record.actor,record.handle)!==true)throw Error('EXTERNAL_GOAL_CLEANUP_UNCONFIRMED:'+record.id);
            leases.splice(leases.indexOf(record),1);
        }
        return {
            register:function(id,adapter){validate(id,adapter);local[id]=adapter;},
            available:function(id,actor){return !!local[id]&&local[id].available(actor)===true;},
            start:function(id,actor,execution,params){
                var adapter=local[id];
                if(!adapter||adapter.available(actor)!==true)throw Error('EXTERNAL_GOAL_UNAVAILABLE:'+id);
                if(!actor||!execution)throw Error('EXTERNAL_GOAL_OWNER_REQUIRED');
                if(leases.some(function(row){return row.actor===actor&&row.id===id;}))throw Error('EXTERNAL_GOAL_ALREADY_OWNED:'+id);
                var owner=contextId+':'+execution,handle=adapter.start(actor,owner,params||{});
                if(!handle||typeof handle!=='object')throw Error('EXTERNAL_GOAL_START_REJECTED:'+id);
                handle.owner=owner;
                leases.push({id:id,actor:actor,execution:execution,adapter:adapter,handle:handle});
                return handle;
            },
            status:function(actor,handle,execution){var record=find(actor,handle,execution);return record.adapter.status(actor,handle);},
            stop:function(actor,handle,execution){stop(find(actor,handle,execution));return true;},
            releaseExecution:function(execution){
                var errors=[];
                leases.slice().filter(function(row){return row.execution===execution;}).forEach(function(row){try{stop(row);}catch(error){errors.push(String(error.message||error));}});
                if(errors.length)throw Error(errors.join(';'));
            },
            dispose:function(){var errors=[];leases.slice().forEach(function(row){try{stop(row);}catch(error){errors.push(String(error.message||error));}});if(errors.length)throw Error(errors.join(';'));},
            active:function(){return leases.map(function(row){return {id:row.id,actor_uuid:row.actor,execution_id:row.execution,owner:row.handle.owner};});}
        };
    };
})(typeof global!=='undefined'?global:globalThis);
