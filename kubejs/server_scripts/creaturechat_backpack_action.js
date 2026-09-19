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
    function findVisiblePoolItem(pool, visibleSlot) {
        if (!pool || visibleSlot < 1) return null;
        let visible = 0;
        let seenItemIds = {};
        let poolSize = getPoolSize(pool);
        for (let i = 0; i < poolSize; i++) {
            let rec = getPoolItem(pool, i);
            if (!rec) continue;
            let itemKey = rec.itemId ? String(rec.itemId) : 'unknown';
            if (seenItemIds[itemKey]) continue;
            seenItemIds[itemKey] = true;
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

    const register = (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.registerExtensionAction)
        ? CreatureChatEvents.registerExtensionAction
        : (KubeJSEventHelper ? KubeJSEventHelper.registerExtensionAction : null);

    if (!register) {
        console.warn('[CreatureChat-Backpack] 无法获取 registerExtensionAction 注册方法，跳过动作注册。');
        return;
    }

    /**
     * 动作 1: cchat:hold_item
     * 意图: 从 NPC 的礼物背包中取出指定物品拿在手上（主手），若手上已有物品则先自动收回背包
     */
    register(
        ACTION_NAMESPACE,
        'hold_item',
        'STRING',
        'Take items from your backpack and hold in your main hand. Specify the 1-based visible item-kind number (empty slots ignored) and optional count (argument: e.g. "3" for one, or "3 5" for item 3, count 5). If backpack items or item numbers are unknown, you MUST call cchat:self_inventory first.',
        context => {
            try {
                let entityId = context.entityId();
                let entity = getEntityByUuid(entityId);
                if (!entity) return result(false, 'entity not found', '未找到实体目标');

                let rawArg = '';
                try {
                    if (typeof context.stringArgument === 'function') {
                        rawArg = String(context.stringArgument() || '');
                    } else if (context.stringArgument) {
                        rawArg = String(context.stringArgument);
                    } else if (context.argument) {
                        rawArg = typeof context.argument === 'function' ? String(context.argument() || '') : String(context.argument);
                    }
                } catch (e) {
                    rawArg = '';
                }

                rawArg = rawArg.trim();
                // 去除可能的外层双引号
                if (rawArg.startsWith('"') && rawArg.endsWith('"') && rawArg.length >= 2) {
                    rawArg = rawArg.substring(1, rawArg.length - 1).trim();
                }

                if (!rawArg) {
                    return result(false, 'missing argument', '请指定要从背包拿出的可见物品序号与数量 (例如 "3" 或 "3 5")');
                }

                let manager = GiftPoolManager.getInstance();
                let pool = getPoolSafe(manager, entityId);
                if (isPoolEmpty(pool)) {
                    return result(false, 'backpack empty', '背包为空，没有任何物品');
                }

                let targetRecord = null;
                let targetIndex = -1;
                let poolSize = getPoolSize(pool);
                let requestedCount = 1;

                // 解析数字参数：第一个数字为 self_inventory 显示的唯一物品种类序号，
                // 第二个数字（若有）为数量。显示序号不是底层 List 下标。
                let numbers = rawArg.match(/\d+/g);
                if (numbers && numbers.length > 0) {
                    let slotNum = parseInt(numbers[0], 10);
                    if (numbers.length > 1) {
                        let parsedCnt = parseInt(numbers[1], 10);
                        if (parsedCnt > 0) requestedCount = parsedCnt;
                    }
                    if (slotNum >= 1) {
                        let visibleMatch = findVisiblePoolItem(pool, slotNum);
                        if (visibleMatch) {
                            targetIndex = visibleMatch.index;
                            targetRecord = visibleMatch.record;
                        }
                    } else if (slotNum === 0 && poolSize > 0) {
                        // 0-based 容错：0 仍表示第一个非空物品。
                        let firstVisible = findVisiblePoolItem(pool, 1);
                        if (firstVisible) {
                            targetIndex = firstVisible.index;
                            targetRecord = firstVisible.record;
                        }
                    }
                }

                // 次级兜底：若数字未命中槽位，按物品名/关键词精确查找
                if (!targetRecord) {
                    let kwLower = rawArg.toLowerCase();
                    for (let i = 0; i < poolSize; i++) {
                        let rec = getPoolItem(pool, i);
                        if (!rec) continue;
                        let dName = rec.displayName ? String(rec.displayName).toLowerCase() : '';
                        let iId = rec.itemId ? String(rec.itemId).toLowerCase() : '';
                        if (dName.indexOf(kwLower) !== -1 || iId.indexOf(kwLower) !== -1) {
                            targetIndex = i;
                            targetRecord = rec;
                            // 如果关键词携带了数量（例如 numbers 包含数量）
                            if (numbers && numbers.length > 0) {
                                let parsedCnt = parseInt(numbers[0], 10);
                                if (parsedCnt > 0) requestedCount = parsedCnt;
                            }
                            break;
                        }
                    }
                }

                if (!targetRecord || targetIndex < 0) {
                    return result(false, 'item not found in backpack: ' + rawArg, '背包里没有找到序号或物品【' + rawArg + '】');
                }

                // 决定实际拿出的数量（不能超过背包记录拥有数量）
                let maxPossible = targetRecord.count || 1;
                let takeCount = Math.min(requestedCount, maxPossible);
                if (takeCount <= 0) takeCount = 1;

                let recordToHold = null;
                let now = Date.now();
                if (targetRecord.count > takeCount) {
                    targetRecord.count = targetRecord.count - takeCount;
                    targetRecord.lastModifiedAt = now;
                    let sourcePlayer = targetRecord.sourcePlayer || targetRecord.givenByPlayerUuid || '';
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

                // 转换出对应的 ItemStack
                let stackToHold = GiftPoolManager.giftRecordToStack(recordToHold);
                if (isStackEmpty(stackToHold)) {
                    return result(false, 'failed to instantiate item stack', '物品生成失败');
                }
                try {
                    if (typeof stackToHold.setCount === 'function') {
                        stackToHold.setCount(takeCount);
                    } else if (stackToHold.count !== undefined) {
                        stackToHold.count = takeCount;
                    }
                } catch (e) {}

                // 检查当前手持物品，若已有物品则先存入背包
                let currentHand = getMainHandItem(entity);
                let stowedNotice = '';
                if (!isStackEmpty(currentHand)) {
                    let stowedRecord = GiftPoolManager.stackToGiftRecord(currentHand, 'self_hand');
                    if (stowedRecord) {
                        addPoolItem(pool, stowedRecord);
                        let oldName = getStackDisplayName(currentHand);
                        stowedNotice = '已将手上的【' + (oldName || '原有物品') + '】收回背包，';
                    }
                }

                // 装备新物品到主手
                setMainHandItem(entity, stackToHold);

                // Reimu's feed quest consumes this handoff and starts its
                // server-side waiting/eating state machine for eligible YH food.
                try {
                    let quest = typeof global !== 'undefined' ? global.reimuFeedQuest : null;
                    if (quest && typeof quest.heldFoodCallback === 'function') {
                        let handoffSource = targetRecord.sourcePlayer || targetRecord.givenByPlayerUuid || '';
                        // Items placed through the CreatureChat backpack GUI can
                        // carry the marker "ui" instead of the actual donor.
                        // The action context still knows who is speaking, so
                        // use that player as the attribution fallback.
                        if (!handoffSource || handoffSource === 'ui' || handoffSource === 'self_hand') {
                            try {
                                let contextPlayer = '';
                                if (typeof context.playerId === 'function') contextPlayer = String(context.playerId() || '');
                                else if (context.playerId) contextPlayer = String(context.playerId);
                                if (contextPlayer) handoffSource = contextPlayer;
                            } catch (sourceErr) {}
                        }
                        quest.heldFoodCallback(entity, stackToHold, {
                            itemId: targetRecord.itemId,
                            count: takeCount,
                            displayName: targetRecord.displayName || '',
                            snbt: targetRecord.snbt || '',
                            sourcePlayer: handoffSource
                        });
                    }
                } catch (feedErr) {
                    console.warn('[CreatureChat-Backpack] 灵梦投喂状态机连接失败: ' + feedErr);
                }

                // 保存背包状态
                let server = getServer();
                if (server) manager.save(server);

                let heldName = getStackDisplayName(stackToHold) || targetRecord.displayName || rawArg;
                let countStr = takeCount > 1 ? (takeCount + 'x ') : '';
                console.info('[CreatureChat-Backpack] NPC ' + entityId + ' 从背包拿出了物品: ' + countStr + heldName);
                return result(true, 'holding ' + countStr + heldName, stowedNotice + '从背包拿出了 ' + countStr + '【' + heldName + '】拿在手上');
            } catch (err) {
                console.error('[CreatureChat-Backpack] hold_item 动作执行异常: ' + err);
                return result(false, 'error: ' + err, '从背包拿取物品时发生错误');
            }
        }
    );

    /**
     * 动作 2: cchat:stow_item
     * 意图: 把 NPC 当前主手持有的物品收回礼物背包，使手保持空手
     */
    register(
        ACTION_NAMESPACE,
        'stow_item',
        'NONE',
        'Put the item currently held in your main hand back into your backpack/stored gifts, leaving your main hand empty.',
        context => {
            try {
                let entityId = context.entityId();
                let entity = getEntityByUuid(entityId);
                if (!entity) return result(false, 'entity not found', '未找到实体目标');

                let currentHand = getMainHandItem(entity);
                if (isStackEmpty(currentHand)) {
                    return result(false, 'main hand already empty', '手上当前没有拿着任何物品');
                }

                let manager = GiftPoolManager.getInstance();
                let pool = getPoolSafe(manager, entityId);
                let stowedName = getStackDisplayName(currentHand) || '物品';

                if (getPoolSize(pool) >= GiftPoolManager.MAX_POOL_SIZE) {
                    return result(false, 'backpack full', '背包已满，无法收回物品');
                }

                let stowedRecord = GiftPoolManager.stackToGiftRecord(currentHand, 'self_hand');
                if (!stowedRecord) {
                    return result(false, 'failed to record item', '手持物品序列化失败');
                }
                addPoolItem(pool, stowedRecord);

                // 清空主手
                setMainHandItem(entity, getEmptyStack());

                // 保存背包
                let server = getServer();
                if (server) manager.save(server);

                console.info('[CreatureChat-Backpack] NPC ' + entityId + ' 将手持物品收回背包: ' + stowedName);
                return result(true, 'stowed ' + stowedName, '把手上的【' + stowedName + '】收回了背包');
            } catch (err) {
                console.error('[CreatureChat-Backpack] stow_item 动作执行异常: ' + err);
                return result(false, 'error: ' + err, '收起物品时发生错误');
            }
        }
    );

    /**
     * 动作 3: cchat:drop_item
     * 意图: 把 NPC 当前主手持有的物品以原版丢弃形式抛向对话玩家
     */
    register(
        ACTION_NAMESPACE,
        'drop_item',
        'NONE',
        'Drop the item currently held in your main hand into the world, throwing it towards the player you are talking to (like a player drops an item). Your main hand will become empty.',
        context => {
            try {
                let entityId = context.entityId();
                let entity = getEntityByUuid(entityId);
                if (!entity) return result(false, 'entity not found', '未找到实体目标');

                let currentHand = getMainHandItem(entity);
                if (isStackEmpty(currentHand)) {
                    return result(false, 'main hand already empty', '手上当前没有拿着任何物品，无法丢出');
                }

                let droppedName = getStackDisplayName(currentHand) || '物品';
                let count = 1;
                try {
                    if (typeof currentHand.getCount === 'function') count = currentHand.getCount();
                    else if (currentHand.count !== undefined) count = currentHand.count;
                } catch (e) {}

                // 清空主手
                setMainHandItem(entity, getEmptyStack());

                // 获取对话目标玩家
                let playerId = '';
                try {
                    if (typeof context.playerId === 'function') playerId = String(context.playerId() || '');
                    else if (context.playerId) playerId = String(context.playerId);
                } catch (e) {}
                let targetPlayer = getPlayerByUuid(playerId);

                // 类似原版玩家丢出物品
                dropItemTowards(entity, currentHand, targetPlayer);

                let countStr = count > 1 ? (count + 'x ') : '';
                console.info('[CreatureChat-Backpack] NPC ' + entityId + ' 丢出了手中的物品: ' + countStr + droppedName);
                return result(true, 'dropped ' + countStr + droppedName, '把手中的 ' + countStr + '【' + droppedName + '】扔给了你');
            } catch (err) {
                console.error('[CreatureChat-Backpack] drop_item 动作执行异常: ' + err);
                return result(false, 'error: ' + err, '丢出物品时发生错误');
            }
        }
    );

    /**
     * 互动面板自定义按钮: 收起手持物
     */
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
