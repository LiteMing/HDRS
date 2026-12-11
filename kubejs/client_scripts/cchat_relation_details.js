// requires: creaturechat
// requires: ldlib
;(function () {
    var Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
    var Panel = Java.loadClass('com.owlmaddie.ui.InteractionScreen')
    var ModularUI = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.ModularUI')
    var GuiContainer = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.ModularUIGuiContainer')
    var IUIHolder = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.IUIHolder')
    var LabelWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.LabelWidget')
    var ButtonWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.ButtonWidget')
    var ImageWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.ImageWidget')
    var ColorRectTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.ColorRectTexture')
    var ResourceTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.ResourceTexture')
    var mc = Minecraft.getInstance()
    var active = null
    var paper = 0xFFF2E2C7 | 0, ink = 0xFF35291F | 0, muted = 0xFF6E5645 | 0

    function label(group, x, y, text, color) {
        var widget = new LabelWidget()
        widget.setClientSideWidget()
        widget.setSelfPosition(x, y)
        widget.setTextColor(color)
        widget.setText(text)
        group.addWidget(widget)
        return widget
    }

    function row(group, y, name) {
        var icon = new ImageWidget(14, y, 8, 8)
        icon.setClientSideWidget()
        group.addWidget(icon)
        label(group, 28, y, name, ink)
        return {icon: icon, value: label(group, 89, y, '—', ink), texture: ''}
    }

    // Situational values ride on the head slots after the three relation ones (server bridge_relation_display.js):
    // drunk_<n>.png and lucid_<tier>.png. They are read back here as words, never as relation metrics.
    var TIER_WORDS = {lucid: '微醺', hazy: '恍惚', unconscious: '昏沉'}
    function situation(view) {
        var drunk = 0, tier = ''
        ;(view.slots || []).slice(3).forEach(function (slot) {
            var d = /drunk_([1-5])\.png$/.exec(String(slot)), t = /lucid_(lucid|hazy|unconscious)\.png$/.exec(String(slot))
            if (d) drunk = Number(d[1])
            if (t) tier = t[1]
        })
        var parts = []
        if (drunk) parts.push('醉意 ' + drunk + ' / 5')
        if (tier) parts.push(TIER_WORDS[tier])
        return {text: parts.join(' · '), texture: tier ? 'rest:textures/gui/relations/lucid_' + tier + '.png' :
            drunk ? 'rest:textures/gui/relations/drunk_' + drunk + '.png' : ''}
    }
    function relationJson(id) {
        var raw = CreatureChatClient.getRelationDisplayJson(id)
        return raw == null ? '' : String(raw)
    }

    function readView(raw) {
        try { return raw ? JSON.parse(raw) || {} : {} } catch (bad) { return {} }
    }

    function update(details, raw, view, currentSituation) {
        details.raw = raw
        var metrics = view.metrics || {}
        var tags = view.tags || []
        var grade = '—'
        for (var i = 0; i < tags.length; i++) {
            var match = /^rest:friendship\/(-?[0-3])$/.exec(tags[i])
            if (match) { grade = match[1]; break }
        }
        details.grade.setText(grade)
        var affection = metrics['rest:affection'], trust = metrics['rest:trust'], mood = metrics['rest:mood']
        var moodLabel = mood > 0 ? '+' + mood + ' · 放松' : mood < 0 ? mood + ' · 戒备' : '0 · 平常'
        var values = [affection == null ? '—' : affection + ' / 100',
            trust == null ? '—' : trust + ' / 100', mood == null ? '—' : moodLabel]
        details.rows.forEach(function (item, index) {
            item.value.setText(values[index])
            var texture = view.slots && view.slots[index] || ''
            if (texture !== item.texture) {
                item.texture = texture
                if (texture) item.icon.setImage(new ResourceTexture(String(texture)))
            }
            item.icon.setVisible(!!texture)
        })
        if (details.situation) {
            var extra = details.situation
            extra.value.setText(currentSituation.text)
            if (currentSituation.texture !== extra.texture) {
                extra.texture = currentSituation.texture
                if (extra.texture) extra.icon.setImage(new ResourceTexture(extra.texture))
            }
            extra.icon.setVisible(!!extra.texture)
        }
    }

    function openDetails(id, parent, raw, view, currentSituation) {
        var situated = !!currentSituation.text
        var ui = new ModularUI(206, situated ? 129 : 111, IUIHolder.EMPTY, mc.player)
        ui.background(new ColorRectTexture(paper))
        var main = ui.mainGroup
        label(main, 14, 13, '关系详情', ink)
        var back = new ButtonWidget(148, 8, 44, 18, function () { mc.setScreen(parent) })
        back.setClientSideWidget()
        back.setButtonTexture(new ColorRectTexture(0xFF6E5645 | 0))
        main.addWidget(back)
        label(main, 159, 13, '返回', 0xFFFFF3DE | 0)

        label(main, 14, 32, '友谊等级', muted)
        var grade = label(main, 89, 32, '—', ink)
        var rows = [row(main, 52, '好感'), row(main, 70, '信赖'), row(main, 88, '气氛')]
        var extraRow = situated ? row(main, 106, '状态') : null
        ui.initWidgets()

        var screen = new GuiContainer(ui, 0)
        var details = {npc: String(id), grade: grade, rows: rows, situation: extraRow, screen: screen, parent: parent}
        update(details, raw, view, currentSituation)
        mc.setScreen(screen)
        active = details
    }
    var button = CreatureChatClient.registerButtonPress('rest:relation_details', function (id) {
        var parent = mc.screen
        if (!mc.player || !(parent instanceof Panel) || !parent.targets(id)) return null
        var raw = relationJson(id), view = readView(raw)
        openDetails(id, parent, raw, view, situation(view))
        return null
    })
    if (!button.isSuccess()) throw Error(String(button.getMessage()))

    ClientEvents.tick(function () {
        if (!active) return
        if (mc.screen == null || !active.screen.equals(mc.screen) || !mc.player) { active = null; return }
        if (mc.player.tickCount % 10 !== 0) return
        var raw = relationJson(active.npc)
        if (raw === active.raw) return
        var view = readView(raw), currentSituation = situation(view)
        if (!!active.situation !== !!currentSituation.text) openDetails(active.npc, active.parent, raw, view, currentSituation)
        else update(active, raw, view, currentSituation)
    })
})()
