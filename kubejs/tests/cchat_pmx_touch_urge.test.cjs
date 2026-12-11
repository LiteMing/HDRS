// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {test} = require('node:test')
const vm = require('node:vm')

const root = path.join(__dirname, '..', 'server_scripts')
const ok = {isSuccess: () => true}

function run(file, globals) {
    vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), globals, {filename: file})
}

function pmx(semantics, deferred) {
    let receive, observe
    const records = [], global = {}
    if (semantics) global.restModelSemantics = semantics
    if (deferred) global.cchatPmxTouchAwaitingDecision = () => true
    const player = {isInvisible: () => false}
    const server = {tickCount: 100, getPlayerList: () => ({getPlayer: () => player})}
    const classes = {
        BodyInteractionApi: {register(id, callback) { receive = callback }},
        TactilePerceptionApi: {evidenceScope: () => 'world:session'},
        UUID: {fromString: id => id}, NearbyEntityQueryService: {CANDIDATE_RADIUS: 32}
    }
    run('cchat/dialogue/cchat_pmx_touch_urge.js', {
        global, Platform: {isLoaded: id => id === 'mmdskin'}, Utils: {server},
        Java: {loadClass: name => classes[name.split('.').at(-1)]}, ServerEvents: {tick() {}},
        CreatureChatEvents: {
            registerPerceptionProducer: () => ok,
            registerPerceptionObserver(id, callback) { observe = callback; return ok },
            beginPlayerObservation: () => ({recognizedName: () => 'Alex', record(...args) { records.push(args); return true }}),
            onScriptUnload() {}
        }
    })
    function sample(fields) {
        return new Map(Object.entries({npc: 'npc', player: 'player', gestureId: 'gesture',
            phase: 'begin', gesture: 'stroke', fromX: 0, fromY: 0, fromZ: 0, toX: .7, toY: 0, toZ: 0, ...fields}))
    }
    return {
        records, server, bodyPart: (...args) => global.cchatPmxBodyPart(...args),
        receive: fields => receive(sample(fields)),
        observe: () => JSON.parse(observe(JSON.stringify({npcId: 'npc', serverTick: server.tickCount}))),
        motion: (fields, previous) => global.cchatPmxTouchMotion(sample(fields), previous, server.tickCount),
        resolve: (...args) => global.cchatPmxTouchResolve(...args)
    }
}

test('PMX semantic annotations resolve cryptic material and bone labels and control sensitive touch weighting', () => {
    const calls = []
    const semantic = {
        lookupTouch(model, material, bone, morph) {
            calls.push([model, material, bone, morph])
            const entries = {
                材質1: {part: '左大腿', sensitive: true},
                Dreamcast: {part: '右小腿', sensitive: false},
                其他: {part: '肩膀', sensitive: false}
            }
            if (entries[material]) return entries[material]
            if (bone === '左ひら５') return {part: '左手臂', sensitive: false}
            return null
        }
    }
    const h = pmx(semantic)
    for (const [material, bone, part] of [
        ['材質1', '', '左大腿'], ['Dreamcast', '', '右小腿'], ['其他', '', '肩膀'], ['Body', '左ひら５', '左手臂']
    ]) assert.equal(h.motion({model: 'cryptic-model', material, bone}).part, part)
    h.receive({model: 'cryptic-model', material: '材質1'})
    assert.equal(h.records[0][2], 4)
    assert.ok(calls.some(call => call[0] === 'cryptic-model' && call[1] === '材質1'))
})

test('PMX semantics flow through resolveTouch without side-prefix duplication and null falls back to regex', () => {
    const calls = []
    const semantic = {lookupTouch(model, material, bone) {
        calls.push([model, material, bone])
        if (material === 'Dreamcast') return {part: '左大腿', sensitive: true}
        return null
    }}
    const h = pmx(semantic, true)
    h.receive({model: 'cryptic-model', material: '材質1', bone: '左足D'})
    assert.equal(h.resolve('npc', 'player', 'gesture', null, ['stroke', 'Dreamcast', '', '', 0, false]), true)
    assert.ok(calls.some(call => call[0] === 'cryptic-model' && call[1] === 'Dreamcast'))

    const fallback = pmx({lookupTouch: () => null})
    assert.equal(fallback.motion({model: 'cryptic-model', material: 'Body', bone: '左足D'}).part, '左大腿')
    const noApi = pmx()
    assert.equal(noApi.motion({model: 'cryptic-model', material: 'Body', bone: '左足D'}).part, '左大腿')
})

