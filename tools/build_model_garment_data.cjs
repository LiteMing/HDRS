#!/usr/bin/env node
// Build model-local geometry, damage surfaces, skin samples, and temporary garment item metadata.
//
//   node tools/build_model_garment_data.cjs --all
//   node tools/build_model_garment_data.cjs --model "model catalog id"
const fs = require('node:fs');
const path = require('node:path');
const {readPmx} = require('../kubejs/tests/battle_damage_pmx.cjs');
const {buildGeometry} = require('./build_garment_geometry.cjs');
const {buildModelSurface} = require('./build_damage_surface.cjs');
const {listModels, sidecarPaths, inspect} = require('./normalize_pmx_models.cjs');
const {load, root} = require('./garments_lib.cjs');

const indexPath = path.join(root, 'kubejs/config/model_sidecars.local.json');
const skipPath = path.join(root, 'kubejs/config/model_semantics_skips.json');
const damageConfig = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage.json'), 'utf8'));
const itemConfig = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/reimu_clothing_items.json'), 'utf8'));

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (missing) { return null; }
}
function writeJson(file, value) {
    const text = JSON.stringify(value, null, 2) + '\n';
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text);
}
function relative(file) { return path.relative(root, file).split(path.sep).join('/'); }
function bodyFit(geometry) {
    const bounds = geometry.skinBounds;
    if (!bounds || !Array.isArray(bounds.min) || !Array.isArray(bounds.max)) return null;
    const size = bounds.min.map((value, axis) => bounds.max[axis] - value);
    if (!size.every(value => Number.isFinite(value) && value > 0)) return null;
    return {height: size[1], widthToHeight: size[0] / size[1], depthToHeight: size[2] / size[1]};
}
function itemMetadata(modelId, model, geometry) {
    const fit = bodyFit(geometry);
    return {schemaVersion: 1, kind: 'rest-garment-items', modelId, pmxSha256: model.pmxSha256,
        item: itemConfig.item, fit, garments: Object.keys(model.parts).map(id => {
            const part = model.parts[id];
            return {id, role: part.role, label: part.label, cloth: part.cloth, layer: part.semanticLayer,
                side: part.side || null, materials: part.materials, item: itemConfig.item,
                rest_garment: id, rest_model_id: modelId, requiresRegionSplit: !!part.split,
                hasHideMorph: !!part.hideMorph};
        })};
}
// Hand data: any section this tool does not write itself (it writes only the cloth surface samples).
function handSidecar(data, modelId) {
    if (!data || typeof data !== 'object' || !data.sections || typeof data.sections !== 'object') return false;
    if (data.modelId && data.modelId !== modelId) return false;
    return Object.keys(data.sections).some(file => file !== 'battle_damage_surface.json');
}
function writeModelData(row, surface) {
    const files = sidecarPaths(row), previous = readJson(files.modelData);
    const data = previous && previous.modelId === row.modelId && previous.pmxSha256 === row.pmxSha256
        ? previous : {schemaVersion: 1, kind: 'rest-model-data', modelId: row.modelId,
            pmxSha256: row.pmxSha256, generatedBy: 'tools/build_model_garment_data.cjs', partIds: {}, sections: {}};
    data.sections = data.sections || {};
    // Sections hold the entry under its parent path (as tools/export_model_sidecars.cjs writes them); the game puts
    // it under the model id when it merges the sidecar.
    data.sections['battle_damage_surface.json'] = {models: surface};
    writeJson(files.modelData, data);
    const index = readJson(indexPath) || {schemaVersion: 1, models: []};
    if (!Array.isArray(index.models)) index.models = [];
    if (index.models.indexOf(row.modelId) < 0) index.models.push(row.modelId);
    index.models.sort();
    writeJson(indexPath, index);
}
function buildRow(row, adapter) {
    const existing = inspect(row);
    const skip = readJson(skipPath), reasons = skip && skip.models || {};
    if (Object.prototype.hasOwnProperty.call(reasons, row.modelId))
        return {modelId: row.modelId, status: 'configured-skip', reason: String(reasons[row.modelId])};
    if (existing.battleDamage) return {modelId: row.modelId, status: 'already-configured'};
    // A sidecar holding hand data (exported pack entries: battle damage config, regions, skin care...) is never
    // replaced by generated data, even when its PMX hash is stale: re-export it instead.
    const prior = readJson(sidecarPaths(row).modelData);
    if (handSidecar(prior, row.modelId))
        return {modelId: row.modelId, status: 'hand-sidecar', reason: 'rest.model_data.json holds hand data (' +
            Object.keys(prior.sections).join(', ') + ') for PMX ' + String(prior.pmxSha256 || '?').slice(0, 12) +
            '; re-export it with tools/export_model_sidecars.cjs'};
    const semantics = adapter.readSemantics(row.modelId);
    if (!semantics || semantics.pmxSha256 !== row.pmxSha256)
        return {modelId: row.modelId, status: 'waiting-for-semantics'};
    // Props (a knife, a recorder) and annotations that found no garment: nothing to damage, and no sidecar written.
    if (!semantics.garments || !Object.keys(semantics.garments).length)
        return {modelId: row.modelId, status: 'no-garments', reason: 'the annotation names no garment'};

    const files = sidecarPaths(row), pmx = readPmx(row.path);
    // Nothing is written into the model folder until the model is known to work (a prop with no skin stays clean).
    let geometry = adapter.readGeometry(row.modelId, row.pmxSha256), newGeometry = false;
    if (!geometry) {
        geometry = buildGeometry(pmx, semantics, {modelId: row.modelId, pmxSha256: row.pmxSha256,
            pmxPath: relative(row.path)});
        newGeometry = true;
    }
    const result = adapter.deriveBattleDamage(row.modelId, semantics, geometry, damageConfig.derive);
    if (!result.model) return {modelId: row.modelId, status: 'unsupported', reason: result.errors.join('; ')};
    const model = result.model;
    const surface = buildModelSurface(pmx, row.modelId, model, damageConfig);
    const missing = Object.keys(model.parts).filter(id => !Array.isArray(surface.parts[id]) || !surface.parts[id].length);
    if (missing.length || !Array.isArray(surface.skin) || !surface.skin.length)
        return {modelId: row.modelId, status: 'unsupported', reason: 'incomplete surface samples: ' +
            (missing.length ? 'parts ' + missing.join(', ') : 'no skin samples')};

    if (newGeometry) writeJson(files.geometry, geometry);
    writeModelData(row, surface);
    writeJson(files.garmentItems, itemMetadata(row.modelId, model, geometry));
    return {modelId: row.modelId, status: 'built', parts: Object.keys(model.parts).length,
        surfaceSamples: Object.values(surface.parts).reduce((sum, flat) => sum + flat.length / 7, 0),
        skinSamples: surface.skin.length / 7, item: itemConfig.item, itemMappings: Object.keys(model.parts).length};
}
function main(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--'))
        args[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    if (!args.all && !args.model) {
        console.error('usage: node tools/build_model_garment_data.cjs --all | --model <catalog id>');
        return 2;
    }
    const rows = listModels({model: args.model, includeFumo: false});
    const byId = Object.create(null);
    rows.forEach(row => { byId[row.modelId] = row.folder; });
    const adapter = load({catalog: {folderNameForId: id => byId[id] || id}});
    const results = rows.map(row => buildRow(row, adapter));
    const report = {schemaVersion: 1, generatedAt: new Date().toISOString(), total: results.length,
        built: results.filter(row => row.status === 'built').length,
        waitingForSemantics: results.filter(row => row.status === 'waiting-for-semantics').length,
        alreadyConfigured: results.filter(row => row.status === 'already-configured').length,
        configuredSkip: results.filter(row => row.status === 'configured-skip').length,
        noGarments: results.filter(row => row.status === 'no-garments').length,
        unsupported: results.filter(row => row.status === 'unsupported').length,
        handSidecar: results.filter(row => row.status === 'hand-sidecar').length, models: results};
    const reportPath = args.report ? path.resolve(args.report) : path.join(root, 'scratch/pmx_garment_build_report.json');
    writeJson(reportPath, report);
    console.log(`Garment data: ${report.built} built, ${report.alreadyConfigured} already configured, ` +
        `${report.waitingForSemantics} waiting for LLM semantics, ${report.configuredSkip} configured skips, ` +
        `${report.noGarments} without garments, ${report.unsupported} unsupported, ${report.handSidecar} hand sidecars kept`);
    console.log(`wrote ${relative(reportPath)}`);
    return 0;
}

module.exports = {bodyFit, itemMetadata, handSidecar, buildRow, main};
if (require.main === module) process.exitCode = main(process.argv.slice(2));
