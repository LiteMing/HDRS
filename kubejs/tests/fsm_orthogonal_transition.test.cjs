const test = require('node:test');
const assert = require('node:assert/strict');

// 提取脚本中的解析核心进行纯逻辑单测
function parseFsmTagFromText(text) {
    if (!text) return null;
    var plan = { need_transition: false, exit_current: false, enter_action: null };

    // 格式 1：JSON 形式 %%fsm:{...}%%
    var jsonRegex = /%%fsm:(\{.*?\})%%/;
    var jsonMatch = text.match(jsonRegex);
    if (jsonMatch && jsonMatch[1]) {
        try {
            var parsed = JSON.parse(jsonMatch[1]);
            plan.need_transition = true;
            plan.exit_current = !!(parsed.exit || parsed.exit_current);
            plan.enter_action = parsed.enter || parsed.enter_action || null;
            return plan;
        } catch (e) {}
    }

    // 格式 2：简洁键值形式 %%fsm:exit,REQUEST_GIFT%% 或 %%fsm:exit%%
    var simpleRegex = /%%fsm:([a-zA-Z0-9_,+=]+)%%/;
    var simpleMatch = text.match(simpleRegex);
    if (simpleMatch && simpleMatch[1]) {
        var tokens = simpleMatch[1].split(/[,+]/);
        for (var i = 0; i < tokens.length; i++) {
            var tok = tokens[i].trim();
            if (tok.toLowerCase() === 'exit') {
                plan.need_transition = true;
                plan.exit_current = true;
            } else if (tok) {
                plan.need_transition = true;
                plan.enter_action = tok;
            }
        }
        if (plan.need_transition) return plan;
    }

    return null;
}

function cleanFsmTags(text) {
    if (!text) return text;
    return text.replace(/%%fsm:.*?%%/g, '').trim();
}

test('Orthogonal FSM: Tag Parsing & Decoupling', (t) => {
    // 1. JSON 格式：退出当前 + 进入新动作
    const t1 = parseFsmTagFromText('既然你都这么说了，那我就不客气啦！%%fsm:{"exit":true,"enter":"REQUEST_GIFT"}%%');
    assert.deepStrictEqual(t1, { need_transition: true, exit_current: true, enter_action: 'REQUEST_GIFT' });

    // 2. 紧凑格式：exit + REQUEST_GIFT
    const t2 = parseFsmTagFromText('好耶，有现成的便当！%%fsm:exit,REQUEST_GIFT%%');
    assert.deepStrictEqual(t2, { need_transition: true, exit_current: true, enter_action: 'REQUEST_GIFT' });

    // 3. 纯退出当前状态（立正待命，不进入新动作）
    const t3 = parseFsmTagFromText('好吧好吧，那我先停手。%%fsm:exit%%');
    assert.deepStrictEqual(t3, { need_transition: true, exit_current: true, enter_action: null });

    // 4. 纯进入新动作（原来处于空闲，直接进入就座）
    const t4 = parseFsmTagFromText('正好口渴了，喝杯热茶去。%%fsm:SIT_DOWN%%');
    assert.deepStrictEqual(t4, { need_transition: true, exit_current: false, enter_action: 'SIT_DOWN' });

    // 5. 无状态转移（普通对话，继续保持当前做饭）
    const t5 = parseFsmTagFromText('催什么催，火还没生旺呢！');
    assert.strictEqual(t5, null);
});

test('Orthogonal FSM: Clean Display Text', (t) => {
    const raw = '既然你都这么说了，那我就不客气啦！%%fsm:{"exit":true,"enter":"REQUEST_GIFT"}%%';
    const cleaned = cleanFsmTags(raw);
    assert.strictEqual(cleaned, '既然你都这么说了，那我就不客气啦！');
});

test('Orthogonal FSM: Lifecycle Hook Dispatch Simulation', (t) => {
    // 模拟状态机容器
    let cookingStopped = false;
    let sittingCleaned = false;
    let giftPresented = false;
    let satDown = false;

    const mockFSM = {
        hooks: {
            'cchat_reimu_cooking': () => { cookingStopped = true; },
            'cchat_reimu_sitting': () => { sittingCleaned = true; }
        },
        exitCurrentState: function(tags) {
            for (const tag of tags) {
                if (this.hooks[tag]) this.hooks[tag]();
            }
        },
        enterAction: function(actionId) {
            if (actionId === 'REQUEST_GIFT') giftPresented = true;
            if (actionId === 'SIT_DOWN') satDown = true;
        },
        applyTransition: function(tags, plan) {
            if (!plan || !plan.need_transition) return;
            if (plan.exit_current) this.exitCurrentState(tags);
            if (plan.enter_action) this.enterAction(plan.enter_action);
        }
    };

    // 场景：灵梦正在做饭 (tags 包含 cchat_reimu_cooking)，收到 exit + REQUEST_GIFT
    mockFSM.applyTransition(['cchat_reimu_cooking'], {
        need_transition: true,
        exit_current: true,
        enter_action: 'REQUEST_GIFT'
    });

    assert.strictEqual(cookingStopped, true, '做饭状态机应被优雅关闭');
    assert.strictEqual(giftPresented, true, '求礼投喂动作应被优雅激活');
    assert.strictEqual(sittingCleaned, false, '无关就座钩子不应被误触');
    assert.strictEqual(satDown, false, '未请求的就座动作不应被触发');
});
