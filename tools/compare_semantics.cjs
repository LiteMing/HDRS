#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Accuracy of a garment annotation (LLM cache, author sidecar or a fixture) against a hand battle_damage.json entry.
//
//   node tools/compare_semantics.cjs --model <model folder> [--semantics <file>] [--out <dir>]
//
// Without --semantics it reads what the game reads: the LLM cache (kubejs/config/model_semantics_cache, by PMX
// hash through index.json), the pack override and the author model.semantics.json, merged. Writes
// <out>/<model>.md and .json (default scratch/semantics_reports, outside the shipped pack) and prints a summary.
// Scores: part grouping (materials per garment), inner/outer layer, penetration order, cloth, unified id, morph
// purpose (hide, loosen, damage stages).
const fs = require('node:fs');
const path = require('node:path');
const {load, root} = require('./garments_lib.cjs');

function rate(hit, total) { return total ? hit / total : null; }
function pct(value) { return value === null ? 'n/a' : (value * 100).toFixed(0) + '%'; }
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));

function compare(modelId, semantics, hand, options = {}) {
    const lib = load();
    const settings = options.derive || {};
    const legacy = settings.legacyPartIds || {};
    const partCloth = options.partCloth || {};
    const regions = options.regions || null;
    const garments = JSON.parse(JSON.stringify(semantics.garments || {}));
    const threshold = typeof settings.confidence === 'number' ? settings.confidence : 0.6;
    const handParts = hand.parts || {};
    const handMaterial = new Map();
    for (const [id, part] of Object.entries(handParts)) for (const m of part.materials) handMaterial.set(m, id);
    const report = {modelId, semanticsSources: semantics.sources || [semantics.source || 'file'], threshold, parts: {}, extra: [],
        scores: {}, morphs: [], notes: []};

    // Grouping: each hand part against the garments holding its materials.
    let jaccardSum = 0, materialHits = 0, materialTotal = 0;
    const garmentToPart = {};
    for (const [gid, g] of Object.entries(garments)) {
        const votes = {};
        for (const m of g.materials || []) if (handMaterial.has(m)) votes[handMaterial.get(m)] = (votes[handMaterial.get(m)] || 0) + 1;
        const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
        if (best) garmentToPart[gid] = best[0];
        else report.extra.push({garment: gid, materials: g.materials, confidence: g.confidence});
    }
    for (const [id, part] of Object.entries(handParts)) {
        const holders = Object.entries(garments).filter(([, g]) => (g.materials || []).some(m => part.materials.includes(m)));
        const union = [...new Set(holders.flatMap(([, g]) => g.materials))];
        const inside = union.filter(m => part.materials.includes(m)).length;
        const jaccard = inside / new Set([...union, ...part.materials]).size;
        jaccardSum += jaccard;
        const kind = !holders.length ? 'missing' : holders.length === 1 && sameSet(holders[0][1].materials, part.materials) ? 'exact'
            : sameSet(union, part.materials) ? (holders.every(([, g]) => sameSet(g.materials, part.materials)) ? 'split by region' : 'split') : 'differs';
        for (const m of part.materials) {
            materialTotal++;
            const owner = holders.find(([, g]) => g.materials.includes(m));
            if (owner && garmentToPart[owner[0]] === id) materialHits++;
        }
        const expectedId = legacy[id] || null;
        const row = {hand: id, materials: part.materials, garments: holders.map(([gid]) => gid), kind, jaccard: +jaccard.toFixed(3)};
        if (expectedId) row.expectedId = expectedId, row.idMatches = holders.some(([gid]) => lib.baseRole(gid) === lib.baseRole(expectedId));
        // Layer: hand outer/inner against the garment's layer (accessory and footwear count as outer).
        const layer = g => g.layer === 'inner' ? 'inner' : 'outer';
        row.layer = {hand: part.layer, garments: holders.map(([, g]) => g.layer), matches: holders.length > 0 && holders.every(([, g]) => layer(g) === part.layer)};
        const cloth = part.cloth || partCloth[id] || null;
        if (cloth) row.cloth = {hand: cloth, garments: holders.map(([, g]) => g.cloth), matches: holders.length > 0 && holders.every(([, g]) => g.cloth === cloth)};
        const handTarget = part.penetrateTo || null;
        const target = holders.map(([, g]) => g.penetrateTo || null).find(Boolean) || null;
        row.penetrateTo = {hand: handTarget, garment: target, matches: handTarget ? !!target && garmentToPart[target] === handTarget : !target};
        row.confidence = holders.map(([, g]) => g.confidence);
        row.belowThreshold = holders.filter(([, g]) => !(g.confidence >= threshold)).map(([gid]) => gid);
        report.parts[id] = row;
    }
    const skin = Object.entries(semantics.materials || {}).filter(([, v]) => v && v.role === 'skin_base').map(([k]) => k);
    report.skin = {hand: hand.skinMaterials || [], semantics: skin, matches: sameSet(skin, hand.skinMaterials || [])};

    // Morph purpose.
    const handMorphs = [];
    for (const [id, part] of Object.entries(handParts)) {
        if (part.hideMorph) handMorphs.push({purpose: 'hide', part: id, morph: part.hideMorph});
        const loosen = (hand.loosenMorphs || {})[id];
        if (loosen) handMorphs.push({purpose: 'loosen', part: id, morph: loosen});
        const staged = regions && regions.parts && regions.parts[id];
        if (staged && Array.isArray(staged.morphs)) for (const morph of staged.morphs) handMorphs.push({purpose: 'stage', part: id, morph});
    }
    if (!(regions && regions.parts)) for (const morph of hand.damageStageMorphs || []) handMorphs.push({purpose: 'stage', part: '*', morph});
    const assigned = [];
    for (const [gid, g] of Object.entries(garments)) {
        const m = g.morphs || {};
        if (m.hide) assigned.push({purpose: 'hide', garment: gid, morph: m.hide});
        for (const morph of m.loosen || []) assigned.push({purpose: 'loosen', garment: gid, morph});
        for (const morph of m.stage || []) assigned.push({purpose: 'stage', garment: gid, morph});
        for (const [key, morph] of Object.entries(m.variants || {})) assigned.push({purpose: 'variant:' + key, garment: gid, morph});
    }
    let morphHits = 0;
    for (const want of handMorphs) {
        const got = assigned.find(a => a.morph === want.morph);
        const purposeOk = !!got && got.purpose === want.purpose;
        const partOk = !!got && (want.part === '*' || garmentToPart[got.garment] === want.part);
        if (purposeOk && partOk) morphHits++;
        report.morphs.push({...want, garment: got ? got.garment : null, assignedPurpose: got ? got.purpose : null, matches: purposeOk && partOk});
    }
    const extraMorphs = assigned.filter(a => !handMorphs.some(h => h.morph === a.morph));
    report.extraMorphs = extraMorphs;

    const rows = Object.values(report.parts);
    const count = (fn) => rows.filter(fn).length;
    report.scores = {
        grouping: rate(jaccardSum, rows.length),
        groupingExact: rate(count(r => r.kind === 'exact' || r.kind === 'split by region'), rows.length),
        materialAssignment: rate(materialHits, materialTotal),
        layer: rate(count(r => r.layer.matches), rows.length),
        penetrateTo: rate(count(r => r.penetrateTo.matches), rows.length),
        cloth: rate(count(r => r.cloth && r.cloth.matches), count(r => !!r.cloth)),
        unifiedId: rate(count(r => r.idMatches === true), count(r => r.expectedId !== undefined)),
        morphPurpose: rate(morphHits, handMorphs.length),
        skin: report.skin.matches ? 1 : 0
    };
    if (report.extra.length) report.notes.push(`${report.extra.length} garment(s) on materials the hand config does not use: ${report.extra.map(e => e.garment).join(', ')}`);
    const splits = rows.filter(r => r.kind === 'split by region');
    if (splits.length) report.notes.push(`split by region (one material, several garments): ${splits.map(r => r.hand + ' -> ' + r.garments.join('+')).join('; ')}`);
    return report;
}

