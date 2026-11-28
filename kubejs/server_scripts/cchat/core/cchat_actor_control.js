// priority: 109
// SPDX-License-Identifier: AGPL-3.0-or-later
// Extension points only. Providers own their state; this registry owns no bodies.
(function (root) {
    function create() {
        var providers = {};
        function selected(entity) { return Object.keys(providers).map(function (id) { return providers[id]; }).filter(function (p) { return p.supports(entity); }); }
        function each(entity, method, args) {
            var results = [];
            selected(entity).forEach(function (p) { if (p[method]) results.push({id:p.id,value:p[method].apply(p,[entity].concat(args || []))}); });
            return results;
        }
        return {
            register: function (id, provider) {
                if (!/^[a-z][a-z0-9_]*$/.test(id) || !provider || typeof provider.supports !== 'function' || providers[id]) throw Error('ACTOR_CONTROL_REGISTRATION_INVALID:' + id);
                providers[id] = Object.assign({},provider,{id:id});
            },
            admission: function (entity, request) {
                var result = {reason:'',allow_combat:false};
                each(entity,'admission',[request]).forEach(function (row) {
                    var value=row.value || {};
                    if (!result.reason && value.reason) result.reason=String(value.reason);
                    if (value.allow_combat === true) result.allow_combat=true;
                });
                return result;
            },
            claim: function (entity, request) { each(entity,'claim',[request]); },
            clear: function (entity, reason, owner) {
                var errors=[];
                selected(entity).forEach(function(p){
                    if (!p.clear) return;
                    try { var result=p.clear(entity,reason,owner); if(result && result.success===false)throw Error(result.reason || 'CLEANUP_UNCONFIRMED'); }
                    catch(error){errors.push(p.id+':'+String(error.message || error));}
                });
                if(errors.length)throw Error('ACTOR_CONTROL_CLEANUP_FAILED:'+errors.join(';'));
            },
            inspect: function (entity) { return each(entity,'inspect').filter(function (r) { return !!r.value; }); },
            releaseGraphs: function (entity, ids) { each(entity,'releaseGraphs',[ids]); },
            handoff: function (entity, name, server) {
                var matches=selected(entity).filter(function(p){return p.handoffs && typeof p.handoffs[name] === 'function';});
                if (matches.length !== 1) throw Error('ACTOR_HANDOFF_UNAVAILABLE:' + name);
                return matches[0].handoffs[name](entity,server);
            },
            supportsHandoff: function (entity,name) { return selected(entity).filter(function(p){return p.handoffs && typeof p.handoffs[name] === 'function';}).length === 1; },
            controller: function () {
                var controllers=Object.keys(providers).map(function(id){return providers[id].controller && providers[id].controller();}).filter(Boolean);
                if (controllers.length>1) throw Error('ROUTINE_CONTROLLER_AMBIGUOUS');
                return controllers[0] || null;
            }
        };
    }
    root.createCchatActorControl=create;
    root.cchatActorControl=create();
})(typeof global !== 'undefined' ? global : globalThis);
