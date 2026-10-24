// priority: 96
// SPDX-License-Identifier: AGPL-3.0-or-later
// Only trusted scheduler hooks assign owners. Node parameters never contain an owner.
(function(root){
    root.createCchatNativeCapabilities=function(host){
        var entries={};
        function entry(id){if(!entries[id])throw Error('NATIVE_OWNER_ENDED');return entries[id];}
        function ready(){if(!host.available())throw Error('NATIVE_CAPABILITY_API_V1_REQUIRED');}
        return {
            available:function(){return host.available();},
            open:function(kind,id,parent){
                if(!host.available())return;
                if(entries[id])throw Error('NATIVE_RUN_ID_REUSED');
                var source=parent?entry(parent):null;
                if(source && (kind==='scene' && source.kind!=='story' || kind==='fsm' && ['scene','story'].indexOf(source.kind)<0))throw Error('NATIVE_OWNER_PARENT_INVALID');
                var owner=source?source.owner:host.contextId+':'+kind+':'+id;
                if(!source && host.available())host.open(owner);
                entries[id]={kind:kind,owner:owner,root:!source};
            },
            close:function(id){
                var current=entries[id];if(!current)return 'confirmed';
                if(current.root){
                    ready();host.close(current.owner);
                    Object.keys(entries).forEach(function(key){if(entries[key].owner===current.owner)delete entries[key];});
                }else delete entries[id];
                return 'confirmed';
            },
            apply:function(id,uuid,action){
                ready();var current=entry(id);
                if(!uuid || action.capability!=='autonomous_dialogue')throw Error('NATIVE_CAPABILITY_INVALID');
                if(action.type==='native_capability_pause')host.pause(current.owner,uuid,[action.capability]);
                else if(action.type==='native_capability_release')host.release(current.owner,uuid,[action.capability]);
                else throw Error('NATIVE_ACTION_INVALID');
                return {success:true,reason:'NATIVE_CAPABILITY_CONFIRMED'};
            },
            capture:function(id,uuid){ready();return host.capture(entry(id).owner,uuid);},
            restore:function(id,uuid,state,active){
                ready();
                if(!state || typeof state.owner!=='string' || state.owner.slice(-(id.length+1))!==':'+id)throw Error('NATIVE_SNAPSHOT_OWNER_MISMATCH');
                var current=entries[id];
                if(active && (!current || current.owner!==state.owner))throw Error('NATIVE_OWNER_ENDED');
                return host.restore(state.owner,uuid,state,!!active && !!current);
            },
            dispose:function(){var errors=[];Object.keys(entries).forEach(function(id){if(!entries[id] || !entries[id].root)return;try{this.close(id);}catch(error){errors.push(String(error.message||error));}},this);if(errors.length)throw Error('NATIVE_CLEANUP_FAILED:'+errors.join(';'));}
        };
    };
})(typeof global!=='undefined'?global:globalThis);