function markdown(report) {
    const s = report.scores, lines = [];
    lines.push(`# Garment semantics vs hand config: ${report.modelId}`, '');
    lines.push(`Sources: ${report.semanticsSources.join(' + ')}; confidence threshold ${report.threshold}.`, '');
    lines.push('| score | value |', '|---|---|');
    for (const [k, v] of Object.entries(s)) lines.push(`| ${k} | ${pct(v)} |`);
    lines.push('', '| hand part | garments | grouping | layer | penetrateTo | cloth | id |', '|---|---|---|---|---|---|---|');
    for (const r of Object.values(report.parts)) {
        lines.push(`| ${r.hand} | ${r.garments.join(', ') || '-'} | ${r.kind} (${r.jaccard}) | ${r.layer.hand} / ${r.layer.garments.join(',') || '-'} ${r.layer.matches ? 'ok' : 'X'}` +
            ` | ${r.penetrateTo.hand || '-'} / ${r.penetrateTo.garment || '-'} ${r.penetrateTo.matches ? 'ok' : 'X'}` +
            ` | ${r.cloth ? r.cloth.hand + ' / ' + r.cloth.garments.join(',') + (r.cloth.matches ? ' ok' : ' X') : '-'}` +
            ` | ${r.expectedId ? r.expectedId + (r.idMatches ? ' ok' : ' X') : '-'} |`);
    }
    lines.push('', `Skin: hand ${report.skin.hand.join(', ')} / semantics ${report.skin.semantics.join(', ')} ${report.skin.matches ? 'ok' : 'X'}`, '');
    if (report.morphs.length) {
        lines.push('| morph | hand purpose | hand part | assigned | garment |', '|---|---|---|---|---|');
        for (const m of report.morphs) lines.push(`| ${m.morph} | ${m.purpose} | ${m.part} | ${m.assignedPurpose || '-'} ${m.matches ? 'ok' : 'X'} | ${m.garment || '-'} |`);
        lines.push('');
    }
    if (report.extraMorphs.length) lines.push('Morphs the annotation uses that the hand config does not: ' +
        report.extraMorphs.map(m => `${m.morph} (${m.purpose}, ${m.garment})`).join('; '), '');
    for (const note of report.notes) lines.push('- ' + note);
    return lines.join('\n') + '\n';
}

