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
    function getRecordItemKey(record) {
        let itemId = record.itemId ? String(record.itemId) : 'unknown';
        try {
            let stack = GiftPoolManager.giftRecordToStack(record);
            if (isStackEmpty(stack)) return itemId;
            let compat = Java.loadClass('com.owlmaddie.items.ItemStackCompat');
            let enchantments = compat.getEnchantments(stack);
            if (enchantments && !enchantments.isEmpty()) {
                let parts = [];
                for (let i = 0; i < enchantments.size(); i++) parts.push(String(enchantments.get(i)));
                return itemId + ' [' + parts.join(', ') + ']';
            }
        } catch (e) {}
        return itemId;
    }

    function findVisiblePoolItem(pool, visibleSlot) {
        if (!pool || visibleSlot < 1) return null;
        let visible = 0;
        let seenItemKeys = Object.create(null);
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

    const HAND_TRANSACTION_KEY = 'cchat_hand_transaction';
    const handTransactions = {};

    function entityUuidString(entity) {
        try { return entity && entity.uuid ? String(entity.uuid) : ''; } catch (e) { return ''; }
    }

    function persistentGetString(entity, key) {
        try {
            let data = entity && entity.persistentData;
            if (!data) return '';
            if (typeof data.getString === 'function') return String(data.getString(key) || '');
            if (data[key] !== undefined && data[key] !== null) return String(data[key]);
        } catch (e) {}
        return '';
    }

    function persistentPutString(entity, key, value) {
        try {
            let data = entity && entity.persistentData;
            if (!data) return false;
            if (typeof data.putString === 'function') {
                data.putString(key, String(value || ''));
                return true;
            }
            data[key] = String(value || '');
            return true;
        } catch (e) { return false; }
    }

    function persistentRemove(entity, key) {
        try {
            let data = entity && entity.persistentData;
            if (!data) return false;
            if (typeof data.remove === 'function') {
                data.remove(key);
                return true;
            }
            delete data[key];
            return true;
        } catch (e) { return false; }
    }

    function stackCount(stack) {
        if (!stack) return 0;
        try {
            if (typeof stack.getCount === 'function') return Number(stack.getCount());
            if (stack.count !== undefined) return Number(stack.count);
        } catch (e) {}
        return 1;
    }

    function stackItemId(stack) {
        if (isStackEmpty(stack)) return '';
        try {
            if (stack.id !== undefined) return String(stack.id);
        } catch (e) {}
        try {
            if (typeof stack.getId === 'function') return String(stack.getId());
        } catch (e2) {}
        try {
            if (typeof stack.getItem === 'function') {
                let item = stack.getItem();
                if (item) {
                    if (typeof item.getId === 'function') return String(item.getId());
                    return String(item);
                }
            }
        } catch (e3) {}
        return '';
    }

    function stackSnbt(stack) {
        if (isStackEmpty(stack)) return '';
        try {
            if (typeof stack.save === 'function') {
                let CompoundTag = Java.loadClass('net.minecraft.nbt.CompoundTag');
                return String(stack.save(new CompoundTag()));
            }
        } catch (e) {}
        try {
            if (stack.snbt !== undefined) return String(stack.snbt || '');
        } catch (e2) {}
        return '';
    }

    function stackFingerprint(stack) {
        if (isStackEmpty(stack)) return '';
        return JSON.stringify({ item_id: stackItemId(stack), count: stackCount(stack), snbt: stackSnbt(stack) });
    }

    function copyStack(stack) {
        if (isStackEmpty(stack)) return getEmptyStack();
        try {
            if (typeof stack.copy === 'function') return stack.copy();
        } catch (e) {}
        return stack;
    }

    function setStackCount(stack, count) {
        try {
            if (typeof stack.setCount === 'function') {
                stack.setCount(Math.max(0, Number(count) || 0));
                return true;
            }
            if (stack.count !== undefined) {
                stack.count = Math.max(0, Number(count) || 0);
                return true;
            }
        } catch (e) {}
        return false;
    }

    function recordPlain(record) {
        if (!record) return null;
        return {
            itemId: record.itemId ? String(record.itemId) : '',
            count: Math.max(1, Number(record.count || 1)),
            displayName: record.displayName ? String(record.displayName) : '',
            snbt: record.snbt ? String(record.snbt) : '',
            sourcePlayer: record.sourcePlayer || record.givenByPlayerUuid || 'ui',
            timestamp: Number(record.timestamp || Date.now())
        };
    }

    function recordFromPlain(record) {
        if (!record || !record.itemId || !GiftRecordClass) return null;
        try {
            return new GiftRecordClass(
                record.itemId,
                Math.max(1, Number(record.count || 1)),
                record.displayName || record.itemId,
                record.snbt || '',
                record.sourcePlayer || 'ui',
                Number(record.timestamp || Date.now())
            );
        } catch (e) { return null; }
    }

    function readHandTransaction(entity) {
        let id = entityUuidString(entity);
        if (!id) return null;
        let raw = persistentGetString(entity, HAND_TRANSACTION_KEY);
        if (raw) {
            try {
                let parsed = JSON.parse(raw);
                if (parsed && parsed.tx_id) {
                    handTransactions[id] = parsed;
                    return parsed;
                }
            } catch (e) {}
        }
        return handTransactions[id] || null;
    }

    function writeHandTransaction(entity, tx) {
        let id = entityUuidString(entity);
        if (!id || !tx) return false;
        handTransactions[id] = tx;
        if (!entity || !entity.persistentData) return true;
        return persistentPutString(entity, HAND_TRANSACTION_KEY, JSON.stringify(tx));
    }

    function clearHandTransaction(entity) {
        let id = entityUuidString(entity);
        if (id) delete handTransactions[id];
        persistentRemove(entity, HAND_TRANSACTION_KEY);
    }

    function saveGiftPool(server) {
        try {
            let manager = GiftPoolManager.getInstance();
            if (server && manager && typeof manager.save === 'function') manager.save(server);
        } catch (e) {}
    }

    function poolForEntity(entity) {
        try {
            return getPoolSafe(GiftPoolManager.getInstance(), entityUuidString(entity));
        } catch (e) { return null; }
    }

    function addRecordToPool(entity, record) {
        if (!record) return false;
        let pool = poolForEntity(entity);
        if (!pool || getPoolSize(pool) >= GiftPoolManager.MAX_POOL_SIZE) return false;
        addPoolItem(pool, recordFromPlain(record) || record);
        return true;
    }

    function removeStashedRecord(entity, tx) {
        if (!tx || !tx.stashed_pool_marker) return false;
        let pool = poolForEntity(entity);
        if (!pool) return false;
        for (let i = getPoolSize(pool) - 1; i >= 0; i--) {
            let record = getPoolItem(pool, i);
            if (record && String(record.sourcePlayer || '') === String(tx.stashed_pool_marker)) {
                removePoolItem(pool, i);
                return true;
            }
        }
        return false;
    }

    function decrementSourceRecord(pool, index, record, count) {
        if (!pool || index < 0 || !record) return null;
        let available = Math.max(1, Number(record.count || 1));
        let take = Math.min(Math.max(1, Number(count || 1)), available);
        let held = recordPlain(record);
        held.count = take;
        if (available > take) {
            record.count = available - take;
            record.lastModifiedAt = Date.now();
        } else {
            removePoolItem(pool, index);
        }
        return held;
    }

    function restoreSourceRecord(pool, index, original, held) {
        if (!pool || !original) return false;
        if (index >= 0 && index < getPoolSize(pool)) {
            let current = getPoolItem(pool, index);
            if (current && current.itemId === original.itemId) {
                current.count = Number(current.count || 0) + Number(held && held.count || original.count || 1);
                return true;
            }
        }
        addPoolItem(pool, recordFromPlain(original));
        return true;
    }

    function makeTxId(owner) {
        return String(owner || 'hand') + ':' + Date.now() + ':' + Math.floor(Math.random() * 1000000);
    }

    function rollbackForeignTransaction(entity, owner) {
        let active = readHandTransaction(entity);
        if (!active || active.owner === owner) return { success: true, transaction: active };
        let rolled = rollbackHandTransaction(entity, active.tx_id, 'foreign_hand_operation');
        return rolled && rolled.success ? { success: true, transaction: null } : rolled;
    }

    function beginHandTransaction(entity, owner, options) {
        options = options || {};
        if (!entity) return { success: false, reason: 'ENTITY_REQUIRED' };
        let actorUuid = entityUuidString(entity);
        let foreign = rollbackForeignTransaction(entity, String(owner || 'hand'));
        if (!foreign.success) return foreign;

        let active = readHandTransaction(entity);
        if (active && active.owner === String(owner || 'hand')) {
            return { success: true, tx_id: active.tx_id, leased_fingerprint: active.leased_fingerprint, reused: true };
        }

        let pool = poolForEntity(entity);
        let sourceIndex = options.poolIndex === undefined ? -1 : Number(options.poolIndex);
        let sourceRecord = options.sourceRecord || null;
        if (sourceIndex >= 0 && pool) sourceRecord = getPoolItem(pool, sourceIndex) || sourceRecord;
        let stackToHold = options.stackToHold || options.stack || null;
        let heldRecord = recordPlain(options.leasedRecord || sourceRecord);
        let sourceSnapshot = recordPlain(sourceRecord);
        let sourceOriginalCount = sourceSnapshot ? sourceSnapshot.count : 0;
        if (!stackToHold && heldRecord) {
            try { stackToHold = GiftPoolManager.giftRecordToStack(recordFromPlain(heldRecord)); } catch (e) {}
        }
        if (!stackToHold || isStackEmpty(stackToHold)) return { success: false, reason: 'LEASED_STACK_EMPTY' };
        stackToHold = copyStack(stackToHold);
        if (options.count !== undefined) setStackCount(stackToHold, Math.max(1, Number(options.count)));
        let leasedCount = stackCount(stackToHold);
        if (!heldRecord) {
            try { heldRecord = recordPlain(GiftPoolManager.stackToGiftRecord(stackToHold, options.sourcePlayer || 'self_hand')); } catch (e2) {}
        }
        if (heldRecord) heldRecord.count = leasedCount;

        let currentHand = getMainHandItem(entity);
        let originalStashed = null;
        if (!isStackEmpty(currentHand) && !options.existingHand) {
            originalStashed = recordPlain(GiftPoolManager.stackToGiftRecord(currentHand, 'self_hand'));
            if (!originalStashed) return { success: false, reason: 'ORIGINAL_HAND_SERIALIZATION_FAILED' };
            if (!pool || getPoolSize(pool) >= GiftPoolManager.MAX_POOL_SIZE) return { success: false, reason: 'BACKPACK_FULL' };
        }

        let sourceRemoved = false;
        if (sourceSnapshot && sourceIndex >= 0 && pool) {
            let actual = getPoolItem(pool, sourceIndex);
            if (!actual || String(actual.itemId) !== String(sourceSnapshot.itemId)) {
                return { success: false, reason: 'SOURCE_RECORD_CHANGED' };
            }
            let resultRecord = decrementSourceRecord(pool, sourceIndex, actual, leasedCount);
            if (!resultRecord) return { success: false, reason: 'SOURCE_RECORD_UNAVAILABLE' };
            heldRecord = resultRecord;
            sourceRemoved = true;
        }

        let txId = makeTxId(owner);
        if (originalStashed) {
            let stashRecord = recordFromPlain(originalStashed);
            if (stashRecord) {
                stashRecord.sourcePlayer = 'cchat_hand_stash:' + txId;
                addPoolItem(pool, stashRecord);
            }
        }
        if (!setMainHandItem(entity, stackToHold)) {
            if (originalStashed) removePoolItem(pool, getPoolSize(pool) - 1);
            if (sourceRemoved) restoreSourceRecord(pool, sourceIndex, sourceSnapshot, heldRecord);
            return { success: false, reason: 'MAIN_HAND_WRITE_FAILED' };
        }

        let tx = {
            tx_id: txId,
            owner: String(owner || 'hand'),
            actor_uuid: actorUuid,
            leased_fingerprint: stackFingerprint(stackToHold),
            leased_record: heldRecord,
            source_record: sourceSnapshot,
            original_stashed: originalStashed,
            stashed_pool_marker: originalStashed ? 'cchat_hand_stash:' + txId : '',
            returned_to_pool: false,
            committed_count: 0,
            created_at: Date.now()
        };
        if (!writeHandTransaction(entity, tx)) {
            setMainHandItem(entity, currentHand || getEmptyStack());
            if (originalStashed) {
                let p = poolForEntity(entity);
                if (p) removePoolItem(p, getPoolSize(p) - 1);
            }
            if (sourceRemoved) restoreSourceRecord(pool, sourceIndex, sourceSnapshot, heldRecord);
            return { success: false, reason: 'LEASE_PERSIST_FAILED' };
        }
        saveGiftPool(getServer());
        return { success: true, tx_id: tx.tx_id, leased_fingerprint: tx.leased_fingerprint, transaction: tx };
    }

    function commitHandTransaction(entity, txId, consumeCount) {
        let tx = readHandTransaction(entity);
        if (!tx || tx.tx_id !== String(txId || '')) return { success: false, reason: 'HAND_TRANSACTION_NOT_FOUND' };
        let hand = getMainHandItem(entity);
        if (stackFingerprint(hand) !== tx.leased_fingerprint) return { success: false, reason: 'HAND_ITEM_CHANGED', tx_id: tx.tx_id };
        let available = stackCount(hand);
        let consume = Math.max(1, Number(consumeCount || 1));
        if (consume > available) return { success: false, reason: 'HAND_COUNT_CHANGED', tx_id: tx.tx_id };
        let remaining = available - consume;
        tx.committed_count = Number(tx.committed_count || 0) + consume;
        tx.leased_record = tx.leased_record || {};
        tx.leased_record.count = remaining;
        if (remaining > 0) {
            if (!setStackCount(hand, remaining)) return { success: false, reason: 'MAIN_HAND_WRITE_FAILED', tx_id: tx.tx_id };
            tx.leased_fingerprint = stackFingerprint(hand);
            writeHandTransaction(entity, tx);
            return { success: true, tx_id: tx.tx_id, consumed: consume, remaining: remaining };
        }

        if (!setMainHandItem(entity, getEmptyStack())) return { success: false, reason: 'MAIN_HAND_CLEAR_FAILED', tx_id: tx.tx_id };
        if (tx.original_stashed) {
            removeStashedRecord(entity, tx);
            let restored = null;
            try { restored = GiftPoolManager.giftRecordToStack(recordFromPlain(tx.original_stashed)); } catch (e) {}
            if (restored && !isStackEmpty(restored) && setMainHandItem(entity, restored)) {
                clearHandTransaction(entity);
                saveGiftPool(getServer());
                return { success: true, tx_id: tx.tx_id, consumed: consume, remaining: 0, restored: true };
            }
            addRecordToPool(entity, tx.original_stashed);
        }
        clearHandTransaction(entity);
        saveGiftPool(getServer());
        return { success: true, tx_id: tx.tx_id, consumed: consume, remaining: 0, restored: false };
    }

    function rollbackHandTransaction(entity, txId, reason) {
        let tx = readHandTransaction(entity);
        if (!tx || tx.tx_id !== String(txId || '')) return { success: false, reason: 'HAND_TRANSACTION_NOT_FOUND' };
        let hand = getMainHandItem(entity);
        let ownsHand = stackFingerprint(hand) === tx.leased_fingerprint;
        let handEmpty = isStackEmpty(hand);
        if (!tx.returned_to_pool && tx.leased_record && tx.leased_record.count > 0 && tx.source_record) {
            if (!addRecordToPool(entity, tx.leased_record)) return { success: false, reason: 'ROLLBACK_POOL_FULL', tx_id: tx.tx_id };
            tx.returned_to_pool = true;
            writeHandTransaction(entity, tx);
        }
        if (ownsHand || handEmpty) {
            if (ownsHand) setMainHandItem(entity, getEmptyStack());
            if (tx.original_stashed) {
                removeStashedRecord(entity, tx);
                let restored = null;
                try { restored = GiftPoolManager.giftRecordToStack(recordFromPlain(tx.original_stashed)); } catch (e) {}
                if (restored && !isStackEmpty(restored)) setMainHandItem(entity, restored);
            }
        }
        clearHandTransaction(entity);
        saveGiftPool(getServer());
        return { success: true, tx_id: tx.tx_id, reason: reason || 'rollback', hand_preserved: !(ownsHand || handEmpty) };
    }

    function getHandTransaction(entity) {
        return readHandTransaction(entity);
    }

    function executeDirectHoldItem(entity, itemIdentifier, requestedCount, player) {
        if (!entity) return { success: false, reason: 'entity not found' };
        try {
            let entityId = entityUuidString(entity);
            let manager = GiftPoolManager.getInstance();
            let pool = getPoolSafe(manager, entityId);
            if (isPoolEmpty(pool)) return { success: false, reason: 'backpack empty' };
            let poolSize = getPoolSize(pool);
            let targetIndex = -1;
            let targetRecord = null;
            let reqCnt = (typeof requestedCount === 'number' && requestedCount > 0) ? requestedCount : 1;
            if (itemIdentifier && typeof itemIdentifier === 'object' && itemIdentifier.poolIndex !== undefined) {
                let pIdx = parseInt(itemIdentifier.poolIndex, 10);
                if (pIdx >= 0 && pIdx < poolSize) { targetIndex = pIdx; targetRecord = getPoolItem(pool, pIdx); }
            } else if (typeof itemIdentifier === 'number') {
                let visible = findVisiblePoolItem(pool, itemIdentifier);
                if (visible) { targetIndex = visible.index; targetRecord = visible.record; }
                if (!targetRecord && itemIdentifier >= 0 && itemIdentifier < poolSize) { targetIndex = itemIdentifier; targetRecord = getPoolItem(pool, itemIdentifier); }
            } else if (typeof itemIdentifier === 'string' && itemIdentifier.trim()) {
                let raw = itemIdentifier.trim();
                let nums = raw.match(/\d+/g);
                if (nums && nums.length) {
                    let visible = findVisiblePoolItem(pool, parseInt(nums[0], 10));
                    if (visible) { targetIndex = visible.index; targetRecord = visible.record; }
                }
                if (!targetRecord) {
                    let lower = raw.toLowerCase();
                    for (let i = 0; i < poolSize; i++) {
                        let rec = getPoolItem(pool, i);
                        if (!rec) continue;
                        let name = rec.displayName ? String(rec.displayName).toLowerCase() : '';
                        let id = rec.itemId ? String(rec.itemId).toLowerCase() : '';
                        if (name.indexOf(lower) !== -1 || id.indexOf(lower) !== -1) { targetIndex = i; targetRecord = rec; break; }
                    }
                }
            }
            if (!targetRecord || targetIndex < 0) return { success: false, reason: 'item not found' };
            let takeCount = Math.min(reqCnt, Math.max(1, Number(targetRecord.count || 1)));
            let stackToHold = null;
            try { stackToHold = GiftPoolManager.giftRecordToStack(targetRecord); } catch (e) {}
            if (isStackEmpty(stackToHold)) return { success: false, reason: 'failed to create stack' };
            setStackCount(stackToHold, takeCount);
            let owner = 'jev:' + entityId;
            let txResult = beginHandTransaction(entity, owner, {
                poolIndex: targetIndex,
                sourceRecord: targetRecord,
                stackToHold: stackToHold,
                count: takeCount,
                sourcePlayer: targetRecord.sourcePlayer || targetRecord.givenByPlayerUuid || 'ui'
            });
            if (!txResult.success) return txResult;
            try {
                let quest = typeof global !== 'undefined' ? global.reimuFeedQuest : null;
                if (quest && typeof quest.heldFoodCallback === 'function') {
                    let handoffSource = targetRecord.sourcePlayer || targetRecord.givenByPlayerUuid || '';
                    if ((!handoffSource || handoffSource === 'ui' || handoffSource === 'self_hand') && player) handoffSource = String(player.uuid || '');
                    quest.heldFoodCallback(entity, stackToHold, {
                        tx_id: txResult.tx_id,
                        itemId: targetRecord.itemId,
                        count: takeCount,
                        displayName: targetRecord.displayName || '',
                        snbt: targetRecord.snbt || '',
                        sourcePlayer: handoffSource
                    });
                }
            } catch (feedErr) { console.warn('[CreatureChat-Backpack] 灵梦投喂状态机连接失败: ' + feedErr); }
            saveGiftPool(getServer());
            return { success: true, item: getStackDisplayName(stackToHold) || targetRecord.displayName || 'item', count: takeCount, tx_id: txResult.tx_id };
        } catch (err) {
            console.error('[CreatureChat-Backpack] executeDirectHoldItem error: ' + err);
            return { success: false, reason: String(err) };
        }
    }

    function executeDirectStowItem(entity) {
        if (!entity) return { success: false, reason: 'entity not found' };
        try {
            let active = readHandTransaction(entity);
            if (active) {
                let rolled = rollbackHandTransaction(entity, active.tx_id, 'direct_stow');
                if (!rolled.success) return rolled;
            }
            let currentHand = getMainHandItem(entity);
            if (isStackEmpty(currentHand)) return { success: false, reason: 'main hand empty' };
            let pool = poolForEntity(entity);
            if (!pool || getPoolSize(pool) >= GiftPoolManager.MAX_POOL_SIZE) return { success: false, reason: 'backpack full' };
            let record = GiftPoolManager.stackToGiftRecord(currentHand, 'self_hand');
            if (!record) return { success: false, reason: 'serialization failed' };
            addPoolItem(pool, record);
            setMainHandItem(entity, getEmptyStack());
            saveGiftPool(getServer());
            return { success: true, item: getStackDisplayName(currentHand) || 'item' };
        } catch (err) {
            console.error('[CreatureChat-Backpack] executeDirectStowItem error: ' + err);
            return { success: false, reason: String(err) };
        }
    }

    if (typeof global !== 'undefined') {
        global.cchatBackpack = global.cchatBackpack || {};
        global.cchatBackpack.beginHandTransaction = beginHandTransaction;
        global.cchatBackpack.commitHandTransaction = commitHandTransaction;
        global.cchatBackpack.rollbackHandTransaction = rollbackHandTransaction;
        global.cchatBackpack.getHandTransaction = getHandTransaction;
        global.cchatBackpack.stowItem = executeDirectStowItem;
        global.cchatBackpack.holdItem = executeDirectHoldItem;
        global.cchatBackpack.getMainHandItem = getMainHandItem;
        global.cchatBackpack.setMainHandItem = setMainHandItem;
        global.cchatBackpack.getEmptyStack = getEmptyStack;
    }

    // Standalone recipe deployments may opt in before this script loads.
    const chatActionsEnabled = typeof global !== 'undefined' && global.cchatBackpackChatActionsEnabled === true;
    const register = !chatActionsEnabled ? null : (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.registerExtensionAction)
        ? CreatureChatEvents.registerExtensionAction
        : (KubeJSEventHelper ? KubeJSEventHelper.registerExtensionAction : null);

    /**
     * 动作 1: cchat:hold_item
     * 意图: 从 NPC 的礼物背包中取出指定物品拿在手上（主手），若手上已有物品则先自动收回背包
     */
    if (register) register(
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

                // All main-hand mutations use the transaction API. The legacy
                // code below remains as a compatibility fallback in old hosts,
                // but is unreachable when the API is available.
                if (typeof executeDirectHoldItem === 'function') {
                    let direct = executeDirectHoldItem(entity, rawArg, requestedCount, null);
                    if (direct && direct.success) {
                        let countText = direct.count && direct.count > 1 ? (direct.count + 'x ') : '';
                        return result(true, 'holding ' + countText + (direct.item || rawArg), '从背包拿出了 ' + countText + '【' + (direct.item || rawArg) + '】拿在手上');
                    }
                    return result(false, direct && direct.reason ? direct.reason : 'hold transaction failed', '从背包拿取物品失败');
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
                        quest.heldFoodCallback(entity, stackToHold, {
                            itemId: targetRecord.itemId,
                            count: takeCount,
                            displayName: targetRecord.displayName || '',
                            snbt: targetRecord.snbt || '',
                            sourcePlayer: targetRecord.sourcePlayer || targetRecord.givenByPlayerUuid || ''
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
    if (register) register(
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

                if (typeof executeDirectStowItem === 'function') {
                    let direct = executeDirectStowItem(entity);
                    if (direct && direct.success) {
                        return result(true, 'stowed ' + (direct.item || 'item'), '把手上的【' + (direct.item || '物品') + '】收回了背包');
                    }
                    return result(false, direct && direct.reason ? direct.reason : 'stow transaction failed', '收起物品失败');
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
    if (register) register(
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

                let activeTx = readHandTransaction(entity);
                if (activeTx) {
                    let rolled = rollbackHandTransaction(entity, activeTx.tx_id, 'drop_item');
                    if (!rolled.success) return result(false, rolled.reason || 'hand transaction rollback failed', '当前主手事务无法安全回滚');
                    currentHand = getMainHandItem(entity);
                    if (isStackEmpty(currentHand)) return result(false, 'main hand empty after rollback', '回滚后主手为空，无法丢出');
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

                let direct = executeDirectStowItem(entity);
                if (direct && direct.success) return '已将【' + (direct.item || '物品') + '】收纳进背包。';
                if (direct && direct.reason && direct.reason !== 'main hand empty') return '收起失败：' + direct.reason;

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

    console.info('[CreatureChat-Backpack] 主手事务已加载，通用对话动作' + (register ? '已启用' : '已关闭'));
})();
