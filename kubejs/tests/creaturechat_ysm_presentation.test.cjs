// SPDX-License-Identifier: CC-BY-NC-SA-4.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const script = fs.readFileSync(path.join(__dirname, '../server_scripts/creaturechat_ysm_presentation.js'), 'utf8');

function harness(model = 'fixture/model/main', missing = false) {
    const entity = { uuid: 'c31b646d-66f7-42d0-a8ee-8162e93ae2f8', model, type: 'minecraft:zombie', isPassenger: () => false };
    const presets = { [model]: [{ id: 'editor:happy', description: '', clip: 'ISS:cast', ticks: 40, parameters: { 'v.face': 2 } }] };
    const actions = new Map(), resolvers = new Map(), hooks = {}, calls = [], fragments = [];
    const list = values => ({ size: () => values.length, get: i => values[i], iterator: () => {
        let i = 0; return { hasNext: () => i < values.length, next: () => values[i++] };
    } });
    const level = { getEntity: id => String(id) === entity.uuid ? entity : null };
    const server = { getTickCount: () => 100, getEntities: () => list([entity]), getAllLevels: () => list([level]) };
    const api = { supports: value => value === entity, model: value => value.model,
        applyPreset: (value, id) => {
            const preset = (presets[value.model] || []).find(preset => preset.id === id);
            if (!preset) throw new Error('UNKNOWN_PRESET');
            calls.push({ target: value, preset: structuredClone(preset) });
        } };
    const registration = { isSuccess: () => true, getCode: () => 'OK', getMessage: () => '' };
    const globals = {};
    const context = vm.createContext({ global: globals, console: { info() {}, warn() {} },
        Java: { loadClass: name => {
            if (name === 'rip.ysm.api.entity.EntityPresentationAPI') { if (missing) throw new Error('MISSING'); return api; }
            if (name === 'rip.ysm.api.ExternalPresetAPI') return { catalogJson: model => JSON.stringify({ presets: presets[model] || [] }) };
            if (name === 'java.util.UUID') return { fromString: value => value };
            throw new Error('Unexpected Java boundary: ' + name);
        } },
        ServerEvents: { loaded: fn => hooks.loaded = fn, tick: fn => hooks.tick = fn, unloaded: fn => hooks.unloaded = fn },
        EntityEvents: { spawned: fn => hooks.spawned = fn },
        CreatureChatEvents: {
            onPlayerSendMessage: fn => hooks.chat = fn,
            registerExtensionAction: (namespace, id, kind, hint, handler) => { actions.set(namespace + ':' + id, handler); return registration; },
            registerPersonaFragment: (namespace, id, text, predicate) => { fragments.push({ text, predicate }); return registration; },
            registerResolver: (...args) => { resolvers.set(args[0] + ':' + args[1], args[9]); return registration; }
        } });
    vm.runInContext(script, context);
    hooks.loaded({ server });
    return { entity, presets, calls, globals, actions, fragments,
        execute: id => JSON.parse(actions.get('ysm:apply_presentation')({ entityId: () => entity.uuid, stringArgument: () => id })),
        catalog: () => JSON.parse(resolvers.get('ysm:presentation_catalog')(JSON.stringify({ context: { npcId: entity.uuid } }))) };
}

test('CChat presentation action uses OYSM for ordinary mobs and projectile entries', () => {
    for (const model of ['fixture/model/main', 'fixture/model/arrow']) {
        const h = harness(model);
        assert.deepEqual([...h.actions.keys()], ['ysm:apply_presentation']);
        assert.equal(h.execute('editor:happy').success, true);
        assert.equal(h.calls[0].target, h.entity);
        assert.equal(h.calls[0].preset.parameters['v.face'], 2);
        assert.equal(h.calls[0].preset.clip, 'ISS:cast');
        assert.equal(h.globals.cchatYsm.applyPreset(h.entity, 'editor:happy'), true);
    }
});
test('dispatch validates the current binding and current saved duration', () => {
    const h = harness(); h.presets[h.entity.model][0].ticks = 80;
    assert.equal(h.execute('editor:happy').success, true);
    assert.equal(h.calls[0].preset.ticks, 80);
    h.entity.model = 'different/model/main';
    assert.equal(h.execute('editor:happy').success, false);
    assert.equal(h.calls.length, 1);
});
test('missing OYSM returns unavailable without a foreign mod fallback', () => {
    const h = harness('fixture/model/main', true);
    assert.equal(h.catalog().available, false);
    assert.equal(h.execute('editor:happy').success, false);
    assert.equal(h.calls.length, 0);
});
