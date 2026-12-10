#!/usr/bin/env node
// Samples the real cloth surface of every battle-damage part for placing holes.
//
//   node tools/build_damage_surface.cjs [--spacing 0.2] [--links-only] [--skin-only]
//
// Writes kubejs/config/battle_damage_surface.json:
//   {version, spacing, models: {<model>: {parts: {<part>: [x, y, z, nx, ny, nz, half, ...]}, areas: {<part>: area}}}}
// "areas" is the one-sided mesh area of each part in rest units², for sizing holes against the garment.
// "anchors" lists, per part, the samples where the garment hangs on the body: cloth weighted mostly to bones
// without a physics body. Cloth that holes cut off from every anchor is missing too (it falls away). A part with no
// anchors (all physics, or all rigid) keeps its largest piece instead.
// Positions are in rest space (PMX with z negated, as the shaders see them). The normal is the interpolated
// vertex normal. "half" is the half-thickness a hole there cuts. Along the normal both ways, surfaces closer than
// CLOTH to the previous one belong to the same piece of cloth (a modelled thickness, a lining); the hole must cut
// all of them. The next surface beyond that is another layer (the far wall of a sleeve, a second skirt layer)
// and the hole must stop short of it. The server snaps every hit to these samples and cuts only that slab.
const fs = require('node:fs');
const path = require('node:path');
const {readPmx} = require('../kubejs/tests/battle_damage_pmx.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : undefined; };
const SPACING = option('--spacing') || 0.3;
const MIN_HALF = 0.04, MAX_HALF = 0.35, CLOTH = 0.15, MARGIN = 0.03, SKIP = 0.005;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-9 ? a.map(v => v / l) : null; };
const rest = v => [v[0], v[1], -v[2]];

// Deterministic so the file only changes when the model does.
function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function partTriangles(pmx, materials) {
    const tris = [];
    for (const m of pmx.materials) {
        if (!materials.includes(m.name)) continue;
        for (let i = 0; i + 2 < m.triangles.length; i += 3) {
            const ids = [0, 1, 2].map(k => m.triangles[i + k]), v = ids.map(id => pmx.vertices[id]);
            const p = v.map(x => rest(x.position)), n = v.map(x => rest(x.normal));
            const face = cross(sub(p[1], p[0]), sub(p[2], p[0])), area = Math.hypot(...face) / 2;
            if (area > 1e-9) tris.push({p, n, area, v});
        }
    }
    return tris;
}

// Uniform grid over triangle boxes for the thickness rays.
function triangleGrid(tris, cell) {
    const map = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
    tris.forEach((t, index) => {
        const lo = [0, 1, 2].map(a => Math.floor(Math.min(t.p[0][a], t.p[1][a], t.p[2][a]) / cell));
        const hi = [0, 1, 2].map(a => Math.floor(Math.max(t.p[0][a], t.p[1][a], t.p[2][a]) / cell));
        for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
            const k = key(x, y, z);
            if (!map.has(k)) map.set(k, []);
            map.get(k).push(index);
        }
    });
    return {cell, at: (x, y, z) => map.get(key(x, y, z))};
}

// Moller-Trumbore; returns the distance or Infinity.
function rayTriangle(o, d, [a, b, c]) {
    const e1 = sub(b, a), e2 = sub(c, a), h = cross(d, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-12) return Infinity;
    const f = 1 / det, s = sub(o, a), u = f * dot(s, h);
    if (u < 0 || u > 1) return Infinity;
    const q = cross(s, e1), v = f * dot(d, q);
    if (v < 0 || u + v > 1) return Infinity;
    const t = f * dot(e2, q);
    return t > 0 ? t : Infinity;
}

// Every surface of the part within maxDistance along the ray, nearest first.
function hits(grid, tris, origin, dir, maxDistance) {
    const found = [], seen = new Set(), step = grid.cell * 0.5;
    for (let travelled = 0; travelled <= maxDistance + grid.cell; travelled += step) {
        const p = [0, 1, 2].map(a => origin[a] + dir[a] * travelled);
        const c = p.map(v => Math.floor(v / grid.cell));
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
            for (const index of grid.at(c[0] + dx, c[1] + dy, c[2] + dz) || []) {
                if (seen.has(index)) continue;
                seen.add(index);
                const t = rayTriangle(origin, dir, tris[index].p);
                if (t > SKIP && t <= maxDistance) found.push(t);
            }
        }
    }
    return found.sort((a, b) => a - b);
}

