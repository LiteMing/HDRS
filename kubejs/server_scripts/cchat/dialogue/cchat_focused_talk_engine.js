// priority: 95
// SPDX-License-Identifier: AGPL-3.0-or-later
// Engine transport only. Native sessions own planning, accepted input and billing.
(function (root) {
    root.createCchatFocusedTalkEngine = function (host) {
        var api = host.api;
        function available() {
            // NativeJavaClass throws on missing static methods in older installed JARs.
            try { return ['startTopicConversationForPlayers', 'getScriptedConversation', 'getScriptedConversationEvidence',
                'closeScriptedConversationTopic', 'cancelScriptedConversation'].every(function (key) { return typeof api[key] === 'function'; }); }
            catch (missingApi) { return false; }
        }
        function array(value) {
            var result = [];
            // Installed Rhino marks NativeJavaList as an array, but its slice() is unimplemented.
            if (typeof value.iterator === 'function') {
                var iterator = value.iterator();
                while (iterator.hasNext()) result.push(iterator.next());
            } else for (var i = 0; i < value.length; i++) result.push(value[i]);
            return result;
        }
        function state(id) {
            var result = api.getScriptedConversation(host.uuid(id));
            if (!result.isSuccess()) throw new Error('FOCUSED_SESSION_UNAVAILABLE:' + String(result.getMessage()));
            var value = result.getPayload();
            return { session_id: String(id), running: !!value.running(), reason: String(value.endReason()),
                waiting_for_reply: !!value.waitingForReply(), playback_revision: Number(value.playbackRevision()) };
        }
        function evidence(id) {
            function timestamp(entry, key) {
                try { return typeof entry[key] === 'function' ? Number(entry[key]()) : null; }
                catch (legacyRecord) { return null; }
            }
            return array(api.getScriptedConversationEvidence(host.uuid(id))).map(function (entry) {
                return { index: Number(entry.index()), kind: String(entry.kind()), speaker_id: String(entry.speakerId()),
                    speaker_name: String(entry.speakerName()), text: String(entry.text()), known_to: array(entry.knownTo()).map(String),
                    recorded_at_ms: timestamp(entry, 'recordedAtMs'), game_tick: timestamp(entry, 'gameTick') };
            });
        }
        return {
            available: available,
            start: function (bindings, params) {
                if (!available()) throw new Error('FOCUSED_CONVERSATION_API_UNAVAILABLE');
                var frozen = bindings.focused_player_uuids == null ? null : array(bindings.focused_player_uuids);
                // The authored viewer order selects the anchor, never an operator/nearest-player substitute.
                var observerId = frozen ? frozen[0] : bindings.observer_uuid;
                var observer = observerId && host.entity(observerId), npc = host.entity(bindings.actor_uuid);
                if (!observer || String(observer.type) !== 'minecraft:player') throw new Error('FOCUSED_PLAYER_BINDING_REQUIRED');
                if (!npc || String(npc.type) === 'minecraft:player') throw new Error('FOCUSED_NPC_BINDING_REQUIRED');
                var players = params.reply_audience === 'PUBLIC' ? [] : params.reply_audience === 'PLAYERS'
                    ? params.reply_players.slice() : frozen ? frozen.slice() : [String(observerId)];
                if (frozen && params.reply_audience === 'PLAYERS' && players.some(function (id) { return frozen.indexOf(id) < 0; }))
                    throw new Error('FOCUSED_PLAYER_NOT_BOUND');
                var defaults = host.defaults();
                var result = api.startTopicConversationForPlayers(observer, host.list([bindings.actor_uuid]), host.list(players),
                    params.topic || '', params.director || '', params.max_turns == null ? defaults.maxTurns() : params.max_turns,
                    params.min_interval_ms == null ? defaults.minIntervalMs() : params.min_interval_ms, true,
                    params.reply_window_ms == null ? defaults.replyWindowMs() : params.reply_window_ms);
                if (!result.isSuccess()) throw new Error('FOCUSED_START_REJECTED:' + String(result.getMessage()));
                return String(result.getPayload());
            },
            state: state, evidence: evidence,
            receipt: function (id) {
                var value = state(id);
                value.completed = !value.running && ['script_complete', 'topic_closed'].indexOf(value.reason) >= 0;
                value.evidence = evidence(id);
                value.player_input_count = value.evidence.filter(function (entry) { return entry.kind === 'player_input' || entry.kind === 'whisper'; }).length;
                return value;
            },
            close: function (id) {
                var result = api.closeScriptedConversationTopic(host.uuid(id));
                if (!result.isSuccess()) throw new Error('FOCUSED_CLOSE_REJECTED:' + String(result.getMessage()));
            },
            cancel: function (id) {
                if (state(id).running) {
                    var result = api.cancelScriptedConversation(host.uuid(id));
                    if (!result.isSuccess()) throw new Error('FOCUSED_CANCEL_REJECTED:' + String(result.getMessage()));
                }
                var receipt = this.receipt(id);
                if (receipt.running) throw new Error('FOCUSED_CANCEL_UNCONFIRMED');
                return receipt;
            }
        };
    };
})(typeof global !== 'undefined' ? global : globalThis);
