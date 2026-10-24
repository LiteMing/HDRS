// priority: 110
// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared by KubeJS and the editor. Only JSON descriptors cross the file bridge.
(function (root) {
    var reserved = ['type', 'capability_version', 'on_success_branch', 'on_fallback_branch', 'guard', 'params'];
    function copy(value) { return JSON.parse(JSON.stringify(value)); }
    function checkTranslations(value) {
        if (value === undefined) return;
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 16 ||
            Object.keys(value).some(function (locale) { return !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale) || typeof value[locale] !== 'string' || !value[locale].trim(); }))
            throw new Error('Invalid name translations');
    }
    function checkIntegration(value) {
        if (value !== undefined && (!value || typeof value.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(value.id)
            || typeof value.name !== 'string' || !value.name.trim())) throw new Error('Invalid integration id/name');
    }
    function parameterIntegration(descriptor, parameter) {
        return parameter.integration || (parameter.option_source === 'ysm_presets' ? { id: 'ysm', name: 'YSM' } : descriptor.integration) || null;
    }
    function checkDescriptor(d) {
        if (!d || !/^[a-z][a-z0-9_]*$/.test(d.id || '') || typeof d.name !== 'string' || !d.name.trim()
            || !Number.isInteger(d.version) || d.version < 1 || !Array.isArray(d.parameters) || d.parameters.length > 64)
            throw new Error('Invalid capability descriptor');
        checkIntegration(d.integration);
        checkTranslations(d.translations);
        if (d.execution !== undefined) {
            var e = d.execution;
            if (!e || Object.keys(e).some(function (key) { return ['contexts','actor','resources'].indexOf(key) < 0; }) ||
                !Array.isArray(e.contexts) || !e.contexts.length || e.contexts.some(function (v, i) { return ['fsm','scene','story'].indexOf(v) < 0 || e.contexts.indexOf(v) !== i; }) ||
                ['required','none'].indexOf(e.actor) < 0 || !Array.isArray(e.resources) || e.resources.some(function (v, i) { return ['body','camera','display'].indexOf(v) < 0 || e.resources.indexOf(v) !== i; }) ||
                e.resources.indexOf('body') >= 0 && e.actor !== 'required') throw new Error('Invalid capability execution context');
        }
        var seen = {};
        d.parameters.forEach(function (p) {
            if (!p || !/^[a-z][a-z0-9_]*$/.test(p.id || '') || reserved.indexOf(p.id) >= 0 || seen[p.id]
                || !p.name || ['string', 'string_list', 'number', 'integer', 'boolean', 'enum', 'condition', 'numeric_operand', 'variable_id'].indexOf(p.type) < 0)
                throw new Error('Invalid / duplicate parameter: ' + (p && p.id));
            seen[p.id] = true;
            checkIntegration(p.integration);
            checkTranslations(p.translations);
            if (p.type === 'enum' && (!Array.isArray(p.options) || !p.options.length || p.options.some(function (o) { return typeof o.id !== 'string' || !o.name; })))
                throw new Error('Enum requires id/name options: ' + p.id);
            (p.options || []).forEach(function (o) { checkTranslations(o.translations); });
            ['min', 'max'].forEach(function (k) { if (p[k] != null && !Number.isFinite(p[k])) throw new Error('Invalid constraint: ' + p.id); });
            if (p.min != null && p.max != null && p.min > p.max) throw new Error('Invalid range: ' + p.id);
            if (p.option_source && p.option_source !== 'ysm_presets') throw new Error('Unknown option source');
            if (p.default !== undefined) checkValue(p, p.default);
        });
        var result = copy(d);
        result.parameters.forEach(function (p) {
            if (!p.integration && p.option_source === 'ysm_presets') p.integration = { id: 'ysm', name: 'YSM' };
        });
        return result;
    }
    function checkValue(p, value) {
        if (p.type === 'numeric_operand') { root.CchatFsmContract.numericOperand(value); return; }
        if (p.type === 'variable_id') { root.CchatFsmContract.variableId(value); return; }
        if (value === undefined || value === null || value === '') {
            if (p.required) throw new Error(p.name + ' is required');
            return;
        }
        if (p.type === 'boolean' && typeof value !== 'boolean') throw new Error(p.name + ' must be boolean');
        if (['string', 'enum'].indexOf(p.type) >= 0 && typeof value !== 'string') throw new Error(p.name + ' must be string');
        if (p.type === 'enum' && !p.options.some(function (o) { return o.id === value; })) throw new Error(p.name + ' has an unknown option');
        if (p.type === 'number' || p.type === 'integer') {
            if (!Number.isFinite(value) || (p.type === 'integer' && !Number.isInteger(value))) throw new Error(p.name + ' must be ' + p.type);
            if ((p.min != null && (value < p.min || (p.exclusive_min && value === p.min))) || (p.max != null && value > p.max)) throw new Error(p.name + ' is outside its range');
        }
        if (p.type === 'string_list' && (!Array.isArray(value) || value.length > 128 || value.some(function (s) { return typeof s !== 'string' || s.length > 2048; }))) throw new Error(p.name + ' requires a bounded list of text');
        if (p.type === 'condition') root.CchatFsmContract.condition(value);
    }
    function defaults(d) {
        var result = {};
        d.parameters.forEach(function (p) { if (p.default !== undefined) result[p.id] = copy(p.default); });
        return result;
    }
    function normalize(d, action) {
        if (d.id.indexOf('cmdcam_') === 0 && action.capability_version !== (d.id === 'cmdcam_start_bound' ? 3 : 2))
            throw new Error('CAMERA_MIGRATION_REQUIRED: explicitly recreate as version ' + (d.id === 'cmdcam_start_bound' ? 3 : 2) + '; review fixed bindings, scene, target, loop and time units');
        if (action.capability_version !== d.version) throw new Error('Capability version mismatch: ' + d.id);
        // Validate numbers before JSON cloning can turn non-finite input into null.
        d.parameters.forEach(function (p) {
            if (p.type === 'numeric_operand' || p.type === 'variable_id') checkValue(p, action[p.id]);
        });
        var result = Object.assign(defaults(d), copy(action));
        if (d.id === 'cmdcam_start_scene' || d.id === 'cmdcam_start_bound') ['duration_ms', 'loop'].forEach(function (key) {
            if (typeof result[key] === 'string' && result[key].trim() === '') delete result[key];
        });
        var allowed = reserved.concat(d.parameters.map(function (p) { return p.id; }));
        Object.keys(result).forEach(function (key) { if (allowed.indexOf(key) < 0) throw new Error('Unknown parameter: ' + d.id + '.' + key); });
        d.parameters.forEach(function (p) { checkValue(p, result[p.id]); });
        if (d.id === 'cmdcam_start_scene' || d.id === 'cmdcam_start_bound') cameraOptions(result);
        if (d.id === 'hold_presentation') {
            if (result.duration_ticks == null && !result.until_condition) throw new Error('驻留需要时长或结束条件');
            if (result.retry_sit_ticks != null && result.posture !== 'sit') throw new Error('重新入座间隔仅适用于坐姿');
            if ((result.yaw_interval_ticks != null) !== (result.yaw_step != null)) throw new Error('转向间隔和角度必须同时填写');
        }
        if (d.id === 'resolve_known_location' && !/^[A-Za-z][A-Za-z0-9_]*$/.test(result.location_id || '')) throw new Error('地点标识需要字母开头，仅含字母、数字和下划线');
        if (d.id === 'resolve_location_input' && (!/^[A-Za-z][A-Za-z0-9_]*$/.test(result.location_id || '') || !/^[A-Za-z][A-Za-z0-9_]*$/.test(result.input_id || ''))) throw new Error('地点输入和结果标识需要字母开头，仅含字母、数字和下划线');
        if (d.id === 'play_sound' && !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(result.sound_id || '')) throw new Error('音效需要有效 ResourceLocation');
        if (d.id === 'talk_to_npc') talkOptions(result);
        if (d.id === 'yh_flight_companion' && ((!!result.until_location_id) !== (result.arrival_radius != null))) throw new Error('共同到达地点与半径必须同时设置');
        if (d.id === 'yh_flight_companion' && result.companion_ref === 'entity_state'
            && (!result.leader_condition || result.leader_condition.type !== 'entity_state_matches')) throw new Error('关联伴飞需要“实体状态匹配”条件');
        if (d.id === 'yh_flight_companion' && result.configure_flight) {
            if (result.target_mode === 'ABSOLUTE' && (!result.dimension || ['x', 'y', 'z'].some(function (key) { return !Number.isFinite(result[key]); })))
                throw new Error('绝对伴飞目标需要维度和完整 XYZ');
            if (result.target_mode !== 'ABSOLUTE' && ['x', 'y', 'z'].some(function (key) { return result[key] != null && Math.abs(result[key]) > 128; }))
                throw new Error('伴飞相对偏移必须在 -128..128 格内');
        }
        return result;
    }
    function parameter(id, name, type, extra) { return Object.assign({ id: id, name: name, type: type }, extra || {}); }
    var speed = parameter('speed', '移动速度', 'number', { default: 1, min: 0, exclusive_min: true, max: 4, step: 0.1 });
    var radius = parameter('radius', '到达半径', 'number', { default: 2.5, min: 0, exclusive_min: true, max: 32, unit: '格', step: 0.5 });
    var timeout = parameter('timeout_ticks', '动作超时', 'integer', { default: 1200, min: 1, max: 72000, unit: 'tick' });
    var duration = parameter('duration_ticks', '驻留时长', 'integer', { default: 200, min: 0, max: 72000, unit: 'tick' });
    // Additive optional field: absent retains v1's registered-preset duration.
    // The live YH configuration supplies the upper bound, never a copied default.
    var presetDuration = parameter('preset_duration_ticks', '预设表现时长', 'integer', { min: 0, unit: 'tick',
        translations: { en: 'Preset presentation duration' }, integration: { id: 'ysm', name: 'YSM' } });
    var target = [parameter('target_ref', '目标绑定', 'enum', { options: [{ id: '', name: '坐标或实体选择器' }, { id: 'target', name: '本次运行的目标实体' }, { id: 'location', name: '本 FSM 搜索并保存的地点' }] }),
        parameter('location_id', '地点标识', 'string', { visible_when: { target_ref: 'location' } }),
        parameter('target_selector', '实体选择器', 'string', { visible_when: { target_ref: '' } }),
        parameter('dimension', '维度', 'string', { visible_when: { target_ref: '' } }),
        parameter('x', 'X', 'number', { visible_when: { target_ref: '' } }), parameter('y', 'Y', 'number', { visible_when: { target_ref: '' } }),
        parameter('z', 'Z', 'number', { visible_when: { target_ref: '' } })];
    var behaviorTarget = parameter('target_ref', '受益对象', 'enum', {
        default: 'observer', options: [
            { id: 'observer', name: '本次运行的观察玩家' },
            { id: 'target', name: '目标绑定槽位' },
            { id: 'hint', name: '按名称或 UUID 解析' }
        ]
    });
    var behaviorHint = parameter('beneficiary_hint', '受益对象提示', 'string', {
        visible_when: { target_ref: 'hint' }
    });
    var itemHint = parameter('item_hint', '物品提示', 'string');
    var locationName = parameter('location_name', '已保存地点', 'string', { required: true });
    function behavior(id, name, behaviorName, parameters, runtime) {
        return {
            id: id, name: name, version: 1, parameters: parameters || [],
            runtime: Object.assign({ kind: 'behavior', provider: 'CreatureChat', behavior: behaviorName,
                api: 'CChat.executeBehavior + CChat.getBehaviorStateJson',
                call: 'CChat.executeBehavior(observer, actor_uuid, behavior, argument)',
                result: '行为已受理；长期 Goal 的结束由其原生生命周期或对应停止动作决定',
                contract: 'cchat_behavior' }, runtime || {})
        };
    }
    var nativeCapability = parameter('capability', '原生能力类别', 'enum', { required: true, options: [{id:'autonomous_dialogue',name:'自主对话（空闲/事件发言与原生 NPC 会话）'}] });
    var builtins = [
        {id:'native_capability_pause',name:'暂停角色原生能力',version:1,parameters:[nativeCapability],execution:{contexts:['fsm','scene','story'],actor:'required',resources:['body']},runtime:{kind:'native_control',provider:'CreatureChat',api:'NativeCapabilityControlApi v1',result:'暂停自主对话并中止其当前会话；剧情显式对白不受影响',note:'限制归所属 Story、Scene 或独立 FSM，结束时释放；不控制第三方 Goal、跟随、战斗、逃跑或 Goto。'}},
        {id:'native_capability_release',name:'释放角色能力限制',version:1,parameters:[nativeCapability],execution:{contexts:['fsm','scene','story'],actor:'required',resources:['body']},runtime:{kind:'native_control',provider:'CreatureChat',api:'NativeCapabilityControlApi v1',result:'只释放当前运行的限制，其他运行与原始配置保持有效'}},
        { id: 'numeric_set', name: '设定运行变量', version: 1,
            runtime: { kind: 'numeric', provider: 'World Director', result: '首次赋值初始化本 FSM 实例的有限数值；失败走 fallback，旧值保留' },
            parameters: [parameter('variable_id', '变量标识', 'variable_id', { required: true }), parameter('value', '赋值来源', 'numeric_operand', { required: true })] },
        { id: 'numeric_operation', name: '数值四则与增减', version: 1,
            runtime: { kind: 'numeric', provider: 'World Director', result: '读取两个操作数并写入局部变量；增减使用自身引用加减；错误走 fallback，旧值保留' },
            parameters: [parameter('variable_id', '结果变量标识', 'variable_id', { required: true }),
                parameter('left', '左操作数', 'numeric_operand', { required: true }),
                parameter('operator', '运算', 'enum', { required: true, options: [{ id: 'add', name: '加' }, { id: 'subtract', name: '减' }, { id: 'multiply', name: '乘' }, { id: 'divide', name: '除' }] }),
                parameter('right', '右操作数', 'numeric_operand', { required: true })] },
        { id: 'numeric_compare', name: '数值比较分支', version: 1,
            runtime: { kind: 'numeric', provider: 'World Director', result: '成立走 success，不成立走 fallback；未初始化等求值错误直接失败终止' },
            parameters: [parameter('left', '左操作数', 'numeric_operand', { required: true }),
                parameter('operator', '比较', 'enum', { required: true, options: [{ id: 'eq', name: '等于' }, { id: 'ne', name: '不等于' }, { id: 'lt', name: '小于' }, { id: 'lte', name: '小于等于' }, { id: 'gt', name: '大于' }, { id: 'gte', name: '大于等于' }] }),
                parameter('right', '右操作数', 'numeric_operand', { required: true })] },
        { id: 'resolve_location_input', name: '读取绑定地点输入', version: 1, runtime: { kind: 'fsm_primitive', provider: 'World Director', api: '本次 FSM bindings.location_inputs', result: '读取启动时固定的位置；未绑定或维度不符走失败分支' }, parameters: [
            parameter('input_id', '地点输入标识', 'string', { required: true }), parameter('location_id', '结果地点标识', 'string', { required: true })] },
        { id: 'offer_navigation', name: '向观察玩家分享路标', version: 1, integration: { id: 'xaero', name: 'Xaero' }, runtime: { kind: 'fsm_primitive', instantaneous: true, provider: '脚本兼容扩展', result: '提交坐标与路标分享，不代表客户端添加成功' }, parameters: [parameter('location_id', '已解析地点', 'string', {required:true})] },
        { id: 'resolve_known_location', name: '读取已有地点', version: 1, runtime: { kind: 'fsm_primitive', provider: 'World Director', api: 'CChat.getLocation / getLocationDimension 或来源适配器.location', result: '解析为本次流程地点；缺失时进入失败分支' }, parameters: [
            parameter('location_id', '结果地点标识', 'string', { required: true }), parameter('location_name', '已有地点名称', 'string', { required: true }),
            parameter('fallback_name', '缺失时的备用地点名称', 'string'), parameter('source_adapter', '脚本兼容适配器', 'string')] },
        { id: 'speak', name: '随机台词', version: 1, runtime: { kind: 'fsm_primitive', instantaneous: true, provider: 'World Director', api: '共享广播入口或来源适配器.say', result: '提交台词请求；遵守原广播器忙碌让位策略' }, parameters: [
            parameter('barks', '台词（每行一条）', 'string_list', { default: [] }), parameter('source_adapter', '脚本兼容适配器', 'string')] },
        { id: 'play_sound', name: '播放音效', version: 1, runtime: { kind: 'fsm_primitive', instantaneous: true, provider: 'World Director', api: 'level.playSound 或来源适配器.sound', result: '提交音效调用；调用异常进入失败分支' }, parameters: [
            parameter('sound_id', '音效 ResourceLocation', 'string', { required: true }), parameter('pitch', '音调', 'number', { required: true, min: 0, exclusive_min: true, max: 4 }), parameter('source_adapter', '脚本兼容适配器', 'string')] },
        { id: 'record_activity', name: '记录活动上下文', version: 1, runtime: { kind: 'fsm_primitive', instantaneous: true, provider: 'World Director', api: '来源适配器.activity', result: '记录原脚本活动上下文；缺适配器时拒绝执行' }, parameters: [
            parameter('summary', '活动文本', 'string', { required: true }), parameter('event_key', '活动事件键', 'string', { required: true }), parameter('source_adapter', '脚本兼容适配器', 'string', { required: true })] },
        { id: 'hold_presentation', name: '姿态驻留与条件退出', version: 1, runtime: { kind: 'fsm_primitive', provider: 'World Director', api: 'presentation / maintainPresentation / releasePresentation', result: '保持 running，直到时长或结束条件；事件跳转、停止和重载均清理本次表现' }, parameters: [
            parameter('preset', 'YSM 预设', 'string', { option_source: 'ysm_presets', integration: { id: 'ysm', name: 'YSM' } }),
            presetDuration,
            parameter('posture', '姿态', 'enum', { default: 'keep', options: [{ id: 'keep', name: '保持' }, { id: 'sit', name: '坐下' }, { id: 'stand', name: '站起' }] }),
            parameter('duration_ticks', '驻留时长', 'integer', { min: 0, max: 72000, unit: 'tick' }), parameter('until_condition', '结束条件', 'condition'),
            parameter('tags', '驻留标签（每行一条）', 'string_list', { default: [] }), parameter('retry_sit_ticks', '重新入座间隔', 'integer', { min: 1, max: 72000, unit: 'tick' }),
            parameter('yaw_interval_ticks', '转向间隔', 'integer', { min: 1, max: 72000, unit: 'tick' }), parameter('yaw_step', '每次转向角度', 'number'),
            parameter('lock_movement', '驻留期间锁定移动 Goal', 'boolean', { default: false }), parameter('source_adapter', '脚本兼容适配器', 'string')] },
        { id: 'cchat_boss_battle', name: '首领生成与战斗', version: 1,
            execution: { contexts: ['fsm', 'scene', 'story'], actor: 'required', resources: ['body'] },
            runtime: { kind: 'fsm_primitive', provider: 'CreatureChat', api: 'bossBattle', result: '生成敌对首领并等待击败' },
            parameters: [
                parameter('entity_type', '首领实体类型', 'string', { default: 'youkaishomecoming:rumia' }),
                parameter('timeout_ticks', '超时时间(tick)', 'integer', { default: 12000, min: 200, max: 72000 }),
                parameter('spawn_distance', '生成距离', 'number', { default: 5.0, min: 1.0, max: 32.0 })
            ] },
        { id: 'search_block', name: '搜索方块', version: 1,
            runtime: { kind: 'location', provider: 'KubeJS', contract: 'location_search',
                api: 'level.getBlock + BlockPos', source_script: 'creaturechat_reimu_feed_quest.js', source_function: 'scanNearBlock',
                result: '有界分帧搜索；记录最近候选与安全站立坐标，路径可达性由 gotoPosition 确认' },
            parameters: [parameter('block_id', '方块 ID', 'string', { required: true }),
                parameter('location_id', '结果地点标识', 'string', { required: true }),
                parameter('search_origin', '搜索中心', 'enum', { default: 'actor', options: [{ id: 'actor', name: '执行实体' }, { id: 'observer', name: '观察玩家' }] }),
                parameter('radius', '水平搜索半径', 'integer', { default: 16, min: 1, max: 32, unit: '格',
                    source_script: 'creaturechat_structure_location.js', source_constant: 'DINING_SCAN_RADIUS_NEAR' }),
                parameter('min_y', '相对最低高度', 'integer', { default: -2, min: -32, max: 32, unit: '格', source_constant: 'center.y - 2' }),
                parameter('max_y', '相对最高高度', 'integer', { default: 2, min: -32, max: 32, unit: '格', source_constant: 'center.y + 2' }), timeout] },
        { id: 'remember_location', name: '保存搜索地点', version: 1,
            runtime: { kind: 'location', provider: 'CreatureChat', contract: 'location_remember', api: 'PlaceRegistryService.upsertAndGrant / get (ID + name)',
                source_script: 'cchat_action_host.js', source_function: 'rememberLocation',
                result: '写入角色与资产隔离的地点；失败或取消回滚本次写入，成功保留' },
            parameters: [parameter('location_id', '地点标识', 'string', { required: true })] },
        { id: 'forget_location', name: '遗忘已保存地点', version: 1,
            runtime: { kind: 'location', provider: 'CreatureChat', contract: 'location_forget',
                api: 'PlaceRegistryService.removePlace / get (scoped ID)',
                result: '仅删除当前角色、当前资产名下的地点；不存在时幂等成功；不停止其他导航' },
            parameters: [parameter('location_id', '地点标识', 'string', { required: true })] },
        { id: 'approach_target', name: '原生导航 Goal · gotoPosition', version: 1,
            runtime: { kind: 'goal', provider: 'CreatureChat', api: 'CChat.gotoPosition',
                call: 'CChat.gotoPosition(actor_uuid, x, y, z, speed, radius, timeout_ticks)',
                result: 'navigationId（到达/失败事件）' },
            parameters: target.concat([speed, radius, timeout]) },
        { id: 'talk_to_npc', name: 'NPC 交谈', version: 1, uses_target: true, parameters: [
            parameter('locomotion_mode', '身位策略', 'enum', { default: 'APPROACH_AND_FACE', options: [{ id: 'APPROACH_AND_FACE', name: '走近交谈' }, { id: 'RECALL_TARGET', name: '召回对方' }] }),
            parameter('topic', '话题', 'string'), parameter('context_prompt', '上下文', 'string', { multiline: true }),
            parameter('chunk_turns', '每切片发言上限', 'string', { default: '3-5', required: true }),
            parameter('max_chunks', '最多切片数', 'integer', { default: 3, min: 1, max: 10, required: true }),
            parameter('min_interval_ms', '相邻发言最低间隔', 'integer', { default: 0, min: 0, max: 60000, unit: '毫秒' }),
            parameter('allow_player_interrupt', '允许玩家插话重引导', 'boolean', { default: true, required: true }),
            parameter('reply_window_ms', '额外接话等待（0关闭候选）', 'integer', { default: 10000, min: 0, max: 60000, unit: '毫秒' }),
            Object.assign({}, speed, { name: '走近速度' }), radius, timeout] },
        { id: 'wait', name: '等待', version: 1, parameters: [Object.assign({}, duration, { name: '等待时长', default: 20 })] },
        { id: 'wait_condition', name: '等待条件', version: 1, parameters: [parameter('condition', '条件', 'condition', { required: true, default: { type: 'player_nearby', radius: 16 } })] },
        { id: 'play_animation', name: '姿态与动画预设', version: 1, parameters: [parameter('preset', 'YSM 预设', 'string', { option_source: 'ysm_presets', integration: { id: 'ysm', name: 'YSM' } }),
            presetDuration,
            parameter('posture', '姿态', 'enum', { default: 'keep', options: [{ id: 'keep', name: '保持' }, { id: 'sit', name: '坐下' }, { id: 'stand', name: '站起' }] }), duration] },
        { id: 'meal_action', name: '进食驻留计时', version: 1, parameters: [duration] },

        // Source implementation and public acceptance are separate. Only the
        // permissioned diagnostic runner may exercise these pending acceptance.
        {
            id: 'cmdcam_start_scene', name: 'CMDCam · 播放镜头场景', version: 2, implemented: false, implementation_available: true, acceptance_verified: false,
            disabled_reason: 'KubeJS 可选镜头兼容层已提供；等待调用方实机验收，仅管理员诊断入口可执行',
            integration: { id: 'cmdcam', name: 'CMDCam' },
            runtime: { kind: 'camera', provider: 'CMDCam', api: 'CameraScripts (optional scripting API)',
                call: 'KubeJS camera compatibility adapter', result: '全部观看者 NATURAL_END 且 cleanupConfirmed 才成功；拒绝或未确认使批次失败并清理其余玩家', completion: 'per_player_runtime' },
            parameters: [
                parameter('scene_name', '镜头场景名称', 'string'),
                parameter('scene_revision', '镜头资产修订（空白时读取当前版本）', 'string'),
                parameter('mode', '播放模式', 'enum', { default: 'path', options: [
                    { id: 'path', name: '路径场景' }, { id: 'tracking', name: '跟踪场景' },
                    { id: 'preset_closeup', name: '预设特写' }, { id: 'preset_shoulder', name: '预设肩后' }
                ] }),
                parameter('target_selector', '目标选择器（唯一活体）', 'string'),
                parameter('players_selector', '观看玩家选择器', 'string', { required: true }),
                parameter('duration_ms', '覆盖时长', 'integer', { min: 1, max: 3600000, unit: 'ms' }),
                parameter('loop', '循环覆盖（空白保留场景值）', 'integer', { min: -1, max: 2147483647 }),
                parameter('options', 'CMDCam 参数（时间必须带 ms/s/t）', 'string_list', { default: [] })
            ]
        },
        {
            id: 'cmdcam_stop_scene', name: 'CMDCam · 停止镜头场景', version: 2, implemented: false, implementation_available: true, acceptance_verified: false,
            disabled_reason: '按原运行归属停止并监督清理；等待调用方实机验收',
            integration: { id: 'cmdcam', name: 'CMDCam' },
            runtime: { kind: 'camera', provider: 'CMDCam', api: 'CameraRuntime.control(owner, handle, STOP)', result: '保留原观看者和句柄，全部确认清理后结束', completion: 'per_player_runtime' },
            parameters: [parameter('camera_execution_id', '原镜头执行 ID', 'string', { required: true })]
        },
        {
            id: 'jev_evaluate', name: 'JEV · 语义决策', version: 1, implemented: true,
            disabled_reason: '',
            integration: { id: 'jev', name: 'JEV（脚本扩展）' },
            execution: { contexts: ['fsm', 'scene', 'story'], actor: 'required', resources: [] },
            runtime: { kind: 'script_capability', provider: '脚本注册',
                api: 'registered JEV decision adapter',
                contract: 'jev_decision_v1',
                result: '决策器必须返回 success 或 fallback；超时、取消和重载均清理请求',
                completion: 'decision_receipt' },
            parameters: [
                parameter('decision_id', '决策注册 ID', 'string', { required: true }),
                parameter('prompt', '判定提示词', 'string', { required: true, multiline: true }),
                parameter('context_keys', '上下文键（每行一条）', 'string_list', { default: [] }),
                parameter('timeout_ticks', '决策超时', 'integer', { default: 200, min: 1, max: 72000, unit: 'tick' })
            ]
        },

        // CreatureChat behavior API / native Goal adapters. These are kept
        // separate from one-shot gotoPosition so the editor can show their
        // delegated, cancellable or persistent semantics honestly.
        behavior('cchat_follow_player', 'CreatureChat · 跟随玩家', 'FOLLOW', [behaviorTarget, behaviorHint]),
        behavior('cchat_unfollow_player', 'CreatureChat · 停止跟随', 'UNFOLLOW', [behaviorTarget, behaviorHint]),
        behavior('cchat_protect_entity', 'CreatureChat · 护卫对象', 'PROTECT', [behaviorTarget, behaviorHint]),
        behavior('cchat_unprotect_entity', 'CreatureChat · 停止护卫', 'UNPROTECT', [behaviorTarget, behaviorHint]),
        behavior('cchat_flee_player', 'CreatureChat · 逃离观察玩家', 'FLEE', []),
        behavior('cchat_unflee_player', 'CreatureChat · 停止逃离', 'UNFLEE', []),
        Object.assign(behavior('cchat_attack_player', 'CreatureChat · 攻击观察玩家', 'ATTACK', []), {
            implemented: false,
            disabled_reason: 'CreatureChat 当前没有对称的 UNATTACK 入口，等待可验证的清理 API'
        }),
        behavior('cchat_spar', 'CreatureChat · 发起切磋', 'SPAR', [behaviorTarget, behaviorHint]),
        behavior('cchat_unspar', 'CreatureChat · 停止切磋', 'UNSPAR', [behaviorTarget, behaviorHint]),
        behavior('cchat_request_gift', 'CreatureChat · 请求展示礼物', 'REQUEST_GIFT', []),
        behavior('cchat_give_gift', 'CreatureChat · 返还礼物', 'GIVE_GIFT', [itemHint]),
        behavior('cchat_drop_item', 'CreatureChat · 丢弃物品', 'DROP_ITEM', [itemHint]),
        behavior('cchat_remember_position', 'CreatureChat · 保存当前位置', 'REMEMBER_POSITION', [locationName]),
        behavior('cchat_goto_saved_position', 'CreatureChat · 前往已保存地点', 'GOTO_POSITION', [locationName], {
            completion: 'navigation', result: '等待对应 navigationId 的到达/失败事件；原生 Goal 释放后再进入下一个节点' }),
        behavior('cchat_lead_to_saved_position', 'CreatureChat · 带玩家前往地点', 'GOTO_POSITION_LEAD', [locationName], {
            completion: 'navigation', result: '等待对应 navigationId 的到达/失败事件；原生 Goal 释放后再进入下一个节点' }),
        {
            id: 'yh_flight_companion', name: 'YH · 伴飞跟随（持续运行）', version: 4,
            integration: { id: 'youkai_homecoming', name: 'Youkai Homecoming' },
            parameters: [parameter('companion_ref', '伴飞玩家', 'enum', {
                default: 'nearest', options: [
                    { id: 'observer', name: '观察玩家' },
                    { id: 'target', name: '目标绑定槽位' },
                    { id: 'entity_state', name: '状态源实体的伴飞玩家' },
                    { id: 'entry_state', name: '进入条件匹配实体的伴飞玩家' },
                    { id: 'nearest', name: '由 Goal 寻找最近玩家' }
                ]
            }), parameter('leader_condition', '关联实体状态', 'condition', { visible_when: { companion_ref: 'entity_state' } }),
                parameter('locomotion_mode', '步飞切换', 'enum', { default: 'FLIGHT_ONLY', options: [
                    { id: 'FLIGHT_ONLY', name: '持续使用伴飞 Goal' }, { id: 'MATCH_LEADER', name: '同步关联实体的飞行 / 步行' }
                ] }), parameter('movement_mode', '移动方式', 'enum', { translations: { en: 'Movement mode' }, options: [
                    { id: '', name: '使用 YH 配置', translations: { en: 'Use YH config' } }, { id: 'STEER', name: '平滑直线跟随', translations: { en: 'Smooth direct tracking' } },
                    { id: 'STEER_AVOIDANCE', name: '平滑飞行（局部避障）', translations: { en: 'Smooth steering with local avoidance' } },
                    { id: 'LOCK_TO_TARGET', name: '锁定目标位置（忽略速度上限）', translations: { en: 'Lock to target (ignores speed cap)' } }
                ] }), parameter('configure_flight', '覆盖 YH 伴飞配置', 'boolean', { default: false, translations: { en: 'Override YH flight settings' } }),
                parameter('target_mode', '目标坐标模式', 'enum', { visible_when: { configure_flight: true }, translations: { en: 'Target frame' }, options: [
                    { id: '', name: '使用 YH 配置', translations: { en: 'Use YH config' } },
                    { id: 'LEGACY', name: '原有轨道', translations: { en: 'Original orbit' } },
                    { id: 'PLAYER_LOCAL', name: '玩家方向偏移（X 右 / Y 上 / Z 前）', translations: { en: 'Player-local offset (X right / Y up / Z forward)' } },
                    { id: 'PLAYER_WORLD', name: '玩家位置加世界轴偏移', translations: { en: 'Player position plus world-axis offset' } },
                    { id: 'ABSOLUTE', name: '绝对世界坐标', translations: { en: 'Absolute world position' } }
                ] }), parameter('x', '目标 / 偏移 X', 'number', { visible_when: { configure_flight: true }, translations: { en: 'Target / offset X' } }),
                parameter('y', '目标 / 偏移 Y', 'number', { visible_when: { configure_flight: true }, translations: { en: 'Target / offset Y' } }),
                parameter('z', '目标 / 偏移 Z', 'number', { visible_when: { configure_flight: true }, translations: { en: 'Target / offset Z' } }),
                parameter('dimension', '绝对目标维度', 'string', { visible_when: { configure_flight: true, target_mode: 'ABSOLUTE' }, translations: { en: 'Absolute target dimension' } }),
                parameter('max_speed', '平滑飞行速度上限', 'number', { min: 0.01, max: 4, unit: 'blocks/tick', visible_when: { configure_flight: true }, translations: { en: 'Maximum steering speed' } }),
                parameter('update_interval_ticks', '目标采样间隔', 'integer', { min: 1, max: 200, unit: 'tick', visible_when: { configure_flight: true }, translations: { en: 'Target sample interval' } }),
                parameter('facing_mode', '朝向方式', 'enum', { visible_when: { configure_flight: true }, translations: { en: 'Facing mode' }, options: [
                    { id: '', name: '使用 YH 配置', translations: { en: 'Use YH config' } }, { id: 'TRAVEL', name: '沿移动方向', translations: { en: 'Travel direction' } },
                    { id: 'PLAYER_BODY', name: '同步玩家身体方向', translations: { en: 'Player body direction' } },
                    { id: 'PLAYER_VIEW', name: '同步玩家视线方向', translations: { en: 'Player view direction' } }, { id: 'KEEP', name: '保持当前朝向', translations: { en: 'Keep facing' } }
                ] }), parameter('until_condition', '结束条件', 'condition'), timeout],
            runtime: { kind: 'compat_goal', provider: 'Youkai Homecoming',
                api: 'YoukaiFlyCompanionGoal + YHCompanion API v2',
                call: 'YHCompanion.activate(entity, owner, playerUuid, settingsJson)',
                result: '等待原版 GoalSelector 根据 YH 配置启动；结束时调用 deactivate 清理配置',
                completion: 'condition', contract: 'yh_flight_companion' }
        },
        {
            id: 'yh_flight_companion_stop', name: 'YH · 停止伴飞', version: 1,
            integration: { id: 'youkai_homecoming', name: 'Youkai Homecoming' },
            parameters: [],
            runtime: { kind: 'compat_goal', provider: 'Youkai Homecoming',
                api: 'YoukaiFlyCompanionGoal + YHCompanion API v2',
                call: 'YHCompanion.deactivate(entity, owner)',
                result: '清除 YH 自有伴飞配置，原版 GoalSelector 自然停止', contract: 'yh_flight_companion' }
        }
    ];
    // Version 3 is an explicit fixed-binding atom. Version 2 selectors retain
    // their existing contract; neither version silently migrates to the other.
    var boundCamera = copy(builtins.filter(function (d) { return d.id === 'cmdcam_start_scene'; })[0]);
    boundCamera.id = 'cmdcam_start_bound'; boundCamera.version = 3;
    boundCamera.name = 'CMDCam · 固定绑定镜头';
    boundCamera.implemented = true;
    boundCamera.disabled_reason = '';
    boundCamera.runtime.note = '仅在已授权 Scene/Story 的镜头轨道执行；普通日常 FSM 不接管镜头。实机验收与接口可执行状态分别记录。';
    boundCamera.parameters = boundCamera.parameters.filter(function (p) { return p.id !== 'target_selector' && p.id !== 'players_selector'; });
    boundCamera.parameters.forEach(function (p) { if (p.id === 'scene_revision') p.name = '镜头资产修订（保存场景必填）'; });
    boundCamera.parameters.push(parameter('scene_source', '镜头资产来源', 'enum', { options: [
        { id: 'WORLD_JSON', name: '世界 JSON' }, { id: 'WORLD_NBT', name: '世界 NBT' }, { id: 'GLOBAL_JSON', name: '全局 JSON' }
    ] }));
    boundCamera.parameters.push(parameter('soft_release', '移动、暂停菜单或受伤时释放镜头', 'boolean', { default: false }));
    builtins.push(boundCamera);
    // Legacy navigation actions have binding/presentation fields outside this
    // descriptor. Validate the additive conversation settings independently.
    function talkOptions(action) {
        var descriptor = builtins.filter(function (d) { return d.id === 'talk_to_npc'; })[0];
        var result = {};
        descriptor.parameters.filter(function (p) { return p.id === 'chunk_turns' || p.id === 'max_chunks' || p.id === 'min_interval_ms' || p.id === 'allow_player_interrupt' || p.id === 'reply_window_ms'; }).forEach(function (p) {
            result[p.id] = action[p.id] === undefined ? p.default : action[p.id];
            checkValue(p, result[p.id]);
        });
        var turns = /^(\d+)(?:\s*[-~至到]\s*(\d+))?$/.exec(result.chunk_turns.trim());
        if (!turns || Number(turns[1]) < 2 || Number(turns[1]) > 8 ||
            turns[2] && (Number(turns[2]) < Number(turns[1]) || Number(turns[2]) > 8))
            throw new Error('每切片发言上限需要 2–8 的整数或递增范围，如 3-5');
        return result;
    }
    function cameraOptions(a) {
        if (['path','tracking','preset_closeup','preset_shoulder'].indexOf(a.mode) < 0) throw new Error('Invalid camera mode');
        var path = a.mode === 'path', tracking = a.mode === 'tracking', template = path || tracking;
        if (template && !a.scene_name) throw new Error('Saved scene required');
        if (!template && (a.scene_name || a.scene_revision || a.scene_source)) throw new Error('Presets reject scene/revision/source');
        if (a.type === 'cmdcam_start_bound' && template && (!a.scene_revision || !a.scene_source)) throw new Error('Fixed camera requires source and revision');
        if (a.type !== 'cmdcam_start_bound' && !path && !a.target_selector) throw new Error('Explicit target required');
        if (path && a.target_selector) throw new Error('PATH rejects target');
        if (!path && a.loop != null) throw new Error('Loop is PATH only');
        if (path && (a.options || []).length) throw new Error('PATH rejects options');
        var ranges = { distance:[0.2,64], distance_scale:[0.05,20], fov:[10,170], damping:[0,5000], pitch_follow:[0,1], yaw_follow:[0,1], pitch_offset:[-90,90], yaw_offset:[-180,180], height_factor:[0,1], offset_x:[-64,64], offset_y:[-64,64], offset_z:[-64,64], enter_duration:[0,10000], exit_duration:[0,10000] };
        var result = {};
        (a.options || []).forEach(function (line) {
            var parts = /^([a-z_]+)=([^\s=]+)$/.exec(line.trim());
            if (!parts) throw new Error('Invalid camera option: ' + line);
            var key = parts[1] === 'return_duration' ? 'exit_duration' : parts[1], value = parts[2];
            if (Object.prototype.hasOwnProperty.call(result,key)) throw new Error('Duplicate camera option: ' + key);
            if (key === 'duration') throw new Error('Use duration_ms; options duration conflicts with the typed field');
            if (key === 'distance' && tracking || key === 'distance_scale' && !tracking) throw new Error('Option not supported for mode: ' + key);
            if (key === 'enter_style' || key === 'exit_style') {
                if (['cut','smooth','fade'].indexOf(value) < 0) throw new Error('Invalid transition style');
            } else if (key === 'fade_color') {
                if (!/^(black|white|#[0-9a-fA-F]{6})$/.test(value)) throw new Error('Invalid fade color');
            } else if (key === 'nogui') {
                if (!/^[01]$/.test(value)) throw new Error('nogui requires 0/1');
            } else {
                if (!ranges[key]) throw new Error('Unknown camera option: ' + key);
                if (['damping','enter_duration','exit_duration'].indexOf(key) >= 0) {
                    var time = /^(\d+(?:\.\d+)?)(ms|s|t)$/.exec(value);
                    if (!time) throw new Error('Explicit time unit required (ms/s/t): ' + key);
                    value = Number(time[1]) * (time[2] === 's' ? 1000 : time[2] === 't' ? 50 : 1);
                    if (!Number.isSafeInteger(value)) throw new Error('Time must resolve to integer milliseconds');
                } else value = Number(value);
                if (!Number.isFinite(value) || value < ranges[key][0] || value > ranges[key][1]) throw new Error('Camera option out of range: ' + key);
            }
            result[key] = value;
        });
        return result;
    }
    function createRegistry(options, sharedEntries) {
        options = options || {};
        var entries = sharedEntries || {};
        if (!sharedEntries) builtins.forEach(function (d) { entries[d.id] = { descriptor: checkDescriptor(d), builtin: true, implemented: d.implemented !== false }; });
        function canExecute(id) { var e = entries[id]; return !!e && (e.implemented || options.camera_diagnostics === true && e.descriptor.runtime && e.descriptor.runtime.kind === 'camera'); }
        return {
            // Share live world registrations and executors, but keep admission
            // options local to the trusted diagnostic view.
            withOptions: function (overrides) { return createRegistry(Object.assign({}, options, overrides), entries); },
            canExecute: canExecute,
            register: function (descriptor, executor) {
                var d = checkDescriptor(descriptor);
                if (entries[d.id]) throw new Error('Duplicate capability: ' + d.id);
                var implemented = !!executor && executor.implemented !== false;
                if (implemented && ['start', 'tick', 'cleanup'].some(function (k) { return typeof executor[k] !== 'function'; }))
                    throw new Error('Executor requires start, tick and cleanup');
                entries[d.id] = { descriptor: d, executor: executor, implemented: implemented, builtin: false };
                return d.id;
            },
            get: function (id) { return entries[id]; },
            catalog: function () { return { schema_version: 1, actions: Object.keys(entries).map(function (id) {
                var e = entries[id]; return Object.assign(copy(e.descriptor), { builtin: e.builtin, implemented: e.implemented });
            }) }; },
            normalize: function (action) {
                var e = entries[action.type];
                if (!canExecute(action.type)) throw new Error('Capability unavailable: ' + action.type);
                return normalize(e.descriptor, action);
            }
        };
    }
    // Only descriptors from the installed registry control resource admission.
    // Legacy/custom registrations without metadata retain conservative body claims.
    function executionProfile(d) {
        if (d.execution) return copy(d.execution);
        if (d.runtime && d.runtime.kind === 'numeric') return { contexts:['fsm','scene','story'], actor:'none', resources:[] };
        if (d.id.indexOf('cmdcam_') === 0) return { contexts:d.id === 'cmdcam_start_bound' ? ['fsm','scene','story'] : ['fsm'], actor:'none', resources:['camera'] };
        return { contexts:['fsm','scene','story'], actor:'required', resources:['speak','play_sound','record_activity'].indexOf(d.id) >= 0 ? ['display'] : ['body'] };
    }
    root.CchatCapabilityContract = { createRegistry: createRegistry, checkDescriptor: checkDescriptor, normalize: normalize, defaults: defaults, parameterIntegration: parameterIntegration, cameraOptions: cameraOptions, talkOptions: talkOptions, executionProfile:executionProfile, checkValue:checkValue };
    root.cchatCapabilities = createRegistry();
})(typeof global !== 'undefined' ? global : globalThis);
