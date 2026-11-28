// priority: 100
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional logical cycles above immutable native branch/journey identities.
(function (root) {
    function create(host) {
        var cycles = host.read() || {};
        function action(params, bindings, execution) {
            if (!params.cycle_key) return host.execute(params, bindings, execution);
            var branch = params.type.indexOf('npc_branch_') === 0;
            var actor = branch ? params.master_uuid || bindings && bindings.actor_uuid
                : params.actor_uuid || bindings && bindings.actor_uuid;
            if (!actor) return { success: false, reason: branch ? 'MASTER_UUID_REQUIRED' : 'ACTOR_UUID_REQUIRED' };
            var key = JSON.stringify([branch ? 'branch' : 'transit', actor, params.cycle_key]);
            var current = cycles[key];
            var start = params.type === 'npc_branch_fork' || params.type === 'singleton_transit_begin';
            if (!current && !start) return { success: false, reason: 'PRESENCE_CYCLE_NOT_STARTED' };
            var record = branch ? host.branch(actor, current ? current.branch_session_id : params.branch_session_id) : host.transit(actor);
            var matches = branch || record && record.journey_id === (current ? current.journey_id : params.journey_id);
            var terminal = record && matches && (branch ? record.state === 'MERGED' : record.state === 'DONE' || record.state === 'CANCELLED');
            if (start && (!current || terminal)) {
                var next = branch ? { branch_session_id: params.branch_session_id, branch_uuid: params.branch_uuid }
                    : { journey_id: params.journey_id };
                if (terminal) {
                    var uuid = host.id();
                    next = branch ? { branch_session_id: uuid, branch_uuid: uuid } : { journey_id: uuid };
                }
                // Persist the chosen identity before any native side effect. A
                // failed/partial start retries this identity, including reloads.
                cycles[key] = next;
                try { host.write(cycles); } catch (failure) {
                    if (current) cycles[key] = current; else delete cycles[key];
                    throw failure;
                }
                current = next;
            }
            var resolved = JSON.parse(JSON.stringify(params));
            delete resolved.cycle_key;
            Object.keys(current).forEach(function (field) { resolved[field] = current[field]; });
            var result = host.execute(resolved, bindings, execution);
            return Object.assign({}, result, { cycle_key: params.cycle_key }, current);
        }
        return { action: action };
    }
    root.createCchatPresenceCycles = create;
    if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
})(typeof global !== 'undefined' ? global : globalThis);
