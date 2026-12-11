// Shows the controls through Smart Key Prompts in the world and in the touch screen.
;(function () {
    if (!Platform.isLoaded('smartkeyprompts') || !Platform.isLoaded('mmdskin')) return

    var Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var EntityHit = Java.loadClass('net.minecraft.world.phys.EntityHitResult')
    var BodyScreen = Java.loadClass('com.shiroha.mmdskin.ui.selector.BodyInteractionScreen')
    var Body = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var Models = Java.loadClass('com.shiroha.mmdskin.entity.NearbyMmdEntities')
    var Catalog = Java.loadClass('com.shiroha.mmdskin.asset.catalog.ModelCatalogEntry')
    var KeyMapping = Java.loadClass('com.shiroha.mmdskin.util.KeyMappingUtil')
    var Prompt = Java.loadClass('com.mafuyu404.smartkeyprompts.init.KeyPrompt')
    var mc = Minecraft.getInstance(), group = 'rest_body_contact'
    var itemDrag = Platform.isLoaded('itemdrag')
    var Drag = itemDrag ? Java.loadClass('dev.liteming.itemdrag.client.DragClient') : null
    var Screen = Java.loadClass('net.minecraft.client.gui.screens.Screen')
    var Mob, Bubbles, ChatData, ChatPackets
    if (Platform.isLoaded('creaturechat')) {
        Mob = Java.loadClass('net.minecraft.world.entity.Mob')
        Bubbles = Java.loadClass('com.owlmaddie.ui.BubbleRenderer')
        ChatData = Java.loadClass('com.owlmaddie.chat.ChatDataManager')
        ChatPackets = Java.loadClass('com.owlmaddie.network.ClientPackets')
    }
    var left = 'key.mouse.left', right = 'key.mouse.right', middle = 'key.mouse.middle'
    var shift = 'key.keyboard.left.shift'
    var ctrl = 'key.keyboard.left.control', alt = 'key.keyboard.left.alt'
    var entryKey = '', entryLabel = '', entry = [], cancelHint
    var chatBindings = '', chatHint, showItemHint
    var camera = [
        prompt(middle,'中键拖动','平移镜头'),
        prompt('key.mouse.wheel','滚轮','缩放镜头')
    ]
    var exit = prompt('key.keyboard.escape','Esc','退出触摸')
    var pickupHint = prompt(left,'左键点快捷栏','拿起物品（数字键也可）')
    var gestures = [
        prompt(shift+'+'+left,'Shift + 左键拖动','抚摸'),
        prompt(ctrl+'+'+left,'Ctrl + 左键拖动','拉扯'),
        prompt(alt+'+'+left,'Alt + 左键拖动','调整形态'),
        prompt(right,'右键拖动','转动镜头')
    ]
    var pickup = [
        prompt(left,'左键','拿一个'),
        prompt(shift+'+'+left,'Shift + 左键','拿整叠'),
        prompt(right,'右键','拿一半')
    ]
    // Holding an item: the left button uses it, modifiers only adjust it.
    var held = [
        prompt(left,'按住左键','使用物品'),
        prompt(left,'点一下左键','戳一下'),
        prompt(right,'右键','原版使用'),
        prompt(right,'右键拖动','转动镜头'),
        prompt('key.keyboard.left.shift','Shift/Ctrl/Alt','调整物品')
    ]
    var adjusting = [
        prompt(shift,'Shift + 滚轮','整体缩放物品'),
        prompt(shift,'Shift + X/Y/Z + 滚轮','分轴缩放物品'),
        prompt(ctrl,'Ctrl + X/Y/Z + 滚轮','分轴旋转物品'),
        prompt(alt,'Alt + X/Y/Z + 滚轮','分轴移动物品')
    ]
    var putAway = prompt('key.keyboard.escape','Esc','放回物品')
    // Item Drag's own held-item keys (its itemdrag.held.hint line is blanked in kubejs/assets/itemdrag/lang): the
    // offhand swap and inventory follow the player's bindings, Alt + a number puts the held item in the offhand.
    var itemKeys = '', itemKeyPrompts = []
    function itemDragKeys() {
        var swap = mc.options.keySwapOffhand, inventory = mc.options.keyInventory
        var current = (swap.isUnbound() ? '' : keyOf(swap) + '|' + labelOf(swap)) + '/' +
            (inventory.isUnbound() ? '' : keyOf(inventory) + '|' + labelOf(inventory))
        if (current !== itemKeys) {
            itemKeys = current
            itemKeyPrompts = []
            if (!swap.isUnbound()) itemKeyPrompts.push(prompt(keyOf(swap), labelOf(swap), '换副手'))
            itemKeyPrompts.push(prompt(alt, 'Alt + 数字', '放入副手'))
            if (!inventory.isUnbound()) itemKeyPrompts.push(prompt(keyOf(inventory), labelOf(inventory), '背包'))
        }
        return itemKeyPrompts
    }
    // A held touch tool's own controls (touch_tools.js controls(): [keys, key label, action] rows, keys such as
    // 'left' or 'shift+right'), cached by their text so each row is one prompt.
    var KEY_NAMES = {left: left, right: right, middle: middle, wheel: 'key.mouse.wheel', shift: shift, ctrl: ctrl, alt: alt}
    var toolPrompts = Object.create(null)
    function toolPrompt(row) {
        var id = row.join('\u0000'), cached = toolPrompts[id]
        if (cached) return cached
        var keys = String(row[0]).split('+').map(function (name) { return KEY_NAMES[name] || name }).join('+')
        return toolPrompts[id] = prompt(keys, String(row[1]), String(row[2]))
    }
    function toolControls() {
        var touch = global.restFeedingClient
        if (!touch || typeof touch.controls !== 'function') return null
        try {
            var rows = touch.controls()
            return rows && rows.length ? rows.map(toolPrompt) : null
        } catch (ignored) { return null }
    }

    function prompt(key, label, action) {
        return new Prompt(group,key,action,true,label)
    }

    function submit(prompts) {
        prompts.forEach(function (hint) { hint.toGroup(group) })
    }

    function keyOf(binding) { return String(KeyMapping.getBoundKey(binding).getName()) }
    function labelOf(binding) { return String(binding.getTranslatedKeyMessage().getString()) }

    function showChat(target) {
        if (!Mob || !(target instanceof Mob) || !target.isAlive() || mc.player.distanceToSqr(target) > 64
                || !Bubbles.isEntityAllowed(target)
                || !ChatData.getClientInstance().entityChatDataMap.containsKey(String(target.uuid))) return
        var state = ChatPackets.interactionStateMap.get(target.uuid)
        if (state && state.isSparring) return
        var chat = mc.options.keyChat, sneak = mc.options.keyShift
        if (chat.isUnbound()) return
        var key = keyOf(chat), label = labelOf(chat), hasSneak = !sneak.isUnbound()
        var sneakKey = hasSneak ? keyOf(sneak) : '', sneakLabel = hasSneak ? labelOf(sneak) : ''
        var current = key+'|'+label+'|'+sneakKey+'|'+sneakLabel
        if (current !== chatBindings) {
            chatBindings = current
            chatHint = prompt(key,label,'进入对话')
            showItemHint = hasSneak ? prompt(sneakKey+'+'+key,sneakLabel+' + '+label,'展示手中物品') : null
        }
        chatHint.toGroup(group)
        if (showItemHint && !mc.player.getMainHandItem().isEmpty()) showItemHint.toGroup(group)
    }

    function showEntry() {
        var hit = mc.hitResult
        if (!mc.mouseHandler.isMouseGrabbed() || !(hit instanceof EntityHit)) return
        var target = hit.getEntity()
        showChat(target)
        if (!(target instanceof Living) || mc.player.isUsingItem() || !Body.canReach(mc.player,target)) return
        var model = Models.resolveModelName(target,false)
        var asset = model && Catalog.findByFolderName(model)
        if (!asset || asset.isPMD() || asset.isVRM()) return
        var binding = BodyScreen.OPEN
        if (binding.isUnbound()) return
        var key = keyOf(binding), label = labelOf(binding)
        if (key !== entryKey || label !== entryLabel) {
            entryKey = key
            entryLabel = label
            entry = [
                prompt(key,label,'请求触摸'),
                prompt(shift+'+'+key,'Shift + '+label,'从视野外偷偷触摸')
            ]
            cancelHint = prompt(key,label,'取消触摸请求')
        }
        if (global.restBodyContactWaiting && global.restBodyContactWaiting(String(target.uuid))) cancelHint.toGroup(group)
        else submit(entry)
    }

    function overHotbar(screen) {
        var window = mc.getWindow()
        var x = mc.mouseHandler.xpos() * window.getGuiScaledWidth() / window.getScreenWidth()
        var y = mc.mouseHandler.ypos() * window.getGuiScaledHeight() / window.getScreenHeight()
        // Same coordinates as Item Drag's nine 20-pixel slots.
        var left = Math.floor(screen.width / 2) - 90
        return x >= left && x < left + 180 && y >= screen.height - 22 && y < screen.height
    }

    ClientEvents.tick(function () {
        if (!mc.player || !mc.level || !mc.player.isAlive() || mc.player.isSpectator()
                || mc.isPaused() || !mc.isWindowActive() || mc.options.hideGui) return
        if (mc.screen === null) { showEntry(); return }
        if (!(mc.screen instanceof BodyScreen) || mc.screen.cursorOnly()) return
        var state = Drag && typeof Drag.state === 'function' ? String(Drag.state()) : 'HAND'
        if (itemDrag && overHotbar(mc.screen)) submit(pickup)
        else {
            var tool = state !== 'HAND' ? toolControls() : null
            var modifier = Screen.hasShiftDown() || Screen.hasControlDown() || Screen.hasAltDown()
            // A touch tool (bandage, brush, needle...) names its own controls in place of the generic held-item ones;
            // a held modifier adds the wheel adjustments, which work for every item.
            if (tool) { submit(tool); if (modifier) submit(adjusting) }
            else if (state !== 'HAND') submit(modifier ? adjusting : held)
            else {
                submit(gestures)
                if (itemDrag) pickupHint.toGroup(group)
            }
            if (state !== 'HAND' && itemDrag && !modifier) {
                try { submit(itemDragKeys()) } catch (ignored) {}
            }
            submit(camera)
        }
        if (state !== 'HAND') putAway.toGroup(group)
        else exit.toGroup(group)
    })
})()
