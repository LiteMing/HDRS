const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const vm = require('node:vm')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const id = n => '91910000-0000-4000-8000-' + String(n).padStart(12, '0')
const MODEL = '博麗霊夢 ver3.00 · 触摸与战损'

function createHarness(opts = {}) {
    let tick = 100
    let rootSeq = 0
    const morphListeners = new Map()
    const morphWeights = new Map() // npcId -> Map(morph -> weight)
    const rewardsGiven = []
    const hints = []
    const recordedEvents = []
    const emittedFixtures = []
    const decisionCalls = []
    const beatenContacts = []
    const consumedGestures = []
    const extActions = {}
    const beforeSpeechHooks = []
    const receiveMessageHooks = []
    const tickHooks = []
    const unloadHooks = []
    let clothingObserver = null
    let activeQueueId = ''
    let currentSpeech = null
    let budgetQuiet = false
    const eventLogFacts = []

    const npcId = id(1)
    const playerId = id(2)
    class Mob {
        constructor(uuid) {
            this.uuid = uuid
            this.alive = true
            this.removed = false
            this.level = level
        }
        isAlive() { return this.alive }
        isRemoved() { return this.removed }
    }
    const level = {
        dimension: 'minecraft:overworld',
        getEntity(u) { return String(u) === npcId ? npc : null },
        getTime() { return tick }
    }
    const npc = new Mob(npcId)
    const player = {
        uuid: playerId,
        level,
        alive: true,
        removed: false,
        spectator: false,
        invisible: false,
        isAlive() { return this.alive },
        isRemoved() { return this.removed },
        isSpectator() { return this.spectator },
        isInvisible() { return this.invisible },
        give(item) { rewardsGiven.push(item) },
        displayClientMessage(msg, actionbar) { hints.push({ msg: String(msg), actionbar }) }
    }
    const server = {
        get tickCount() { return tick },
        getPlayerList() { return { getPlayer(u) { return String(u) === playerId ? player : null } } },
        getAllLevels() { return [level] }
    }

    const bodyState = Object.assign({ sleeping: false, hypnotized: false, aroused: false, visibility: 'seen' }, opts.bodyState)
    let beaten = !!opts.beaten
    let governed = opts.governed !== false
    let recognizedName = opts.recognizedName !== undefined ? opts.recognizedName : 'Tester'

    function getMap(ent) {
        const key = String(ent.uuid)
        if (!morphWeights.has(key)) morphWeights.set(key, new Map())
        return morphWeights.get(key)
    }

    const Transitions = {
        register(name, fn) { morphListeners.set(name, fn) },
        unregister(name) { morphListeners.delete(name) },
        setMorphWeight(ent, model, morph, w) {
            getMap(ent).set(morph, Number(w))
            return true
        },
        getMorphWeights(ent) { return getMap(ent) }
    }

    const Models = {
        getState(ent) {
            return String(ent.uuid) === npcId ? { modelId: () => MODEL } : null
        }
    }

    function appendEventLog(pathName, text, disclosedName) {
        const rootId = 'root-' + (++rootSeq)
        const turn = budgetQuiet ? null : {
            addressee: () => ({
                kind: () => disclosedName ? 'PLAYER' : 'NONE',
                entityId: () => disclosedName ? playerId : '',
                displayName: () => disclosedName || ''
            }),
            billingPlan: () => ({ causalRootRequestId: () => rootId })
        }
        eventLogFacts.push({
            eventPath: () => pathName,
            speechTurn: () => turn,
            text,
            rootId
        })
        return rootId
    }

    const NearbyEventTracker = {
        recordPlayerObservation(obs, p, pathName, description, disclosedName, factor, floor) {
            recordedEvents.push({ mode: 'anonymous', path: pathName, description, disclosedName, factor, floor })
            appendEventLog(pathName, description, disclosedName)
            return true
        }
    }

    const globalObj = {
        bodyContactState: () => ({ ...bodyState }),
        cchatPmxTouchPolicy: () => ({
            identifyPlayer: !bodyState.sleeping && !bodyState.hypnotized && bodyState.visibility === 'seen',
            sleeping: !!bodyState.sleeping,
            hypnotized: !!bodyState.hypnotized,
            urgeScale: (bodyState.sleeping || bodyState.hypnotized) ? 0.1 : 1
        }),
        restBodyContactBeaten: () => beaten,
        restBeatenItemContact(n, p, item) { beatenContacts.push({ n, p, item }) },
        cchatPmxTouchConsumeGesture(n, p, gid) { consumedGestures.push({ n, p, gid }); return true },
        bodyContactDecision(mob, person, kind, observation, callback, anonymous, observedState) {
            decisionCalls.push({ mob, person, kind, observation, callback, anonymous, observedState })
            return true
        }
    }

    const classes = {
        BodyMorphTransitionApi: Transitions,
        ModelStateApi: Models,
        NearbyEventTracker,
        CreatureChatStudioService: {
            isPersonaEnabled: () => governed,
            resolveActivePersona: () => governed ? 'Reimu' : ''
        },
        CreatureChatQueryService: {
            getChatDataIfPresent: idStr => idStr === npcId ? { eventLogFacts: () => eventLogFacts } : null
        },
        EntityChatData: { MAX_EVENT_LOG_SIZE: 32, EVENT_LOG_TTL_TICKS: 2400 },
        NpcTurnQueueService: { INSTANCE: { activeRequestId: () => activeQueueId } },
        NpcSpeechLifecycle: { INSTANCE: { current: () => currentSpeech } },
        'AutonomousSpeechHooks$Decision': { proceed: () => 'PROCEED' },
        ArrayList: class FakeArrayList extends Array {
            constructor(src) {
                super()
                if (Array.isArray(src)) this.push(...src)
            }
            size() { return this.length }
            isEmpty() { return this.length === 0 }
            get(i) { return this[i] }
        },
        Mob,
        UUID: { fromString: s => String(s) }
    }

    const ok = { isSuccess: () => true, getMessage: () => '' }
    const ctx = vm.createContext({
        global: globalObj,
        Platform: { isLoaded: () => true },
        Utils: { server },
        Text: { of: String },
        Item: { of: (item, count) => ({ item, count }) },
        console: { info() {}, warn() {}, error() {} },
        JsonIO: {
            read: file => JSON.parse(read(file.slice('kubejs/'.length))),
            readString: file => read(file.slice('kubejs/'.length))
        },
        Java: { loadClass: name => classes[name.split('.').pop()] },
        ServerEvents: { tick: fn => tickHooks.push(fn) },
        CreatureChatEvents: {
            registerPerceptionProducer: () => ok,
            registerPerceptionObserver: (producerId, fn) => {
                if (producerId === 'rest:body_morph_state') clothingObserver = fn
                return ok
            },
            emitPerceptionFixture: (entityId, json) => {
                emittedFixtures.push({ entityId, fixture: JSON.parse(json) })
                return ok
            },
            registerExtensionAction(ns, idName, scope, hint, exec, offer) {
                extActions[ns + ':' + idName] = { exec, offer, hint }
                return ok
            },
            onBeforeAutonomousSpeech(owner, fn) { beforeSpeechHooks.push(fn) },
            removeBeforeAutonomousSpeech() {},
            onPlayerReceiveMessage(fn) { receiveMessageHooks.push(fn) },
            beginPlayerObservation(n, p) {
                if (n !== npcId || p !== playerId) return null
                return {
                    recognizedName: () => recognizedName,
                    record(pathName, description, factor, floor) {
                        recordedEvents.push({ mode: 'named', path: pathName, description, disclosedName: recognizedName, factor, floor })
                        appendEventLog(pathName, description, recognizedName)
                        return true
                    }
                }
            },
            onScriptUnload: fn => unloadHooks.push(fn)
        }
    })

    // Load in alphabetical KubeJS order: rewards & speech load BEFORE cchat/dialogue/body_morph_urge.js!
    for (const script of [
        'server_scripts/body_contact_morph_rewards.js',
        'server_scripts/body_contact_speech.js',
        'server_scripts/cchat/dialogue/body_morph_urge.js'
    ]) {
        vm.runInContext(read(script), ctx, { filename: script })
    }

    function fireTransition(overrides) {
        const raw = Object.assign({
            player: playerId,
            target: npcId,
            model: MODEL,
            profileId: 'rest:reimu_clothes',
            part: 'bow',
            ruleId: 'rest:reimu_remove_bow',
            morph: '隐藏·头饰',
            fromWeight: 0,
            weight: 1,
            gestureId: id(50),
            transitionId: id(60),
            gesture: 'pull',
            material: '头饰',
            bone: '頭',
            item: ''
        }, overrides)
        // Simulate mmdskin commitMorph setting weight before notifying listeners
        Transitions.setMorphWeight(npc, raw.model, raw.morph, raw.weight)
        const fact = { get: k => raw[k] }
        for (const fn of morphListeners.values()) fn(fact)
        return raw
    }

    function startAutonomousSpeech(rootId, queueId = 'q-1') {
        activeQueueId = queueId
        for (const fn of beforeSpeechHooks) {
            fn({ npcId: () => npcId, trigger: () => 'PUBLIC_URGE_EVENT', causalRoot: () => rootId })
        }
        return queueId
    }

    function deliverChatMessage(message, behaviors = [], queueId = 'q-1') {
        let done = false
        currentSpeech = { owner: () => 'LLM', completion: () => ({ isDone: () => done }) }
        const event = {
            getEntityId: () => npcId,
            isPublic: () => true,
            isCancelled: () => false,
            getMessage: () => message,
            getBehaviors: () => behaviors.map(name => ({ getName: () => name }))
        }
        for (const fn of receiveMessageHooks) fn(event)
        done = true
        return event
    }

    function runTick(delta = 1) {
        tick += delta
        for (const fn of tickHooks) fn({ server })
    }

    return {
        npc, player, npcId, playerId, bodyState,
        setBeaten: v => { beaten = v },
        setGoverned: v => { governed = v },
        setBudgetQuiet: v => { budgetQuiet = v },
        setRecognizedName: v => { recognizedName = v },
        getWeight: morph => getMap(npc).get(morph) ?? 0,
        setWeight: (morph, w) => getMap(npc).set(morph, w),
        observeClothing: () => clothingObserver ? JSON.parse(clothingObserver(JSON.stringify({ npcId })) || 'null') : null,
        fireTransition, startAutonomousSpeech, deliverChatMessage, runTick,
        extActions, rewardsGiven, hints, recordedEvents, emittedFixtures, decisionCalls, beatenContacts, consumedGestures, eventLogFacts,
        unload: () => unloadHooks.forEach(fn => fn())
    }
}

