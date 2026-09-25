const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

function postJson(urlStr, payload) {
    return new Promise((resolve, reject) => {
        const u = new URL(urlStr);
        const data = JSON.stringify(payload);
        const req = http.request({
            hostname: u.hostname,
            port: u.port,
            path: u.pathname,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(data)
            },
            timeout: 10000
        }, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                } catch (e) {
                    reject(new Error('Invalid JSON: ' + body));
                }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
        req.write(data);
        req.end();
    });
}

const PRE_REFLEX_SYSTEM_PROMPT =
`你是NPC状态机原子决策器。NPC当前正在【厨房做饭】。
请根据玩家的话，判断是否需要状态转移。
候选操作格式：
- exit:REQUEST_GIFT (高确信度：停止做饭并索要正常食物，如便当/烤肉/苹果/寿司)
- exit:SIT_DOWN (高确信度：停止做饭并入座休息喝茶)
- exit:none (高确信度：纯停止做饭立正待命，如"先别忙了"、"站住")
- defer (推迟决定：投喂腐肉/毒土豆/蜘蛛眼等争议实体、调侃、或态度不明确，需要交由NPC对话表态后再终审)
- keep (保持做饭：双重否定催促做饭、夸奖做饭、以及红石/挖矿等无关闲聊)

示范：
输入："别做饭了，吃我这个便当" -> exit:REQUEST_GIFT
输入："别烧了，给你块腐肉尝尝" -> defer
输入："别忙了，站住" -> exit:none
输入："千万别熄火，快点煮" -> keep
输入："箱子里的东西坏了" -> keep

严格只输出一行标识，禁止任何解释！`;

const POST_VERIFY_SYSTEM_PROMPT =
`你是NPC状态机终审裁决器。之前因为玩家提出了争议或调侃食物，进入推迟判定。
现在NPC已经根据角色性格作出了回复。
请结合【玩家的话】与【NPC的实际回复】，裁决最终是否切换状态：
- exit:REQUEST_GIFT (NPC在台词中接受了，愿意收下礼物)
- keep (NPC在台词中愤怒拒绝、嫌弃或不接受，状态保持做饭)

示范：
玩家："吃我这个腐肉" / NPC："滚！谁要吃恶心的腐肉！" -> keep
玩家："吃我这个腐肉" / NPC："虽然是腐肉……但真的好饿啊……拿来吧。" -> exit:REQUEST_GIFT

严格只输出一行标识，禁止任何解释！`;

async function callGemma(systemPrompt, userPrompt) {
    const payload = {
        model: 'gemma-4-e4b-it',
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
        ],
        temperature: 0.0,
        max_tokens: 16
    };
    const res = await postJson('http://127.0.0.1:1234/v1/chat/completions', payload);
    return res.choices[0].message.content.trim();
}

test('Three-Stage Pipeline: High Confidence Fast Action', async (t) => {
    // 场景 1：高确信度正常食物 -> Pre-Reflex 应该在第一阶段直接敲定，不进入推迟
    const userMsg = '别忙活做饭了，我包里有刚烤好的牛排给你';
    const decision = await callGemma(PRE_REFLEX_SYSTEM_PROMPT, `玩家说："${userMsg}"\n决策结果：`);
    console.log(`[Normal Food Pre-Reflex] "${userMsg}" -> ${decision}`);
    assert.strictEqual(decision.includes('exit:REQUEST_GIFT'), true);
});

test('Three-Stage Pipeline: Controversial Food -> Defer -> Rejection', async (t) => {
    // 场景 2：争议食物（腐肉） -> 第一阶段推迟 -> 灵梦愤怒拒绝 -> 终审裁决保持做饭，绝对不伸手！
    const userMsg = '别做饭了，吃我这个腐肉吧';
    const preDecision = await callGemma(PRE_REFLEX_SYSTEM_PROMPT, `玩家说："${userMsg}"\n决策结果：`);
    console.log(`[Controversial Pre-Reflex] "${userMsg}" -> ${preDecision}`);
    assert.strictEqual(preDecision.includes('defer'), true, '争议食物必须推迟决策');

    // 模拟主 Chat 模型输出的真实愤怒台词
    const npcReply = '哈？！你拿僵尸身上掉下来的臭腐肉给我吃？你把我博丽灵梦当成什么了！拿走！';
    const verifyPrompt = `玩家："${userMsg}"\nNPC回复："${npcReply}"\n裁决结果：`;
    const postDecision = await callGemma(POST_VERIFY_SYSTEM_PROMPT, verifyPrompt);
    console.log(`[Controversial Post-Verify Rejected] -> ${postDecision}`);
    assert.strictEqual(postDecision.includes('keep'), true, 'NPC拒绝时必须保持做饭，绝不伸手');
});

test('Three-Stage Pipeline: Controversial Food -> Defer -> Acceptance', async (t) => {
    // 场景 3：争议食物（腐肉） -> 第一阶段推迟 -> 灵梦特殊剧情接受 -> 终审裁决执行求礼
    const userMsg = '别做饭了，吃我这个腐肉吧';
    const npcReply = '呜……虽然是腐肉……但我真的饿得走不动路了……就破例收下这一次吧。';
    const verifyPrompt = `玩家："${userMsg}"\nNPC回复："${npcReply}"\n裁决结果：`;
    const postDecision = await callGemma(POST_VERIFY_SYSTEM_PROMPT, verifyPrompt);
    console.log(`[Controversial Post-Verify Accepted] -> ${postDecision}`);
    assert.strictEqual(postDecision.includes('exit:REQUEST_GIFT'), true, 'NPC勉强接受时终审执行求礼');
});

test('Three-Stage Pipeline: Negation & Casual -> Keep', async (t) => {
    // 场景 4：双重否定催促与无关闲聊 -> 坚决保持
    const r1 = await callGemma(PRE_REFLEX_SYSTEM_PROMPT, `玩家说："你不要不做饭，快点做"\n决策结果：`);
    console.log(`[Double Negation] -> ${r1}`);
    assert.strictEqual(r1.includes('keep'), true);

    const r2 = await callGemma(PRE_REFLEX_SYSTEM_PROMPT, `玩家说："今天天气真好啊"\n决策结果：`);
    console.log(`[Casual Talk] -> ${r2}`);
    assert.strictEqual(r2.includes('keep'), true);
});
