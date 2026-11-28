// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// CreatureChat NPC lifecycle bridge.
//
// KubeJS 6 exposes death and spawn callbacks, but it does not expose a
// reliable callback for Entity#discard or for an entity type disappearing
// during a mod transition.  This observer records a CChat NPC only after its
// last observed location is in a loaded chunk and the entity is absent from
// the server's loaded entity set.  Unloaded chunks remain pending.

(function () {
    var ChatDataManagerClass = null;
    var InstanceServiceClass = null;
    var DeadEntityRecordClass = null;
    try { ChatDataManagerClass = Java.loadClass('com.owlmaddie.chat.ChatDataManager'); } catch (e1) {}
    try { InstanceServiceClass = Java.loadClass('com.owlmaddie.service.CreatureChatInstanceService'); } catch (e2) {}
    try { DeadEntityRecordClass = Java.loadClass('com.owlmaddie.chat.DeadEntityRecord'); } catch (e3) {}

    var SCAN_INTERVAL_TICKS = 20;
    var STARTUP_GRACE_TICKS = 100;
    var state = {
        server: null,
        initialized: false,
        readyAt: 0,
        observed: {},
        pendingUnloaded: {},
        lastScanTick: -1,
        recorded: 0,
        diagnostics: {}
    };

    function warn(message) {
        try { console.warn('[CreatureChatLifecycle] ' + message); } catch (ignored) {}
    }

    function info(message) {
        try { console.info('[CreatureChatLifecycle] ' + message); } catch (ignored) {}
    }

    function reset(server) {
        state.server = server || null;
        state.initialized = false;
        state.readyAt = 0;
        state.observed = {};
        state.pendingUnloaded = {};
        state.lastScanTick = -1;
        state.recorded = 0;
        state.diagnostics = {};
    }

    function number(value, fallback) {
        var n = Number(value);
        return isFinite(n) ? n : fallback;
    }

    function text(value) {
        if (value === null || value === undefined) return '';
        try { return String(value); } catch (ignored) { return ''; }
    }

    function entityId(entity) {
        if (!entity) return '';
        try {
            if (entity.uuid !== undefined && entity.uuid !== null) return text(entity.uuid);
            if (typeof entity.getUUID === 'function') return text(entity.getUUID());
        } catch (ignored) {}
        return '';
    }

    function position(entity) {
        return {
            x: number(entity && (entity.x !== undefined ? entity.x : (entity.getX ? entity.getX() : NaN)), 0),
            y: number(entity && (entity.y !== undefined ? entity.y : (entity.getY ? entity.getY() : NaN)), 0),
            z: number(entity && (entity.z !== undefined ? entity.z : (entity.getZ ? entity.getZ() : NaN)), 0)
        };
    }

    function componentText(entity, methodName, propertyName) {
        try {
            var component = methodName && typeof entity[methodName] === 'function'
                ? entity[methodName]() : entity[propertyName];
            if (component === null || component === undefined) return '';
            if (typeof component.getString === 'function') return text(component.getString());
            return text(component);
        } catch (ignored) {
            return '';
        }
    }

    function bool(entity, methodName, propertyName) {
        try {
            if (methodName && typeof entity[methodName] === 'function') return !!entity[methodName]();
            return !!(entity && entity[propertyName]);
        } catch (ignored) {
            return false;
        }
    }

    function dimensionId(level) {
        if (!level) return '';
        try {
            var dimension = level.dimension;
            if (dimension && typeof dimension.location === 'function') return text(dimension.location());
            if (dimension && dimension.location !== undefined) return text(dimension.location);
            var raw = text(dimension);
            var match = raw.match(/\/\s*([a-z0-9_.-]+:[a-z0-9_.-]+)\s*\]?/i);
            return match ? match[1] : raw;
        } catch (ignored) {
            return '';
        }
    }

    function entityType(server, id, data, entity) {
        // Persisted technical binding in creaturechat/npc/instances takes precedence
        // to prevent misconfigured/corrupted in-game entity types (e.g. wrong mob revival)
        // from permanently overwriting the true persona entity definition.
        try {
            if (InstanceServiceClass && typeof InstanceServiceClass.resolveInstanceEntityType === 'function') {
                var resolved = InstanceServiceClass.resolveInstanceEntityType(server, id, data);
                if (resolved && text(resolved).trim()) return text(resolved);
            }
        } catch (ignored) {}
        try {
            if (entity && typeof entity.getType === 'function') {
                var registries = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries');
                var key = registries.ENTITY_TYPE.getKey(entity.getType());
                if (key) return text(key);
            }
        } catch (ignored0) {}
        try {
            if (entity && entity.type) return text(entity.type);
        } catch (ignored2) {}
        return '';
    }

    function activePersona(data) {
        if (!data) return false;
        try {
            if (typeof data.hasActivePersona === 'function') return !!data.hasActivePersona();
        } catch (ignored) {}
        try { return !!(data.characterSheet && text(data.characterSheet).trim()); } catch (ignored2) { return false; }
    }

    function snapshot(server, id, data, entity) {
        var level = entity && entity.level;
        var pos = position(entity);
        var displayName = componentText(entity, 'getDisplayName', 'displayName');
        var customNameText = componentText(entity, 'getCustomName', 'customName');
        return {
            entityId: id,
            entityType: entityType(server, id, data, entity),
            chatDataSnapshot: data,
            displayNameText: displayName,
            customNameText: customNameText,
            customName: customNameText,
            customNameVisible: bool(entity, 'isCustomNameVisible', 'customNameVisible'),
            persistent: bool(entity, 'isPersistenceRequired', 'persistent'),
            silent: bool(entity, 'isSilent', 'silent'),
            aiDisabled: bool(entity, 'isNoAi', 'noAi'),
            invulnerable: bool(entity, 'isInvulnerable', 'invulnerable'),
            glowing: bool(entity, 'hasGlowingTag', 'glowing'),
            canPickUpLoot: bool(entity, 'canPickUpLoot', 'canPickUpLoot'),
            deathDimension: dimensionId(level),
            deathX: pos.x,
            deathY: pos.y,
            deathZ: pos.z,
            deathTimeMs: Date.now(),
            killerName: ''
        };
    }

    function mapValue(map, key) {
        try { return map && typeof map.get === 'function' ? map.get(key) : (map ? map[key] : null); }
        catch (ignored) { return null; }
    }

    function mapContains(map, key) {
        try {
            if (map && typeof map.containsKey === 'function') return !!map.containsKey(key);
            return !!(map && map[key] !== undefined);
        } catch (ignored) { return false; }
    }

    function forEachCollection(collection, callback) {
        if (!collection || typeof callback !== 'function') return;
        try {
            if (typeof collection.size === 'function' && typeof collection.get === 'function') {
                for (var i = 0; i < collection.size(); i++) callback(collection.get(i));
                return;
            }
        } catch (ignored) {}
        try {
            if (typeof collection.iterator === 'function') {
                var iterator = collection.iterator();
                while (iterator.hasNext()) callback(iterator.next());
                return;
            }
        } catch (ignored2) {}
        try {
            for (var value of collection) callback(value);
        } catch (ignored3) {}
    }

    function activeDataEntries(manager) {
        var entries = [];
        var map = manager && manager.entityChatDataMap;
        if (!map) return entries;
        try {
            forEachCollection(map.entrySet(), function (entry) {
                var id = text(entry && (entry.getKey ? entry.getKey() : entry.key));
                var data = entry && (entry.getValue ? entry.getValue() : entry.value);
                if (id && activePersona(data)) entries.push({ id: id, data: data });
            });
            return entries;
        } catch (ignored) {}
        return entries;
    }

    function loadedEntities(server, entries) {
        var result = {};
        if (!server) return result;
        // Look up the small persona set natively; unrelated mobs/items never cross Rhino.
        // Lookup/snapshot errors propagate so an incomplete scan is not evidence of death.
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            var entity = InstanceServiceClass.findLoadedEntity(server, entry.id);
            if (!entity || entity.isRemoved && entity.isRemoved()) continue;
            result[entry.id] = snapshot(server, entry.id, entry.data, entity);
            InstanceServiceClass.captureLastKnownLocationIfChanged(entity);
        }
        return result;
    }

    function locationFromService(id) {
        try {
            if (InstanceServiceClass && InstanceServiceClass.lastKnownLocation) {
                var location = InstanceServiceClass.lastKnownLocation(id);
                if (location && location.isValid && location.isValid()) return location;
            }
        } catch (ignored) {}
        return null;
    }

    function locationDimension(location) {
        try { return text(location.getDimension ? location.getDimension() : location.dimension); } catch (ignored) { return ''; }
    }

    function chunkLoaded(level, x, z) {
        try {
            var source = level && level.getChunkSource ? level.getChunkSource() : null;
            if (source && typeof source.hasChunk === 'function') {
                return !!source.hasChunk(Math.floor(x) >> 4, Math.floor(z) >> 4);
            }
        } catch (ignored) {}
        return false;
    }

    function locationIsLoaded(server, location) {
        if (!server || !location) return false;
        var dimension = locationDimension(location);
        var x = number(location.getX ? location.getX() : location.x, NaN);
        var z = number(location.getZ ? location.getZ() : location.z, NaN);
        if (!dimension || !isFinite(x) || !isFinite(z)) return false;
        var loaded = false;
        try {
            forEachCollection(server.getAllLevels(), function (level) {
                if (loaded || dimensionId(level) !== dimension) return;
                loaded = chunkLoaded(level, x, z);
            });
        } catch (ignored) {}
        return loaded;
    }

    function fallbackSnapshot(server, id, data, previous) {
        if (previous) return previous;
        var location = locationFromService(id);
        if (!location) return { entityId: id, chatDataSnapshot: data, entityType: entityType(server, id, data, null) };
        return {
            entityId: id,
            entityType: entityType(server, id, data, null),
            chatDataSnapshot: data,
            displayNameText: text(location.getDisplayNameText ? location.getDisplayNameText() : ''),
            customNameText: '',
            customName: '',
            customNameVisible: false,
            persistent: true,
            silent: false,
            aiDisabled: false,
            invulnerable: false,
            glowing: false,
            canPickUpLoot: false,
            deathDimension: locationDimension(location),
            deathX: number(location.getX ? location.getX() : location.x, 0),
            deathY: number(location.getY ? location.getY() : location.y, 0),
            deathZ: number(location.getZ ? location.getZ() : location.z, 0),
            deathTimeMs: Date.now(),
            killerName: ''
        };
    }

    function alreadyDead(manager, id) {
        return !!(manager && manager.deadBondedEntities && mapContains(manager.deadBondedEntities, id));
    }

    function toDeadRecord(server, snapshotValue) {
        if (!DeadEntityRecordClass || !snapshotValue || !snapshotValue.entityId || !snapshotValue.entityType) return null;
        var record = new DeadEntityRecordClass();
        record.entityId = snapshotValue.entityId;
        record.entityType = snapshotValue.entityType;
        record.chatDataSnapshot = snapshotValue.chatDataSnapshot || null;
        record.safePropertiesCaptured = true;
        record.displayNameText = snapshotValue.displayNameText || '';
        record.customNameText = snapshotValue.customNameText || '';
        record.customName = snapshotValue.customName || '';
        record.customNameVisible = !!snapshotValue.customNameVisible;
        record.persistent = !!snapshotValue.persistent;
        record.silent = !!snapshotValue.silent;
        record.aiDisabled = !!snapshotValue.aiDisabled;
        record.invulnerable = !!snapshotValue.invulnerable;
        record.glowing = !!snapshotValue.glowing;
        record.canPickUpLoot = !!snapshotValue.canPickUpLoot;
        record.deathTimeMs = number(snapshotValue.deathTimeMs, Date.now());
        record.deathDimension = snapshotValue.deathDimension || '';
        record.deathX = number(snapshotValue.deathX, 0);
        record.deathY = number(snapshotValue.deathY, 0);
        record.deathZ = number(snapshotValue.deathZ, 0);
        record.killerName = snapshotValue.killerName || '';
        return record;
    }

    function recordMissing(server, manager, id, data, previous) {
        // A durable virtual/fork journal is authority for absence, not evidence of death.
        if (data && data.presence && String(data.presence.phase) !== 'PHYSICAL'
                || data && String(data.master_identity || '')) {
            delete state.pendingUnloaded[id]; delete state.observed[id];
            state.diagnostics[id] = 'managed_absence';
            return true;
        }
        if (alreadyDead(manager, id)) return true;
        var snapshotValue = fallbackSnapshot(server, id, data, previous);
        if (!snapshotValue.entityType) {
            if (state.diagnostics[id] !== 'type_unavailable') {
                state.diagnostics[id] = 'type_unavailable';
                warn('cannot record missing NPC ' + id + ': entity type is unavailable; keeping it pending');
            }
            return false;
        }
        var record = toDeadRecord(server, snapshotValue);
        if (!record) return false;
        try {
            if (!manager.recordConfirmedDeath(server, record)) {
                state.diagnostics[id] = 'persist_failed';
                warn('recordConfirmedDeath rejected missing NPC ' + id + '; keeping it pending');
                return false;
            }
            try { if (manager.saveDeadBondedEntities) manager.saveDeadBondedEntities(server); } catch (saveError) {
                warn('dead_bonded save retry failed for ' + id + ': ' + saveError);
            }
            state.recorded++;
            state.diagnostics[id] = 'recorded';
            delete state.pendingUnloaded[id];
            delete state.observed[id];
            info('recorded missing/discarded NPC ' + id + ' as revivable type=' + snapshotValue.entityType);
            return true;
        } catch (error) {
            warn('recording missing NPC ' + id + ' failed; keeping it pending: ' + error);
            return false;
        }
    }

    function scan(server) {
        if (!server || !ChatDataManagerClass) return;
        var tick = number(server.getTickCount ? server.getTickCount() : server.tickCount, 0);
        if (state.server !== server) reset(server);
        if (state.lastScanTick >= 0 && tick - state.lastScanTick < SCAN_INTERVAL_TICKS) return;
        state.lastScanTick = tick;

        var manager = null;
        try { manager = ChatDataManagerClass.getServerInstance(); } catch (error) {
            warn('ChatDataManager unavailable: ' + error);
            return;
        }
        if (!manager || !manager.entityChatDataMap) return;
        if (!InstanceServiceClass || typeof InstanceServiceClass.findLoadedEntity !== 'function'
                || typeof InstanceServiceClass.captureLastKnownLocationIfChanged !== 'function') {
            if (state.diagnostics.api !== 'unavailable') warn('instance lifecycle API unavailable; update CreatureChat and restart');
            state.diagnostics.api = 'unavailable';
            return;
        }
        var entries = activeDataEntries(manager);
        var current;
        try { current = loadedEntities(server, entries); }
        catch (error) { warn('entity lookup failed; skipping incomplete scan: ' + error); return; }
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            if (current[entry.id]) {
                state.observed[entry.id] = current[entry.id];
                delete state.pendingUnloaded[entry.id];
                if (state.diagnostics[entry.id] === 'pending_unloaded') delete state.diagnostics[entry.id];
            } else if (!state.observed[entry.id]) {
                state.observed[entry.id] = fallbackSnapshot(server, entry.id, entry.data, null);
            }
        }

        if (!state.initialized) {
            state.initialized = true;
            state.readyAt = tick + STARTUP_GRACE_TICKS;
            return;
        }
        if (tick < state.readyAt) return;

        var ids = Object.keys(state.observed);
        for (var j = 0; j < ids.length; j++) {
            var id = ids[j];
            if (current[id]) continue;
            var data = mapValue(manager.entityChatDataMap, id);
            if (!activePersona(data) || alreadyDead(manager, id)) {
                delete state.observed[id];
                delete state.pendingUnloaded[id];
                continue;
            }
            var previous = state.observed[id];
            var location = locationFromService(id);
            if (!location && previous && previous.deathDimension) {
                location = { getDimension: function () { return previous.deathDimension; },
                    getX: function () { return previous.deathX; },
                    getY: function () { return previous.deathY; },
                    getZ: function () { return previous.deathZ; } };
            }
            if (!locationIsLoaded(server, location)) {
                state.pendingUnloaded[id] = true;
                state.diagnostics[id] = 'pending_unloaded';
                continue;
            }
            recordMissing(server, manager, id, data, previous);
        }
    }

    // ---- command kill protection (/kill @e immunity) ------------------------
    function isCommandKill(source) {
        if (!source) return false;
        try {
            var dmgType = '';
            if (typeof source.getType === 'function') dmgType = text(source.getType());
            else if (source.type) dmgType = text(source.type);
            else if (typeof source.getMsgId === 'function') dmgType = text(source.getMsgId());
            if (dmgType === 'generic_kill' || dmgType === 'outOfWorld') return true;

            var bypasses = false;
            if (typeof source.isBypassingInvulnerability === 'function') {
                bypasses = !!source.isBypassingInvulnerability();
            }
            if (bypasses) {
                var attacker = null;
                if (typeof source.getEntity === 'function') attacker = source.getEntity();
                else if (source.entity) attacker = source.entity;
                if (!attacker && typeof source.getDirectEntity === 'function') attacker = source.getDirectEntity();
                if (!attacker && source.actual) attacker = source.actual;
                if (!attacker) return true;
            }
        } catch (ignored) {}
        return false;
    }

    function isImmuneTarget(entity, server) {
        if (!entity || !isLivingCandidate(entity)) return false;
        var id = entityId(entity);
        var typeStr = '';
        try {
            if (typeof entity.getType === 'function') {
                var registries = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries');
                var key = registries.ENTITY_TYPE.getKey(entity.getType());
                if (key) typeStr = text(key);
            }
        } catch (e1) {}
        if (!typeStr && entity.type) typeStr = text(entity.type);

        // 1. 博丽灵梦 / 雾雨魔理沙等东方核心伙伴
        if (typeStr === 'youkaishomecoming:shrine_maiden' || typeStr === 'youkaishomecoming:kirisame_marisa') {
            return true;
        }

        // 2. CreatureChat uniqueInstances 白名单配置保护
        try {
            if (server) {
                var ConfigHandlerClass = Java.loadClass('com.owlmaddie.commands.ConfigurationHandler');
                if (ConfigHandlerClass) {
                    var handler = new ConfigHandlerClass(server);
                    var config = handler.loadConfig();
                    if (config && typeof config.isUniqueInstanceType === 'function' && config.isUniqueInstanceType(typeStr)) {
                        var list = config.getUniqueEntityIds(typeStr);
                        if (list && !list.isEmpty()) {
                            if (list.contains(id)) return true;
                        } else {
                            return true;
                        }
                    }
                }
            }
        } catch (e2) {}

        // 3. 拥有活跃 Persona 或技术绑定的 CChat NPC
        if (id) {
            var manager = null;
            try { manager = ChatDataManagerClass ? ChatDataManagerClass.getServerInstance() : null; } catch (eMan) {}
            var data = manager && manager.entityChatDataMap ? mapValue(manager.entityChatDataMap, id) : null;
            if (data && activePersona(data)) return true;
        }

        return false;
    }

    function isLivingCandidate(entity) {
        if (!entity) return false;
        try {
            if (typeof entity.isAlive === 'function' && !entity.isAlive()) return false;
            if (typeof entity.isRemoved === 'function' && entity.isRemoved()) return false;
        } catch (ignored) {}
        return true;
    }

    if (typeof EntityEvents !== 'undefined' && typeof EntityEvents.hurt === 'function') {
        EntityEvents.hurt(function (event) {
            try {
                var victim = event.entity;
                if (!victim) return;
                var source = event.source;
                if (!source) return;
                if (!isCommandKill(source)) return;

                var srv = victim.server || (victim.level && victim.level.server) || state.server;
                if (isImmuneTarget(victim, srv)) {
                    event.cancel();
                    try {
                        if (typeof victim.setHealth === 'function' && typeof victim.getMaxHealth === 'function') {
                            victim.setHealth(victim.getMaxHealth());
                        }
                    } catch (eHeal) {}
                    var id = entityId(victim);
                    info('Protected unique/persona entity ' + id + ' (' + (victim.type || '') + ') from command kill (/kill)');
                }
            } catch (err) {
                warn('Error in command kill protection: ' + err);
            }
        });
    }

    if (typeof ServerEvents !== 'undefined') {
        if (typeof ServerEvents.loaded === 'function') ServerEvents.loaded(function (event) { reset(event.server); });
        if (typeof ServerEvents.unloaded === 'function') ServerEvents.unloaded(function () { reset(null); });
        if (typeof ServerEvents.tick === 'function') ServerEvents.tick(function (event) { scan(event.server); });
    }

    if (typeof global !== 'undefined') {
        global.cchatEntityLifecycle = {
            reset: reset,
            scan: scan,
            state: state,
            status: function () {
                return {
                    initialized: state.initialized,
                    readyAt: state.readyAt,
                    observed: Object.keys(state.observed),
                    pendingUnloaded: Object.keys(state.pendingUnloaded),
                    diagnostics: state.diagnostics,
                    recorded: state.recorded
                };
            },
            buildDeadRecord: toDeadRecord,
            locationIsLoaded: locationIsLoaded
        };
    }
})();