test('awake removal holds morph & reward until JEV passes (OR gate)', () => {
    const h = createHarness()
    h.fireTransition({ ruleId: 'rest:reimu_remove_bow', morph: '隐藏·头饰' })

    // Reverted immediately & reward withheld while awaiting JEV/CHAT
    assert.equal(h.getWeight('隐藏·头饰'), 0)
    assert.equal(h.rewardsGiven.length, 0)
    assert.equal(h.consumedGestures.length, 1)
    assert.equal(h.decisionCalls.length, 1)
    assert.equal(h.decisionCalls[0].kind, 'clothing_removal')
    assert.equal(h.recordedEvents.length, 1)
    assert.equal(h.recordedEvents[0].path, 'tactileContact')
    assert.match(h.recordedEvents[0].description, /试图摘下你的蝴蝶结头饰/)

    // JEV passes -> immediately commits morph, emits fact & grants hairband once
    assert.equal(h.emittedFixtures.length, 0)
    h.decisionCalls[0].callback({ allow: true, classification: 'APPROPRIATE', stop: false, feedback: '' })
    assert.equal(h.getWeight('隐藏·头饰'), 1)
    assert.equal(h.rewardsGiven.length, 1)
    assert.equal(h.rewardsGiven[0].item, 'youkaishomecoming:reimu_hairband')
    assert.equal(h.emittedFixtures.length, 1)
    assert.equal(h.emittedFixtures[0].fixture.producer, 'rest:body_morph_event')
    assert.equal(h.emittedFixtures[0].fixture.playerId, h.playerId)
    assert.equal(h.emittedFixtures[0].fixture.summary, 'Tester摘下了你的蝴蝶结头饰。')
    assert.equal(h.observeClothing().summary, '当前衣着状态：蝴蝶结头饰已被摘下。')
})