for (const [family, cases] of [
    ['Japanese MMD and PMX D-bones', {
        左足: '左大腿', 右足: '右大腿', 左足D: '左大腿', 右足Ｄ: '右大腿', '左足 D': '左大腿', 太もも: '大腿',
        // MMD knee joints often weight the lower leg. The joint label still identifies the knee.
        左ひざ: '左膝盖', 右ひざD: '右膝盖', 左膝: '左膝盖', 左足首: '左脚踝', 右足首D: '右脚踝',
        左つま先: '左脚', 右足先: '右脚', 左ひじ: '左手肘', 右ひじD: '右手肘', 左腕: '左手臂',
        右肩: '右肩膀', 頭: '头部', 首: '颈部', 上半身2: '上半身', 下半身: '下半身', 前髪: '刘海'
    }],
    ['VRM and Unity', {
        J_Bip_L_UpperLeg: '左大腿', J_Bip_R_LowerLeg: '右小腿', J_Bip_R_Hand: '右手',
        J_Bip_L_UpperArm: '左手臂', J_Bip_R_LowerArm: '右小臂', J_Bip_L_ToeBase: '左脚',
        LeftUpperLeg: '左大腿', RightLowerLeg: '右小腿', LeftArm: '左手臂', LeftForeArm: '左小臂', sideHair2_L: '左头发'
    }],
    ['Bip001, Genshin and Star Rail-style names', {
        'Bip001 L Thigh': '左大腿', 'Bip001 R Calf': '右小腿', 'Bip001 L Forearm': '左小臂',
        'Bip001 R Clavicle': '右肩膀', 'Bip001 L Foot': '左脚', 'Bip001 R Toe0': '右脚', 'Bip001 Head': '头部'
    }],
    ['Mixamo and English labels', {
        'mixamorig:LeftUpLeg': '左大腿', 'mixamorig:RightLeg': '右小腿', 'mixamorig:LeftForeArm': '左小臂',
        'mixamorig:RightFoot': '右脚', 'mixamorig:LeftToeBase': '左脚', 'upper leg': '大腿', 'lower leg': '小腿',
        upperleg: '大腿', lowerleg: '小腿', upleg: '大腿', shin: '小腿', 'right knee': '右膝盖',
        'left ankle': '左脚踝', feet: '脚', toes: '脚', 'lower arm': '小臂', lowerarm: '小臂',
        'upper arm': '手臂', upperarm: '手臂', 'right elbow': '右手肘', 'left shoulder': '左肩膀'
    }],
    ['Chinese names', {
        左腿根: '左大腿', 右大腿: '右大腿', 左小腿: '左小腿', 右膝盖: '右膝盖', 左脚踝: '左脚踝',
        脚: '脚', 左脚掌: '左脚', 右足尖: '右脚', 左肘: '左手肘', 右前臂: '右小臂', 左小臂: '左小臂',
        左上臂: '左手臂', 右大臂: '右手臂', 臂: '手臂', 左肩: '左肩膀', 脸颊: '脸颊'
    }]
]) {
    // Exercise the same labels through both listeners without exposing bodyPart as a global.
    test(`PMX motion describes ${family}`, () => {
        const h = pmx()
        for (const [bone, part] of Object.entries(cases)) {
            assert.equal(h.motion({material: 'Body', bone}).part, part, bone)
        }
        const [bone, part] = Object.entries(cases)[0]
        h.receive({material: 'Body', bone})
        assert.equal(h.observe().summary, `Alex：${part}被抚摸了1次，仍在接触。`, bone)
    })
}

