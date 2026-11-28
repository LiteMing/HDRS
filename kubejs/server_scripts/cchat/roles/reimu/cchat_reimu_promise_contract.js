// priority: 109
// SPDX-License-Identifier: AGPL-3.0-or-later
(function (root) {
    root.CchatReimuPromiseCapability = { id: 'reimu_promise_operation', name: '承诺任务原子操作', version: 1,
        runtime: { kind: 'script_capability', provider: 'KubeJS', api: 'promise ledger and inventory transactions' },
        parameters: [{ id: 'operation', name: '操作', type: 'enum', required: true,
            options: ['resume_stage', 'navigate_worksite', 'is_item', 'handler', 'existing_target', 'prepare_recipe', 'wait_materials', 'process', 'harvest', 'has_remaining', 'next_batch', 'hold_output', 'navigate_player', 'drop_output', 'reward', 'fail'].map(function (id) { return { id: id, name: id }; }) },
        { id: 'expected_stage', name: '任务恢复阶段', type: 'string' }] };
})(typeof global !== 'undefined' ? global : globalThis);