function main(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[++i];
    if (!args.model) { console.error('usage: node tools/compare_semantics.cjs --model <model folder> [--semantics file] [--out dir]'); return 2; }
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage.json'), 'utf8'));
    const hand = cfg.models[args.model];
    if (!hand) { console.error(`battle_damage.json has no hand config for ${args.model}`); return 2; }
    const semantics = args.semantics ? JSON.parse(fs.readFileSync(path.resolve(args.semantics), 'utf8')) : load().readSemantics(args.model);
    if (!semantics || !semantics.garments || !Object.keys(semantics.garments).length) {
        console.error(`no garment annotation for ${args.model}: run /cchat_script model_semantics annotate first, or pass --semantics`); return 2;
    }
    let regions = null;
    try { regions = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage_regions.json'), 'utf8'))[args.model] || null; } catch (missing) {}
    const report = compare(args.model, semantics, hand, {derive: cfg.derive, partCloth: cfg.wear && cfg.wear.partCloth, regions});
    const dir = path.resolve(args.out || path.join(root, 'scratch/semantics_reports'));
    fs.mkdirSync(dir, {recursive: true});
    const base = path.join(dir, args.model.replace(/[\\/:*?"<>|]/g, '_'));
    fs.writeFileSync(base + '.json', JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(base + '.md', markdown(report));
    console.log(`${args.model}: ` + Object.entries(report.scores).map(([k, v]) => `${k} ${pct(v)}`).join(', '));
    console.log(`report: ${path.relative(root, base)}.md`);
    return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = {compare, markdown};
