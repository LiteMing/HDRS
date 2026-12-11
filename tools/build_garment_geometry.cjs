#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Garment geometry sidecar from a PMX and its garment semantics (LLM cache, pack override or author sidecar).
//
//   node tools/build_garment_geometry.cjs --model <model folder name> [--model-id <catalog id>] [--semantics <file>] [--pmx <file>] [--out <file>]
//
// Writes 3d-skin/EntityPlayer/<model>/model.geometry.json by default: the rest-space measures battle damage needs
// for each unified garment id (bounds, slab sections, weighted bones, rest positions of its bones) plus, for
// garments that share one material through a region (a kimono material holding both long sleeves), the rest-space
// cells of each member's own vertices, so the game splits the shared cloth samples without the PMX.
// The sidecar records the PMX SHA-256; the game ignores it for any other PMX.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {readPmx, measure} = require('../kubejs/tests/battle_damage_pmx.cjs');
const {load, root} = require('./garments_lib.cjs');
const {listModels} = require('./normalize_pmx_models.cjs');

const CELL = 0.35;

function renderPosition(vertex) { const [x, y, z] = vertex.position; return [x, y, -z]; }

// Bones under (and including) the given roots.
function subtree(pmx, roots) {
    const inside = new Array(pmx.bones.length).fill(false);
    pmx.bones.forEach((bone, i) => { if (roots.includes(bone.name)) inside[i] = true; });
    for (let changed = true; changed;) {
        changed = false;
        pmx.bones.forEach((bone, i) => {
            if (!inside[i] && bone.parent >= 0 && inside[bone.parent]) { inside[i] = true; changed = true; }
        });
    }
    return inside;
}

function regionWeight(vertex, inside) {
    let sum = 0;
    vertex.indices.forEach((bone, k) => { if (bone >= 0 && inside[bone]) sum += vertex.weights[k]; });
    return sum;
}

// Vertex ids of a garment: its materials, minus what regions of other garments on the same material carve out,
// or only its own region.
function garmentVertices(pmx, garments, id) {
    const g = garments[id], ids = new Set();
    const regionOf = other => other.region ? {inside: subtree(pmx, other.region.bones), min: other.region.minWeight} : null;
    const own = regionOf(g);
    const carvers = g.region ? [] : Object.entries(garments)
        .filter(([other, value]) => other !== id && value.region && value.materials.some(m => g.materials.includes(m)))
        .map(([, value]) => ({materials: value.materials, ...regionOf(value)}));
    for (const material of pmx.materials) {
        if (!g.materials.includes(material.name)) continue;
        for (const vid of material.ids) {
            const vertex = pmx.vertices[vid];
            if (own && regionWeight(vertex, own.inside) < own.min) continue;
            if (carvers.some(c => c.materials.includes(material.name) && regionWeight(vertex, c.inside) >= c.min)) continue;
            ids.add(vid);
        }
    }
    return ids;
}

// measure() for a vertex subset: triangles with at least two vertices inside belong to the garment.
function measureSubset(pmx, materials, ids) {
    const fake = {...pmx, materials: [{name: '\u0000subset', ids, triangles: []}]};
    for (const material of pmx.materials) {
        if (!materials.includes(material.name)) continue;
        for (let i = 0; i + 2 < material.triangles.length; i += 3) {
            const tri = material.triangles.slice(i, i + 3);
            if (tri.filter(v => ids.has(v)).length >= 2) fake.materials[0].triangles.push(...tri);
        }
    }
    return measure(fake, ['\u0000subset']);
}

function cells(pmx, ids) {
    const counts = new Map();
    for (const vid of ids) {
        const [x, y, z] = renderPosition(pmx.vertices[vid]);
        const key = [Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL)].join(',');
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    const flat = [];
    for (const [key, n] of [...counts].sort()) flat.push(...key.split(',').map(Number), n);
    return {size: CELL, flat};
}

// The garment's main deforming bones: the most weighted non-physics bones, up to two, each at least a quarter of
// the first.
function mainBones(pmx, ids) {
    const weights = new Map();
    for (const vid of ids) pmx.vertices[vid].indices.forEach((bone, k) => {
        if (bone >= 0 && !pmx.physicsBones.has(bone) && pmx.vertices[vid].weights[k] > 0)
            weights.set(bone, (weights.get(bone) || 0) + pmx.vertices[vid].weights[k]);
    });
    const sorted = [...weights].sort((a, b) => b[1] - a[1]);
    return sorted.filter(([, w], i) => i < 2 && w >= sorted[0][1] / 4).map(([bone]) => pmx.bones[bone].name);
}

