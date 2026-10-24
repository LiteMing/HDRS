// priority: 109
// SPDX-License-Identifier: AGPL-3.0-or-later
(function (root) {
    var operations = ['navigate', 'teleport_location', 'resolve_stroll', 'resolve_roof', 'idle_look', 'complete_day', 'release_native'];
    function field(id, name, type) { return { id: id, name: name, type: type }; }
    root.CchatReimuDailyCapability = {
        id: 'reimu_daily_operation', name: '灵梦日常原子操作', version: 1,
        runtime: { kind: 'script_capability', provider: 'KubeJS', api: 'reimu_daily IO atoms' },
        parameters: [
            { id: 'operation', name: '操作', type: 'enum', required: true, options: operations.map(function (id) { return { id: id, name: id }; }) },
            field('source_adapter', '来源适配器', 'string'), field('source_id', '来源流程', 'string'),
            field('location_id', '地点变量', 'string'), field('speed', '移动速度', 'number'),
            field('radius_sq', '水平到达距离平方', 'number'), field('max_vertical_distance', '垂直到达距离', 'number'),
            field('timeout_ticks', '超时 tick', 'integer'), field('duration_ticks', '驻足 tick', 'integer'),
            field('random_ticks', '随机驻足范围', 'integer'), field('lock_movement', '锁定移动', 'boolean'),
            field('refresh_path', '刷新路径', 'boolean'), field('open_doors', '开门', 'boolean')
        ]
    };
})(typeof global !== 'undefined' ? global : globalThis);