test('awake removal: JEV rejects, CHAT explicit rest:touch_continue passes', () => {
    const h = createHarness()
    h.fireTransition({ ruleId: 'rest:reimu_remove_coat', part: 'coat', morph: '隐藏·外褂' })

    // JEV rejects -> stays reverted, waiting for CHAT
    h.decisionCalls[0].callback({ allow: false, classification: 'INAPPROPRIATE', stop: true, feedback: '' })
    assert.equal(h.getWeight('隐藏·外褂'), 0)
    assert.equal(h.hints.length, 0)

    // CHAT starts autonomous speech and executes rest:touch_continue
    const rootId = h.eventLogFacts.at(-1).rootId
    const qId = h.startAutonomousSpeech(rootId, 'q-coat')
    const offer = h.extActions['rest:touch_continue'].offer(JSON.stringify({ entityId: h.npcId, eventRoot: rootId }))
    assert.equal(offer, qId)
    const res = JSON.parse(h.extActions['rest:touch_continue'].exec({ entityId: () => h.npcId, stringArgument: () => qId }))
    assert.equal(res.success, true)

    assert.equal(h.getWeight('隐藏·外褂'), 1)
    assert.equal(h.observeClothing().summary, '当前衣着状态：外褂已被脱下。')
})

test('awake removal: JEV rejects, CHAT spoken line reviewed as CONTINUE with clothingRemoval context passes', () => {
    const h = createHarness()
    h.fireTransition({ ruleId: 'rest:reimu_remove_left_sleeve', part: 'left_sleeve', morph: '隐藏·左袖' })
    h.decisionCalls[0].callback({ allow: false, classification: 'INAPPROPRIATE', stop: true, feedback: '' })
    assert.equal(h.getWeight('隐藏·左袖'), 0)

    const rootId = h.eventLogFacts.at(-1).rootId
    h.startAutonomousSpeech(rootId, 'q-sleeve')
    h.deliverChatMessage('好吧，帮你拆下来透透气。', [], 'q-sleeve')
    h.runTick(1)

    // Review continuation JEV must receive clothingRemoval context
    assert.equal(h.decisionCalls.length, 2)
    assert.equal(h.decisionCalls[1].kind, 'continuation')
    assert.equal(h.decisionCalls[1].observedState.clothingRemoval, '左袖')

    h.decisionCalls[1].callback({ action: 'CONTINUE' })
    assert.equal(h.getWeight('隐藏·左袖'), 1)
})

