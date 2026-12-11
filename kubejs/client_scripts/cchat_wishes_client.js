// requires: creaturechat
;(function () {
    var PANEL_W = 408, PANEL_H = 252, CARD_W = 364, CARD_H = 52
    var ink = 0xFF3A1F16, sepia = 0xFF6B4C35, vermilion = 0xFFA83228, bronze = 0xFF8F5A18
    var jade = 0xFF2F6B48, ivory = 0xFFFFF6E0, footerInk = 0xFF7A5B42
    var textureRoot = 'cchat_wishes:textures/gui/'
    var log = typeof console !== 'undefined' ? console : {warn: function () {}, error: function () {}}
    var Minecraft, GLFW, I18n, ResourceLocation, KeyPrompt, ModularUI, ModularUIGuiContainer, IUIHolder, WidgetGroup, ScrollGroup
    var LabelWidget, ButtonWidget, ColorRectTexture, TextTexture, ResourceTexture, ResourceBorderTexture, ImageWidget, GuiTextureGroup
    var ready = false, loadFailed = false, screen = null, scroll = null
    // offsets: scroll per view: 0 my wishes, 1 companions, 2-4 the shop's sub-pages (common, upgrades, milestones).
    var renderedView = 0, tab = 0, shopPage = 0, offsets = [0, 0, 0, 0, 0], selectedNpc = ''
    // Where each unlock pool (cchat_wishes.json unlock_pools) is discovered, as cchat_wish_runtime.js rolls it.
    var poolSources = {danmaku: '弹幕对战结束或使用符卡时', bond_affection: '与伙伴好感达到 40 后相处时',
        bond_trust: '与伙伴信赖达到 30 后相处时', bond_mood: '伙伴心情很好时相处', mobility_walk: '步行远行或探索新地点时',
        mobility_flight: '能飞行时'}
    var snapshot = null, snapshotAge = 0, rebuildAt = Infinity, toast = '', toastTicks = 0
    var pendingAction = null, pendingRebuild = false, pendingClose = false, pendingOpen = false, wasDown = false
    var initialSynced = false, promptCacheKey = '', promptCache = null, promptGroup = 'cchat_wishes'
    var categories = {food: '食味', travel: '漫游', home: '居家', craft: '手作', leisure: '闲趣', social: '邻里', bond: '羁绊'}

    function optionalClass(name) {
        try { return Java.loadClass(name) }
        catch (ignored) { return null }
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
            ButtonWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.ButtonWidget')
            ColorRectTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.ColorRectTexture')
            TextTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.TextTexture')
            ResourceTexture = optionalClass('com.lowdragmc.lowdraglib.gui.texture.ResourceTexture')
            ResourceBorderTexture = optionalClass('com.lowdragmc.lowdraglib.gui.texture.ResourceBorderTexture')
            ImageWidget = optionalClass('com.lowdragmc.lowdraglib.gui.widget.ImageWidget')
            GuiTextureGroup = optionalClass('com.lowdragmc.lowdraglib.gui.texture.GuiTextureGroup')
            ResourceLocation = optionalClass('net.minecraft.resources.ResourceLocation')
            KeyPrompt = optionalClass('com.mafuyu404.smartkeyprompts.init.KeyPrompt')
            I18n = optionalClass('net.minecraft.client.resources.language.I18n')
            ready = true
        } catch (error) {
            loadFailed = true
            log.error('[CChat Wishes] 手账组件加载失败：' + error)
        }
        return ready
    }
    function local(key, fallback, args) {
        var values = args ? args.map(function (value) { return String(value) }) : []
        try {
            if (I18n && I18n.exists(key)) return String(I18n.get(key, values))
        } catch (ignored) {}
        if (!args) return fallback
        var index = 0
        return fallback.replace(/%s/g, function () { return values[index++] })
    }
    function t(key, fallback, args) { return local('cchat_wishes.ui.' + key, fallback, args) }
    function wishText(wish, description) {
        var fallback = description ? (wish.description || wish.perception) : wish.title
        var key = wish.id.replace(/^rest:/, 'cchat_wishes.')
        return local(key + (description ? '.description' : ''), fallback || '')
    }
    function argb(value) { return value | 0 }
    function rect(color) { return new ColorRectTexture(argb(color)) }
    function illustration(name, fallback) {
        if (!ResourceTexture) return rect(fallback)
        if (ResourceLocation) {
            return new ResourceTexture(new ResourceLocation('cchat_wishes', 'textures/gui/' + name + '.png'), 0, 0, 1, 1)
        }
        return new ResourceTexture(String(textureRoot + name + '.png'))
    }
    function nineSlice(name, w, h, bw, bh, fallback) {
        return ResourceBorderTexture ? new ResourceBorderTexture(String(textureRoot + name + '.png'), w, h, bw, bh) : rect(fallback)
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
    function label(parent, x, y, text, color, shadow) {
        var widget = new LabelWidget()
        widget.setClientSideWidget()
        widget.setSelfPosition(x, y)
        widget.setTextColor(argb(color))
        widget.setDropShadow(shadow === true)
        widget.setText(String(text).replace(/%/g, '%%'))
        parent.addWidget(widget)
        return widget
    }
    function rightLabel(parent, x, y, text, color) {
        return label(parent, x - textWidth(text), y, text, color)
    }
    function tooltip(widget, text) {
        try { widget.setHoverTooltips(text) } catch (ignored) {}
    }
    function detail(parent, x, y, text, width) {
        var line = fit(text, width), widget = label(parent, x, y, line, sepia)
        if (line !== text) tooltip(widget, text)
    }
    function plateTexture(name) {
        var fallbacks = {tab_active: 0xFF8C3028, tab_idle: 0xFFF0D7A6, btn_primary: 0xFF8C3028,
            btn_primary_hover: 0xFFA13B31, btn_gold: 0xFF88602A, btn_gold_hover: 0xFF9B702F, btn_muted: 0xFFDDCAA8}
        return nineSlice(name, 64, 24, name === 'tab_idle' ? 8 : 9, 6, fallbacks[name])
    }
    function plate(parent, x, y, w, h, text, name, hover, activate, textColor) {
        var dark = name !== 'tab_idle' && name !== 'btn_muted'
        var color = textColor || (dark ? ivory : ink)
        var caption = fit(text, w - 8), base = plateTexture(name)
        if (!activate) {
            var group = block(parent, x, y, w, h, base)
            label(group, Math.floor((w - textWidth(caption)) / 2), Math.floor((h - 8) / 2), caption, color, dark)
            if (caption !== text) tooltip(group, text)
            return group
        }
        var widget = new ButtonWidget(x, y, w, h, activate)
        widget.setClientSideWidget()
        var hoverTexture = hover ? plateTexture(hover) : base
        if (GuiTextureGroup) {
            widget.setButtonTexture(new GuiTextureGroup([base, new TextTexture(caption, argb(color)).setDropShadow(dark)]))
            widget.setHoverTexture(new GuiTextureGroup([hoverTexture, new TextTexture(caption, argb(color)).setDropShadow(dark)]))
            parent.addWidget(widget)
        } else {
            widget.setButtonTexture(base)
            widget.setHoverTexture(hoverTexture)
            parent.addWidget(widget)
            label(parent, x + Math.floor((w - textWidth(caption)) / 2), y + Math.floor((h - 8) / 2), caption, color, dark)
        }
        if (caption !== text) tooltip(widget, text)
        return widget
    }
    function progress(parent, x, y, w, current, max) {
        var fill = max > 0 ? Math.floor(w * Math.min(1, Math.max(0, current / max))) : 0
        block(parent, x, y, w, 7, nineSlice('progress_track', 32, 6, 2, 2, 0xFFD8BC87))
        if (fill > 0) block(parent, x, y, fill, 7, nineSlice('progress_fill', 32, 6, 2, 2, 0xFFAC6726))
    }
    function card(parent, y, done, height) {
        return block(parent, 2, y, CARD_W, height || CARD_H,
            nineSlice(done ? 'card_done' : 'card_panel', 64, 64, 10, 10, done ? 0xFFFBE4AA : 0xFFF6E7C7))
    }
    function empty(parent, text) { label(card(parent, 0, false), 10, 20, text, sepia) }
    function seconds(ticks) { return Math.max(0, Math.ceil(ticks / 20)) }
    // "x 分钟后" from a minute up, "x 秒后" below it.
    function waitText(secondsLeft) {
        if (secondsLeft >= 60) return t('wait_minutes', '%s 分钟后', [Math.ceil(secondsLeft / 60)])
        return t('wait_seconds', '%s 秒后', [secondsLeft])
    }
    function timeLeft(deadline) {
        var ticks = deadline - snapshot.serverTick
        if (ticks > snapshotAge) rebuildAt = Math.min(rebuildAt, ticks)
        return seconds(ticks - snapshotAge)
    }
    function queue(action, id) {
        if (pendingAction) return
        pendingAction = {action: action}
        if (id) pendingAction.id = id
    }
    function status(parent, text, color) {
        label(parent, 292 + Math.floor((62 - textWidth(text)) / 2), 22, text, color)
    }
    function renderPlayerWishes(parent, active) {
        if (!active.length) empty(parent, t('empty', '这一页暂时留白'))
        active.forEach(function (wish, index) {
            var row = card(parent, index * (CARD_H + 6), wish.completed || wish.claimed)
            var category = wish.category || 'bond'
            var tag = '[' + t('category_' + category, categories[category] || categories.bond) + ']'
            label(row, 10, 7, tag, vermilion)
            var nameX = 14 + textWidth(tag)
            label(row, nameX, 7, fit(wishText(wish, false), 282 - nameX), ink)
            detail(row, 10, 19, wishText(wish, true), 270)
            progress(row, 10, 34, 172, wish.progress, wish.amount)
            var divisor = wish.unit === 'blocks_from_cm' ? 100 : 1
            var unit = t('unit_' + (wish.unit || 'count'), wish.unit === 'blocks_from_cm' ? '格' : wish.unit === 'sec' ? '秒' : '次')
            var count = Math.floor(wish.progress / divisor) + ' / ' + Math.floor(wish.amount / divisor)
            label(row, 188, 33, fit(count + (unit ? ' ' + unit : ''), 100), sepia)
            rightLabel(row, 354, 39, t('reward', '+%s 点', [wish.points]), bronze)
            if (wish.claimed) plate(row, 292, 16, 62, 20, t('completed', '已达成'), 'btn_muted', null, null, jade)
            else if (wish.completed) plate(row, 292, 16, 62, 20, t('claim', '领取奖励'), 'btn_gold', 'btn_gold_hover',
                function () { queue('claim', wish.id) })
            else {
                var cancelBtn = plate(row, 302, 14, 52, 18, t('cancel', '取消'), 'btn_muted', 'tab_idle',
                    function () { queue('cancel', wish.id) }, ink)
                tooltip(cancelBtn, t('cancel_hint', '放弃这项心愿'))
            }
        })
        renderMemories(parent, Math.max(1, active.length) * (CARD_H + 6))
    }
    function renderMemories(parent, y) {
        if (!(snapshot.memories || []).length) return
        label(parent, 10, y + 3, t('memories', '心愿回忆'), vermilion)
        y += 17
        snapshot.memories.slice().reverse().forEach(function (entry) {
            var row = card(parent, y, false, 24)
            label(row, 10, 8, fit(entry.id ? wishText(entry, false) : entry.title, 270), ink)
            rightLabel(row, 354, 8, (entry.points > 0 ? '+' : '') + entry.points, bronze)
            y += 28
        })
    }
    function renderNpcWishes(parent, entries) {
        if (!entries.length) { empty(parent, t('npc_empty', '附近暂时没有伙伴心愿')); return }
        var index = 0
        entries.some(function (entry, i) {
            if (entry.npcId !== selectedNpc) return false
            index = i
            return true
        })
        var current = entries[index], y = 24
        selectedNpc = current.npcId
        label(parent, 10, 5, fit(current.npcName + ' · ' + t('distance', '%s 格', [current.distance]), 235), ink)
        if (entries.length > 1) plate(parent, 264, 0, 90, 20, t('npc_next', '下一位伙伴'), 'tab_idle', null, function () {
            selectedNpc = entries[(index + 1) % entries.length].npcId
            if (scroll) scroll.setScrollYOffset(0)
            pendingRebuild = true
        })
        ;[current.globalWish, current.targetedWish].concat(current.completedWishes || []).forEach(function (wish) {
            if (!wish) return
            var row = card(parent, y, wish.completed), summary = []
            label(row, 10, 7, fit(wishText(wish, false), 270), ink)
            detail(row, 10, 19, wishText(wish, true), 270)
            var reward = wish.reward || {}, affection = (reward.metrics || {})['rest:affection']
            if (affection) summary.push(t('affection', '好感 %s', [(affection > 0 ? '+' : '') + affection]))
            if (reward.points) summary.push(t('reward', '+%s 点', [reward.points + (wish.teased ? wish.contrastBonusPoints : 0)]))
            if (wish.target > 1 && !wish.completed) summary.push((wish.progress || 0) + ' / ' + wish.target)
            label(row, 10, 34, summary.join(' · '), bronze)
            status(row, wish.completed ? t('completed', '已达成') : t('progress', '进行中'), wish.completed ? jade : sepia)
            y += CARD_H + 6
        })
    }
    function upgradeBonus(entry, level) {
        var amount = entry.perLevel * level
        if (entry.unit === '%') return (amount > 0 ? '+' : '') + Math.round(amount * 10000) / 100 + '%'
        return (amount > 0 ? '+' : '') + amount.toFixed(1)
    }
    // The redemption whose cooldown ends first, {entry, seconds}, or null when none is cooling down.
    function nextCooldown() {
        var best = null
        ;(snapshot.redemptions || []).forEach(function (entry) {
            var left = timeLeft(snapshot.serverTick + entry.cooldownRemainingSeconds * 20)
            if (left > 0 && (!best || left < best.seconds)) best = {entry: entry, seconds: left}
        })
        return best
    }
    // The shop's fixed bar above its scroll area: sub-page tabs on the left, points and the soonest cooldown on the right.
    function renderShopBar(parent) {
        ;[t('section_common', '常用兑换'), t('section_upgrades', '永久加成'), t('milestones', '累计里程碑')].forEach(function (name, index) {
            plate(parent, 20 + index * 74, 72, 70, 17, name, index === shopPage ? 'tab_active' : 'tab_idle', null, function () {
                if (index !== shopPage) { shopPage = index; pendingRebuild = true }
            })
        })
        var soon = nextCooldown()
        var right = t('bar_points', '心愿点 %s', [snapshot.points])
        if (soon) right += ' · ' + t('bar_next', '%s %s', [fit(wishText(soon.entry, false), 70), waitText(soon.seconds)])
        // Tabs end at x 238; the right text stays clear of them (full text in the tooltip when cut).
        var shown = rightLabel(parent, 386, 77, fit(right, 145), bronze)
        if (fit(right, 145) !== right) tooltip(shown, right)
    }
    function renderShop(parent, active) {
        if (shopPage === 1) renderUpgrades(parent)
        else if (shopPage === 2) renderMilestones(parent)
        else renderRedemptions(parent, active)
    }
    function renderRedemptions(parent, active) {
        if (!(snapshot.redemptions || []).length) { empty(parent, t('empty', '这一页暂时留白')); return }
        var y = 0
        ;(snapshot.redemptions || []).forEach(function (entry) {
            var row = card(parent, y, false)
            label(row, 10, 7, fit(wishText(entry, false), 270), ink)
            detail(row, 10, 19, wishText(entry, true), 270)
            label(row, 10, 34, t('cost', '%s 心愿点', [entry.cost]), bronze)
            var cooldown = timeLeft(snapshot.serverTick + entry.cooldownRemainingSeconds * 20)
            var full = entry.requiresWishSlot && active.length >= snapshot.maxActive &&
                !active.some(function (wish) { return wish.claimed })
            var unavailable = cooldown ? waitText(cooldown) :
                !entry.affordable ? t('insufficient', '点数不足') : full ? t('full', '心愿已满') : ''
            if (unavailable) plate(row, 284, 16, 70, 20, unavailable, 'btn_muted')
            else plate(row, 284, 16, 70, 20, t('redeem_cost', '−%s 兑换', [entry.cost]), 'btn_gold', 'btn_gold_hover',
                function () { queue('redeem', entry.id) })
            y += CARD_H + 6
        })
    }
    function renderUpgrades(parent) {
        var y = 0
        var unlocked = snapshot.permanentUpgrades || [], locked = snapshot.lockedUpgradeCount || 0
        if (unlocked.length + locked === 0) { empty(parent, t('empty', '这一页暂时留白')); return }
        label(parent, 10, 3, t('discovered', '已发现 %s / %s', [unlocked.length, unlocked.length + locked]), sepia)
        y = 17
        unlocked.forEach(function (entry) {
            var row = card(parent, y, entry.maxed, 62)
            label(row, 10, 7, fit(wishText(entry, false), 256), ink)
            rightLabel(row, 354, 7, t('upgrade_level', 'Lv.%s / %s', [entry.level, entry.maxLevel]), ink)
            detail(row, 10, 19, wishText(entry, true), 344)
            var bonus = t('upgrade_current', '当前 %s', [upgradeBonus(entry, entry.level)])
            if (!entry.maxed) bonus += ' · ' + t('upgrade_next', '下一级 %s', [upgradeBonus(entry, entry.level + 1)])
            bonus += ' · ' + t('upgrade_per_level', '%s/级', [upgradeBonus(entry, 1)])
            detail(row, 10, 31, bonus, 344)
            label(row, 10, 47, entry.maxed ? t('upgrade_limit', '已达上限') : t('cost', '%s 心愿点', [entry.nextCost]),
                entry.maxed ? jade : bronze)
            if (entry.maxed) plate(row, 244, 41, 110, 17, t('maxed', '已满级'), 'btn_muted', null, null, jade)
            else if (!entry.affordable) plate(row, 244, 41, 110, 17, t('insufficient', '点数不足'), 'btn_muted')
            else plate(row, 244, 41, 110, 17, t('upgrade', '升级'), 'btn_gold', 'btn_gold_hover',
                function () { queue('upgrade', entry.id) })
            y += 68
        })
        if (locked <= 0) return
        label(parent, 10, y + 3, t('section_undiscovered', '尚未发现'), vermilion)
        y += 17
        var pools = snapshot.lockedUpgradePools
        // An older server sends only the count: one line naming every source.
        if (!Array.isArray(pools) || !pools.length) {
            var hint = card(parent, y, false, 32)
            detail(hint, 10, 6, t('discovery_hint', '继续体验弹幕对战、飞行与伙伴相处，可随机解锁更多永久加成'), 344)
            detail(hint, 10, 18, t('undiscovered', '（尚有 %s 项未发现）', [locked]), 344)
            return
        }
        pools.forEach(function (row) {
            var line = card(parent, y, false, 24)
            var source = t('pool_' + row.pool, poolSources[row.pool] || t('pool_other', '其他玩法中'))
            detail(line, 10, 8, t('pool_line', '%s随机解锁 · 尚有 %s 项', [source, row.count]), 344)
            y += 28
        })
    }
    function renderMilestones(parent) {
        if (!(snapshot.milestones || []).length) { empty(parent, t('empty', '这一页暂时留白')); return }
        var y = 0
        snapshot.milestones.forEach(function (entry) {
            var row = card(parent, y, entry.unlocked, 24)
            label(row, 10, 8, fit(local(entry.id.replace(/^rest:/, 'cchat_wishes.'), entry.label), 243), ink)
            var text = entry.unlocked ? t('completed', '已达成') : t('cost', '%s 心愿点', [entry.requiredTotalPoints])
            rightLabel(row, 354, 8, text, entry.unlocked ? jade : sepia)
            y += 28
        })
    }
    function viewIndex() { return tab === 2 ? 2 + shopPage : tab }
    function rememberScroll() {
        if (scroll) offsets[renderedView] = scroll.getScrollYOffset()
    }
    function buildScreen(mc) {
        try {
            rememberScroll()
            rebuildAt = Infinity
            var ui = new ModularUI(PANEL_W, PANEL_H, IUIHolder.EMPTY, mc.player)
            ui.background(illustration('journal_frame', 0xFFEED9AF))
            var main = ui.mainGroup, active = [], npcs = []
            if (snapshot) {
                active = snapshot.active.filter(function (wish) { return wish.completed || timeLeft(wish.expiresAt) > 0 })
                npcs = snapshot.nearbyNpcWishes || []
            }
            var emblem = illustration('header_emblem', 0xFFBA7844)
            if (ImageWidget) {
                var icon = new ImageWidget(20, 13, 26, 26, emblem)
                icon.setClientSideWidget()
                main.addWidget(icon)
            } else block(main, 20, 13, 26, 26, emblem)
            label(main, 52, 15, t('title', '心愿手账'), ink)
            if (snapshot) {
                var subtitle = t('header', '第 %s 日 · 今日完成 %s/%s',
                    [snapshot.day || 1, snapshot.dailyCompleted || 0, snapshot.maxActive])
                if (npcs.length) subtitle += ' · ' + npcs[0].npcName
                label(main, 52, 27, fit(subtitle, 214), sepia)
            }
            plate(main, 276, 15, 82, 20, t('points', '心愿点 %s', [snapshot ? snapshot.points : '–']), 'tab_active')
            plate(main, 364, 15, 20, 20, '×', 'btn_primary', 'btn_primary_hover', function () { pendingClose = true })
            block(main, 20, 42, 368, 1, rect(0x44B88A44))
            ;[t('player', '我的心愿'), t('npc', '伙伴心愿'), t('shop', '心愿兑换')].forEach(function (name, index) {
                plate(main, 20 + index * 90, 47, 84, 20, name, index === tab ? 'tab_active' : 'tab_idle', null, function () {
                    if (index !== tab) { tab = index; pendingRebuild = true }
                })
            })
            var wait = snapshot && tab === 0 ? timeLeft(snapshot.nextDrawTick) : 0
            var disabled = tab === 0 && (!snapshot || snapshot.refreshed || wait ||
                (!active.some(function (wish) { return !wish.completed }) && active.length >= snapshot.maxActive))
            var refresh = plate(main, 312, 47, 76, 20, tab === 0 ? t('refresh', '刷新心愿') : t('sync', '同步'),
                disabled ? 'btn_muted' : 'btn_primary', 'btn_primary_hover', disabled ? null : function () {
                    queue(tab === 0 ? 'draw' : 'sync')
                })
            if (wait && !snapshot.refreshed) tooltip(refresh, t('cooldown', '冷却 %s 秒', [wait]))
            // The shop keeps a fixed bar (sub-pages, points, soonest cooldown) above its scroll area.
            var shopBar = snapshot && tab === 2
            if (shopBar) renderShopBar(main)
            scroll = shopBar ? new ScrollGroup(18, 93, 372, 133) : new ScrollGroup(18, 72, 372, 154)
            scroll.setClientSideWidget()
            scroll.setScrollable(true)
            scroll.setDraggable(false)
            scroll.setYScrollBarWidth(4)
            scroll.setYBarStyle(rect(0x22B88A44), rect(0xFFA87A41))
            if (!snapshot) empty(scroll, t('loading', '正在翻开心愿手账'))
            else if (tab === 0) renderPlayerWishes(scroll, active)
            else if (tab === 1) renderNpcWishes(scroll, npcs)
            else renderShop(scroll, active)
            renderedView = viewIndex()
            scroll.computeMax()
            scroll.setScrollYOffset(Math.min(offsets[renderedView], Math.max(0, scroll.getWidgetBottomHeight() - scroll.getSize().height)))
            main.addWidget(scroll)
            label(main, 46, 229, fit(toast || t('footer', '按 [ 键随时翻阅心愿手账 · /cchat_script wishes'), 316), footerInk)
            ui.initWidgets()
            screen = new ModularUIGuiContainer(ui, 0)
            mc.setScreen(screen)
        } catch (error) {
            screen = scroll = null
            log.error('[CChat Wishes] 打开心愿手账失败：' + error)
        }
    }
    function wishPromptCounts() {
        var unfinished = 0, claimable = 0, npcPending = 0
        if (!snapshot) return {unfinished: 0, claimable: 0, npcPending: 0}
        var currentTick = (snapshot.serverTick || 0) + snapshotAge
        ;(snapshot.active || []).forEach(function (wish) {
            if (!wish) return
            if (wish.completed) {
                if (!wish.claimed) claimable++
            } else if (wish.expiresAt == null || wish.expiresAt > currentTick) {
                unfinished++
            }
        })
        ;(snapshot.nearbyNpcWishes || []).forEach(function (entry) {
            if (!entry) return
            if (entry.globalWish && !entry.globalWish.completed) npcPending++
            if (entry.targetedWish && !entry.targetedWish.completed) npcPending++
        })
        return {unfinished: unfinished, claimable: claimable, npcPending: npcPending}
    }
    function pushSmartKeyPrompt(mc, key) {
        if (!KeyPrompt || !snapshot || !key || !mc.player || !mc.isWindowActive()) return
        if (mc.screen) return
        if (mc.level === null) return
        if (mc.mouseHandler && typeof mc.mouseHandler.isMouseGrabbed === 'function' && !mc.mouseHandler.isMouseGrabbed()) return
        try {
            if (typeof key.isUnbound === 'function' && key.isUnbound()) return
            var counts = wishPromptCounts()
            if (counts.unfinished === 0 && counts.claimable === 0 && counts.npcPending === 0) return
            var parts = []
            if (counts.unfinished > 0) parts.push(t('skp_unfinished', '未完成 %s', [counts.unfinished]))
            if (counts.claimable > 0) parts.push(t('skp_claimable', '可领 %s', [counts.claimable]))
            if (counts.npcPending > 0) parts.push(t('skp_npc', '伙伴 %s', [counts.npcPending]))
            var desc = t('skp_journal', '心愿手账（%s）', [parts.join(' · ')])
            var binding = typeof key.getKey === 'function' ? key.getKey() : key.key
            var keyName = binding && typeof binding.getName === 'function' ? String(binding.getName()) : 'key.keyboard.left.bracket'
            var keyLabel = typeof key.getTranslatedKeyMessage === 'function'
                ? String(key.getTranslatedKeyMessage().getString()) : '['
            var cacheKey = keyName + '|' + keyLabel + '|' + desc
            if (cacheKey !== promptCacheKey || !promptCache) {
                promptCacheKey = cacheKey
                promptCache = new KeyPrompt(promptGroup, keyName, desc, true, keyLabel)
            }
            promptCache.toGroup(promptGroup)
        } catch (ignored) {}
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
    NetworkEvents.dataReceived('cchat:wishes_sync', function (event) {
        if (!Client.player) return
        try {
            snapshot = JSON.parse(String(event.getData().getString('json')))
            snapshotAge = 0
            if (snapshot.toast) { toast = snapshot.toast; toastTicks = 90 }
            if (snapshot.openJournal) pendingOpen = true
            if (screen) pendingRebuild = true
        } catch (error) { log.warn('[CChat Wishes] 心愿同步读取失败：' + error) }
    })
    ClientEvents.tick(function () {
        if (!Client.player) {
            screen = scroll = snapshot = null
            snapshotAge = tab = shopPage = renderedView = toastTicks = 0
            offsets = [0, 0, 0, 0, 0]
            selectedNpc = toast = promptCacheKey = ''
            promptCache = null
            pendingAction = null
            pendingRebuild = pendingClose = pendingOpen = wasDown = initialSynced = false
            return
        }
        if (!global.cchatWishesKey || !initLDLib()) return
        var mc = Minecraft.getInstance(), key = global.cchatWishesKey
        var open = screen && mc.screen && mc.screen.equals(screen)
        if (screen && !open) {
            rememberScroll()
            screen = scroll = null
            pendingRebuild = pendingClose = false
        }
        var clicked = key.consumeClick(), down = bindingDown(mc, key)
        var boundPress = down && !wasDown && key.isConflictContextAndModifierActive()
        wasDown = down
        if (snapshot && ++snapshotAge >= rebuildAt && open) pendingRebuild = true
        if (toastTicks > 0 && --toastTicks === 0) { toast = ''; if (open) pendingRebuild = true }
        if (open && (clicked || boundPress || pendingClose)) {
            rememberScroll()
            mc.setScreen(null)
            screen = scroll = null
            pendingRebuild = pendingClose = false
        } else if (pendingOpen || ((clicked || boundPress) && !mc.screen)) {
            if (!pendingOpen) queue('sync')
            initialSynced = true
            pendingOpen = pendingRebuild = false
            buildScreen(mc)
        } else if (open && pendingRebuild) {
            pendingRebuild = false
            buildScreen(mc)
        } else if (!snapshot && !initialSynced && !pendingAction && !open) {
            initialSynced = true
            queue('sync')
        }
        pushSmartKeyPrompt(mc, key)
        if (pendingAction) {
            var action = pendingAction
            pendingAction = null
            try { Client.player.sendData('cchat:wishes_action', action) }
            catch (error) { log.warn('[CChat Wishes] 心愿请求发送失败：' + error) }
        }
    })
})()
