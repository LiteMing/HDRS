// priority: 111
// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared authoring/runtime contract, without world access or executable strings.
(function (root) {
    function clone(v) { return JSON.parse(JSON.stringify(v)); }
    function variableId(value) {
        if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value)
            || ['constructor', 'prototype', '__proto__'].indexOf(value) >= 0) throw new Error('NUMERIC_INVALID_VARIABLE_ID');
        return value;
    }
    function numericOperand(value) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (value && typeof value === 'object' && !Array.isArray(value)
            && Object.keys(value).length === 1 && Object.prototype.hasOwnProperty.call(value, 'variable_ref'))
            return { variable_ref: variableId(value.variable_ref) };
        throw new Error('NUMERIC_INVALID_OPERAND');
    }
    function condition(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('条件必须为对象');
        var c = clone(value);
        if (['player_nearby', 'player_not_nearby'].indexOf(c.type) >= 0) {
            if (!Number.isFinite(c.radius) || c.radius <= 0 || c.radius > 128) throw new Error('玩家条件半径必须在 (0, 128]');
        } else if (['day_time_in_range', 'day_time_outside_range'].indexOf(c.type) >= 0) {
            if (!Number.isInteger(c.start_tick) || !Number.isInteger(c.end_tick) || c.start_tick < 0 || c.end_tick > 24000 || c.start_tick >= c.end_tick) throw new Error('时间条件必须为 0–24000 内递增的整数区间');
        } else if (['entity_state_matches', 'entity_state_not_matches'].indexOf(c.type) >= 0) {
            if (typeof c.selector !== 'string' || !c.selector.trim() || typeof c.state !== 'string' || !c.state.trim()
                || !/^[a-z][a-z0-9_]*$/.test(c.source || '')) throw new Error('实体状态条件需要选择器、已注册状态源与状态值');
            if (!Number.isFinite(c.radius) || c.radius <= 0 || c.radius > 128) throw new Error('实体状态检测半径必须在 (0, 128]');
        } else if (c.type === 'environment_matches') {
            if (!/^[a-z][a-z0-9_]*$/.test(c.source || '') || !Array.isArray(c.checks) || !c.checks.length || c.checks.length > 16) throw Error('环境条件需要来源与 1–16 项字段比较');
            c.checks.forEach(function (check) {
                if (!check || typeof check !== 'object' || Array.isArray(check)
                    || Object.keys(check).some(function (key) { return ['field', 'operator', 'value'].indexOf(key) < 0; })
                    || !/^[a-z][a-z0-9_]*$/.test(check.field || '')
                    || ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'].indexOf(check.operator) < 0
                    || !['string', 'number', 'boolean'].includes(typeof check.value)
                    || typeof check.value === 'number' && !Number.isFinite(check.value)
                    || ['eq', 'ne'].indexOf(check.operator) < 0 && typeof check.value !== 'number') throw Error('环境字段比较参数无效');
            });
        } else throw new Error('不支持的条件类型：' + c.type);
        var fields = ['type'].concat(c.type === 'environment_matches' ? ['source', 'checks'] : c.type.indexOf('entity_state_') === 0 ? ['selector', 'source', 'state', 'radius'] : c.type.indexOf('player_') === 0 ? ['radius'] : ['start_tick', 'end_tick']);
        if (Object.keys(c).some(function (key) { return fields.indexOf(key) < 0; })) throw new Error('未知条件参数');
        return c;
    }
    function extensions(stage, normalize, keys) {
        function effects(values) {
            if (values === undefined) return [];
            if (!Array.isArray(values) || values.length > 16) throw new Error('进入/事件动作必须为最多 16 项的数组');
            return values.map(function (a) {
                if (!a || ['speak', 'play_sound', 'record_activity'].indexOf(a.type) < 0 || a.on_success_branch || a.on_fallback_branch || a.guard) throw new Error('进入/事件仅支持即时台词、音效与活动记录');
                if (a.type === 'speak' && a.busy_policy === 'wait') throw new Error('等待台词必须作为独立动作节点');
                return normalize({ action: a });
            });
        }
        var result = {};
        if (stage.music_context !== undefined) result.music_context = musicContext(stage.music_context);
        if (stage.terminal_outcome !== undefined) {
            if (stage.action || ['success', 'fail'].indexOf(stage.terminal_outcome) < 0) throw new Error('结束结果仅允许终止节点指定 success 或 fail');
            result.terminal_outcome = stage.terminal_outcome;
        }
        if (stage.on_enter !== undefined) result.on_enter = effects(stage.on_enter);
        if (stage.hooks !== undefined) {
            if (!Array.isArray(stage.hooks) || stage.hooks.length > 8) throw new Error('状态事件最多 8 项');
            if (stage.hooks.length && !stage.action) throw new Error('终止状态不能等待事件，请使用持续动作');
            var seen = {};
            result.hooks = stage.hooks.map(function (h) {
                var fields = ['id', 'event', 'target', 'cooldown_ticks', 'ignore_sneak_empty', 'defer_llm', 'condition', 'effects'];
                if (!h || typeof h !== 'object' || Array.isArray(h) || Object.keys(h).some(function (key) { return fields.indexOf(key) < 0; })) throw new Error('未知状态事件参数');
                ['ignore_sneak_empty', 'defer_llm'].forEach(function (key) { if (h[key] !== undefined && typeof h[key] !== 'boolean') throw new Error('事件开关必须为布尔值：' + key); });
                if (h.target !== undefined && typeof h.target !== 'string') throw new Error('事件跳转目标必须为字符串');
                if (!h || !/^[A-Za-z][A-Za-z0-9_]*$/.test(h.id || '') || seen[h.id] || ['actor_hurt', 'actor_interacted'].indexOf(h.event) < 0) throw new Error('事件需要唯一标识和已支持事件类型');
                seen[h.id] = true;
                if (!Number.isInteger(h.cooldown_ticks) || h.cooldown_ticks < 0 || h.cooldown_ticks > 72000) throw new Error('事件冷却必须为 0–72000 整数 tick');
                if (h.target && !keys.includes(h.target)) throw new Error('事件跳转目标不存在：' + h.target);
                var hook = { id: h.id, event: h.event, target: h.target || '', cooldown_ticks: h.cooldown_ticks,
                    ignore_sneak_empty: h.ignore_sneak_empty === true, defer_llm: h.defer_llm === true, effects: effects(h.effects) };
                if (h.condition !== undefined) hook.condition = condition(h.condition);
                return hook;
            });
        }
        return result;
    }
    function schedulePolicy(value) {
        if (value !== undefined && ['pause', 'finish'].indexOf(value) < 0) throw new Error('不支持的排期窗口结束策略');
    }
    // New optional presentation contract; defaults are music settings, never NPC motion/schedule values.
    function musicContext(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('音乐情境必须为对象');
        var fields = ['enabled','ambient_query','combat_query','audience','radius','exit_radius','rank','ttl_ticks','refresh_ticks','fade_ms','switch_on_change'];
        if (Object.keys(value).some(function (key) { return fields.indexOf(key) < 0; })) throw new Error('未知音乐情境参数');
        if (value.enabled !== undefined && typeof value.enabled !== 'boolean') throw new Error('音乐开关必须为布尔值');
        if (value.enabled === false) {
            if (Object.keys(value).length !== 1) throw new Error('关闭音乐情境只保留 enabled:false');
            return { enabled:false };
        }
        function query(text, optional) {
            if (optional && (text === undefined || text === '')) return '';
            if (typeof text !== 'string' || !text.trim() || text.length > 16384) throw new Error('音乐需要有效标签查询');
            var positive = Object.create(null), negative = Object.create(null), count = 0;
            text.split(',').forEach(function (term) {
                term = term.trim(); var excluded = term.charAt(0) === '!', parts = (excluded ? term.substring(1) : term).split('^');
                var tag = parts[0].trim().toLowerCase();
                if (!tag || tag.length > 160 || /[\s\x00-\x1f\x7f,^!]/.test(tag) || parts.length > 2 || excluded && parts.length !== 1) throw new Error('音乐标签格式无效');
                if (parts.length === 2) {
                    var weight = parts[1].trim(), number = Number(weight);
                    // Match the documented decimal/exponent subset of Java Float.parseFloat.
                    if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(weight)
                        || !Number.isFinite(number) || Math.fround(number) <= 0 || number > 10000) throw new Error('音乐标签权重无效');
                }
                var map = excluded ? negative : positive;
                if (!Object.prototype.hasOwnProperty.call(map, tag)) count++;
                map[tag] = true;
            });
            if (!Object.keys(positive).length || count > 64 || Object.keys(positive).some(function (tag) { return negative[tag]; })) throw new Error('音乐查询需要正向标签，且不能同时排除同一标签');
            return text.trim();
        }
        var result = { enabled:true, ambient_query:query(value.ambient_query,false), combat_query:query(value.combat_query,true),
            audience:value.audience === undefined ? 'nearby' : value.audience, radius:value.radius === undefined ? 24 : value.radius,
            exit_radius:value.exit_radius === undefined ? (value.radius === undefined ? 28 : value.radius) : value.exit_radius,
            rank:value.rank === undefined ? 50 : value.rank, ttl_ticks:value.ttl_ticks === undefined ? 200 : value.ttl_ticks,
            refresh_ticks:value.refresh_ticks === undefined ? 40 : value.refresh_ticks, fade_ms:value.fade_ms === undefined ? 800 : value.fade_ms,
            switch_on_change:value.switch_on_change === undefined ? false : value.switch_on_change };
        if (['nearby','observer'].indexOf(result.audience) < 0 || typeof result.switch_on_change !== 'boolean') throw new Error('音乐受众或切换策略无效');
        if (!Number.isFinite(result.radius) || result.radius <= 0 || result.radius > 128 || !Number.isFinite(result.exit_radius) || result.exit_radius < result.radius || result.exit_radius > 128) throw new Error('音乐半径必须递增且在 (0,128]');
        [['rank',0,10000],['ttl_ticks',20,2400],['refresh_ticks',1,2399],['fade_ms',0,10000]].forEach(function (limits) {
            var n=result[limits[0]]; if (!Number.isInteger(n) || n < limits[1] || n > limits[2]) throw new Error('音乐整数参数超出范围：'+limits[0]);
        });
        if (result.refresh_ticks * 2 > result.ttl_ticks) throw new Error('音乐刷新间隔不得超过有效期的一半');
        return result;
    }
    root.CchatFsmContract = { condition: condition, extensions: extensions, schedulePolicy: schedulePolicy,
        variableId: variableId, numericOperand: numericOperand, musicContext:musicContext };
    if (typeof global !== 'undefined') global.CchatFsmContract = root.CchatFsmContract;
})(typeof globalThis !== 'undefined' ? globalThis : this);
