// priority: 105
// SPDX-License-Identifier: AGPL-3.0-or-later
// Read-only facts and ownership-safe precondition reconciliation are supplied
// by the action host. This factory contains only the deterministic transition
// policy so it can be exercised without a Minecraft runtime.
(function (root) {
    function createCchatPreconditionReconciler(deps) {
        deps = deps || {};
        if (typeof deps.observeActorFacts !== 'function') throw new Error('ACTOR_FACT_OBSERVER_REQUIRED');

        function requirements(action) {
            if (root.CchatCapabilityContract && typeof root.CchatCapabilityContract.preconditions === 'function')
                return root.CchatCapabilityContract.preconditions(action);
            var id = typeof action === 'string' ? action.toLowerCase() : String(action && (action.type || action.action_id || action.id) || '').toLowerCase();
            return { action_id: id, movement: false, standing: false, waiting_free: false, empty_hand: false, seat_compatible: false };
        }

        function failure(reason, facts, transitions, detail) {
            return { success: false, reason: reason, facts: facts, transitions: transitions || [], detail: detail || '' };
        }

        function reconcile(actorUuid, action, options) {
            options = options || {};
            var req = requirements(action);
            var facts = deps.observeActorFacts(String(actorUuid));
            if (!facts || facts.unavailable) return failure('ENTITY_UNAVAILABLE', facts, []);
            var transitions = [];

            if ((req.standing || req.seat_compatible) && facts.posture === 'mounted_external') {
                return failure('EXTERNAL_VEHICLE_OCCUPIED', facts, transitions);
            }

            if (req.waiting_free && facts.locomotion === 'waiting_locked') {
                if (typeof deps.releaseWaiting !== 'function') return failure('WAITING_LOCK_RECONCILER_UNAVAILABLE', facts, transitions);
                var waiting = deps.releaseWaiting(String(actorUuid), facts, options);
                if (!waiting || waiting.success !== true) {
                    return failure(waiting && waiting.reason || 'WAITING_CLEANUP_UNCONFIRMED', facts, transitions, waiting && waiting.detail);
                }
                transitions.push({ type: 'release_waiting', owner: waiting.owner || null });
                facts = deps.observeActorFacts(String(actorUuid));
            }

            var tx = facts.main_hand_transaction;
            var handoffLease = (options.handoff === 'jev' || options.handoff === 'runtime') && (req.movement || req.seat_compatible || req.standing) &&
                tx && String(tx.owner || '').indexOf('feed:') === 0;
            if ((req.empty_hand || handoffLease) && facts.main_hand === 'transaction_leased') {
                if (typeof deps.rollbackHand !== 'function') return failure('HAND_TRANSACTION_RECONCILER_UNAVAILABLE', facts, transitions);
                if (!handoffLease && tx && tx.owner && options.owner && String(tx.owner) !== String(options.owner))
                    return failure('HAND_TRANSACTION_OWNER_CONFLICT', facts, transitions);
                var txId = tx && tx.tx_id || null;
                var rolled = deps.rollbackHand(String(actorUuid), facts.main_hand_transaction, options);
                if (!rolled || rolled.success !== true) {
                    return failure(rolled && rolled.reason || 'HAND_TRANSACTION_ROLLBACK_UNCONFIRMED', facts, transitions, rolled && rolled.detail);
                }
                transitions.push({ type: 'rollback_hand_transaction', tx_id: txId });
                facts = deps.observeActorFacts(String(actorUuid));
                if (!facts || facts.unavailable || facts.main_hand === 'transaction_leased')
                    return failure('HAND_TRANSACTION_ROLLBACK_UNCONFIRMED', facts, transitions);
            }
            if (req.empty_hand && facts.main_hand !== 'empty') {
                return failure('MAIN_HAND_OCCUPIED', facts, transitions);
            }

            if (req.standing && facts.posture === 'sitting_owned') {
                var lease = facts.seat && facts.seat.lease;
                var owner = lease && lease.owner ? String(lease.owner) : '';
                if (options.owner && owner && owner !== String(options.owner) && options.handoff !== 'jev') {
                    return failure('SEAT_OWNER_CONFLICT', facts, transitions);
                }
                if (typeof deps.releaseSeat !== 'function') return failure('SEAT_RECONCILER_UNAVAILABLE', facts, transitions);
                var released = deps.releaseSeat(String(actorUuid), lease, options);
                if (!released || released.success !== true) {
                    return failure(released && released.reason || 'SEAT_CLEANUP_UNCONFIRMED', facts, transitions, released && released.detail);
                }
                transitions.push({ type: 'release_seat', owner: owner || null, token: lease && lease.token || null });
                facts = deps.observeActorFacts(String(actorUuid));
            }
            if (req.standing && facts.posture !== 'standing') {
                return failure(facts.posture === 'mounted_external' ? 'EXTERNAL_VEHICLE_OCCUPIED' : 'STAND_UP_UNCONFIRMED', facts, transitions);
            }
            if (req.waiting_free && facts.locomotion === 'waiting_locked')
                return failure('WAITING_CLEANUP_UNCONFIRMED', facts, transitions);
            return { success: true, reason: 'PRECONDITIONS_CONFIRMED', facts: facts, transitions: transitions, requirements: req };
        }

        return { requirements: requirements, reconcile: reconcile };
    }

    root.createCchatPreconditionReconciler = createCchatPreconditionReconciler;
})(typeof global !== 'undefined' ? global : globalThis);
