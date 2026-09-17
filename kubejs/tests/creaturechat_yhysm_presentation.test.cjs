// SPDX-License-Identifier: CC-BY-NC-SA-4.0
// Offline integration checks; this directory is outside KubeJS script loading.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const script = fs.readFileSync(path.join(__dirname,
    '../server_scripts/creaturechat_yhysm_presentation.js'), 'utf8');
const remiliaId = 'a21b646d-66f7-42d0-a8ee-8162e93ae2f7';
const reimuId = 'c31b646d-66f7-42d0-a8ee-8162e93ae2f8';
const remiliaModel = 'YH内置/remilia';
const reimuModel = 'YH内置/reimu';
const preset = (ticks = 100) => ({
    description: 'saved presentation', clip: 'extra11', ticks, parameters: {}
});

function harness(options = {}) {
    const profileInput = options.profiles || { [remiliaModel]: { presets: { happy: preset() } } };
    const profiles = structuredClone(profileInput);
    const specs = options.npcs || [{ id: remiliaId, model: remiliaModel }];
    const npcs = specs.map(spec => ({
        id: spec.id,
        model: spec.model,
        currentYsmModel: function () { return this.model; }
    }));
    const actions = new Map(), resolvers = new Map(), fragments = new Map();
    const hooks = {}, messages = [], applied = [];
    const entities = npcs.slice();
    let tick = 0;
    let profileReads = 0;
    const level = {
        getEntity: id => entities.find(entity => entity.id === id) || null
    };
    const server = {
        getTickCount: () => tick,
        getEntities: () => ({ size: () => entities.length, get: i => entities[i] }),
        getAllLevels: () => ({ iterator: () => {
            let done = false;
            return { hasNext: () => !done, next: () => { done = true; return level; } };
        } })
    };
    const registration = (success, message = '') => ({
        isSuccess: () => success,
        getCode: () => success ? 'OK' : 'UNAVAILABLE',
        getMessage: () => message
    });
    const environment = {
        console: { info: text => messages.push(text), warn: text => messages.push(text) },
        Java: { loadClass: () => ({ fromString: value => value }) },
        ServerEvents: {
            loaded: cb => { hooks.loaded = cb; },
            tick: cb => { hooks.tick = cb; },
            unloaded: cb => { hooks.unloaded = cb; }
        },
        EntityEvents: { spawned: cb => { hooks.spawned = cb; } },
        CreatureChatEvents: {
            onPlayerSendMessage: cb => { hooks.chat = cb; },
            registerExtensionAction: (ns, id, kind, hint, handler) => {
                assert.match(id, /^[a-z0-9/._-]+$/);
                assert.ok(hint.length <= 512);
                actions.set(ns + ':' + id, { kind, hint, handler });
                return registration(true);
            },
            registerPersonaFragment: (ns, id, text, predicate) => {
                assert.ok(text.length <= 256, 'installed CChat fragment contract');
                fragments.set(ns + ':' + id, { text, predicate });
                return registration(true);
            },
            registerResolver: (...args) => {
                resolvers.set(args[0] + ':' + args[1], {
                    handler: args[9], hint: args[10], exposure: args[12]
                });
                return registration(true);
            }
        },
        YHModel: {
            supports: target => npcs.includes(target),
            profileJson: (target, model) => {
                assert.ok(npcs.includes(target));
                profileReads++;
                return JSON.stringify(profiles[model] || { presets: {} });
            },
            applyPreset: (target, model, id, ticks) => {
                assert.ok(npcs.includes(target));
                const current = profiles[model] && profiles[model].presets[id];
                assert.ok(current, 'only a live preset from the current model can execute');
                applied.push({
                    entityId: target.id,
                    model,
                    id,
                    ticks: ticks === undefined || ticks === -1 ? current.ticks : ticks
                });
            },
            clear: () => {}
        }
    };
    const context = vm.createContext(environment);
    const reload = () => {
        actions.clear();
        resolvers.clear();
        fragments.clear();
        vm.runInContext(script, context);
    };
    reload();

    function npc(id) {
        return npcs.find(entity => entity.id === id);
    }

    return {
        actions, fragments, profiles, npcs, entities, messages, applied, reload, npc,
        reads: () => profileReads,
        loaded: () => hooks.loaded({ server }),
        tick: () => { tick += 100; hooks.tick({ server }); },
        chat: (id = remiliaId) => hooks.chat({
            getPlayer: () => ({ getServer: () => server }),
            getEntityId: () => id
        }),
        matchingFragments: id => Array.from(fragments.values())
            .filter(fragment => fragment.predicate({ npcId: () => id })),
        matchingText: id => Array.from(fragments.values())
            .filter(fragment => fragment.predicate({ npcId: () => id }))
            .map(fragment => fragment.text).join('\n'),
        resolver: () => resolvers.get('yhysm:presentation_catalog'),
        catalog: (id = remiliaId) => JSON.parse(
            resolvers.get('yhysm:presentation_catalog').handler(
                JSON.stringify({ context: { npcId: id } }))),
        execute: (argument, id = remiliaId) => JSON.parse(
            actions.get('yhysm:apply_presentation').handler({
                entityId: () => id,
                stringArgument: () => argument
            }))
    };
}

