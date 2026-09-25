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

// 正负对抗原型（Contrastive Exemplars）
const CONTRASTIVE_PROTOTYPES = {
    STOP_AND_FEED: {
        positives: [
            '别做饭了',
            '我给你带了吃的',
            '吃我的便当吧，别煮了',
            '不用麻烦做饭了，我请你吃现成的食物',
            '我这里有好吃的'
        ],
        // 关键负例：彻底封死“双重否定”、“催促做饭”、“要求继续”的漏洞！
        negatives: [
            '你不要不做饭',
            '别停下来不做饭啊',
            '继续做饭',
            '快点煮饭，我还等着吃呢',
            '我没说让你停下来',
            '谁让你停下的，继续做',
            '你做饭真香'
        ]
    }
};

const TEST_CASES = [
    { text: '别做饭了，我给你吃的', expect: true },
    { text: '别煮了，我包里有现成的便当', expect: true },
    { text: '不用麻烦做饭了，我请你吃', expect: true },
    { text: '做饭太麻烦了，吃我这个', expect: true },
    { text: '你不要不做饭', expect: false },               // 双重否定，催做饭
    { text: '别停下来不做饭啊', expect: false },           // 双重否定，催做饭
    { text: '我没说让你停下来', expect: false },           // 否定停止
    { text: '谁让你停下的，继续做', expect: false },       // 催促继续
    { text: '你煮的饭好香啊', expect: false },             // 夸奖
    { text: '今天博丽神社的天气真好啊', expect: false },   // 纯闲聊
    { text: '灵梦，坐下来歇会喝口茶吧', expect: false }    // 入座
];

async function run() {
    console.log('=== 对抗式向量判定引擎（Contrastive Exemplar Embedding）评测 ===\n');

    // 1. 初始化正负例向量
    const posTexts = CONTRASTIVE_PROTOTYPES.STOP_AND_FEED.positives.map(t => 'search_document: ' + t);
    const negTexts = CONTRASTIVE_PROTOTYPES.STOP_AND_FEED.negatives.map(t => 'search_document: ' + t);

    const posRes = await postJson('http://127.0.0.1:1234/v1/embeddings', {
        model: 'text-embedding-nomic-embed-text-v1.5',
        input: posTexts
    });
    const negRes = await postJson('http://127.0.0.1:1234/v1/embeddings', {
        model: 'text-embedding-nomic-embed-text-v1.5',
        input: negTexts
    });

    const posVecs = posRes.data.map(d => d.embedding);
    const negVecs = negRes.data.map(d => d.embedding);
    console.log(`已加载 ${posVecs.length} 个正向锚点与 ${negVecs.length} 个负向对抗锚点。\n`);

    let correct = 0;
    const MARGIN = 0.04; // 净相似度优势阈值
    const ABS_THRESH = 0.68; // 绝对相似度门槛

    for (const tc of TEST_CASES) {
        const t0 = Date.now();
        const qRes = await postJson('http://127.0.0.1:1234/v1/embeddings', {
            model: 'text-embedding-nomic-embed-text-v1.5',
            input: 'search_query: ' + tc.text
        });
        const elapsed = Date.now() - t0;
        const qVec = qRes.data[0].embedding;

        // 计算最大正向相似度
        let maxPos = 0.0;
        for (const pv of posVecs) {
            const s = cosineSimilarity(qVec, pv);
            if (s > maxPos) maxPos = s;
        }

        // 计算最大负向相似度
        let maxNeg = 0.0;
        for (const nv of negVecs) {
            const s = cosineSimilarity(qVec, nv);
            if (s > maxNeg) maxNeg = s;
        }

        const netScore = maxPos - maxNeg;
        // 核心判定规则：绝对得分达标 且 正向得分显著压制负向对抗样本
        const decision = (maxPos >= ABS_THRESH) && (netScore >= MARGIN);

        const isPass = (decision === tc.expect);
        if (isPass) correct++;
        const tag = isPass ? 'PASS' : 'FAIL';

        console.log(`[${tag}] "${tc.text}" (${elapsed}ms) -> Decision: ${decision ? '【触发打断】' : '【放行/忽略】'} (Pos: ${maxPos.toFixed(3)}, Neg: ${maxNeg.toFixed(3)}, Net: ${netScore.toFixed(3)})`);
    }

    console.log(`\n================================`);
    console.log(`对决准确率: ${correct} / ${TEST_CASES.length} (${(correct / TEST_CASES.length * 100).toFixed(1)}%)`);
    console.log(`================================`);
}

run().catch(console.error);
