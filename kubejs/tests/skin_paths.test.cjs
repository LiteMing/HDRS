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

test('two picks inside one real instep triangle lay a straight strip on both Reimu models', () => {
    const {readPmx, partTriangles} = require('../../tools/build_damage_surface.cjs');
    const models = require('./pack_files.cjs').readJson('config/battle_damage.json').models;
    const paths = load();
    for (const [name, model] of Object.entries(models).filter(([name]) => name.startsWith('博麗霊夢'))) {
        const data = surface.models[name], g = paths.graph(data.skin, data.wrapMeshes);
        const old = paths.graph(data.skin);
        const measured = [];
        let count = 0, worstBefore = 1, worstAfter = 1;
        for (const t of partTriangles(readPmx(path.join(root, model.pmx)), model.woundMaterials)) {
            if (!t.p.every(p => p[0] > 0 && p[1] < 1.4) || t.n[0][1] < 0.5) continue;
            const inside = (s, u) => t.p[0].map((v, k) => s*v + u*t.p[1][k] + 0.15*t.p[2][k]);
            const a = inside(.7,.15), b = inside(.15,.7);
            const chord = Math.hypot(...a.map((v,k) => v-b[k]));
            if (chord < .05) continue;
            const before = paths.trace(old, null, a, b, 24);
            const start = performance.now();
            const band = paths.trace(g, null, a, b, 24);
            measured.push(performance.now() - start);
            if (before) worstBefore = Math.max(worstBefore, before.length/chord);
            assert.ok(band, name + ' ' + JSON.stringify(a));
            assert.ok(Math.abs(band.length-chord) < 0.00005, name + ' same PMX face');
            assert.ok(Math.hypot(...band.points.slice(-3).map((v,k) => v-b[k])) < 1e-6);
            worstAfter = Math.max(worstAfter,band.length/chord);
            count++;
        }
        measured.sort((a,b) => a-b);
        console.log('INSTEP', name, count, 'pairs; worst path/chord', worstBefore.toFixed(2), '->', worstAfter.toFixed(2),
            'p50/p95 ms', ...[.50,.95].map(q => measured[Math.floor((count-1)*q)].toFixed(3)));
        assert.ok(count >= 20 && worstBefore > 4, name + ' reproduces the long detour above minimum band length');
        assert.equal(g.links, undefined, 'local routes do not build the sample graph');
    }
});

test('nearby points on adjacent real foot faces cross their shared edge without a detour', () => {
    const paths = load(), names = Object.keys(surface.models).filter(name => name.startsWith('博麗霊夢'));
    for (const name of names) {
        const data = surface.models[name], g = paths.graph(data.skin, data.wrapMeshes), mesh = g.mesh;
        const point = id => mesh.vertices.slice(3*id,3*id+3);
        const distance = (a,b) => Math.hypot(...a.map((v,k) => v-b[k]));
        let checked = 0;
        for (let f = 0; f < mesh.faces.length && checked < 100; f+=6) {
            const tri = mesh.faces.slice(f,f+3);
            if (!tri.every(id => point(id)[1] < 1.4 && point(id)[0] > 0)) continue;
            for (let i = 0; i < 3; i++) {
                const other = mesh.faces[f+3+i];
                if (other <= f) continue;
                const opposite = mesh.faces.slice(other,other+3).find(id => !tri.includes(id));
                if (opposite === undefined) continue;
                const edgeA = point(tri[(i+1)%3]), edgeB = point(tri[(i+2)%3]);
                const mid = edgeA.map((v,k) => (v+edgeB[k])/2);
                const inside = id => point(id).map((v,k) => 0.35*v + 0.65*mid[k]);
                const a = inside(tri[i]), b = inside(opposite);
                if (distance(a,b) < .05) continue;
                const result = paths.trace(g,null,a,b,24);
                assert.ok(result && result.length <= distance(a,mid)+distance(b,mid)+1e-5, name + ' adjacent faces');
                checked++;
            }
        }
        assert.ok(checked >= 20, name + ' adjacent pairs: ' + checked);
    }
});

test('UV duplicates share an edge, a folded strip follows the hinge, and disconnected thin layers stay apart', () => {
    const {wrapMeshes} = require('../../tools/build_damage_surface.cjs');
    const paths = load();
    const triangles = [[[0,0,0],[1,0,0],[0,1,0]], [[0,1,0],[1,0,0],[0.5,0.5,-0.6]],
        [[0,0,0.04],[1,0,0.04],[0,1,0.04]]];
    const vertices = triangles.flatMap((tri,i) => tri.map(([x,y,z]) => ({position:[x,y,-z], normal:i === 1 ? [1,1,0] : [0,0,-1]})));
    const mesh = wrapMeshes({vertices, materials:[{name:'skin', triangles:vertices.map((_,i) => i)}]}, {woundMaterials:['skin']});
    const g = paths.graph([0,0,0,0,0,1,0, 0.3,0.3,0,0,0,1,0],mesh);
    const a = [.2,.2,0], b = [.5,.5,-.4];
    const band = paths.trace(g,null,a,b,10);
    assert.ok(band);
    assert.equal(band.points.length,9);
    assert.ok(Math.abs(band.points[3]+band.points[4]-1)<1e-7 && band.points[5] === 0);
    assert.ok(Math.abs(band.length-(Math.hypot(.3,.3)+.4)) < 1e-6);
    assert.ok(Math.abs(paths.trace(g,null,a,b,.1).length-.1) < 1e-8);
    assert.equal(paths.trace(g,null,a,[.22,.2,.04],10),null);
});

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

