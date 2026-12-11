#!/usr/bin/env node
// Samples the real cloth surface of every battle-damage part for placing holes.
//
//   node tools/build_damage_surface.cjs [--spacing 0.2] [--links-only] [--skin-only] [--edges-only]
//
// Writes kubejs/config/battle_damage_surface.json:
//   {version, spacing, models: {<model>: {parts: {<part>: [x, y, z, nx, ny, nz, half, ...]}, areas: {<part>: area}}}}
// "areas" is the one-sided mesh area of each part in rest units², for sizing holes against the garment.
// "edges" gives, per part and sample, the distance to the nearest free edge: a mesh boundary of the part (welded by
// position, so UV seams do not count) that hangs in the air, like a hem or cuff. Boundaries lying on another
// material (a sleeve sewn to the coat, a collar on the neck) are attached and ignored. Capped at EDGE_CAP.
// "anchors" lists, per part, the samples where the garment hangs on the body: cloth weighted mostly to bones
// without a physics body (with "anchorBones" on the part: rigid and weighted mostly to those bones). Cloth that
// holes cut off from every anchor is missing too (it falls away). A part with no anchors (all physics, or all
// rigid) keeps its largest piece instead.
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

// A pinned prefix keeps the existing sample indices stable when a model folder is renamed.
function sampleSeed(name, model, part) {
    const fold = (h, c) => (h * 31 + c.codePointAt(0)) | 0;
    const prefix = Number.isInteger(model.surfaceSeed) ? model.surfaceSeed : Array.from(name).reduce(fold, 7);
    return Array.from('/' + part).reduce(fold, prefix);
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

function samplePart(tris, seed, spacing = SPACING) {
    const random = rng(seed), points = [], taken = new Set(), dedupe = spacing;
    let carry = 0;
    for (const t of tris) {
        carry += t.area / (spacing * spacing);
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

// Share of a sample's skin weight on the named bones (a part's anchorBones).
function boneShare(pmx, {t, w}, names, where) {
    if (!Array.isArray(names) || !names.length) throw new Error(`${where}: anchorBones must list bone names`);
    const wanted = new Set(names.map(name => {
        const index = pmx.bones.findIndex(bone => bone.name === name);
        if (index < 0) throw new Error(`${where}: anchorBones names a missing bone ${name}`);
        return index;
    }));
    return t.v.reduce((sum, vertex, k) => sum + w[k] * vertex.indices.reduce((s, bone, i) =>
        s + (wanted.has(bone) ? vertex.weights[i] : 0), 0), 0);
}

// Samples within ROOT_REACH of the head of a chain-root physics bone (one whose parent swings with the body, not
// with physics) that the part is skinned to: where an all-physics garment hangs.
const ROOT_REACH = 0.5;
function chainRootSamples(pmx, samples) {
    const used = new Set();
    samples.forEach(({t}) => t.v.forEach(vertex => vertex.indices.forEach((bone, i) => { if (vertex.weights[i] > 0) used.add(bone); })));
    const heads = [...pmx.physicsBones].filter(b => used.has(b) && !pmx.physicsBones.has(pmx.bones[b].parent))
        .map(b => rest(pmx.bones[b].position));
    const anchored = [];
    samples.forEach(({p}, index) => {
        if (heads.some(h => dot(sub(p, h), sub(p, h)) <= ROOT_REACH * ROOT_REACH)) anchored.push(index);
    });
    return anchored;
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
function skinSamples(pmx, name, model, spacing = SPACING) {
    const tris = partTriangles(pmx, model.woundMaterials || []);
    if (!tris.length) { console.warn(`  ${name}/skin: no triangles`); return null; }
    const q2 = v => Math.round(v * 100) / 100, flat = [];
    const samples = samplePart(tris, sampleSeed(name, model, 'skin'), spacing);
    for (const {p, n} of samples) flat.push(...p.map(q2), ...n.map(q2), 0);
    console.log(`  ${name}/skin: ${tris.length} tris, ${samples.length} samples`);
    return flat;
}

const EDGE_CAP = 2, ATTACHED = 0.06;
function weldKey(p) { return p.map(v => Math.round(v * 1000)).join(','); }
function segmentDistance(q, a, b) {
    const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(q, a), ab) / Math.max(1e-12, dot(ab, ab))));
    return Math.hypot(...sub(q, a.map((v, i) => v + ab[i] * t)));
}
// Free boundary segments of one part.
function freeEdges(pmx, model, part) {
    const own = new Set(part.materials || []), tris = partTriangles(pmx, part.materials || []);
    const count = new Map(), seg = new Map();
    for (const t of tris) for (let k = 0; k < 3; k++) {
        const a = t.p[k], b = t.p[(k + 1) % 3], ka = weldKey(a), kb = weldKey(b);
        if (ka === kb) continue;
        const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        count.set(key, (count.get(key) || 0) + 1);
        seg.set(key, [a, b]);
    }
    const boundary = [];
    for (const [key, n] of count) if (n === 1) boundary.push(seg.get(key));
    // Other materials' vertices on a grid, to tell sewn-on boundaries from hanging ones.
    const cell = 0.25, grid = new Map(), gkey = (x, y, z) => x + ',' + y + ',' + z;
    for (const m of pmx.materials) {
        if (own.has(m.name)) continue;
        for (const id of m.ids) {
            const p = rest(pmx.vertices[id].position), k = gkey(...p.map(v => Math.floor(v / cell)));
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push(p);
        }
    }
    const near = q => {
        const c = q.map(v => Math.floor(v / cell));
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
            for (const p of grid.get(gkey(c[0] + dx, c[1] + dy, c[2] + dz)) || []) if (Math.hypot(...sub(p, q)) < ATTACHED) return true;
        return false;
    };
    const free = boundary.filter(([a, b]) => !(near(a) && near(b)) && !near(a.map((v, i) => (v + b[i]) / 2)));
    return {boundary: boundary.length, free};
}
// Adds data.models[model].edges[part] = [distance per sample]; samples themselves stay as they are.
function addEdges(data, cfg, parsedModels) {
    for (const [name, model] of Object.entries(cfg.models)) {
        const file = path.join(root, model.pmx), entry = data.models[name];
        if (!entry || !fs.existsSync(file)) continue;
        const pmx = parsedModels && parsedModels[name] || readPmx(file), edges = {};
        for (const [id, part] of Object.entries(model.parts)) {
            const flat = entry.parts[id];
            if (!flat) continue;
            const {boundary, free} = freeEdges(pmx, model, part);
            const cell = 0.5, grid = new Map(), gkey = (x, y, z) => x + ',' + y + ',' + z;
            free.forEach((s, i) => {
                const lo = [0, 1, 2].map(a => Math.floor(Math.min(s[0][a], s[1][a]) / cell));
                const hi = [0, 1, 2].map(a => Math.floor(Math.max(s[0][a], s[1][a]) / cell));
                for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
                    const k = gkey(x, y, z);
                    if (!grid.has(k)) grid.set(k, []);
                    grid.get(k).push(i);
                }
            });
            const out = [];
            let close = 0;
            const reach = Math.ceil(EDGE_CAP / cell);
            for (let k = 0; k < flat.length; k += 7) {
                const q = flat.slice(k, k + 3), c = q.map(v => Math.floor(v / cell));
                let best = EDGE_CAP;
                const seen = new Set();
                for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) for (let dz = -reach; dz <= reach; dz++)
                    for (const i of grid.get(gkey(c[0] + dx, c[1] + dy, c[2] + dz)) || []) {
                        if (seen.has(i)) continue;
                        seen.add(i);
                        best = Math.min(best, segmentDistance(q, free[i][0], free[i][1]));
                    }
                if (best < 0.35) close++;
                out.push(Math.round(best * 100) / 100);
            }
            edges[id] = out;
            console.log(`  ${name}/${id}: ${boundary} boundary segments, ${free.length} free, ${close}/${out.length} samples within 0.35`);
        }
        entry.edges = edges;
    }
}

