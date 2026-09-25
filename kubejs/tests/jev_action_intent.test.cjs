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

test('Jev Experiment: Multi-Exemplar Embedding (nomic-embed-text-v1.5) Intent Classifier', async (t) => {
    const INTENT_EXEMPLARS = {
        STOP_AND_FEED: [
            '别做饭了',
            '我给你带了吃的',
            '吃我的便当吧，别煮了',
            '不用麻烦做饭了，我请你吃现成的食物',
            '我这里有吃的'
        ],
        SIT_DOWN: [
            '坐下来休息会吧',
            '过来坐',
            '陪我喝杯茶',
            '坐这里歇歇'
        ],
        ADVENTURE: [
            '跟我去冒险战斗',
            '一起出门探险打怪',
            '出发，跟我走吧',
            '一起去地牢打怪探险'
        ]
    };

    // Flatten exemplars
    const allTexts = [];
    const exemplarToIntent = [];
    for (const [intent, list] of Object.entries(INTENT_EXEMPLARS)) {
        for (const phrase of list) {
            allTexts.push('search_document: ' + phrase);
            exemplarToIntent.push(intent);
        }
    }

    const tInit0 = Date.now();
    const anchorRes = await postJson('http://127.0.0.1:1234/v1/embeddings', {
        model: 'text-embedding-nomic-embed-text-v1.5',
        input: allTexts
    });
    const tInit = Date.now() - tInit0;

    assert.ok(anchorRes.data && anchorRes.data.length === allTexts.length, 'Must return all exemplar embeddings');
    const exemplarVecs = anchorRes.data.map(item => item.embedding);
    console.log(`[Jev-Embedding] Loaded ${allTexts.length} exemplar vectors in ${tInit}ms (dim=${exemplarVecs[0].length})`);

    const SAMPLES = [
        { text: '别做饭了，我给你吃的', expect: 'STOP_AND_FEED' },
        { text: '别煮了，我包里带了现成的便当', expect: 'STOP_AND_FEED' },
        { text: '我这里有好吃的，不用麻烦烧火了', expect: 'STOP_AND_FEED' },
        { text: '灵梦，坐下来歇会喝口茶吧', expect: 'SIT_DOWN' },
        { text: '跟我去竹林打怪探险吧', expect: 'ADVENTURE' },
        { text: '今天博丽神社的天气真好啊', expect: 'NONE' },
        { text: '你煮的饭好香啊', expect: 'NONE' } // 夸赞做饭，不应误打断
    ];

    const THRESHOLD = 0.68;
    let correct = 0;

    for (const s of SAMPLES) {
        const t0 = Date.now();
        const qRes = await postJson('http://127.0.0.1:1234/v1/embeddings', {
            model: 'text-embedding-nomic-embed-text-v1.5',
            input: 'search_query: ' + s.text
        });
        const elapsed = Date.now() - t0;
        const qVec = qRes.data[0].embedding;

        let bestIntent = 'NONE';
        let bestScore = -1.0;
        const intentMax = { STOP_AND_FEED: 0, SIT_DOWN: 0, ADVENTURE: 0 };

        for (let i = 0; i < exemplarVecs.length; i++) {
            const sim = cosineSimilarity(qVec, exemplarVecs[i]);
            const it = exemplarToIntent[i];
            if (sim > intentMax[it]) intentMax[it] = sim;
            if (sim > bestScore) {
                bestScore = sim;
                bestIntent = it;
            }
        }

        const finalDecision = (bestScore >= THRESHOLD) ? bestIntent : 'NONE';
        const isPass = (finalDecision === s.expect);
        if (isPass) correct++;

        console.log(`[Jev-Embedding] "${s.text}" (${elapsed}ms) -> Top: ${bestIntent} (${bestScore.toFixed(3)}) => Final: ${finalDecision} [expect: ${s.expect}] ${isPass ? 'PASS' : 'FAIL'}`);
    }

    console.log(`[Jev-Embedding] Total Accuracy: ${correct} / ${SAMPLES.length} (${(correct / SAMPLES.length * 100).toFixed(1)}%)`);
    assert.ok(correct >= 6, 'Must pass at least 6/7 test samples');
});
