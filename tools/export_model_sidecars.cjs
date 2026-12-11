#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Move a model's data out of the pack configs into its own folder (model-semantics design steps 4-5).
//
//   node tools/export_model_sidecars.cjs --model <model folder> [--check] [--remove] [--restore]
//
// Writes 3d-skin/EntityPlayer/<model>/rest.model_data.json with every pack config entry keyed by that model
// (battle damage config, cloth surface samples, stage regions, erosion fields, body morph urges, feeding mouths,
// massage regions, skin care). Geometry is keyed by unified garment ids (derive.legacyPartIds) and renamed back to
// the model's part ids when the game reads it (kubejs/startup_scripts/model_sidecars.js), so it is the same data.
// --check verifies that round trip value for value. --remove then deletes the model's entries from the pack
// configs (text-level, the rest of each file untouched) and lists the model in kubejs/config/model_sidecars.local.json
// (git-ignored) so this machine still loads it. Run it again after a generator rewrote a pack config for the model.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {listModels} = require('./normalize_pmx_models.cjs');

const root = path.resolve(__dirname, '..');
const CONFIGS = {
    'battle_damage.json': ['models', 'erosion.models', 'fragments.models'],
    'battle_damage_surface.json': ['models'],
    'battle_damage_regions.json': [''],
    'battle_damage_erosion.json': ['models'],
    'body_morph_urge.json': ['models'],
    'feeding_mouths.json': [''],
    'massage_regions.json': ['models'],
    'skin_care.json': ['models']
};
const configPath = file => path.join(root, 'kubejs/config', file);
const INDEX = path.join(root, 'kubejs/config/model_sidecars.local.json');

function loadSidecars(read, catalog) {
    const context = {global: {}, JsonIO: null, console,
        Java: {loadClass(name) {
            if (name === 'com.shiroha.mmdskin.asset.catalog.ModelCatalogEntry') return catalog || {folderNameForId: id =>
                listModels({model: id})[0] ? listModels({model: id})[0].folder : id};
            throw new Error('Java class unavailable in offline sidecar tests');
        }}};
    const file = path.join(root, 'kubejs/startup_scripts/model_sidecars.js');
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
    return context.global.restModelSidecars;
}
function at(obj, p) { return p === '' ? obj : p.split('.').reduce((o, k) => o && typeof o === 'object' ? o[k] : undefined, obj); }

// Unified id -> part id for the model's battle damage parts (only where it differs and is unambiguous).
function partIdsFor(cfg, modelId) {
    const parts = cfg.models && cfg.models[modelId] && cfg.models[modelId].parts || {};
    const legacy = cfg.derive && cfg.derive.legacyPartIds || {}, out = {}, used = new Map();
    for (const id of Object.keys(parts)) {
        const unified = legacy[id] || id;
        used.set(unified, (used.get(unified) || 0) + 1);
    }
    for (const id of Object.keys(parts)) {
        const unified = legacy[id] || id;
        if (unified !== id && used.get(unified) === 1 && !Object.hasOwn(parts, unified)) out[unified] = id;
    }
    return out;
}
function invert(map) { return Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k])); }
function renameKeys(map, rename) { return Object.fromEntries(Object.entries(map).map(([k, v]) => [rename[k] || k, v])); }
const TO_UNIFIED = {
    'battle_damage_surface.json': (entry, r) => Object.fromEntries(Object.entries(entry).map(([k, v]) =>
        [k, k !== 'skin' && v && typeof v === 'object' && !Array.isArray(v) ? renameKeys(v, r) : v])),
    'battle_damage_regions.json': (entry, r) => ({...entry, ...(entry.parts ? {parts: renameKeys(entry.parts, r)} : {})}),
    'battle_damage_erosion.json': (entry, r) => renameKeys(entry, r)
};

