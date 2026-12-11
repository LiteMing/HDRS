// SPDX-License-Identifier: AGPL-3.0-or-later
// Per-model sidecars (rest.model_data.json): export, round trip and text-level removal from pack configs.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {exportModel, check, removeMember, insertMember, partIdsFor, loadSidecars} = require('../../tools/export_model_sidecars.cjs');
const {readJson} = require('./pack_files.cjs');

const reimu = '博麗霊夢 ver3.00 -整合包版本', yuyuko = '宝改-幽々子';
const plain = v => JSON.parse(JSON.stringify(v));

test('the shipped models export to unified-id sidecars that read back to the same pack entries', () => {
    for (const model of [reimu, yuyuko]) {
        const data = exportModel(model);
        assert.deepEqual(check(model, data), [], model);
        assert.equal(data.kind, 'rest-model-data');
        assert.ok(data.sections['battle_damage.json'].models.parts, model);
    }
    const data = exportModel(reimu);
    // Geometry is keyed by unified ids; the battle damage config itself keeps the model's part ids.
    const legacy = readJson('config/battle_damage.json').derive.legacyPartIds;
    assert.deepEqual(Object.keys(data.sections['battle_damage_surface.json'].models.parts).sort(),
        Object.keys(readJson('config/battle_damage_surface.json').models[reimu].parts).map(id => legacy[id] || id).sort());
    assert.ok(data.sections['battle_damage.json'].models.parts.coat);
    assert.equal(data.partIds.outer_top, 'coat');
    assert.deepEqual(partIdsFor(readJson('config/battle_damage.json'), yuyuko), {outer_top: 'kimono', sash: 'obi', skirt_outer: 'skirt', headwear: 'hat'});
});

test('merge adds a sidecar model only where the pack has none, renaming geometry back to part ids', () => {
    const lib = loadSidecars();
    const sidecar = {schemaVersion: 1, kind: 'rest-model-data', modelId: 'm', partIds: {outer_top: 'coat'}, sections: {
        'battle_damage.json': {models: {parts: {coat: {}}}, 'erosion.models': {coat: {contact: 'floor'}}},
        'battle_damage_surface.json': {models: {skin: [1], parts: {outer_top: [0]}, anchors: {outer_top: [0]}}},
        'battle_damage_regions.json': {'': {cell: 0.25, parts: {outer_top: {morphs: []}}}},
        'body_morph_urge.json': {models: [{morph: 'x'}]}}};
    const read = p => p.endsWith('model_sidecars.local.json') ? {models: ['m', '../bad']} : p.endsWith('m/rest.model_data.json') ? sidecar : null;
    const surface = plain(lib.merge('battle_damage_surface.json', {version: 1, models: {}}, read));
    assert.deepEqual(surface.models.m, {skin: [1], parts: {coat: [0]}, anchors: {coat: [0]}});
    assert.deepEqual(plain(lib.merge('battle_damage_regions.json', {}, read)).m.parts, {coat: {morphs: []}});
    // erosion.models only where the pack enables erosion.
    assert.equal(plain(lib.merge('battle_damage.json', {models: {}}, read)).erosion, undefined);
    assert.deepEqual(plain(lib.merge('battle_damage.json', {models: {}, erosion: {}}, read)).erosion.models.m, {coat: {contact: 'floor'}});
    // The pack entry wins.
    assert.deepEqual(plain(lib.merge('battle_damage.json', {models: {m: {own: true}}}, read)).models.m, {own: true});
    assert.deepEqual(plain(lib.merge('body_morph_urge.json', {models: {}}, read)).models.m, [{morph: 'x'}]);
    // Without a local list nothing is merged.
    assert.deepEqual(plain(lib.merge('battle_damage.json', {models: {}}, () => null)), {models: {}});
});

test('PMX variants resolve their individual data file under the shared model folder', () => {
    const variant = '@pmx_' + 'b'.repeat(64), folder = 'multi-pmx'
    const expectedPath = '3d-skin/EntityPlayer/' + folder + '/rest.model_data.' + 'b'.repeat(64) + '.json'
    const sidecar = {schemaVersion: 1, kind: 'rest-model-data', modelId: variant, partIds: {},
        sections: {'battle_damage.json': {models: {pmx: 'variant'}}}}
    const lib = loadSidecars(undefined, {folderNameForId: id => id === variant ? folder : id})
    const read = file => file.endsWith('model_sidecars.local.json') ? {models: [variant]} :
        file === expectedPath ? sidecar : null
    assert.equal(lib.sidecarPath(variant), expectedPath)
    assert.deepEqual(plain(lib.merge('battle_damage.json', {models: {}}, read)).models[variant], {pmx: 'variant'})
    assert.equal(lib.sidecarPath('@pmx_bad'), '')
})

test('removing a model from a hand-formatted config keeps every other byte', () => {
    const text = '{\r\n  "a": 1,\r\n  "models": {\r\n    "x": {"p": [1, 2]},\r\n    "y": {\r\n      "q": "}"\r\n    },\r\n    "z": 3\r\n  },\r\n  "b": {"models": {"y": 1}}\r\n}\r\n';
    const middle = removeMember(text, 'models', 'y');
    assert.equal(middle, '{\r\n  "a": 1,\r\n  "models": {\r\n    "x": {"p": [1, 2]},\r\n    "z": 3\r\n  },\r\n  "b": {"models": {"y": 1}}\r\n}\r\n');
    const last = removeMember(text, 'models', 'z');
    assert.deepEqual(JSON.parse(last).models, {x: {p: [1, 2]}, y: {q: '}'}});
    assert.ok(last.endsWith('  },\r\n  "b": {"models": {"y": 1}}\r\n}\r\n'));
    assert.deepEqual(JSON.parse(removeMember(text, 'b.models', 'y')).b, {models: {}});
    assert.equal(removeMember(text, 'models', 'missing'), text);
    const compact = '{"version":1,"models":{"x":[1],"y":[2]}}';
    assert.equal(removeMember(compact, 'models', 'x'), '{"version":1,"models":{"y":[2]}}');
    assert.equal(removeMember(compact, 'models', 'y'), '{"version":1,"models":{"x":[1]}}');
});

test('restore then remove gives the file back byte for byte (rerunning a generator for a sidecar model)', () => {
    for (const text of ['{\r\n  "models": {\r\n    "x": 1\r\n  },\r\n  "e": {\r\n    "models": {\r\n    }\r\n  }\r\n}\r\n', '{"version":1,"models":{"x":[1]}}', '{}\n']) {
        let restored = insertMember(text, text.includes('"e"') ? 'e.models' : text.includes('models') ? 'models' : '', 'm', {a: [1, 2]});
        assert.notEqual(restored, text);
        const parsed = JSON.parse(restored), holder = text.includes('"e"') ? parsed.e.models : text.includes('models') ? parsed.models : parsed;
        assert.deepEqual(holder.m, {a: [1, 2]});
        assert.equal(removeMember(restored, text.includes('"e"') ? 'e.models' : text.includes('models') ? 'models' : '', 'm'), text);
    }
});
