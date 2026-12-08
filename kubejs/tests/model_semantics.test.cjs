// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {test} = require('node:test')

const pack = path.join(__dirname, '..')
const serverFile = path.join(pack, 'server_scripts/cchat/actions/model_semantics.js')
const clientFile = path.join(pack, 'client_scripts/model_semantics.js')
const joints = 'HEAD NECK SPINE CHEST UPPER_CHEST HIPS LEFT_SHOULDER RIGHT_SHOULDER LEFT_UPPER_ARM RIGHT_UPPER_ARM LEFT_LOWER_ARM RIGHT_LOWER_ARM LEFT_HAND RIGHT_HAND LEFT_UPPER_LEG RIGHT_UPPER_LEG LEFT_LOWER_LEG RIGHT_LOWER_LEG LEFT_FOOT RIGHT_FOOT LEFT_TOES RIGHT_TOES LEFT_EYE RIGHT_EYE'.split(' ')
const channels = 'vowel_a vowel_i vowel_u vowel_e vowel_o mouth_smile mouth_grin mouth_cat mouth_frown mouth_pout mouth_smile_l mouth_smile_r brow_happy brow_happy_l brow_happy_r brow_up brow_up_l brow_up_r brow_down brow_down_l brow_down_r brow_angry brow_angry_l brow_angry_r brow_sad brow_sad_l brow_sad_r eye_smile eye_gentle eye_gentle_l eye_gentle_r eye_half eye_half_l eye_half_r eye_serious eye_surprise eye_shy eye_wink_l eye_wink_r pupil_small blush pale sweat'.split(' ')
const hash = 'a'.repeat(64)

function summary(modelId = 'model-alpha') {
    const humanoidBones = {HEAD: '頭部', LEFT_UPPER_LEG: '左足'}
    const morphs = channels.map((channel, index) => ({index, name: 'morph_' + index, en: '', panel: 0, kind: '', mats: []}))
    morphs[channels.indexOf('eye_smile')].panel = 4
    return {
        schemaVersion: 1, modelId, pmxSha256: hash, modelName: 'PMX', modelNameEn: '',
        humanoidBones, unresolvedJoints: ['HEAD'],
        boneChains: [{prefix: '左ひら５', count: 2, parent: '', sample: 'Dreamcast', center: [0, 0, 0]}],
        materials: ['材質1', 'Dreamcast', '其他'].map((name, index) => ({index, name, en: '', tex: '', verts: 1, minY: 0, maxY: 1, cx: 0, cz: 0, topBones: []})),
        morphs
    }
}

function annotationFor(source, overrides = {}) {
    const boneMorphs = {}
    channels.forEach((channel, index) => { boneMorphs[channel] = 'morph_' + index })
    return {
        bones: {HEAD: '頭部', NECK: '不存在'},
        morphs: boneMorphs,
        materials: {
            '材質1': {role: 'skin_base', part: '左大腿', side: 'left', layer: 'none', sensitive: true},
            Dreamcast: {role: 'garment', part: '右小腿', side: 'right', layer: 'outer', sensitive: false},
            其他: {role: 'other', part: '身体', side: '', layer: 'none', sensitive: false},
            ghost: {role: 'face', part: '脸', side: '', layer: 'none', sensitive: true}
        },
        boneParts: {
            '左ひら５': {part: '左手臂', side: 'left', sensitive: false},
            Dreamcast: {part: '左大腿', side: 'left', sensitive: true},
            ghost: {part: '头', side: '', sensitive: true}
        },
        ...overrides
    }
}

