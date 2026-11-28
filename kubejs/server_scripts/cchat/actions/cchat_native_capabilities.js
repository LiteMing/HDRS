// priority: 96
// SPDX-License-Identifier: AGPL-3.0-or-later
// Only trusted scheduler hooks assign owners. Node parameters never contain an owner.
(function(root){
    root.createCchatNativeCapabilities=function(host){
        var entries={};
        function entry(id){if(!entries[id])throw Error('NATIVE_OWNER_ENDED');return entries[id];}
        function ready(){if(!host.available())throw Error('NATIVE_CAPABILITY_API_V1_REQUIRED');}
        function capabilities(){
            if(!host.available())return [];
            return host.capabilities ? host.capabilities().slice() : ['autonomous_dialogue'];
        }
        return {
            available:function(){return host.available();},
            capabilities:capabilities,
            supports:function(capability){return capabilities().indexOf(capability)>=0;},
            open:function(kind,id,parent){
                if(!host.available())return;
                if(entries[id])throw Error('NATIVE_RUN_ID_REUSED');
                var source=parent?entry(parent):null;
                if(source && (['scene','fsm'].indexOf(kind)<0 || ['scene','story','fsm'].indexOf(source.kind)<0))throw Error('NATIVE_OWNER_PARENT_INVALID');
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
                if(!uuid || capabilities().indexOf(action.capability)<0)throw Error('NATIVE_CAPABILITY_UNSUPPORTED:'+action.capability);
                if(action.type==='native_capability_pause')host.pause(current.owner,uuid,[action.capability]);
                else if(action.type==='native_capability_release')host.release(current.owner,uuid,[action.capability]);
                else throw Error('NATIVE_ACTION_INVALID');
                return {success:true,reason:'NATIVE_CAPABILITY_CONFIRMED',coverage:host.coverage?host.coverage(uuid):null};
            },
            capture:function(id,uuid){
                ready();var state=host.capture(entry(id).owner,uuid);
                // Descendants share the native root owner but checkpoints belong
                // to their capturing run, including after that run has closed.
                state.capture_run_id=id;return state;
            },
            restore:function(id,uuid,state,active){
                ready();
                var current=entries[id];
                if(!state || typeof state.owner!=='string' || (state.capture_run_id!==undefined
                    ? state.capture_run_id!==id
                    : state.owner.slice(-(id.length+1))!==':'+id && (!current || current.owner!==state.owner))
                    || current && current.owner!==state.owner)throw Error('NATIVE_SNAPSHOT_OWNER_MISMATCH');
                if(active && (!current || current.owner!==state.owner))throw Error('NATIVE_OWNER_ENDED');
                // Run identity belongs to the script checkpoint envelope. Java
                // validates its native snapshot with an exact key whitelist.
                var nativeState=JSON.parse(JSON.stringify(state));
                delete nativeState.capture_run_id;
                return host.restore(state.owner,uuid,nativeState,!!active && !!current);
            },
            dispose:function(){var errors=[];Object.keys(entries).forEach(function(id){if(!entries[id] || !entries[id].root)return;try{this.close(id);}catch(error){errors.push(String(error.message||error));}},this);if(errors.length)throw Error('NATIVE_CLEANUP_FAILED:'+errors.join(';'));}
        };
    };
})(typeof global!=='undefined'?global:globalThis);