function modelInfo(modelId) {
    const catalogRow = listModels({model: modelId}).find(row => row.modelId === modelId);
    if (catalogRow) return catalogRow;
    if (modelId.startsWith('@pmx_')) return null;
    const folder = path.join(root, '3d-skin/EntityPlayer', modelId);
    const files = fs.readdirSync(folder).filter(file => file.toLowerCase().endsWith('.pmx'));
    const cfg = JSON.parse(fs.readFileSync(configPath('battle_damage.json'), 'utf8'));
    const configured = cfg.models[modelId] && cfg.models[modelId].pmx;
    const pmx = configured ? path.resolve(root, configured) : files.length === 1 ? path.join(folder, files[0]) : null;
    return pmx ? {modelId, folder: modelId, path: pmx, isVariant: false, pmxSha256: require('node:crypto').createHash('sha256').update(fs.readFileSync(pmx)).digest('hex')} : null;
}
function modelSidecarPath(modelId) {
    const info = modelInfo(modelId);
    if (!info) return null;
    const suffix = info.isVariant ? '.' + modelId.slice('@pmx_'.length) : '';
    return path.join(root, '3d-skin/EntityPlayer', info.folder, 'rest.model_data' + suffix + '.json');
}

function exportModel(modelId) {
    const cfg = JSON.parse(fs.readFileSync(configPath('battle_damage.json'), 'utf8'));
    const partIds = partIdsFor(cfg, modelId), toUnified = invert(partIds), sections = {};
    for (const [file, parents] of Object.entries(CONFIGS)) {
        if (!fs.existsSync(configPath(file))) continue;
        const data = JSON.parse(fs.readFileSync(configPath(file), 'utf8'));
        for (const parent of parents) {
            const holder = at(data, parent);
            if (!holder || typeof holder !== 'object' || !Object.hasOwn(holder, modelId)) continue;
            const value = TO_UNIFIED[file] ? TO_UNIFIED[file](holder[modelId], toUnified) : holder[modelId];
            (sections[file] || (sections[file] = {}))[parent] = value;
        }
    }
    const info = modelInfo(modelId);
    const pmxSha256 = info ? info.pmxSha256 : '';
    return {schemaVersion: 1, kind: 'rest-model-data', modelId, pmxSha256, generatedBy: 'tools/export_model_sidecars.cjs',
        partIds, sections};
}

// Every exported entry, read back through the game's merge into configs without it, equals the pack entry.
function check(modelId, data) {
    const lib = loadSidecars(), problems = [];
    const sidecarPath = modelSidecarPath(modelId);
    const read = p => p.endsWith('model_sidecars.local.json') ? {models: [modelId]} : path.resolve(root, p) === sidecarPath ? data : null;
    for (const [file, parents] of Object.entries(CONFIGS)) {
        if (!fs.existsSync(configPath(file))) continue;
        const original = JSON.parse(fs.readFileSync(configPath(file), 'utf8')), stripped = JSON.parse(JSON.stringify(original));
        for (const parent of parents) { const holder = at(stripped, parent); if (holder && typeof holder === 'object') delete holder[modelId]; }
        const merged = JSON.parse(JSON.stringify(lib.merge(file, stripped, read)));
        for (const parent of parents) {
            const a = at(original, parent), b = at(merged, parent);
            const want = a && Object.hasOwn(a, modelId) ? JSON.stringify(a[modelId]) : undefined;
            const got = b && Object.hasOwn(b, modelId) ? JSON.stringify(b[modelId]) : undefined;
            // Entries already moved out earlier are not in the pack to compare with.
            if (want === undefined) continue;
            if (want !== got) problems.push(`${file} ${parent || '<top>'}: ${want === undefined ? 'extra' : got === undefined ? 'missing' : 'differs'}`);
        }
    }
    return problems;
}

