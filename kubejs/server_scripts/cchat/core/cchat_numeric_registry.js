// priority: 112
// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared pure JSON contract. No world access or script-constant mutation.
(function (root) {
    function script(id, name, value, unit, sourceScript, scope, note, type) {
        return { id: id, name: name, value: value, type: type || 'integer', unit: unit,
            source_kind: 'script_constant', source_script: sourceScript, source_constant: id.substring(id.lastIndexOf('.') + 1),
            scope: scope, override_policy: 'source_only', note: note || '' };
    }
    function target(id, name, value, unit, scope, sourceSection) {
        return { id: id, name: name, value: value, type: 'integer', unit: unit, source_kind: 'acceptance_target',
            source_script: null, source_constant: null,
            source_document: 'cchat-world-director-web/FSM_ENGINE_SMOKE_PLAN_2026-10-03.md', source_section: sourceSection,
            scope: scope, override_policy: 'test_only' };
    }
    function fixture(id, name, value, unit, sourceConstant, type) {
        return { id: id, name: name, value: value, type: type, unit: unit,
            source_kind: 'test_fixture', source_script: 'cchat-world-director-web/src/stores/actionTestClient.js',
            source_constant: sourceConstant, scope: 'acceptance.navigation', override_policy: 'test_only' };
    }
    function limit(id, name, value, unit, sourceExpression) {
        return { id: id, name: name, value: value, type: 'integer', unit: unit, source_kind: 'protocol_limit',
            source_script: 'examples/kubejs/server_scripts/cchat_action_runtime.js', source_constant: null,
            source_expression: sourceExpression, scope: 'actions-1', override_policy: 'contract_change' };
    }
    function searchParameter(id, name, value, expression) {
        return { id: id, name: name, value: value, type: 'integer', unit: '格',
            source_kind: 'script_parameter', source_script: 'examples/kubejs/server_scripts/cchat_reimu_feed_engine.js',
            source_constant: null, source_function: 'scanNearBlock', source_expression: expression,
            scope: 'location_search', override_policy: 'source_only' };
    }
    var feed = 'examples/kubejs/server_scripts/cchat_reimu_feed_engine.js';
    var adventure = 'cchat-world-director-web/scripts/audit/reimu_sources/reimu_adventure_legacy.snapshot';
    var legacyFollowNote = '仓库示例的地面跟随回退参数；实机 YH 伴飞 Goal 自行管理移动参数，不能据此覆盖兼容 Goal。';
    var installedAdventure = 'examples/kubejs/server_scripts/cchat_reimu_adventure_engine.js';
    var numericDefinitions = Object.freeze([
        script('reimu_feed_quest.SPIRIT_HIGH_SCORE_THRESHOLD', '单餐高分基准', 100, '灵力评分', feed, 'reimu_feed_quest'),
        script('reimu_feed_quest.SPIRIT_RECENT_MEAL_LIMIT', '近期餐次窗口', 12, '餐', feed, 'reimu_feed_quest'),
        script('reimu_feed_quest.SPIRIT_RECENT_FOOD_LIMIT', '近期食物衰减窗口', 32, '条食物记录', feed, 'reimu_feed_quest'),
        script('reimu_feed_quest.FOOD_TASTE_WAIT_TICKS', '食物品尝等待', 200, 'tick', feed, 'reimu_feed_quest'),
        script('reimu_feed_quest.MEAL_TRAVEL_TIMEOUT', '餐桌移动超时', 800, 'tick', feed, 'reimu_feed_quest'),
        script('reimu_feed_quest.MEAL_TOTAL_TIMEOUT', '整餐超时', 2400, 'tick', feed, 'reimu_feed_quest'),
        script('reimu_feed_quest.MEAL_SEAT_TIMEOUT', '入座超时', 120, 'tick', feed, 'reimu_feed_quest'),
        script('reimu_adventure_mode.FOLLOW_START_DISTANCE', '地面跟随启动距离', 5, '格', adventure, 'reimu_adventure_mode', legacyFollowNote, 'number'),
        script('reimu_adventure_mode.FOLLOW_STOP_DISTANCE', '地面跟随停止距离', 3, '格', adventure, 'reimu_adventure_mode', legacyFollowNote, 'number'),
        script('reimu_adventure_mode.FOLLOW_SPEED', '地面跟随移动速度', 1.1, '速度倍率', adventure, 'reimu_adventure_mode', legacyFollowNote, 'number'),
        script('reimu_adventure_mode.NO_PLAYER_GRACE_TICKS', '玩家失联宽限', 400, 'tick', adventure, 'reimu_adventure_mode'),
        script('reimu_adventure_mode.MIN_ADVENTURE_SPIRIT', '实机冒险灵力门槛', 15, '灵力', installedAdventure, 'reimu_adventure_mode'),
        script('reimu_adventure_mode.ACTIVE_PLAYER_RADIUS', '实机有效玩家范围', 64, '格', installedAdventure, 'reimu_adventure_mode', '', 'number'),
        script('reimu_adventure_mode.RETURN_RETRY_TICKS', '实机返回重试间隔', 200, 'tick', installedAdventure, 'reimu_adventure_mode'),
        script('reimu_adventure_mode.NORMAL_SPIRIT_DRAIN_TICKS', '实机普通维度灵力扣减间隔', 400, 'tick', installedAdventure, 'reimu_adventure_mode'),
        script('reimu_adventure_mode.STAGE_SPIRIT_DRAIN_TICKS', '实机关卡维度灵力扣减间隔', 200, 'tick', installedAdventure, 'reimu_adventure_mode'),
        script('structure_location.DINING_SCAN_RADIUS_NEAR', '地点发现附近半径', 16, '格', 'kubejs/server_scripts/cchat/location/creaturechat_structure_location.js', 'location_search'),
        script('structure_location.DINING_SCAN_RADIUS_WIDE', '地点发现扩展半径', 32, '格', 'kubejs/server_scripts/cchat/location/creaturechat_structure_location.js', 'location_search'),
        searchParameter('location_search.radius', '厨房附近锅具搜索半径', 4, 'radius || 4'),
        searchParameter('location_search.min_y', '方块搜索相对最低高度', -2, 'center.y - 2'),
        searchParameter('location_search.max_y', '方块搜索相对最高高度', 2, 'center.y + 2'),
        fixture('acceptance.navigation.speed', '导航测试速度', 1, '速度倍率', 'NAVIGATION_DEFAULTS.speed', 'number'),
        fixture('acceptance.navigation.radius', '导航测试到达半径', 2.5, '格', 'NAVIGATION_DEFAULTS.radius', 'number'),
        fixture('acceptance.navigation.timeout_ticks', '导航与整场对话测试超时', 1200, 'tick', 'NAVIGATION_DEFAULTS.timeout_ticks', 'integer'),
        limit('actions-1.condition_radius_max', '玩家条件半径上限', 128, '格', 'checkCondition: c.radius > 128'),
        limit('actions-1.navigation_speed_max', '导航速度协议上限', 4, '速度倍率', 'validate: a.speed <= 4'),
        limit('actions-1.navigation_radius_max', '到达半径协议上限', 32, '格', 'validate: a.radius <= 32'),
        limit('actions-1.max_ticks', '运行与动作时长协议上限', 72000, 'tick', 'readLifecycle: value.max_ticks > 72000'),
        target('acceptance.marisa_search.start_tick', '搜索日程开始', 8000, 'dayTime tick', 'acceptance.marisa_search', '1.1'),
        target('acceptance.marisa_search.end_tick', '搜索日程结束', 10000, 'dayTime tick', 'acceptance.marisa_search', '1.1'),
        target('acceptance.cirno_portal.spirit_threshold', '门户任务灵力门槛', 40, '灵力', 'acceptance.cirno_portal', '3.1'),
        target('acceptance.cirno_portal.spirit_cost', '门户任务灵力扣除', 10, '灵力', 'acceptance.cirno_portal', '3.1'),
        target('acceptance.cirno_portal.material_count', '门户任务星星材料数量', 64, '个', 'acceptance.cirno_portal', '3.1'),
        target('acceptance.cirno_portal.reward_count', '门户任务奖励数量', 1, '个', 'acceptance.cirno_portal', '3.1')
    ].map(function (definition) { return Object.freeze(definition); }));
    var fields = ['id', 'name', 'type', 'value', 'unit', 'scope', 'override_policy', 'source_kind', 'source_script', 'source_constant', 'min', 'max'];
    function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
    function builtinById(id) {
        for (var i = 0; i < numericDefinitions.length; i++) if (numericDefinitions[i].id === id) return numericDefinitions[i];
        return undefined;
    }
    function checkValue(definition, value) {
        if (!Number.isFinite(value) || (definition.type === 'integer' && !Number.isInteger(value)))
            throw new Error('数值 ' + definition.id + ' 必须是有限' + (definition.type === 'integer' ? '整数' : '数值'));
        if ((definition.min != null && value < definition.min) || (definition.max != null && value > definition.max))
            throw new Error('数值 ' + definition.id + ' 超出注册范围');
        return value;
    }
    function validateNumericValues(value) {
        if (value === undefined) return [];
        if (!Array.isArray(value)) throw new Error('numeric_values 必须为数组');
        var seen = Object.create(null);
        return value.map(function (definition) {
            if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new Error('无效的项目数值定义');
            Object.keys(definition).forEach(function (key) {
                if (fields.indexOf(key) < 0) throw new Error('未知数值字段：' + key);
            });
            fields.slice(0, 10).forEach(function (key) {
                if (!own(definition, key)) throw new Error('项目数值缺少字段：' + key);
            });
            if (typeof definition.id !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(definition.id)
                || typeof definition.name !== 'string' || !definition.name.trim()) throw new Error('项目数值需要有效 id/name');
            if (seen[definition.id] || builtinById(definition.id)) throw new Error('重复或覆盖内置数值：' + definition.id);
            seen[definition.id] = true;
            if (['number', 'integer'].indexOf(definition.type) < 0 || typeof definition.unit !== 'string'
                || typeof definition.scope !== 'string' || !definition.scope.trim()) throw new Error('项目数值需要 type/unit/scope');
            if (definition.source_kind !== 'project_parameter' || definition.source_script !== null || definition.source_constant !== null)
                throw new Error('项目数值必须声明 project_parameter 及空脚本来源');
            if (definition.override_policy !== 'per_instance') throw new Error('项目数值覆盖策略必须为 per_instance');
            ['min', 'max'].forEach(function (key) {
                if (own(definition, key) && !Number.isFinite(definition[key])) throw new Error('无效数值边界：' + key);
            });
            if (definition.min != null && definition.max != null && definition.min > definition.max) throw new Error('项目数值范围颠倒');
            checkValue(definition, definition.value);
            return Object.assign({}, definition);
        });
    }
    function numericById(id, numericValues) {
        var values = validateNumericValues(numericValues);
        var builtin = builtinById(id);
        if (builtin) return builtin;
        for (var i = 0; i < values.length; i++) if (values[i].id === id) return values[i];
        return undefined;
    }
    function resolveNumericValue(id, override, options) {
        options = options || {};
        var definition = numericById(id, options.numeric_values);
        if (!definition) throw new Error('未注册数值：' + id);
        if (definition.override_policy === 'test_only' && options.scope !== definition.scope)
            throw new Error('数值 ' + id + ' 只可用于测试范围 ' + definition.scope);
        if (definition.override_policy === 'per_instance' && definition.scope !== 'project' && options.scope !== definition.scope)
            throw new Error('数值 ' + id + ' 不属于当前作用域 ' + String(options.scope || ''));
        if (override !== undefined && ['test_only', 'per_instance'].indexOf(definition.override_policy) < 0)
            throw new Error('数值 ' + id + ' 不支持资产覆盖：' + definition.override_policy);
        return checkValue(definition, override === undefined ? definition.value : override);
    }
    function resolveNumericReference(value, numericValues, options) {
        // Validate project declarations even for a literal so bad definitions
        // cannot survive compilation simply because their references are unused.
        var values = validateNumericValues(numericValues);
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || Object.keys(value).length !== 1 || !own(value, 'value_ref') || typeof value.value_ref !== 'string')
            throw new Error('数值必须为有限数值或唯一的 {value_ref: id} 引用');
        return resolveNumericValue(value.value_ref, undefined, Object.assign({}, options || {}, { numeric_values: values }));
    }
    root.CchatNumericContract = Object.freeze({ numericDefinitions: numericDefinitions, numericById: numericById,
        validateNumericValues: validateNumericValues, resolveNumericValue: resolveNumericValue, resolveNumericReference: resolveNumericReference });
})(typeof global !== 'undefined' ? global : globalThis);