// [own cloth thickness on this side, distance to the next layer on this side]
function layers(found) {
    let wall = 0, i = 0;
    while (i < found.length && found[i] - wall < CLOTH) wall = found[i++];
    return [wall, i < found.length ? found[i] : Infinity];
}

function samplePart(tris, seed) {
    const random = rng(seed), points = [], taken = new Set(), dedupe = SPACING;
    let carry = 0;
    for (const t of tris) {
        carry += t.area / (SPACING * SPACING);
        // Every triangle gets at least its centroid when nothing nearby was taken, so thin strips stay covered.
        let count = Math.floor(carry);
        carry -= count;
        const candidates = [];
        for (let i = 0; i < count; i++) {
            let u = random(), v = random();
            if (u + v > 1) { u = 1 - u; v = 1 - v; }
            candidates.push([1 - u - v, u, v]);
        }
        candidates.push([1 / 3, 1 / 3, 1 / 3]);
        for (const w of candidates) {
            const p = [0, 1, 2].map(a => w[0] * t.p[0][a] + w[1] * t.p[1][a] + w[2] * t.p[2][a]);
            const k = p.map(v => Math.floor(v / dedupe)).join(',');
            if (taken.has(k)) continue;
            taken.add(k);
            const face = unit(cross(sub(t.p[1], t.p[0]), sub(t.p[2], t.p[0])));
            let n = unit([0, 1, 2].map(a => w[0] * t.n[0][a] + w[1] * t.n[1][a] + w[2] * t.n[2][a])) || face;
            points.push({p, n, t, w});
        }
    }
    return points;
}

// Share of a sample's skin weight on physics bones.
function physicsShare(pmx, {t, w}) {
    return t.v.reduce((sum, vertex, k) => sum + w[k] * vertex.indices.reduce((s, bone, i) =>
        s + (pmx.physicsBones.has(bone) ? vertex.weights[i] : 0), 0), 0);
}

