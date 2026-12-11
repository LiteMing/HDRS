// SPDX-License-Identifier: AGPL-3.0-or-later
// Unified garment vocabulary, garment-level semantics (schemaVersion 2) and the semantics -> battle damage adapter.
// Pure functions shared by server scripts (model_semantics, battle_damage), client scripts and the offline tools.
// Gameplay reads only the unified ids defined here; nothing in this file knows a model, material or part name.
;(function () {
    'use strict'

    var ROLES = ('outer_top sleeve_left sleeve_right collar_tie sash skirt_outer skirt_inner underlayer_chest ' +
        'underlayer_lower legwear footwear headwear accessory').split(' ')
    var CLOTHS = 'cotton silk wool leather ribbon wood metal'.split(' ')
    var LAYERS = 'outer inner accessory footwear'.split(' ')
    var SIDES = ['', 'left', 'right']
    // Neutral Chinese words for the roles, where a garment has no label of its own.
    var LABELS = {outer_top: '上衣', sleeve_left: '袖', sleeve_right: '袖', collar_tie: '领巾', sash: '腰带', skirt_outer: '外裙',
        skirt_inner: '内裙', underlayer_chest: '裹胸布', underlayer_lower: '衬裤', legwear: '袜子', footwear: '鞋子', headwear: '头饰', accessory: '饰件'}
    // A repeated role gets a suffix: skirt_outer, skirt_outer#2, ... skirt_outer#9.
    var GARMENT_ID = /^([a-z_]{3,32})(?:#([2-9]))?$/
    var VARIANT_KEY = /^[a-z0-9_]{1,32}$/
    var INJECTION = /忽略|提示|指令|返回|输出|system|prompt/i
    var MAX_GARMENTS = 32, MAX_MATERIALS = 48, MAX_STAGE_MORPHS = 8, MAX_REGION_BONES = 8
    var CACHE_DIR = 'kubejs/config/model_semantics_cache', OVERRIDE_DIR = 'kubejs/config/model_semantics_overrides'
    var MODEL_DIR = '3d-skin/EntityPlayer/'
    var VARIANT_PREFIX = '@pmx_'

    function own(obj, key) { return obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null }
    function has(list, value) { return list.indexOf(value) >= 0 }
    function finite(v) { return typeof v === 'number' && isFinite(v) }
    function plainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v) }
    function copy(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }

    // Free text the model shows (labels): the same filter as model_semantics cleanPart.
    function cleanText(value, max) {
        if (typeof value !== 'string' || value.length > (max || 24) || /[\x00-\x1f\x7f-\x9f\[\]{}"'<>]/.test(value)
                || INJECTION.test(value)) return ''
        return value.replace(/^\s+|\s+$/g, '')
    }
    // Names copied from the PMX (materials, morphs, bones): no control characters, no instructions.
    function nameOk(value) {
        return typeof value === 'string' && value.length > 0 && value.length <= 80 && !/[\x00-\x1f\x7f-\x9f]/.test(value) &&
            !INJECTION.test(value)
    }
    function set(list) {
        var out = Object.create(null)
        ;(list || []).forEach(function (name) { if (typeof name === 'string') out[name] = true })
        return out
    }

    // Allowed names from a PMX summary (MmdSkin PmxSemanticSummaryExtractor), plus optional extra morph names the
    // client read from the loaded model (the summary drops "other"-panel morphs first when it is over budget).
    function namesFromSummary(summary, extraMorphs) {
        var bones = Object.create(null), morphs = Object.create(null), materials = Object.create(null), hideSafe = Object.create(null)
        Object.keys(summary && summary.humanoidBones || {}).forEach(function (key) { bones[String(summary.humanoidBones[key])] = true })
        ;(summary && summary.boneChains || []).forEach(function (chain) {
            if (chain.prefix) bones[String(chain.prefix)] = true
            if (chain.sample) bones[String(chain.sample)] = true
            if (chain.parent) bones[String(chain.parent)] = true
        })
        ;(summary && summary.materials || []).forEach(function (material) {
            var name = String(material.name)
            ;(material.topBones || []).forEach(function (bone) { bones[String(bone)] = true })
            materials[name] = true
            if (!Object.prototype.hasOwnProperty.call(hideSafe, name)) hideSafe[name] = material.hideSafe === true
            else if (material.hideSafe !== true) hideSafe[name] = false
        })
        ;(summary && summary.morphs || []).forEach(function (morph) { morphs[String(morph.name)] = true })
        ;(extraMorphs || []).forEach(function (name) { if (nameOk(name)) morphs[name] = true })
        return {materials: materials, morphs: morphs, bones: bones, hideSafe: hideSafe}
    }
    // Allowed names from an offline geometry sidecar (tools/build_garment_geometry.cjs), which lists them all.
    function namesFromGeometry(geometry) {
        return {materials: set(geometry && geometry.materialNames), morphs: set(geometry && geometry.morphNames),
            bones: set(geometry && geometry.boneNames), hideSafe: null}
    }

    function morphRef(value, names, errors, where) {
        if (value === null || value === undefined || value === '') return null
        if (nameOk(value) && names.morphs[value]) return value
        errors.push(where + ': unknown morph')
        return null
    }
    function morphList(value, names, errors, where, max) {
        if (!Array.isArray(value)) return []
        var out = []
        value.slice(0, max).forEach(function (name) {
            var ok = morphRef(name, names, errors, where)
            if (ok && out.indexOf(ok) < 0) out.push(ok)
        })
        return out
    }

    // Validate garment-level semantics. raw: {<id>: {role, materials, cloth, layer, side, penetrateTo, morphs,
    // confidence, label, region, damageable (reviewed overrides)}}. Returns {garments, errors}; invalid garments are dropped, invalid optional fields
    // cleared, so a partly wrong LLM answer keeps what is right.
    function validateGarments(raw, names, options) {
        var errors = [], garments = {}, accepted = []
        options = options || {}
        if (!plainObject(raw)) return {garments: garments, errors: raw === undefined || raw === null ? [] : ['garments: not an object']}
        var ids = Object.keys(raw)
        if (ids.length > MAX_GARMENTS) { errors.push('garments: more than ' + MAX_GARMENTS); ids = ids.slice(0, MAX_GARMENTS) }
        ids.forEach(function (id) {
            var g = raw[id], match = GARMENT_ID.exec(id), where = 'garments.' + id
            if (!match || INJECTION.test(id)) { errors.push(where + ': invalid id'); return }
            if (!plainObject(g)) { errors.push(where + ': not an object'); return }
            if (!has(ROLES, g.role)) { errors.push(where + ': role not in vocabulary'); return }
            if (g.role !== match[1]) { errors.push(where + ': id must be its role (or role#N)'); return }
            if (!has(CLOTHS, g.cloth)) { errors.push(where + ': cloth not in vocabulary'); return }
            if (!has(LAYERS, g.layer)) { errors.push(where + ': layer not in vocabulary'); return }
            var side = g.side === undefined ? '' : g.side
            if (!has(SIDES, side)) { errors.push(where + ': side not in vocabulary'); return }
            if (!Array.isArray(g.materials) || !g.materials.length || g.materials.length > MAX_MATERIALS) {
                errors.push(where + ': materials must be a non-empty list'); return
            }
            var materials = []
            for (var i = 0; i < g.materials.length; i++) {
                var material = g.materials[i]
                if (!nameOk(material) || !names.materials[material]) { errors.push(where + ': unknown material'); return }
                if (materials.indexOf(material) < 0) materials.push(material)
            }
            var region = null
            if (g.region !== undefined && g.region !== null) {
                var r = g.region, bones = Array.isArray(r && r.bones) ? r.bones : null
                if (!plainObject(r) || !bones || !bones.length || bones.length > MAX_REGION_BONES ||
                        !bones.every(function (bone) { return nameOk(bone) && names.bones[bone] })) {
                    errors.push(where + ': region bones must exist in the model'); return
                }
                var minWeight = r.minWeight === undefined ? 0.5 : r.minWeight
                if (!finite(minWeight) || minWeight <= 0 || minWeight > 1) { errors.push(where + ': region minWeight must be in (0, 1]'); return }
                region = {bones: bones.filter(function (b, k) { return bones.indexOf(b) === k }), minWeight: minWeight}
            }
            var confidence = 0
            if (finite(g.confidence) && g.confidence >= 0 && g.confidence <= 1) confidence = g.confidence
            else if (g.confidence !== undefined) errors.push(where + ': confidence must be within 0..1 (taken as 0)')
            var morphs = plainObject(g.morphs) ? g.morphs : {}, variants = {}
            if (plainObject(morphs.variants)) Object.keys(morphs.variants).slice(0, 8).forEach(function (key) {
                if (!VARIANT_KEY.test(key)) { errors.push(where + ': invalid variant key'); return }
                var ref = morphRef(morphs.variants[key], names, errors, where + '.morphs.variants')
                if (ref) variants[key] = ref
            })
            var label = g.label === undefined ? '' : cleanText(g.label)
            if (g.label !== undefined && !label && g.label !== '') errors.push(where + ': label rejected')
            garments[id] = {role: g.role, materials: materials, cloth: g.cloth, layer: g.layer, side: side,
                penetrateTo: typeof g.penetrateTo === 'string' && g.penetrateTo ? g.penetrateTo : null,
                morphs: {stage: morphList(morphs.stage, names, errors, where + '.morphs.stage', MAX_STAGE_MORPHS),
                    hide: morphRef(morphs.hide, names, errors, where + '.morphs.hide'),
                    loosen: morphList(morphs.loosen, names, errors, where + '.morphs.loosen', 4), variants: variants},
                confidence: confidence, label: label}
            if (region) garments[id].region = region
            if (options.reviewed && g.damageable === false) garments[id].damageable = false
            accepted.push(id)
        })
        // One material belongs to one garment. Several may share it only when all but one carve their part out
        // with a region (the one without takes what is left), e.g. a kimono material holding both long sleeves.
        var order = accepted.slice().sort(function (a, b) { return garments[b].confidence - garments[a].confidence || (a < b ? -1 : 1) })
        var whole = Object.create(null)
        order.forEach(function (id) {
            var g = garments[id]
            if (g.region) return
            var clash = g.materials.filter(function (m) { return whole[m] })
            if (clash.length) { errors.push('garments.' + id + ': material already belongs to ' + whole[clash[0]]); delete garments[id]; return }
            g.materials.forEach(function (m) { whole[m] = id })
        })
        var regionOwners = Object.create(null)
        order.forEach(function (id) {
            var g = garments[id]
            if (!g || !g.region) return
            var key = g.region.bones.slice().sort().join('|') + '@' + g.region.minWeight
            var clash = g.materials.filter(function (m) { return regionOwners[m + '\u0000' + key] })
            if (clash.length) { errors.push('garments.' + id + ': same region as ' + regionOwners[clash[0] + '\u0000' + key]); delete garments[id]; return }
            g.materials.forEach(function (m) { regionOwners[m + '\u0000' + key] = id })
        })
        // penetrateTo names another garment of this model, without cycles (the weakest link of a cycle is cut).
        order.forEach(function (id) {
            var g = garments[id]
            if (!g || !g.penetrateTo) return
            if (g.penetrateTo === id || !own(garments, g.penetrateTo)) {
                errors.push('garments.' + id + ': penetrateTo must name another garment'); g.penetrateTo = null; return
            }
        })
        order.slice().reverse().forEach(function (id) {
            var g = garments[id], seen = Object.create(null), at = id
            if (!g || !g.penetrateTo) return
            while (at && !seen[at]) { seen[at] = true; at = own(garments, at) ? garments[at].penetrateTo : null }
            if (at === id) { errors.push('garments.' + id + ': penetrateTo forms a cycle'); g.penetrateTo = null }
        })
        if (options.minConfidence !== undefined) Object.keys(garments).forEach(function (id) {
            if (garments[id].confidence < options.minConfidence) delete garments[id]
        })
        Object.keys(garments).forEach(function (id) {
            if (garments[id].penetrateTo && !own(garments, garments[id].penetrateTo)) garments[id].penetrateTo = null
        })
        return {garments: garments, errors: errors}
    }

    // Field-by-field merge by garment id, later layers winning (LLM cache < pack override < author sidecar).
    // A layer may drop a garment with null.
    function mergeGarments(layers) {
        var out = {}
        ;(layers || []).forEach(function (layer) {
            if (!plainObject(layer)) return
            Object.keys(layer).forEach(function (id) {
                var value = layer[id]
                if (value === null) { delete out[id]; return }
                if (!plainObject(value)) return
                var target = out[id] || (out[id] = {})
                Object.keys(value).forEach(function (field) {
                    if (field === 'morphs' && plainObject(value.morphs) && plainObject(target.morphs)) {
                        Object.keys(value.morphs).forEach(function (k) { target.morphs[k] = copy(value.morphs[k]) })
                    } else target[field] = copy(value[field])
                })
            })
        })
        return out
    }

    // The schemaVersion 1 view MmdSkin's ModelSemanticsStore accepts (it rejects other versions and has no garments).
    function forMmdSkin(doc) {
        var out = {}
        Object.keys(doc || {}).forEach(function (key) { if (key !== 'garments' && key !== 'garmentErrors') out[key] = doc[key] })
        out.schemaVersion = 1
        return out
    }

    // ---- reading semantics and geometry -------------------------------------------------------------------------

    function readJson(path) {
        try {
            if (typeof JsonIO === 'undefined' || !JsonIO) return null
            var text = JsonIO.readString(path)
            if (text === null || text === undefined) return null
            text = String(text)
            if (!text || text.charAt(0) !== '{') return null
            var value = JSON.parse(text)
            return plainObject(value) ? value : null
        } catch (missing) { return null }
    }
    function validModelId(value) {
        return typeof value === 'string' && value.length > 0 && value.length <= 128 && value.indexOf('..') < 0 &&
            value.indexOf('/') < 0 && value.indexOf('\\') < 0
    }
    function validHash(value) { return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) }
    function variantKey(modelId) {
        return typeof modelId === 'string' && modelId.indexOf(VARIANT_PREFIX) === 0 && validHash(modelId.slice(VARIANT_PREFIX.length))
            ? modelId.slice(VARIANT_PREFIX.length) : ''
    }
    function modelFolder(modelId) {
        if (!variantKey(modelId)) return modelId
        try {
            var Catalog = Java.loadClass('com.shiroha.mmdskin.asset.catalog.ModelCatalogEntry')
            var folder = String(Catalog.folderNameForId(modelId) || '')
            return validModelId(folder) && folder !== modelId ? folder : ''
        } catch (missing) { return '' }
    }
    function modelAsset(modelId, name) {
        var folder = modelFolder(modelId)
        if (!validModelId(folder)) return ''
        var variant = variantKey(modelId)
        return MODEL_DIR + folder + '/' + name + (variant ? '.' + variant : '') + '.json'
    }
    // The garment layers of one model: LLM cache (by PMX hash) < pack override (by PMX hash) < author sidecar
    // (model.semantics.json in the model folder: MmdSkin reads it as schemaVersion 1 and ignores garments).
    function readSemantics(modelId, read) {
        read = read || readJson
        if (!validModelId(modelId)) return null
        var index = read(CACHE_DIR + '/index.json'), hash = index && own(index.modelToHash, modelId)
        // A reviewed annotation the pack ships (all-ages models only) is found without an LLM run.
        if (!validHash(hash)) { var shipped = read(OVERRIDE_DIR + '/index.json'); hash = shipped && own(shipped.modelToHash, modelId) }
        var cached = validHash(hash) ? read(CACHE_DIR + '/' + hash + '.json') : null
        if (cached && cached.pmxSha256 !== hash) cached = null
        var override = validHash(hash) ? read(OVERRIDE_DIR + '/' + hash + '.json') : null
        var author = read(modelAsset(modelId, 'model.semantics'))
        if (author && validHash(hash) && author.pmxSha256 !== hash) author = null
        if (!validHash(hash) && author && validHash(author.pmxSha256)) hash = author.pmxSha256
        if (!cached && !override && !author) return null
        var materials = {}
        ;[cached, override, author].forEach(function (layer) {
            if (layer && plainObject(layer.materials)) Object.keys(layer.materials).forEach(function (k) { materials[k] = layer.materials[k] })
        })
        return {modelId: modelId, pmxSha256: validHash(hash) ? hash : author && validHash(author.pmxSha256) ? author.pmxSha256 : '',
            materials: materials, garments: mergeGarments([cached && cached.garments, override && override.garments, author && author.garments]),
            sources: [cached ? 'llm' : null, override ? 'pack' : null, author ? 'author' : null].filter(Boolean)}
    }
    function readGeometry(modelId, hash, read) {
        read = read || readJson
        if (!validModelId(modelId)) return null
        var value = read(modelAsset(modelId, 'model.geometry'))
        if (!value && validHash(hash)) value = read(CACHE_DIR + '/' + hash + '.geometry.json')
        if (!value || value.kind !== 'rest-garment-geometry' || value.schemaVersion !== 1 || !plainObject(value.garments)) return null
        // A sidecar made from another PMX would put holes in the wrong place: rerun tools/build_garment_geometry.cjs.
        if (validHash(hash) && value.pmxSha256 !== hash) return null
        return value
    }

    // ---- semantics + geometry -> battle damage model config ----------------------------------------------------

    var DERIVE_DEFAULTS = {
        confidence: 0.6,
        layers: {outer: 'outer', inner: 'inner', accessory: 'outer', footwear: 'outer'},
        maxDurability: {'default': 100, byRole: {}, byCloth: {}},
        areaCurve: {byRole: {}, byCloth: {}},
        canInjure: {byRole: {}},
        stageWeight: {byRole: {}},
        labels: {},
        legacyPartIds: {}
    }
    function settingsFrom(source) {
        var s = plainObject(source) ? source : {}, out = copy(DERIVE_DEFAULTS)
        if (finite(s.confidence) && s.confidence >= 0 && s.confidence <= 1) out.confidence = s.confidence
        ;['layers', 'labels', 'legacyPartIds'].forEach(function (key) { if (plainObject(s[key])) Object.keys(s[key]).forEach(function (k) { out[key][k] = s[key][k] }) })
        ;['maxDurability', 'areaCurve', 'canInjure', 'stageWeight'].forEach(function (key) {
            if (!plainObject(s[key])) return
            if (s[key]['default'] !== undefined) out[key]['default'] = s[key]['default']
            ;['byRole', 'byCloth'].forEach(function (table) { if (plainObject(s[key][table])) out[key][table] = copy(s[key][table]) })
        })
        return out
    }
    // Role first, then cloth, then the table default.
    function tuned(table, role, cloth) {
        if (!table) return undefined
        var value = own(table.byRole, role)
        if (value !== null && value !== undefined) return value
        value = own(table.byCloth, cloth)
        if (value !== null && value !== undefined) return value
        return table['default']
    }
    function baseRole(id) { var m = GARMENT_ID.exec(id); return m ? m[1] : id }
    // Legacy part ids that map to a unified id (old saves and sidecars keyed by part id before step 4).
    function aliasesOf(settings, id) {
        var out = []
        Object.keys(settings.legacyPartIds || {}).forEach(function (legacy) { if (settings.legacyPartIds[legacy] === id) out.push(legacy) })
        return out
    }

    // Returns {model, errors} or {model: null, errors} when the model cannot be derived.
    function deriveBattleDamage(modelId, semantics, geometry, source) {
        var settings = settingsFrom(source), errors = []
        if (!semantics || !geometry) return {model: null, errors: ['missing ' + (!semantics ? 'semantics' : 'geometry')]}
        var names = namesFromGeometry(geometry)
        var checked = validateGarments(semantics.garments, names, {minConfidence: settings.confidence, reviewed: true})
        errors = errors.concat(checked.errors)
        var garments = checked.garments, materialInfo = semantics.materials || {}
        var skin = (geometry.materialNames || []).filter(function (name, i, all) {
            var info = own(materialInfo, name)
            return all.indexOf(name) === i && info && info.role === 'skin_base'
        })
        if (!skin.length) return {model: null, errors: errors.concat(['no skin_base material'])}
        var owners = Object.create(null)
        Object.keys(garments).forEach(function (id) {
            garments[id].materials.forEach(function (m) { (owners[m] || (owners[m] = [])).push(id) })
        })
        var parts = {}, loosen = {}, partAliases = {}
        Object.keys(garments).forEach(function (id) {
            var g = garments[id], geo = own(geometry.garments, id), role = g.role
            if (!geo || !geo.restBounds || !Array.isArray(geo.fallbackSections)) { errors.push(id + ': no geometry (rerun tools/build_garment_geometry.cjs)'); return }
            if (skin.some(function (m) { return g.materials.indexOf(m) >= 0 })) { errors.push(id + ': uses a skin material'); return }
            var shared = g.materials.some(function (m) { return owners[m].length > 1 })
            var part = {label: g.label || own(settings.labels, role) || id, role: role, cloth: g.cloth, side: g.side,
                semanticLayer: g.layer, layer: own(settings.layers, g.layer) || 'outer', materials: g.materials.slice(),
                bone: (geo.bone || []).slice(), maxDurability: Number(tuned(settings.maxDurability, role, g.cloth)) || 100,
                hideMorph: g.morphs.hide || null, penetrateTo: g.penetrateTo, confidence: g.confidence,
                restBounds: copy(geo.restBounds), fallbackCenter: copy(geo.fallbackCenter), fallbackSections: copy(geo.fallbackSections),
                weightedBones: copy(geo.weightedBones || []), boneRestPos: copy(geo.boneRestPos || [])}
            if (Array.isArray(geo.anchorBones) && geo.anchorBones.length) part.anchorBones = geo.anchorBones.slice()
            var aliases = aliasesOf(settings, id)
            if (aliases.length) part.aliases = aliases
            aliases.forEach(function (legacy) { partAliases[legacy] = id })
            if (shared) {
                // Several garments cut from one material: one cloth body split by regions for gameplay.
                var members = []
                g.materials.forEach(function (m) { owners[m].forEach(function (other) { if (members.indexOf(other) < 0) members.push(other) }) })
                members.sort()
                part.split = {members: members, region: g.region ? copy(g.region) : null, cells: geo.cells ? copy(geo.cells) : null}
                if (!geo.cells) errors.push(id + ': shares a material but its geometry has no region cells')
            } else if (!part.hideMorph && g.materials.every(function (m) { var info = own(materialInfo, m); return info && info.hideSafe === true })) {
                part.hideMaterials = true
            }
            if (g.damageable === false) part.damageable = false
            var canInjure = tuned(settings.canInjure, role, g.cloth)
            if (canInjure === false) part.canInjure = false
            var stageWeight = tuned(settings.stageWeight, role, g.cloth)
            if (finite(stageWeight)) part.stageWeight = stageWeight
            var curve = tuned(settings.areaCurve, role, g.cloth)
            if (Array.isArray(curve)) part.areaCurve = copy(curve)
            if (g.morphs.stage.length) part.semanticStageMorphs = g.morphs.stage.slice()
            if (g.morphs.loosen.length) loosen[id] = g.morphs.loosen[0]
            parts[id] = part
        })
        // Split groups need every member present; a lone member is a whole garment again (minus its region).
        Object.keys(parts).forEach(function (id) {
            var split = parts[id].split
            if (!split) return
            split.members = split.members.filter(function (other) { return own(parts, other) })
            if (split.members.length < 2) delete parts[id].split
        })
        Object.keys(parts).forEach(function (id) { if (parts[id].penetrateTo && !own(parts, parts[id].penetrateTo)) parts[id].penetrateTo = null })
        if (!Object.keys(parts).length) return {model: null, errors: errors.concat(['no garment passed the confidence threshold'])}
        var model = {derived: true, pmx: geometry.pmx || '', pmxSha256: geometry.pmxSha256 || '',
            damageStageMorphs: [], damageStageThresholds: [],
            fallbackHeight: finite(geometry.fallbackHeight) ? geometry.fallbackHeight : 20,
            skinMaterials: skin, woundMaterials: skin.slice(), restBounds: copy(geometry.restBounds),
            materialNames: (geometry.materialNames || []).slice(), parts: parts, partAliases: partAliases}
        if (geometry.skinBounds) model.skinBounds = copy(geometry.skinBounds)
        if (Object.keys(loosen).length) model.loosenMorphs = loosen
        return {model: model, errors: errors}
    }

    // Erosion rules by role for a derived model (explicit erosion.models[<model>] stays the override).
    function erosionRulesByRole(model, byRole) {
        var out = null
        if (!model || !plainObject(byRole)) return null
        Object.keys(model.parts || {}).forEach(function (id) {
            var rule = own(byRole, model.parts[id].role)
            if (plainObject(rule)) (out || (out = {}))[id] = copy(rule)
        })
        return out
    }

    // Which member of a split group owns each sample of the shared cloth, by the rest-space cells of the
    // member's own vertices (geometry sidecar): the member with most vertices in the sample's cell, else in the
    // 26 cells around it; samples no member reaches go to the member without a region. Returns an array of ids.
    function splitOwners(flat, parts, members) {
        var n = Math.floor(flat.length / 7), owners = new Array(n), tables = []
        members.forEach(function (id) {
            var cells = parts[id].split && parts[id].split.cells, table = Object.create(null)
            if (cells && finite(cells.size) && cells.size > 0 && Array.isArray(cells.flat))
                for (var i = 0; i + 3 < cells.flat.length; i += 4) table[cells.flat[i] + ',' + cells.flat[i + 1] + ',' + cells.flat[i + 2]] = cells.flat[i + 3]
            tables.push({id: id, size: cells && cells.size, table: table, body: !parts[id].split.region})
        })
        var fallback = tables.filter(function (t) { return t.body })[0]
        for (var k = 0; k < n; k++) {
            var best = null, bestCount = 0
            for (var ring = 0; ring <= 1 && !best; ring++) {
                tables.forEach(function (t) {
                    if (!t.size) return
                    var cx = Math.floor(flat[k * 7] / t.size), cy = Math.floor(flat[k * 7 + 1] / t.size), cz = Math.floor(flat[k * 7 + 2] / t.size), count = 0
                    for (var x = -ring; x <= ring; x++) for (var y = -ring; y <= ring; y++) for (var z = -ring; z <= ring; z++)
                        count += t.table[(cx + x) + ',' + (cy + y) + ',' + (cz + z)] || 0
                    if (count > bestCount) { bestCount = count; best = t.id }
                })
            }
            owners[k] = best || (fallback ? fallback.id : members[0])
        }
        return owners
    }

    global.restGarments = {
        ROLES: ROLES, CLOTHS: CLOTHS, LAYERS: LAYERS, SIDES: SIDES, GARMENT_ID: GARMENT_ID, LABELS: LABELS,
        cleanText: cleanText, nameOk: nameOk, namesFromSummary: namesFromSummary, namesFromGeometry: namesFromGeometry,
        validateGarments: validateGarments, mergeGarments: mergeGarments, forMmdSkin: forMmdSkin,
        readSemantics: readSemantics, readGeometry: readGeometry, deriveBattleDamage: deriveBattleDamage,
        settingsFrom: settingsFrom, erosionRulesByRole: erosionRulesByRole, splitOwners: splitOwners, baseRole: baseRole,
        variantKey: variantKey, modelFolder: modelFolder, modelAsset: modelAsset
    }
})()