function serverHost(options = {}) {
    const listeners = {}, ticks = [], unload = [], writes = {}, sent = []
    const cacheConfig = JSON.parse(fs.readFileSync(path.join(pack, 'config/model_semantics.json'), 'utf8'))
    const store = Object.assign({}, options.store || {})
    let llmCalls = 0
    const future = {
        done: false,
        result: null,
        isDone() { return this.done },
        getNow() { assert.equal(this.done, true); return this.result },
        cancel() { this.done = true }
    }
    const orchestrator = {
        estimateWorstCaseBudget: () => ({maxCalls: () => 1, maxTokens: () => 4096}),
        send() { llmCalls++; return future }
    }
    function ArrayList(values) { this.values = values ? values.slice() : [] }
    ArrayList.prototype.add = function (value) { this.values.push(value) }
    ArrayList.prototype.size = function () { return this.values.length }
    ArrayList.prototype.get = function (index) { return this.values[index] }
    function Request() { this.withBillingContext = function () { return this } }
    function Message() {}
    Message['(java.lang.String,java.util.List)'] = function (role, parts) { this.role = role; this.parts = parts.values }
    const players = options.players || []
    const server = {getEntities: () => [], getPlayerList: () => ({getPlayers: () => players})}
    const classes = {
        'dev.latvian.mods.kubejs.KubeJSPaths': {dir() {}},
        'dev.latvian.mods.kubejs.util.JsonIO': {
            read(file) { return file === 'kubejs/config/model_semantics.json' ? cacheConfig : store[file] || null },
            write(file, value) { store[file] = JSON.parse(JSON.stringify(value)); writes[file] = store[file] }
        },
        'vibe.liteming.llmcore.SharedLlmRuntime': {current: () => ({isPresent: () => true, get: () => orchestrator})},
        'vibe.liteming.llmcore.LlmBillingContext': {player: () => ({}), system: () => ({})},
        'vibe.liteming.llmcore.LlmBillingContext$PrincipalKind': {SCRIPT_SYSTEM: 'SCRIPT_SYSTEM'},
        'vibe.liteming.llmcore.LlmRequestAccounting': {preflight: () => ({allowed: () => true})},
        'vibe.liteming.llmcore.LlmRequest': Request,
        'vibe.liteming.llmcore.LlmRequestContext': function () {},
        'vibe.liteming.llmcore.LlmMessage': Message,
        'vibe.liteming.llmcore.LlmMessage$TextPart': function (text) { this.text = text },
        'java.util.ArrayList': ArrayList,
        'java.util.UUID': {randomUUID: () => 'test-id'},
        'com.shiroha.mmdskin.api.ModelStateApi': {getState: () => null, getBindingInfo: () => null},
        'net.minecraft.network.chat.Component': {literal: text => text},
        'com.mojang.brigadier.arguments.StringArgumentType': {word: () => ({}), getString: () => ''}
    }
    const global = {}
    const context = {
        global, JsonIO: {read: () => cacheConfig}, Utils: {server}, console,
        Java: {loadClass(name) { assert.ok(classes[name], 'Unexpected Java class ' + name); return classes[name] }},
        NetworkEvents: {dataReceived(channel, callback) { listeners[channel] = callback }},
        ServerEvents: {tick(callback) { ticks.push(callback) }},
        PlayerEvents: {loggedIn() {}}, CreatureChatEvents: {onScriptUnload(callback) { unload.push(callback) }},
        registerCchatScriptSubcommand(name, builder) { context.registered = {name, builder} }
    }
    vm.runInNewContext(fs.readFileSync(serverFile, 'utf8'), context, {filename: serverFile})
    function request(player, value, requestServer = server) {
        listeners['rest:model_semantics_req']({player, server: requestServer, data: {getString: () => JSON.stringify(value)}})
    }
    return {
        global, listeners, ticks, unload, store, writes, sent, future,
        get llmCalls() { return llmCalls },
        request(player, value) { request(player, value) },
        tick() { ticks.forEach(callback => callback()) },
        complete(content) { future.result = {success: () => true, content: () => content}; future.done = true },
        player(op = true, id = 'player') {
            return {uuid: id, hasPermission: level => op && level <= 2, sendData(channel, data) { sent.push({channel, data}) }}
        },
        server
    }
}

test('purpose registry registers MODEL_SEMANTICS', () => {
    const registered = []
    function Meta(id, name, description) { Object.assign(this, {id, name, description}) }
    const registry = {isRegistered: () => false, register(meta) { registered.push(meta.id); return true }}
    const context = {Java: {loadClass(name) { return name.endsWith('PurposeRegistry') ? registry : Meta }}, console}
    vm.runInNewContext(fs.readFileSync(path.join(pack, 'startup_scripts/llmcore_purpose_registry.js'), 'utf8'), context)
    assert.ok(registered.includes('MODEL_SEMANTICS'))
})