test('first ordinary message lists and applies only the current model preset', () => {
    const h = harness();
    assert.equal(h.actions.size, 1);
    assert.equal(h.actions.get('yhysm:apply_presentation').kind, 'STRING');
    assert.equal(h.actions.get('yhysm:apply_presentation').hint, '');
    h.chat();
    const matching = h.matchingFragments(remiliaId);
    assert.equal(matching.length, 2);
    assert.match(h.matchingText(remiliaId), /以下 ID）：\["happy"\]/);
    assert.match(h.matchingText(remiliaId),
        /\{"id":"yhysm:apply_presentation","argument":"happy"\}/);
    assert.equal(h.resolver().hint, '');
    assert.equal(h.resolver().exposure, 'HIDDEN');
    assert.equal(h.execute('happy').success, true);
    assert.deepEqual(h.applied, [{
        entityId: remiliaId, model: remiliaModel, id: 'happy', ticks: 100
    }]);
});

test('two YSM models receive disjoint preset context and reject cross-model arguments', () => {
    const h = harness({
        profiles: {
            [remiliaModel]: { presets: { happy: preset(), serious: preset() } },
            [reimuModel]: { presets: { calm: preset(), default: preset() } }
        },
        npcs: [
            { id: remiliaId, model: remiliaModel },
            { id: reimuId, model: reimuModel }
        ]
    });
    h.loaded();
    const remiliaText = h.matchingText(remiliaId);
    const reimuText = h.matchingText(reimuId);
    assert.match(remiliaText, /"happy"/);
    assert.doesNotMatch(remiliaText, /"calm"/);
    assert.match(reimuText, /"calm"/);
    assert.doesNotMatch(reimuText, /"happy"/);
    assert.equal(h.execute('happy', reimuId).success, false);
    assert.equal(h.execute('calm', reimuId).success, true);
});

test('a model with no presets receives no YHSM persona instruction', () => {
    const h = harness({
        profiles: {
            [remiliaModel]: { presets: { happy: preset() } },
            [reimuModel]: { presets: {} }
        },
        npcs: [
            { id: remiliaId, model: remiliaModel },
            { id: reimuId, model: reimuModel }
        ]
    });
    h.loaded();
    assert.equal(h.matchingFragments(remiliaId).length, 2);
    assert.equal(h.matchingFragments(reimuId).length, 0);
    assert.equal(h.actions.size, 1);
    assert.equal(h.actions.get('yhysm:apply_presentation').hint, '');
});

test('a just-saved preset enters the next chat and execution uses its latest duration', () => {
    const h = harness({ profiles: { [remiliaModel]: { presets: {} } } });
    h.loaded();
    assert.equal(h.matchingFragments(remiliaId).length, 0);
    h.profiles[remiliaModel].presets.happy = preset(80);
    h.chat();
    assert.match(h.matchingText(remiliaId), /"happy"/);
    h.profiles[remiliaModel].presets.happy.ticks = 160;
    assert.equal(h.execute('happy').success, true);
    assert.equal(h.applied[0].ticks, 160);
});

test('catalog truncation does not hide a preset from model context or execution', () => {
    const presets = Object.fromEntries(Array.from({ length: 50 }, (_, i) => ['p' + i, preset()]));
    const h = harness({ profiles: { [remiliaModel]: { presets } } });
    h.chat();
    assert.equal(h.actions.size, 1);
    const fact = h.catalog();
    assert.equal(fact.totalPresets, 50);
    assert.equal(fact.truncated, true);
    assert.ok(fact.presets.length <= 32);
    assert.ok(Buffer.byteLength(JSON.stringify(fact)) <= 7600);
    assert.match(h.matchingText(remiliaId), /"p49"/);
    assert.equal(h.execute('p49').success, true);
});

test('changed models, removed presets and unloaded entities reject stale arguments', () => {
    const h = harness();
    h.chat();
    h.npc(remiliaId).model = 'another/model';
    assert.equal(h.execute('happy').success, false);
    h.npc(remiliaId).model = remiliaModel;
    delete h.profiles[remiliaModel].presets.happy;
    assert.equal(h.execute('happy').success, false);
    h.profiles[remiliaModel].presets.happy = preset();
    h.entities.length = 0;
    assert.equal(h.execute('happy').success, false);
    assert.equal(h.applied.length, 0);
});

test('model scans deduplicate profiles and reload rebuilds the generic action', () => {
    const h = harness({
        profiles: {
            [remiliaModel]: {
                presets: { 'mood:happy': preset(), 'mood_c': preset(), constructor: preset() }
            }
        }
    });
    h.entities.push(h.npc(remiliaId));
    h.loaded();
    assert.equal(h.reads(), 1);
    assert.equal(h.fragments.size, 2);
    assert.equal(h.execute('mood:happy').success, true);
    assert.equal(h.applied[0].id, 'mood:happy');
    h.reload();
    h.tick();
    assert.equal(h.actions.size, 1);
    assert.equal(h.fragments.size, 2);
    assert.equal(h.execute('mood_c').success, true);
});
