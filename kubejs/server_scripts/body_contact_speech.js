// requires: creaturechat
// requires: mmdskin
;(function () {
    var Query = Java.loadClass('com.owlmaddie.service.CreatureChatQueryService')
    var Data = Java.loadClass('com.owlmaddie.chat.EntityChatData')
    var Queue = Java.loadClass('com.owlmaddie.chat.NpcTurnQueueService').INSTANCE
    var Speech = Java.loadClass('com.owlmaddie.chat.NpcSpeechLifecycle').INSTANCE
    var Decision = Java.loadClass('com.owlmaddie.urge.AutonomousSpeechHooks$Decision')
    var ArrayList = Java.loadClass('java.util.ArrayList')
    var UUID = Java.loadClass('java.util.UUID')
    var owner = 'rest:body_contact_speech'
    var speakers = Object.create(null)

    // The model chooses an outcome, while the server owns the identified actor and visit.
    var suggestions = {
        CONTINUE:{hint:'允许继续，或只提醒对方轻一点。',spoken:'轻一点就好。'},
        EXIT:{hint:'要求对方现在住手，允许再次请求。',spoken:'行了，先松手。'},
        EXIT_COOLDOWN:{hint:'要求住手，并暂时拒绝对方再碰你。',spoken:'住手。这一阵子都别再碰我。'},
        EXIT_FIGHT:{hint:'已认出触摸者，决定当场开战。口头警告下次的后果时请选符合实际意图的其他动作。',spoken:'够了，接招！'}
    }
    Object.keys(suggestions).forEach(function (action) {
        var id = 'touch_'+action.toLowerCase(), suggestion = suggestions[action]
        var hint = suggestion.hint+' 按你的口吻说话，并在同一回复末尾明确选择一个可用的触摸动作。完整回复格式示例\n'
            +suggestion.spoken+'\n%%ACT%%'+JSON.stringify({actions:[{id:'rest:'+id}]})
        var result = CreatureChatEvents.registerExtensionAction('rest',id,'EVENT_SCOPED',
            hint, function (context) {
                var speaker = speakers[String(context.entityId())], line = speaker && speaker.active
                if (!line || String(context.stringArgument()) !== line.queueId) return JSON.stringify({success:false})
                line.explicit = true
                var ok = line.actions.apply(action)
                return JSON.stringify({success:ok})
            }, function (raw) {
                var state = JSON.parse(String(raw)), speaker = speakers[state.entityId], line = speaker && speaker.active
                return line && line.root === state.eventRoot && line.queueId === String(Queue.activeRequestId(state.entityId))
                    && line.actions.available(action) ? line.queueId : ''
            })
        if (!result.isSuccess()) throw Error('touch action '+action+': '+result.getMessage())
    })

    function windowFor(npc, player, gestureId) {
        if (typeof global.bodyContactSpeechActions !== 'function') return null
        var origin = {gestureId:gestureId,recognizedName:''}
        return speechWindow(npc,player,origin,global.bodyContactSpeechActions(npc,player,origin),'tactileContact')
    }
    function spongeWindow(npc,player) {
        if (typeof global.bodyContactSpongeSpeechActions !== 'function') return null
        var origin = {recognizedName:''}
        return speechWindow(npc,player,origin,global.bodyContactSpongeSpeechActions(npc,player,origin),'itemUse',false)
    }
    function morphRemovalWindow(npc,player,gestureId,meta,onOutcome) {
        var origin = {gestureId:gestureId || '',recognizedName:'',clothingRemoval:meta && meta.itemLabel ? String(meta.itemLabel) : ''}
        var base = typeof global.bodyContactSpeechActions === 'function'
            ? global.bodyContactSpeechActions(npc,player,origin) : null
        var used = false, settled = false
        function notify(outcome, source) {
            if (settled) return
            settled = true
            if (typeof onOutcome === 'function') onOutcome(outcome, source || '')
        }
        function available(action) {
            if (used) return false
            if (base && base.available(action)) return true
            return action === 'CONTINUE' || action === 'EXIT'
        }
        function apply(action, source) {
            if (!available(action)) return false
            used = true
            var ok = true
            if (base && base.available(action)) ok = base.apply(action, source)
            notify(action, source || 'CHAT')
            return ok
        }
        function review(spoken, fightOffered, done) {
            if (!available('CONTINUE')) { notify('UNDECIDED','REVIEW_SKIP'); done(); return }
            var server = Utils.server
            var p = server && server.getPlayerList().getPlayer(UUID.fromString(player))
            var entity = p && p.level.getEntity(UUID.fromString(npc))
            if (!entity || !p || typeof global.bodyContactDecision !== 'function') {
                notify('UNDECIDED','NO_REVIEWER'); done(); return
            }
            var name = p.isInvisible() ? '' : origin.recognizedName
            var canFight = fightOffered && !!(base && base.available('EXIT_FIGHT'))
            global.bodyContactDecision(entity,p,'continuation',spoken,function (result) {
                try {
                    if (result && (result.action !== 'EXIT_FIGHT' || canFight)) apply(result.action,'JEV')
                    else notify('UNDECIDED','REVIEW_NONE')
                } finally { done() }
            },!name,{toucher:name,canFight:canFight,clothingRemoval:origin.clothingRemoval || '衣物'})
        }
        var actions = {
            hold:function () { if (base && base.hold) base.hold() },
            release:function () {
                if (base && base.release) base.release()
                notify('RELEASED','RELEASE')
            },
            discover:function () { if (base && base.discover) base.discover() },
            available:available,
            apply:apply,
            review:review
        }
        return speechWindow(npc,player,origin,actions,'tactileContact',true)
    }
    function speechWindow(npc,player,origin,actions,path,allowQueued) {
        if (!actions) return null
        var speaker = speakers[npc] || (speakers[npc] = {generation:0, facts:new Map()})
        speaker.last = Number(Utils.server.tickCount)
        var generation = speaker.generation
        var admitted = allowQueued ? true : !speaker.active
        if (admitted && actions.hold) actions.hold()
        function release() { if (actions.release) actions.release() }
        return {
            accepts:function () {
                var ok = allowQueued ? true : (admitted && !speaker.active && generation === speaker.generation)
                if (!ok) release()
                return ok
            },
            release:release,
            recorded:function () {
                // The producer just appended this event on the server thread. A budget-quiet
                // observation has no speech turn. Only the exact attributed root can own a reply.
                var data = Query.getChatDataIfPresent(npc)
                if (!data) { release(); return }
                var facts = new ArrayList(data.eventLogFacts())
                if (facts.isEmpty()) { release(); return }
                var fact = facts.get(facts.size()-1), turn = fact.speechTurn()
                if (!turn || String(fact.eventPath()) !== path) { release(); return }
                var subject = turn.addressee()
                if (String(subject.kind()) === 'PLAYER' && String(subject.entityId()) === player)
                    origin.recognizedName = String(subject.displayName())
                actions.recordedTick = Number(Utils.server.tickCount)
                speaker.facts.set(String(turn.billingPlan().causalRootRequestId()),actions)
                if (speaker.facts.size > Data.MAX_EVENT_LOG_SIZE) {
                    var key = speaker.facts.keys().next().value
                    var oldest = speaker.facts.get(key)
                    if (oldest.release) oldest.release()
                    speaker.facts.delete(key)
                }
            }
        }
    }
    global.restBodyMorphSpeechWindow = morphRemovalWindow
    global.restSpongeSpeechWindow = spongeWindow
    global.cchatPmxTouchSpeechWindow = windowFor
    CreatureChatEvents.onBeforeAutonomousSpeech(owner,function (snapshot) {
        var npc = String(snapshot.npcId()), speaker = speakers[npc]
        var trigger = String(snapshot.trigger())
        if (speaker && !speaker.active && (trigger === 'PUBLIC_URGE_EVENT' || trigger === 'PUBLIC_URGE_SELF_TALK')) {
            var actions = speaker.facts.get(String(snapshot.causalRoot()))
            var queueId = String(Queue.activeRequestId(npc))
            if (actions && queueId) {
                speaker.facts.delete(String(snapshot.causalRoot()))
                if (actions.discover) actions.discover()
                speaker.generation++
                speaker.active = {queueId:queueId, actions:actions, root:String(snapshot.causalRoot()),
                    fightOffered:actions.available('EXIT_FIGHT')}
                console.info('[Body Contact] speech started npc='+npc+' queue='+queueId)
            }
        }
        return Decision.proceed()
    })
    function hasTouchAction(event) {
        var behaviors = new ArrayList(event.getBehaviors())
        for (var i = 0; i < behaviors.size(); i++) {
            var id = String(behaviors.get(i).getName())
            if (id === 'cchat:stop_touch' || /^rest:touch_(continue|exit|exit_cooldown|exit_fight)$/.test(id)) return true
        }
        return false
    }
    CreatureChatEvents.onPlayerReceiveMessage(function (event) {
        var npc = String(event.getEntityId()), speaker = speakers[npc]
        var line = speaker && speaker.active
        if (!line || line.completion || !event.isPublic() || String(Queue.activeRequestId(npc)) !== line.queueId) return
        var speech = Speech.current(npc)
        if (!speech || String(speech.owner()) !== 'LLM') return
        line.explicit = line.explicit || hasTouchAction(event)
        line.event = event
        line.completion = speech.completion()
    })
    function finished(npc, line) {
        if (!line.completion) return String(Queue.activeRequestId(npc)) !== line.queueId
        if (line.event.isCancelled()) return true
        if (!line.checked) {
            line.checked = true
            var spoken = String(line.event.getMessage()).trim()
            if (spoken && !line.explicit && !hasTouchAction(line.event)) {
                line.reviewing = true
                line.actions.review(spoken,line.fightOffered,function () { line.reviewing = false })
            }
        }
        return !line.reviewing && line.completion.isDone()
    }
    ServerEvents.tick(function () {
        var tick = Number(Utils.server.tickCount)
        Object.keys(speakers).forEach(function (npc) {
            var speaker = speakers[npc]
            var line = speaker.active
            if (line && finished(npc,line)) {
                if (line.actions.release) line.actions.release()
                speaker.active = null
            }
            speaker.facts.forEach(function (actions,key) {
                if (tick - actions.recordedTick > 200) {
                    if (actions.release) actions.release()
                    speaker.facts.delete(key)
                }
            })
            if (!speaker.active && tick - speaker.last >= Data.EVENT_LOG_TTL_TICKS) delete speakers[npc]
        })
    })
    CreatureChatEvents.onScriptUnload(function () {
        Object.keys(speakers).forEach(function (id) {
            var speaker = speakers[id]
            if (speaker.active && speaker.active.actions.release) speaker.active.actions.release()
            speaker.facts.forEach(function (actions) { if (actions.release) actions.release() })
        })
        speakers = Object.create(null)
        CreatureChatEvents.removeBeforeAutonomousSpeech(owner)
        if (global.restBodyMorphSpeechWindow === morphRemovalWindow) delete global.restBodyMorphSpeechWindow
        if (global.restSpongeSpeechWindow === spongeWindow) delete global.restSpongeSpeechWindow
        if (global.cchatPmxTouchSpeechWindow === windowFor) delete global.cchatPmxTouchSpeechWindow
    })
})()
