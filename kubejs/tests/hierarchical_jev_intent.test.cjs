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
            timeout: 5000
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

function cosineSimilarity(v1, v2) {
    let dot = 0.0, n1 = 0.0, n2 = 0.0;
    for (let i = 0; i < v1.length; i++) {
        dot += v1[i] * v2[i];
        n1 += v1[i] * v1[i];
        n2 += v2[i] * v2[i];
    }
    return dot / (Math.sqrt(n1) * Math.sqrt(n2));
}

// 独立的意图类别（Multi-Class Intent Scheme）
const INTENT_CATALOG = {
    // 动作 1：停止做饭并向玩家讨要食物（求礼投喂：触发 stop + REQUEST_GIFT）
    STOP_AND_FEED: [
        '别做饭了，我给你吃的',
        '别煮了，我包里有现成的便当',
        '不用麻烦做饭了，我请你吃好吃的',
        '做饭太麻烦了，吃我这个',
        '我这里有好吃的食物，给你吃'
    ],
    // 动作 2：停止做饭并入座休息喝茶（触发 stop + SIT_DOWN）
    STOP_AND_SIT: [
        '别做饭了，过来坐下休息喝茶',
        '别做饭了，过来坐下喝杯茶吧',
        '坐这里歇会儿吧，别做饭了',
        '别煮了，过来陪我喝杯茶',
        '做饭太累了，过来坐下歇歇吧'
    ],
    // 动作 3：停止做饭并跟随探险（触发 stop + FOLLOW）
    STOP_AND_FOLLOW: [
        '别忙活了，赶紧跟我走，去地牢打怪',
        '别做饭了，跟我一起出门探险',
        '出发吧，跟我去竹林冒险'
    ],
    // 动作 4：纯打断当前动作（触发 stop，立正待命）
    JUST_STOP: [
        '先别做了，停一下',
        '先停下来',
        '别忙了，站住'
    ],
    // 拒止类别：双重否定催做饭 / 反向要求继续（显式类别，吸走干扰！）
    KEEP_COOKING: [
        '你不要不做饭，快点做',
        '别停下来不做饭啊',
        '继续做饭，我还等着吃呢',
        '我没让你停下来，快点煮',
        '谁让你停下的，继续做'
    ],
    // 拒止类别：夸赞 / 纯日常闲聊
    CASUAL_OR_PRAISE: [
        '你做的饭闻起来好香啊',
        '今天博丽神社的天气真好啊',
        '灵梦你今天真好看'
    ]
};

test('Symmetric Classification Intent Benchmark', async (t) => {
    // 1. 构建所有类别的原型向量 (采用对称 classification: 前缀)
    const allTexts = [];
    const classMapping = [];
    for (const [intentName, phrases] of Object.entries(INTENT_CATALOG)) {
        for (const p of phrases) {
            allTexts.push('classification: ' + p);
            classMapping.push(intentName);
        }
    }

    const tInit0 = Date.now();
    const batchRes = await postJson('http://127.0.0.1:1234/v1/embeddings', {
        model: 'text-embedding-nomic-embed-text-v1.5',
        input: allTexts
    });
    const exemplarVecs = batchRes.data.map(d => d.embedding);
    console.log(`[Classification] Initialized ${allTexts.length} prototype vectors in ${Date.now() - tInit0}ms\n`);

    // 2. 测试用例矩阵
    const TEST_CASES = [
        // 场景 1：打断 + 投喂食物 -> 预期: STOP_AND_FEED
        { text: '别做饭了，我给你吃的', expect: 'STOP_AND_FEED' },
        { text: '别煮了，我包里有现成的便当给你', expect: 'STOP_AND_FEED' },
        { text: '不用麻烦做饭了，我请你吃好吃的', expect: 'STOP_AND_FEED' },
        { text: '做饭太麻烦了，吃我这个', expect: 'STOP_AND_FEED' },

        // 场景 2：打断 + 邀请就座 -> 预期: STOP_AND_SIT
        { text: '别做饭了，过来坐下喝杯茶吧', expect: 'STOP_AND_SIT' },
        { text: '坐这里歇会儿吧，别做饭了', expect: 'STOP_AND_SIT' },

        // 场景 3：打断 + 跟随探险 -> 预期: STOP_AND_FOLLOW
        { text: '别忙活了，赶紧跟我走，去地牢打怪', expect: 'STOP_AND_FOLLOW' },

        // 场景 4：纯打断 -> 预期: JUST_STOP
        { text: '灵梦，先别做了，停一下', expect: 'JUST_STOP' },

        // 场景 5：双重否定/催促（必须命中拒止类别，不触发任何 action！）
        { text: '你不要不做饭，快点做', expect: 'KEEP_COOKING' },
        { text: '别停下来不做饭啊', expect: 'KEEP_COOKING' },
        { text: '我没让你停下来，快点煮', expect: 'KEEP_COOKING' },
        { text: '谁让你停下的，继续做', expect: 'KEEP_COOKING' },

        // 场景 6：夸奖与闲聊（必须命中拒止类别，不触发任何 action！）
        { text: '你做的饭闻起来好香啊', expect: 'CASUAL_OR_PRAISE' },
        { text: '今天博丽神社的天气真好啊', expect: 'CASUAL_OR_PRAISE' }
    ];

    let passCount = 0;

    for (const tc of TEST_CASES) {
        const tStart = Date.now();
        const qRes = await postJson('http://127.0.0.1:1234/v1/embeddings', {
            model: 'text-embedding-nomic-embed-text-v1.5',
            input: 'classification: ' + tc.text
        });
        const elapsed = Date.now() - tStart;
        const qVec = qRes.data[0].embedding;

        // 计算所有 Class 的最高相似度
        const classScores = {};
        for (const clsName of Object.keys(INTENT_CATALOG)) {
            classScores[clsName] = 0.0;
        }

        for (let i = 0; i < exemplarVecs.length; i++) {
            const cls = classMapping[i];
            const sim = cosineSimilarity(qVec, exemplarVecs[i]);
            if (sim > classScores[cls]) {
                classScores[cls] = sim;
            }
        }

        // 排序找到 Top-1 意图
        let bestClass = 'NONE';
        let bestScore = -1.0;
        for (const [cls, score] of Object.entries(classScores)) {
            if (score > bestScore) {
                bestScore = score;
                bestClass = cls;
            }
        }

        const isPass = (bestClass === tc.expect);
        if (isPass) passCount++;

        console.log(`[${isPass ? 'PASS' : 'FAIL'}] "${tc.text}" (${elapsed}ms) -> Top: [${bestClass}] (${bestScore.toFixed(3)}) [exp: ${tc.expect}]`);
    }

    console.log(`\n=================================================`);
    console.log(`Final Accuracy: ${passCount} / ${TEST_CASES.length} (${(passCount / TEST_CASES.length * 100).toFixed(1)}%)`);
    console.log(`=================================================`);

    assert.strictEqual(passCount, TEST_CASES.length, 'Symmetric classification must achieve 100% accuracy');
});
