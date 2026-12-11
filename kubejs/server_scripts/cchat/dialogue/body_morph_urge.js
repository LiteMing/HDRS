// requires: creaturechat
// requires: mmdskin
// Routes body morph transitions (clothing removal / wear / loosening) into CChat urge & perception,
// gating awake clothing removals on dual-channel (CHAT || JEV) approval.
;(function () {
    if (!Platform.isLoaded('mmdskin')) return

    var Transitions = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    var Models = Java.loadClass('com.shiroha.mmdskin.api.ModelStateApi')
    var Events = Java.loadClass('com.owlmaddie.tracker.NearbyEventTracker')
    var Studio = Java.loadClass('com.owlmaddie.studio.CreatureChatStudioService')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var Mob = Java.loadClass('net.minecraft.world.entity.Mob')
    var Player = Java.loadClass('net.minecraft.world.entity.player.Player')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var UUID = Java.loadClass('java.util.UUID')

    var listenerId = 'rest:body_morph_urge'
    var eventProducerId = 'rest:body_morph_event'
    var stateProducerId = 'rest:body_morph_state'
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/body_morph_urge.json')))
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    if (global.restModelSidecars) cfg = global.restModelSidecars.merge('body_morph_urge.json', cfg)
    var rules = cfg.rules || {}
    var modelStates = cfg.models || {}
    var approvalTimeoutMs = Number(cfg.approvalTimeoutMs) || 15000
    var pendingApprovals = Object.create(null)
    var retired = false

    function findEntity(npcId, player) {
        if (!npcId) return null
        var uuid
        try { uuid = UUID.fromString(String(npcId)) } catch (invalid) { return null }
        if (player && player.level) {
            var direct = player.level.getEntity(uuid)
            if (direct) return direct
        }
        var server = Utils.server
        if (!server || typeof server.getAllLevels !== 'function') return null
        var levels = server.getAllLevels()
        if (Array.isArray(levels)) {
            for (var i = 0; i < levels.length; i++) {
                var found = levels[i] && levels[i].getEntity(uuid)
                if (found) return found
            }
            return null
        }
        if (levels && typeof levels.iterator === 'function') {
            var it = levels.iterator()
            while (it.hasNext()) {
                var lvl = it.next()
                var ent = lvl && lvl.getEntity(uuid)
                if (ent) return ent
            }
        }
        return null
    }

    function currentModel(npc) {
        if (!npc) return ''
        var binding = Models.getState(npc)
        return binding ? String(binding.modelId() || '') : ''
    }

    function isGoverned(npc) {
        if (!npc) return false
        if (typeof Mob === 'function' && !(npc instanceof Mob)) return false
        var id = String(npc.uuid)
        return Studio.isPersonaEnabled(id) && !!String(Studio.resolveActivePersona(id))
    }

    function isBeaten(npc) {
        return typeof global.restBodyContactBeaten === 'function' && global.restBodyContactBeaten(npc) === true
    }

    function readState(npc, player) {
        if (typeof global.bodyContactState === 'function') {
            try { return global.bodyContactState(npc, player) || { sleeping: false, hypnotized: false, aroused: false, visibility: 'unknown' } }
            catch (error) { /* fall through */ }
        }
        return { sleeping: false, hypnotized: false, aroused: false, visibility: 'seen' }
    }

    // Not lucid (asleep, hypnotized, drunk past tipsy, beaten): she cannot consent, so nothing needing approval goes ahead.
    function impaired(state) {
        return !!state && (state.impaired === true || state.sleeping === true || state.hypnotized === true)
    }

    function readPolicy(npcId, playerId, state) {
        if (typeof global.cchatPmxTouchPolicy === 'function') {
            try {
                var p = global.cchatPmxTouchPolicy(npcId, playerId)
                var scale = p && p.urgeScale
                return {
                    identifyPlayer: !!p && p.identifyPlayer === true,
                    sleeping: !!p && p.sleeping === true,
                    hypnotized: !!p && p.hypnotized === true,
                    impaired: !!p && (p.impaired === true || p.sleeping === true || p.hypnotized === true),
                    stateText: p && typeof p.stateText === 'string' ? p.stateText : '',
                    tier: p && typeof p.tier === 'string' ? p.tier : '',
                    urgeScale: typeof scale === 'number' && isFinite(scale) && scale >= 0 && scale <= 1 ? scale : 1
                }
            } catch (error) {
                return { identifyPlayer: false, sleeping: false, hypnotized: false, impaired: false, stateText: '', urgeScale: 1 }
            }
        }
        var asleep = impaired(state)
        return {
            identifyPlayer: !asleep && (!state || state.visibility === 'seen'),
            sleeping: !!(state && state.sleeping),
            hypnotized: !!(state && state.hypnotized),
            impaired: asleep,
            stateText: '',
            urgeScale: asleep ? 0.1 : 1
        }
    }

    // Cannot tell who it is: asleep, hypnotized or out cold. A hazy NPC still knows a familiar face (identifyPlayer).
    function unaware(policy) {
        return !!policy && (policy.sleeping === true || policy.hypnotized === true || policy.tier === 'unconscious')
    }
    function statePrefix(policy) {
        if (!policy) return ''
        if (policy.stateText) return policy.stateText
        return policy.sleeping ? '睡梦中隐约感觉到，' : policy.hypnotized ? '催眠中隐约感觉到，' :
            policy.impaired ? '意识模糊中隐约感觉到，' : ''
    }

    function ruleFor(ruleId, gesture, part) {
        if (ruleId && Object.prototype.hasOwnProperty.call(rules, ruleId)) return rules[ruleId]
        if (gesture === 'item_use') {
            return {
                kind: 'wear',
                requiresApproval: false,
                path: 'itemUse',
                factor: 20,
                repeatFloor: 1.0,
                itemLabel: part || '衣物',
                doneNamed: '帮你重新穿戴好了衣物。',
                doneAnonymous: '有人帮你重新穿戴好了衣物。'
            }
        }
        return null
    }

    function requiresApproval(fact) {
        if (retired || !fact) return false
        var ruleId = String(fact.get('ruleId') || '')
        var rule = ruleFor(ruleId)
        if (!rule || rule.requiresApproval !== true) return false
        var playerId = String(fact.get('player') || '')
        var npcId = String(fact.get('target') || '')
        var server = Utils.server
        if (!server) return false
        var player
        try { player = server.getPlayerList().getPlayer(UUID.fromString(playerId)) } catch (invalid) { return false }
        var npc = findEntity(npcId, player)
        if (!player || !npc || !isGoverned(npc)) return false
        // Awake: held for approval. Impaired or beaten: blocked outright (onTransition reverts it), never rewarded.
        return true
    }

    function resolveRecognizedName(npcId, playerId, policy) {
        if (!policy || !policy.identifyPlayer || unaware(policy)) return ''
        var actor = CreatureChatEvents.beginPlayerObservation(npcId, playerId)
        return actor ? String(actor.recognizedName() || '') : ''
    }

    function emitMorphFact(npc, player, npcId, playerId, ruleId, rule, part, morph, fromWeight, toWeight, policy, recognizedName, transitionId) {
        if (!npc || npc.isRemoved() || typeof CreatureChatEvents.emitPerceptionFixture !== 'function') return false
        var identified = !!(recognizedName && policy && policy.identifyPlayer && !unaware(policy))
        var prefix = statePrefix(policy)
        var namedBody = rule.doneNamed || rule.attemptNamed || ''
        var anonBody = rule.doneAnonymous || rule.attemptAnonymous || ''
        var summary = identified ? (recognizedName + namedBody) : (prefix + anonBody)
        if (!summary) return false
        var fixture = {
            fixtureId: eventProducerId + '/' + (morph || ruleId),
            producer: eventProducerId,
            observerNpcId: npcId,
            subject: identified ? { type: 'entity', id: playerId } : { type: 'region', id: 'npc-local' },
            observedAt: Date.now(),
            authority: 'P1_LOCAL_ENHANCED',
            dimension: npc.level && npc.level.dimension != null ? String(npc.level.dimension) : 'minecraft:overworld',
            confidence: 1,
            summary: summary,
            payload: {
                kind: String(rule.kind || ''),
                ruleId: String(ruleId || ''),
                transitionId: transitionId,
                part: String(part || ''),
                item: String(rule.itemLabel || part || ''),
                morph: String(morph || ''),
                fromWeight: Number(fromWeight),
                weight: Number(toWeight),
                gameTick: npc.level && typeof npc.level.getTime === 'function' ? Number(npc.level.getTime()) : 0
            }
        }
        if (identified) fixture.playerId = playerId
        var res = CreatureChatEvents.emitPerceptionFixture(npcId, JSON.stringify(fixture))
        if (!res || !res.isSuccess()) {
            console.warn('[BodyMorphUrge] fact emit failed: ' + (res ? res.getMessage() : 'no_result'))
            return false
        }
        return true
    }

    function recordObservation(npc, player, npcId, playerId, path, namedText, anonText, factor, repeatFloor, policy) {
        var scaledFactor = Math.max(0, Number(factor) || 0) * policy.urgeScale
        var floor = Math.max(0, Math.min(1, Number(repeatFloor) || 0))
        if (policy.identifyPlayer && !unaware(policy)) {
            var actor = CreatureChatEvents.beginPlayerObservation(npcId, playerId)
            if (actor && String(actor.recognizedName() || '')) {
                return !!actor.record(path, namedText, scaledFactor, floor)
            }
        }
        var prefix = statePrefix(policy)
        if (!npc.isAlive() || npc.isRemoved() || !player.isAlive() || player.isRemoved() || player.isSpectator()
                || npc.level !== player.level) {
            return false
        }
        return !!Events.recordPlayerObservation(npc, player, path, prefix + anonText, '', scaledFactor, floor)
    }

    function materialList(value) {
        if (!value) return []
        if (Array.isArray(value)) return value
        if (typeof value.toArray === 'function') return Array.prototype.slice.call(value.toArray())
        var result = []
        if (typeof value.iterator === 'function') {
            var iterator = value.iterator()
            while (iterator.hasNext()) result.push(String(iterator.next()))
        }
        return result
    }

    function setMaterialTransition(npc, model, hideMaterials, showMaterials, reverse) {
        if (typeof Transitions.setMaterialsHidden !== 'function') return false
        var HashMap = Java.loadClass('java.util.HashMap'), JBoolean = Java.loadClass('java.lang.Boolean')
        var updates = new HashMap()
        materialList(hideMaterials).forEach(function (material) { updates.put(String(material), reverse ? JBoolean.FALSE : JBoolean.TRUE) })
        materialList(showMaterials).forEach(function (material) { updates.put(String(material), reverse ? JBoolean.TRUE : JBoolean.FALSE) })
        return updates.isEmpty() || Transitions.setMaterialsHidden(npc, model, updates)
    }

    function notifyPlayer(player, text) {
        if (!player || !text || typeof player.displayClientMessage !== 'function') return
        try { player.displayClientMessage(Text.of(text), true) } catch (ignored) {}
    }

    function applyRemoval(req, reverse) {
        return req.materialAction ? setMaterialTransition(req.npc, req.model, req.hideMaterials, req.showMaterials, reverse) :
            Transitions.setMorphWeight(req.npc, req.model, req.morph, reverse ? req.fromWeight : req.toWeight)
    }
    function stillWorn(req) {
        if (!req.materialAction) return Math.abs(weightOf(Transitions.getMorphWeights(req.npc, req.model), req.morph) - req.fromWeight) < 0.00001
        var hidden = materialList(Transitions.getHiddenMaterials(req.npc, req.model))
        return req.hideMaterials.every(function (name) { return hidden.indexOf(name) < 0 }) &&
            req.showMaterials.every(function (name) { return hidden.indexOf(name) >= 0 })
    }
    function trySettle(req) {
        if (retired || req.settled || pendingApprovals[req.key] !== req) return
        var timely = Date.now() < req.deadline
        var approved = timely && (req.jev === 'pass' || req.chat === 'pass')
        if (timely && !approved && (req.jev === 'pending' || req.chat === 'pending')) return
        req.settled = true
        delete pendingApprovals[req.key]
        var player = req.player, npc = req.npc, server = Utils.server
        if (!server || server.getPlayerList().getPlayer(player.uuid) !== player || player.isRemoved() || !player.isAlive() ||
                player.isSpectator() || npc.isRemoved() || !npc.isAlive() || player.level !== npc.level ||
                player.level.getEntity(npc.uuid) !== npc || currentModel(npc) !== req.model ||
                !global.restClothingApprovalVisit || global.restClothingApprovalVisit(req.playerId, req.npcId) !== req.visit) return
        if (!approved) {
            notifyPlayer(player, '对方没有允许取下' + (req.rule.itemLabel || '衣物') + '。')
            return
        }
        var state = readState(npc, player)
        if (impaired(state) || isBeaten(npc) || !isGoverned(npc) || !stillWorn(req)) return
        if (!applyRemoval(req, false)) return
        var delivered = false
        try {
            if (global.restGrantBodyMorphReward) {
                var reward = global.restGrantBodyMorphReward(req.ruleId, player, req.npcId, req.transitionId, npc, true)
                delivered = reward === true || reward === null
            }
        } catch (error) {
            console.warn('[BodyMorphUrge] reward failed for ' + req.transitionId + ': ' + error)
        } finally {
            if (!delivered) applyRemoval(req, true)
        }
        if (!delivered) return
        var policy = readPolicy(req.npcId, req.playerId, state)
        emitMorphFact(npc, player, req.npcId, req.playerId, req.ruleId, req.rule, req.part, req.morph,
            req.fromWeight, req.toWeight, policy, req.recognizedName, req.transitionId)
    }

    function onTransition(fact) {
        if (retired || !fact) return
        var ruleId = String(fact.get('ruleId') || '')
        var gesture = String(fact.get('gesture') || '')
        var part = String(fact.get('part') || '')
        var rule = ruleFor(ruleId, gesture, part)
        if (!rule) return

        var playerId = String(fact.get('player') || '')
        var npcId = String(fact.get('target') || '')
        var model = String(fact.get('model') || '')
        var morph = String(fact.get('morph') || '')
        var materialAction = String(fact.get('materialAction') || '')
        var hideMaterials = materialList(fact.get('hideMaterials'))
        var showMaterials = materialList(fact.get('showMaterials'))
        var fromWeight = Number(fact.get('fromWeight'))
        var toWeight = Number(fact.get('weight'))
        var gestureId = String(fact.get('gestureId') || '')
        var transitionId = String(fact.get('transitionId') || '')

        if (!isFinite(fromWeight)) fromWeight = 0
        if (!isFinite(toWeight)) toWeight = 1

        var server = Utils.server
        if (!server) return
        var player
        try { player = server.getPlayerList().getPlayer(UUID.fromString(playerId)) } catch (invalid) { return }
        var npc = findEntity(npcId, player)
        if (!player || !npc) return

        if (gesture !== 'item_use' && gestureId && typeof global.cchatPmxTouchConsumeGesture === 'function') {
            global.cchatPmxTouchConsumeGesture(npcId, playerId, gestureId)
        }

        var governed = isGoverned(npc)
        var beaten = isBeaten(npc)
        var state = readState(npc, player)
        var policy = readPolicy(npcId, playerId, state)
        var awake = governed && !beaten && !impaired(state)
        var path = String(rule.path || (gesture === 'item_use' ? 'itemUse' : 'tactileContact'))

        // A character who is not lucid cannot agree to being undressed: removal and loosening are put back at once and
        // noted as an attempt she learns of when she comes round. Putting clothes back on stays allowed.
        if ((beaten || impaired(state)) && rule.kind !== 'wear') {
            if (['hide', 'show', 'mixed'].indexOf(materialAction) >= 0) setMaterialTransition(npc, model, hideMaterials, showMaterials, true)
            else if (morph) Transitions.setMorphWeight(npc, model, morph, fromWeight)
            notifyPlayer(player, '她现在没法回应你，不能这样做。')
            if (typeof global.restLucidityViolation === 'function')
                global.restLucidityViolation(npc, player, 'clothing_removal', {item: rule.itemLabel || part})
            return
        }

        // Direct path: wear-back, loosening of an awake character, or non-governed NPCs.
        if (rule.requiresApproval !== true || !governed) {
            // A newer wear operation can leave the visible weight identical to the staged rollback.
            Object.keys(pendingApprovals).forEach(function (key) {
                var req = pendingApprovals[key]
                if (req.npcId !== npcId || req.model !== model) return
                var overlap = req.materialAction ? hideMaterials.concat(showMaterials).some(function (material) {
                    return req.hideMaterials.indexOf(material) >= 0 || req.showMaterials.indexOf(material) >= 0
                }) : req.morph === morph || (rule.clearMorphs || []).indexOf(req.morph) >= 0
                if (overlap) { req.settled = true; delete pendingApprovals[key] }
            })
            if (rule.kind === 'wear' && Array.isArray(rule.clearMorphs)) {
                var currentWeights = Transitions.getMorphWeights(npc, model)
                for (var ci = 0; ci < rule.clearMorphs.length; ci++) {
                    var cm = rule.clearMorphs[ci]
                    if (weightOf(currentWeights, cm) > 0) Transitions.setMorphWeight(npc, model, cm, 0)
                }
            }
            if (beaten) {
                if (typeof global.restBeatenItemContact === 'function') {
                    global.restBeatenItemContact(npcId, playerId, rule.itemLabel || part)
                }
                return
            }
            if (!governed) return
            var recognized = resolveRecognizedName(npcId, playerId, policy)
            emitMorphFact(npc, player, npcId, playerId, ruleId, rule, part, morph, fromWeight, toWeight, policy, recognized, transitionId)
            var speech = null
            if (path === 'tactileContact' && awake && typeof global.cchatPmxTouchSpeechWindow === 'function') {
                speech = global.cchatPmxTouchSpeechWindow(npcId, playerId, gestureId)
                if (speech && !speech.accepts()) speech = null
            }
            var ok = recordObservation(npc, player, npcId, playerId, path,
                rule.doneNamed || rule.attemptNamed,
                rule.doneAnonymous || rule.attemptAnonymous,
                rule.factor, rule.repeatFloor, policy)
            if (ok && speech) speech.recorded()
            else if (speech && speech.release) speech.release()
            return
        }

        // Awake clothing removal: revert immediately and hold until CHAT or JEV approves.
        if (['hide', 'show', 'mixed'].indexOf(materialAction) < 0) materialAction = ''
        if (materialAction) {
            if (!setMaterialTransition(npc, model, hideMaterials, showMaterials, true)) return
        } else if (!Transitions.setMorphWeight(npc, model, morph, fromWeight)) return
        var visit = global.restClothingApprovalVisit && global.restClothingApprovalVisit(playerId, npcId)
        if (!visit) return

        var slotKey = npcId + '|' + model + '|' + (materialAction ? 'materials:' + hideMaterials.join(',') + ':' + showMaterials.join(',') : morph)
        if (pendingApprovals[slotKey]) {
            notifyPlayer(player, '对方还在对刚才的动作作出反应。')
            return
        }

        var req = {
            key: slotKey,
            ruleId: ruleId,
            rule: rule,
            npcId: npcId,
            playerId: playerId,
            npc: npc,
            player: player,
            model: model,
            part: part,
            morph: morph,
            materialAction: materialAction,
            hideMaterials: hideMaterials,
            showMaterials: showMaterials,
            fromWeight: fromWeight,
            toWeight: toWeight,
            gestureId: gestureId,
            transitionId: transitionId,
            visit: visit,
            recognizedName: resolveRecognizedName(npcId, playerId, policy),
            deadline: Date.now() + approvalTimeoutMs,
            jev: 'pending',
            chat: 'pending',
            settled: false
        }
        pendingApprovals[slotKey] = req

        var anonymous = !policy.identifyPlayer
        var obsText = anonymous ? rule.attemptAnonymous : rule.attemptNamed

        // Channel A: JEV (ACTION_DECISION)
        if (typeof global.bodyContactDecision === 'function') {
            var dispatched = global.bodyContactDecision(npc, player, 'clothing_removal', obsText, function (result) {
                if (req.settled) return
                req.jev = (result && result.allow === true && result.stop !== true) ? 'pass' : 'fail'
                trySettle(req)
            }, anonymous, {
                sleeping: false,
                hypnotized: false,
                aroused: state.aroused === true,
                removal: { ruleId: ruleId, item: rule.itemLabel || part, part: part }
            })
            if (!dispatched && !req.settled && req.jev === 'pending') {
                req.jev = 'fail'
                trySettle(req)
            }
        } else {
            req.jev = 'fail'
        }

        // Channel B: CHAT (tactileContact urge + speech action window)
        if (req.settled) return
        var chatWindow = typeof global.restBodyMorphSpeechWindow === 'function'
            ? global.restBodyMorphSpeechWindow(npcId, playerId, gestureId, { itemLabel: rule.itemLabel || part }, function (outcome) {
                if (req.settled) return
                req.chat = (outcome === 'CONTINUE') ? 'pass' : 'fail'
                trySettle(req)
            }) : null

        var recorded = recordObservation(npc, player, npcId, playerId, path,
            rule.attemptNamed, rule.attemptAnonymous,
            rule.factor, rule.repeatFloor, policy)
        if (recorded && chatWindow) {
            chatWindow.recorded()
        } else {
            if (chatWindow && chatWindow.release) chatWindow.release()
            if (!req.settled && req.chat === 'pending') {
                req.chat = 'fail'
                trySettle(req)
            }
        }
    }

    function weightOf(weights, name) {
        if (!weights) return 0
        if (typeof weights.getOrDefault === 'function') return Number(weights.getOrDefault(name, 0)) || 0
        if (typeof weights.get === 'function') {
            var v = weights.get(name)
            return v == null ? 0 : (Number(v) || 0)
        }
        return Object.prototype.hasOwnProperty.call(weights, name) ? (Number(weights[name]) || 0) : 0
    }

    function observeClothingState(json) {
        if (retired) return null
        var req = JSON.parse(json)
        var npc = findEntity(req.npcId, null)
        if (!npc) return null
        var model = currentModel(npc)
        if (!model || !Object.prototype.hasOwnProperty.call(modelStates, model)) return null
        var entries = modelStates[model]
        if (!entries || !entries.length) return null
        var weights = Transitions.getMorphWeights(npc, model)
        if (!weights) return null

        var superseded = Object.create(null)
        var active = []
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i]
            if (weightOf(weights, entry.morph) >= Number(entry.min)) {
                active.push(entry)
                if (Array.isArray(entry.supersedes)) {
                    for (var j = 0; j < entry.supersedes.length; j++) superseded[entry.supersedes[j]] = true
                }
            }
        }
        var labels = []
        for (var k = 0; k < active.length; k++) {
            if (!superseded[active[k].morph]) labels.push(active[k].label)
        }
        if (!labels.length) return null
        return JSON.stringify({ summary: '当前衣着状态：' + labels.join('，') + '。' })
    }

    function battleDamageOwnedMorphs(npc, model) {
        var owned = Object.create(null)
        if (!npc || typeof npc.getPersistentData !== 'function') return owned
        try {
            var root = npc.getPersistentData().getCompound('rest:battle_damage')
            if (!root || String(root.getString('model') || '') !== model) return owned
            var list = root.getList('ownedMorphs', 8)
            if (!list) return owned
            var n = Number(list.size())
            for (var i = 0; i < n; i++) {
                var name = String(list.getString(i) || '')
                if (name) owned[name] = true
            }
        } catch (ignored) {}
        return owned
    }

    function battleDamageOwnedHiddenMaterials(npc, model) {
        var owned = Object.create(null)
        if (!npc || typeof npc.getPersistentData !== 'function') return owned
        try {
            var root = npc.getPersistentData().getCompound('rest:battle_damage')
            if (!root || String(root.getString('model') || '') !== model) return owned
            var list = root.getList('ownedHiddenMaterials', 8)
            for (var i = 0; list && i < Number(list.size()); i++) {
                var name = String(list.getString(i) || '')
                if (name) owned[name] = true
            }
        } catch (ignored) {}
        return owned
    }

    function cancelPendingFor(npcId) {
        var prefix = String(npcId) + '|'
        Object.keys(pendingApprovals).forEach(function (key) {
            if (key.indexOf(prefix) === 0) {
                pendingApprovals[key].settled = true
                delete pendingApprovals[key]
            }
        })
    }

    function restoreClothes(npc, options) {
        if (!npc || (typeof Living === 'function' && !(npc instanceof Living)) || npc.isRemoved()) return null
        var model = currentModel(npc)
        if (!model || !Object.prototype.hasOwnProperty.call(modelStates, model)) return null
        var entries = modelStates[model]
        if (!entries || !entries.length) return null
        var weights = Transitions.getMorphWeights(npc, model)
        var force = !!(options && options.force)
        var damageOwned = force ? Object.create(null) : battleDamageOwnedMorphs(npc, model)
        var materialOwned = force ? Object.create(null) : battleDamageOwnedHiddenMaterials(npc, model)
        cancelPendingFor(String(npc.uuid))
        var restored = []
        var restoredLabels = []
        var seenLabels = Object.create(null)
        var skippedBattleDamage = []
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i]
            var w = weightOf(weights, entry.morph)
            if (w <= 0) continue
            if (damageOwned[entry.morph]) {
                skippedBattleDamage.push(entry.itemLabel || entry.morph)
                continue
            }
            Transitions.setMorphWeight(npc, model, entry.morph, 0)
            restored.push(entry.morph)
            var label = entry.itemLabel || entry.morph
            if (!seenLabels[label]) {
                seenLabels[label] = true
                restoredLabels.push(label)
            }
        }
        var skippedMaterials = []
        if (typeof Transitions.getHiddenMaterials === 'function' && typeof Transitions.setMaterialHidden === 'function') {
            var hiddenMaterials = Transitions.getHiddenMaterials(npc, model)
            var materials = materialList(hiddenMaterials)
            for (var materialIndex = 0; materialIndex < materials.length; materialIndex++) {
                var material = String(materials[materialIndex])
                if (materialOwned[material]) {
                    skippedMaterials.push(material)
                    continue
                }
                Transitions.setMaterialHidden(npc, model, material, false)
            }
        }
        return {
            npcId: String(npc.uuid),
            model: model,
            restored: restored,
            restoredLabels: restoredLabels,
            skippedBattleDamage: skippedBattleDamage.concat(skippedMaterials)
        }
    }

    function entityDistSq(a, b) {
        var dx = Number(a.getX()) - Number(b.getX())
        var dy = Number(a.getY()) - Number(b.getY())
        var dz = Number(a.getZ()) - Number(b.getZ())
        return dx * dx + dy * dy + dz * dz
    }

    function hasConfiguredModel(entity) {
        var model = currentModel(entity)
        return !!(model && Object.prototype.hasOwnProperty.call(modelStates, model))
    }

    function defaultRestoreTarget(executor) {
        if (!executor || (typeof Living === 'function' && !(executor instanceof Living))) return null
        var range = 12
        var isOther = function (e) {
            return e && (typeof Living !== 'function' || e instanceof Living)
                && (typeof Player !== 'function' || !(e instanceof Player))
                && !e.isRemoved() && String(e.uuid) !== String(executor.uuid)
        }
        if (typeof executor.rayTrace === 'function') {
            var hit = executor.rayTrace(range, false)
            var aimed = hit && hit.entity
            if (isOther(aimed) && entityDistSq(executor, aimed) <= range * range && hasConfiguredModel(aimed)) return aimed
        }
        if (executor.level && typeof executor.level.getEntitiesWithin === 'function') {
            var nearby = executor.level.getEntitiesWithin(executor.getBoundingBox().inflate(range))
            var closest = null, least = Infinity
            for (var i = 0; i < nearby.size(); i++) {
                var other = nearby.get(i)
                if (!isOther(other)) continue
                var d = entityDistSq(executor, other)
                if (d <= range * range && d < least && hasConfiguredModel(other)) { closest = other; least = d }
            }
            if (closest) return closest
        }
        return hasConfiguredModel(executor) ? executor : null
    }

    function buildRestoreSubcommand(rootNode, Commands, Arguments, event) {
        var Entity = Arguments.ENTITY
        function execute(ctx, explicitTarget) {
            var source = ctx.getSource()
            var target = explicitTarget ? Entity.getResult(ctx, 'target') : defaultRestoreTarget(source.getEntity())
            var result = restoreClothes(target, { force: false })
            if (!result) {
                source.sendFailure(Component.literal('未找到可恢复衣着的目标（请对准角色或指定 target）。'))
                return 0
            }
            var displayName = target.getDisplayName ? String(target.getDisplayName().getString()) : result.npcId
            var msg
            if (result.restoredLabels.length) {
                msg = '[' + displayName + '] 已恢复 ' + result.restoredLabels.length + ' 件衣着：' + result.restoredLabels.join('、')
            } else {
                msg = '[' + displayName + '] 当前没有需要恢复的手动脱下衣着'
            }
            if (result.skippedBattleDamage.length) {
                msg += '（另有 ' + result.skippedBattleDamage.length + ' 项属于战损破损，未覆盖）'
            }
            // Installed KubeJS exposes sendSuccess(Component, boolean), not Supplier<Component>.
            source.sendSuccess(Component.literal(msg), false)
            return 1
        }
        rootNode.then(
            Commands.literal('clothes_restore')
                .requires(function (src) { return src.hasPermission(2) })
                .executes(function (ctx) { return execute(ctx, false) })
                .then(Commands.argument('target', Entity.create(event))
                    .executes(function (ctx) { return execute(ctx, true) }))
        )
    }

    function registerSubcommand(name, builder) {
        if (typeof global.registerCchatScriptSubcommand === 'function') {
            global.registerCchatScriptSubcommand(name, builder)
            return
        }
        if (!global.cchatScriptSubcommandBuilders) global.cchatScriptSubcommandBuilders = []
        global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (item) {
            return item && item.name !== name
        })
        global.cchatScriptSubcommandBuilders.push({ name: name, builder: builder })
    }

    ServerEvents.tick(function () {
        if (retired) return
        var now = Date.now()
        Object.keys(pendingApprovals).forEach(function (key) {
            var req = pendingApprovals[key]
            if (!req || req.settled) { delete pendingApprovals[key]; return }
            var invalid = !req.npc || req.npc.isRemoved() || !req.npc.isAlive()
            if (invalid || now >= req.deadline) {
                if (req.jev === 'pending') req.jev = 'fail'
                if (req.chat === 'pending') req.chat = 'fail'
                trySettle(req)
            }
        })
    })

    function requireRegistration(result, label) {
        if (!result.isSuccess()) throw Error(label + ' registration failed: ' + result.getMessage())
    }
    requireRegistration(CreatureChatEvents.registerPerceptionProducer(eventProducerId, 'P1_LOCAL_ENHANCED', 300000), eventProducerId)
    requireRegistration(CreatureChatEvents.registerPerceptionProducer(stateProducerId, 'P1_LOCAL_ENHANCED', 10000), stateProducerId)
    requireRegistration(CreatureChatEvents.registerPerceptionObserver(stateProducerId, observeClothingState), stateProducerId)

    global.restBodyMorphRequiresApproval = requiresApproval
    global.restClothesRestore = restoreClothes
    registerSubcommand('clothes_restore', buildRestoreSubcommand)
    Transitions.register(listenerId, onTransition)

    CreatureChatEvents.onScriptUnload(function () {
        retired = true
        Transitions.unregister(listenerId)
        pendingApprovals = Object.create(null)
        if (global.restBodyMorphRequiresApproval === requiresApproval) delete global.restBodyMorphRequiresApproval
        if (global.restClothesRestore === restoreClothes) delete global.restClothesRestore
    })
})()