// ---- text-level removal: keep the rest of a hand-formatted file byte for byte ------------------------------
function scan(text) {
    let i = 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
    function string() { const start = i++; while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1; i++; return {start, end: i, value: JSON.parse(text.slice(start, i))}; }
    function value() {
        ws();
        const start = i, c = text[i];
        if (c === '{') {
            i++; const members = [];
            ws(); if (text[i] === '}') { i++; return {start, end: i, members}; }
            for (;;) {
                ws(); const key = string(); ws(); i++; // ':'
                const v = value(); members.push({key: key.value, keyStart: key.start, value: v});
                ws(); if (text[i] === ',') { i++; continue; }
                i++; return {start, end: i, members};
            }
        }
        if (c === '[') {
            i++; ws(); if (text[i] === ']') { i++; return {start, end: i}; }
            for (;;) { value(); ws(); if (text[i] === ',') { i++; continue; } i++; return {start, end: i}; }
        }
        if (c === '"') return string();
        while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
        return {start, end: i};
    }
    return value();
}
function removeMember(text, parent, key) {
    let node = scan(text);
    for (const part of parent === '' ? [] : parent.split('.')) {
        const member = (node.members || []).find(m => m.key === part);
        if (!member) return text;
        node = member.value;
    }
    const members = node.members || [], index = members.findIndex(m => m.key === key);
    if (index < 0) return text;
    const m = members[index];
    const lineStart = text.lastIndexOf('\n', m.keyStart - 1) + 1;
    const ownLine = text.slice(lineStart, m.keyStart).trim() === '';
    if (index < members.length - 1) {
        let end = text.indexOf(',', m.value.end) + 1;
        const nl = text.indexOf('\n', end);
        if (ownLine && nl >= 0 && text.slice(end, nl).trim() === '') end = nl + 1;
        else while (end < text.length && text[end] === ' ') end++;
        return text.slice(0, ownLine ? lineStart : m.keyStart) + text.slice(end);
    }
    // The last member: drop the comma after the previous one.
    if (index === 0) {
        // The only member: on its own line the whole line goes, leaving "{\n    }".
        if (!ownLine) return text.slice(0, m.keyStart) + text.slice(m.value.end);
        let end = m.value.end;
        while (text[end] === ' ' || text[end] === '\t') end++;
        if (text.startsWith('\r\n', end)) end += 2; else if (text[end] === '\n') end++;
        return text.slice(0, lineStart) + text.slice(end);
    }
    const comma = text.lastIndexOf(',', m.keyStart);
    return text.slice(0, comma) + text.slice(m.value.end);
}

// Put a sidecar model's entries back into the pack configs (to rerun a generator that reads them); --remove
// takes them out again. Appended as the parent's last member, so the removal restores the file byte for byte.
function insertMember(text, parent, key, value) {
    let node = scan(text);
    for (const part of parent === '' ? [] : parent.split('.')) {
        const member = (node.members || []).find(m => m.key === part);
        if (!member) return text;
        node = member.value;
    }
    if ((node.members || []).some(m => m.key === key)) return text;
    const json = JSON.stringify(key) + ': ' + JSON.stringify(value);
    const members = node.members || [];
    if (!members.length) {
        const inside = text.slice(node.start + 1, node.end - 1);
        if (!/\n/.test(inside)) return text.slice(0, node.start + 1) + json + text.slice(node.start + 1);
        const nl = /\r\n/.test(inside) ? '\r\n' : '\n', close = text.lastIndexOf('\n', node.end - 1) + 1;
        return text.slice(0, node.start + 1) + nl + text.slice(close, node.end - 1) + '  ' + json + text.slice(node.start + 1);
    }
    const lastMember = members[members.length - 1], lineStart = text.lastIndexOf('\n', lastMember.keyStart - 1) + 1;
    const ownLine = text.slice(lineStart, lastMember.keyStart).trim() === '';
    const lead = ownLine ? (text.slice(lineStart - 2, lineStart) === '\r\n' ? '\r\n' : '\n') + text.slice(lineStart, lastMember.keyStart) : '';
    return text.slice(0, lastMember.value.end) + ',' + lead + json + text.slice(lastMember.value.end);
}
function restore(modelId, data) {
    const lib = loadSidecars();
    const sidecarPath = modelSidecarPath(modelId);
    const read = p => p.endsWith('model_sidecars.local.json') ? {models: [modelId]} : path.resolve(root, p) === sidecarPath ? data : null;
    for (const [file, parents] of Object.entries(CONFIGS)) {
        if (!fs.existsSync(configPath(file)) || !data.sections[file]) continue;
        let text = fs.readFileSync(configPath(file), 'utf8');
        const merged = JSON.parse(JSON.stringify(lib.merge(file, JSON.parse(text), read)));
        for (const parent of parents) {
            const holder = at(merged, parent);
            if (holder && Object.hasOwn(holder, modelId)) text = insertMember(text, parent, modelId, holder[modelId]);
        }
        JSON.parse(text);
        fs.writeFileSync(configPath(file), text);
        console.log(`  restored ${modelId} into kubejs/config/${file}`);
    }
}