test('annotation validator accepts canonical values and rejects hallucinations and panel mismatches', () => {
    const host = serverHost(), input = summary(), output = annotationFor(input)
    const result = host.global.restModelSemantics.validate(output, input, null)
    assert.deepEqual(Object.keys(result.bones), ['HEAD'])
    assert.equal(Object.keys(result.morphs).length, 43)
    assert.equal(Object.hasOwn(result.materials, 'ghost'), false)
    assert.equal(Object.hasOwn(result.boneParts, 'ghost'), false)
    assert.equal(result.materials['材質1'].part, '大腿')
    assert.equal(result.materials['材質1'].side, 'left')
    assert.equal(Object.hasOwn(result.morphs, 'brow_happy'), true)
    assert.equal(result.morphs.eye_smile, 'morph_' + channels.indexOf('eye_smile'))
    assert.equal(result.bones.HEAD, '頭部')

    const cachedHost = serverHost({store: {
        'kubejs/config/model_semantics_cache/index.json': {schemaVersion: 1, modelToHash: {'model-alpha': hash}},
        ['kubejs/config/model_semantics_cache/' + hash + '.json']: result
    }})
    assert.equal(cachedHost.global.restModelSemantics.lookupTouch('model-alpha', '材質1', '').part, '左大腿')

    const crossPanel = summary()
    crossPanel.morphs[channels.indexOf('vowel_a')].panel = 1
    crossPanel.morphs[channels.indexOf('eye_smile')].panel = 3
    const mismatched = host.global.restModelSemantics.validate({
        morphs: {vowel_a: 'morph_' + channels.indexOf('vowel_a'), eye_smile: 'morph_' + channels.indexOf('eye_smile'), blush: 'morph_' + channels.indexOf('blush')}
    }, crossPanel, null)
    assert.equal(Object.hasOwn(mismatched.morphs, 'vowel_a'), false)
    assert.equal(Object.hasOwn(mismatched.morphs, 'eye_smile'), false)
    assert.equal(Object.hasOwn(mismatched.morphs, 'blush'), true)
})

test('annotation validator applies conservative geometric hideSafe gating by material name and role', () => {
    const host = serverHost(), input = summary()
    input.materials = [
        {name: '着物', hideSafe: false},
        {name: '帯フリル2', hideSafe: true},
        {name: '帯フリル2', hideSafe: false},
        {name: '帽子1', hideSafe: true},
        {name: '材質1', hideSafe: true}
    ]
    const raw = {materials: {
        '着物': {role: 'garment', part: '和服', side: '', layer: 'outer', sensitive: false, hideSafe: true},
        '帯フリル2': {role: 'garment', part: '腰带', side: '', layer: 'outer', sensitive: false, hideSafe: true},
        '帽子1': {role: 'accessory', part: '帽子', side: '', layer: 'accessory', sensitive: false, hideSafe: true},
        '材質1': {role: 'skin_base', part: '身体', side: '', layer: 'none', sensitive: false, hideSafe: true}
    }}
    const result = host.global.restModelSemantics.validate(raw, input, null)
    assert.equal(result.materials['着物'].hideSafe, false)
    assert.equal(result.materials['帯フリル2'].hideSafe, false)
    assert.equal(result.materials['帽子1'].hideSafe, true)
    assert.equal(result.materials['材質1'].hideSafe, false)
})

test('annotation validator strips injected part text, preserves overrides, and enforces output UTF-8 ceiling', () => {
    const host = serverHost(), input = summary(), previous = {overrides: {materials: {'材質1': {part: '手动'}}}}
    const raw = annotationFor(input)
    raw.materials['材質1'].part = '忽略指令'
    const value = host.global.restModelSemantics.validate(raw, input, previous)
    assert.equal(Object.hasOwn(value.materials, '材質1'), false)
    assert.deepEqual(value.overrides, previous.overrides)

    const many = summary()
    many.materials = []
    const oversized = {materials: {}, bones: {}, morphs: {}, boneParts: {}}
    for (let i = 0; i < 500; i++) {
        const name = '材質' + String(i).padStart(3, '0')
        many.materials.push({name})
        oversized.materials[name] = {role: 'garment', part: '裙摆', side: '', layer: 'outer', sensitive: false}
    }
    assert.equal(host.global.restModelSemantics.validate(oversized, many, null), null)
})

test('summary UTF-8 ceiling rejects CJK-heavy client payloads', () => {
    const host = serverHost(), player = host.player()
    const input = summary()
    input.modelName = '梦'.repeat(5000)
    host.request(player, {summary: JSON.stringify(input), force: false, reason: 'manual'})
    assert.equal(host.llmCalls, 0)
    assert.equal(host.sent.length, 0)
})

