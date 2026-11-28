// priority: 2
// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Topic policy uses the real bounded perception ring and its original event weights.
// It never resets ordinary talkUrge or turns unselected choices into player speech.
(function () {
    let generation = (global._cchatTopicUrgeGeneration || 0) + 1;
    global._cchatTopicUrgeGeneration = generation;

    function value(object, field) {
        return typeof object[field] === 'function' ? object[field]() : object[field];
    }

    function array(list) {
        if (!list) return [];
        if (Array.isArray(list)) return list;
        let result = [];
        let size = typeof list.size === 'function' ? list.size() : list.length;
        for (let i = 0; i < size; i++) result.push(typeof list.get === 'function' ? list.get(i) : list[i]);
        return result;
    }

    /** Replace an actor's view from native fresh observations; repeated scans never add scores. */
    function createLedger() {
        let actors = new Map();
        function observe(actor, observations) {
            let previous = actors.get(actor) || new Map();
            let next = new Map();
            for (let observation of array(observations)) {
                let source = String(value(observation, 'source'));
                let weight = Number(value(observation, 'urgeDelta'));
                let text = String(value(observation, 'text') || '').trim();
                if (['WORLD_EVENT', 'PLAYER_PUBLIC', 'NPC_PUBLIC'].indexOf(source) < 0 ||
                        !text || !Number.isFinite(weight) || weight <= 0) continue;
                let sourceId = String(value(observation, 'sourceId') || '');
                let key = JSON.stringify([source, sourceId, text]);
                let old = previous.get(key);
                let duplicate = next.get(key);
                next.set(key, {
                    key: key, text: text, source: source, sourceId: sourceId,
                    weight: Math.max(weight, duplicate ? duplicate.weight : 0),
                    timestamp: Math.max(Number(value(observation, 'timestampMs')) || 0,
                        duplicate ? duplicate.timestamp : 0),
                    spent: false
                });
            }
            for (let fact of next.values()) {
                let old = previous.get(fact.key);
                fact.spent = !!old && old.spent && old.timestamp >= fact.timestamp;
            }
            actors.set(actor, next);
        }

        /** Shared evidence is one fact, but each actual observer contributes their own interest. */
        function group(ids, threshold) {
            let unique = new Map();
            for (let id of ids) {
                let actorFacts = actors.get(id);
                if (!actorFacts) continue;
                for (let fact of actorFacts.values()) {
                    let shared = unique.get(fact.key);
                    if (!shared) {
                        shared = {key: fact.key, text: fact.text, source: fact.source,
                            sourceId: fact.sourceId, knownTo: [], contributions: []};
                        unique.set(fact.key, shared);
                    }
                    shared.knownTo.push(id);
                    if (!fact.spent) shared.contributions.push({actor: id, weight: fact.weight, timestamp: fact.timestamp});
                }
            }
            let facts = Array.from(unique.values()).filter(fact => fact.knownTo.length > 1 && fact.contributions.length);
            let score = 0;
            for (let fact of facts) for (let contribution of fact.contributions) score += contribution.weight;
            return {participants: ids.slice(), facts: facts, score: score,
                ready: facts.length > 0 && Number.isFinite(threshold) && threshold > 0 && score >= threshold};
        }

        /** Only settle frozen selected facts; new observations keep their topic urge. */
        function consume(snapshot, keys, participants) {
            for (let fact of snapshot.facts) {
                if (keys.indexOf(fact.key) < 0) continue;
                for (let contribution of fact.contributions) {
                    if (participants.indexOf(contribution.actor) < 0) continue;
                    let current = actors.get(contribution.actor);
                    let entry = current && current.get(fact.key);
                    if (entry && entry.timestamp <= contribution.timestamp) entry.spent = true;
                }
            }
        }
        function retain(ids) {
            for (let id of actors.keys()) if (ids.indexOf(id) < 0) actors.delete(id);
        }
        return {observe: observe, group: group, consume: consume, retain: retain, clear: function () { actors.clear(); }};
    }

    /** Policy is script-owned; dependencies are native transport/world adapters, also used by regression tests. */
    function createPolicy(deps) {
        let ledger = createLedger();
        let active = new Map();
        let pending = null;
        let nextRequestAt = 0;
        let epoch = 0;
        function alive(player) { return player && player.isAlive() && !player.isRemoved(); }
        function fits(a, b, policy, cooldowns) {
            let dx = a.entity.getX() - b.entity.getX(), dz = a.entity.getZ() - b.entity.getZ();
            let distance = dx * dx + dz * dz;
            let key = a.uuid < b.uuid ? a.uuid + '#' + b.uuid : b.uuid + '#' + a.uuid;
            return Math.abs(a.entity.getY() - b.entity.getY()) <= 2.5 && distance >= 1.8 * 1.8 &&
                distance <= policy.autonomousMaxDistance * policy.autonomousMaxDistance &&
                deps.visible(a.entity, b.entity) && deps.visible(b.entity, a.entity) &&
                deps.now() - (cooldowns.get(key) || 0) >= policy.autonomousCooldownSeconds * 1000;
        }
        function refresh(candidates) {
            for (let candidate of candidates) ledger.observe(candidate.uuid, deps.observations(candidate.uuid));
        }
        function threshold(candidates, policy) {
            if (Number.isFinite(policy.topicUrgeThreshold) && policy.topicUrgeThreshold > 0) return policy.topicUrgeThreshold;
            let result = 0;
            for (let candidate of candidates) result = Math.max(result, Number(deps.threshold(candidate.uuid)) || 0);
            return result;
        }
        function scan(server, policy, cooldowns) {
            if (deps.current && !deps.current()) return false;
            if (pending || deps.now() < nextRequestAt) return false;
            let views = [], seen = [];
            for (let player of deps.players(server)) {
                if (!alive(player)) continue;
                let candidates = deps.candidates(player, policy.autonomousPlayerMaxDistance);
                refresh(candidates);
                for (let candidate of candidates) if (seen.indexOf(candidate.uuid) < 0) seen.push(candidate.uuid);
                views.push({player: player, candidates: candidates.filter(c => deps.available(c.uuid))});
            }
            ledger.retain(seen);
            for (let view of views) for (let seed of view.candidates) {
                let group = [seed];
                for (let candidate of view.candidates) {
                    if (group.length >= 8) break;
                    if (candidate !== seed && group.every(other => fits(other, candidate, policy, cooldowns))) group.push(candidate);
                }
                if (group.length < 2) continue;
                let ids = group.map(c => c.uuid);
                let snapshot = ledger.group(ids, threshold(group, policy));
                if (!snapshot.ready) continue;
                let request = {epoch: epoch};
                pending = request;
                nextRequestAt = deps.now() + policy.globalAutonomousCooldownSeconds * 1000;
                let input = {candidates: group.map(c => ({id: c.uuid, name: c.name})),
                    facts: snapshot.facts.map(f => ({key: f.key, text: f.text, known_to: f.knownTo})),
                    topic_urge: snapshot.score};
                let accepted = deps.select(view.player, JSON.stringify(input), function (response) {
                    if (pending !== request || epoch !== request.epoch || (deps.current && !deps.current())) return;
                    pending = null;
                    if (!policy.enableAutonomousEncounter || !alive(view.player)) return;
                    try {
                        let selected = JSON.parse(String(value(response, 'json')));
                        if (!selected.start) return;
                        let chosen = group.filter(c => selected.participants.indexOf(c.uuid) >= 0);
                        if (chosen.length < 2 || chosen.length !== selected.participants.length ||
                            chosen.some(c => !deps.available(c.uuid))) return;
                        let nearby = deps.candidates(view.player, policy.autonomousPlayerMaxDistance).map(c => c.uuid);
                        if (chosen.some(c => nearby.indexOf(c.uuid) < 0)) return;
                        for (let i = 0; i < chosen.length; i++) for (let j = i + 1; j < chosen.length; j++)
                            if (!fits(chosen[i], chosen[j], policy, cooldowns)) return;
                        refresh(chosen);
                        let current = ledger.group(selected.participants, threshold(chosen, policy));
                        if (!current.ready || selected.fact_keys.some(key => !current.facts.some(f => f.key === key))) return;
                        let session = deps.start(view.player, selected.participants, selected.topic, value(response, 'billing'),
                            JSON.stringify(input), JSON.stringify(selected));
                        if (session) active.set(String(session), {snapshot: snapshot, keys: selected.fact_keys,
                            participants: selected.participants, consumed: false});
                    } catch (error) { deps.warn(error); }
                });
                if (!accepted && pending === request) pending = null;
                return accepted;
            }
            return false;
        }
        function turn(id) {
            let session = active.get(String(id));
            if (!session || session.consumed) return;
            // Generation/start alone is not a conversation. Settle only after an actual spoken turn.
            ledger.consume(session.snapshot, session.keys, session.participants);
            session.consumed = true;
        }
        function end(id) { active.delete(String(id)); }
        function reset() { epoch++; pending = null; nextRequestAt = 0; active.clear(); ledger.clear(); deps.invalidate(); }
        return {scan: scan, turn: turn, end: end, reset: reset};
    }

    let runtime = null;
    function initialize() {
        if (runtime) return runtime;
        let Api = Java.loadClass('com.owlmaddie.api.NpcTalkTopicApi');
        let Chat = Java.loadClass('com.owlmaddie.chat.ChatDataManager');
        let CChat = typeof CreatureChatEvents !== 'undefined' ? CreatureChatEvents : KubeJSEventHelper;
        Api.invalidateRequests();
        runtime = createPolicy({
            current: function () { return global._cchatTopicUrgeGeneration === generation; },
            now: function () { return Date.now(); },
            players: function (server) { return array(server.getPlayerList().getPlayers()); },
            candidates: function (player, range) { return global.cchatHybridTalk.encounterCandidates(player, range) || []; },
            available: function (id) { return global.cchatHybridTalk.encounterAvailable(id); },
            observations: function (id) { let data = Chat.getServerInstance().entityChatDataMap.get(id); return data ? data.getPerceptionSnapshot() : []; },
            threshold: function (id) { let data = Chat.getServerInstance().entityChatDataMap.get(id); return data ? data.talkUrgeThreshold : 0; },
            visible: function (a, b) {
                if (typeof a.hasLineOfSight === 'function') return a.hasLineOfSight(b);
                return typeof a.canSee === 'function' && a.canSee(b);
            },
            select: function (player, input, callback) { return Api.selectTopic(player, input, callback).isSuccess(); },
            start: function (player, ids, topic, billing, evidence, selection) {
                let result = Api.startSelectedTopic(player, evidence, selection, billing);
                return result.isSuccess() ? result.getPayload() : null;
            },
            invalidate: function () { Api.invalidateRequests(); },
            warn: function (error) { console.warn('[cchat-topic-urge] ' + (error.message || error)); }
        });
        CChat.onScriptedConversationTurn(event => { if (global._cchatTopicUrgeGeneration === generation) runtime.turn(event.sessionId()); });
        CChat.onScriptedConversationEnd(event => { if (global._cchatTopicUrgeGeneration === generation) runtime.end(event.sessionId()); });
        CChat.onScriptedConversationInterrupt(event => { if (global._cchatTopicUrgeGeneration === generation) runtime.end(event.sessionId()); });
        return runtime;
    }
    global.cchatTopicUrge = {createLedger: createLedger, createPolicy: createPolicy,
        scan: function (server, policy, cooldowns) { return initialize().scan(server, policy, cooldowns); }};
    if (typeof ServerEvents !== 'undefined') {
        ServerEvents.loaded(() => { if (runtime && global._cchatTopicUrgeGeneration === generation) runtime.reset(); });
        if (typeof ServerEvents.unloaded === 'function') ServerEvents.unloaded(() => {
            if (runtime && global._cchatTopicUrgeGeneration === generation) runtime.reset();
        });
    }
})();