// Faces for local strip routing. Weld UV duplicates by exact rest position, and allow crossings only over
// edges shared by two consistently oriented faces. Keep separate meshes for each drawable wound surface.
function wrapMeshes(pmx, model) {
    const groups = {'': model.woundMaterials || []};
    for (const material of Object.keys(model.woundSurfaces || {})) groups[material] = [material];
    const meshes = [];
    for (const [material, materials] of Object.entries(groups)) {
        const vertices = [], faces = [], ids = new Map(), edges = new Map();
        const cells = Object.create(null), largeFaces = [];
        for (const tri of partTriangles(pmx, materials)) {
            const corners = tri.p.map(p => {
                const key = p.join(',');
                if (!ids.has(key)) {
                    ids.set(key, vertices.length / 3);
                    vertices.push(...p.map(v => Math.round(v * 100000) / 100000));
                }
                return ids.get(key);
            });
            // Runtime face normals should face outwards even on PMX files with reversed winding.
            if (dot(cross(sub(tri.p[1], tri.p[0]), sub(tri.p[2], tri.p[0])), tri.n[0]) < 0) corners.reverse();
            const base = faces.length;
            faces.push(...corners, -1, -1, -1);
            // Index local picks offline. Include the runtime hit tolerance on both sides of a cell boundary.
            const lo = [0, 1, 2].map(k => Math.floor(Math.min(...tri.p.map(p => p[k])) - 0.0151));
            const hi = [0, 1, 2].map(k => Math.floor(Math.max(...tri.p.map(p => p[k])) + 0.0151));
            if ((hi[0]-lo[0]+1) * (hi[1]-lo[1]+1) * (hi[2]-lo[2]+1) > 64) largeFaces.push(base);
            else for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
                const key = [x, y, z].join(',');
                (cells[key] || (cells[key] = [])).push(base);
            }
            for (let i = 0; i < 3; i++) {
                const a = corners[(i + 1) % 3], b = corners[(i + 2) % 3];
                const key = Math.min(a, b) + '/' + Math.max(a, b);
                if (!edges.has(key)) edges.set(key, []);
                edges.get(key).push({a, b, base, i});
            }
        }
        for (const list of edges.values()) {
            if (list.length !== 2 || list[0].a !== list[1].b || list[0].b !== list[1].a) continue;
            const [a, b] = list;
            faces[a.base + 3 + a.i] = b.base;
            faces[b.base + 3 + b.i] = a.base;
        }
        if (faces.length) meshes.push({material, vertices, faces, cells, largeFaces});
    }
    return meshes;
}

