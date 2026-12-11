// SPDX-License-Identifier: AGPL-3.0-or-later
// Per-model data that travels with the model instead of living in pack configs (model-semantics design step 4/5).
//
// A model folder may hold 3d-skin/EntityPlayer/<model>/rest.model_data.json:
//   {schemaVersion: 1, kind: 'rest-model-data', modelId, partIds: {<unified id>: <part id>},
//    sections: {"battle_damage.json": {"models": {...}, "erosion.models": {...}}, "battle_damage_surface.json":
//    {"models": {...}}, "feeding_mouths.json": {"": {...}}, ...}}
// Each section entry is what the pack config held under <parent path>[<model>]. Geometry sections (surface,
// stage regions, erosion fields) are keyed by unified garment ids and renamed back to the model's part ids here.
// Which model folders to read comes from kubejs/config/model_sidecars.local.json ({models: [...]}), a local,
// git-ignored list written by tools/export_model_sidecars.cjs: the all-ages pack names no other model.
// Scripts call merge(<config file name>, cfg) right after reading a pack config; a pack entry always wins.
;(function () {
    'use strict'

    var INDEX = 'kubejs/config/model_sidecars.local.json', MODEL_DIR = '3d-skin/EntityPlayer/', FILE = 'rest.model_data.json'
    var VARIANT_PREFIX = '@pmx_'
    var GEOMETRY = {
        'battle_damage_surface.json': function (entry, rename) {
            Object.keys(entry).forEach(function (key) { if (key !== 'skin' && plain(entry[key])) entry[key] = renameKeys(entry[key], rename) })
            return entry
        },
        'battle_damage_regions.json': function (entry, rename) { if (plain(entry.parts)) entry.parts = renameKeys(entry.parts, rename); return entry },
        'battle_damage_erosion.json': function (entry, rename) { return renameKeys(entry, rename) }
    }
    var cache = Object.create(null), index = null

    function own(obj, key) { return obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null }
    function plain(v) { return !!v && typeof v === 'object' && !Array.isArray(v) }
    function copy(v) { return JSON.parse(JSON.stringify(v)) }
    function renameKeys(map, rename) {
        var out = {}
        Object.keys(map).forEach(function (key) { out[own(rename, key) || key] = map[key] })
        return out
    }
    function readJson(path, read) {
        try {
            if (read) return read(path)
            if (typeof JsonIO === 'undefined' || !JsonIO) return null
            var text = JsonIO.readString(path)
            if (text === null || text === undefined) return null
            text = String(text)
            return text && text.charAt(0) === '{' ? JSON.parse(text) : null
        } catch (missing) { return null }
    }
    function validModelId(value) {
        return typeof value === 'string' && value.length > 0 && value.length <= 128 && value.indexOf('..') < 0 &&
            value.indexOf('/') < 0 && value.indexOf('\\') < 0
    }
    function modelFolder(modelId) {
        if (modelId.indexOf(VARIANT_PREFIX) !== 0) return modelId
        var key = modelId.slice(VARIANT_PREFIX.length)
        if (!/^[0-9a-f]{64}$/.test(key)) return ''
        try {
            var Catalog = Java.loadClass('com.shiroha.mmdskin.asset.catalog.ModelCatalogEntry')
            var folder = String(Catalog.folderNameForId(modelId) || '')
            return validModelId(folder) && folder !== modelId ? folder : ''
        } catch (missing) { return '' }
    }
    function sidecarPath(modelId) {
        var folder = modelFolder(modelId)
        if (!validModelId(folder)) return ''
        var variant = modelId.indexOf(VARIANT_PREFIX) === 0 ? modelId.slice(VARIANT_PREFIX.length) : ''
        return MODEL_DIR + folder + '/' + (variant ? 'rest.model_data.' + variant + '.json' : FILE)
    }
    function models(read) {
        if (!read && index) return index
        var value = readJson(INDEX, read), list = value && Array.isArray(value.models) ? value.models.filter(validModelId) : []
        if (!read) index = list
        return list
    }
    function sidecar(modelId, read) {
        if (!validModelId(modelId)) return null
        if (!read && Object.prototype.hasOwnProperty.call(cache, modelId)) return cache[modelId]
        var file = sidecarPath(modelId)
        var value = file && readJson(file, read)
        if (!value || value.kind !== 'rest-model-data' || value.schemaVersion !== 1 || value.modelId !== modelId || !plain(value.sections)) value = null
        if (!read) cache[modelId] = value
        return value
    }
    function parentOf(cfg, path, create) {
        if (path === '') return cfg
        var at = cfg, parts = path.split('.')
        for (var i = 0; i < parts.length; i++) {
            if (!plain(at)) return null
            if (!plain(at[parts[i]])) {
                if (!create) return null
                at[parts[i]] = {}
            }
            at = at[parts[i]]
        }
        return at
    }
    // Adds every listed model's section of <file> to cfg where the pack has no entry. Returns cfg.
    function merge(file, cfg, read) {
        if (!plain(cfg)) return cfg
        models(read).forEach(function (modelId) {
            var data = sidecar(modelId, read), section = data && own(data.sections, file)
            if (!plain(section)) return
            var rename = plain(data.partIds) ? data.partIds : {}
            Object.keys(section).forEach(function (path) {
                // erosion.models only matters where the pack enables erosion at all.
                var parent = parentOf(cfg, path, path.indexOf('.') < 0 || !!parentOf(cfg, path.split('.')[0], false))
                if (!parent || own(parent, modelId) !== null || section[path] === null || typeof section[path] !== 'object') return
                var value = copy(section[path])
                parent[modelId] = GEOMETRY[file] ? GEOMETRY[file](value, rename) : value
            })
        })
        return cfg
    }

    global.restModelSidecars = {merge: merge, models: models, sidecar: sidecar, sidecarPath: sidecarPath,
        modelFolder: modelFolder, FILE: FILE, INDEX: INDEX, GEOMETRY_FILES: Object.keys(GEOMETRY)}
})()