test('PMX motion identifies garments over weighted bones and distinguishes mouths, chests and generic materials', () => {
    const h = pmx()
    for (const [material, bone, part] of [
        ['领口', '首', '衣领'], ['襟口', '胸', '衣领'], ['衣领', '首', '衣领'], ['collar', 'neck', '衣领'],
        ['领巾', '上半身2', '领巾'], ['围巾', '首', '领巾'], ['neck scarf', 'neck', '领巾'],
        ['necktie', 'chest', '领巾'], ['tie', 'chest', '领巾'], ['袖口', '左腕', '左衣袖'],
        ['裤口', '右ひざ', '右裤子'], ['裙口', '下半身', '裙摆'], ['袋口', '胸', '口袋'], ['胸口', '', '胸部'],
        ['鞋', '左足首', '左鞋子'], ['靴', '右足首', '右鞋子'], ['heels', 'foot', '鞋子'], ['boots', 'foot', '鞋子'],
        ['left shoes', 'foot', '左鞋子'], ['靴下', '左足首', '左袜子'], ['袜', '右ひざ', '右袜子'],
        ['sock', 'foot', '袜子'], ['stockings', 'shin', '袜子'], ['tights', 'thigh', '袜子'],
        ['pants', 'pelvis', '裤子'], ['shorts', 'pelvis', '裤子'], ['trousers', 'pelvis', '裤子'],
        ['ドロワーズ', '下半身', '裤子'], ['衬裤', '下半身', '内衣'], ['头饰', '頭', '头饰'],
        ['hair clip', '前髪', '发饰'], ['前髪', '頭', '刘海'], ['肌', '', '身体'], ['身体', '', '身体'], ['Body', '', '身体']
    ]) {
        assert.equal(h.motion({material, bone}).part, part, material)
    }
    for (const material of ['口', '口内', '口角', '嘴巴', '嘴唇', '唇', 'mouth', 'lip']) {
        assert.equal(h.motion({material}).part, '嘴', material)
    }
    assert.equal(h.motion({material: 'Body', morph: '口角'}).part, '嘴')
})

test('PMX downward pulls tidy collars and neckwear while limb pulls remain ordinary', () => {
    const h = pmx()
    const pull = {gesture: 'pull', toX: 0, toY: -1}
    for (const material of ['领口', '领巾', 'collar', 'scarf']) {
        const motion = h.motion({...pull, material, bone: '首'})
        assert.deepEqual([motion.tidy, motion.word, motion.evidence.dyPmx], [true, '理顺', -1], material)
    }
    for (const bone of ['左足D', '右小腿', '右ひざD', '左つま先', '左足首', '左ひじ']) {
        const motion = h.motion({...pull, bone})
        assert.deepEqual([motion.tidy, motion.word, motion.evidence], [false, '中等幅度拉扯', null], bone)
    }
    const begin = h.motion({...pull, bone: '左足D'})
    h.server.tickCount++
    const update = h.motion({...pull, phase: 'update', partChanged: true, bone: '右ひざD', toY: -.3}, begin)
    assert.deepEqual([update.part, update.tier], ['右膝盖', 1])
})

test('PMX observations use the resolved part and report release or measured tidying', () => {
    const h = pmx()
    h.receive({material: 'Body', bone: '左足D'})
    assert.equal(h.observe().summary, 'Alex：左大腿被抚摸了1次，仍在接触。')
    h.server.tickCount++
    h.receive({phase: 'end', material: 'Body', bone: '左足D'})
    assert.equal(h.observe().summary, 'Alex：左大腿被抚摸了1次，已松开。')
    h.server.tickCount += 200
    assert.equal(h.observe(), null)
    h.receive({gesture: 'pull', material: '领口', bone: '首', toX: 0, toY: -1})
    assert.equal(h.observe().summary, 'Alex：衣领被理顺了1次，向下移动，幅度中等，仍在接触。')
})

test('PMX urge weights keep garments and limbs ordinary and retain sensitive anatomy', () => {
    for (const [material, bone, factor] of [
        ['领口', '首', 2], ['衣领', 'neck', 2], ['neck scarf', 'neck', 2], ['头饰', '前髪', 2],
        ['鞋子', '左足首', 2], ['袜子', '左足首', 2], ['Body', 'Bip001 L Thigh', 2], ['大腿', '', 2],
        ['Body', 'sideHair2_L', 4], ['肌', '首', 4], ['胸口', '', 4], ['嘴唇', '', 4],
        ...['face', 'cheek', 'mouth', 'hair', 'ear', 'neck', 'chest', 'waist', 'hips', 'tail', 'wing'].map(part => [part, '', 4])
    ]) {
        const h = pmx()
        h.receive({material, bone})
        assert.equal(h.records.length, 1, material)
        assert.equal(h.records[0][2], factor, `${material} / ${bone}`)
    }
})