function buildLinks(surface, anchors, reach) {
    const cells = new Map(), count = surface.length / 7;
    const links = Array.from({length: count}, () => []);
    const cell = i => [0, 1, 2].map(axis => Math.floor(surface[i * 7 + axis] / reach));
    const reach2 = reach * reach;
    for (let i = 0; i < count; i++) {
        const a = i * 7, [x, y, z] = cell(i);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
            for (const j of cells.get(`${x+dx},${y+dy},${z+dz}`) || []) {
                const b = j * 7;
                const delta = [surface[b] - surface[a], surface[b+1] - surface[a+1], surface[b+2] - surface[a+2]];
                if (dot(delta, delta) >= reach2 || Math.abs(dot(delta, surface.slice(a+3,a+6))) >= surface[a+6] ||
                        Math.abs(dot(delta, surface.slice(b+3,b+6))) >= surface[b+6]) continue;
                links[i].push(j);
                links[j].push(i);
            }
        }
        const key = `${x},${y},${z}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(i);
    }
    const piece = new Array(count), seeded = [], anchored = new Set(anchors);
    for (let i = 0; i < count; i++) {
        if (piece[i] !== undefined) continue;
        const component = seeded.length, queue = [i];
        piece[i] = component;
        let hasAnchor = false;
        while (queue.length) {
            const vertex = queue.pop();
            if (anchored.has(vertex)) hasAnchor = true;
            for (const other of links[vertex]) {
                if (piece[other] !== undefined) continue;
                piece[other] = component;
                queue.push(other);
            }
        }
        seeded.push(hasAnchor);
    }
    return {links, piece, seeded};
}

function addConnectivity(data, cfg) {
    const reach = Math.max(0.2, Math.min(1.2, cfg.detach?.linkReach ?? 0.45));
    data.linkReach = reach;
    for (const model of Object.values(data.models)) {
        model.connectivity = Object.fromEntries(Object.entries(model.parts).map(([id, surface]) =>
            [id, buildLinks(surface, model.anchors?.[id], reach)]));
    }
}

// Skin under the clothes, for placing wounds. Same sampler and layout as cloth, without a thickness.
function skinSamples(pmx, name, model) {
    const tris = partTriangles(pmx, model.woundMaterials || []);
    if (!tris.length) { console.warn(`  ${name}/skin: no triangles`); return null; }
    const q2 = v => Math.round(v * 100) / 100, flat = [];
    const samples = samplePart(tris, [...(name + '/skin')].reduce((h, c) => (h * 31 + c.codePointAt(0)) | 0, 7));
    for (const {p, n} of samples) flat.push(...p.map(q2), ...n.map(q2), 0);
    console.log(`  ${name}/skin: ${tris.length} tris, ${samples.length} samples`);
    return flat;
}

function main() {
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage.json'), 'utf8'));
    const target = path.join(root, 'kubejs/config/battle_damage_surface.json');
    if (args.includes('--skin-only')) {
        const data = JSON.parse(fs.readFileSync(target, 'utf8'));
        for (const [name, model] of Object.entries(cfg.models)) {
            const file = path.join(root, model.pmx);
            if (!data.models[name] || !fs.existsSync(file)) { console.warn(`skip ${name}`); continue; }
            const skin = skinSamples(readPmx(file), name, model);
            if (skin) data.models[name].skin = skin; else delete data.models[name].skin;
        }
        fs.writeFileSync(target, JSON.stringify(data));
        console.log(`wrote ${path.relative(root, target)} (${fs.statSync(target).size} bytes)`);
        return;
    }
    if (args.includes('--links-only')) {
        const data = JSON.parse(fs.readFileSync(target, 'utf8'));
        addConnectivity(data, cfg);
        fs.writeFileSync(target, JSON.stringify(data));
        return;
    }
    const out = {version: 1, spacing: SPACING, models: {}};
    for (const [name, model] of Object.entries(cfg.models)) {
        const file = path.join(root, model.pmx);
        if (!fs.existsSync(file)) { console.warn(`skip ${name}: ${model.pmx} not found`); continue; }
        const pmx = readPmx(file), parts = {}, areas = {}, anchors = {};
        for (const [id, part] of Object.entries(model.parts)) {
            const tris = partTriangles(pmx, part.materials || []);
            if (!tris.length) { console.warn(`  ${name}/${id}: no triangles`); continue; }
            const grid = triangleGrid(tris, 0.25);
            const samples = samplePart(tris, [...(name + '/' + id)].reduce((h, c) => (h * 31 + c.codePointAt(0)) | 0, 7));
            const flat = [], halves = [];
            let tight = 0;
            const anchored = [];
            samples.forEach((sample, index) => { if (physicsShare(pmx, sample) < 0.5) anchored.push(index); });
            // All rigid or all physics: nothing marks where it hangs, so the runtime keeps the largest piece.
            // A stray anchored sample or two (Yuyuko's skirt has one) is noise, not a waistband.
            if (anchored.length >= Math.max(3, samples.length * 0.01) && anchored.length < samples.length * 0.95) anchors[id] = anchored;
            for (const {p, n} of samples) {
                const reach = 3;
                const [wallIn, nextIn] = layers(hits(grid, tris, p, n.map(v => -v), reach));
                const [wallOut, nextOut] = layers(hits(grid, tris, p, n, reach));
                const own = Math.max(wallIn, wallOut) + MARGIN;
                // Halfway to the next layer, but never less than the cloth itself.
                const room = 0.5 * Math.min(nextIn, nextOut);
                const half = Math.max(MIN_HALF, Math.max(own, Math.min(MAX_HALF, room)));
                if (own > room) tight++;
                halves.push(half);
                const q2 = v => Math.round(v * 100) / 100;
                flat.push(...p.map(q2), ...n.map(q2), q2(half));
            }
            halves.sort((a, b) => a - b);
            const q = f => halves[Math.min(halves.length - 1, Math.floor(f * halves.length))].toFixed(3);
            console.log(`  ${name}/${id}: ${tris.length} tris, ${samples.length} samples, ${anchors[id] ? anchors[id].length : 'no'} anchors, half p10 ${q(.1)} p50 ${q(.5)} p90 ${q(.9)}, cloth wider than the gap at ${tight}`);
            parts[id] = flat;
            areas[id] = Math.round(tris.reduce((sum, t) => sum + t.area, 0) * 100) / 100;
        }
        out.models[name] = {parts, areas, anchors};
        const skin = skinSamples(pmx, name, model);
        if (skin) out.models[name].skin = skin;
    }
    addConnectivity(out, cfg);
    fs.writeFileSync(target, JSON.stringify(out));
    console.log(`wrote ${path.relative(root, target)} (${fs.statSync(target).size} bytes)`);
}

main();
