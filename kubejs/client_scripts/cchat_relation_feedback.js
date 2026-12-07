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

    function round(value) { return Math.round(value * 1000) / 1000 }
    function prune(now) { cards = cards.filter(function (card) { return now - card.updated < lifetimeMs }) }

    NetworkEvents.dataReceived('rest:relation_feedback',function (event) {
        var update
        try { update = JSON.parse(String(event.data.getString('json'))) }
        catch (badPacket) { return }
        if (!update || typeof update.npc !== 'string' || typeof update.name !== 'string'
                || !Array.isArray(update.changes) || update.changes.length !== 3
                || !update.changes.every(function (value) { return typeof value === 'number' && isFinite(value) })
                || typeof update.mood !== 'number' || !isFinite(update.mood)) return
        update.changes = update.changes.map(round)
        if (!update.changes.some(function (value) { return value !== 0 })) return

        var now = Date.now()
        prune(now)
        for (var i = 0; i < cards.length; i++) {
            var current = cards[i]
            if (current.npc !== update.npc || now - current.updated > mergeMs) continue
            current.changes = current.changes.map(function (value, index) { return round(value + update.changes[index]) })
            current.mood = update.mood
            current.updated = now
            if (!current.changes.some(function (value) { return value !== 0 })) cards.splice(i,1)
            return
        }
        cards.unshift({npc:update.npc,name:update.name.slice(0,64),changes:update.changes,
            mood:update.mood,opened:now,updated:now})
        if (cards.length > 3) cards.length = 3
    })
    ClientEvents.loggedOut(function () { cards = [] })

    function withAlpha(rgb, alpha) { return Math.round(alpha*255) << 24 | rgb }
    function drawSign(gui, x, y, positive, color, alpha) {
        var badge = withAlpha(positive ? 0x28503C : 0x62383A, alpha)
        var mark = withAlpha(color, alpha)
        gui.fill(x,y+1,x+9,y+8,badge)
        gui.fill(x+1,y,x+8,y+9,badge)
        gui.fill(x+2,y+4,x+7,y+5,mark)
        if (positive) gui.fill(x+4,y+2,x+5,y+7,mark)
    }
    function drawCard(gui, card, width, y, now, showValues) {
        var font = mc.font
        var appear = Math.min(1,(now-card.opened)/140)
        var alpha = Math.min(appear,(card.updated+lifetimeMs-now)/fadeMs)
        if (alpha < .08) return
        var mood = card.mood > 0 ? 3 : card.mood < 0 ? 4 : 2
        var contentWidth = 0, changes = []
        card.changes.forEach(function (delta, index) {
            if (delta === 0) return
            var positive = delta > 0
            var text = showValues ? String(positive ? '+'+delta : delta) : ''
            var size = 13+(showValues ? Number(font.width(text)) : 9)
            changes.push({text:text,width:size,texture:textures[index === 2 ? mood : index],
                positive:positive,color:positive ? 0xA3E3AA : 0xFF9A91})
            contentWidth += size+6
        })
        contentWidth -= 6
        var cardWidth = Math.min(width-16,Math.max(92,contentWidth+16))
        if (cardWidth < contentWidth+16) return
        var x = width-cardWidth-8+Math.floor((1-appear)*12)
        var name = String(font.plainSubstrByWidth(card.name,cardWidth-16)).trim()
        gui.fill(x,y,x+cardWidth,y+31,withAlpha(0x141E25,alpha*.93))
        gui.fill(x,y,x+cardWidth,y+1,withAlpha(0x718995,alpha*.75))
        if (name) gui.drawString(font,name,x+8,y+5,withAlpha(0xEEF4F6,alpha),false)

        var cursor = x+8
        // GuiGraphics tint applies to blits only. Restore it for subsequent HUD layers.
        gui.setColor(1,1,1,alpha)
        try {
            changes.forEach(function (change) {
                gui.blit(change.texture,cursor,y+16,10,10,0,0,8,8,8,8)
                cursor += change.width+6
            })
        } finally { gui.setColor(1,1,1,1) }
        cursor = x+8
        changes.forEach(function (change) {
            if (showValues) gui.drawString(font,change.text,cursor+13,y+17,withAlpha(change.color,alpha),false)
            else drawSign(gui,cursor+13,y+16,change.positive,change.color,alpha)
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
        for (var i = 0; i < cards.length && y+31 < height-18; i++, y += 35)
            drawCard(event.graphics,cards[i],width,y,now,showValues)
    })
})()