test('awake removal: both JEV and CHAT reject -> morph stays on and no reward given', () => {
    const h = createHarness()
    h.fireTransition({ ruleId: 'rest:reimu_remove_bow', morph: '隐藏·头饰' })
    h.decisionCalls[0].callback({ allow: false, classification: 'INAPPROPRIATE', stop: true, feedback: '' })

    const rootId = h.eventLogFacts.at(-1).rootId
    const qId = h.startAutonomousSpeech(rootId, 'q-refuse')
    h.extActions['rest:touch_exit'].exec({ entityId: () => h.npcId, stringArgument: () => qId })

    assert.equal(h.getWeight('隐藏·头饰'), 0)
    assert.equal(h.rewardsGiven.length, 0)
    assert.equal(h.emittedFixtures.length, 0)
    assert.equal(h.hints.length, 1)
    assert.match(h.hints[0].msg, /没有允许取下蝴蝶结头饰/)
})

test('awake removal: budget-quiet CHAT + JEV timeout -> fail-closed rejection', () => {
    const h = createHarness()
    h.setBudgetQuiet(true)
    h.fireTransition({ ruleId: 'rest:reimu_remove_bow', morph: '隐藏·头饰' })

    // CHAT immediately failed due to no SpeechTurn; JEV times out (callback(null))
    h.decisionCalls[0].callback(null)
    assert.equal(h.getWeight('隐藏·头饰'), 0)
    assert.equal(h.rewardsGiven.length, 0)
})

test('stealth unseen awake removal sends anonymous JEV and anonymous urge', () => {
    const h = createHarness({ bodyState: { visibility: 'unseen' } })
    h.fireTransition({ ruleId: 'rest:reimu_remove_coat', part: 'coat', morph: '隐藏·外褂' })

    assert.equal(h.decisionCalls[0].anonymous, true)
    assert.match(h.decisionCalls[0].observation, /^有人试图脱下你的外褂/)
    assert.equal(h.recordedEvents[0].mode, 'anonymous')
    assert.equal(h.recordedEvents[0].disclosedName, '')
})

