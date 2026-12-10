// SPDX-License-Identifier: AGPL-3.0-or-later
// tools/compare_semantics.cjs: accuracy of a garment annotation against the hand battle_damage.json entries.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const {compare, markdown} = require('../../tools/compare_semantics.cjs');

const pack = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(pack, 'config/battle_damage.json'), 'utf8'));
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/model_semantics', name), 'utf8'));
const reimu = '博麗霊夢 ver3.00 · 触摸与战损', yuyuko = '宝改-幽々子';
const options = {derive: cfg.derive, partCloth: cfg.wear.partCloth};

test('the fixtures agree with the hand configs, and the report names the kimono split and the extra geta', () => {
    const r = compare(reimu, fixture('reimu_v3.semantics.json'), cfg.models[reimu], options);
    for (const [key, value] of Object.entries(r.scores)) assert.equal(value, 1, key);
    assert.deepEqual(r.extraMorphs.map(m => m.morph).sort(), ['衣装·外裙摆展开', '衣装·领口解开']);
    const y = compare(yuyuko, fixture('yuyuko.semantics.json'), cfg.models[yuyuko], options);
    assert.equal(y.parts.kimono.kind, 'split by region');
    assert.deepEqual(y.parts.kimono.garments, ['outer_top', 'sleeve_left', 'sleeve_right']);
    assert.deepEqual(y.extra.map(e => e.garment), ['footwear']);
    assert.equal(y.scores.morphPurpose, null);
    assert.match(markdown(y), /kimono -> outer_top\+sleeve_left\+sleeve_right/);
});

test('a wrong annotation scores what is wrong: grouping, layer, penetration, cloth, morph purpose, skin', () => {
    const bad = fixture('reimu_v3.semantics.json');
    // The sash is folded into the coat, the inner skirt called outer, its link and cloth wrong,
    // the coat's hide morph taken as a stage morph, and the skin missed.
    bad.garments.outer_top.materials.push('腰带');
    delete bad.garments.sash;
    bad.garments.collar_tie.penetrateTo = null;
    bad.garments.skirt_inner.layer = 'outer';
    bad.garments.skirt_inner.cloth = 'cotton';
    bad.garments.outer_top.morphs.stage.push('隐藏·外褂');
    bad.garments.outer_top.morphs.hide = null;
    delete bad.materials['肌'];
    const r = compare(reimu, bad, cfg.models[reimu], options);
    assert.equal(r.parts.obi.kind, 'differs');
    assert.equal(r.parts.coat.kind, 'differs');
    assert.ok(r.scores.grouping < 1 && r.scores.grouping > 0.8, String(r.scores.grouping));
    assert.equal(r.scores.groupingExact, 9 / 11);
    // 14 hand materials; 腰带 now sits in the coat's garment.
    assert.equal(r.scores.materialAssignment, 13 / 14);
    assert.equal(r.parts.white_skirt.layer.matches, false);
    assert.equal(r.scores.layer, 10 / 11);
    assert.equal(r.parts.scarf.penetrateTo.matches, false);
    assert.equal(r.parts.white_skirt.cloth.matches, false);
    const coatHide = r.morphs.find(m => m.morph === '隐藏·外褂');
    assert.equal(coatHide.assignedPurpose, 'stage');
    assert.equal(coatHide.matches, false);
    // 隐藏·腰带 / 衣装·腰带松开 went with the dropped sash.
    assert.equal(r.scores.morphPurpose, 13 / 16);
    assert.equal(r.scores.skin, 0);
});
