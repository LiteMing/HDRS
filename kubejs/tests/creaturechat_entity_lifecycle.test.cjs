// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Offline contract tests for creaturechat_entity_lifecycle.js.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../server_scripts/creaturechat_entity_lifecycle.js'), 'utf8');

function createMap(entries) {
    return {
        get: key => entries.get(String(key)) || null,
        containsKey: key => entries.has(String(key)),
        entrySet: () => Array.from(entries, ([key, value]) => ({ getKey: () => key, getValue: () => value })),
        put: (key, value) => entries.set(String(key), value)
    };
}

function createHarness({ chunkLoaded = true } = {}) {
    const hooks = { loaded: [], tick: [] };
    const active = new Map();
    const dead = new Map();
    const locations = new Map();
    const records = [];
    const logs = [];
    const level = {
        dimension: 'minecraft:overworld',
        getChunkSource: () => ({ hasChunk: () => chunkLoaded }),
        getAllEntities: () => []
    };
    const server = {
        tickCount: 0,
        getTickCount: function () { return this.tickCount; },
        getAllLevels: () => [level]
    };
    const manager = {
        entityChatDataMap: createMap(active),
        deadBondedEntities: createMap(dead),
        recordConfirmedDeath: (_server, record) => {
            records.push(record);
            dead.set(record.entityId, record);
            return true;
        },
        saveDeadBondedEntities: () => true
    };
    class DeadEntityRecord {
        constructor() { this.safePropertiesCaptured = false; }
    }
    const snapshot = {
        uuid: 'npc-1',
        type: 'example:shrine_maiden',
        x: 10, y: 64, z: 12,
        level,
        getDisplayName: () => ({ getString: () => '灵梦' }),
        getCustomName: () => null,
        isCustomNameVisible: () => false,
        isPersistenceRequired: () => true,
        isSilent: () => false,
        isNoAi: () => false,
        isInvulnerable: () => false,
        hasGlowingTag: () => false,
        canPickUpLoot: () => false,
        isRemoved: () => false
    };
    let present = true;
    level.getAllEntities = () => present ? [snapshot] : [];
    active.set('npc-1', {
        entityId: 'npc-1',
        entityType: 'example:shrine_maiden',
        characterSheet: 'persona',
        hasActivePersona: () => true
    });
    locations.set('npc-1', {
        isValid: () => true,
        getDimension: () => 'minecraft:overworld',
        getX: () => 10,
        getY: () => 64,
        getZ: () => 12,
        getDisplayNameText: () => '灵梦'
    });

    const classes = {
        'com.owlmaddie.chat.ChatDataManager': { getServerInstance: () => manager },
        'com.owlmaddie.service.CreatureChatInstanceService': {
            resolveInstanceEntityType: (_server, _id, data) => data.entityType,
            lastKnownLocation: id => locations.get(String(id)),
            captureLastKnownLocation: () => true
        },
        'com.owlmaddie.chat.DeadEntityRecord': DeadEntityRecord
    };
    const sandbox = {
        console: { warn: message => logs.push(String(message)), info: message => logs.push(String(message)) },
        Java: { loadClass: name => classes[name] || class {} },
        ServerEvents: {
            loaded: callback => hooks.loaded.push(callback),
            tick: callback => hooks.tick.push(callback),
            unloaded: callback => hooks.unloaded = callback
        },
        global: {}
    };
    vm.createContext(sandbox);
    new vm.Script(source, { filename: 'creaturechat_entity_lifecycle.js' }).runInContext(sandbox);
    hooks.loaded.forEach(callback => callback({ server }));
    return {
        sandbox, hooks, server, level, active, dead, locations, records, logs,
        setPresent(value) { present = value; },
        setChunkLoaded(value) { level.getChunkSource = () => ({ hasChunk: () => value }); },
        tick(value) { server.tickCount = value; hooks.tick.forEach(callback => callback({ server })); }
    };
}

test('missing active NPC is recorded as a revivable DeadEntityRecord', () => {
    const harness = createHarness();
    harness.tick(0);
    harness.setPresent(false);
    harness.tick(100);

    assert.equal(harness.records.length, 1);
    assert.equal(harness.records[0].entityId, 'npc-1');
    assert.equal(harness.records[0].entityType, 'example:shrine_maiden');
    assert.equal(harness.records[0].deathDimension, 'minecraft:overworld');
    assert.equal(harness.records[0].deathX, 10);
    assert.equal(harness.records[0].safePropertiesCaptured, true);
    assert.equal(harness.dead.size, 1);
});

test('recording is idempotent after the dead list already contains the UUID', () => {
    const harness = createHarness();
    harness.tick(0);
    harness.setPresent(false);
    harness.tick(100);
    harness.tick(120);
    assert.equal(harness.records.length, 1);
});

test('an unloaded last-known chunk does not become a death record', () => {
    const harness = createHarness({ chunkLoaded: false });
    harness.tick(0);
    harness.setPresent(false);
    harness.tick(100);
    assert.equal(harness.records.length, 0);
    harness.setChunkLoaded(true);
    harness.tick(120);
    assert.equal(harness.records.length, 1);
});

test('persisted type is retained when the entity is absent after restart', () => {
    const harness = createHarness();
    harness.setPresent(false);
    harness.tick(0);
    harness.tick(100);
    assert.equal(harness.records[0].entityType, 'example:shrine_maiden');
    assert.equal(harness.records[0].chatDataSnapshot.characterSheet, 'persona');
});