test('wear-back bypasses LLM approval and emits both perception fact and itemUse urge immediately', () => {
    const h = createHarness()
    h.setWeight('隐藏·头饰', 1)
    h.fireTransition({
        ruleId: 'rest:reimu_wear_bow',
        part: 'bow_mount',
        morph: '隐藏·头饰',
        fromWeight: 1,
        weight: 0,
        gesture: 'item_use',
        item: 'youkaishomecoming:reimu_hairband'
    })

    assert.equal(h.getWeight('隐藏·头饰'), 0)
    assert.equal(h.decisionCalls.length, 0)
    assert.equal(h.emittedFixtures.length, 1)
    assert.equal(h.emittedFixtures[0].fixture.producer, 'rest:body_morph_event')
    assert.equal(h.emittedFixtures[0].fixture.playerId, h.playerId)
    assert.equal(h.emittedFixtures[0].fixture.subject.type, 'entity')
    assert.equal(h.emittedFixtures[0].fixture.summary, 'Tester帮你重新戴上了蝴蝶结头饰。')
    assert.equal(h.emittedFixtures[0].fixture.payload.kind, 'wear')
    assert.equal(h.recordedEvents.length, 1)
    assert.equal(h.recordedEvents[0].path, 'itemUse')
    assert.equal(h.recordedEvents[0].factor, 20)
    assert.match(h.recordedEvents[0].description, /帮你重新戴上了蝴蝶结头饰/)
    assert.equal(h.observeClothing(), null)
})

test('anonymous and generic item_use wear-back emit anonymous/fallback fact and urge without LLM approval', () => {
    const h = createHarness({ bodyState: { visibility: 'unseen' } })
    h.fireTransition({
        ruleId: 'rest:custom_wear_coat',
        part: 'coat',
        morph: '隐藏·外褂',
        fromWeight: 1,
        weight: 0,
        gesture: 'item_use',
        item: 'kubejs:custom_coat'
    })

    assert.equal(h.getWeight('隐藏·外褂'), 0)
    assert.equal(h.decisionCalls.length, 0)
    assert.equal(h.emittedFixtures.length, 1)
    assert.equal(h.emittedFixtures[0].fixture.playerId, undefined)
    assert.equal(h.emittedFixtures[0].fixture.subject.type, 'region')
    assert.equal(h.emittedFixtures[0].fixture.summary, '有人帮你重新穿戴好了衣物。')
    assert.equal(h.recordedEvents.length, 1)
    assert.equal(h.recordedEvents[0].mode, 'anonymous')
    assert.equal(h.recordedEvents[0].path, 'itemUse')
    assert.equal(h.recordedEvents[0].factor, 20)
})

test('sleeping NPC bypasses approval, commits morph + reward immediately, and emits low-scale anonymous urge', () => {
    const h = createHarness({ bodyState: { sleeping: true, visibility: 'unseen' } })
    h.fireTransition({ ruleId: 'rest:reimu_remove_bow', morph: '隐藏·头饰' })

    assert.equal(h.decisionCalls.length, 0)
    assert.equal(h.getWeight('隐藏·头饰'), 1)
    assert.equal(h.rewardsGiven.length, 1)
    assert.equal(h.recordedEvents.length, 1)
    assert.equal(h.recordedEvents[0].mode, 'anonymous')
    assert.match(h.recordedEvents[0].description, /^睡梦中隐约感觉到，/)
    assert.ok(h.recordedEvents[0].factor < 1.5)
})

test('beaten NPC bypasses approval, commits morph + reward, and records beatenContact', () => {
    const h = createHarness({ beaten: true })
    h.fireTransition({ ruleId: 'rest:reimu_remove_bow', morph: '隐藏·头饰' })

    assert.equal(h.decisionCalls.length, 0)
    assert.equal(h.getWeight('隐藏·头饰'), 1)
    assert.equal(h.rewardsGiven.length, 1)
    assert.equal(h.recordedEvents.length, 0)
    assert.equal(h.beatenContacts.length, 1)
    assert.equal(h.beatenContacts[0].item, '蝴蝶结头饰')
})

test('clothing state observer supersedes loosened sleeve once sleeve is removed', () => {
    const h = createHarness()
    assert.equal(h.observeClothing(), null)

    h.setWeight('衣装·左袖放宽', 1)
    assert.equal(h.observeClothing().summary, '当前衣着状态：左袖被拉松了。')

    h.setWeight('隐藏·左袖', 1)
    assert.equal(h.observeClothing().summary, '当前衣着状态：左袖已被拆下。')

    h.setWeight('隐藏·外褂', 1)
    assert.equal(h.observeClothing().summary, '当前衣着状态：左袖已被拆下，外褂已被脱下。')
})
