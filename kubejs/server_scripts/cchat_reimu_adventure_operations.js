// priority: 41
// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared descriptor; the world adapter binds execute after Minecraft classes load.
(function (root) {
    var descriptor = {
        id: 'reimu_adventure_operation', name: '灵梦伴飞原子操作', version: 1,
        parameters: [
            { id: 'operation', name: '操作', type: 'string', required: true },
            { id: 'field', name: '字段', type: 'string' },
            { id: 'operator', name: '比较', type: 'string' },
            { id: 'number', name: '数值', type: 'number' },
            { id: 'text', name: '文本', type: 'string' }
        ],
        runtime: { kind: 'world_operation', synchronous: true }
    };
    root.CchatReimuAdventureDescriptor = descriptor;
    if (root.cchatCapabilities) root.cchatCapabilities.register(descriptor, {
        start: function (context, params) {
            if (!root.cchatReimuAdventureEngine) return { status: 'fallback', reason: 'ADVENTURE_ADAPTER_UNAVAILABLE' };
            return root.cchatReimuAdventureEngine.execute(params.operation, context, params);
        },
        tick: function () { return { status: 'fallback', reason: 'ATOMIC_OPERATION_ALREADY_COMPLETED' }; },
        cleanup: function () {}
    });
})(typeof global !== 'undefined' ? global : globalThis);