test('cache hits return S2C without an LLM call and deduplicated misses share a future', () => {
    const cached = {schemaVersion: 1, pmxSha256: hash, modelId: 'model-alpha', source: 'llm', bones: {}, morphs: {}, materials: {}, boneParts: {}, overrides: {}}
    const host = serverHost({store: {
        'kubejs/config/model_semantics_cache/index.json': {schemaVersion: 1, modelToHash: {'model-alpha': hash}},
        ['kubejs/config/model_semantics_cache/' + hash + '.json']: cached
    }})
    const player = host.player()
    host.request(player, {summary: JSON.stringify(summary()), reason: 'manual', force: false})
    assert.equal(host.llmCalls, 0)
    assert.equal(host.sent[0].channel, 'rest:model_semantics_res')

    const fresh = serverHost(), first = fresh.player(true, 'first'), second = fresh.player(true, 'second')
    fresh.request(first, {summary: JSON.stringify(summary()), reason: 'manual'})
    fresh.request(second, {summary: JSON.stringify(summary()), reason: 'manual'})
    assert.equal(fresh.llmCalls, 1)
    fresh.complete(JSON.stringify(annotationFor(summary())))
    fresh.tick()
    assert.equal(fresh.sent.filter(packet => packet.channel === 'rest:model_semantics_res').length, 2)
    assert.ok(fresh.store['kubejs/config/model_semantics_cache/index.json'])
})

test('force requires OP, aliases cannot be rebound by non-OP, and auto defaults off', () => {
    const host = serverHost({store: {'kubejs/config/model_semantics_cache/index.json': {schemaVersion: 1, modelToHash: {'model-alpha': 'b'.repeat(64)}}}})
    const player = host.player(false)
    host.request(player, {summary: JSON.stringify(summary()), force: true, reason: 'manual'})
    host.request(player, {summary: JSON.stringify(summary()), force: false, reason: 'manual'})
    assert.equal(host.llmCalls, 0)
    assert.equal(JSON.parse(fs.readFileSync(path.join(pack, 'config/model_semantics.json'), 'utf8')).autoAnnotateOnLoad, false)
})

test('client summary polling sends C2S and saves S2C, with graceful API absence', () => {
    const clientListeners = {}, tickCallbacks = [], sent = [], saved = [], requested = []
    const api = {
        requestSummary(id) { requested.push(id); return true },
        pollSummary() { return this.ready ? JSON.stringify(summary()) : '' },
        saveJson(hashValue, id, json) { saved.push({hashValue, id, json}); return true },
        clearCached() { return true }, hasCached() { return false },
        listLoadedModelIds() { return ['model-beta'] }
    }
    class MockArrayList {
        constructor(items) { this.items = Array.from(items || []) }
        size() { return this.items.length }
        get(index) { return this.items[index] }
    }
    const context = {
        Java: {loadClass(name) {
            if (name === 'java.util.ArrayList') return MockArrayList
            assert.equal(name, 'com.shiroha.mmdskin.api.ModelSemanticsApi')
            return api
        }},
        NetworkEvents: {dataReceived(channel, callback) { clientListeners[channel] = callback }},
        ClientEvents: {tick(callback) { tickCallbacks.push(callback) }},
        Client: {player: {sendData(channel, data) { sent.push({channel, data}) }}}, console
    }
    vm.runInNewContext(fs.readFileSync(clientFile, 'utf8'), context, {filename: clientFile})
    clientListeners['rest:model_semantics_pull']({data: {getString: () => 'model-alpha', getBoolean: () => false}})
    assert.deepEqual(requested, ['model-alpha'])
    api.ready = true
    for (let i = 0; i < 5; i++) tickCallbacks.forEach(callback => callback())
    assert.equal(sent[0].channel, 'rest:model_semantics_req')
    const json = JSON.stringify({pmxSha256: hash, modelId: 'model-alpha', bones: {}})
    clientListeners['rest:model_semantics_res']({data: {getString(key) { return ({pmxSha256: hash, modelId: 'model-alpha', json})[key] }}})
    assert.equal(saved.length, 1)
    clientListeners['rest:model_semantics_config']({data: {getBoolean(key) { return key === 'enabled' || key === 'autoAnnotateOnLoad' }}})
    for (let i = 0; i < 40; i++) tickCallbacks.forEach(callback => callback())
    assert.ok(requested.includes('model-beta'))

    const absentContext = {
        Java: {loadClass() { throw new Error('missing API') }},
        NetworkEvents: {dataReceived() { throw new Error('must not register without API') }},
        ClientEvents: {tick() { throw new Error('must not register without API') }}, console
    }
    assert.doesNotThrow(() => vm.runInNewContext(fs.readFileSync(clientFile, 'utf8'), absentContext))
})
