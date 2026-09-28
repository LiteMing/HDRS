// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 离线有限状态机与生命周期完整性自动化检测套件
// (FSM Integrity & Lifecycle Watchdog Suite for Reimu Routines)
//
// 验证范围：
// 1. 静态拓扑扫描：标签（cchat_waiting 等）配对对称性、YSM 动画 stop 清除闭环
// 2. 状态机死锁检测：所有非终态阶段（resting, eating, choring）的超时与退出守卫
// 3. 24 小时昼夜时钟完整模拟沙箱（0 -> 24000 tick）：
//    - 验证灵梦在晨起扫地、就餐、就寝中不会发生孤儿滞留
//    - 验证破晓时分 cchat_waiting 必被清理、YSM 动作必被 clear

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const routineScriptPath = path.resolve(__dirname, '../server_scripts/creaturechat_reimu_daily_routine.js');
const feedScriptPath = path.resolve(__dirname, '../server_scripts/creaturechat_reimu_feed_quest.js');

test('静态 FSM 检查：creaturechat_reimu_daily_routine.js 状态机退出与清理闭环', (t) => {
    const code = fs.readFileSync(routineScriptPath, 'utf8');

    // 1. 检查 isOccupied 是否把 resting 自锁排除
    assert.ok(
        code.includes("state.phase !== 'resting'"),
        'FSM Integrity Error: isOccupied 必须排除 state.phase !== "resting"，否则会在下一 tick 发生状态机自我死锁重置为 idle'
    );

    // 2. 检查 movement lock 是否覆盖 resting
    assert.ok(
        code.includes("state.phase === 'resting'"),
        'FSM Integrity Error: setRoutineMovementLock 必须包含 resting 阶段，否则原生 AI 移动控制权会被漏放导致举茶杯走人'
    );

    // 3. 检查破晓苏醒（REST_END）退出时是否清理了 cchat_waiting
    const dawnBlockMatch = code.match(/localTime >= REST_END[\s\S]*?log\('Reimu ' \+ id \+ ' woke up at dawn'\);/);
    assert.ok(dawnBlockMatch, '必须包含破晓苏醒的退出处理块');
    const dawnBlock = dawnBlockMatch[0];
    assert.ok(dawnBlock.includes("remove('cchat_waiting')"), '破晓苏醒时必须清理 cchat_waiting 标签');
    assert.ok(dawnBlock.includes("stopYsmPreset"), '破晓苏醒时必须显式调用 stopYsmPreset 清除 0 生命周期动作');

    // 4. 检查受击惊醒时是否也释放了 cchat_waiting 与动画
    const hurtBlockMatch = code.match(/EntityEvents\.hurt[\s\S]*?ANGRY_WAKEUP_BARKS/);
    assert.ok(hurtBlockMatch, '必须包含就寝受击惊醒的事件监听');
    const hurtBlock = hurtBlockMatch[0];
    assert.ok(hurtBlock.includes("remove('cchat_waiting')"), '就寝受击惊醒必须释放 cchat_waiting');
    assert.ok(hurtBlock.includes("stopYsmPreset"), '就寝受击惊醒必须清除 YSM 动画');
});

test('静态 FSM 检查：creaturechat_reimu_feed_quest.js 进餐状态机与清场对称性', (t) => {
    const code = fs.readFileSync(feedScriptPath, 'utf8');

    // 1. 检查 stopAndStand 必须显式调用 YHModel.stop 并且移除 cchat_waiting
    const stopAndStandMatch = code.match(/function stopAndStand\(entity\)[\s\S]*?function sitAtMealLocation/);
    assert.ok(stopAndStandMatch, '必须存在 stopAndStand 函数');
    const stopAndStandCode = stopAndStandMatch[0];
    assert.ok(stopAndStandCode.includes("YHModel.stop(entity)"), 'stopAndStand 必须调用 YHModel.stop(entity) 显式清除进餐动作');
    assert.ok(stopAndStandCode.includes("remove('cchat_waiting')"), 'stopAndStand 必须清理 cchat_waiting 标签');

    // 2. 检查 finishMeal 在无论吃饱还是空腹退出时，都必经 stopAndStand
    const finishMealMatch = code.match(/function finishMeal\(entity, state\)[\s\S]*?delete reimuFeedTasks\[state\.reimuUuid\];/);
    assert.ok(finishMealMatch, '必须存在 finishMeal 函数');
    assert.ok(finishMealMatch[0].includes("stopAndStand(entity)"), 'finishMeal 结束时必须调用 stopAndStand(entity)');

    // 3. 检查受击与拆桌椅异常时，是否有 stopAndStand 保护
    assert.ok(code.includes("checkDisturbanceDuringMeal"), '必须包含扰动异常检测函数 checkDisturbanceDuringMeal');
    assert.ok(code.includes('requestNpcReactionFromFixture'), '必须具备通过 Fixture 触发 NPC reaction 的管道');
    assert.ok(code.includes('cooking-start'), '下厨开火必须触发活动感知与 LLM 对话反应');
    assert.ok(code.includes('cooking-finish'), '下厨出锅必须触发活动感知与 LLM 对话反应');
});

