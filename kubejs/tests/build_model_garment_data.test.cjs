const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const {bodyFit, itemMetadata} = require('../../tools/build_model_garment_data.cjs');
const {sidecarPaths} = require('../../tools/normalize_pmx_models.cjs');

test('PMX variants keep their own garment item metadata sidecar', () => {
    const row = {folder: 'shared-model-folder', modelId: '@pmx_' + 'a'.repeat(64), isVariant: true};
    assert.equal(path.basename(sidecarPaths(row).garmentItems), 'rest.garment_items.' + 'a'.repeat(64) + '.json');
});

test('garment item metadata keeps the shared Reimu item id and the model-specific garment identity', () => {
    const geometry = {skinBounds: {min: [-2, 1, -1], max: [2, 17, 1]}};
    const model = {pmxSha256: 'a'.repeat(64), parts: {sleeve_left: {
        role: 'sleeve_left', label: '左袖', cloth: 'silk', semanticLayer: 'outer', side: 'left',
        materials: ['Kimono'], split: {members: ['sleeve_left', 'sleeve_right']}, hideMorph: null
    }}};
    const result = itemMetadata('model-a', model, geometry);
    assert.equal(result.item, 'kubejs:reimu_clothing');
    assert.deepEqual(result.fit, bodyFit(geometry));
    assert.equal(bodyFit({restBounds: geometry.skinBounds}), null);
    assert.deepEqual(result.garments[0], {
        id: 'sleeve_left', role: 'sleeve_left', label: '左袖', cloth: 'silk', layer: 'outer', side: 'left',
        materials: ['Kimono'], item: 'kubejs:reimu_clothing', rest_garment: 'sleeve_left',
        rest_model_id: 'model-a', requiresRegionSplit: true, hasHideMorph: false
    });
});

test('a model that cannot be built (a prop with no skin) leaves nothing in its folder', t => {
    const fs = require('node:fs');
    const {buildRow} = require('../../tools/build_model_garment_data.cjs');
    const {listModels} = require('../../tools/normalize_pmx_models.cjs');
    const {load} = require('../../tools/garments_lib.cjs');
    const id = '@pmx_307399887e972447c63549a515ce113d90152057975e22a197439cfbbad6d6f5';
    const rows = listModels({model: id, includeFumo: false});
    if (!rows.length) return t.skip('the recorder PMX is not on this machine');
    const adapter = load({catalog: {folderNameForId: () => rows[0].folder}});
    if (!adapter.readSemantics(id)) return t.skip('no cached annotation for the recorder on this machine');
    const geometry = sidecarPaths(rows[0]).geometry;
    assert.equal(fs.existsSync(geometry), false);
    const result = buildRow(rows[0], adapter);
    assert.equal(result.status, 'unsupported');
    assert.equal(fs.existsSync(geometry), false, 'no geometry sidecar left behind');
});

test('a sidecar with hand data is never replaced by generated data', () => {
    const {handSidecar} = require('../../tools/build_model_garment_data.cjs');
    const hand = {modelId: 'm', pmxSha256: 'old', sections: {'battle_damage.json': {models: {}}, 'battle_damage_surface.json': {models: {}}}};
    assert.equal(handSidecar(hand, 'm'), true);
    assert.equal(handSidecar({modelId: 'm', sections: {'battle_damage_surface.json': {}}}, 'm'), false);
    assert.equal(handSidecar(hand, 'other'), false);
    assert.equal(handSidecar(null, 'm'), false);
});