function buildModelSurface(pmx, name, model, cfg = {}, spacing = SPACING) {
    const entry = {parts: {}, areas: {}, anchors: {}};
    for (const [id, part] of Object.entries(model.parts || {})) {
        const tris = partTriangles(pmx, part.materials || []);
        if (!tris.length) { console.warn(`  ${name}/${id}: no triangles`); continue; }
        const grid = triangleGrid(tris, 0.25);
        const seed = sampleSeed(name, model, id);
        const samples = samplePart(tris, seed, spacing), flat = [], halves = [];
        let tight = 0;
        let anchored = [];
        samples.forEach((sample, index) => { if (physicsShare(pmx, sample) < 0.5) anchored.push(index); });
        // Split garments can follow the same rigid arm bones but hang from a torso seam.
        if (part.anchorBones !== undefined) anchored = anchored.filter(index => boneShare(pmx, samples[index], part.anchorBones, `${name}/${id}`) >= 0.5);
        // A few stray samples do not make a waistband; all-rigid cloth keeps its largest piece at runtime.
        const enough = list => list.length >= Math.max(3, samples.length * 0.01) && list.length < samples.length * 0.95;
        if (!enough(anchored)) anchored = chainRootSamples(pmx, samples);
        if (enough(anchored)) entry.anchors[id] = anchored;
        for (const {p, n} of samples) {
            const reach = 3;
            const [wallIn, nextIn] = layers(hits(grid, tris, p, n.map(v => -v), reach));
            const [wallOut, nextOut] = layers(hits(grid, tris, p, n, reach));
            const own = Math.max(wallIn, wallOut) + MARGIN;
            const room = 0.5 * Math.min(nextIn, nextOut);
            const half = Math.max(MIN_HALF, Math.max(own, Math.min(MAX_HALF, room)));
            if (own > room) tight++;
            halves.push(half);
            const q2 = v => Math.round(v * 100) / 100;
            flat.push(...p.map(q2), ...n.map(q2), q2(half));
        }
        halves.sort((a, b) => a - b);
        const q = f => halves[Math.min(halves.length - 1, Math.floor(f * halves.length))].toFixed(3);
        console.log(`  ${name}/${id}: ${tris.length} tris, ${samples.length} samples, ${entry.anchors[id] ? entry.anchors[id].length : 'no'} anchors, half p10 ${q(.1)} p50 ${q(.5)} p90 ${q(.9)}, cloth wider than the gap at ${tight}`);
        entry.parts[id] = flat;
        entry.areas[id] = Math.round(tris.reduce((sum, t) => sum + t.area, 0) * 100) / 100;
    }
    const skin = skinSamples(pmx, name, model, spacing);
    if (skin) entry.skin = skin;
    entry.wrapMeshes = wrapMeshes(pmx, model);
    const data = {spacing, models: {[name]: entry}};
    addConnectivity(data, cfg);
    addEdges(data, {models: {[name]: model}}, {[name]: pmx});
    return entry;
}