function main(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    if (typeof args.model !== 'string') { console.error('usage: node tools/export_model_sidecars.cjs --model <model folder> [--check] [--remove]'); return 2; }
    const modelId = args.model, info = modelInfo(modelId), out = modelSidecarPath(modelId);
    if (!info || !out) { console.error('unknown or ambiguous model id ' + modelId); return 2; }
    const folder = path.dirname(out);
    if (args.restore) {
        if (!fs.existsSync(out)) { console.error('no sidecar ' + out); return 2; }
        restore(modelId, JSON.parse(fs.readFileSync(out, 'utf8')));
        console.log('run the generator, then: node tools/export_model_sidecars.cjs --model "' + modelId + '" --remove');
        return 0;
    }
    let data = exportModel(modelId);
    const found = Object.entries(data.sections).flatMap(([file, s]) => Object.keys(s).map(p => file + (p ? ':' + p : '')));
    if (!found.length) {
        if (!fs.existsSync(out)) { console.error(`no pack entry for ${modelId} and no sidecar`); return 2; }
        data = JSON.parse(fs.readFileSync(out, 'utf8'));
        console.log(`${modelId}: pack holds no entry; sidecar ${path.relative(root, out)} kept`);
    } else {
        // Sections already moved earlier stay in the sidecar.
        if (fs.existsSync(out)) {
            const previous = JSON.parse(fs.readFileSync(out, 'utf8'));
            for (const [file, section] of Object.entries(previous.sections || {}))
                for (const [p, value] of Object.entries(section)) if (!data.sections[file] || !Object.hasOwn(data.sections[file], p)) (data.sections[file] || (data.sections[file] = {}))[p] = value;
            data.partIds = {...previous.partIds, ...data.partIds};
        }
        const problems = check(modelId, data);
        if (problems.length) { console.error('round trip differs:\n  ' + problems.join('\n  ')); return 1; }
        fs.writeFileSync(out, JSON.stringify(data) + '\n');
        console.log(`${modelId}: wrote ${path.relative(root, out)} (${found.join(', ')}); round trip identical`);
    }
    if (args.check && !args.remove) return 0;
    if (args.remove) {
        for (const [file, parents] of Object.entries(CONFIGS)) {
            if (!fs.existsSync(configPath(file))) continue;
            let text = fs.readFileSync(configPath(file), 'utf8');
            const before = text;
            for (const parent of parents) text = removeMember(text, parent, modelId);
            if (text !== before) {
                JSON.parse(text);
                fs.writeFileSync(configPath(file), text);
                console.log(`  removed ${modelId} from kubejs/config/${file}`);
            }
        }
        const index = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, 'utf8')) : {models: []};
        if (!index.models.includes(modelId)) index.models.push(modelId);
        fs.writeFileSync(INDEX, JSON.stringify(index, null, 2) + '\n');
        console.log(`  listed in ${path.relative(root, INDEX)} (local, git-ignored)`);
    }
    return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = {exportModel, check, removeMember, insertMember, restore, partIdsFor, CONFIGS, loadSidecars};
