// priority: 92
// SPDX-License-Identifier: AGPL-3.0-or-later
// Script-owned evidence. Neither the game mod nor camera provider knows Scene IDs.
(function () {
    var records = global.cchatSceneJournalRecords || (global.cchatSceneJournalRecords = {});
    function copy(value) { return JSON.parse(JSON.stringify(value)); }
    function canonical(v) {
        if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
        if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
        return JSON.stringify(v);
    }
    function settled(v) { return ['succeeded', 'failed', 'cancelled'].indexOf(v.status) >= 0 && v.cleanup_status === 'confirmed'; }
    global.createCchatSceneJournal = function (owner) {
        function lost(v, reason) {
            if (settled(v)) return;
            if (v.journal_status !== 'host_lost') v.last_observed_status = v.status;
            v.journal_status = 'host_lost'; v.journal_reason = reason;
            if (['succeeded', 'failed', 'cancelled'].indexOf(v.status) < 0) { v.status = 'cancelled'; v.reason = reason; }
            v.cleanup_status = 'unconfirmed'; if (v.body_cleanup_status !== 'confirmed') v.body_cleanup_status = 'unconfirmed';
        }
        Object.keys(records).forEach(function (id) { if (records[id].host_id !== owner) lost(records[id], 'SCRIPT_RELOAD'); });
        return {
            record: function (snapshot) {
                var id = snapshot.id, previous = records[id];
                if (!id || id.length > 180 || JSON.stringify(snapshot).length > 524288) throw new Error('INVALID_SCENE_JOURNAL_RECORD');
                if (previous) {
                    if (previous.host_id !== owner) throw new Error('SCENE_JOURNAL_OWNER_MISMATCH');
                    ['scene_run_id', 'scene_id', 'asset_id', 'generation', 'source_hash', 'context_id', 'request_id', 'creator_id', 'operator_uuid', 'bindings'].forEach(function (key) {
                        if (canonical(previous[key]) !== canonical(snapshot[key])) throw new Error('SCENE_JOURNAL_IDENTITY_CONFLICT:' + key);
                    });
                } else if (Object.keys(records).length >= 128) {
                    var retired = Object.keys(records).filter(function (key) { return settled(records[key]); })[0];
                    if (!retired) throw new Error('SCENE_JOURNAL_CAPACITY'); delete records[retired];
                }
                var value = copy(snapshot); value.host_id = owner; value.journal_status = 'observed'; records[id] = value;
            },
            list: function (filter) { return Object.keys(records).filter(function (id) { return typeof filter !== 'function' || filter(records[id]); }).map(function (id) { return copy(records[id]); }); },
            stop: function (reason) { Object.keys(records).forEach(function (id) { if (records[id].host_id === owner) lost(records[id], reason); }); }
        };
    };
})();