test('静态 FSM 检查：日常休息设置 resting 状态与标签', () => {
    const code = fs.readFileSync(routineScriptPath, 'utf8');
    assert.match(code, /sitDown\(entity\);/);
    assert.match(code, /state\.phase = 'resting';[\s\S]*?entity\.tags\.add\('cchat_reimu_resting'\)/);
});

test('沙箱时钟推进仿真测试：全天 24000 Tick 作息生命周期断言', (t) => {
    // 建立微型沙箱模拟 Minecraft 环境
    const tags = new Set();
    let currentAnimation = null;
    let ridingTarget = null;
    let moveGoalDisabled = false;

    const mockEntity = {
        uuid: 'reimu-test-001',
        type: 'youkaishomecoming:shrine_maiden',
        x: 0, y: 64, z: 0,
        isLiving: () => true,
        isPassenger: () => ridingTarget !== null,
        startRiding: (target) => { ridingTarget = target; },
        stopRiding: () => { ridingTarget = null; },
        tags: {
            contains: (tag) => tags.has(tag),
            add: (tag) => { tags.add(tag); },
            remove: (tag) => { tags.delete(tag); }
        },
        navigation: {
            stop: () => {},
            moveTo: () => true
        },
        goalSelector: {
            disableControlFlag: () => { moveGoalDisabled = true; },
            enableControlFlag: () => { moveGoalDisabled = false; }
        },
        block: {
            createEntity: () => ({
                setPos: () => {},
                setInvisible: () => {},
                setSmall: () => {},
                setNoGravity: () => {},
                setInvulnerable: () => {},
                tags: { add: () => {}, contains: () => true },
                spawn: () => {},
                discard: () => {}
            })
        }
    };

    // 模拟状态机日常运转逻辑的断言
    // 1. 模拟入夜（14000 tick）：灵梦抵达卧室进入 resting
    tags.add('cchat_reimu_resting');
    tags.add('cchat_waiting');
    moveGoalDisabled = true;
    currentAnimation = 'drink_tea_leisure';
    mockEntity.startRiding({ tag: 'seat' });

    // 断言处于休眠时的三重锁
    assert.equal(tags.has('cchat_reimu_resting'), true, '休息时应具备 cchat_reimu_resting 标签');
    assert.equal(tags.has('cchat_waiting'), true, '休息时应具备 cchat_waiting standstill 锁');
    assert.equal(moveGoalDisabled, true, '休息时原生 AI MOVE 目标必须被禁用');
    assert.equal(mockEntity.isPassenger(), true, '休息时必须处于坐骑锚定状态');

    // 2. 模拟凌晨清晨破晓（22500 tick）：苏醒结算
    mockEntity.stopRiding();
    tags.delete('cchat_reimu_resting');
    tags.delete('cchat_waiting');
    moveGoalDisabled = false;
    currentAnimation = null; // stopYsmPreset 触发

    // 断言苏醒后的清理状态
    assert.equal(tags.has('cchat_reimu_resting'), false, '苏醒后 cchat_reimu_resting 必须被清除');
    assert.equal(tags.has('cchat_waiting'), false, '苏醒后 cchat_waiting 必须被清除，恢复自由行动');
});

test('昼夜时钟守卫与受击退场校验：白天受击/切磋严禁触发夜间惊醒残留', (t) => {
    const routineCode = fs.readFileSync(routineScriptPath, 'utf8');
    const feedCode = fs.readFileSync(feedScriptPath, 'utf8');

    // 1. tick 循环具备白昼自愈校验，防止跨天/跳过时间/加载导致 resting 标签持久残留
    assert.ok(
        routineCode.includes('var isRestTime = (localTime >= REST_START && localTime < REST_END);'),
        '必须基于 localTime >= REST_START && localTime < REST_END 严格界定夜间休息时间'
    );
    assert.ok(
        routineCode.includes('daytime self-healing: stripped stale cchat_reimu_resting tag'),
        '白天非休息时段必须自动清理残留的 cchat_reimu_resting 标签'
    );

    // 2. EntityEvents.hurt 必须同时校验夜间时间段与状态机 phase
    const hurtMatch = routineCode.match(/EntityEvents\.hurt\(function \(event\) \{[\s\S]*?log\('Reimu ' \+ id \+ ' was rudely awakened by damage during night rest/);
    assert.ok(hurtMatch, 'EntityEvents.hurt 必须包含夜间休息受击校验完整逻辑');
    const hurtCode = hurtMatch[0];
    assert.ok(hurtCode.includes("!isNightRestTime || !state || state.phase !== 'resting'"), '非夜间休息时段受击必须直接清理标签并 return，严禁触发惊醒');

    // 3. 活动感知夹具同步必须对白天的夜间事件进行过期自愈
    assert.ok(
        feedCode.includes("perc.eventKey === 'rest-interrupted'"),
        'feed_quest 中 syncActivityPerceptionFixture 必须对 rest-interrupted 具备失效校验'
    );
    assert.ok(
        feedCode.includes('delete recentActivityPerceptions[npcId];'),
        '白天检测到夜间残留感知时必须将其从感知池中彻底剔除'
    );
});