function buildGeometry(pmx, semantics, {modelId, pmxPath = '', pmxSha256 = ''} = {}) {
    const lib = load();
    const names = {materials: new Set(pmx.materials.map(m => m.name)), morphs: pmx.morphs, bones: pmx.bones.map(b => b.name)};
    const checked = lib.validateGarments(semantics.garments || {}, lib.namesFromGeometry({
        materialNames: [...names.materials], morphNames: names.morphs, boneNames: names.bones}));
    const garments = JSON.parse(JSON.stringify(checked.garments));
    const materialNames = pmx.materials.map(m => m.name);
    const info = semantics.materials || {};
    const skin = [...new Set(materialNames.filter(n => info[n] && info[n].role === 'skin_base'))];
    const faces = [...new Set(materialNames.filter(n => info[n] && info[n].role === 'face'))];
    const bonePos = new Map(pmx.bones.map(b => [b.name, b.position]));
    const out = {schemaVersion: 1, kind: 'rest-garment-geometry', modelId, pmxSha256, pmx: pmxPath,
        generatedBy: 'tools/build_garment_geometry.cjs', materialNames, morphNames: pmx.morphs.slice(),
        boneNames: pmx.bones.map(b => b.name), restBounds: measure(pmx, materialNames).restBounds, garments: {},
        errors: checked.errors};
    if (skin.length) out.skinBounds = measure(pmx, skin).restBounds;
    const top = faces.length ? measure(pmx, faces).restBounds.max[1] : out.restBounds.max[1] * 0.96;
    out.fallbackHeight = Math.round(top * 10) / 10 + 0.1;
    out.fallbackHeight = Math.round(out.fallbackHeight * 10) / 10;
    const owners = new Map();
    for (const [id, g] of Object.entries(garments)) for (const m of g.materials) owners.set(m, [...(owners.get(m) || []), id]);
    for (const [id, g] of Object.entries(garments)) {
        const shared = g.materials.some(m => owners.get(m).length > 1);
        const ids = shared ? garmentVertices(pmx, garments, id) : null;
        if (ids && !ids.size) { out.errors.push(`garments.${id}: its region holds no vertex`); continue; }
        const measured = shared ? measureSubset(pmx, g.materials, ids) : measure(pmx, g.materials);
        const vertexIds = ids || new Set(pmx.materials.filter(m => g.materials.includes(m.name)).flatMap(m => [...m.ids]));
        const bone = mainBones(pmx, vertexIds);
        const row = {materials: g.materials, restBounds: measured.restBounds, fallbackCenter: measured.fallbackCenter,
            fallbackSections: measured.fallbackSections, weightedBones: measured.weightedBones.slice(0, 4), bone,
            boneRestPos: bone.map(name => { const [x, y, z] = bonePos.get(name); return [x, y, -z]; }),
            vertexCount: measured.vertexCount};
        if (g.region) row.region = g.region;
        if (shared) {
            row.cells = cells(pmx, ids);
            // The member without a region is the cloth body: it hangs from its own bones.
            if (!g.region) row.anchorBones = bone.slice();
        }
        out.garments[id] = row;
    }
    return out;
}

function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function main(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[++i];
    if (!args.model) { console.error('usage: node tools/build_garment_geometry.cjs --model <model folder> [--model-id catalog-id] [--semantics file] [--pmx file] [--out file]'); return 2; }
    const folder = path.join(root, '3d-skin/EntityPlayer', args.model);
    const pmxFile = args.pmx ? path.resolve(args.pmx) : (() => {
        const list = fs.readdirSync(folder).filter(f => f.toLowerCase().endsWith('.pmx'));
        if (list.length !== 1) throw new Error(`expected one .pmx in ${folder}, found ${list.length}: pass --pmx`);
        return path.join(folder, list[0]);
    })();
    const catalogRow = listModels({model: args.model}).find(row => path.resolve(row.path) === path.resolve(pmxFile));
    const modelId = args['model-id'] || catalogRow && catalogRow.modelId || args.model;
    const hash = sha256(pmxFile), lib = load({catalog: {folderNameForId: id => id === modelId ? args.model : id}});
    let semantics = args.semantics ? JSON.parse(fs.readFileSync(path.resolve(args.semantics), 'utf8')) : lib.readSemantics(modelId);
    if (!semantics) throw new Error('no semantics for ' + modelId + ': run the in-game annotation or pass --semantics');
    if (semantics.pmxSha256 && semantics.pmxSha256 !== hash) throw new Error('semantics were made for another PMX (' + semantics.pmxSha256 + ')');
    const geometry = buildGeometry(readPmx(pmxFile), semantics, {modelId, pmxSha256: hash,
        pmxPath: path.relative(root, pmxFile).split(path.sep).join('/')});
    const variantKey = modelId.indexOf('@pmx_') === 0 ? modelId.slice('@pmx_'.length) : '';
    const out = args.out ? path.resolve(args.out) : path.join(folder, 'model.geometry' + (variantKey ? '.' + variantKey : '') + '.json');
    fs.writeFileSync(out, JSON.stringify(geometry) + '\n');
    console.log(`wrote ${path.relative(root, out)}: ${Object.keys(geometry.garments).length} garments` +
        (geometry.errors.length ? `, ${geometry.errors.length} dropped: ${geometry.errors.join('; ')}` : ''));
    return 0;
}

module.exports = {buildGeometry, garmentVertices, subtree, sha256, CELL};
if (require.main === module) process.exitCode = main(process.argv.slice(2));
