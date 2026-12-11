#!/usr/bin/env node
// Audit the PMX assets ReSt can normalize without changing any model files.
//
//   node tools/normalize_pmx_models.cjs [--model <folder-or-catalog-id>] [--include-fumo] [--out <file>]
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {readPmx} = require('../kubejs/tests/battle_damage_pmx.cjs');
const root = path.resolve(__dirname, '..');
const modelRoot = path.join(root, '3d-skin/EntityPlayer');
const propMarkers = ['prop', 'option', 'weapon', 'accessory', 'sword', 'spear', 'staff', 'wand', 'bow', 'gun',
    'knife', 'broom', 'fan', 'umbrella', '御幣', 'お祓い棒', '扇', 'グングニル', '箒', '武器', '道具', '装備',
    'オプション', 'ナイフ', 'リコーダー', '傘'];

function normalizeName(value) { return value.toLowerCase().replace(/[^\p{L}\p{N}\p{Script=Han}]/gu, ''); }
function hash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function variantId(folder, file) { return '@pmx_' + hash(Buffer.from(folder + '\0' + file, 'utf8')); }
function compareName(a, b) { return a.name.localeCompare(b.name, undefined, {sensitivity: 'base'}) || a.name.localeCompare(b.name); }
function likelyProp(candidate, main) {
    const normalizedMain = normalizeName(path.parse(main.name).name);
    const normalizedCandidate = normalizeName(path.parse(candidate.name).name);
    if (normalizedMain && normalizedCandidate.startsWith(normalizedMain)) return false;
    const name = path.parse(candidate.name).name.toLowerCase();
    return propMarkers.some(marker => /[\p{Script=Han}]/u.test(marker)
        ? name.includes(marker.toLowerCase())
        : new RegExp('(?:^|[^\\p{L}\\p{N}])' + marker + '(?:$|[^\\p{L}\\p{N}])', 'u').test(name));
}
function preferred(files, folder) {
    const ordered = files.slice().sort(compareName);
    if (ordered.length === 1) return ordered[0];
    const exact = ordered.find(file => file.name.toLowerCase() === 'model.pmx');
    if (exact) return exact;
    const normalizedFolder = normalizeName(folder);
    const prefix = ordered.find(file => normalizeName(path.parse(file.name).name).startsWith(normalizedFolder));
    if (prefix) return prefix;
    const exactStem = ordered.find(file => path.parse(file.name).name.toLowerCase() === folder.toLowerCase());
    if (exactStem) return exactStem;
    const candidates = ordered.filter(file => !likelyProp(file, ordered[0]));
    if (!candidates.length) return ordered[0];
    if (candidates.length === 1) return candidates[0];
    const ranked = candidates.slice().sort((a, b) => b.size - a.size || compareName(a, b));
    return ranked[0].size > ranked[1].size * 1.5 ? ranked[0] : candidates[0];
}
function listModels({model, includeFumo}) {
    const rows = [];
    for (const folder of fs.readdirSync(modelRoot, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
        const dir = path.join(modelRoot, folder);
        const files = fs.readdirSync(dir, {withFileTypes: true})
            .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.pmx'))
            .map(entry => { const file = path.join(dir, entry.name); return {name: entry.name, path: file, size: fs.statSync(file).size}; })
            .sort(compareName);
        if (!files.length || (!includeFumo && /^fumo\b/i.test(folder))) continue;
        const main = preferred(files, folder), candidates = files.filter(file => file.path === main.path || !likelyProp(file, main));
        for (const file of candidates) {
            const id = file.path === main.path ? folder : variantId(folder, file.name);
            if (!model || model === folder || model === id) rows.push({modelId: id, folder, file: file.name, path: file.path,
                isVariant: id !== folder, pmxSha256: hash(fs.readFileSync(file.path))});
        }
    }
    return rows;
}
function sidecarPaths(row) {
    const suffix = row.isVariant ? '.' + row.modelId.slice('@pmx_'.length) : '';
    return {semantics: path.join(modelRoot, row.folder, 'model.semantics' + suffix + '.json'),
        geometry: path.join(modelRoot, row.folder, 'model.geometry' + suffix + '.json'),
        modelData: path.join(modelRoot, row.folder, 'rest.model_data' + suffix + '.json'),
        garmentItems: path.join(modelRoot, row.folder, 'rest.garment_items' + suffix + '.json')};
}
function inspect(row) {
    const artifacts = sidecarPaths(row), cachedIndexPath = path.join(root, 'kubejs/config/model_semantics_cache/index.json');
    const overrideIndexPath = path.join(root, 'kubejs/config/model_semantics_overrides/index.json');
    const cacheIndex = readJson(cachedIndexPath), overrideIndex = readJson(overrideIndexPath);
    const cacheHash = cacheIndex && cacheIndex.modelToHash && cacheIndex.modelToHash[row.modelId];
    const overrideHash = overrideIndex && overrideIndex.modelToHash && overrideIndex.modelToHash[row.modelId];
    const authorSemantics = readJson(artifacts.semantics);
    const cachedSemantics = cacheHash && readJson(path.join(root, 'kubejs/config/model_semantics_cache', cacheHash + '.json'));
    const overrideSemantics = overrideHash && readJson(path.join(root, 'kubejs/config/model_semantics_overrides', overrideHash + '.json'));
    const semantics = [authorSemantics, cachedSemantics, overrideSemantics]
        .find(value => value && value.pmxSha256 === row.pmxSha256);
    const authorGeometry = readJson(artifacts.geometry);
    const cachedGeometry = readJson(path.join(root, 'kubejs/config/model_semantics_cache', row.pmxSha256 + '.geometry.json'));
    const geometry = [authorGeometry, cachedGeometry].find(value => value && value.pmxSha256 === row.pmxSha256);
    const sidecar = readJson(artifacts.modelData), data = sidecar && sidecar.pmxSha256 === row.pmxSha256 ? sidecar : null;
    const itemData = readJson(artifacts.garmentItems);
    let pmx, parseError = '';
    try { pmx = readPmx(row.path); } catch (error) { parseError = String(error.message || error); }
    return {...row, materials: pmx ? pmx.materials.length : 0, bones: pmx ? pmx.bones.length : 0,
        morphs: pmx ? pmx.morphs.length : 0, vertices: pmx ? pmx.vertices.length : 0,
        semantics: Boolean(semantics), semanticsHash: semantics && semantics.pmxSha256 || '',
        geometry: Boolean(geometry && geometry.pmxSha256 === row.pmxSha256), modelData: Boolean(data),
        battleDamage: Boolean(data && data.sections && data.sections['battle_damage.json']),
        garmentItems: Boolean(itemData && itemData.kind === 'rest-garment-items' && itemData.modelId === row.modelId &&
            itemData.pmxSha256 === row.pmxSha256 && Array.isArray(itemData.garments)), parseError};
}
function buildGeometryFiles(rows) {
    const {buildGeometry} = require('./build_garment_geometry.cjs');
    const {load} = require('./garments_lib.cjs');
    const catalogRows = Object.create(null);
    rows.forEach(row => { catalogRows[row.modelId] = row; });
    const adapter = load({catalog: {folderNameForId: id => catalogRows[id] ? catalogRows[id].folder : id}});
    const {readPmx} = require('../kubejs/tests/battle_damage_pmx.cjs');
    let built = 0, skipped = 0;
    for (const row of rows) {
        const semantics = adapter.readSemantics(row.modelId);
        if (!semantics || semantics.pmxSha256 !== row.pmxSha256) { skipped++; continue; }
        const geometry = buildGeometry(readPmx(row.path), semantics, {modelId: row.modelId, pmxSha256: row.pmxSha256,
            pmxPath: path.relative(root, row.path).split(path.sep).join('/')});
        const suffix = row.isVariant ? '.' + row.modelId.slice('@pmx_'.length) : '';
        const output = path.join(modelRoot, row.folder, 'model.geometry' + suffix + '.json');
        const text = JSON.stringify(geometry) + '\n';
        if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== text) fs.writeFileSync(output, text);
        built++;
        console.log(`  ${row.modelId}: ${Object.keys(geometry.garments).length} garment geometries` +
            (geometry.errors.length ? `, ${geometry.errors.length} warnings` : ''));
    }
    return {built, skipped};
}
function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (missing) { return null; }
}
function main(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] =
        argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    let rows = listModels({model: args.model, includeFumo: args['include-fumo'] === true});
    const geometry = args['build-geometry'] === true ? buildGeometryFiles(rows) : null;
    rows = rows.map(inspect);
    const report = {schemaVersion: 1, generatedAt: new Date().toISOString(), root: path.relative(root, modelRoot),
        skipped: {fumo: args['include-fumo'] !== true}, total: rows.length,
        parseable: rows.filter(row => !row.parseError).length, semantic: rows.filter(row => row.semantics).length,
        geometry: rows.filter(row => row.geometry).length, battleDamage: rows.filter(row => row.battleDamage).length,
        garmentItems: rows.filter(row => row.garmentItems).length,
        geometryBuild: geometry, models: rows};
    const output = args.out ? path.resolve(args.out) : path.join(root, 'scratch/pmx_normalization_inventory.json');
    fs.mkdirSync(path.dirname(output), {recursive: true});
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log(`PMX normalization inventory: ${report.parseable}/${report.total} parseable, semantics ${report.semantic}, ` +
        `geometry ${report.geometry}, battle damage ${report.battleDamage}, garment items ${report.garmentItems}`);
    console.log(`wrote ${path.relative(root, output)}`);
    for (const row of rows.filter(item => item.parseError)) console.log(`  skipped ${row.modelId}: ${row.parseError}`);
    return rows.some(row => row.parseError) ? 1 : 0;
}

module.exports = {listModels, preferred, likelyProp, variantId, sidecarPaths, inspect, main};
if (require.main === module) process.exitCode = main(process.argv.slice(2));
