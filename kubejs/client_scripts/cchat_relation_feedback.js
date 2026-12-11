// requires: creaturechat
;(function () {
    var Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
    var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation')
    var Screen = Java.loadClass('net.minecraft.client.gui.screens.Screen')
    var BodyScreen = Platform.isLoaded('mmdskin') ? Java.loadClass('com.shiroha.mmdskin.ui.selector.BodyInteractionScreen') : null
    var mc = Minecraft.getInstance()
    var textures = ['affection_4', 'trust_4', 'mood_neutral', 'mood_relaxed', 'mood_wary'].map(function (name) {
        return new ResourceLocation('rest','textures/gui/relations/'+name+'.png')
    })
    var mergeMs = 450, lifetimeMs = 2600, fadeMs = 340
    var cards = []
    // Situational values (server body_contact_lucidity.js): optional extras [{id, delta, value}] beside the three
    // relation changes, drawn with the same icons, signs and Shift values. Unknown ids are ignored.
    var EXTRA_IDS = {'rest:drunk': true, 'rest:lucidity': true}
    var TIER_WORDS = {lucid: '清醒', hazy: '恍惚', unconscious: '昏沉'}
    var extraTextures = Object.create(null)
    function extraTexture(extra) {
        var name = extra.id === 'rest:drunk' ? 'drunk_' + Math.max(1, Math.min(5, Math.round(Number(extra.value) || extra.delta)))
            : 'lucid_' + (TIER_WORDS[extra.value] ? extra.value : extra.delta > 0 ? 'lucid' : 'hazy')
        return extraTextures[name] || (extraTextures[name] = new ResourceLocation('rest','textures/gui/relations/'+name+'.png'))
    }
    function readExtras(raw) {
        if (!Array.isArray(raw)) return []
        return raw.filter(function (extra) {
            return extra && EXTRA_IDS[extra.id] === true && typeof extra.delta === 'number' && isFinite(extra.delta) && extra.delta !== 0
        }).slice(0, 2).map(function (extra) { return {id: extra.id, delta: round(extra.delta), value: extra.value} })
    }
    function mergeExtras(into, more) {
        more.forEach(function (extra) {
            var same = into.filter(function (row) { return row.id === extra.id })[0]
            if (!same) into.push(extra)
            else { same.delta = round(same.delta + extra.delta); same.value = extra.value }
        })
        return into.filter(function (row) { return row.delta !== 0 })
    }

    function round(value) { return Math.round(value * 1000) / 1000 }
    function prune(now) { cards = cards.filter(function (card) { return now - card.updated < lifetimeMs }) }

    NetworkEvents.dataReceived('rest:relation_feedback',function (event) {
        var update
        try { update = JSON.parse(String(event.data.getString('json'))) }
        catch (badPacket) { return }
        if (!update || typeof update.npc !== 'string'
                || !Array.isArray(update.changes) || update.changes.length !== 3
                || !update.changes.every(function (value) { return typeof value === 'number' && isFinite(value) })
                || typeof update.mood !== 'number' || !isFinite(update.mood)) return
        update.changes = update.changes.map(round)
        update.extras = readExtras(update.extras)
        if (!update.changes.some(function (value) { return value !== 0 }) && !update.extras.length) return

        var now = Date.now()
        prune(now)
        for (var i = 0; i < cards.length; i++) {
            var current = cards[i]
            if (current.npc !== update.npc || now - current.updated > mergeMs) continue
            current.changes = current.changes.map(function (value, index) { return round(value + update.changes[index]) })
            current.extras = mergeExtras(current.extras || [], update.extras)
            current.mood = update.mood
            current.updated = now
            if (!current.changes.some(function (value) { return value !== 0 }) && !current.extras.length) cards.splice(i,1)
            return
        }
        cards.unshift({npc:update.npc,changes:update.changes,extras:update.extras,
            mood:update.mood,opened:now,updated:now})
        if (cards.length > 3) cards.length = 3
    })
    ClientEvents.loggedOut(function () { cards = [] })

    function withAlpha(rgb, alpha) { return Math.round(alpha*255) << 24 | rgb }
    function drawSign(gui, x, y, positive, color) {
        gui.fill(x,y+2,x+5,y+3,color)
        if (positive) gui.fill(x+2,y,x+3,y+5,color)
    }
    function drawIcons(event, card, width, y, now, showValues) {
        var gui = event.graphics
        var appear = Math.min(1,(now-card.opened)/140)
        var alpha = Math.min(appear,(card.updated+lifetimeMs-now)/fadeMs)
        if (alpha < .08) return
        var mood = card.mood > 0 ? 3 : card.mood < 0 ? 4 : 2
        var contentWidth = 0, changes = []
        card.changes.forEach(function (delta, index) {
            if (delta === 0) return
            var positive = delta > 0
            var text = showValues ? String(positive ? '+'+delta : delta) : ''
            var size = 14+(showValues ? Number(mc.font.width(text)) : 5)
            changes.push({text:text,width:size,texture:textures[index === 2 ? mood : index],
                positive:positive,color:positive ? 0xA3E3AA : 0xFF9A91})
            contentWidth += size+6
        })
        ;(card.extras || []).forEach(function (extra) {
            // Drunk: more is not "good", so it reads amber; lucidity: green when she comes round, red when she slips.
            var rising = extra.delta > 0, lucid = extra.id === 'rest:lucidity'
            var label = lucid ? TIER_WORDS[extra.value] || '清醒' : '醉意'
            var text = showValues ? label + ' ' + (rising ? '+' : '') + extra.delta : ''
            var size = 14+(showValues ? Number(mc.font.width(text)) : 5)
            changes.push({text:text,width:size,texture:extraTexture(extra),positive:rising,
                color:lucid ? (rising ? 0xA3E3AA : 0xFF9A91) : 0xF2C27A})
            contentWidth += size+6
        })
        contentWidth -= 6
        if (contentWidth > width-16) return
        var x = width-contentWidth-8+Math.floor((1-appear)*6)
        var cursor = x
        // GuiGraphics tint applies to blits only. Restore it for subsequent HUD layers.
        gui.setColor(1,1,1,alpha)
        try {
            changes.forEach(function (change) {
                gui.blit(change.texture,cursor,y,12,12,0,0,8,8,8,8)
                cursor += change.width+6
            })
        } finally { gui.setColor(1,1,1,1) }
        cursor = x
        changes.forEach(function (change) {
            var color = withAlpha(change.color,alpha)
            if (showValues) event.text(Text.of(change.text),cursor+14,y+2,color,true)
            else drawSign(gui,cursor+14,y+3,change.positive,color)
            cursor += change.width+6
        })
    }

    ClientEvents.paintScreen(function (event) {
        if (!cards.length || !mc.player || !mc.level || mc.options.hideGui) return
        var now = Date.now()
        prune(now)
        var width = Number(event.width), height = Number(event.height)
        var y = Math.max(36,Math.floor(height*.17))
        var showValues = mc.player.isShiftKeyDown()
            || (BodyScreen && event.screen instanceof BodyScreen && Screen.hasShiftDown())
        for (var i = 0; i < cards.length && y+12 < height-18; i++, y += 17)
            drawIcons(event,cards[i],width,y,now,showValues)
    })
})()