test('coverage follows what the wound decal draws: a band along a cut\'s line covers it, one beside the line does not', () => {
    const paths = load();
    const seed = 13 * 7, angle = paths.cutAngle(seed), rx = 0.8, ry = 0.9, c = [0, 10, 0];
    // The cut's wavy centre line in rest space (normal +z: decal x = rest x, decal y = rest y).
    const line = (shift) => {
        const points = [], normals = [];
        for (let i = 0; i <= 30; i++) {
            const x = -1 + i / 15, y = 0.12 * Math.sin(x * 3.6 + seed) + shift;
            const dx = x * Math.cos(angle) + y * Math.sin(angle), dy = -x * Math.sin(angle) + y * Math.cos(angle);
            points.push(c[0] + dx * rx, c[1] + dy * ry, c[2]);
            normals.push(0, 0, 1);
        }
        return {points, normals, halfWidth: 0.16};
    };
    const shape = {center: c, normal: [0, 0, 1], radii: [rx, ry], kind: 'cut', seed};
    const on = paths.coverage(shape, [line(0)]).fraction, beside = paths.coverage(shape, [line(0.7)]).fraction;
    assert.ok(on > 0.85, 'along the line: ' + on);
    assert.ok(beside < 0.05, 'beside it: ' + beside);
    // The old ellipse estimate would have called the band along the line a small share of the wound.
    // A band's depth along its normal does not count against it (the wound samples lie on a tangent plane).
    const lifted = line(0);
    lifted.points = lifted.points.map((v, i) => i % 3 === 2 ? v + 0.1 : v);
    assert.ok(paths.coverage(shape, [lifted]).fraction > 0.85);
    // Round wounds: a band through the middle of a burn covers its middle share.
    const burn = {center: c, normal: [0, 0, 1], radii: [0.5, 0.5], kind: 'burn', seed: 1};
    const across = {points: [-1, 10, 0, 1, 10, 0], normals: [0, 0, 1, 0, 0, 1], halfWidth: 0.16};
    const part = paths.coverage(burn, [across]).fraction;
    assert.ok(part > 0.2 && part < 0.6, 'a band across a burn: ' + part);
});

test('cutBand parts a band around a hit, keeps both sides, and leaves bands it does not reach alone', () => {
    const paths = load();
    const points = [], normals = [];
    for (let i = 0; i <= 10; i++) { points.push(-1 + i * 0.2, 0, 0); normals.push(0, 0, 1); }
    assert.equal(paths.cutBand(points, normals, [0, 2, 0], 0.3), null, 'out of reach');
    const pieces = paths.cutBand(points, normals, [0, 0, 0], 0.3);
    assert.equal(pieces.length, 2);
    for (const piece of pieces) {
        assert.ok(piece.points.length / 3 >= 2 && piece.points.length / 3 <= 32);
        assert.equal(piece.normals.length, piece.points.length);
        for (let k = 0; k < piece.points.length; k += 3) assert.ok(Math.abs(piece.points[k]) >= 0.3 - 1e-9, 'nothing left in the gap');
    }
    assert.ok(Math.abs(pieces[0].points[0] + 1) < 1e-9 && Math.abs(pieces[1].points.at(-3) - 1) < 1e-9, 'both ends kept');
    // A hit at the very end only trims it.
    assert.equal(paths.cutBand(points, normals, [1, 0, 0], 0.3).length, 1);
});

test('coverage follows a limb\'s curve: a cut around an arm under a wrap around it is covered, beyond the silhouette counts for nothing', () => {
    const paths = load();
    // A vertical cylinder of radius 0.4 sampled every ~0.1 (7 numbers per sample: position, outward normal, 0).
    const radius = 0.4, skin = [];
    for (let y = -1.5; y <= 1.5001; y += 0.1) for (let k = 0; k < 26; k++) {
        const a = k / 26 * Math.PI * 2, nx = Math.cos(a), nz = Math.sin(a);
        skin.push(radius * nx, y, radius * nz, nx, 0, nz, 0);
    }
    // A wrap once around at y = 0, on the skin.
    const points = [], normals = [];
    for (let k = 0; k <= 26; k++) {
        const a = k / 26 * Math.PI * 2;
        points.push(radius * Math.cos(a), 0, radius * Math.sin(a));
        normals.push(Math.cos(a), 0, Math.sin(a));
    }
    const wrap = {points, normals, halfWidth: 0.16};
    // A cut facing +x, running horizontally (the decal's x axis): wider than the arm, so its ends wrap round it.
    const cut = {center: [radius, 0, 0], normal: [1, 0, 0], radii: [0.8, 0.1], kind: 'cut', seed: 0};
    const flat = paths.coverage(cut, [wrap]).fraction;
    const curved = paths.coverage({...cut, skin, depth: 0.5}, [wrap]).fraction;
    assert.ok(curved >= 0.9, `on the skin: ${curved.toFixed(2)}`);
    assert.ok(flat < curved - 0.1, `the tangent plane misses the ends: ${flat.toFixed(2)} vs ${curved.toFixed(2)}`);
    const away = {points: points.map((v, i) => i % 3 === 1 ? v + 1 : v), normals, halfWidth: 0.16};
    assert.equal(paths.coverage({...cut, skin, depth: 0.5}, [away]).fraction, 0);
});
