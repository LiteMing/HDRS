// priority: 105
// SPDX-License-Identifier: AGPL-3.0-or-later
// Plans only local posture, waiting-lock and hand-transaction transitions.
(function (root) {
    function createCchatPreconditionReconciler(deps) {
        deps = deps || {};
        if (typeof deps.observeActorFacts !== 'function') throw new Error('ACTOR_FACT_OBSERVER_REQUIRED');

        function actionId(action) {
            return typeof action === 'string' ? action.toLowerCase()
                : String(action && (action.type || action.action_id || action.id) || '').toLowerCase();
        }

        function requirements(action) {
            if (root.CchatCapabilityContract && typeof root.CchatCapabilityContract.preconditions === 'function')
                return root.CchatCapabilityContract.preconditions(action);
            return { action_id: actionId(action), movement: false, standing: false,
                waiting_free: false, empty_hand: false, seat_compatible: false };
        }

        function failure(reason, facts, transitions, detail, plan, receipts) {
            return { success: false, reason: reason, facts: facts, transitions: transitions || [],
                detail: detail || '', plan: plan || [], receipts: receipts || [] };
        }

        function makeState(facts) {
            var transaction = facts.main_hand_transaction || null;
            var restoreRecord = transaction && transaction.original_stashed;
            var restoreItemId = restoreRecord && Number(restoreRecord.count || 0) > 0
                ? String(restoreRecord.itemId || restoreRecord.item_id || '') : '';
            var seat = facts.seat || {}, lease = seat.lease || {};
            return {
                posture: String(facts.posture || 'standing'),
                waiting_locked: facts.waiting_locked === true || facts.locomotion === 'waiting_locked',
                seat_waiting_owned: !!(facts.seat && facts.seat.lease && facts.seat.lease.waiting_added),
                seat_owner: String(lease.owner || seat.owner || ''),
                seat_token: String(lease.token || seat.token || ''),
                seat_uuid: String(lease.seat_uuid || seat.seat_uuid || ''),
                main_hand: String(facts.main_hand || 'empty'),
                main_hand_item_id: String(facts.main_hand_item_id || ''),
                tx_id: transaction && String(transaction.tx_id || '') || '',
                tx_owner: transaction && String(transaction.owner || '') || '',
                tx_fingerprint: transaction && String(transaction.leased_fingerprint || '') || '',
                rollback_hand: restoreItemId ? 'occupied_unmanaged' : 'empty',
                rollback_item_id: restoreItemId
            };
        }

        function stateKey(state) {
            return [state.posture, state.waiting_locked ? '1' : '0', state.main_hand,
                state.seat_owner, state.seat_token, state.seat_uuid, state.seat_waiting_owned ? '1' : '0',
                state.main_hand_item_id, state.tx_id, state.tx_owner, state.tx_fingerprint,
                state.rollback_hand, state.rollback_item_id].join('|');
        }

        function goalSatisfied(state, req, handoffLease) {
            if (req.standing && state.posture !== 'standing') return false;
            if (req.seat_compatible && state.posture === 'mounted_external') return false;
            if (req.waiting_free && state.waiting_locked) return false;
            if (req.empty_hand && state.main_hand !== 'empty') return false;
            if (handoffLease && state.main_hand === 'transaction_leased') return false;
            return true;
        }

        function nextState(state, effects) {
            var next = {
                posture: state.posture,
                waiting_locked: state.waiting_locked,
                seat_waiting_owned: state.seat_waiting_owned,
                seat_owner: state.seat_owner,
                seat_token: state.seat_token,
                seat_uuid: state.seat_uuid,
                main_hand: state.main_hand,
                main_hand_item_id: state.main_hand_item_id,
                tx_id: state.tx_id,
                tx_owner: state.tx_owner,
                tx_fingerprint: state.tx_fingerprint,
                rollback_hand: state.rollback_hand,
                rollback_item_id: state.rollback_item_id
            };
            Object.keys(effects).forEach(function (key) { next[key] = effects[key]; });
            return next;
        }

        function heuristic(state, req, handoffLease) {
            return goalSatisfied(state, req, handoffLease) ? 0 : 1;
        }

        function availableActions(state, req, handoffLease) {
            var actions = [];
            if (req.waiting_free && state.waiting_locked && !state.seat_waiting_owned) {
                actions.push({ id: 'release_waiting', cost: 1, priority: 30,
                    preconditions: { waiting_locked: true, seat_waiting_owned: false },
                    effects: { waiting_locked: false } });
            }
            if (state.main_hand === 'transaction_leased' && (req.empty_hand || handoffLease)) {
                actions.push({ id: 'rollback_hand_transaction', cost: 1, priority: 20,
                    preconditions: { main_hand: 'transaction_leased' },
                    effects: { main_hand: state.rollback_hand, main_hand_item_id: state.rollback_item_id,
                        tx_id: '', tx_owner: '', tx_fingerprint: '', rollback_hand: 'empty', rollback_item_id: '' } });
            }
            if (req.standing && state.posture === 'sitting_owned') {
                actions.push({ id: 'release_seat', cost: 1, priority: 10,
                    preconditions: { posture: 'sitting_owned' }, effects: {
                        posture: 'standing', seat_waiting_owned: false, seat_owner: '', seat_token: '', seat_uuid: ''
                    } });
                if (state.seat_waiting_owned) actions[actions.length - 1].effects.waiting_locked = false;
            }
            return actions;
        }

        function matchesPreconditions(state, preconditions) {
            return Object.keys(preconditions).every(function (key) { return state[key] === preconditions[key]; });
        }

        function compareNodes(left, right) {
            var leftScore = left.cost + left.heuristic;
            var rightScore = right.cost + right.heuristic;
            if (leftScore !== rightScore) return leftScore - rightScore;
            if (left.priorityScore !== right.priorityScore) return right.priorityScore - left.priorityScore;
            return left.sequence - right.sequence;
        }

        function buildPlan(facts, req, handoffLease) {
            var initial = makeState(facts), frontier = [{ state: initial, cost: 0,
                priorityScore: 0, heuristic: heuristic(initial, req, handoffLease),
                steps: [], sequence: 0 }];
            var visited = {}, sequence = 0, expanded = 0;
            visited[stateKey(initial)] = { cost: 0, priorityScore: 0 };

            while (frontier.length && expanded < 64) {
                frontier.sort(compareNodes);
                var current = frontier.shift();
                if (goalSatisfied(current.state, req, handoffLease))
                    return { success: true, reason: 'PLAN_FOUND', plan: current.steps, expanded: expanded };
                expanded++;

                availableActions(current.state, req, handoffLease).forEach(function (action) {
                    if (!matchesPreconditions(current.state, action.preconditions)) return;
                    var projected = nextState(current.state, action.effects);
                    var cost = current.cost + action.cost;
                    var priorityScore = current.priorityScore + action.priority;
                    var key = stateKey(projected), prior = visited[key];
                    if (prior && (prior.cost < cost || prior.cost === cost && prior.priorityScore >= priorityScore)) return;
                    visited[key] = { cost: cost, priorityScore: priorityScore };
                    var step = { action: action.id, cost: action.cost, priority: action.priority,
                        preconditions: action.preconditions, effects: action.effects,
                        before: current.state, after: projected };
                    frontier.push({ state: projected, cost: cost, priorityScore: priorityScore,
                        heuristic: heuristic(projected, req, handoffLease),
                        steps: current.steps.concat([step]), sequence: ++sequence });
                });
            }
            return { success: false, reason: expanded >= 64 ? 'PRECONDITION_PLAN_LIMIT' : 'PRECONDITION_GOAL_UNREACHABLE',
                plan: [], expanded: expanded };
        }

        function handoffLeaseFor(facts, req, options) {
            var transaction = facts.main_hand_transaction;
            return (options.handoff === 'jev' || options.handoff === 'runtime')
                && (req.movement || req.seat_compatible || req.standing)
                && transaction && String(transaction.owner || '').indexOf('feed:') === 0;
        }

        function validateAdmission(facts, req, handoffLease, options) {
            if ((req.standing || req.seat_compatible) && facts.posture === 'mounted_external')
                return 'EXTERNAL_VEHICLE_OCCUPIED';
            if (req.waiting_free && makeState(facts).waiting_locked &&
                    !(facts.posture === 'sitting_owned' && facts.seat && facts.seat.lease && facts.seat.lease.waiting_added)
                    && typeof deps.releaseWaiting !== 'function') return 'WAITING_LOCK_RECONCILER_UNAVAILABLE';
            if ((req.empty_hand || handoffLease) && facts.main_hand === 'transaction_leased') {
                var transaction = facts.main_hand_transaction;
                if (!deps.rollbackHand) return 'HAND_TRANSACTION_RECONCILER_UNAVAILABLE';
                if (!handoffLease && transaction && transaction.owner && options.owner &&
                        String(transaction.owner) !== String(options.owner)) return 'HAND_TRANSACTION_OWNER_CONFLICT';
            }
            if (req.empty_hand && facts.main_hand === 'occupied_unmanaged') return 'MAIN_HAND_OCCUPIED';
            if (req.standing && facts.posture === 'sitting_owned') {
                var lease = facts.seat && facts.seat.lease;
                var owner = lease && lease.owner ? String(lease.owner) : '';
                if (options.owner && owner && owner !== String(options.owner) && options.handoff !== 'jev')
                    return 'SEAT_OWNER_CONFLICT';
                if (!deps.releaseSeat) return 'SEAT_RECONCILER_UNAVAILABLE';
            }
            return '';
        }

        function explainUnreachable(facts, req, handoffLease) {
            var state = makeState(facts);
            if (req.waiting_free && state.waiting_locked && state.seat_waiting_owned && !req.standing)
                return 'WAITING_LOCK_CONFLICT';
            if (req.empty_hand && (state.main_hand === 'occupied_unmanaged'
                    || state.main_hand === 'transaction_leased' && state.rollback_hand !== 'empty'))
                return 'MAIN_HAND_OCCUPIED';
            if (req.standing && state.posture === 'mounted_external') return 'EXTERNAL_VEHICLE_OCCUPIED';
            return handoffLease ? 'HAND_TRANSACTION_ROLLBACK_UNCONFIRMED' : 'PRECONDITION_GOAL_UNREACHABLE';
        }

        function makeReceipt(step, before, after, outcome, confirmed) {
            return { action: step.action, accepted: !!(outcome && outcome.success === true),
                confirmed: confirmed, reason: outcome && outcome.reason || (confirmed ? 'EFFECT_CONFIRMED' : 'EFFECT_UNCONFIRMED'),
                tx_id: outcome && outcome.tx_id || null, owner: outcome && outcome.owner || null,
                before: before, after: after };
        }

        function executeStep(actorUuid, step, facts, options) {
            if (step.action === 'release_waiting') return deps.releaseWaiting(actorUuid, facts, options);
            if (step.action === 'rollback_hand_transaction')
                return deps.rollbackHand(actorUuid, facts.main_hand_transaction, options);
            if (step.action === 'release_seat')
                return deps.releaseSeat(actorUuid, facts.seat && facts.seat.lease, options);
            return { success: false, reason: 'UNKNOWN_PLAN_ACTION' };
        }

        function plan(actorFacts, action, options) {
            options = options || {};
            var req = requirements(action);
            if (!actorFacts || actorFacts.unavailable) return { success: false, reason: 'ENTITY_UNAVAILABLE', plan: [], requirements: req };
            var handoffLease = handoffLeaseFor(actorFacts, req, options);
            var admissionError = validateAdmission(actorFacts, req, handoffLease, options);
            if (admissionError) return { success: false, reason: admissionError, plan: [], requirements: req };
            var result = buildPlan(actorFacts, req, handoffLease);
            if (!result.success && result.reason === 'PRECONDITION_GOAL_UNREACHABLE')
                result.reason = explainUnreachable(actorFacts, req, handoffLease);
            result.requirements = req;
            return result;
        }

        function reconcile(actorUuid, action, options) {
            options = options || {};
            var req = requirements(action), actorId = String(actorUuid);
            var facts = deps.observeActorFacts(actorId);
            if (!facts || facts.unavailable) return failure('ENTITY_UNAVAILABLE', facts);
            var planned = plan(facts, action, options);
            if (!planned.success) return failure(planned.reason, facts, [], planned.detail, planned.plan, []);
            var transitions = [], receipts = [];

            for (var i = 0; i < planned.plan.length; i++) {
                var step = planned.plan[i], beforeFacts = deps.observeActorFacts(actorId);
                if (!beforeFacts || beforeFacts.unavailable) {
                    return failure('ENTITY_UNAVAILABLE', beforeFacts, transitions, '', planned.plan, receipts);
                }
                var beforeState = makeState(beforeFacts);
                if (stateKey(beforeState) !== stateKey(step.before))
                    return failure('PRECONDITION_PLAN_STATE_CHANGED', beforeFacts, transitions, '', planned.plan, receipts);

                var outcome;
                try { outcome = executeStep(actorId, step, beforeFacts, options); }
                catch (error) { outcome = { success: false, reason: String(error.message || error), detail: String(error) }; }
                var afterFacts = deps.observeActorFacts(actorId);
                if (!afterFacts || afterFacts.unavailable) {
                    var unavailableReceipt = makeReceipt(step, beforeState, null, outcome, false);
                    receipts.push(unavailableReceipt);
                    return failure('ENTITY_UNAVAILABLE', afterFacts, transitions, '', planned.plan, receipts);
                }
                var afterState = makeState(afterFacts);
                var confirmed = !!(outcome && outcome.success === true)
                    && stateKey(afterState) === stateKey(step.after);
                var receipt = makeReceipt(step, beforeState, afterState, outcome, confirmed);
                receipts.push(receipt);
                if (!outcome || outcome.success !== true)
                    return failure(outcome && outcome.reason || 'PRECONDITION_TRANSITION_FAILED', afterFacts,
                        transitions, outcome && outcome.detail, planned.plan, receipts);
                if (!confirmed)
                    return failure('PRECONDITION_TRANSITION_UNCONFIRMED', afterFacts, transitions,
                        outcome && outcome.detail, planned.plan, receipts);

                if (step.action === 'release_waiting') transitions.push({ type: step.action, owner: outcome.owner || null, receipt: receipt });
                else if (step.action === 'rollback_hand_transaction') transitions.push({ type: step.action, tx_id: outcome.tx_id || beforeFacts.main_hand_transaction.tx_id, receipt: receipt });
                else transitions.push({ type: step.action, owner: beforeFacts.seat && beforeFacts.seat.owner || null,
                    token: beforeFacts.seat && beforeFacts.seat.token || null, receipt: receipt });
            }

            facts = deps.observeActorFacts(actorId);
            if (!facts || facts.unavailable) return failure('ENTITY_UNAVAILABLE', facts, transitions, '', planned.plan, receipts);
            var finalState = makeState(facts), handoffLease = handoffLeaseFor(facts, req, options);
            if (!goalSatisfied(finalState, req, handoffLease))
                return failure(explainUnreachable(facts, req, handoffLease), facts, transitions, '', planned.plan, receipts);
            return { success: true, reason: 'PRECONDITIONS_CONFIRMED', facts: facts,
                transitions: transitions, requirements: req, plan: planned.plan, receipts: receipts };
        }

        return { requirements: requirements, plan: plan, reconcile: reconcile };
    }

    root.createCchatPreconditionReconciler = createCchatPreconditionReconciler;
})(typeof global !== 'undefined' ? global : globalThis);