function main() {
    if (args.includes('--sidecar')) {
        if (!args.includes('--wrap-mesh-only')) throw Error('--sidecar requires --wrap-mesh-only');
        const file = path.resolve(args[args.indexOf('--sidecar') + 1]);
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        const model = data.sections?.['battle_damage.json']?.models;
        const surface = data.sections?.['battle_damage_surface.json']?.models;
        if (!model?.pmx || !surface?.skin) throw Error('Expected a configured model and its skin samples in this sidecar');
        const pmx = path.resolve(root, model.pmx);
        const crypto = require('node:crypto');
        if (crypto.createHash('sha256').update(fs.readFileSync(pmx)).digest('hex') !== data.pmxSha256)
            throw Error('PMX hash differs from the sidecar: ' + pmx);
        surface.wrapMeshes = wrapMeshes(readPmx(pmx), model);
        const temp = file + '.' + crypto.randomUUID() + '.tmp';
        try {
            fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', {flag: 'wx'});
            fs.renameSync(temp, file);
        } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
        console.log('wrote wrap meshes for ' + data.modelId);
        return;
    }
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage.json'), 'utf8'));
    const target = path.join(root, 'kubejs/config/battle_damage_surface.json');
    if (args.includes('--skin-only') || args.includes('--wrap-mesh-only')) {
        const data = JSON.parse(fs.readFileSync(target, 'utf8'));
        for (const [name, model] of Object.entries(cfg.models)) {
            const file = path.join(root, model.pmx);
            if (!data.models[name] || !fs.existsSync(file)) { console.warn(`skip ${name}`); continue; }
            const pmx = readPmx(file);
            if (args.includes('--wrap-mesh-only')) data.models[name].wrapMeshes = wrapMeshes(pmx, model);
            else {
                const skin = skinSamples(pmx, name, model);
                if (skin) data.models[name].skin = skin; else delete data.models[name].skin;
            }
        }
        fs.writeFileSync(target, JSON.stringify(data));
        console.log(`wrote ${path.relative(root, target)} (${fs.statSync(target).size} bytes)`);
        return;
    }
    if (args.includes('--edges-only')) {
        const data = JSON.parse(fs.readFileSync(target, 'utf8'));
        addEdges(data, cfg);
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
        out.models[name] = buildModelSurface(readPmx(file), name, model, cfg);
    }
    fs.writeFileSync(target, JSON.stringify(out));
    console.log(`wrote ${path.relative(root, target)} (${fs.statSync(target).size} bytes)`);
}

module.exports = {readPmx, partTriangles, samplePart, physicsShare, buildModelSurface, wrapMeshes};
if (require.main === module) main();
