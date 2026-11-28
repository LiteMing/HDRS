// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// CreatureChat Extension Actions: Backpack Item Retrieval & Stowing (Handheld Management)

(function () {
    const ACTION_NAMESPACE = 'cchat';
    const KubeJSEventHelper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie && com.owlmaddie.events && com.owlmaddie.events.KubeJSEventHelper);
    const UUID = Java.loadClass('java.util.UUID');
    const GiftPoolManager = Java.loadClass('com.owlmaddie.items.GiftPoolManager');
    const GiftRecordClass = Java.loadClass('com.owlmaddie.items.GiftRecord');

    let ItemStackClass = null;
    try {
        ItemStackClass = Java.loadClass('net.minecraft.world.item.ItemStack');
    } catch (e) {
        try {
            ItemStackClass = Java.loadClass('net.minecraft.item.ItemStack');
        } catch (e2) {}
    }

    let EquipmentSlotClass = null;
    try {
        EquipmentSlotClass = Java.loadClass('net.minecraft.world.entity.EquipmentSlot');
    } catch (e) {
        try {
            EquipmentSlotClass = Java.loadClass('net.minecraft.entity.EquipmentSlot');
        } catch (e2) {}
    }

    let InteractionHandClass = null;
    try {
        InteractionHandClass = Java.loadClass('net.minecraft.world.InteractionHand');
    } catch (e) {
        try {
            InteractionHandClass = Java.loadClass('net.minecraft.util.Hand');
        } catch (e2) {}
    }

    let currentServer = null;

    ServerEvents.loaded(event => {
        currentServer = event.server;
    });

    function getServer() {
        if (currentServer) return currentServer;
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function getEntityByUuid(uuidStr) {
        let server = getServer();
        if (!server || !uuidStr) return null;
        try {
            let uuid = UUID.fromString(uuidStr);
            for (let level of server.getAllLevels()) {
                let entity = level.getEntity(uuid);
                if (entity) return entity;
            }
        } catch (e) {}
        return null;
    }

    function getPlayerByUuid(uuidStr) {
        let server = getServer();
        if (!server || !uuidStr) return null;
        try {
            let uuid = UUID.fromString(uuidStr);
            if (typeof server.getPlayerList === 'function') {
                let pList = server.getPlayerList();
                if (pList && typeof pList.getPlayer === 'function') {
                    let p = pList.getPlayer(uuid);
                    if (p) return p;
                }
            }
            for (let level of server.getAllLevels()) {
                let p = level.getPlayerByUUID ? level.getPlayerByUUID(uuid) : null;
                if (p) return p;
            }
        } catch (e) {}
        return null;
    }

    function dropItemTowards(entity, stack, targetPlayer) {
        if (!entity || isStackEmpty(stack)) return null;
        let level = entity.level;
        let dropped = null;
        try {
            if (typeof entity.spawnAtLocation === 'function') {
                dropped = entity.spawnAtLocation(stack, 0.3);
            } else if (typeof entity.dropStack === 'function') {
                dropped = entity.dropStack(stack, 0.3);
            }
        } catch (e) {}

        if (!dropped && level) {
            try {
                let px = entity.x;
                let py = entity.y + 1.2;
                let pz = entity.z;
                dropped = level.createEntity('minecraft:item');
                if (dropped) {
                    dropped.setPos(px, py, pz);
                    dropped.item = stack;
                    dropped.spawn();
                }
            } catch (e2) {}
        }

        if (dropped) {
            let vx = 0;
            let vy = 0.2;
            let vz = 0;
            if (targetPlayer) {
                let dx = targetPlayer.x - entity.x;
                let dy = (targetPlayer.y + 0.8) - (entity.y + 1.2);
                let dz = targetPlayer.z - entity.z;
                let horizontalDist = Math.sqrt(dx * dx + dz * dz);
                let speed = 0.35;
                if (horizontalDist > 0.001) {
                    vx = (dx / horizontalDist) * speed;
                    vz = (dz / horizontalDist) * speed;
                }
                vy = Math.min(0.35, Math.max(0.12, dy * 0.2 + 0.15));
            } else {
                let yawRad = (entity.yaw + 90) * (Math.PI / 180.0);
                vx = Math.cos(yawRad) * 0.25;
                vz = Math.sin(yawRad) * 0.25;
            }

            try {
                if (typeof dropped.setDeltaMovement === 'function') {
                    dropped.setDeltaMovement(vx, vy, vz);
                } else if (typeof dropped.setVelocity === 'function') {
                    dropped.setVelocity(vx, vy, vz);
                }
            } catch (e) {}

            try {
                if (typeof dropped.setPickUpDelay === 'function') {
                    dropped.setPickUpDelay(10);
                }
            } catch (e) {}
        }
        return dropped;
    }

    function getPoolSafe(manager, entityId) {
        if (!manager || !entityId) return [];
        try {
            if (typeof manager.getOrCreatePool === 'function') {
                return manager.getOrCreatePool(entityId);
            }
        } catch (e) {}
        try {
            if (typeof manager.getPoolSnapshot === 'function') {
                return manager.getPoolSnapshot(entityId);
            }
        } catch (e) {}
        return [];
    }

    function result(success, detail, perception) {
        return JSON.stringify({
            success: !!success,
            detail: (detail || '').substring(0, 256),
            perception: (perception || '').substring(0, 512)
        });
    }

    // 集合辅助操作，跨 Java List 与 JS Array 统一
    function getPoolSize(pool) {
        if (!pool) return 0;
        if (typeof pool.size === 'function') return pool.size();
        if (pool.length !== undefined) return pool.length;
        return 0;
    }

    function isPoolEmpty(pool) {
        if (!pool) return true;
        if (typeof pool.isEmpty === 'function') return pool.isEmpty();
        return getPoolSize(pool) === 0;
    }

    function getPoolItem(pool, index) {
        if (!pool) return null;
        if (typeof pool.get === 'function') return pool.get(index);
        return pool[index] || null;
    }

    // self_inventory exposes compact 1-based item-kind ordinals, while the
    // persistent pool may contain null holes or repeated records from
    // chest-style slot edits. Resolve the visible ordinal to its real pool
    // index before mutating it.
    function getRecordItemKey(rec) {
        if (!rec) return 'unknown';
        let rawId = rec.itemId ? String(rec.itemId) : 'unknown';
        let enchantDesc = '';
        try {
            let stack = GiftPoolManager.giftRecordToStack(rec);
            if (stack && !stack.isEmpty()) {
                let ItemStackCompat = Java.loadClass('com.owlmaddie.items.ItemStackCompat');
                let enchList = ItemStackCompat.getEnchantments(stack);
                if (enchList && !enchList.isEmpty()) {
                    let enchParts = [];
                    for (let ei = 0; ei < enchList.size(); ei++) {
                        enchParts.push(String(enchList.get(ei)));
                    }
                    enchantDesc = ' [' + enchParts.join(', ') + ']';
                }
            }
        } catch (e) {}
        return rawId + enchantDesc;
    }

    function findVisiblePoolItem(pool, visibleSlot) {
        if (!pool || visibleSlot < 1) return null;
        let visible = 0;
        let seenItemKeys = {};
        let poolSize = getPoolSize(pool);
        for (let i = 0; i < poolSize; i++) {
            let rec = getPoolItem(pool, i);
            if (!rec) continue;
            let itemKey = getRecordItemKey(rec);
            if (seenItemKeys[itemKey]) continue;
            seenItemKeys[itemKey] = true;
            visible++;
            if (visible === visibleSlot) {
                return { index: i, record: rec };
            }
        }
        return null;
    }

    function removePoolItem(pool, index) {
        if (!pool) return null;
        if (typeof pool.remove === 'function') return pool.remove(index);
        if (typeof pool.splice === 'function') {
            let removed = pool.splice(index, 1);
            return removed.length > 0 ? removed[0] : null;
        }
        return null;
    }

    function addPoolItem(pool, item) {
        if (!pool || !item) return;
        if (typeof pool.add === 'function') {
            pool.add(item);
        } else if (typeof pool.push === 'function') {
            pool.push(item);
        }
    }

    function getMainHandItem(entity) {
        if (!entity) return null;
        try {
            if (typeof entity.getMainHandItem === 'function') return entity.getMainHandItem();
        } catch (e) {}
        try {
            if (typeof entity.getMainHandStack === 'function') return entity.getMainHandStack();
        } catch (e) {}
        try {
            if (entity.mainHandItem !== undefined) return entity.mainHandItem;
        } catch (e) {}
        return null;
    }

    function isStackEmpty(stack) {
        if (!stack) return true;
        try {
            if (typeof stack.isEmpty === 'function') return stack.isEmpty();
        } catch (e) {}
        return false;
    }

    function getStackDisplayName(stack) {
        if (isStackEmpty(stack)) return '';
        try {
            let nameObj = stack.getName();
            if (nameObj && typeof nameObj.getString === 'function') {
                return nameObj.getString().trim();
            }
        } catch (e) {}
        return '';
    }

    function getEmptyStack() {
        if (ItemStackClass && ItemStackClass.EMPTY) {
            return ItemStackClass.EMPTY;
        }
        if (typeof Item !== 'undefined' && typeof Item.of === 'function') {
            try {
                return Item.of('minecraft:air');
            } catch (e) {}
        }
        return null;
    }

    function setMainHandItem(entity, itemStack) {
        if (!entity) return false;
        let stackToEquip = itemStack || getEmptyStack();

        // 1. 优先尝试 setItemSlot / equipStack (Minecraft 原版方法)
        try {
            let mainHandSlot = EquipmentSlotClass && (EquipmentSlotClass.MAINHAND || EquipmentSlotClass.MAIN_HAND);
            if (mainHandSlot) {
                if (typeof entity.setItemSlot === 'function') {
                    entity.setItemSlot(mainHandSlot, stackToEquip);
                    return true;
                }
                if (typeof entity.equipStack === 'function') {
                    entity.equipStack(mainHandSlot, stackToEquip);
                    return true;
                }
            }
        } catch (e) {}

        // 2. 尝试 setItemInHand
        try {
            let mainHandObj = InteractionHandClass && (InteractionHandClass.MAIN_HAND || InteractionHandClass.MAINHAND);
            if (mainHandObj && typeof entity.setItemInHand === 'function') {
                entity.setItemInHand(mainHandObj, stackToEquip);
                return true;
            }
        } catch (e) {}

        // 3. 降级尝试 KubeJS 属性直接赋值
        try {
            entity.mainHandItem = stackToEquip;
            return true;
        } catch (e) {}

        return false;
    }

    // 【架构解耦治理】：完全停止向通用 Chat Persona 暴露任何 cchat:hold_item / cchat:stow_item / cchat:drop_item Extension Actions！
    // 根除大模型在对谈中看到这些动作选项从而产生幻觉或自作主张输出 %%ACT%% 信封的弊病。
    // 所有的手持管理、拿取、收纳动作，100% 转移收归至 JEV 具身意图状态机与直接方法。
    // 底层能力仍通过 global.cchatBackpack 暴露给 Jev 决策引擎调用。
    /**
     * 互动面板自定义按钮: 收起手持物
     */
    // 具身直接操作能力导出：供状态机与 JEV 零延迟直接落盘调用
    function executeDirectHoldItem(entity, itemIdentifier, requestedCount, player) {
        if (!entity) return { success: false, reason: "entity not found" };
        try {
            let entityId = String(entity.uuid);
            let manager = GiftPoolManager.getInstance();
            let pool = getPoolSafe(manager, entityId);
            if (isPoolEmpty(pool)) {
                return { success: false, reason: "backpack empty" };
            }
            let poolSize = getPoolSize(pool);
            let targetIndex = -1;
            let targetRecord = null;
            let reqCnt = (typeof requestedCount === "number" && requestedCount > 0) ? requestedCount : 1;

            // 支持直接指定底层 poolIndex 对象 { poolIndex: i }，或者数字格位
            if (itemIdentifier && typeof itemIdentifier === "object" && itemIdentifier.poolIndex !== undefined) {
                let pIdx = parseInt(itemIdentifier.poolIndex, 10);
                if (pIdx >= 0 && pIdx < poolSize) {
                    targetIndex = pIdx;
                    targetRecord = getPoolItem(pool, pIdx);
                }
            } else if (typeof itemIdentifier === "number") {
                let slotNum = itemIdentifier;
                if (slotNum >= 1) {
                    let visibleMatch = findVisiblePoolItem(pool, slotNum);
                    if (visibleMatch) {
                        targetIndex = visibleMatch.index;
                        targetRecord = visibleMatch.record;
                    }
                }
                // 兼容：若按 visibleSlot 未找到，尝试作为 poolIndex
                if (!targetRecord && slotNum >= 0 && slotNum < poolSize) {
                    targetIndex = slotNum;
                    targetRecord = getPoolItem(pool, slotNum);
                }
            } else if (typeof itemIdentifier === "string" && itemIdentifier.trim()) {
                let raw = itemIdentifier.trim();
                let numbers = raw.match(/\\d+/g);
                if (numbers && numbers.length > 0) {
                    let slotNum = parseInt(numbers[0], 10);
                    if (slotNum >= 1) {
                        let visibleMatch = findVisiblePoolItem(pool, slotNum);
                        if (visibleMatch) {
                            targetIndex = visibleMatch.index;
                            targetRecord = visibleMatch.record;
                        }
                    }
                }
                if (!targetRecord) {
                    let kwLower = raw.toLowerCase();
                    for (let i = 0; i < poolSize; i++) {
                        let rec = getPoolItem(pool, i);
                        if (!rec) continue;
                        let dName = rec.displayName ? String(rec.displayName).toLowerCase() : "";
                        let iId = rec.itemId ? String(rec.itemId).toLowerCase() : "";
                        if (dName.indexOf(kwLower) !== -1 || iId.indexOf(kwLower) !== -1) {
                            targetIndex = i;
                            targetRecord = rec;
                            break;
                        }
                    }
                }
            }

            if (!targetRecord || targetIndex < 0) {
                return { success: false, reason: "item not found" };
            }

            let maxPossible = targetRecord.count || 1;
            let takeCount = Math.min(reqCnt, maxPossible);
            if (takeCount <= 0) takeCount = 1;

            let recordToHold = null;
            let now = Date.now();
            if (targetRecord.count > takeCount) {
                targetRecord.count = targetRecord.count - takeCount;
                targetRecord.lastModifiedAt = now;
                let sourcePlayer = targetRecord.sourcePlayer || targetRecord.givenByPlayerUuid || "";
                recordToHold = new GiftRecordClass(
                    targetRecord.itemId,
                    takeCount,
                    targetRecord.displayName,
                    targetRecord.snbt,
                    sourcePlayer,
                    now
                );
            } else {
                recordToHold = removePoolItem(pool, targetIndex);
            }

            let stackToHold = GiftPoolManager.giftRecordToStack(recordToHold);
            if (isStackEmpty(stackToHold)) {
                return { success: false, reason: "failed to create stack" };
            }
            try {
                if (typeof stackToHold.setCount === "function") {
                    stackToHold.setCount(takeCount);
                } else if (stackToHold.count !== undefined) {
                    stackToHold.count = takeCount;
                }
            } catch (eC) {}

            let currentHand = getMainHandItem(entity);
            if (!isStackEmpty(currentHand)) {
                let stowedRecord = GiftPoolManager.stackToGiftRecord(currentHand, "self_hand");
                if (stowedRecord) {
                    addPoolItem(pool, stowedRecord);
                }
            }

            setMainHandItem(entity, stackToHold);

            try {
                let quest = typeof global !== "undefined" ? global.reimuFeedQuest : null;
                if (quest && typeof quest.heldFoodCallback === "function") {
                    let handoffSource = targetRecord.sourcePlayer || targetRecord.givenByPlayerUuid || "";
                    if (!handoffSource || handoffSource === "ui" || handoffSource === "self_hand") {
                        if (player) handoffSource = String(player.uuid || "");
                    }
                    quest.heldFoodCallback(entity, stackToHold, {
                        itemId: targetRecord.itemId,
                        count: takeCount,
                        displayName: targetRecord.displayName || "",
                        snbt: targetRecord.snbt || "",
                        sourcePlayer: handoffSource
                    });
                }
            } catch (feedErr) {}

            let server = getServer();
            if (server) manager.save(server);

            let heldName = getStackDisplayName(stackToHold) || targetRecord.displayName || "item";
            console.info("[CreatureChat-Backpack] (Direct) NPC " + entityId + " 拿出物品拿在手上: " + heldName);
            return { success: true, item: heldName, count: takeCount };
        } catch (err) {
            console.error("[CreatureChat-Backpack] executeDirectHoldItem error: " + err);
            return { success: false, reason: String(err) };
        }
    }

    function executeDirectStowItem(entity) {
        if (!entity) return { success: false, reason: 'entity not found' };
        try {
            let entityId = String(entity.uuid);
            let currentHand = getMainHandItem(entity);
            if (isStackEmpty(currentHand)) {
                return { success: false, reason: 'main hand empty' };
            }
            let manager = GiftPoolManager.getInstance();
            let pool = getPoolSafe(manager, entityId);
            let stowedName = getStackDisplayName(currentHand) || '物品';
            if (getPoolSize(pool) >= GiftPoolManager.MAX_POOL_SIZE) {
                return { success: false, reason: 'backpack full' };
            }
            let stowedRecord = GiftPoolManager.stackToGiftRecord(currentHand, 'self_hand');
            if (!stowedRecord) {
                return { success: false, reason: 'serialization failed' };
            }
            addPoolItem(pool, stowedRecord);
            setMainHandItem(entity, getEmptyStack());
            let server = getServer();
            if (server) manager.save(server);
            console.info('[CreatureChat-Backpack] (Direct) NPC ' + entityId + ' 将手持物品收回背包: ' + stowedName);
            return { success: true, item: stowedName };
        } catch (err) {
            console.error('[CreatureChat-Backpack] executeDirectStowItem error: ' + err);
            return { success: false, reason: String(err) };
        }
    }

    if (typeof global !== 'undefined') {
        global.cchatBackpack = global.cchatBackpack || {};
        global.cchatBackpack.stowItem = executeDirectStowItem;
        global.cchatBackpack.holdItem = executeDirectHoldItem;
        global.cchatBackpack.getMainHandItem = getMainHandItem;
        global.cchatBackpack.setMainHandItem = setMainHandItem;
        global.cchatBackpack.getEmptyStack = getEmptyStack;
    }

    if (KubeJSEventHelper && KubeJSEventHelper.registerCustomInteraction) {
        KubeJSEventHelper.registerCustomInteraction(
            'cchat:stow_hand_btn',
            '收起手持物',
            function (inputJson) {
                let data = JSON.parse(inputJson || '{}');
                let entityId = data.npcId;
                let entity = getEntityByUuid(entityId);
                if (!entity) return '未找到该实体。';

                let currentHand = getMainHandItem(entity);
                if (isStackEmpty(currentHand)) {
                    return '当前手上没有拿任何物品。';
                }

                let manager = GiftPoolManager.getInstance();
                let pool = getPoolSafe(manager, entityId);
                let stowedName = getStackDisplayName(currentHand) || '物品';

                if (getPoolSize(pool) >= GiftPoolManager.MAX_POOL_SIZE) {
                    return '背包空间已满，无法收纳。';
                }
                let stowedRecord = GiftPoolManager.stackToGiftRecord(currentHand, 'self_hand');
                if (stowedRecord) {
                    addPoolItem(pool, stowedRecord);
                    setMainHandItem(entity, getEmptyStack());
                    let server = getServer();
                    if (server) manager.save(server);
                    return '已将【' + stowedName + '】收纳进背包。';
                }
                return '收起失败。';
            },
            function (stateJson) {
                return 'true'; // 面板可见
            },
            function (stateJson) {
                // 仅当 NPC 手上有物品时按钮可用
                try {
                    let state = JSON.parse(stateJson || '{}');
                    let hand = state.mainHandName || state.mainHandId;
                    return JSON.stringify(!!hand && hand !== 'air' && hand !== 'minecraft:air');
                } catch (e) {
                    return 'true';
                }
            },
            '令 NPC 将手中持有的物品收回背包',
            '手中持有物品时可用'
        );
    }

    console.info('[CreatureChat-Backpack] 成功注册物品拿取、丢出与收回动作 (cchat:hold_item, cchat:drop_item, cchat:stow_item, cchat:stow_hand_btn)');
})();
