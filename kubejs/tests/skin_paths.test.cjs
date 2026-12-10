const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const surface = require('./pack_files.cjs').readJson('config/battle_damage_surface.json');

function load() {
    const global = {};
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/startup_scripts/skin_paths.js'), 'utf8'), vm.createContext({global, Math}));
    return global.restSkinPath;
}

function seeded(seed) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

test('bands follow the skin between two points of one island, smooth, within 32 points', () => {
    const paths = load();
    for (const [name, data] of Object.entries(surface.models)) {
        const skin = data.skin, g = paths.graph(skin), random = seeded(name.length * 97);
        const sizes = new Map();
        g.island.forEach(id => sizes.set(id, (sizes.get(id) || 0) + 1));
        const largest = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
        const members = g.island.map((id, i) => id === largest ? i : -1).filter(i => i >= 0);
        let checked = 0, slowest = 0;
        for (let t = 0; t < 12; t++) {
            const a = members[Math.floor(random() * members.length)], b = members[Math.floor(random() * members.length)];
            const from = skin.slice(a * 7, a * 7 + 3), to = skin.slice(b * 7, b * 7 + 3);
            const t0 = performance.now();
            const field = paths.field(g, a), band = paths.trace(g, field, from, to, Infinity);
            slowest = Math.max(slowest, performance.now() - t0);
            if (a === b) continue;
            assert.ok(band, `${name}: a band between ${a} and ${b}`);
            const n = band.points.length / 3;
            assert.ok(n >= 2 && n <= 32, `${name}: ${n} points`);
            assert.equal(band.normals.length, band.points.length);
            assert.ok(Math.hypot(...band.points.slice(0, 3).map((v, i) => v - from[i])) < 1e-4, 'starts where asked');
            const straight = Math.hypot(...from.map((v, i) => v - to[i]));
            assert.ok(band.length >= straight - 1e-6, 'never shorter than the chord');
            assert.ok(band.length <= field.dist[b] * 1.1 + 0.3, `${name}: ${band.length.toFixed(2)} vs geodesic ${field.dist[b].toFixed(2)}`);
            // Every point sits on the skin: close to a sample.
            for (let k = 0; k < band.points.length; k += 3) {
                const near = paths.nearest(g, band.points.slice(k, k + 3));
                assert.ok(near.distance < 0.35, `${name}: point ${k / 3} is ${near.distance.toFixed(2)} off the skin`);
            }
            checked++;
        }
        assert.ok(checked >= 8);
        console.log('SKINPATH', name, 'islands', sizes.size, 'slowest field+trace', slowest.toFixed(1) + 'ms');
    }
});

test('separate skin islands are not bridged, and a band is cut at its length limit', () => {
    const paths = load();
    const skin = surface.models['宝改-幽々子'].skin, g = paths.graph(skin);
    const a = g.island.findIndex(id => id === g.island[0]), b = g.island.findIndex(id => id !== g.island[0]);
    assert.equal(paths.trace(g, paths.field(g, a), skin.slice(a * 7, a * 7 + 3), skin.slice(b * 7, b * 7 + 3), Infinity), null);
    const field = paths.field(g, a), far = field.dist.reduce((best, d, i) => isFinite(d) && d > field.dist[best] ? i : best, a);
    const cut = paths.trace(g, field, skin.slice(a * 7, a * 7 + 3), skin.slice(far * 7, far * 7 + 3), 2);
    assert.ok(cut && Math.abs(cut.length - 2) < 0.25, 'cut to about 2: ' + (cut && cut.length));
    assert.ok(paths.distanceTo(cut.points, cut.points.slice(3, 6)) < 1e-9);
});

test('a bandage strip asks for gap filling only with a positive fillGaps, at most 4', () => {
    const paths = load();
    const band = {points: [0, 0, 0, 1, 0, 0], normals: [0, 0, 1, 0, 0, 1]};
    assert.equal(paths.bandageStrip({fillGaps: 0.1}, 'skin', band, 0.16, 1, 1).fillGaps, 0.1);
    assert.equal(paths.bandageStrip({fillGaps: 9}, 'skin', band, 0.16, 1, 1).fillGaps, 4);
    for (const off of [undefined, null, 0, -1, 'x']) assert.equal('fillGaps' in paths.bandageStrip({fillGaps: off}, 'skin', band, 0.16, 1, 1), false);
});