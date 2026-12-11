// requires: creaturechat
// requires: mmdskin
;(function () {
    var UUID = Java.loadClass('java.util.UUID')
    var Anchor = Java.loadClass('net.minecraft.commands.arguments.EntityAnchorArgument$Anchor')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var Mob = Java.loadClass('net.minecraft.world.entity.Mob')
    var Body = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var Models = Java.loadClass('com.shiroha.mmdskin.api.ModelStateApi')
    var Movement = Java.loadClass('com.shiroha.mmdskin.entity.BodyContactMovement')
    var Studio = Java.loadClass('com.owlmaddie.studio.CreatureChatStudioService')
    var Attention = Java.loadClass('com.owlmaddie.goals.AttentiveTalkGoal')
    var owner = 'rest:body_contact', channel = 'rest:body_contact'
    var recognition = 'rest:touch_recognition'
    var producer = CreatureChatEvents.registerPerceptionProducer(recognition,'P1_LOCAL_ENHANCED',60000)
    if (!producer.isSuccess()) throw Error(String(producer.getMessage()))
    var sessions = Object.create(null), refused = Object.create(null), requestRefused = Object.create(null), nextAsk = Object.create(null)
    var rematches = Object.create(null), rematchSpeech = new Set()
    var wearBypass = null
    var reactions = ['dismiss','ignore','disgust']
    var requestFallbackChance = [.25,.5,.75,1]
    var uuidPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
    var optionalModels = JsonIO.read('kubejs/config/body_contact_optional_models.json') || {}
    var live = true
    function now() { return Number(Utils.server.tickCount) }
    function packet(player, data) { player.sendData(channel, {json:JSON.stringify(data)}) }
    function actor(player, id) {
        return uuidPattern.test(id) ? player.level.getEntity(UUID.fromString(id)) : null
    }
    function modelAllowed(playerId, npc) {
        if (!(npc instanceof Living)) return false
        var binding = Models.getState(npc)
        if (!binding) return true
        var model = String(binding.modelId())
        if (!Object.prototype.hasOwnProperty.call(optionalModels, model)) return true
        var allowed = optionalModels[model]
        return Array.isArray(allowed) && allowed.indexOf(String(playerId)) >= 0
    }
    function governed(npc) {
        return npc instanceof Mob && Studio.isPersonaEnabled(String(npc.uuid)) && !!String(Studio.resolveActivePersona(String(npc.uuid)))
    }
    function isBeaten(npc) {
        return typeof global.restBodyContactBeaten === 'function' && global.restBodyContactBeaten(npc)
    }
    // Not lucid (asleep, hypnotized, drunk past tipsy, beaten): she cannot consent or answer (body_contact_state.js).
    function unaware(state) {
        return !!state && (state.impaired === true || state.sleeping === true || state.hypnotized === true)
    }
    function awarenessOf(npc, player) {
        return typeof global.bodyContactState === 'function' ? global.bodyContactState(npc,player) : null
    }
    // Asleep, and only sleep keeps her from lucid: bare-hand contact may wake her (body_contact_lucidity.js).
    function wakeable(state) {
        return !!state && (state.lucidity ? state.lucidity.wakeable === true : state.sleeping === true && state.impaired !== true)
    }
    var impairedHint = '她现在没法回应你，只能照顾她。'
    function blockedAttempt(s, entry, kind) {
        if (typeof global.restLucidityViolation === 'function') global.restLucidityViolation(entry.npc,s.player,kind)
        packet(s.player,{screen:s.screen,target:entry.id,status:'tool_feedback',feedback:impairedHint})
    }
    function releaseGoal(entry, reason) {
        if (entry.goal) {
            var running = []
            try {
                var goals = entry.npc.goalSelector.getAvailableGoals().toArray()
                for (var i = 0; i < goals.length; i++) {
                    if (goals[i].isRunning()) running.push(String(goals[i].getGoal().getClass().getSimpleName()))
                }
            } catch (unavailable) { running.push('unavailable') }
            entry.goal.close()
            entry.goal = null
            console.info('[Body Contact] focus released npc='+entry.id+' reason='+reason+' running='+running.join(','))
        }
    }
    function drop(s, reason) {
        Object.keys(s.entries).forEach(function (id) {
            var entry = s.entries[id]
            cancelAdmission(s,entry)
            closeGesture(s,entry)
            releaseGoal(entry,reason)
        })
        delete sessions[s.playerId]
    }
    function current(s, entry) {
        return live && sessions[s.playerId] === s && s.entries[entry.id] === entry
            && actor(s.player, entry.id) === entry.npc && modelAllowed(s.playerId, entry.npc)
            && Body.canReach(s.player, entry.npc)
    }
    function reply(s, entry, status, feedback, reaction) {
        if (status !== 'pending') entry.careRequest = null
        if (status !== 'tools') entry.careTool = null
        if (status !== 'pending' && status !== 'allowed' && !entry.careTool) releaseGoal(entry,status)
        console.info('[Body Contact] screen='+s.screen+' npc='+entry.id+' '+entry.status+' -> '+status+' '+(reaction || feedback || ''))
        entry.status = status
        packet(s.player, {screen:s.screen, target:entry.id, status:status, feedback:String(feedback || '').slice(0,160),
            reaction:reaction || ''})
    }
    function reject(npcId, playerId, message, duration, reaction) {
        npcId = String(npcId); playerId = String(playerId)
        if (!uuidPattern.test(npcId) || !uuidPattern.test(playerId)) return false
        var s = sessions[playerId], entry = s && s.entries[npcId]
        if (entry && (entry.status === 'beaten' || isBeaten(entry.npc))) return false
        var ttl = Number(duration)
        refused[playerId + '/' + npcId] = now() + (isFinite(ttl) && ttl > 0 ? ttl : 200)
        if (entry) endPermission(s,entry,message,reaction)
        return true
    }
    function declineEntry(s, entry, reaction) {
        requestRefused[s.playerId+'/'+entry.id] = now() + 200
        endPermission(s,entry,'',reaction)
    }
    function endPermission(s,entry,message,reaction) {
        entry.visit = null
        releaseGoal(entry,'refused')
        entry.revision++
        cancelAdmission(s,entry)
        var active = entry.status === 'allowed' || entry.status === 'unasked' || entry.status === 'tools'
        reply(s,entry,'denied',message,reaction || (active ? 'stopped' : 'ignore'))
    }
    function cancelAdmission(s,entry) {
        var callback = entry.pendingAdmission
        if (!callback) return
        entry.pendingAdmission = null
        entry.busy = false
        if (typeof global.bodyContactCancelRequest === 'function')
            global.bodyContactCancelRequest(entry.npc,s.player,callback)
    }
    function decision(s, entry, kind, detail, callback, anonymous, observedState) {
        var revision = ++entry.revision
        entry.busy = true
        entry.deadline = now() + (kind === 'request' ? 200 : 600)
        function complete(result, failure) {
            if (kind === 'request') {
                if (entry.pendingAdmission !== complete) return
                entry.pendingAdmission = null
            }
            if (!live) return
            var applies = current(s,entry) && entry.revision === revision && entry.busy
            if (applies) entry.busy = false
            if (kind === 'contact' || (applies && s.player.isAlive() && now()-s.last <= 30))
                callback(result,applies,failure)
            else console.info('[Body Contact] stale request screen='+s.screen+' npc='+entry.id)
        }
        if (kind === 'request') entry.pendingAdmission = complete
        try { global.bodyContactDecision(entry.npc,s.player,kind,detail,complete,anonymous,observedState) }
        catch (error) { console.error('[Body Contact] '+error); complete(null) }
    }
    // The opaque scope binds asynchronous actions to the observed pair, gesture and part.
    function stopScope(npcId,playerId) {
        var s = sessions[String(playerId)], entry = s && s.entries[String(npcId)]
        if (!entry || entry.id !== s.focus || !current(s,entry)) return ''
        if (isBeaten(entry.npc)) return ''
        if (entry.sponge && ['allowed','unasked','tools'].indexOf(entry.status) >= 0) {
            // Both CHAT routes and a delayed continuation recheck this live scope.
            var state = global.bodyContactState(entry.npc,s.player)
            if (unaware(state)) return ''
            return Date.now()-entry.sponge.lastHit < 12000 ? entry.sponge.scope : ''
        }
        if (entry.status !== 'allowed' && entry.status !== 'unasked') return ''
        if (!entry.latest) return ''
        if (entry.releasedAt != null && Date.now() - entry.releasedAt >= 12000) return ''
        return entry.latest.scope
    }
    function stopTouch(npcId,playerId,options) {
        npcId = String(npcId); playerId = String(playerId)
        var scope = stopScope(npcId,playerId)
        if (!scope || (options && options.scope !== undefined && options.scope !== scope))
            return {stopped:false,speech:'inactive'}
        var s = sessions[playerId]
        var entry = s.entries[npcId]
        return stopVisit(s,entry,options,entry.sponge)
    }
    function stopVisit(s,entry,options,sponge) {
        var npcId = entry.id, playerId = s.playerId, sample = entry.latest
        if (!sponge) {
            if (s.player.isInvisible() && entry.releasedAt == null) concealTouch(entry)
            var r = sample.relation
            if (r && !r.relationshipSettled) {
                r.heldForSpeech = false
                r.ended = true
                r.verdict = {allow:false,stop:true}
                finishGesture(s,entry,r)
            }
            entry.stoppedGesture = sample.gestureId
        }
        var fact = sponge ? '你已要求停止这次海绵擦洗。' : '你已要求停止这次身体接触。'
        if (options && options.exitOnly) {
            delete nextAsk[playerId+'/'+npcId]
            endPermission(s,entry)
        } else reject(npcId,playerId)
        if (!sponge && typeof global.cchatPmxTouchResolve === 'function')
            global.cchatPmxTouchResolve(npcId,playerId,sample.gestureId,fact)
        if (options && options.speak === false) return {stopped:true,speech:'omitted'}
        var state = global.bodyContactState(entry.npc,s.player)
        if (unaware(state)) return {stopped:true,speech:'unaware'}
        var instruction = fact + '请以你自己的语气简短说出这个界限。'
        if (!sponge) {
            if (entry.recognizedName) instruction += '你在接触中看清了触碰者是 '+entry.recognizedName+'。'
            else if (entry.awaitingRecognition || sample.anonymous) instruction += '你无法辨认这次触碰的来源。'
        }
        var delivery = {audience:'NEARBY',motion:'KEEP_TASK',causalRoot:'touch-stop-'+(sponge ? sponge.scope : sample.scope)}
        var response = CreatureChatEvents.requestNpcSpeech(npcId,instruction,JSON.stringify(delivery))
        return {stopped:true,speech:response.isSuccess() ? 'requested' : 'unavailable',reason:String(response.getMessage())}
    }
    function attend(s, entry) {
        if (entry.id !== s.focus || (entry.status !== 'pending' && entry.status !== 'allowed' && !entry.careTool)) return
        if (isBeaten(entry.npc)) { admitBeaten(s,entry); return }
        if (s.player.isInvisible()) { releaseGoal(entry,'player_invisible'); return }
        var state = global.bodyContactState(entry.npc,s.player)
        if (unaware(state) || !Body.canReach(s.player,entry.npc)) {
            releaseGoal(entry,unaware(state) ? 'unaware' : 'out_of_reach')
            return
        }
        if (entry.goal) return
        if (Object.keys(sessions).some(function (key) {
            var e = sessions[key].entries[entry.id]; return e && e.goal
        })) return
        entry.goal = Attention.holdPosition(s.player,entry.npc)
        console.info('[Body Contact] focus acquired npc='+entry.id+' screen='+s.screen)
    }
    function finishRequest(s,entry,result,failure) {
        if (failure === 'cancelled') return
        if (isBeaten(entry.npc)) { admitBeaten(s,entry); return }
        var state = global.bodyContactState(entry.npc,s.player)
        var allowed = result && result.allow && !result.stop
        if ((!result || allowed) && (unaware(state) || !governed(entry.npc))) {
            entry.revision++
            reply(s,entry,'unavailable','对方的状态发生了变化。')
            return
        }
        if (!result) {
            var level = Number(CreatureChatEvents.getFriendshipLevel(entry.id,s.playerId))
            var chance = requestFallbackChance[level] || 0
            allowed = Math.random() < chance
            console.info('[Body Contact] request fallback npc='+entry.id+' level='+level
                +' chance='+chance+' allowed='+allowed+' reason='+(failure || 'no_decision'))
        }
        if (!allowed) {
            var reaction = reactions[Math.floor(Math.random()*reactions.length)]
            declineEntry(s,entry,reaction)
            return
        }
        reply(s,entry,'allowed')
        attend(s,entry)
    }
    function ask(s, entry) {
        var key = s.playerId + '/' + entry.id
        if (nextAsk[key] > now()) { reply(s,entry,'unavailable','请稍后再试。'); return }
        nextAsk[key] = now() + 40
        reply(s,entry,'pending')
        attend(s,entry)
        decision(s,entry,'request','玩家想要摸一摸你。',function (result,applies,failure) {
            finishRequest(s,entry,result,failure)
        })
    }
    function checkCareRequest(s, entry, tick) {
        var request = entry.careRequest
        if (!request || tick < request.nextCheck) return
        var npc = entry.npc, care = global.restCareTools
        var state = global.bodyContactState(npc,s.player)
        if (!care || !governed(npc) || unaware(state) || s.player.isInvisible()) {
            reply(s,entry,'unavailable','对方现在无法回应这次请求。')
            return
        }
        if (care.kind(String(s.player.mainHandItem.id),s.player) !== request.tool) {
            reply(s,entry,'unavailable','你换了工具，请重新请求。')
            return
        }
        if (tick >= request.deadline) {
            reply(s,entry,'unavailable',request.recognized ?
                '对方没有及时回应，可以重试。' : care.feedback(npc,request.tool,'unseen'))
            return
        }
        var result = care.opening(s.player,npc,request,state,tick)
        if (result === 'unseen' || result === 'pending') {
            request.nextCheck = tick + 4
            return
        }
        if (result === 'allow') entry.careTool = request.tool
        reply(s,entry,result === 'allow' ? 'tools' : result === 'unavailable' ? 'unavailable' : 'denied',
            care.feedback(npc,request.tool,result))
    }
    function askCare(s, entry, tool) {
        var tick = now()
        entry.careRequest = {tool:tool, deadline:tick+200, nextCheck:tick, recognized:false}
        reply(s,entry,'pending',global.restCareTools.feedback(entry.npc,tool,'ask'))
        attend(s,entry)
        checkCareRequest(s,entry,tick)
    }
    function clearVisit(s,entry) {
        cancelAdmission(s,entry)
        closeGesture(s,entry)
        entry.attempt = null
        entry.awaitingRecognition = false
        entry.recognizedName = ''
        entry.visit = null
        entry.sponge = null
        entry.careRequest = entry.careTool = null
        entry.latest = null
        entry.queued = null
        entry.speechOrigin = null
    }
    function admitBeaten(s,entry) {
        if (entry.status === 'beaten') return
        delete rematches[entry.id]
        clearVisit(s,entry)
        entry.revision++
        entry.busy = false
        entry.beatenSince = now()
        entry.beatenContact = null
        reply(s,entry,'beaten')
    }
    function consider(s, id, fromPanel, askForTouch) {
        var npc = actor(s.player,id)
        var entry = s.entries[id] || {id:id,npc:npc,status:'new',revision:0,busy:false,goal:null,attempt:null}
        s.entries[id] = entry
        if (!modelAllowed(s.playerId,npc) || npc !== entry.npc || !Body.canReach(s.player,npc)) {
            delete s.entries[id]
            reply(s,entry,'expired')
            return
        }
        if (isBeaten(npc)) { admitBeaten(s,entry); return }
        if (entry.status === 'beaten') entry.status = 'new'
        var state = governed(npc) ? global.bodyContactState(npc,s.player) : null
        var caught = state && s.stealth && !unaware(state) && state.visibility === 'seen'
        if (refused[s.playerId+'/'+id] > now()) {
            if (s.stealth && state) reply(s,entry,'blocked_probe')
            else reply(s,entry,'denied','','cooldown')
            return
        }
        if (!state) { reply(s,entry,fromPanel ? 'unavailable' : 'free'); return }
        if (!askForTouch && !fromPanel && !s.stealth && !unaware(state) &&
                entry.status !== 'allowed' && entry.status !== 'pending' && global.restCareTools) {
            var tool = global.restCareTools.kind(String(s.player.mainHandItem.id),s.player)
            if (tool) {
                if (!s.player.isInvisible()) askCare(s,entry,tool)
                else if (tool === 'sponge') reply(s,entry,'tools','可以用海绵擦拭。')
                else reply(s,entry,'unavailable',global.restCareTools.feedback(npc,tool,'unseen'))
                return
            }
        }
        if (!s.stealth && requestRefused[s.playerId+'/'+id] > now()) {
            reply(s,entry,'denied','','cooldown')
            return
        }
        if (caught) { declineEntry(s,entry,'caught'); return }
        if (entry.status === 'allowed' && !unaware(state)) { reply(s,entry,'allowed'); attend(s,entry); return }
        if (entry.status === 'pending') return
        if (unaware(state) || (s.stealth && state.visibility === 'unseen')) {
            if (interruptWalking(s,entry,state)) return
            reply(s,entry,'unasked',unaware(state) && !wakeable(state) ? impairedHint : '')
        } else if (!s.stealth) ask(s,entry)
        else reply(s,entry,'unavailable','暂时无法判断对方是否看见了你。')
    }
    function startSession(p, id, screen, source) {
        var key = String(p.uuid), s = sessions[key]
        if (!uuidPattern.test(screen) || !uuidPattern.test(id)) return
        var npc = actor(p,id)
        if (npc instanceof Living && !modelAllowed(key,npc)) return
        if (s && s.screen === screen) return
        if (s) drop(s,'new_session')
        s = sessions[key] = {player:p, playerId:key, screen:screen, focus:id, last:now(),
            stealth:source === 'open_stealth', entries:Object.create(null)}
        consider(s,id,source === 'panel')
    }
    NetworkEvents.dataReceived(channel,function (event) {
        var p = event.player, key = String(p.uuid), s = sessions[key]
        var screen = String(event.data.getString('screen')), id = String(event.data.getString('target'))
        var op = String(event.data.getString('op'))
        if (!uuidPattern.test(screen)) return
        if (op === 'open' || op === 'open_stealth') startSession(p,id,screen,op)
        else if (s && s.screen === screen) {
            if (op === 'close') { drop(s,'screen_closed'); return }
            if (op === 'keep') {
                s.last = now()
                var focusEntry = s.entries[s.focus]
                if (focusEntry && current(s,focusEntry)) attend(s,focusEntry)
                return
            }
            if (op === 'target' && uuidPattern.test(id) && id !== s.focus) {
                if (!modelAllowed(key,actor(p,id))) return
                var previous = s.entries[s.focus]
                if (!previous || ['allowed','unasked','free','beaten','tools'].indexOf(previous.status) < 0) return
                clearVisit(s,previous)
                releaseGoal(previous,'target_changed')
                // Returning to this NPC starts a new focus visit.
                if (previous.status === 'beaten') previous.status = 'new'
                s.focus = id
                consider(s,id,false)
            }
            if (op === 'probe') {
                var entry = s.entries[id], attempt = String(event.data.getString('attempt'))
                if (!entry || s.focus !== id || !/^[0-9]{1,16}$/.test(attempt) || !current(s,entry)) return
                var state = global.bodyContactState(entry.npc,p)
                if (isBeaten(entry.npc) || (unaware(state) && !wakeable(state))) {
                    blockedAttempt(s,entry,'touch')
                    return
                }
                if (entry.status === 'beaten') return
                if (entry.status === 'tools') { consider(s,id,false,true); return }
                if (entry.status === 'blocked_probe') {
                    if (refused[key+'/'+id] > now()) {
                        var name = observedName(s,entry,global.bodyContactState(entry.npc,p))
                        settleBoundary(s,entry,name,'probe/'+screen+'/'+attempt)
                        reply(s,entry,'denied','','cooldown')
                    } else consider(s,id,false)
                    return
                }
                if (entry.status !== 'unasked') return
                entry.attempt = attempt
                if (permitted(key,id)) packet(p,{screen:s.screen,target:id,status:'probe',attempt:attempt})
            }
        }
    })
    function observedName(s,entry,state) {
        if (state.sleeping || state.hypnotized || state.visibility !== 'seen' || s.player.isInvisible()) return ''
        var observer = CreatureChatEvents.beginPlayerObservation(entry.id,s.playerId)
        return observer ? String(observer.recognizedName() || '') : ''
    }
    function settleBoundary(s,entry,name,id) {
        if (name && global.restRelationship) global.restRelationship.settle({npc:entry.id,player:s.playerId,
            recognizedName:name,outcome:'BOUNDARY_VIOLATION',receipt:'boundary/'+id,gameTick:Number(entry.npc.level.getTime())})
    }
    function closeGesture(s,entry) {
        var r = entry.latest && entry.latest.relation
        if (r) { r.ended = true; r.heldForSpeech = false; finishGesture(s,entry,r) }
        entry.speechHold = null
    }
    function finishGesture(s,entry,r) {
        if (!r || r.relationshipSettled || r.heldForSpeech || !r.ended || !r.name || !global.restRelationship) return
        if (r.violated) {
            settleBoundary(s,entry,r.name,r.id)
        } else {
            if (!r.verdict) return
            var v = r.verdict, stop = v.stop || !v.allow
            var outcome = 'TOUCH_INAPPROPRIATE', care
            if (r.finalSample.state.motion && !stop) {
                care = v.careOutcome
                if (v.classification === 'TABOO') stop = true
                else if (care !== 'PLAYFUL' || v.classification !== 'INAPPROPRIATE') {
                    outcome = 'TOUCH_GROOMING'
                    if (!r.approved || v.classification !== 'APPROPRIATE') {
                        if (care === 'CARE') care = 'NEUTRAL'
                        if (care === 'HELPFUL_BUT_ROUGH') care = 'ROUGH'
                    }
                }
            } else if (!stop && r.approved && v.classification === 'APPROPRIATE') outcome = 'TOUCH_APPROPRIATE'
            global.restRelationship.settle({npc:entry.id,player:s.playerId,recognizedName:r.name,
                outcome:outcome,tier:r.maxTier,careOutcome:care,stop:stop,receptive:v.receptive,
                region:r.finalSample.motion && r.finalSample.motion.part,
                receipt:'touch/'+r.id,gameTick:Number(entry.npc.level.getTime())})
        }
        r.relationshipSettled = true
    }
    function identifyGesture(s,entry,name) {
        var sample = entry.latest
        if (!sample || !sample.relation) return
        sample.relation.name = name
        if (global.cchatPmxRecognizeGesture) global.cchatPmxRecognizeGesture(entry.id,s.playerId,sample.gestureId,name)
        finishGesture(s,entry,sample.relation)
    }
    function concealTouch(entry) {
        if (entry.latest && entry.latest.relation) {
            entry.latest.relation.name = ''
            if (entry.speechOrigin && entry.speechOrigin.gestureId === entry.latest.gestureId)
                entry.speechOrigin.recognizedName = ''
        }
        entry.recognizedName = ''
        entry.awaitingRecognition = true
    }
    function recognizeContact(s, entry, state) {
        if (!entry.latest || !entry.awaitingRecognition || entry.releasedAt != null || state.visibility !== 'seen'
                || state.sleeping || state.hypnotized) return
        var name = recordRecognition(s,entry,{gesture:entry.latest.gesture},
            '接触尚未结束时，你看清了正在触碰你的人是 ')
        if (!name) return
        entry.awaitingRecognition = false
        entry.recognizedName = name
        identifyGesture(s,entry,name)
        if (entry.speechOrigin && entry.speechOrigin.gestureId === entry.latest.gestureId)
            entry.speechOrigin.recognizedName = name
    }
    function recordRecognition(s,entry,evidence,summary) {
        var actor = CreatureChatEvents.beginPlayerObservation(entry.id,s.playerId)
        var name = actor && String(actor.recognizedName() || '')
        if (!name) return ''
        evidence.player_name = name
        evidence.game_tick = now()
        var result = CreatureChatEvents.emitPerceptionFixture(entry.id,JSON.stringify({
            fixtureId:recognition+'/'+s.playerId, producer:recognition, observerNpcId:entry.id,
            subject:{type:'entity',id:s.playerId}, dimension:String(s.player.level.dimension),
            observedAt:Date.now(), authority:'P1_LOCAL_ENHANCED', confidence:1,
            summary:summary+name+'。',payload:evidence
        }))
        if (!result.isSuccess()) {
            console.warn('[Body Contact] recognition fixture: '+result.getMessage())
            return ''
        }
        console.info('[Body Contact] recognized toucher screen='+s.screen+' npc='+entry.id)
        return name
    }
    // Only an unasked approach from outside the NPC's view is interrupted by walking.
    function interruptWalking(s, entry, state) {
        if (!s.stealth || state.visibility !== 'unseen' || unaware(state)
                || s.player.isInvisible() || !Movement.activelyWalking(entry.npc)) return false
        delete s.entries[entry.id]
        reply(s,entry,'expired','对方走动了，这次接触被打断。')
        Body.interrupt(s.player.uuid,entry.npc.uuid)
        return true
    }
    function reviewSight(s, entry) {
        var state = global.bodyContactState(entry.npc,s.player)
        if (interruptWalking(s,entry,state)) return false
        recognizeContact(s,entry,state)
        if (entry.latest || unaware(state)) return true
        // Re-evaluate the original approach if noticed or awakened before the first gesture.
        if (s.stealth && state.visibility === 'unseen') return true
        if (!s.stealth) ask(s,entry)
        else if (state.visibility === 'seen') declineEntry(s,entry,'caught')
        else reply(s,entry,'unavailable','暂时无法判断对方是否看见了你。')
        return false
    }
    function permitted(playerId,npcId) {
        var key = String(playerId), id = String(npcId), s = sessions[key]
        var wearing = !!(wearBypass && wearBypass.player === key && wearBypass.npc === id)
        if (s && id !== s.focus) return false
        var entry = s && s.entries[id]
        if (!entry) {
            var p = Utils.server.getPlayerList().getPlayer(playerId), npc = p && actor(p,id)
            return modelAllowed(key,npc) && (wearing || (!governed(npc) && !unaware(awarenessOf(npc,p))))
        }
        if (!current(s,entry)) return false
        if (wearing) return true
        var awareness = awarenessOf(entry.npc,s.player)
        if (isBeaten(entry.npc)) { admitBeaten(s,entry); return false }
        if (unaware(awareness)) return entry.status === 'unasked' && entry.attempt !== null && wakeable(awareness)
        if (entry.status === 'beaten') return false
        if (entry.latest && entry.releasedAt == null && s.player.isInvisible()) concealTouch(entry)
        if (entry.status === 'unasked') return reviewSight(s,entry) && entry.attempt !== null
        if (entry.status === 'allowed' && entry.awaitingRecognition)
            recognizeContact(s,entry,global.bodyContactState(entry.npc,s.player))
        return entry.status === 'allowed' || entry.status === 'free'
    }
    function heldPosePermitted(playerId, npcId) {
        var key = String(playerId), id = String(npcId), s = sessions[key]
        if (!s) return permitted(playerId,npcId)
        var entry = s && s.entries[id]
        if (!entry || id !== s.focus || !current(s,entry) || refused[key+'/'+id] > now()) return false
        // Posing someone who is beaten, asleep or out of it is not hers to allow.
        var state = awarenessOf(entry.npc,s.player)
        if (entry.status === 'beaten' || unaware(state)) return false
        if (entry.status === 'allowed' || entry.status === 'free') return true
        if (entry.status !== 'unasked') return false
        return (s.stealth && state.visibility === 'unseen'
            && !Movement.activelyWalking(entry.npc))
    }
    function withClothingWearPermission(playerId, npcId, fn) {
        var prev = wearBypass
        wearBypass = {player:String(playerId), npc:String(npcId)}
        try { return fn() }
        finally { wearBypass = prev }
    }
    function classify(s, entry, sample) {
        entry.lastClassified = now()
        var observation = sample.detail
        if (sample.motion && sample.motion.tier) observation += ' 实测动作：' + sample.motion.word + '。'
        decision(s,entry,'contact',observation,function (result,applies) {
            if (sample.gestureId && sample.gestureId === entry.stoppedGesture) return
            var latest = entry.latest
            var sameGesture = latest === sample || (latest && sample.gestureId && latest.gestureId === sample.gestureId)
            var samePart = applies && latest && latest.detail === sample.detail && latest.anonymous === sample.anonymous
                && latest.tier === sample.tier && latest.tidy === sample.tidy
                && latest.evidenceKey === sample.evidenceKey && latest.state.priorConsent === sample.state.priorConsent
                && latest.state.sleeping === sample.state.sleeping && latest.state.hypnotized === sample.state.hypnotized
                && latest.state.aroused === sample.state.aroused
            var earlier = JSON.parse(sample.detail)
            if (sample.tier) earlier.push(sample.tier)
            if (sample.tidy) earlier.push(true)
            var resolve = global.cchatPmxTouchResolve
            if (!result) {
                if (typeof resolve === 'function') resolve(entry.id,s.playerId,sample.gestureId,'',earlier)
                return
            }
            var relation = sample.relation
            if (relation && (relation.finalSample === sample || (sameGesture && samePart && relation.finalSample === latest))) {
                relation.verdict = result
                finishGesture(s,entry,relation)
            }
            if (sameGesture && samePart && entry.queued === latest) entry.queued = null
            var taboo = result.classification === 'TABOO'
            var unwelcome = result.stop || (taboo ? !sample.state.aroused : !result.allow)
            var note = unwelcome ? '你觉得这次接触不妥。' :
                result.classification === 'APPROPRIATE' ? '你觉得这次接触合适。' : '这次接触令你在意，你暂时容许了。'
            if (sample.state.sleeping || sample.state.hypnotized)
                note = (sample.state.sleeping ? '当时你在睡眠中。' : '当时你处于催眠状态。')
                    + '你隐约感觉到了这次触碰。'
            if (typeof resolve === 'function')
                resolve(entry.id,s.playerId,sample.gestureId,note,sameGesture && samePart ? null : earlier)
        },sample.anonymous,sample.state)
    }
    // Capture this focus visit before the observation enters CChat's event log.
    // A spoken refusal concerns the open interaction, even between two strokes.
    function startTouchCombat(npc, player) {
        if (typeof npc.setTargetAndInitSession !== 'function')
            return CreatureChatEvents.executeBehavior(player,String(npc.uuid),'ATTACK',null)
        npc.setTargetAndInitSession(player)
        var stg = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgApi')
        for (var opponent of stg.getOpponentIds(player)) {
            if (String(opponent) === String(npc.uuid)) return true
        }
        return false
    }
    function reviewContinuation(s,entry,origin,available,apply) {
        return function (spoken, fightOffered, done) {
            if (!available('CONTINUE')) { done(); return }
            var name = s.player.isInvisible() ? '' : origin.recognizedName
            var canFight = fightOffered && available('EXIT_FIGHT')
            global.bodyContactDecision(entry.npc,s.player,'continuation',spoken,function (result,failure) {
                try {
                    if (result && (result.action !== 'EXIT_FIGHT' || canFight)) apply(result.action,'JEV')
                    else console.info('[Body Contact] no fallback action npc='+entry.id+' reason='+(failure || 'no_decision'))
                } finally { done() }
            },!name,{toucher:name,canFight:canFight})
        }
    }
    function spongeSpeechActions(npc,player,origin) {
        var s = sessions[player], entry = s && s.entries[npc]
        var scope = entry && entry.sponge && stopScope(npc,player)
        if (!scope) return null
        var used = false
        function available(action) {
            return !used && (action === 'CONTINUE' || action === 'EXIT' || action === 'EXIT_COOLDOWN')
                && stopScope(npc,player) === scope
        }
        function apply(action) {
            if (!available(action)) return false
            used = true
            return action === 'CONTINUE' || stopTouch(npc,player,{scope:scope,speak:false,exitOnly:action === 'EXIT'}).stopped
        }
        return {available:available,apply:apply,review:reviewContinuation(s,entry,origin,available,apply)}
    }
    function speechActions(npc, player, origin) {
        var s = sessions[player], entry = s && s.entries[npc]
        if (!entry || s.focus !== npc || entry.status === 'beaten' || isBeaten(entry.npc)) return null
        entry.speechOrigin = origin
        var visit = entry.visit || (entry.visit = {})
        var atTouch = global.bodyContactState(entry.npc,s.player)
        var searchPoint = s.stealth && entry.status === 'unasked' && atTouch.visibility === 'unseen'
            && !atTouch.sleeping && !atTouch.hypnotized && !s.player.isInvisible() && !s.player.isSpectator()
            && entry.npc.hasLineOfSight(s.player) ? s.player.getEyePosition() : null
        var used = false, held = null
        function hold() {
            entry.speechHold = origin
            if (entry.latest && entry.latest.gestureId === origin.gestureId) {
                held = entry.latest.relation
                origin.relation = held
                held.heldForSpeech = true
            }
        }
        function release() {
            if (entry.speechHold === origin) entry.speechHold = null
            if (!held) held = origin.relation
            if (!held && entry.latest && entry.latest.gestureId === origin.gestureId) held = entry.latest.relation
            if (held) {
                held.heldForSpeech = false
                finishGesture(s,entry,held)
            }
        }
        function validVisit() {
            return !used && s.focus === npc && entry.visit === visit && !!entry.latest
                && (entry.status === 'allowed' || entry.status === 'unasked') && current(s,entry)
        }
        function available(action) {
            if (['CONTINUE','EXIT','EXIT_COOLDOWN','EXIT_FIGHT'].indexOf(action) < 0 || !validVisit()) return false
            var state = global.bodyContactState(entry.npc,s.player)
            if (unaware(state) || isBeaten(entry.npc)) return false
            return action !== 'EXIT_FIGHT' || (!(origin.relation && origin.relation.relationshipSettled) && !!origin.recognizedName && !s.player.isInvisible()
                && !s.player.isCreative() && !s.player.isSpectator())
        }
        function discover() {
            if (!searchPoint || !validVisit() || entry.latest.gestureId !== origin.gestureId
                    || (entry.releasedTick != null && now()-entry.releasedTick > 200) || origin.recognizedName || entry.status !== 'unasked'
                    || s.player.isInvisible() || s.player.isSpectator() || !s.player.isAlive()
                    || searchPoint.distanceToSqr(s.player.getEyePosition()) > 1 || !entry.npc.hasLineOfSight(s.player)) return
            var state = global.bodyContactState(entry.npc,s.player)
            if (unaware(state)) return
            entry.npc.lookAt(Anchor.EYES,searchPoint)
            if (global.bodyContactState(entry.npc,s.player).visibility !== 'seen') return
            var name = recordRecognition(s,entry,{discovery:'look_back',gesture_id:origin.gestureId},
                '起初你只感觉到背后有什么碰了你。你终于忍无可忍，循着触感回头，看清刚才碰你的正是 ')
            if (!name) return
            origin.recognizedName = name
            identifyGesture(s,entry,name)
            entry.recognizedName = name
            entry.awaitingRecognition = false
        }
        function apply(action, source) {
            if (!available(action)) return false
            used = true
            console.info('[Body Contact] '+(source || 'CHAT')+' action='+action+' npc='+npc+' screen='+s.screen)
            if (action === 'CONTINUE') {
                release()
                if (origin.recognizedName && !s.player.isInvisible() && entry.status === 'unasked') {
                    reply(s,entry,'allowed')
                    attend(s,entry)
                }
                return true
            }
            var r = entry.latest.relation
            if (action === 'EXIT_FIGHT') {
                settleBoundary(s,entry,origin.recognizedName,origin.gestureId)
                if (held) held.relationshipSettled = true
                if (r && r.id === origin.gestureId) r.relationshipSettled = true
            }
            stopVisit(s,entry,{speak:false,exitOnly:action !== 'EXIT_COOLDOWN'})
            release()
            if (action !== 'EXIT_FIGHT') return true
            var started = startTouchCombat(entry.npc,s.player)
            console.info('[Body Contact] combat started='+started+' npc='+npc+' player='+player)
            return started
        }
        return {hold:hold,release:release,discover:discover,available:available,apply:apply,review:reviewContinuation(s,entry,origin,available,apply)}
    }
    function contact(data) {
        var phase = String(data.get('phase'))
        var s = sessions[String(data.get('player'))], entry = s && s.entries[String(data.get('npc'))]
        if (!entry || entry.id !== s.focus) return
        var state = global.bodyContactState(entry.npc,s.player)
        if (unaware(state)) {
            if (phase === 'end') { entry.wakeMotion = null; return }
            if (phase !== 'begin' && (phase !== 'update' || data.get('fresh') != true)) return
            var wakeMotion = global.cchatPmxTouchMotion && global.cchatPmxTouchMotion(data,
                phase === 'begin' ? null : entry.wakeMotion,now())
            var part = wakeMotion && String(wakeMotion.part || '')
            if (wakeable(state) && /^[左右]?(?:头发|后侧头发|刘海|鬓发|马尾|头|头顶|额头|手|手背|手臂|上臂|前臂|肩|肩膀|背|后背)$/.test(part) &&
                    String(data.get('gesture')) !== 'adjust' && typeof global.restLucidityTouch === 'function') {
                entry.wakeMotion = wakeMotion
                if (global.restLucidityTouch(entry.npc,s.player,wakeMotion).woke) {
                    entry.attempt = null
                    entry.wakeMotion = null
                    Body.interrupt(s.player.uuid,entry.npc.uuid)
                }
            } else if (phase === 'begin') {
                blockedAttempt(s,entry,'touch')
                entry.attempt = null
                Body.interrupt(s.player.uuid,entry.npc.uuid)
            }
            return
        }
        if (entry.status === 'beaten') {
            if (phase === 'begin' && isBeaten(entry.npc)) {
                var motion = global.cchatPmxTouchMotion && global.cchatPmxTouchMotion(data,null,now())
                rememberBeatenContact(s,entry,motion && motion.part)
            }
            return
        }
        if (['allowed','unasked'].indexOf(entry.status) < 0) return
        var previous = entry.latest, gestureId = String(data.get('gestureId') || '')
        var ending = phase === 'end', starting = phase === 'begin'
        if (starting) entry.sponge = null
        var changed = data.get('partChanged') == true
        if (ending) {
            entry.attempt = null
            if (!previous || previous.gestureId !== gestureId) return
            if (s.player.isInvisible()) concealTouch(entry)
            entry.releasedAt = Date.now()
            entry.releasedTick = now()
        } else if (!starting && (phase !== 'update' || data.get('fresh') != true
                || !previous || previous.gestureId !== gestureId)) return
        if (starting && previous && previous.gestureId !== gestureId) {
            var old = previous.relation
            old.ended = true
            if (!entry.speechHold || entry.speechHold.gestureId !== old.id) old.heldForSpeech = false
            finishGesture(s,entry,old)
        }
        var prior = !starting && previous ? previous.motion : null
        var motion = typeof global.cchatPmxTouchMotion === 'function' ? global.cchatPmxTouchMotion(data,prior,now()) : null
        var tier = motion ? motion.tier : 0
        var tidy = !!(motion && motion.tidy)
        var evidence = motion && motion.evidence || null
        var evidenceKey = JSON.stringify(evidence)
        var relation = starting ? {id:gestureId,ended:false,approved:entry.status === 'allowed',maxTier:0,
            violated:requestRefused[s.playerId+'/'+entry.id] > now() || refused[s.playerId+'/'+entry.id] > now(),
            relationshipSettled:false} : previous.relation
        if (starting && entry.speechHold && entry.speechHold.gestureId === gestureId) {
            relation.heldForSpeech = true
            entry.speechHold.relation = relation
        }
        relation.ended = ending
        relation.maxTier = Math.max(relation.maxTier,tier)
        var newObservation = !starting && (changed || (motion && motion.changed) ||
            evidenceKey !== JSON.stringify(prior && prior.evidence || null) || tier !== previous.tier)
        var awarenessChanged = newObservation && (previous.state.sleeping !== !!state.sleeping ||
            previous.state.hypnotized !== !!state.hypnotized)
        if (newObservation && (unaware(state) || s.player.isInvisible())) concealTouch(entry)
        // Rejudge direction changes immediately and use the exact last movement on release.
        // Intermediate changes of distance in the same band do not each launch another JEV.
        if (!starting && !changed && !awarenessChanged && tier === previous.tier && tidy === previous.tidy
                && !!evidence === !!previous.state.motion && (!ending || evidenceKey === previous.evidenceKey)) {
            finishGesture(s,entry,relation)
            previous.motion = motion
            return
        }
        if (!ending) { entry.releasedAt = null; entry.releasedTick = null }
        var parts = ['gesture','material','bone','morph'].map(function (key) {
            return String(data.get(key) || '').replace(/[\r\n\t]/g,' ').slice(0,80)
        })
        var readyAt = now()
        if (!ending && motion && motion.measured && tier < 2)
            readyAt = starting ? readyAt + 8 : previous.readyAt
        entry.latest = {relation:relation,detail:JSON.stringify(parts),gesture:parts[0],gestureId:gestureId, motion:motion, tier:tier,tidy:tidy,evidenceKey:evidenceKey,readyAt:readyAt,
            scope:!starting && !changed ? previous.scope : String(UUID.randomUUID()),
            anonymous:(ending && previous.anonymous) || state.visibility !== 'seen' || state.sleeping || state.hypnotized,
            state:{sleeping:state.sleeping === true,hypnotized:state.hypnotized === true,aroused:state.aroused === true,
                priorConsent:entry.status === 'allowed'}}
        if (evidence) entry.latest.state.motion = evidence
        relation.finalSample = entry.latest
        relation.verdict = null
        if (phase === 'begin') {
            entry.awaitingRecognition = entry.latest.anonymous
            entry.recognizedName = observedName(s,entry,state)
            relation.name = entry.recognizedName
        }
        entry.queued = entry.latest
        if (!entry.busy && now() >= entry.queued.readyAt && (entry.lastClassified == null || now()-entry.lastClassified >= 20)) {
            var detail = entry.queued
            entry.queued = null
            classify(s,entry,detail)
        }
    }
    function rememberBeatenContact(s,entry,part) {
        var name = observedName(s,entry,global.bodyContactState(entry.npc,s.player))
        entry.beatenContact = {name:name,tick:now(),part:part}
    }
    function canRematch(player) {
        return !player.isInvisible() && !player.isCreative() && !player.isSpectator()
    }
    function closeUponRecovery(s,entry,pending) {
        var touch = entry.beatenContact
        var state = global.bodyContactState(entry.npc,s.player)
        var name = touch ? touch.name : observedName(s,entry,state)
        var canFight = !!(touch && name) && canRematch(s.player) && !unaware(state)
        var candidate = {session:s,entry:entry,touch:touch,name:name,canFight:canFight,
            priority:canFight ? (touch ? 3 : 2) : touch ? 1 : 0,
            time:touch ? touch.tick : entry.beatenSince, retryUntil:now()+240}
        var currentPick = pending[entry.id]
        if (!currentPick || candidate.priority > currentPick.priority
                || (candidate.priority === currentPick.priority && candidate.time > currentPick.time)) pending[entry.id] = candidate
        reply(s,entry,'expired','对方恢复行动，互动结束。')
        drop(s,'beaten_ended')
        Body.interrupt(s.player.uuid,entry.npc.uuid)
    }
    function requestRematch(candidate) {
        var s = candidate.session, entry = candidate.entry
        if (actor(s.player,entry.id) !== entry.npc || entry.npc.distanceToSqr(s.player) > 16*16
                || !governed(entry.npc) || typeof global.bodyContactDecision !== 'function') {
            delete rematches[entry.id]
            return
        }
        candidate.retryAt = null
        var observation = '你刚从倒地状态恢复，接触已经结束。'
        if (candidate.touch) {
            observation += candidate.touch.part ? '倒地期间，你感觉到'+candidate.touch.part+'被碰了。' : '倒地期间你感觉到接触。'
            observation += candidate.name ? '你认出了触碰者。' : '你没认出接触的来源。'
        }
        else if (candidate.name) observation += '你看见这位玩家在附近。'
        rematches[entry.id] = candidate
        global.bodyContactDecision(entry.npc,s.player,'rematch',observation,function (result,failure) {
            if (rematches[entry.id] !== candidate) return
            if (failure === 'busy' && now() < candidate.retryUntil) {
                // No request was sent. Retry only this local contention.
                candidate.retryAt = now()+10
                return
            }
            delete rematches[entry.id]
            if (!live || !result || actor(s.player,entry.id) !== entry.npc || isBeaten(entry.npc)
                    || entry.npc.distanceToSqr(s.player) > 16*16 || !governed(entry.npc)) return
            var state = global.bodyContactState(entry.npc,s.player)
            if (unaware(state)) return
            if (result.action === 'FIGHT' && (!candidate.canFight || !canRematch(s.player))) return
            var response = CreatureChatEvents.queueNpcMessage(owner,entry.id,result.spoken,JSON.stringify({audience:'NEARBY',radius:16}))
            if (response.isSuccess()) rematchSpeech.add(String(response.getPayload().requestId()))
            else console.warn('[Body Contact] rematch speech unavailable npc='+entry.id)
            var started = result.action === 'FIGHT' && startTouchCombat(entry.npc,s.player)
            console.info('[Body Contact] recovery CHAT npc='+entry.id+' choice='+result.action+' combat started='+started)
        },!candidate.name,{toucher:candidate.name,canFight:candidate.canFight})
    }
    Body.registerServerContactGuard(owner,permitted)
    Body.registerServerHeldPoseGuard(owner,heldPosePermitted)
    Body.register(owner,contact)
    var panel = CreatureChatEvents.registerCustomInteraction(owner,'身体接触',function (raw) {
        var request = JSON.parse(String(raw))
        var p = Utils.server.getPlayerList().getPlayer(UUID.fromString(request.playerId))
        if (p) startSession(p,String(request.npcId),String(request.input),'panel')
        return ''
    },function (raw) {
        var state = JSON.parse(String(raw)), id = String(state.npcId), playerId = String(state.playerId)
        var p = uuidPattern.test(playerId) && Utils.server.getPlayerList().getPlayer(UUID.fromString(playerId))
        return String(!!p && modelAllowed(playerId,actor(p,id))
            && Studio.isPersonaEnabled(id) && !!String(Studio.resolveActivePersona(id)))
    })
    if (!panel.isSuccess()) throw Error(String(panel.getMessage()))
    ServerEvents.tick(function () {
        var t = now(), recovered = Object.create(null)
        rematchSpeech.forEach(function (id) {
            var receipt = CreatureChatEvents.getNpcMessage(owner,id)
            if (!receipt || ['QUEUED','DELIVERED'].indexOf(String(receipt.state())) < 0) rematchSpeech.delete(id)
        })
        Object.keys(rematches).forEach(function (id) {
            var candidate = rematches[id], entry = candidate.entry
            if (isBeaten(entry.npc) || (candidate.retryAt != null && t >= candidate.retryUntil)) delete rematches[id]
            else if (candidate.retryAt != null && t >= candidate.retryAt) requestRematch(candidate)
        })
        Object.keys(sessions).forEach(function (key) {
            var s = sessions[key]
            if (t-s.last > 30 || !s.player.isAlive()) {
                packet(s.player,{screen:s.screen,status:'reset'}); drop(s,'inactive'); return
            }
            var focus = s.entries[s.focus]
            if (focus && current(s,focus)) {
                if (isBeaten(focus.npc)) {
                    if (focus.status !== 'denied') admitBeaten(s,focus)
                } else if (focus.status === 'beaten') { closeUponRecovery(s,focus,recovered); return }
                else if (['pending','allowed'].indexOf(focus.status) >= 0) {
                    var state = global.bodyContactState(focus.npc,s.player)
                    if (unaware(state)) {
                        if (focus.latest && focus.latest.relation) focus.latest.relation.relationshipSettled = true
                        clearVisit(s,focus)
                        focus.revision++
                        focus.busy = false
                        reply(s,focus,'unasked',wakeable(state) ? '' : impairedHint)
                        Body.interrupt(s.player.uuid,focus.npc.uuid)
                    }
                }
            }
            Object.keys(s.entries).forEach(function (id) {
                var entry = s.entries[id]
                if (entry.goal && s.player.isInvisible()) releaseGoal(entry,'player_invisible')
                if (!entry.npc || !current(s,entry)) {
                    cancelAdmission(s,entry)
                    releaseGoal(entry,'target_expired')
                    reply(s,entry,'expired')
                    delete s.entries[id]
                    return
                }
                if (entry.status === 'unasked' && s.focus === id) reviewSight(s,entry)
                if (entry.careRequest && s.focus === id) checkCareRequest(s,entry,t)
                if (entry.busy && t >= entry.deadline) {
                    entry.revision++; entry.busy = false
                    if (entry.status === 'pending') {
                        cancelAdmission(s,entry)
                        finishRequest(s,entry,null,'timeout')
                    }
                } else if (entry.queued && !entry.busy && t >= entry.queued.readyAt && (entry.lastClassified == null || t-entry.lastClassified >= 20)
                        && (entry.status === 'allowed' || entry.status === 'unasked')) {
                    var detail = entry.queued
                    entry.queued = null
                    classify(s,entry,detail)
                }
            })
        })
        Object.keys(recovered).forEach(function (id) { requestRematch(recovered[id]) })
        if (t % 40 === 0) {
            ;[nextAsk,requestRefused,refused].forEach(function (table) {
                Object.keys(table).forEach(function (key) { if (table[key] <= t) delete table[key] })
            })
        }
    })
    function activeFocus(playerId,npcId) {
        var s = sessions[playerId], entry = s && s.entries[npcId]
        return entry && s.focus === npcId && current(s,entry) ? entry : null
    }
    function clothingApprovalVisit(playerId,npcId) {
        var entry = activeFocus(playerId,npcId)
        if (!entry || (entry.status !== 'allowed' && entry.status !== 'unasked')) return ''
        var visit = entry.visit || (entry.visit = {})
        if (!visit.id) visit.id = String(UUID.randomUUID())
        return visit.id
    }
    function beatenItemContact(npcId,playerId,part) {
        var entry = activeFocus(playerId,npcId)
        if (entry && entry.status === 'beaten' && isBeaten(entry.npc))
            rememberBeatenContact(sessions[playerId],entry,part)
    }
    function careToolVisit(player,npc,tool) {
        var playerId = String(player.uuid), npcId = String(npc.uuid)
        var entry = activeFocus(playerId,npcId)
        if (!entry || entry.npc !== npc) return ''
        // Beaten: care is checked like any impaired NPC's (bridge_care_tools.js), not waved through.
        if (isBeaten(npc) || unaware(global.bodyContactState(npc,player))) return 'check'
        if (refused[playerId+'/'+npcId] > now()) return ''
        if (entry.status === 'free') return 'free'
        if (entry.status === 'tools' && entry.careTool === tool) return 'approved'
        return ['allowed','unasked','tools'].indexOf(entry.status) >= 0 ? 'check' : ''
    }
    function careToolFeedback(player,npc,tool,status,text) {
        var playerId = String(player.uuid), npcId = String(npc.uuid)
        var entry = activeFocus(playerId,npcId)
        if (!entry || entry.npc !== npc) return false
        var s = sessions[playerId]
        if (status === 'low' && entry.careTool === tool) {
            entry.careTool = null
            releaseGoal(entry,'care_declined')
        }
        packet(player,{screen:s.screen,target:npcId,status:'tool_feedback',feedback:text})
        return true
    }
    function itemTapPermitted(playerId,npcId) {
        var entry = activeFocus(playerId,npcId)
        // A playful tap needs her awake and willing; never on someone beaten or out of it.
        if (!entry || (entry.status !== 'allowed' && entry.status !== 'free')) return false
        return !unaware(global.bodyContactState(entry.npc,sessions[String(playerId)].player))
    }
    function spongeContact(playerId,npcId,dragId) {
        var entry = activeFocus(playerId,npcId)
        if (!entry || ['allowed','free','unasked','beaten','tools'].indexOf(entry.status) < 0
                || (entry.status === 'beaten' && !isBeaten(entry.npc))) return false
        var time = Date.now()
        if (!entry.sponge || entry.sponge.drag !== dragId || time-entry.sponge.lastHit >= 12000)
            entry.sponge = {drag:dragId,scope:String(UUID.randomUUID())}
        entry.sponge.lastHit = time
        return true
    }
    global.restBeatenItemContact = beatenItemContact
    global.restSpongeContact = spongeContact
    global.restCareToolVisit = careToolVisit
    global.restCareToolFeedback = careToolFeedback
    global.restItemTapPermitted = itemTapPermitted
    global.bodyContactReject = reject
    global.bodyContactStopScope = stopScope
    global.bodyContactStop = stopTouch
    global.bodyContactSpeechActions = speechActions
    global.bodyContactSpongeSpeechActions = spongeSpeechActions
    function awaitingDecision(npc, player) {
        var s = sessions[player], entry = s && s.entries[npc]
        return !!entry && (entry.status === 'allowed' || entry.status === 'unasked')
    }
    global.restWithClothingWearPermission = withClothingWearPermission
    global.restClothingApprovalVisit = clothingApprovalVisit
    global.cchatPmxTouchAwaitingDecision = awaitingDecision
    PlayerEvents.loggedOut(function (e) {
        var key = String(e.player.uuid)
        if (sessions[key]) drop(sessions[key],'logout')
    })
    CreatureChatEvents.onScriptUnload(function () {
        live = false
        rematches = Object.create(null)
        rematchSpeech.clear()
        if (typeof CreatureChatEvents.releaseNpcSpeechOwner === 'function') CreatureChatEvents.releaseNpcSpeechOwner(owner)
        Body.unregisterServerContactGuard(owner)
        Body.unregisterServerHeldPoseGuard(owner)
        Body.unregister(owner)
        if (global.restBeatenItemContact === beatenItemContact) delete global.restBeatenItemContact
        if (global.restSpongeContact === spongeContact) delete global.restSpongeContact
        if (global.restCareToolVisit === careToolVisit) delete global.restCareToolVisit
        if (global.restCareToolFeedback === careToolFeedback) delete global.restCareToolFeedback
        if (global.restItemTapPermitted === itemTapPermitted) delete global.restItemTapPermitted
        if (global.bodyContactReject === reject) global.bodyContactReject = null
        if (global.bodyContactStopScope === stopScope) delete global.bodyContactStopScope
        if (global.bodyContactStop === stopTouch) delete global.bodyContactStop
        if (global.bodyContactSpongeSpeechActions === spongeSpeechActions) delete global.bodyContactSpongeSpeechActions
        if (global.bodyContactSpeechActions === speechActions) delete global.bodyContactSpeechActions
        if (global.restWithClothingWearPermission === withClothingWearPermission) delete global.restWithClothingWearPermission
        if (global.restClothingApprovalVisit === clothingApprovalVisit) delete global.restClothingApprovalVisit
        if (global.cchatPmxTouchAwaitingDecision === awaitingDecision) delete global.cchatPmxTouchAwaitingDecision
        Object.keys(sessions).forEach(function (key) {
            var s = sessions[key]
            packet(s.player,{screen:s.screen,status:'reset'})
            drop(s,'unload')
        })
    })
})()
