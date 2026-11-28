// priority: 109
// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure descriptors: also loaded by the Node compiler, without Minecraft classes.
(function (global) {
    var kinds = {
        check: ['needs_cooking','has_food','near_table','arrived','meal_navigation_failed','cooking_navigation_failed','kitchen_arrived','meal_expired','seat_expired','hand_expired','taste_ready','satisfied','pot_compromised','cook_expired','feed_cd_ready'],
        operation: ['open_meal','open_cooking','open_held','resolve_kitchen','init_meal','resolve_dining','navigate_meal','seat_table','seat_fallback','begin_eating','seat_disturbance','select_food','reserve_food','consume_food','finish_meal','init_cooking','setup_pot','maintain_pot','harvest_pot','cooking_compromised','finish_cooking','abort_cooking','prepare_held','finish_held','empty_meal','abort','hurt']
    };
    Object.keys(kinds).forEach(function (kind) {
        global.cchatCapabilities.register({ id: 'reimu_feed_' + kind, name: kind === 'check' ? '灵梦进食宿主条件' : '灵梦进食宿主事务', version: 1,
            parameters: [{ id: 'operation', name: '操作', type: 'enum', required: true, options: kinds[kind].map(function (key) { return { id: key, name: key }; }) },
                { id: 'duration_ticks', name: '驻留期限', type: 'integer', min: 0, max: 72000 },
                { id: 'timeout_ticks', name: '事务期限', type: 'integer', min: 1, max: 72000 },
                { id: 'barks', name: '源码台词', type: 'string_list' }],
            runtime: { kind: 'extension', provider: 'Reimu feed host', result: '单次宿主事务或条件的真实结果；转移由图控制' }
        }, {
            start: function (context, params) {
                if (!global.cchatReimuFeedEngine) return { status: 'fallback', reason: 'FEED_HOST_UNAVAILABLE' };
                return { status: global.cchatReimuFeedEngine.invoke(kind, params.operation, context.entity(context.bindings.actor_uuid), context.now(), params) ? 'success' : 'fallback' };
            },
            tick: function () { throw new Error('Feed atoms are instantaneous'); },
            cleanup: function () {}
        });
    });
})(typeof global !== 'undefined' ? global : globalThis);
