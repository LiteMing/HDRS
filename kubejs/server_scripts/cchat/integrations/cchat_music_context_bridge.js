// priority: 105
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional MBM API v1 adapter. Only explicit FSM music_context data activates it.
(function () {
    var detectedApi = null;
    if (typeof Java !== 'undefined') {
        try {
            var candidate = Java.loadClass('nonamecrackers2.mobbattlemusic.api.MusicContextApi');
            if (candidate.getApiVersion() === 1) detectedApi = candidate;
        } catch (ignored) {}
    }
    global.createCchatMusicContextBridge = function (host, suppliedApi) {
        var api = suppliedApi === undefined ? detectedApi : suppliedApi, leases = {};
        function id(entity) { return String(entity.getUUID ? entity.getUUID() : entity.getUuid ? entity.getUuid() : entity.uuid); }
        function dimension(entity) { return String(entity.level.dimension); }
        function release(runId) {
            var lease=leases[runId]; if (!lease) return;
            delete leases[runId];
            Object.keys(lease.players).forEach(function (key) {
                try { if (api) api.removeForPlayer(lease.players[key],lease.source); } catch (ignored) {}
            });
        }
        function update(runId, bindings, value) {
            if (!api || !value || value.enabled === false) { release(runId); return {status:api?'inactive':'unavailable'}; }
            var config=global.CchatFsmContract.musicContext(value), actor=host.entity(bindings.actor_uuid);
            if (!actor || !actor.isAlive()) { release(runId); return {status:'actor_unavailable'}; }
            var previous=leases[runId], fingerprint=JSON.stringify(config), dim=dimension(actor), now=host.now();
            if (previous && previous.fingerprint===fingerprint && previous.dimension===dim && now-previous.refreshed < config.refresh_ticks) return {status:'active',recipients:Object.keys(previous.players).length};
            var source=previous ? previous.source : 'cchat:run/'+String(runId).toLowerCase().replace(/[^a-z0-9_./-]/g,'_');
            var lease={source:source,players:{},fingerprint:fingerprint,dimension:dim,refreshed:now}, candidates=[];
            if (config.audience==='observer') {
                var observer=bindings.observer_uuid && host.entity(bindings.observer_uuid); if (observer) candidates.push(observer);
            } else { for (var player of actor.level.players) candidates.push(player); }
            candidates.forEach(function (player) {
                if (!player.isAlive() || String(player.type)!=='minecraft:player' || dimension(player)!==dim) return;
                var key=id(player), radius=previous && previous.players[key] ? config.exit_radius : config.radius;
                if (actor.distanceToSqr(player) > radius*radius) return;
                try {
                    if (api.updateForPlayer(player,source,config.ambient_query,config.combat_query,config.rank,config.ttl_ticks*50,config.fade_ms,config.switch_on_change)) lease.players[key]=player;
                } catch (ignored) {}
            });
            if (previous) Object.keys(previous.players).forEach(function (key) {
                if (!lease.players[key]) { try { api.removeForPlayer(previous.players[key],source); } catch (ignored) {} }
            });
            leases[runId]=lease;
            return {status:'active',recipients:Object.keys(lease.players).length};
        }
        return {update:update,release:release,dispose:function(){Object.keys(leases).forEach(release);}};
    };
})();
