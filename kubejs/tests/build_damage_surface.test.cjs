const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const {readPmx, buildModelSurface} = require('../../tools/build_damage_surface.cjs');

const root = path.resolve(__dirname, '../..');
const damage = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage.json'), 'utf8'));
const stored = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage_surface.json'), 'utf8'));

test('model-local surface builder reproduces the current Reimu cloth, edge and skin samples', () => {
    const [name, model] = Object.entries(damage.models)[0];
    const pmx = readPmx(path.join(root, model.pmx));
    const generated = JSON.parse(JSON.stringify(buildModelSurface(pmx, name, model, damage)));
    assert.deepEqual(generated, stored.models[name]);
});
