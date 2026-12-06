// requires: creaturechat
;(function () {
    var log = (typeof console !== 'undefined' && console) ? console : {
        warn: function () {}, error: function () {}
    }
    var Minecraft, GLFW, ModularUI, ModularUIGuiContainer, IUIHolder, WidgetGroup, ScrollGroup
    var LabelWidget, TextBoxWidget, ButtonWidget, ColorRectTexture, ColorBorderTexture, GuiTextureGroup, TextTexture, ArrayList
    var ready = false, loadFailed = false
    var screen = null, scroll = null, renderedTab = 0, tab = 0, offsets = [0, 0, 0, 0]
    var snapshot = null, snapshotAge = 0, pendingAction = null, pendingRebuild = false, pendingClose = false
    var wasDown = false, clockLabels = [], width = 0, height = 0
    var frame = 0xF4161923, border = 0xFFA98B57, gold = 0xFFD4B06A
    var ink = 0xFF121622, cardFill = 0xFF1E2434, cardBorder = 0xFF333D54
    var paper = 0xFFE9E3D6, soft = 0xFFC0C5D2
    var styles = {
        care: {color: 0xFFD4A857, label: '§6[照料]'},
        playful: {color: 0xFFD66A7A, label: '§c[逗弄]'},
        social: {color: 0xFF56B6A4, label: '§3[社交]'}
    }

    function initLDLib() {
        if (ready || loadFailed) return ready
        try {
            Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
            GLFW = Java.loadClass('org.lwjgl.glfw.GLFW')
            ModularUI = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.ModularUI')
            ModularUIGuiContainer = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.ModularUIGuiContainer')
            IUIHolder = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.IUIHolder')
            WidgetGroup = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.WidgetGroup')
            ScrollGroup = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.DraggableScrollableWidgetGroup')
            LabelWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.LabelWidget')
            TextBoxWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.TextBoxWidget')
            ButtonWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.ButtonWidget')
            ColorRectTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.ColorRectTexture')
            ColorBorderTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.ColorBorderTexture')
            GuiTextureGroup = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.GuiTextureGroup')
            TextTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.TextTexture')
            ArrayList = Java.loadClass('java.util.ArrayList')
            ready = true
        } catch (error) {
            loadFailed = true
            log.error('[CChat Wishes] 手账组件加载失败：' + error)
        }
        return ready
    }
    function argb(value) {
        var unsigned = value >>> 0
        return unsigned > 0x7FFFFFFF ? unsigned - 0x100000000 : unsigned
    }
    function rect(color) { return new ColorRectTexture(argb(color)) }
    function surface(fill, edge) {
        return new GuiTextureGroup([rect(fill), new ColorBorderTexture(1, argb(edge))])
    }
    function block(parent, x, y, w, h, texture) {
        var group = new WidgetGroup(x, y, w, h)
        group.setClientSideWidget()
        group.setBackground(texture)
        parent.addWidget(group)
        return group
    }
    function textWidth(text) { return Number(Minecraft.getInstance().font.width(String(text))) }
    function fit(text, limit) {
        if (textWidth(text) <= limit) return text
        var font = Minecraft.getInstance().font
        return String(font.plainSubstrByWidth(text, Math.max(1, limit - textWidth('…')))) + '…'
    }
    function label(parent, x, y, text, color) {
        var widget = new LabelWidget()
        widget.setClientSideWidget()
        widget.setSelfPosition(x, y)
        widget.setTextColor(argb(color || paper))
        widget.setDropShadow(false)
        widget.setText(String(text).replace(/%/g, '%%'))
        parent.addWidget(widget)
        return widget
    }
    function rightLabel(parent, x, y, text, color) {
        return label(parent, x - textWidth(text), y, text, color)
    }
    function textBox(x, y, w, text, color) {
        var lines = new ArrayList()
        String(text).split(/\r?\n/).forEach(function (line) { lines.add(line.replace(/%/g, '%%')) })
        var widget = new TextBoxWidget()
        widget.setClientSideWidget()
        widget.setSelfPosition(x, y)
        widget.setSize(w, 0)
        widget.setFontColor(argb(color || soft))
        widget.setSpace(3)
        widget.setContent(lines)
        return widget
    }
    function button(parent, x, y, w, h, text, callback, tone) {
        var primary = tone === 'gold', selected = tone === 'selected'
        var fill = primary ? 0xFF523D25 : selected ? 0xFF353044 : 0xFF262C3E
        var line = primary ? border : selected ? 0xFF594754 : 0xFF3C465D
        var color = primary || selected ? 0xFFF2D396 : paper
        var widget = new ButtonWidget(x, y, w, h, callback)
        widget.setClientSideWidget()
        widget.setButtonTexture(new GuiTextureGroup([
            surface(fill, line), new TextTexture(text, argb(color)).setDropShadow(false)
        ]))
        widget.setHoverTexture(new GuiTextureGroup([
            surface(primary ? 0xFF695033 : 0xFF373E51, gold), new TextTexture(text, argb(color)).setDropShadow(false)
        ]))
        parent.addWidget(widget)
    }
    function pill(parent, right, y, text, fill, edge) {
        var w = textWidth(text) + 12
        var badge = block(parent, right - w, y, w, 15, surface(fill, edge))
        label(badge, 6, 4, text)
        return right - w
    }
    function progress(parent, x, y, w, current, max, accent) {
        block(parent, x, y, w, 4, rect(ink))
        var filled = max > 0 ? Math.floor(w * Math.min(1, Math.max(0, current / max))) : 0
        if (filled > 0) block(parent, x, y, filled, 4, rect(accent))
    }
    function card(parent, y, w, h, accent) {
        var row = block(parent, 4, y, w, h, surface(cardFill, cardBorder))
        if (accent) block(row, 1, 1, 3, h - 2, rect(accent))
        return row
    }
    function empty(parent, w, title, detail) {
        var row = card(parent, 8, w, 52, gold)
        label(row, 12, 10, title, gold)
        row.addWidget(textBox(12, 25, w - 24, detail))
    }
    function seconds(ticks) { return Math.max(0, Math.ceil(ticks / 20)) }
    function remaining(deadline) { return seconds(deadline - snapshot.serverTick - snapshotAge) }
    function drawWait() {
        var wait = remaining(snapshot.nextDrawTick)
        return wait ? '下次灵感浮现：' + Math.floor(wait / 60) + ' 分 ' + ('0' + wait % 60).slice(-2) + ' 秒'
            : '灵感已就绪，可抽取新心愿'
    }
    function clockLabel(parent, x, y, read, finishAtZero) {
        var value = read()
        clockLabels.push({widget: label(parent, x, y, value.text, soft), read: read,
            value: value.text, rebuildAtZero: finishAtZero})
    }
    function queue(action, id) {
        if (pendingAction) return
        pendingAction = {action: action}
        if (id) pendingAction.id = id
    }
    function renderExploration(parent, w, active) {
        var y = 4
        if (!active.length) {
            empty(parent, w, '这一页暂时留白', '新的探索心愿会随灵感浮现。')
            y = 68
        }
        active.forEach(function (wish) {
            var style = styles[wish.style] || styles.social
            var description = textBox(12, 25, w - 24, wish.description)
            var h = 54 + description.getSize().height
            var row = card(parent, y, w, h, style.color)
            var points = '§e+' + wish.points + ' 点'
            var tagX = w - 10 - textWidth(points) - textWidth(style.label) - 10
            label(row, 12, 9, fit('§f§l' + wish.title, tagX - 18))
            label(row, tagX, 9, style.label)
            rightLabel(row, w - 10, 9, points)
            row.addWidget(description)
            progress(row, 12, h - 22, w - 24, wish.progress, wish.amount, style.color)
            label(row, 12, h - 13, '进度 ' + wish.progress + '/' + wish.amount, soft)
            clockLabel(row, w - 100, h - 13, function () {
                var left = remaining(wish.expiresAt)
                return {text: '剩余 ' + Math.ceil(left / 60) + ' 分钟', done: !left}
            }, true)
            y += h + 6
        })
        if (active.length < snapshot.maxActive && !remaining(snapshot.nextDrawTick))
            button(parent, w - 76, y + 4, 80, 18, '抽取心愿', function () { queue('draw') }, 'gold')
    }
    function signed(value) { return (value >= 0 ? '+' : '') + value }
    function rewardSummary(reward) {
        var labels = {'rest:affection': '好感', 'rest:trust': '信赖', 'rest:mood': '气氛'}
        var parts = []
        if (reward.points) parts.push('积分 ' + signed(reward.points))
        Object.keys(reward.metrics).forEach(function (id) {
            parts.push((labels[id] || id) + ' ' + signed(reward.metrics[id]))
        })
        reward.items.forEach(function (item) { parts.push(item.id + ' ×' + item.count) })
        reward.effects.forEach(function (effect) { parts.push(effect.id + ' ' + seconds(effect.durationTicks) + 's') })
        if (reward.relationTags.length) parts.push('关系标记')
        if (reward.refreshPlayerWishes) parts.push('新探索心愿')
        if (reward.storyTrigger) parts.push('剧情事件')
        return parts.join(' | ')
    }
    function renderNpcWishes(parent, w, entries) {
        if (!entries.length) {
            empty(parent, w, '附近暂时没有角色心愿', '走近一位角色后，可刷新这页看看。')
            return
        }
        var y = 4
        entries.forEach(function (entry) {
            label(parent, 10, y + 4, fit('§l' + entry.npcName, w - 64))
            pill(parent, w + 4, y, entry.distance + ' m', 0xFF233039, 0xFF405B5B)
            y += 20
            ;[entry.globalWish, entry.targetedWish].forEach(function (wish) {
                if (!wish) return
                var targeted = wish.scope === 'targeted'
                var detail = textBox(12, 23, w - 24, wish.perception)
                var summary = rewardSummary(wish.reward)
                var line = summary ? textBox(12, 27 + detail.getSize().height, w - 24, summary, 0xFFDBC094) : null
                var h = 33 + detail.getSize().height + (line ? line.getSize().height : 0)
                var row = card(parent, y, w, h, targeted ? 0xFFD9829C : 0xFFE0A952)
                var badge = targeted ? '§d[专属心愿]' : '§6[当下心愿]'
                var tease = wish.teased ? '§d[已逗弄 · 额外+' + wish.contrastBonusPoints + '点]' : ''
                var titleX = 20 + textWidth(badge), titleSpace = w - titleX - textWidth(tease) - 18
                label(row, 12, 8, badge)
                if (wish.title && titleSpace >= 28) label(row, titleX, 8, fit('§l' + wish.title, titleSpace))
                if (tease) rightLabel(row, w - 10, 8, tease)
                row.addWidget(detail)
                if (line) row.addWidget(line)
                y += h + 5
            })
            y += 6
        })
    }
    function renderMilestones(parent, w, active) {
        var y = 6, max = snapshot.milestones.reduce(function (value, entry) {
            return Math.max(value, entry.requiredTotalPoints)
        }, 0)
        if (max) {
            label(parent, 8, y, '§l累计里程碑', gold)
            rightLabel(parent, w + 1, y, snapshot.totalPointsEarned + ' / ' + max + ' 点', soft)
            progress(parent, 8, y + 15, w - 8, snapshot.totalPointsEarned, max, gold)
            y += 25
            snapshot.milestones.forEach(function (entry) {
                var row = card(parent, y, w, 19, entry.unlocked ? 0xFF78A08A : 0)
                label(row, 10, 5, entry.label + ' §7· ' + entry.requiredTotalPoints + ' 点')
                rightLabel(row, w - 9, 5, entry.unlocked ? '§a[已达成]' : '§7[差 ' + entry.remainingPoints + ' 点]')
                y += 21
            })
        }
        y += 10
        label(parent, 8, y, '§l心愿积分兑换', gold)
        y += 16
        snapshot.redemptions.forEach(function (entry) {
            var cooldown = Math.max(0, entry.cooldownRemainingSeconds - Math.floor(snapshotAge / 20))
            var full = entry.requiresWishSlot && active.length >= snapshot.maxActive
            var unavailable = cooldown ? '冷却 ' + cooldown + 's' : !entry.affordable ? '积分不足' : full ? '心愿已满' : ''
            var description = textBox(12, 26, w - 108, entry.description)
            var h = Math.max(46, 32 + description.getSize().height)
            var row = card(parent, y, w, h, 0xFFA98B57)
            label(row, 12, 9, fit('§l' + entry.title, w - 115))
            pill(row, w - 94, 5, '§e' + entry.cost + ' 点', 0xFF3F3123, 0xFF695236)
            if (unavailable) {
                var muted = block(row, w - 82, Math.floor((h - 18) / 2), 72, 18, surface(0xFF222738, 0xFF343C50))
                if (cooldown) clockLabel(muted, 8, 5, function () {
                    var left = Math.max(0, entry.cooldownRemainingSeconds - Math.floor(snapshotAge / 20))
                    return {text: '冷却 ' + left + 's', done: !left}
                }, true)
                else label(muted, Math.floor((72 - textWidth(unavailable)) / 2), 5, unavailable, soft)
            } else button(row, w - 82, Math.floor((h - 18) / 2), 72, 18, '兑换', function () {
                queue('redeem', entry.id)
            }, 'gold')
            row.addWidget(description)
            y += h + 6
        })
    }
    function renderMemories(parent, w, memories) {
        if (!memories.length) {
            empty(parent, w, '还没有写下的回忆', '完成心愿或使用积分后，这里会留下记录。')
            return
        }
        var tags = {player_completed: '§6[探索]', npc_completed: '§b[角色]',
            redeemed: '§e[兑换]', spent: '§e[兑换]', milestone: '§a[里程碑]'}
        var y = 4
        memories.slice().reverse().forEach(function (entry) {
            var row = card(parent, y, w, 22)
            var points = (entry.points < 0 ? '§7' : '§e') + signed(entry.points)
            label(row, 8, 7, tags[entry.type] || '§7[心愿]')
            label(row, 69, 7, fit(entry.title, w - 83 - textWidth(points)))
            rightLabel(row, w - 8, 7, points)
            y += 25
        })
    }
    function rememberScroll() {
        if (scroll) offsets[renderedTab] = scroll.getScrollYOffset()
    }
    function buildScreen(mc) {
        try {
            rememberScroll()
            clockLabels = []
            width = Math.min(392, mc.getWindow().getGuiScaledWidth() - 12)
            height = Math.min(244, mc.getWindow().getGuiScaledHeight() - 12)
            var ui = new ModularUI(width, height, IUIHolder.EMPTY, mc.player)
            ui.background(surface(frame, border))
            var main = ui.mainGroup
            var header = block(main, 1, 2, width - 2, 38, rect(0xFF1C2130))
            block(main, 1, 1, width - 2, 2, rect(gold))
            label(header, 11, 9, '§6§l心愿手账')
            label(header, 11, 23, fit('§7日常心愿 · 角色挂念 · 满足里程碑', width - 24))
            button(header, width - 29, 7, 18, 16, '×', function () { pendingClose = true })
            button(header, width - 72, 7, 38, 16, '刷新', function () { queue('sync') })
            var points = snapshot ? snapshot.points : '--', total = snapshot ? snapshot.totalPointsEarned : '--'
            var right = pill(header, width - 78, 7, '§b累计 ' + total + ' 点', 0xFF23363A, 0xFF405C5E)
            pill(header, right - 5, 7, '§e可用 ' + points + ' 点', 0xFF3F3123, 0xFF695236)

            var active = snapshot ? snapshot.active.filter(function (wish) { return remaining(wish.expiresAt) > 0 }) : []
            var npcs = snapshot ? snapshot.nearbyNpcWishes : [], memories = snapshot ? snapshot.memories : []
            var npcCount = npcs.reduce(function (count, entry) {
                return count + Number(!!entry.globalWish) + Number(!!entry.targetedWish)
            }, 0)
            var tabs = ['探索心愿 (' + active.length + ')', '角色心愿 (' + npcCount + ')',
                '里程碑与兑换', '心愿回忆 (' + memories.length + ')']
            tabs.forEach(function (name, index) {
                var x = 7 + Math.floor(index * (width - 14) / 4)
                var w = Math.floor((index + 1) * (width - 14) / 4) + 7 - x - 3
                button(main, x, 44, w, 20, fit(name, w - 3), function () {
                    tab = index
                    pendingRebuild = true
                }, index === tab ? 'selected' : '')
                if (index === tab) block(main, x + 2, 62, w - 4, 2, rect(gold))
            })
            scroll = new ScrollGroup(6, 68, width - 12, Math.max(1, height - 92))
            scroll.setClientSideWidget()
            scroll.setBackground(rect(0x50121622))
            scroll.setScrollable(true)
            scroll.setDraggable(false)
            scroll.setYScrollBarWidth(4)
            scroll.setYBarStyle(rect(0xFF161A27), rect(0xFF8A734D))
            var cardWidth = width - 28
            if (!snapshot) empty(scroll, cardWidth, '正在翻开心愿手账', '等待服务端同步。')
            else if (tab === 0) renderExploration(scroll, cardWidth, active)
            else if (tab === 1) renderNpcWishes(scroll, cardWidth, npcs)
            else if (tab === 2) renderMilestones(scroll, cardWidth, active)
            else renderMemories(scroll, cardWidth, memories)
            renderedTab = tab
            scroll.computeMax()
            scroll.setScrollYOffset(Math.min(offsets[tab], Math.max(0, scroll.getWidgetBottomHeight() - scroll.getSize().height)))
            main.addWidget(scroll)

            var footer = block(main, 1, height - 22, width - 2, 20, rect(0xFF131620))
            block(footer, 0, 0, width - 2, 1, rect(0xFF2B3245))
            if (snapshot) clockLabel(footer, 10, 7, function () {
                return {text: active.length >= snapshot.maxActive ? '探索心愿已满' : drawWait(),
                    done: active.length < snapshot.maxActive && !remaining(snapshot.nextDrawTick)}
            }, true)
            rightLabel(footer, width - 13, 7, width < 320 ? '[ 开关  |  ESC 关闭' : '快捷键 [ 开关  |  ESC 关闭', soft)

            ui.initWidgets()
            screen = new ModularUIGuiContainer(ui, 0)
            mc.setScreen(screen)
        } catch (error) {
            screen = null
            scroll = null
            log.error('[CChat Wishes] 打开心愿手账失败：' + error)
        }
    }
    function bindingDown(mc, key) {
        if (!key || !mc.isWindowActive()) return false
        try {
            var binding = typeof key.getKey === 'function' ? key.getKey() : key.key
            var code = binding ? Number(binding.getValue()) : -1
            if (code < 0) return false
            var type = String(binding.getType().name()), window = mc.getWindow().getWindow()
            if (type === 'KEYSYM') return GLFW.glfwGetKey(window, code) === GLFW.GLFW_PRESS
            if (type === 'MOUSE') return GLFW.glfwGetMouseButton(window, code) === GLFW.GLFW_PRESS
        } catch (ignored) {}
        return typeof key.isDown === 'function' ? key.isDown() : false
    }
    function updateClocks() {
        clockLabels.forEach(function (entry) {
            var value = entry.read()
            if (entry.value === value.text) return
            entry.value = value.text
            entry.widget.setText(value.text)
            if (value.done && entry.rebuildAtZero) pendingRebuild = true
        })
    }
    NetworkEvents.dataReceived('cchat:wishes_sync', function (event) {
        if (!Client.player) return
        try {
            snapshot = JSON.parse(String(event.getData().getString('json')))
            snapshotAge = 0
            if (screen) pendingRebuild = true
        } catch (error) { log.warn('[CChat Wishes] 心愿同步读取失败：' + error) }
    })
    ClientEvents.tick(function () {
        if (!Client.player) {
            screen = null
            scroll = null
            snapshot = null
            snapshotAge = 0
            tab = 0
            offsets = [0, 0, 0, 0]
            clockLabels = []
            pendingAction = null
            pendingRebuild = pendingClose = wasDown = false
            return
        }
        if (!global.cchatWishesKey || !initLDLib()) return
        var mc = Minecraft.getInstance(), key = global.cchatWishesKey
        var open = screen && mc.screen && mc.screen.equals(screen)
        if (screen && !open) {
            rememberScroll()
            screen = null
            scroll = null
            clockLabels = []
            pendingRebuild = pendingClose = false
        }
        var clicked = key.consumeClick(), down = bindingDown(mc, key)
        // A conflicting mapping or an open screen can consume the Forge click.
        var boundPress = down && !wasDown && key.isConflictContextAndModifierActive()
        wasDown = down
        if (open && (clicked || boundPress || pendingClose)) {
            rememberScroll()
            mc.setScreen(null)
            screen = scroll = null
            clockLabels = []
            pendingRebuild = pendingClose = false
        } else if ((clicked || boundPress) && !mc.screen) {
            buildScreen(mc)
            queue('sync')
        } else if (open && (pendingRebuild || width !== Math.min(392, mc.getWindow().getGuiScaledWidth() - 12) ||
                height !== Math.min(244, mc.getWindow().getGuiScaledHeight() - 12))) {
            pendingRebuild = false
            buildScreen(mc)
        }
        if (pendingAction) {
            var action = pendingAction
            pendingAction = null
            try { Client.player.sendData('cchat:wishes_action', action) }
            catch (error) { log.warn('[CChat Wishes] 心愿请求发送失败：' + error) }
        }
        if (snapshot && ++snapshotAge % 20 === 0 && screen) updateClocks()
    })
})()
