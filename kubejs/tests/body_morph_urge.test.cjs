const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const vm = require('node:vm')

const {read} = require('./pack_files.cjs')
const id = n => '91910000-0000-4000-8000-' + String(n).padStart(12, '0')
const MODEL = '博麗霊夢 ver3.00 -整合包版本'

function createHarness(opts = {}) {
    let tick = 100
    let clock = Date.now(), online = true
    let rootSeq = 0
    const morphListeners = new Map()
    const morphWeights = new Map() // npcId -> Map(morph -> weight)
    const hiddenMaterials = new Map()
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
    const subcommands = {}
    let clothingObserver = null
    let activeQueueId = ''
    let currentSpeech = null
    let budgetQuiet = false
    const eventLogFacts = []

    const npcId = id(1)
    const playerId = id(2)
    class LivingEntity {
        constructor(uuid) {
            this.uuid = uuid
            this.alive = true
            this.removed = false
            this.level = level
            this.x = 0; this.y = 64; this.z = 0
            this.damageOwned = []
        }
        isAlive() { return this.alive }
        isRemoved() { return this.removed }
        getX() { return this.x }
        getY() { return this.y }
        getZ() { return this.z }
        getDisplayName() { return { getString: () => '博丽灵梦' } }
        getPersistentData() {
            const owned = this.damageOwned
            return {
                getCompound: k => k === 'rest:battle_damage' ? {
                    getString: f => f === 'model' ? MODEL : '',
                    getList: f => f === 'ownedMorphs' ? {
                        size: () => owned.length,
                        getString: i => owned[i]
                    } : null
                } : null
            }
        }
    }
    class Mob extends LivingEntity {}
    class Player extends LivingEntity {}
    const level = {
        dimension: 'minecraft:overworld',
        getEntity(u) { return String(u) === npcId ? npc : null },
        getEntitiesWithin() { return { size: () => 1, get: () => npc } },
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
        getPlayerList() { return { getPlayer(u) { return online && String(u) === playerId ? player : null } } },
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
        getMorphWeights(ent) { return getMap(ent) },
        getHiddenMaterials(ent) {
            const key = String(ent.uuid)
            if (!hiddenMaterials.has(key)) hiddenMaterials.set(key, Object.assign(new Set(), {toArray() { return [...this] }}))
            return hiddenMaterials.get(key)
        },
        setMaterialsHidden(ent, model, updates) {
            const set = Transitions.getHiddenMaterials(ent)
            updates.forEach((hidden, material) => hidden ? set.add(material) : set.delete(material))
            return true
        },
        setMaterialHidden(ent, model, material, hidden) {
            return Transitions.setMaterialsHidden(ent, model, new Map([[material, hidden]]))
        }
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

    const exportedTargets = []
    const globalObj = {
        restClothingApprovalVisit: () => 'visit-1',
        restBattleDamage: {exportGarmentDamage(target, variant) {
            exportedTargets.push({target, variant})
            return JSON.stringify({version: 1, variant, durability: 92})
        }},
        bodyContactState: () => ({ ...bodyState }),
        cchatPmxTouchPolicy: () => ({
            identifyPlayer: !bodyState.sleeping && !bodyState.hypnotized && bodyState.visibility === 'seen',
            sleeping: !!bodyState.sleeping,
            hypnotized: !!bodyState.hypnotized,
            urgeScale: (bodyState.sleeping || bodyState.hypnotized) ? 0.1 : 1
        }),
        restBodyContactBeaten: () => beaten,
        restBeatenItemContact(n, p, item) { beatenContacts.push({ n, p, item }) },
        registerCchatScriptSubcommand(name, builder) { subcommands[name] = builder },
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
        LivingEntity,
        Mob,
        Player,
        Component: { literal: s => String(s) },
        UUID: { fromString: s => String(s) },
        HashMap: class extends Map { put(k, v) { this.set(k, v) } isEmpty() { return this.size === 0 } },
        Boolean: { TRUE: true, FALSE: false }
    }

    const ok = { isSuccess: () => true, getMessage: () => '' }
    const ctx = vm.createContext({
        global: globalObj,
        Date: {now: () => clock},
        Platform: { isLoaded: () => true },
        Utils: { server },
        Text: { of: String },
        Item: { of: (item, value) => ({ item, nbt: typeof value === 'string' ? value : undefined,
            count: typeof value === 'number' ? value : 1 }) },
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
        if (raw.materialAction) {
            const updates = new Map()
            for (const material of raw.hideMaterials || []) updates.set(material, true)
            for (const material of raw.showMaterials || []) updates.set(material, false)
            Transitions.setMaterialsHidden(npc, raw.model, updates)
        } else if (raw.morph) Transitions.setMorphWeight(npc, raw.model, raw.morph, raw.weight)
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
        disconnect: () => { online = false }, expire: () => { clock += 3600000 },
        setBeaten: v => { beaten = v },
        setGoverned: v => { governed = v },
        setBudgetQuiet: v => { budgetQuiet = v },
        setRecognizedName: v => { recognizedName = v },
        getWeight: morph => getMap(npc).get(morph) ?? 0,
        setWeight: (morph, w) => getMap(npc).set(morph, w),
        isMaterialHidden: material => Transitions.getHiddenMaterials(npc).has(material),
        observeClothing: () => clothingObserver ? JSON.parse(clothingObserver(JSON.stringify({ npcId })) || 'null') : null,
        fireTransition, startAutonomousSpeech, deliverChatMessage, runTick,
        global: globalObj,
        subcommands,
        extActions, rewardsGiven, hints, recordedEvents, emittedFixtures, decisionCalls, beatenContacts, consumedGestures, eventLogFacts, exportedTargets,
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
    assert.equal(h.exportedTargets.length, 1)
    assert.equal(h.exportedTargets[0].target, h.npc)
    assert.equal(h.exportedTargets[0].variant, 'bow')
    assert.match(h.rewardsGiven[0].nbt, /rest_garment_damage:/)
    assert.equal(h.emittedFixtures.length, 1)
    assert.equal(h.emittedFixtures[0].fixture.producer, 'rest:body_morph_event')
    assert.equal(h.emittedFixtures[0].fixture.playerId, h.playerId)
    assert.equal(h.emittedFixtures[0].fixture.payload.transitionId, id(60))
    h.decisionCalls[0].callback({allow: true})
    assert.equal(h.rewardsGiven.length, 1)
    assert.equal(h.emittedFixtures.length, 1)
    assert.equal(h.emittedFixtures[0].fixture.summary, 'Tester摘下了你的蝴蝶结头饰。')
    assert.equal(h.observeClothing().summary, '当前衣着状态：蝴蝶结头饰已被摘下。')
})

test('late clothing decisions cannot change a later visit, equipment, player or unloaded script', () => {
    for (const invalidate of [
        h => h.unload(), h => { h.global.restClothingApprovalVisit = () => 'reopened' },
        h => { h.player.removed = true }, h => { h.npc.level = {} }, h => h.disconnect(), h => h.expire(),
        h => { h.setWeight('隐藏·头饰', 0.4) }, h => { h.setGoverned(false) }
    ]) {
        const h = createHarness()
        h.fireTransition({})
        invalidate(h)
        const before = h.getWeight('隐藏·头饰')
        h.decisionCalls[0].callback({allow: true})
        assert.equal(h.getWeight('隐藏·头饰'), before)
        assert.equal(h.emittedFixtures.length, 0)
        assert.equal(h.rewardsGiven.length, 0)
    }
})

test('an approved removal keeps the garment when damage export or delivery fails', () => {
    for (const fail of [h => { h.global.restBattleDamage.exportGarmentDamage = () => { throw Error('export') } },
        h => { h.player.give = () => { throw Error('inventory') } }]) {
        const h = createHarness()
        fail(h)
        h.fireTransition({})
        h.decisionCalls[0].callback({allow: true})
        assert.equal(h.getWeight('隐藏·头饰'), 0)
        assert.equal(h.rewardsGiven.length, 0)
        assert.equal(h.emittedFixtures.length, 0)
    }
})

test('awake set_materials removal rolls back while pending, commits on approval, and stays restored on rejection', () => {
    const accepted = createHarness()
    accepted.fireTransition({ruleId: 'rest:reimu_remove_bow', morph: '', materialAction: 'hide', hideMaterials: ['帽子1']})
    assert.equal(accepted.isMaterialHidden('帽子1'), false)
    assert.equal(accepted.getWeight('隐藏·头饰'), 0)
    assert.equal(accepted.decisionCalls.length, 1)
    accepted.decisionCalls[0].callback({allow: true, classification: 'APPROPRIATE', stop: false, feedback: ''})
    assert.equal(accepted.isMaterialHidden('帽子1'), true)

    const rejected = createHarness({budgetQuiet: true})
    rejected.setBudgetQuiet(true)
    rejected.fireTransition({ruleId: 'rest:reimu_remove_bow', morph: '', materialAction: 'hide', hideMaterials: ['帽子1']})
    assert.equal(rejected.isMaterialHidden('帽子1'), false)
    assert.equal(rejected.decisionCalls.length, 1)
    rejected.decisionCalls[0].callback({allow: false, classification: 'INAPPROPRIATE', stop: true, feedback: ''})
    assert.equal(rejected.isMaterialHidden('帽子1'), false)
    assert.equal(rejected.getWeight('隐藏·头饰'), 0)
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

// A character who is not lucid cannot agree to being undressed: the removal is put back at once, never rewarded,
// never sent for approval, and noted as an attempt she learns of when she comes round.
for (const [label, opts] of [
    ['sleeping', { bodyState: { sleeping: true, visibility: 'unseen' } }],
    ['hypnotized', { bodyState: { hypnotized: true, visibility: 'unseen' } }],
    ['drunk past tipsy', { bodyState: { impaired: true, visibility: 'seen' } }],
    ['beaten', { beaten: true }]
]) {
    test(`a ${label} NPC cannot be undressed: removal and loosening revert, no reward, one noted attempt`, () => {
        const h = createHarness(opts)
        const noted = []
        h.global.restLucidityViolation = (npc, player, kind, detail) => { noted.push([kind, detail.item]); return true }
        h.fireTransition({ ruleId: 'rest:reimu_remove_bow', morph: '隐藏·头饰' })
        assert.equal(h.decisionCalls.length, 0)
        assert.equal(h.getWeight('隐藏·头饰'), 0, 'put back')
        assert.equal(h.rewardsGiven.length, 0)
        assert.equal(h.recordedEvents.length, 0)
        assert.equal(h.emittedFixtures.length, 0)
        assert.equal(h.beatenContacts.length, 0)
        assert.match(h.hints.at(-1).msg, /没法回应你/)
        h.fireTransition({ ruleId: 'rest:reimu_loosen_scarf', morph: '衣装·领巾放松' })
        assert.equal(h.getWeight('衣装·领巾放松'), 0, 'loosening is undressing too')
        assert.equal(JSON.stringify(noted), JSON.stringify([['clothing_removal', '蝴蝶结头饰'], ['clothing_removal', '领巾']]))
        const fact = { get: k => ({ ruleId: 'rest:reimu_remove_bow', player: h.playerId, target: h.npcId })[k] }
        assert.equal(h.global.restBodyMorphRequiresApproval(fact), true,
            'the reward script never grants it')
    })
}

test('putting clothes back on stays allowed while she is asleep', () => {
    const h = createHarness({ bodyState: { sleeping: true, visibility: 'unseen' } })
    h.setWeight('隐藏·头饰', 1)
    h.fireTransition({ ruleId: 'rest:reimu_wear_bow', part: 'bow_mount', morph: '隐藏·头饰', fromWeight: 1, weight: 0,
        gesture: 'item_use', item: 'youkaishomecoming:reimu_hairband' })
    assert.equal(h.getWeight('隐藏·头饰'), 0)
    assert.equal(h.decisionCalls.length, 0)
    assert.equal(h.recordedEvents.length, 1)
    assert.match(h.recordedEvents[0].description, /^睡梦中隐约感觉到，/)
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

test('body_morph_urge.json covers every set_morph rule in reimu_clothes.json', () => {
    const profile = JSON.parse(read('data/rest/mmd_body_profiles/reimu_clothes.json'))
    const urgeCfg = JSON.parse(read('config/body_morph_urge.json'))
    const setMorphRules = profile.transitions.filter(t => t.set_morph)
    for (const rule of setMorphRules) {
        assert.ok(urgeCfg.rules[rule.id], 'missing rule in body_morph_urge.json: ' + rule.id)
        if (rule.gesture === 'item_use') {
            assert.equal(urgeCfg.rules[rule.id].requiresApproval, false)
            assert.equal(urgeCfg.rules[rule.id].path, 'itemUse')
        }
    }
})

test('wear-back clears paired loosen morphs automatically', () => {
    const h = createHarness()
    h.setWeight('衣装·左袖放宽', 1)
    h.setWeight('隐藏·左袖', 1)
    h.fireTransition({
        ruleId: 'rest:reimu_wear_left_sleeve',
        part: 'left_arm',
        morph: '隐藏·左袖',
        fromWeight: 1,
        weight: 0,
        gesture: 'item_use',
        item: 'kubejs:reimu_left_sleeve'
    })
    assert.equal(h.getWeight('隐藏·左袖'), 0)
    assert.equal(h.getWeight('衣装·左袖放宽'), 0)
    assert.equal(h.observeClothing(), null)
})

test('/cchat_script clothes_restore resets manual removals/loosenings but skips battle_damage ownedMorphs', () => {
    const h = createHarness()
    h.setWeight('隐藏·外褂', 1)
    h.setWeight('衣装·左袖放宽', 1)
    h.setWeight('隐藏·左袖', 1)
    h.setWeight('隐藏·头饰', 1)
    // Mark coat as owned by battle_damage (destroyed in combat)
    h.npc.damageOwned = ['隐藏·外褂']

    assert.equal(typeof h.subcommands.clothes_restore, 'function')
    const msgs = []
    let registeredNode = null
    const makeNode = name => {
        const node = { name, children: [], exec: null }
        node.requires = () => node
        node.executes = fn => { node.exec = fn; return node }
        node.then = child => { node.children.push(child); return node }
        return node
    }
    const rootNode = makeNode('cchat_script')
    h.subcommands.clothes_restore(
        rootNode,
        { literal: makeNode, argument: makeNode },
        { ENTITY: { create: () => 'entity_arg', getResult: () => h.npc } },
        {}
    )
    registeredNode = rootNode.children[0]
    assert.equal(registeredNode.name, 'clothes_restore')

    const ctx = {
        getSource: () => ({
            getEntity: () => h.player,
            sendSuccess: (component) => {
                assert.notEqual(typeof component, 'function', 'KubeJS 1.20.1 sendSuccess requires direct Component, not Supplier')
                msgs.push(String(component))
            },
            sendFailure: (m) => msgs.push('FAIL:' + m)
        })
    }
    // Execute explicit target branch
    const targetBranch = registeredNode.children[0]
    const ret = targetBranch.exec(ctx)
    assert.equal(ret, 1)
    // Manual removals & loosenings restored
    assert.equal(h.getWeight('隐藏·左袖'), 0)
    assert.equal(h.getWeight('衣装·左袖放宽'), 0)
    assert.equal(h.getWeight('隐藏·头饰'), 0)
    // Battle-damage owned coat preserved
    assert.equal(h.getWeight('隐藏·外褂'), 1)
    assert.match(msgs[0], /已恢复 2 件衣着/)
    assert.match(msgs[0], /战损破损/)
})

test('lying-down (unasked) clothing wear bypasses bare-hand entry.attempt guard while keeping bare-hand guard strict', () => {
    let guard = null, holdGuard = null
    let sleeping = true, hypnotized = false
    const unload = []
    const receivers = {}
    const blocked = [], packets = []
    const playerId = id(20), npcId = id(21), screenId = id(22)
    let npc
    const level = { getEntity: u => String(u) === npcId ? npc : null, getTime: () => 100 }
    class Mob {
        constructor(u) { this.uuid = u; this.level = level }
    }
    npc = new Mob(npcId)
    const player = {
        uuid: playerId, level,
        mainHandItem: { id: 'kubejs:reimu_left_sleeve' },
        isAlive: () => true, isSpectator: () => false, isInvisible: () => false,
        sendData(_name, payload) { packets.push(JSON.parse(payload.json)) }
    }
    const globalObj = {
        restBodyContactBeaten: () => false,
        restLucidityViolation: (_npc, _player, kind) => blocked.push(kind),
        bodyContactState: () => ({ sleeping, hypnotized, aroused: false, visibility: 'unseen' })
    }
    const classes = {
        UUID: { fromString: s => String(s), randomUUID: () => id(99) },
        LivingEntity: Mob, Mob,
        ModelStateApi: { getState: () => ({ modelId: () => MODEL }) },
        CreatureChatStudioService: { isPersonaEnabled: () => true, resolveActivePersona: () => 'Reimu' },
        AttentiveTalkGoal: { holdPosition: () => ({ close() {} }) },
        BodyContactMovement: { activelyWalking: () => false },
        BodyInteractionApi: {
            registerServerContactGuard(owner, fn) { guard = fn },
            registerServerHeldPoseGuard(owner, fn) { holdGuard = fn },
            canReach: () => true, interrupt() {}, register() {}, unregister() {}, unregisterServerContactGuard() {}, unregisterServerHeldPoseGuard() { holdGuard = null }
        }
    }
    const ok = { isSuccess: () => true }
    const ctx = vm.createContext({
        global: globalObj,
        Utils: { server: { tickCount: 100, getPlayerList: () => ({ getPlayer: () => player }), playerList: { getPlayer: () => player } } },
        Text: { of: String },
        JsonIO: {
            read: () => ({}),
            readString: f => read(f.slice('kubejs/'.length))
        },
        console: { info() {}, warn() {}, error() {} },
        Java: { loadClass: name => classes[name.split('.').pop()] },
        ServerEvents: { tick() {} },
        PlayerEvents: { loggedOut() {} },
        NetworkEvents: { dataReceived(ch, fn) { receivers[ch] = fn } },
        CreatureChatEvents: {
            registerCustomInteraction: () => ok,
            registerPerceptionProducer: () => ok,
            onScriptUnload: fn => unload.push(fn)
        }
    })
    vm.runInContext(read('server_scripts/touch_dialogue_focus.js'), ctx, { filename: 'touch_dialogue_focus.js' })

    // Open F8 while Reimu is sleeping -> status becomes 'unasked' with entry.attempt = null
    receivers['rest:body_contact']({
        player,
        data: { getString: k => ({ op: 'open', screen: screenId, target: npcId, attempt: '' })[k] }
    })

    // Bare-hand guard without probe attempt is still false
    assert.equal(guard(playerId, npcId), false)
    // Scoped clothing wear permission succeeds in 'unasked' (sleeping) state
    const allowedDuringWear = globalObj.restWithClothingWearPermission(playerId, npcId, () => guard(playerId, npcId))
    assert.equal(allowedDuringWear, true)
    // After wear finishes, bare-hand guard is immediately strict again
    assert.equal(guard(playerId, npcId), false)
    // Nobody poses a sleeper: the held-pose guard refuses while she is not lucid.
    assert.equal(holdGuard(playerId, npcId), false)
    const visit = globalObj.restClothingApprovalVisit(playerId, npcId)
    assert.ok(visit)
    assert.equal(globalObj.restClothingApprovalVisit(playerId, npcId), visit)
    assert.equal(globalObj.restClothingApprovalVisit(playerId, id(888)), '')
    sleeping = false
    hypnotized = true
    assert.equal(guard(playerId, npcId), false)
    assert.equal(holdGuard(playerId, npcId), false)
    receivers['rest:body_contact']({
        player,
        data: { getString: k => ({op: 'probe', screen: screenId, target: npcId, attempt: '1'})[k] }
    })
    assert.deepEqual(blocked, ['touch'])
    assert.match(packets.at(-1).feedback, /没法回应/)
    assert.equal(globalObj.restWithClothingWearPermission(playerId, npcId, () => guard(playerId, npcId)), true)
    hypnotized = false
    assert.equal(holdGuard(playerId, npcId), false)
    for (const fn of unload) fn()
    assert.equal(holdGuard, null)
})