function decisions() {
    const requests = [], global = {}
    const level = {getEntity: id => id === npc.uuid ? npc : null, getTime: () => 123}
    const living = {level, isAlive: () => true, isRemoved: () => false}
    const npc = {...living, uuid: 'npc'}
    const player = {...living, uuid: 'player', isSpectator: () => false, isInvisible: () => false}
    const server = {isSameThread: () => true, getPlayerList: () => ({getPlayer: () => player})}
    class ArrayList {
        constructor(values = []) { this.values = [...values] }
        add(value) { this.values.push(value) }
        size() { return this.values.length }
    }
    class Request {
        constructor(messages) { this.messages = messages.values }
        withBillingContext() { return this }
    }
    const orchestrator = {
        estimateWorstCaseBudget: () => ({maxCalls: () => 1, maxTokens: () => 1024}),
        send(request) { requests.push(request.messages); return {} }
    }
    const classes = {
        ArrayList, UUID: {randomUUID: () => 'request'}, LlmRequest: Request, LlmRequestContext: class {},
        LlmMessage: {'(java.lang.String,java.util.List)': class {
            constructor(role, parts) { Object.assign(this, {role, text: parts.values[0].text}) }
        }},
        LlmMessage$TextPart: class { constructor(text) { this.text = text } },
        LlmBillingContext: {player: () => ({})}, LlmRequestAccounting: {preflight: () => ({allowed: () => true})},
        SharedLlmRuntime: {current: () => ({isPresent: () => true, get: () => orchestrator})},
        CreatureChatQueryService: {
            getChatDataIfPresent: () => ({hasActivePersona: () => true, getCharacterProp: () => ''}),
            getFriendshipLevel: () => 2
        }
    }
    run('cchat/actions/bridge_care_tools.js', {global, ServerEvents: {tick() {}}, CreatureChatEvents: {onScriptUnload() {}},
        JsonIO: {readString: file => fs.readFileSync(path.resolve(root, '../..', file), 'utf8')}})
    run('body_contact_decision.js', {
        global, Utils: {server}, Java: {loadClass: name => classes[name.split('.').at(-1)]}, ServerEvents: {tick() {}},
        CreatureChatEvents: {onScriptUnload() {}, beginPlayerObservation: () => ({recognizedName: () => 'Alex'}),
            listPerceptionFixturesForPlayer: () => []}
    })
    global.bodyContactState = () => ({visibility: 'seen'})
    global.restRelationship = {
        read(target, playerId, tick, persist) {
            assert.deepEqual([target, playerId, tick, persist], [npc, player.uuid, 123, false])
            return {affection: 34.239, trust: 21.236, mood: -3.246}
        },
        receptive: () => true
    }
    return (kind, state) => {
        const before = requests.length
        global.bodyContactDecision(npc, player, kind, 'test observation', () => {}, false, state)
        if (before === requests.length) return null
        const [system, user] = requests.at(-1)
        assert.deepEqual([system.role, user.role], ['system', 'user'])
        return {prompt: system.text, facts: JSON.parse(user.text)}
    }
}

test('JEV sends rounded trust for tool and clothing decisions and keeps contact facts lightweight', () => {
    const decide = decisions()
    for (const [kind, state] of [['tool_request', {tool: 'sponge'}],
        ['clothing_removal', {removal: {ruleId: 'coat', part: '衣领', item: '外套'}}]]) {
        const {facts} = decide(kind, state)
        assert.deepEqual([facts.friendship, facts.receptive, facts.affection, facts.trust, facts.mood],
            [2, true, 34.24, 21.24, -3.25])
    }
    const {facts} = decide('contact', {priorConsent: true})
    assert.deepEqual([facts.friendship, facts.receptive], [2, true])
    for (const field of ['affection', 'trust', 'mood']) assert.equal(Object.hasOwn(facts, field), false, field)
})

test('JEV continuation uses a character-neutral example for EXIT_FIGHT', () => {
    const {prompt, facts} = decisions()('continuation', {toucher: 'Alex', canFight: true})
    assert.ok(facts.availableActions.includes('EXIT_FIGHT'))
    assert.match(prompt, /别想跑，接招吧！/)
    assert.doesNotMatch(prompt, /御币|灵梦/)
})

test('care admission forwards the registered purpose of cold and graffiti and rejects unknown tools', () => {
    for (const [tool, purpose] of [['cold','冷敷烫伤或瘀伤'], ['graffiti','在身上涂鸦']]) {
        const {facts} = decisions()('tool_request', {tool})
        assert.deepEqual([facts.tool, facts.toolPurpose], [tool, purpose])
    }
    assert.equal(decisions()('tool_request', {tool:'constructor'}), null)
})

test('care tools name the body part of a skin sample from its bone', () => {
    const h = pmx()
    assert.equal(h.bodyPart('肌1', '左足首', ''), '左脚踝')
    assert.equal(h.bodyPart('肌1', '右ひざ', ''), '右膝盖')
    assert.equal(h.bodyPart('肌1', '左足', ''), '左大腿')
    assert.equal(h.bodyPart('肌2', '右ひじ', ''), '右手肘')
})
