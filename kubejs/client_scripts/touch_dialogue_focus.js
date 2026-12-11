// requires: mmdskin
// requires: creaturechat
;(function () {
    var Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
    var Modifiers = Java.loadClass('net.minecraft.client.gui.screens.Screen')
    var Screen = Java.loadClass('com.shiroha.mmdskin.ui.selector.BodyInteractionScreen')
    var Panel = Java.loadClass('com.owlmaddie.ui.InteractionScreen')
    var Body = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var UUID = Java.loadClass('java.util.UUID')
    var owner = 'rest:body_contact', mc = Minecraft.getInstance()
    var target = '', waitUntil = 0
    var reactions = {dismiss:'对方不屑一顾',ignore:'对方忽视了你的请求',disgust:'对方露出嫌恶的表情',
        caught:'对方露出嫌弃的表情',stopped:'对方不想让你摸下去了',cooldown:'对方刚表明了界限'}
    var requestText = '你谋求着身体接触对方'
    var allowedText = '对方默许了你的行为'
    var timeoutText = '请求超时，可以重试。'
    var Face = Java.loadClass('com.shiroha.mmdskin.api.DigitalHumanApi')
    function hint(text) { mc.gui.setOverlayMessage(Text.of(text),false) }
    function showReaction(id,reaction) {
        if (!reactions[reaction]) return
        hint(reactions[reaction])
        if ((reaction !== 'disgust' && reaction !== 'caught') || !mc.level) return
        for (var npc of mc.level.entitiesForRendering()) {
            if (String(npc.uuid) !== id) continue
            var applied = Face.setMoodOwned(npc,'skeptical',1,3,'rest:touch_refusal')
            console.log('[Body Contact] refusal face target='+id+' applied='+applied)
            return
        }
    }
    var screen = null, token = '', admitting = '', status = '', probe = null
    var pendingText = '', screenText = '', screenTextUntil = 0
    var heartbeat = 0, lastPlayer = null, lastTick = -1, attached = false
    function screenHint(text) {
        screenText = text
        screenTextUntil = Date.now()+2500
    }
    function send(op, attempt) {
        if (mc.player && token)
            mc.player.sendData(owner,{op:op,screen:token,target:target,attempt:attempt || ''})
    }
    function leaveScreen() {
        if (screen && mc.screen === screen) screen.onClose()
        screen = null
        probe = null
        screenText = ''
    }
    function close() {
        send('close')
        leaveScreen()
        token = ''; target = ''; status = ''; admitting = ''
    }
    function waitFor(id) {
        leaveScreen()
        target = id
        status = 'waiting'
        pendingText = ''
        waitUntil = Date.now()+15000
    }
    function begin(id) {
        close()
        token = String(UUID.randomUUID())
        heartbeat = 0
        waitFor(id)
    }
    function waitingFor(id) { return !!token && !screen && target === id }
    global.restBodyContactWaiting = waitingFor
    global.bodyContactOpening = function (id) {
        if (!mc.player || !mc.isWindowActive() || mc.screen !== null) return false
        if (id === admitting && target === id && token) {
            admitting = ''
            return true
        }
        // A second hotkey press while waiting cancels the pending entry.
        if (waitingFor(id)) close()
        else {
            begin(id)
            send(Modifiers.hasShiftDown() ? 'open_stealth' : 'open')
        }
        return false
    }
    var button = CreatureChatClient.registerButtonPress(owner,function (id) {
        if (!(mc.screen instanceof Panel) || !mc.screen.targets(id) || !mc.player || !mc.isWindowActive()) return null
        begin(String(id))
        mc.setScreen(null)
        return token
    })
    if (!button.isSuccess()) throw Error(String(button.getMessage()))
    function guard(hit) {
        if (!mc.player || mc.player !== lastPlayer || Math.abs(mc.player.tickCount-lastTick)>2) {
            Body.unregisterClientContactGuard(owner)
            attached = false
            return false
        }
        if (!screen || screen !== mc.screen || !mc.isWindowActive()) return false
        var id = String(hit)
        if (id !== target) {
            waitFor(id)
            send('target')
            return false
        }
        if (status === 'unasked' || status === 'blocked_probe' || status === 'tools' || status === 'beaten') {
            var attempt = String(screen.contactAttempt())
            if (!probe || probe.attempt !== attempt) {
                probe = {attempt:attempt,granted:false}
                send('probe',attempt)
            }
            return probe.granted
        }
        return status === 'allowed' || status === 'free'
    }
    ClientEvents.tick(function () {
        if (!mc.player) return
        lastPlayer = mc.player; lastTick = mc.player.tickCount
        if (!attached) { Body.registerClientContactGuard(owner,guard); attached = true }
        if (token && (mc.screen !== screen || !mc.isWindowActive())) close()
        if (mc.screen instanceof Screen && mc.screen !== screen) { mc.screen.onClose(); return }
        if (!token) return
        if (!screen && Date.now() >= waitUntil) { close(); hint(timeoutText); return }
        if (++heartbeat >= 10) {
            heartbeat = 0; send('keep')
            if (status === 'pending') hint(pendingText || requestText)
        }
    })
    NetworkEvents.dataReceived(owner,function (event) {
        var m = JSON.parse(String(event.data.getString('json')))
        if (!token || m.screen !== token || mc.screen !== screen) return
        if (m.status === 'reset' || !mc.isWindowActive()) { close(); return }
        if (m.target !== target) return
        if (!screen && Date.now() >= waitUntil) { close(); hint(timeoutText); return }
        if (m.status === 'tool_feedback') {
            if (screen && m.feedback) screenHint(m.feedback)
            return
        }
        if (m.status === 'probe') {
            if (status === 'unasked' && probe && probe.attempt === m.attempt) probe.granted = true
            return
        }
        if (m.status === 'pending' || m.status === 'review') {
            if (status !== m.status) {
                waitFor(target)
                status = m.status
                pendingText = m.feedback || ''
                if (status === 'pending') hint(pendingText || requestText)
            }
            return
        }
        if (['allowed','unasked','blocked_probe','free','beaten','tools'].indexOf(m.status) < 0) {
            close()
            if (m.status === 'denied') {
                if (m.feedback) hint(m.feedback)
                else showReaction(m.target,m.reaction)
            }
            else if (m.status === 'unavailable') hint(m.feedback || '请求暂时不可用。')
            else hint(m.feedback || '目标当前无法进入触摸模式')
            return
        }
        if (screen && status === m.status) return
        probe = null
        status = m.status
        if (!screen) {
            var opened
            admitting = target
            try { opened = Screen.open(UUID.fromString(target)) }
            finally { admitting = '' }
            if (!opened || !(mc.screen instanceof Screen) || String(mc.screen.focusEntityId()) !== target) {
                close(); hint('目标当前无法进入触摸模式'); return
            }
            screen = mc.screen
        }
        if (status === 'allowed') hint(allowedText)
        else if (status === 'tools' && m.feedback) {
            if (pendingText) hint('')
            screenHint(m.feedback)
        }
        else showReaction(target,m.reaction)
    })
    ClientEvents.paintScreen(function (event) {
        if (!screen || event.screen !== screen || !screenText || Date.now() >= screenTextUntil) return
        event.graphics.drawWordWrap(mc.font,Text.of(screenText),12,35,Math.min(280,screen.width-24),-1)
    })
    ClientEvents.loggedOut(function () {
        close()
        Body.unregisterClientContactGuard(owner)
        attached = false
        lastPlayer = null
    })
})()
