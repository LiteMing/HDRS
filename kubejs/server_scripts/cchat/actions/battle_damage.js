// requires: mmdskin
;(function () {
    if (!global.restSkinPath || global.restSkinPath.version !== 7) {
        console.error('[battle_damage] startup_scripts/skin_paths.js is outdated or missing (/reload does not rerun startup scripts): run /kubejs reload startup_scripts, then /reload; battle damage stays off until then')
        return
    }
    var Models = Java.loadClass('com.shiroha.mmdskin.api.ModelStateApi')
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    // MmdSkin 0.9.5 also uses this registry for players selected through F8.
    var PlayerModels = Java.loadClass('com.shiroha.mmdskin.player.sync.ServerModelRegistry')
    var Morphs = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var Player = Java.loadClass('net.minecraft.server.level.ServerPlayer')
    var Projectile = Java.loadClass('net.minecraft.world.entity.projectile.Projectile')
    var Arrow = Java.loadClass('net.minecraft.world.entity.projectile.AbstractArrow')
    var DamageTags = Java.loadClass('net.minecraft.tags.DamageTypeTags')
    var Sounds = Java.loadClass('net.minecraft.sounds.SoundEvents')
    var Particles = Java.loadClass('net.minecraft.core.particles.ParticleTypes')
    var HashMap = Java.loadClass('java.util.HashMap')
    var HashSet = Java.loadClass('java.util.HashSet')
    var Float = Java.loadClass('java.lang.Float')
    var JBoolean = Java.loadClass('java.lang.Boolean')
    var UUID = Java.loadClass('java.util.UUID')
    var Compound = Java.loadClass('net.minecraft.nbt.CompoundTag')
    var ListTag = Java.loadClass('net.minecraft.nbt.ListTag')
    var DoubleTag = Java.loadClass('net.minecraft.nbt.DoubleTag')
    var StringTag = Java.loadClass('net.minecraft.nbt.StringTag')
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    function sidecars(file, value) { return global.restModelSidecars ? global.restModelSidecars.merge(file, value) : value }
    var cfg = sidecars('battle_damage.json', JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json'))))
    var channel = 'rest:battle_damage_', nbtKey = 'rest:battle_damage'
    var PI = Math.acos(-1)
    var perf = cfg.fragments && cfg.fragments.debug === true
    var wearListener = 'rest:battle_damage_wear'
    var entries = Object.create(null), pending = Object.create(null), arrivals = Object.create(null), nextScan = 0
    // MmdSkin 0.9.30 draws every patch through a rest-space grid in all passes, so this only bounds the data:
    // sync packets and garment item NBT are single NBT strings (65535 UTF-8 bytes).
    var maxHoles = Math.floor(Math.max(1, Math.min(256, cfg.maxHoles)))
    var wireBudget = 60000, garmentBudget = 60000, wireWarned = false
    function utf8Length(text) { return unescape(encodeURIComponent(text)).length }
    // Positional hole row for the wire; the client restores materials from its own part config.
    // Format 3 appends the cloth normal and the cut half-thickness (0 for a whole-ellipsoid hole).
    var erosionData = {}
    if (cfg.erosion) {
        try { erosionData = sidecars('battle_damage_erosion.json', JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage_erosion.json')))).models }
        catch (missing) {}
    }
    // Explicit erosion.models[<model>] wins; a model derived from semantics takes erosion.byRole.
    function erosionRules(model) {
        if (!cfg.erosion) return null
        var explicit = own(cfg.erosion.models, model), derived = own(cfg.models, model)
        return explicit || (derived && derived.derived ? derived.erosionRules || null : null)
    }
    function erosionRule(model, part) { return own(erosionRules(model), part) }
    function erosionField(model, part) {
        var fields = own(erosionData,model), m = own(cfg.models, model), p = m && own(m.parts, part)
        // A garment split out of a shared material has no field of its own (the field covers the whole material).
        if (p && (p.split || p.damageable === false)) return null
        return own(fields, sidecarKey(fields, m, part))
    }
    // Sidecars (surface, regions, erosion) are keyed by part id; a derived part also finds data written under its
    // legacy id (kimono for outer_top) until the generators write unified ids (design step 4).
    function sidecarKey(table, model, id) {
        if (own(table, id)) return id
        var part = model && own(model.parts, id), aliases = part && part.aliases
        if (Array.isArray(aliases)) for (var i = 0; i < aliases.length; i++) if (own(table, aliases[i])) return aliases[i]
        // A split member reads its group's shared cloth.
        if (part && part.split) for (var j = 0; j < part.split.members.length; j++) {
            var other = own(model.parts, part.split.members[j])
            if (own(table, part.split.members[j])) return part.split.members[j]
            if (other && Array.isArray(other.aliases))
                for (var k = 0; k < other.aliases.length; k++) if (own(table, other.aliases[k])) return other.aliases[k]
        }
        return id
    }
    // Cloth fragment slots per part. An explicit fragments.models entry wins; with fragments.auto every part that has
    // cloth samples flies from its own material slots (fragments.skipCloths, wood and metal by default, excepted).
    var autoSlots = Object.create(null)
    function fragmentSlots(modelName) {
        var f = cfg.fragments
        if (!f) return null
        var explicit = own(f.models, modelName)
        if (explicit) return explicit
        if (f.auto !== true) return null
        if (Object.prototype.hasOwnProperty.call(autoSlots, modelName)) return autoSlots[modelName]
        var model = own(cfg.models, modelName), surface = surfaceData && own(surfaceData.models, modelName), slots = null
        var skip = Array.isArray(f.skipCloths) ? f.skipCloths : ['wood', 'metal']
        if (model && surface && surface.parts && Array.isArray(model.materialNames)) Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id], cloth = part.cloth || (cfg.wear && own(cfg.wear.partCloth, id))
            if (!part.surface && !own(surface.parts, sidecarKey(surface.parts, model, id)) || skip.indexOf(cloth) >= 0) return
            var list = []
            model.materialNames.forEach(function (name, i) { if ((part.materials || []).indexOf(name) >= 0) list.push(i) })
            if (list.length) (slots || (slots = {}))[id] = list
        })
        autoSlots[modelName] = slots
        return slots
    }
    function readErosion(model, part, value, maxWear) {
        var field = erosionField(model,part)
        if (!field || !value || value.id !== field.id || !Array.isArray(value.progress) ||
                value.progress.length !== field.contacts.length || !value.progress.every(function (p) {
                    return finite(p) && p >= -1 && p <= 1
                }) || !finite(value.wear) || value.wear < 0 || value.wear > maxWear) return null
        return value
    }
    function packHole(hole) {
        var n = hole.normal || [0, 0, 0], q = function (v) { return Math.round(v * 1000) / 1000 }
        return [hole.id, hole.part, hole.center[0], hole.center[1], hole.center[2], hole.radii[0], hole.radii[1],
            hole.radii[2], hole.strength, hole.jagged, hole.edgeWidth, hole.edgeRgb, hole.seed, hole.wear,
            q(n[0]), q(n[1]), q(n[2]), hole.normal ? q(hole.half) : 0]
    }
    var stageHysteresis = finite(cfg.stageHysteresis) ? clamp(cfg.stageHysteresis, 0, 0.3) : 0.06
    var woundCfg = cfg.wounds || {}
    // MmdSkin 0.9.54 draws every decal through a rest-space grid; these are gameplay budgets, not render limits.
    var maxInjuries = Math.floor(clamp(Number(woundCfg.maxInjuries) || 256, 1, 4096))
    // Blood is a canvas stroke; MmdSkin keeps at most 128 per channel, merging close ones.
    var maxBloodStains = Math.floor(clamp(Number(woundCfg.maxBloodStains) || 128, 1, 128))
    // Bandage wraps: bands along the skin (MmdSkin strip decals) laid with the bandage tool (injury_care.js).
    var bandageCfg = woundCfg.bandage && typeof woundCfg.bandage === 'object' ? woundCfg.bandage : {}
    var maxWraps = Math.floor(clamp(Number(bandageCfg.maxWraps) || 48, 1, 256))
    var wrapHalfWidth = clamp(Number(bandageCfg.halfWidth) || 0.16, 0.04, 0.6)
    // How far past a strip's edge a hand still takes its bandage off (removeWrapAt).
    var wrapRemoveReach = clamp(finite(bandageCfg.removeReach) ? Number(bandageCfg.removeReach) : 0.3, 0, 2)
    // How a wound heals: kinds in wounds.bandageKinds (open wounds) heal under wraps, at full speed once the wraps
    // cover wounds.bandage.fullHealCoverage of its drawn area (it then counts as bandaged), proportionally slower below
    // and not at all uncovered. Other kinds (burns, bruises) heal on their own at wounds.unaidedHealRate, faster while a
    // cold compress keeps them cool (wounds.cold: cold items or a wet brush) and slower the more a wrap covers them.
    var bandageKinds = Array.isArray(woundCfg.bandageKinds) ? woundCfg.bandageKinds.map(String) : ['cut', 'puncture']
    var fullHealCoverage = clamp(Number(bandageCfg.fullHealCoverage) || 0.8, 0.05, 1)
    // An open wound left unbandaged still closes, at wounds.openHealRate of the bandaged rate; wraps speed it up.
    var openHealRate = finite(woundCfg.openHealRate) ? clamp(Number(woundCfg.openHealRate), 0, 1) : 0.25
    var unaidedHealRate = finite(woundCfg.unaidedHealRate) ? clamp(Number(woundCfg.unaidedHealRate), 0, 4) : 0.5
    var coldCfg = woundCfg.cold && typeof woundCfg.cold === 'object' ? woundCfg.cold : {}
    var coldHealBonus = finite(coldCfg.healBonus) ? clamp(Number(coldCfg.healBonus), 1, 10) : 4
    var coldMaxTicks = finite(coldCfg.maxTicks) ? clamp(Number(coldCfg.maxTicks), 20, 24000) : 2400
    var wrapPenalty = finite(bandageCfg.unsuitedPenalty) ? clamp(Number(bandageCfg.unsuitedPenalty), 0, 1) : 0.5
    // Ointment (wounds.salve): a coat on a wound heals it faster for a while, burns and bruises by soreBonus (with a
    // cold compress on top), cuts and punctures by openBonus. It cannot reach a wound already bandaged
    // (fullHealCoverage): salve goes on before the wrap.
    var salveCfg = woundCfg.salve && typeof woundCfg.salve === 'object' ? woundCfg.salve : {}
    var salveTicks = finite(salveCfg.ticks) ? clamp(Number(salveCfg.ticks), 20, 72000) : 6000
    var salveSoreBonus = finite(salveCfg.soreBonus) ? clamp(Number(salveCfg.soreBonus), 1, 10) : 2
    var salveOpenBonus = finite(salveCfg.openBonus) ? clamp(Number(salveCfg.openBonus), 1, 10) : 1.5
    // A blow on intact cloth leaves the skin under it at most a bruise, from wounds.clothBruiseRatio of the damage
    // reference up (damagePart); bare skin, open cloth and destroyed garments take the attack's own wound.
    var clothBruiseRatio = finite(woundCfg.clothBruiseRatio) ? clamp(Number(woundCfg.clothBruiseRatio), 0, 4) : 0.2
    var bruiseStyle = {injuryKind: 'bruise', radii: [0.42, 0.36, 0.3]}
    var occupied = 0, pendingByTarget = Object.create(null)
    var optionalMorphApi = Object.create(null)

    function own(obj, key) { return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null }
    function clamp(v, min, max) { return Math.max(min, Math.min(max, v)) }
    function durability(v, max) { return max - v < 1e-8 ? max : clamp(v, 0, max) }
    function finite(v) { return typeof v === 'number' && isFinite(v) }
    function nonEmptyString(v) { return typeof v === 'string' && v.length > 0 }
    function point(v) { return Array.isArray(v) && v.length === 3 && v.every(finite) }
    function vec(v) { return [Number(v.x()), Number(v.y()), Number(v.z())] }
    function distance2(a, b) { return Math.pow(a[0]-b[0], 2) + Math.pow(a[1]-b[1], 2) + Math.pow(a[2]-b[2], 2) }
    function lerp(a, b, t) { return a.map(function (v, i) { return v + (b[i] - v) * t }) }
    function dimension(entity) { return String(entity.level.dimension) }
    function tick(entity) { return Number(entity.level.server.tickCount) }
    function gameTime(entity) { return Number(typeof entity.level.getTime === 'function' ? entity.level.getTime() : tick(entity)) }
    function sourceDirect(source) {
        if (!source) return null
        if (typeof source.getImmediate === 'function') return source.getImmediate()
        if (typeof source.getDirectEntity === 'function') return source.getDirectEntity()
        return source.immediate || null
    }
    function sourceActual(source) {
        if (!source) return null
        if (typeof source.getActual === 'function') return source.getActual()
        if (typeof source.getEntity === 'function') return source.getEntity()
        return source.actual || null
    }
    function sourceMsgId(source) {
        if (!source) return ''
        if (typeof source.getType === 'function') return String(source.getType() || '')
        if (typeof source.getMsgId === 'function') return String(source.getMsgId() || '')
        return String(source.type || '')
    }
    function entityDistanceSq(a, b) {
        if (typeof a.distanceToEntitySqr === 'function') return Number(a.distanceToEntitySqr(b))
        if (typeof a.distanceToSqr === 'function') return Number(a.distanceToSqr(b))
        var dx = Number(a.getX()) - Number(b.getX()), dy = Number(a.getY()) - Number(b.getY()), dz = Number(a.getZ()) - Number(b.getZ())
        return dx * dx + dy * dy + dz * dz
    }
    function send(player, type, value) { player.sendData(channel + type, {json: JSON.stringify(value)}) }

    function readRegions() {
        try {
            var raw = JsonIO.readString('kubejs/config/battle_damage_regions.json')
            var value = raw ? JSON.parse(String(raw)) : null
            return value && typeof value === 'object' ? sidecars('battle_damage_regions.json', value) : {}
        } catch (error) { return {} }
    }
    // Per-part stage morphs and their rest-space cut cells, written by tools/split_damage_stages.py.
    var stageRegions = readRegions()
    function readSurface() {
        try {
            var raw = JsonIO.readString('kubejs/config/battle_damage_surface.json')
            var value = raw ? JSON.parse(String(raw)) : null
            return value && value.version === 1 && value.models && typeof value.models === 'object' ? sidecars('battle_damage_surface.json', value) : null
        } catch (error) { return null }
    }
    // Samples of the real cloth surface per part, flat [x, y, z, nx, ny, nz, half, ...] in rest space,
    // written by tools/build_damage_surface.cjs. Holes land on these and cut only their own cloth layer.
    var surfaceData = readSurface()
    var surfaceSpacing = surfaceData && finite(surfaceData.spacing) ? surfaceData.spacing : 0.3
    var coverReach = surfaceSpacing * 0.5 + 0.15
    // A hit farther than this from a part's real cloth makes no hole there (it only wears the part).
    var snapReach = finite(cfg.surfaceSnapReach) ? cfg.surfaceSnapReach : 0.8
    var mergeMaxRadius = finite(cfg.mergeMaxRadius) ? clamp(cfg.mergeMaxRadius, 0.3, 6) : 1.6
    // Optional wear model (battle damage 2.0, P1). Without cfg.wear every hit wears durabilityPerReference per
    // reference damage and hole size follows severity only, as before.
    var wearCfg = cfg.wear && typeof cfg.wear === 'object' ? cfg.wear : null
    var perReference = wearCfg && finite(wearCfg.perReference) && wearCfg.perReference > 0 ? wearCfg.perReference :
        cfg.durabilityPerReference
    // A loss -> open share curve: two or more [loss, share] rows, loss strictly rising, share within 0..1.
    function validCurve(curve) {
        return Array.isArray(curve) && curve.length >= 2 && curve.every(function (row, i, rows) {
            return Array.isArray(row) && row.length === 2 && finite(row[0]) && finite(row[1]) && row[1] >= 0 && row[1] <= 1 &&
                (!i || row[0] > rows[i - 1][0])
        })
    }
    var areaCurve = wearCfg && validCurve(wearCfg.areaCurve) ? wearCfg.areaCurve : null
    // Largest radius, per axis, that a wear-sized hole or a widened rip reaches (wear.ripMaxRadius).
    var ripCap = wearCfg && finite(wearCfg.ripMaxRadius) ? clamp(wearCfg.ripMaxRadius, mergeMaxRadius, 6) : 3
    function partCloth(part, id) {
        if (!wearCfg) return null
        var name = nonEmptyString(part.cloth) ? part.cloth : wearCfg.partCloth ? own(wearCfg.partCloth, id) : null
        return name && wearCfg.cloths ? own(wearCfg.cloths, name) : null
    }
    // Styles carry their key, so the oriented slash copy made by styleFor still resolves.
    Object.keys(cfg.styles).forEach(function (key) {
        if (cfg.styles[key] && typeof cfg.styles[key] === 'object' && !cfg.styles[key].styleId) cfg.styles[key].styleId = key
    })
    function styleName(style) { return style && nonEmptyString(style.styleId) ? style.styleId : null }
    // Durability lost per unit of base wear: the cloth's resistance to this kind of damage.
    function wearFactor(part, style) {
        if (!wearCfg || !part.wearCloth) return 1
        var name = styleName(style), kind = name && wearCfg.styleKinds ? own(wearCfg.styleKinds, name) : null
        var factor = kind ? own(part.wearCloth, kind) : null
        return finite(factor) ? clamp(factor, 0, 4) : 1
    }
    // Per damage kind, e.g. fire: linear, so a burn eats the garment as it wears and little is left when it falls.
    var kindCurves = Object.create(null)
    if (wearCfg && wearCfg.areaCurves && typeof wearCfg.areaCurves === 'object') Object.keys(wearCfg.areaCurves).forEach(function (kind) {
        if (validCurve(wearCfg.areaCurves[kind])) kindCurves[kind] = wearCfg.areaCurves[kind]
    })
    // Target share of the garment that is open at this durability loss, per areaCurve (or the part's own, or kind's).
    function targetCoverage(part, loss, kind) {
        var curve = Array.isArray(part.areaCurve) ? part.areaCurve : kind && own(kindCurves, kind) ? kindCurves[kind] : areaCurve
        if (!curve) return null
        if (loss <= curve[0][0]) return curve[0][1]
        for (var i = 1; i < curve.length; i++) {
            if (loss <= curve[i][0]) {
                var a = curve[i - 1], b = curve[i]
                return a[1] + (b[1] - a[1]) * (loss - a[0]) / (b[0] - a[0])
            }
        }
        return curve[curve.length - 1][1]
    }
    function insideHole(hole, x, y, z) {
        var dx = x - hole.center[0], dy = y - hole.center[1], dz = z - hole.center[2]
        var ex = dx / hole.radii[0], ey = dy / hole.radii[1], ez = dz / hole.radii[2]
        if (ex * ex + ey * ey + ez * ez >= hole.strength) return false
        return !hole.normal || Math.abs(dx * hole.normal[0] + dy * hole.normal[1] + dz * hole.normal[2]) < hole.half
    }
    // Share of the part's cloth samples (area-uniform) that a stage cut or a hole removes. Runs once per hit, so
    // it reads at most about 1200 evenly strided samples and skips holes whose bounding sphere misses.
    function coverage(model, state, id) {
        var part = model.parts[id], s = part.surface, stage = state.parts[id].stage || 0, open = 0, read = 0
        var stride = Math.max(1, Math.ceil(s.length / 7 / 1200)) * 7
        var cut = detachment(model, state, id)
        var holes = state.holes.filter(function (hole) { return hole.part === id }).map(function (hole) {
            var r = Math.max(hole.radii[0], hole.radii[1], hole.radii[2])
            return {hole: hole, reach2: r * r * hole.strength}
        })
        for (var k = 0; k < s.length; k += stride) {
            read++
            if (cut) {
                if (cut.mask[k / 7] || cut.open[k / 7]) open++
                continue
            }
            if (part.stageCells && inStageCut(model, part, stage, [s[k], s[k + 1], s[k + 2]])) { open++; continue }
            for (var i = 0; i < holes.length; i++) {
                var h = holes[i].hole, dx = s[k] - h.center[0], dy = s[k + 1] - h.center[1], dz = s[k + 2] - h.center[2]
                if (dx * dx + dy * dy + dz * dz >= holes[i].reach2) continue
                if (insideHole(h, s[k], s[k + 1], s[k + 2])) { open++; break }
            }
        }
        return read ? open / read : 0
    }
    // Area a hole removes on a surface facing its two largest radii: the ellipse at e = strength.
    function holeArea(radii, strength) {
        var r = radii.slice().sort(function (a, b) { return b - a })
        return PI * r[0] * r[1] * strength
    }
    function areaSizing(part) { return !!(wearCfg && (areaCurve || part.areaCurve) && part.surface && part.clothArea > 0) }
    // Cloth that holes cut off from where the garment hangs is missing too, just as the holes are. It is derived
    // from the holes (and stage cut) on every change and never stored, so mending the hole that severed it brings
    // it back. Needs cfg.detach and the cloth samples; without either, only the holes are cut, as before.
    var detachCfg = cfg.detach && typeof cfg.detach === 'object' && cfg.detach.enabled !== false ? cfg.detach : null
    // Two samples within linkReach are the same cloth when each lies inside the other's cut slab.
    var linkReach = detachCfg && finite(detachCfg.linkReach) ? clamp(detachCfg.linkReach, 0.2, 1.2) : 0.45
    var fillMaxRadius = detachCfg && finite(detachCfg.maxPatchRadius) ? clamp(detachCfg.maxPatchRadius, 0.3, 3) : 1.2
    var fillMargin = detachCfg && finite(detachCfg.margin) ? clamp(detachCfg.margin, 0.02, 0.5) : 0.12
    var maxFills = detachCfg && finite(detachCfg.maxPatches) ? Math.floor(clamp(detachCfg.maxPatches, 0, 1024)) : 384
    function sameLayer(s, i, j) {
        var a = i * 7, b = j * 7, dx = s[b] - s[a], dy = s[b + 1] - s[a + 1], dz = s[b + 2] - s[a + 2]
        return Math.abs(dx * s[a + 3] + dy * s[a + 4] + dz * s[a + 5]) < s[a + 6] &&
            Math.abs(dx * s[b + 3] + dy * s[b + 4] + dz * s[b + 5]) < s[b + 6]
    }
    function sampleGrid(s, cell, keep) {
        var grid = Object.create(null)
        for (var k = 0; k < s.length / 7; k++) {
            if (keep && !keep(k)) continue
            var key = Math.floor(s[k * 7] / cell) + ',' + Math.floor(s[k * 7 + 1] / cell) + ',' + Math.floor(s[k * 7 + 2] / cell)
            ;(grid[key] || (grid[key] = [])).push(k)
        }
        return grid
    }
    function nearby(grid, cell, s, k, reach, visit) {
        var cx = Math.floor(s[k * 7] / cell), cy = Math.floor(s[k * 7 + 1] / cell), cz = Math.floor(s[k * 7 + 2] / cell)
        var span = Math.ceil(reach / cell)
        for (var x = cx - span; x <= cx + span; x++) for (var y = cy - span; y <= cy + span; y++)
            for (var z = cz - span; z <= cz + span; z++) {
                var list = grid[x + ',' + y + ',' + z]
                if (list) for (var i = 0; i < list.length; i++) visit(list[i])
            }
    }
    // Built once per part: neighbour links over the samples, and the pieces the intact garment already falls into
    // (a fold or a separate bit of mesh), each with whether it holds an anchor.
    function clothLinks(part) {
        if (part.links) return part.links
        var s = part.surface, n = s.length / 7, grid = sampleGrid(s, linkReach), links = [], r2 = linkReach * linkReach
        for (var k = 0; k < n; k++) links.push([])
        for (var i = 0; i < n; i++) nearby(grid, linkReach, s, i, linkReach, function (j) {
            if (j <= i) return
            var dx = s[j * 7] - s[i * 7], dy = s[j * 7 + 1] - s[i * 7 + 1], dz = s[j * 7 + 2] - s[i * 7 + 2]
            if (dx * dx + dy * dy + dz * dz < r2 && sameLayer(s, i, j)) { links[i].push(j); links[j].push(i) }
        })
        var piece = new Array(n), seeded = [], count = 0
        for (var start = 0; start < n; start++) {
            if (piece[start] !== undefined) continue
            var queue = [start], anchored = false
            piece[start] = count
            while (queue.length) {
                var k = queue.pop()
                if (part.anchorMask && part.anchorMask[k]) anchored = true
                links[k].forEach(function (j) { if (piece[j] === undefined) { piece[j] = count; queue.push(j) } })
            }
            seeded.push(anchored)
            count++
        }
        part.links = {links: links, piece: piece, seeded: seeded}
        return part.links
    }
    // {mask, patches}: which samples of the part are cut off, and the cutout patches that remove them. Null when
    // nothing is. A piece holding an anchor stays; in a piece of the intact garment without one, the largest
    // surviving part stays.
    function detachment(model, state, id) {
        var part = model.parts[id], row = state.parts[id]
        if (!detachCfg || !part.surface || !row || row.hiddenByDamage) return null
        // Garments split out of one material are one cloth: a sibling's hole cuts this member's samples too.
        var group = part.split ? part.split.members : null
        var holes = state.holes.filter(function (hole) { return hole.part === id || !!group && group.indexOf(hole.part) >= 0 }), stage = row.stage || 0
        if (!holes.length) return null
        var key = stage + '|' + JSON.stringify(holes.map(function (h) { return [h.id, h.center, h.radii, h.strength, h.normal, h.half || 0] }))
        var cached = part.detachCache || (part.detachCache = [])
        for (var index = 0; index < cached.length; index++) if (cached[index].key === key) return cached[index].value
        var s = part.surface, n = s.length / 7, net = clothLinks(part), open = new Array(n), kept = new Array(n)
        // KubeJS Rhino needs this declaration outside the loop because later loops reuse it.
        var k
        if (part.stageCells) for (k = 0; k < n; k++)
            if (inStageCut(model, part, stage, [s[k * 7], s[k * 7 + 1], s[k * 7 + 2]])) open[k] = true
        // Each hole tests only the samples in the grid cells its bounding sphere touches, not the whole garment.
        var cells = holeCells(part)
        holes.forEach(function (h) {
            var reach = Math.max(h.radii[0], h.radii[1], h.radii[2]) * Math.sqrt(h.strength), size = cells.size
            var x0 = Math.floor((h.center[0] - reach) / size), x1 = Math.floor((h.center[0] + reach) / size)
            var y0 = Math.floor((h.center[1] - reach) / size), y1 = Math.floor((h.center[1] + reach) / size)
            var z0 = Math.floor((h.center[2] - reach) / size), z1 = Math.floor((h.center[2] + reach) / size)
            for (var cx = x0; cx <= x1; cx++) for (var cy = y0; cy <= y1; cy++) for (var cz = z0; cz <= z1; cz++) {
                var list = cells.grid[cx + ',' + cy + ',' + cz]
                if (!list) continue
                for (var m = 0; m < list.length; m++) {
                    var j = list[m]
                    if (!open[j] && insideHole(h, s[j * 7], s[j * 7 + 1], s[j * 7 + 2])) open[j] = true
                }
            }
        })
        var queue = []
        for (k = 0; k < n; k++) if (!open[k] && part.anchorMask && part.anchorMask[k]) { kept[k] = true; queue.push(k) }
        function flood(list, mark) {
            while (list.length) {
                var links = net.links[list.pop()]
                for (var m = 0; m < links.length; m++) {
                    var adjacent = links[m]
                    if (!open[adjacent] && !mark[adjacent]) { mark[adjacent] = true; list.push(adjacent) }
                }
            }
        }
        flood(queue, kept)
        var best = Object.create(null), label = new Array(n)
        for (k = 0; k < n; k++) {
            if (open[k] || kept[k] || label[k] || net.seeded[net.piece[k]]) continue
            var members = [k], list = [k]
            label[k] = true
            while (list.length) {
                var neighbors = net.links[list.pop()]
                for (var j = 0; j < neighbors.length; j++) {
                    var adjacent = neighbors[j]
                    if (!open[adjacent] && !label[adjacent]) {
                        label[adjacent] = true; members.push(adjacent); list.push(adjacent)
                    }
                }
            }
            var current = best[net.piece[k]]
            if (!current || members.length > current.length) best[net.piece[k]] = members
        }
        Object.keys(best).forEach(function (piece) { best[piece].forEach(function (j) { kept[j] = true }) })
        var cut = []
        for (k = 0; k < n; k++) if (!open[k] && !kept[k]) cut.push(k)
        // patches are built on first use (cutPatches): coverage and spot searches only need the masks.
        var value = {open:open, mask:[], patches:[]}
        if (cut.length) {
            var mask = new Array(n)
            cut.forEach(function (j) { mask[j] = true })
            value.mask = mask
            var owners = holes.map(function (hole) { return {id: hole.id, center: hole.center.slice()} })
            value.patches = null
            value.build = function () { return fillPatches(part, owners, cut, kept, open) }
        }
        cached.unshift({key:key,value:value})
        // Six: one hit re-measures after each of its burn fronts and still needs the state before it for debris.
        if (cached.length > 6) cached.pop()
        return value
    }
    // The cutout patches of a detachment, built once when first asked for.
    function cutPatches(cut) {
        if (cut.patches === null) { cut.patches = cut.build(); cut.build = null }
        return cut.patches
    }
    // Samples of a part bucketed by position, built once per part, so a hole visits only the cloth near it.
    function holeCells(part) {
        if (!part.holeCells) part.holeCells = {size: 0.75, grid: sampleGrid(part.surface, 0.75)}
        return part.holeCells
    }
    // Cover the cut-off samples with plain cutout patches on their own cloth layer, each as large as it can be
    // without reaching kept cloth of that layer; the widest first, so a dropped hem takes few patches.
    function fillPatches(part, holes, cut, kept, open) {
        // Cells as wide as the farthest reach asked for below, so each lookup spans 3x3x3 cells, not 5x5x5.
        var s = part.surface, cell = fillMaxRadius + fillMargin, keptGrid = sampleGrid(s, cell, function (k) { return !!kept[k] })
        var cutGrid = sampleGrid(s, cell, function (k) { return !open[k] && !kept[k] })
        var room = cut.map(function (k) {
            var least = fillMaxRadius + fillMargin
            nearby(keptGrid, cell, s, k, fillMaxRadius + fillMargin, function (j) {
                var dx = s[j * 7] - s[k * 7], dy = s[j * 7 + 1] - s[k * 7 + 1], dz = s[j * 7 + 2] - s[k * 7 + 2]
                if (Math.abs(dx * s[k * 7 + 3] + dy * s[k * 7 + 4] + dz * s[k * 7 + 5]) >= s[k * 7 + 6]) return
                least = Math.min(least, Math.sqrt(dx * dx + dy * dy + dz * dz))
            })
            return {k: k, r: clamp(least - fillMargin, 0.15, fillMaxRadius)}
        }).sort(function (a, b) { return b.r - a.r || a.k - b.k })
        var covered = Object.create(null), patches = []
        room.forEach(function (seed) {
            if (covered[seed.k] || patches.length >= maxFills) return
            var k = seed.k, c = [s[k * 7], s[k * 7 + 1], s[k * 7 + 2]], nrm = [s[k * 7 + 3], s[k * 7 + 4], s[k * 7 + 5]]
            // Samples well inside the patch are covered; the rest of each sample's own cloth lies within ~0.15 of it.
            var inner = Math.max(seed.r - 0.15, 0)
            covered[k] = true
            nearby(cutGrid, cell, s, k, seed.r, function (j) {
                var dx = s[j * 7] - c[0], dy = s[j * 7 + 1] - c[1], dz = s[j * 7 + 2] - c[2]
                if (dx * dx + dy * dy + dz * dz < inner * inner &&
                        Math.abs(dx * nrm[0] + dy * nrm[1] + dz * nrm[2]) < s[k * 7 + 6] * 0.8) covered[j] = true
            })
            var owner = null, least = Infinity
            holes.forEach(function (hole) {
                var d = distance2(hole.center, c)
                if (d < least) { least = d; owner = hole.id }
            })
            patches.push({center: c, radii: [seed.r, seed.r, seed.r], strength: 1, jagged: 0, edgeWidth: 0, edgeRgb: 0,
                seed: 0, wear: 0, normal: nrm, half: s[k * 7 + 6], hole: owner})
        })
        return patches
    }
    function detached(model, state, id, rest) {
        var cut = detachment(model, state, id), part = model.parts[id]
        return !!(cut && point(rest) && cut.mask[nearestSample(part, rest).index])
    }
    // Cut-off cloth of every visible part as cutout patches, numbered f1, f2, ... in part order.
    function fills(entry, state, hiddenParts) {
        var result = [], serial = 0
        if (!detachCfg) return result
        Object.keys(entry.config.parts).forEach(function (id) {
            if (hiddenParts.indexOf(id) >= 0) return
            var cut = detachment(entry.config, state, id)
            if (cut) cutPatches(cut).forEach(function (patch) {
                if (result.length >= maxFills) return
                var row = {id: 'f' + (++serial), part: id, materials: entry.config.parts[id].materials}
                Object.keys(patch).forEach(function (name) { row[name] = patch[name] })
                result.push(row)
            })
        })
        return result
    }
    // Only the configured material allowlist may be passed to SurfaceCutoutApi.
    // One normalizer for every model: explicit battle_damage.json models[...] at load, and models derived from
    // garment semantics + geometry sidecar (modelConfig) when they are first bound.
    function normalizeModel(name, model) {
        var materialPart = Object.create(null), materialParts = Object.create(null), skinMaterials = model.skinMaterials
        var wearRulePart = Object.create(null)
        if (!Array.isArray(skinMaterials) || !skinMaterials.every(function (material) { return typeof material === 'string' }))
            throw new Error('[battle_damage] Expected skinMaterials to be an array of strings for ' + name)
        if (!Array.isArray(model.woundMaterials) || !model.woundMaterials.length ||
                !model.woundMaterials.every(function (material) {
                    return typeof material === 'string' && skinMaterials.indexOf(material) >= 0
                }))
            throw new Error('[battle_damage] Expected woundMaterials to be non-empty and contained in skinMaterials for ' + name)
        if (Object.prototype.hasOwnProperty.call(model, 'skinBounds') && (!model.skinBounds ||
                !point(model.skinBounds.min) || !point(model.skinBounds.max) ||
                model.skinBounds.min.some(function (value, axis) { return value > model.skinBounds.max[axis] })))
            throw new Error('[battle_damage] Expected skinBounds with ordered finite min/max vectors for ' + name)
        if (!Array.isArray(model.damageStageMorphs) || !Array.isArray(model.damageStageThresholds) ||
                model.damageStageMorphs.length !== model.damageStageThresholds.length)
            throw new Error('[battle_damage] Expected matching damage stage morphs and thresholds for ' + name)
        if (Object.prototype.hasOwnProperty.call(model, 'clothesProfileId'))
            throw new Error('[battle_damage] Replace clothesProfileId with clothesProfileIds for ' + name)
        if (Object.prototype.hasOwnProperty.call(model, 'clothesProfileIds') &&
                (!Array.isArray(model.clothesProfileIds) || !model.clothesProfileIds.every(nonEmptyString)))
            throw new Error('[battle_damage] Expected clothesProfileIds to be an array of non-empty strings for ' + name)
        model.materialPart = materialPart
        model.materialParts = materialParts
        model.wearRulePart = wearRulePart
        Object.keys(model.garmentVariantParts || {}).forEach(function (partId) {
            var part = own(model.parts, partId), variant = model.garmentVariantParts[partId]
            if (!part || !nonEmptyString(variant) || variant.length > 64 || !/^[a-z0-9_]+$/.test(variant))
                throw new Error('[battle_damage] Invalid garment variant mapping ' + name + '/' + partId)
            part.garmentVariant = variant
        })
        Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id]
            if (part.hideMorph && part.hideMaterials === true)
                throw new Error('[battle_damage] Part cannot set both hideMorph and hideMaterials: ' + name + '/' + id)
            if (part.hideMaterials === true && (!Array.isArray(part.materials) || !part.materials.length))
                throw new Error('[battle_damage] hideMaterials requires non-empty materials: ' + name + '/' + id)
            if (part.split && (part.hideMaterials === true || !Array.isArray(part.split.members) || part.split.members.indexOf(id) < 0))
                throw new Error('[battle_damage] A garment split out of a shared material cannot hide it: ' + name + '/' + id)
            var rule = nonEmptyString(part.wearRuleId) ? part.wearRuleId :
                nonEmptyString(model.wearRulePrefix) ? model.wearRulePrefix + id : null
            if (rule) {
                if (own(wearRulePart, rule)) throw new Error('[battle_damage] Duplicate wear rule ' + name + '/' + rule)
                wearRulePart[rule] = id
            }
            part.materials.forEach(function (material) {
                var previous = materialPart[material]
                // Garments split out of one material by regions share it: the member without a region owns it by
                // default, splitOwner picks the member by position.
                if (previous && skinMaterials.indexOf(material) < 0 && part.split && model.parts[previous].split &&
                        part.split.members.indexOf(previous) >= 0) {
                    (materialParts[material] || (materialParts[material] = [previous])).push(id)
                    if (!part.split.region) materialPart[material] = id
                    return
                }
                if (skinMaterials.indexOf(material) >= 0 || previous)
                    throw new Error('[battle_damage] Unsafe or duplicate clothing material ' + name + '/' + material)
                materialPart[material] = id
            })
        })
        Object.keys(model.woundSurfaces || {}).forEach(function (material) {
            var id = model.woundSurfaces[material], part = own(model.parts, id)
            if (!part || part.damageable !== false || part.canInjure === false ||
                    part.materials.length !== 1 || part.materials[0] !== material || materialPart[material] !== id)
                throw new Error('[battle_damage] Wound surface requires one protected material: ' + name + '/' + material)
            part.woundMaterial = material
        })
        var surface = surfaceData && own(surfaceData.models, name)
        model.wrapMeshes = surface && surface.wrapMeshes
        // Skin samples of the wound materials: a wound lands on the skin under the hit, not on a box guess.
        var skin = surface && own(surface, 'skin')
        if (Array.isArray(skin) && skin.length >= 7 && skin.length % 7 === 0 && skin.every(finite)) model.skinSurface = {surface: skin}
        var splitOwnersByKey = Object.create(null)
        model.woundOccluders = []
        Object.keys(model.parts).forEach(function (id) {
            var key = sidecarKey(surface && surface.parts, model, id), split = model.parts[id].split
            var flat = surface && surface.parts && own(surface.parts, key)
            var keep = null
            if (Array.isArray(flat) && flat.length >= 7 && flat.length % 7 === 0 && flat.every(finite)) {
                if (split && global.restGarments) {
                    var owners = splitOwnersByKey[key] || (splitOwnersByKey[key] = global.restGarments.splitOwners(flat, model.parts, split.members))
                    keep = []
                    owners.forEach(function (owner, k) { if (owner === id) keep.push(k) })
                    var sliced = []
                    keep.forEach(function (k) { for (var c = 0; c < 7; c++) sliced.push(flat[k * 7 + c]) })
                    flat = sliced.length ? sliced : null
                }
                if (flat) model.parts[id].surface = flat
            }
            var area = surface && surface.areas ? own(surface.areas, key) : null
            if (finite(area) && area > 0) model.parts[id].clothArea = keep ? area * keep.length / (own(surface.parts, key).length / 7) : area
            // Distance of each cloth sample to the nearest free edge (hem, cuff), for edge tatter and snags.
            var edges = surface && surface.edges ? own(surface.edges, key) : null
            if (keep && Array.isArray(edges)) edges = keep.map(function (k) { return edges[k] })
            if (model.parts[id].surface && Array.isArray(edges) && edges.length === model.parts[id].surface.length / 7 && edges.every(finite))
                model.parts[id].edgeDistance = edges
            var anchors = surface && surface.anchors ? own(surface.anchors, key) : null
            if (keep && model.parts[id].surface) anchors = splitAnchors(model, id, key, keep, anchors, splitOwnersByKey[key], own(surface.parts, key))
            if (model.parts[id].surface && Array.isArray(anchors) && anchors.length) {
                var count = model.parts[id].surface.length / 7, mask = new Array(count)
                anchors.forEach(function (k) { if (k % 1 === 0 && k >= 0 && k < count) mask[k] = true })
                model.parts[id].anchorMask = mask
            }
            // A split member rebuilds its links over its own samples (clothLinks).
            var graph = !keep && surface && surfaceData.linkReach === linkReach && surface.connectivity ? own(surface.connectivity,key) : null
            if (graph && model.parts[id].surface && Array.isArray(graph.links) && Array.isArray(graph.piece) &&
                    Array.isArray(graph.seeded) && graph.links.length === flat.length / 7 && graph.piece.length === graph.links.length)
                model.parts[id].links = graph
            var part = model.parts[id]
            if (part.surface) {
                var bounds = part.restBounds
                var padded = bounds.min.map(function (v) { return v - coverReach })
                    .concat(bounds.max.map(function (v) { return v + coverReach }))
                model.woundOccluders.push({id: id, bounds: padded})
            }
            part.wearCloth = partCloth(part, id)
            if (model.parts[id].areaCurve !== undefined && !validCurve(model.parts[id].areaCurve))
                throw new Error('[battle_damage] Invalid areaCurve for ' + name + '/' + id)
        })
        var regions = own(stageRegions, name)
        model.partStages = false
        model.stageCell = regions && finite(regions.cell) && regions.cell > 0 ? regions.cell : 0.25
        if (regions && regions.parts && typeof regions.parts === 'object') Object.keys(regions.parts).forEach(function (regionId) {
            var id = own(model.parts, regionId) ? regionId : own(model.partAliases, regionId) || regionId
            var part = own(model.parts, id), row = regions.parts[regionId], stages = model.damageStageThresholds.length
            if (!part || !row || !Array.isArray(row.morphs) || row.morphs.length !== stages || !row.morphs.every(nonEmptyString) ||
                    !Array.isArray(row.cells) || row.cells.length !== stages)
                throw new Error('[battle_damage] Invalid stage region for ' + name + '/' + id)
            if (part.stageThresholds !== undefined && (!Array.isArray(part.stageThresholds) || part.stageThresholds.length !== stages ||
                    !part.stageThresholds.every(function (t, i) { return finite(t) && t > 0 && t <= 1 && (!i || t > part.stageThresholds[i - 1]) })))
                throw new Error('[battle_damage] Invalid stageThresholds for ' + name + '/' + id)
            part.stageMorphs = row.morphs
            part.stageCells = row.cells.map(function (flat) {
                var cells = Object.create(null)
                for (var i = 0; i + 2 < flat.length; i += 3) cells[flat[i] + ',' + flat[i + 1] + ',' + flat[i + 2]] = true
                return cells
            })
            model.partStages = true
        })
        return model
    }
    // Anchors of a garment split out of a shared cloth: the body keeps the shared anchors it owns; a member with a
    // region hangs from the seam, its samples within link reach of another member's (a sleeve from the shoulder).
    // Indices are into the member's own samples.
    function splitAnchors(model, id, key, keep, anchors, owners, flat) {
        var position = Object.create(null)
        keep.forEach(function (k, i) { position[k] = i })
        if (!model.parts[id].split.region) {
            return Array.isArray(anchors) ? anchors.filter(function (k) { return position[k] !== undefined }).map(function (k) { return position[k] }) : null
        }
        var others = []
        owners.forEach(function (owner, k) { if (owner !== id) others.push(k) })
        var grid = sampleGrid(flat, linkReach, function (k) { return owners[k] !== id }), r2 = linkReach * linkReach, seam = []
        keep.forEach(function (k, i) {
            var near = false
            nearby(grid, linkReach, flat, k, linkReach, function (j) {
                if (near) return
                var dx = flat[j * 7] - flat[k * 7], dy = flat[j * 7 + 1] - flat[k * 7 + 1], dz = flat[j * 7 + 2] - flat[k * 7 + 2]
                if (dx * dx + dy * dy + dz * dz < r2) near = true
            })
            if (near) seam.push(i)
        })
        return seam
    }
    // The member of a split group that owns a point of the shared cloth (the nearest of their samples).
    function splitOwner(model, id, rest) {
        var part = own(model.parts, id)
        if (!part || !part.split || !point(rest)) return id
        var best = id, least = Infinity
        part.split.members.forEach(function (member) {
            var other = own(model.parts, member), hit = other && nearestSurface(other, rest)
            if (hit && hit.distance2 < least) { least = hit.distance2; best = member }
        })
        return best
    }
    // Part of a model for a material a client ray hit, by position when garments share the material.
    function materialOwner(model, material, rest) {
        var id = own(model.materialPart, material)
        return id && own(model.materialParts, material) ? splitOwner(model, id, rest) : id
    }
    Object.keys(cfg.models).forEach(function (name) { normalizeModel(name, cfg.models[name]) })
    // Models without an explicit entry: derived from garment semantics (LLM cache, pack override, author sidecar)
    // plus the geometry sidecar of tools/build_garment_geometry.cjs, through the same normalizer.
    var deriveCfg = cfg.derive && typeof cfg.derive === 'object' ? cfg.derive : null, deriveTried = Object.create(null)
    function modelConfig(name) {
        if (!name) return null
        var explicit = own(cfg.models, name)
        if (explicit || !deriveCfg || deriveCfg.enabled === false || !global.restGarments) return explicit
        var semanticsApi = global.restModelSemantics
        var revision = semanticsApi && typeof semanticsApi.revision === 'function' ? Number(semanticsApi.revision()) : 0
        var now = Date.now(), tried = deriveTried[name]
        if (tried && tried.revision === revision && now - tried.at < 60000) return null
        deriveTried[name] = {revision: revision, at: now}
        try {
            var lib = global.restGarments, semantics = lib.readSemantics(name)
            var geometry = semantics && lib.readGeometry(name, semantics.pmxSha256)
            var result = lib.deriveBattleDamage(name, semantics, geometry, deriveCfg)
            if (!result.model) {
                if (semantics) console.info('[battle_damage] ' + name + ' has semantics but no derived parts: ' + result.errors.slice(0, 4).join('; '))
                return null
            }
            var model = JSON.parse(JSON.stringify(result.model))
            if (cfg.erosion) model.erosionRules = lib.erosionRulesByRole(model, cfg.erosion.byRole)
            if (model.erosionRules) model.erosionRules = JSON.parse(JSON.stringify(model.erosionRules))
            normalizeModel(name, model)
            cfg.models[name] = model
            console.info('[battle_damage] Derived ' + name + ' from garment semantics: ' + Object.keys(model.parts).join(',') +
                (result.errors.length ? ' (dropped: ' + result.errors.slice(0, 4).join('; ') + ')' : ''))
            return model
        } catch (error) {
            console.warn('[battle_damage] Could not derive ' + name + ': ' + error)
            return null
        }
    }

    function boundModel(npc) {
        var model = boundModelId(npc)
        return modelConfig(model) ? model : null
    }
    function boundModelId(npc) {
        var binding = Models.getState(npc)
        var model = binding && String(binding.modelId())
        if (!model && npc instanceof Player) {
            var playerUuid = npc.uuid || (typeof npc.getUuid === 'function' ? npc.getUuid() : null)
            model = playerUuid ? String(PlayerModels.modelName(playerUuid) || '') : ''
        }
        return model || ''
    }
    function styleFor(style, side) {
        var value = own(cfg.styles, style)
        value = (typeof value === 'string' ? own(cfg.styles, value) : value) || cfg.styles.projectile
        if (!value.surfaceSlash || !point(side) || Math.abs(side[0]) <= Math.abs(side[2])) return value
        var oriented = Object.create(null)
        Object.keys(value).forEach(function (key) { oriented[key] = value[key] })
        oriented.radii = [value.radii[2], value.radii[1], value.radii[0]]
        return oriented
    }
    function fresh(model) {
        var state = {version: 2, model: model, parts: {}, stage: 0, holes: [], injuries: [], bloodStains: [], wraps: [],
            wrapStains: [], nextId: 1, nextInjuryId: 1, nextBloodId: 1, nextWrapId: 1, nextWrapStainId: 1}
        Object.keys(cfg.models[model].parts).forEach(function (id) {
            state.parts[id] = {durability: cfg.models[model].parts[id].maxDurability, hiddenByDamage: false,
                stage: 0, forced: 0, forceLock: false, forcedAt: 0}
        })
        return state
    }
    function readPoint(tag, name) {
        var list = tag.getList(name, 6)
        return list.size() === 3 ? [Number(list.getDouble(0)), Number(list.getDouble(1)), Number(list.getDouble(2))] : null
    }
    function putPoint(tag, name, values) {
        var list = new ListTag()
        values.forEach(function (value) { list.add(DoubleTag.valueOf(value)) })
        tag.put(name, list)
    }
    // Any number of finite doubles (putPoint writes them too).
    function readFlat(tag, name) {
        var list = tag.getList(name, 6), out = []
        for (var i = 0; i < list.size(); i++) out.push(Number(list.getDouble(i)))
        return out.every(function (v) { return isFinite(v) }) ? out : []
    }
    function stageCount(model) { return model.damageStageThresholds.length }
    function inStageCut(model, part, stage, rest) {
        if (!part.stageCells || !(stage > 0) || !point(rest)) return false
        var c = model.stageCell
        return !!part.stageCells[stage - 1][Math.floor(rest[0] / c) + ',' + Math.floor(rest[1] / c) + ',' + Math.floor(rest[2] / c)]
    }
    // Durability stage with hysteresis: rise at a threshold, fall only once loss drops a margin below it.
    function partStage(model, part, row) {
        var thresholds = part.stageThresholds || model.damageStageThresholds
        var loss = 1 - Math.min(part.maxDurability, row.durability + (row.erosion ? row.erosion.wear : 0)) / part.maxDurability, up = 0, previous = Math.floor(row.stage) || 0
        thresholds.forEach(function (threshold, i) { if (loss >= threshold) up = i + 1 })
        var stage = up
        if (up < previous) {
            stage = Math.min(previous, thresholds.length)
            while (stage > up && loss < thresholds[stage - 1] - stageHysteresis) stage--
        }
        if (row.forced && !row.forceLock) {
            // An unlocked story floor lasts until the part is mended above its lowest durability since forcing.
            if (row.durability > row.forcedAt + 1e-6) row.forced = 0
            else row.forcedAt = Math.min(row.forcedAt, row.durability)
        }
        return Math.max(stage, row.forced || 0)
    }
    function calculateStage(model, state) {
        if (model.partStages) {
            var top = 0
            Object.keys(model.parts).forEach(function (id) {
                var part = model.parts[id], row = state.parts[id]
                row.stage = part.stageMorphs && part.damageable !== false && !row.hiddenByDamage ? partStage(model, part, row) : 0
                top = Math.max(top, row.stage)
            })
            return top
        }
        var loss = 0, count = 0, stage = 0
        Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id]
            if (part.layer === 'outer' && part.damageable !== false && part.stageWeight !== 0) {
                var weight = part.stageWeight || 1
                loss += weight * (1 - state.parts[id].durability / part.maxDurability)
                count += weight
            }
        })
        model.damageStageThresholds.forEach(function (threshold, i) { if (count && loss / count >= threshold) stage = i + 1 })
        return stage
    }
    function load(npc, name) {
        var state = fresh(name), model = cfg.models[name]
        var root = npc.getPersistentData().getCompound(nbtKey)
        var tag = String(root.getString('model')) === name ? root : root.getCompound('archive').getCompound(name)
        var version = Number(tag.getInt('version'))
        if ((version !== 1 && version !== 2) || String(tag.getString('model')) !== name) return state
        var savedParts = tag.getCompound('parts'), used = Object.create(null)
        state.nextId = Math.max(1, Number(tag.getInt('nextId')))
        state.nextInjuryId = Math.max(1, Number(tag.getInt('nextInjuryId')) || 1)
        state.nextBloodId = Math.max(1, Number(tag.getInt('nextBloodId')) || 1)
        // Saves from before a model's parts got unified ids (kimono -> outer_top) read under the legacy id; rows
        // on a material now split by regions go to the member under their position.
        function savedPartKey(id) {
            if (savedParts.contains(id, 10)) return id
            var aliases = model.parts[id].aliases || []
            for (var a = 0; a < aliases.length; a++) if (savedParts.contains(aliases[a], 10)) return aliases[a]
            return null
        }
        function partOf(savedId, rest) {
            var id = own(model.parts, savedId) ? savedId : own(model.partAliases, savedId)
            return id ? splitOwner(model, id, rest) : null
        }
        Object.keys(model.parts).forEach(function (id) {
            var savedKey = savedPartKey(id)
            if (!savedKey) return
            var saved = savedParts.getCompound(savedKey), part = model.parts[id], row = state.parts[id]
            if (part.damageable === false) return
            var d = Number(saved.getDouble('durability'))
            if (finite(d)) row.durability = durability(d, part.maxDurability)
            var burn = String(saved.getString('erosion'))
            if (burn) {
                try {
                    var restored = readErosion(name,id,JSON.parse(burn),part.maxDurability)
                    if (restored) row.erosion = restored
                } catch (invalid) {}
            }
            row.hiddenByDamage = canHidePart(part) && row.durability === 0 && saved.getBoolean('hiddenByDamage')
            if (part.stageMorphs) {
                var stages = stageCount(model)
                row.stage = clamp(Math.floor(Number(saved.getInt('stage')) || 0), 0, stages)
                row.forced = clamp(Math.floor(Number(saved.getInt('forced')) || 0), 0, stages)
                row.forceLock = row.forced > 0 && saved.getBoolean('forceLock')
                var at = Number(saved.getDouble('forcedAt'))
                row.forcedAt = finite(at) ? durability(at, part.maxDurability) : row.durability
            }
        })
        if (model.partStages) {
            // Saves from before the per-part split own the whole-body stage morphs, now group morphs.
            var retired = []
            try {
                var legacy = tag.getList('ownedMorphs', 8)
                for (var r = 0; r < legacy.size(); r++) {
                    var owned = String(legacy.getString(r))
                    if (model.damageStageMorphs.indexOf(owned) >= 0) retired.push(owned)
                }
            } catch (error) {}
            if (retired.length) state.retiredMorphs = retired
        }
        var holes = tag.getList('holes', 10)
        for (var i = 0; i < holes.size() && state.holes.length < maxHoles; i++) {
            var hole = holes.getCompound(i), c = readPoint(hole, 'center'), partId = partOf(String(hole.getString('part')), c)
            var part = partId && own(model.parts, partId), id = String(hole.getString('id')), r = readPoint(hole, 'radii')
            var strength = Number(hole.getDouble('strength'))
            if (!part || part.damageable === false || !/^h[1-9][0-9]{0,9}$/.test(id) || used[id] ||
                !point(c) || !point(r) || !r.every(function (n) { return n > 0 && n <= 6 }) || !(strength > 0 && strength <= 1)) continue
            used[id] = true
            state.nextId = Math.max(state.nextId, Number(id.slice(1)) + 1)
            var loaded = {id: id, part: partId, materials: part.materials, center: inside(c, part.restBounds, 0), radii: r,
                strength: strength, jagged: clamp(Number(hole.getDouble('jagged')) || 0, 0, 1),
                edgeWidth: clamp(Number(hole.getDouble('edgeWidth')) || 0, 0, 0.5), edgeRgb: Number(hole.getInt('edgeRgb')) & 0xffffff,
                seed: Number(hole.getInt('seed')), wear: clamp(Number(hole.getDouble('wear')) || 0, 0, part.maxDurability)}
            onSurface(part, loaded, readPoint(hole, 'normal'), Number(hole.getDouble('half')))
            state.holes.push(loaded)
        }
        var savedInjuries = tag.getList('injuries', 10), usedInjuries = Object.create(null)
        for (var j = 0; j < savedInjuries.size() && state.injuries.length < maxInjuries; j++) {
            var injury = savedInjuries.getCompound(j), injuryCenter = readPoint(injury, 'center')
            var injuryMaterial = String(injury.getString('material'))
            var injuryPartId = partOf(String(injury.getString('part')), injuryCenter)
            var injuryPart = injuryPartId && own(model.parts, injuryPartId), injuryId = String(injury.getString('id'))
            var injuryRadii = readPoint(injury, 'radii')
            var severity = Number(injury.getDouble('severity'))
            var injuryKind = String(injury.getString('kind'))
            if (!injuryPart || (injuryMaterial && own(model.woundSurfaces, injuryMaterial) !== injuryPartId) ||
                    !/^w[1-9][0-9]{0,9}$/.test(injuryId) || usedInjuries[injuryId] ||
                    !point(injuryCenter) || !point(injuryRadii) || !injuryRadii.every(function (n) { return n > 0 && n <= 6 }) ||
                    ['bruise','cut','burn','puncture'].indexOf(injuryKind) < 0 || !(severity > 0 && severity <= 1)) continue
            usedInjuries[injuryId] = true
            state.nextInjuryId = Math.max(state.nextInjuryId, Number(injuryId.slice(1)) + 1)
            state.injuries.push({id: injuryId, part: injuryPartId, center: inside(injuryCenter, model.restBounds, 0),
                radii: injuryRadii, kind: injuryKind, severity: severity,
                bandaged: injury.getBoolean('bandaged'), lastHealTick: Number(injury.getLong('lastHealTick')),
                coverage: clamp(Number(injury.getDouble('coverage')) || 0, 0, 1),
                cooledUntil: Number(injury.getLong('cooledUntil')) || 0,
                salvedUntil: Number(injury.getLong('salvedUntil')) || 0,
                // Its first full bandaging has been credited (injury_care.js reports WOUND_BANDAGED once per wound).
                careCredited: injury.getBoolean('careCredited'),
                // Saves before healing progress start from where they are (0% healed).
                peak: Math.max(severity, Number(injury.getDouble('peak')) || 0), material: injuryMaterial || undefined})
        }
        var savedBlood = tag.getList('bloodStains', 10), usedBlood = Object.create(null)
        for (var k = 0; k < savedBlood.size() && state.bloodStains.length < maxBloodStains; k++) {
            var stain = savedBlood.getCompound(k), stainCenter = readPoint(stain, 'center')
            var stainMaterial = String(stain.getString('material'))
            var stainPartId = partOf(String(stain.getString('part')), stainCenter)
            var stainId = String(stain.getString('id')), stainRadii = readPoint(stain, 'radii')
            var amount = Number(stain.getDouble('amount'))
            if (!stainPartId || !own(model.parts, stainPartId) ||
                    (stainMaterial && own(model.woundSurfaces, stainMaterial) !== stainPartId) ||
                    !/^b[1-9][0-9]{0,9}$/.test(stainId) || usedBlood[stainId] ||
                    !point(stainCenter) || !point(stainRadii) || !stainRadii.every(function (n) { return n > 0 && n <= 6 }) ||
                    !(amount > 0 && amount <= 1)) continue
            usedBlood[stainId] = true
            state.nextBloodId = Math.max(state.nextBloodId, Number(stainId.slice(1)) + 1)
            state.bloodStains.push({id: stainId, part: stainPartId, center: inside(stainCenter, model.restBounds, 0),
                radii: stainRadii, amount: amount, seed: Number(stain.getInt('seed')), material: stainMaterial || undefined})
        }
        var savedWraps = tag.getList('wraps', 10), usedWraps = Object.create(null)
        for (var wrapIndex = 0; wrapIndex < savedWraps.size() && state.wraps.length < maxWraps; wrapIndex++) {
            var wrapTag = savedWraps.getCompound(wrapIndex), wrapId = String(wrapTag.getString('id'))
            var wrapMaterial = String(wrapTag.getString('material'))
            var wrapPoints = readFlat(wrapTag, 'points'), wrapNormals = readFlat(wrapTag, 'normals')
            var wrapWidth = Number(wrapTag.getDouble('halfWidth'))
            if ((wrapMaterial && !own(model.woundSurfaces, wrapMaterial)) ||
                    !/^r[1-9][0-9]{0,9}$/.test(wrapId) || usedWraps[wrapId] || wrapPoints.length < 6 || wrapPoints.length > 96 ||
                    wrapPoints.length % 3 !== 0 || wrapNormals.length !== wrapPoints.length || !(wrapWidth > 0 && wrapWidth <= 1)) continue
            usedWraps[wrapId] = true
            state.nextWrapId = Math.max(state.nextWrapId, Number(wrapId.slice(1)) + 1)
            var coverList = wrapTag.getList('covers', 8), covers = []
            for (var coverIndex = 0; coverIndex < coverList.size(); coverIndex++) covers.push(String(coverList.getString(coverIndex)))
            state.wraps.push({id: wrapId, points: wrapPoints, normals: wrapNormals, halfWidth: wrapWidth, covers: covers,
                at: Number(wrapTag.getLong('at')), chain: String(wrapTag.getString('chain')) || wrapId, material: wrapMaterial || undefined})
        }
        var savedWrapStains = tag.getList('wrapStains', 10)
        for (var wrapStainIndex = 0; wrapStainIndex < savedWrapStains.size() && state.wrapStains.length < maxWrapStains; wrapStainIndex++) {
            var wrapStainTag = savedWrapStains.getCompound(wrapStainIndex), wrapStainId = String(wrapStainTag.getString('id'))
            var wrapStainMaterial = String(wrapStainTag.getString('material'))
            var wrapStainCenter = readPoint(wrapStainTag, 'center'), wrapStainRadius = Number(wrapStainTag.getDouble('radius'))
            var wrapStainAmount = Number(wrapStainTag.getDouble('amount'))
            if ((wrapStainMaterial && !own(model.woundSurfaces, wrapStainMaterial)) ||
                    !/^s[1-9][0-9]{0,9}$/.test(wrapStainId) || !point(wrapStainCenter) || !(wrapStainRadius > 0 && wrapStainRadius <= 2) ||
                    !(wrapStainAmount > 0 && wrapStainAmount <= 1)) continue
            state.nextWrapStainId = Math.max(state.nextWrapStainId, Number(wrapStainId.slice(1)) + 1)
            state.wrapStains.push({id: wrapStainId, center: wrapStainCenter, radius: wrapStainRadius, amount: wrapStainAmount,
                material: wrapStainMaterial || undefined})
        }
        coverWounds(model, state, gameTime(npc))
        state.stage = calculateStage(model, state)
        return state
    }
    function save(entry) {
        var data = entry.npc.getPersistentData(), old = data.getCompound(nbtKey), state = entry.state
        var tag = new Compound(), parts = new Compound(), holes = new ListTag(), injuries = new ListTag(), wraps = new ListTag()
        var bloodStains = new ListTag(), owned = new ListTag(), ownedMaterials = new ListTag()
        tag.putInt('version', 2)
        tag.putString('model', state.model)
        tag.putInt('stage', state.stage)
        tag.putInt('nextId', state.nextId)
        tag.putInt('nextInjuryId', state.nextInjuryId)
        tag.putInt('nextBloodId', state.nextBloodId)
        Object.keys(state.parts).forEach(function (id) {
            var row = state.parts[id], part = new Compound()
            part.putDouble('durability', row.durability)
            part.putBoolean('hiddenByDamage', row.hiddenByDamage)
            if (row.erosion) part.putString('erosion', JSON.stringify(row.erosion))
            if (entry.config.parts[id].stageMorphs) {
                part.putInt('stage', row.stage || 0)
                part.putInt('forced', row.forced || 0)
                part.putBoolean('forceLock', !!row.forceLock)
                part.putDouble('forcedAt', finite(row.forcedAt) ? row.forcedAt : row.durability)
            }
            parts.put(id, part)
        })
        state.holes.forEach(function (hole) {
            var row = new Compound(), materials = new ListTag()
            row.putString('id', hole.id)
            row.putString('part', hole.part)
            hole.materials.forEach(function (name) { materials.add(StringTag.valueOf(name)) })
            row.put('materials', materials)
            putPoint(row, 'center', hole.center)
            putPoint(row, 'radii', hole.radii)
            ;['strength', 'jagged', 'edgeWidth', 'wear'].forEach(function (key) { row.putDouble(key, hole[key]) })
            if (hole.normal) { putPoint(row, 'normal', hole.normal); row.putDouble('half', hole.half) }
            row.putInt('edgeRgb', hole.edgeRgb)
            row.putInt('seed', hole.seed)
            holes.add(row)
        })
        state.injuries.forEach(function (injury) {
            var row = new Compound()
            row.putString('id', injury.id)
            row.putString('part', injury.part)
            if (injury.material) row.putString('material', injury.material)
            putPoint(row, 'center', injury.center)
            putPoint(row, 'radii', injury.radii)
            row.putString('kind', injury.kind)
            row.putDouble('severity', injury.severity)
            row.putBoolean('bandaged', injury.bandaged)
            row.putLong('lastHealTick', injury.lastHealTick)
            row.putDouble('coverage', injury.coverage || 0)
            row.putDouble('peak', injury.peak || injury.severity)
            if (injury.cooledUntil) row.putLong('cooledUntil', injury.cooledUntil)
            if (injury.salvedUntil) row.putLong('salvedUntil', injury.salvedUntil)
            if (injury.careCredited) row.putBoolean('careCredited', true)
            injuries.add(row)
        })
        state.bloodStains.forEach(function (stain) {
            var row = new Compound()
            row.putString('id', stain.id)
            row.putString('part', stain.part)
            if (stain.material) row.putString('material', stain.material)
            putPoint(row, 'center', stain.center)
            putPoint(row, 'radii', stain.radii)
            row.putDouble('amount', stain.amount)
            row.putInt('seed', stain.seed)
            bloodStains.add(row)
        })
        ownedMorphs(entry, state).forEach(function (name) { owned.add(StringTag.valueOf(name)) })
        ownedHiddenMaterials(entry, state).forEach(function (name) { ownedMaterials.add(StringTag.valueOf(name)) })
        tag.put('parts', parts)
        tag.put('holes', holes)
        tag.put('injuries', injuries)
        tag.put('bloodStains', bloodStains)
        state.wraps.forEach(function (wrap) {
            var row = new Compound()
            row.putString('id', wrap.id)
            if (wrap.material) row.putString('material', wrap.material)
            putPoint(row, 'points', wrap.points)
            putPoint(row, 'normals', wrap.normals)
            row.putDouble('halfWidth', wrap.halfWidth)
            var covers = new ListTag()
            wrap.covers.forEach(function (id) { covers.add(StringTag.valueOf(id)) })
            row.put('covers', covers)
            row.putLong('at', wrap.at)
            row.putString('chain', wrap.chain || wrap.id)
            wraps.add(row)
        })
        tag.put('wraps', wraps)
        var wrapStains = new ListTag()
        ;(state.wrapStains || []).forEach(function (stain) {
            var row = new Compound()
            row.putString('id', stain.id)
            if (stain.material) row.putString('material', stain.material)
            putPoint(row, 'center', stain.center)
            row.putDouble('radius', stain.radius)
            row.putDouble('amount', stain.amount)
            wrapStains.add(row)
        })
        tag.put('wrapStains', wrapStains)
        tag.put('ownedMorphs', owned)
        tag.put('ownedHiddenMaterials', ownedMaterials)
        var archive = old.getCompound('archive').copy(), previous = String(old.getString('model'))
        if (previous !== state.model && own(cfg.models, previous)) {
            var record = old.copy()
            record.remove('archive')
            archive.put(previous, record)
        }
        archive.remove(state.model)
        if (!archive.isEmpty()) tag.put('archive', archive)
        data.put(nbtKey, tag)
    }

    function ownedMorphs(entry, state) {
        var result = []
        Object.keys(state.parts).forEach(function (id) {
            if (state.parts[id].hiddenByDamage && entry.config.parts[id].hideMorph) result.push(entry.config.parts[id].hideMorph)
        })
        if (entry.config.partStages) {
            Object.keys(state.parts).forEach(function (id) {
                var part = entry.config.parts[id], stage = state.parts[id].stage
                if (part.stageMorphs && stage > 0) result.push(part.stageMorphs[stage - 1])
            })
        } else if (state.stage) result.push(entry.config.damageStageMorphs[state.stage - 1])
        return result
    }
    function ownedHiddenMaterials(entry, state) {
        var result = [], seen = Object.create(null)
        if (!supportsMorphApi('getHiddenMaterials') && !supportsMorphApi('setMaterialsHidden')) return result
        Object.keys(state.parts).forEach(function (id) {
            var part = entry.config.parts[id]
            if (!state.parts[id].hiddenByDamage || part.hideMaterials !== true) return
            part.materials.forEach(function (material) {
                if (seen[material]) return
                seen[material] = true
                result.push(material)
            })
        })
        return result
    }
    function canDestroy(part) { return !!(part && (part.hideMorph || part.hideMaterials === true)) }
    function canHidePart(part) {
        return !!(part && (part.hideMorph || part.hideMaterials === true && supportsMorphApi('setMaterialsHidden')))
    }
    function weight(weights, name) { return name ? Number(weights.get(name)) || 0 : 0 }
    function damageWeights(entry) {
        return entry.verifying ? new HashMap() : Morphs.getMorphWeights(entry.npc, entry.model)
    }
    function supportsMorphApi(name) {
        var supported = own(optionalMorphApi, name)
        if (supported !== null) return supported
        try { supported = typeof Morphs[name] === 'function' }
        catch (missingMethod) { supported = false }
        optionalMorphApi[name] = supported
        return supported
    }
    function damageHiddenMaterials(entry) {
        if (entry.verifying) return new HashSet()
        if (!supportsMorphApi('getHiddenMaterials')) return null
        try { return Morphs.getHiddenMaterials(entry.npc, entry.model) }
        catch (error) {
            optionalMorphApi.getHiddenMaterials = false
            console.warn('[battle_damage] MmdSkin getHiddenMaterials failed, using morph-only hide state: ' + error)
            return null
        }
    }
    function hasHiddenMaterial(hiddenMats, material) {
        return !!hiddenMats && (typeof hiddenMats.contains === 'function' ? hiddenMats.contains(material) :
            typeof hiddenMats.has === 'function' ? hiddenMats.has(material) : false)
    }
    function hidden(entry, state, id, weights, hiddenMats) {
        var part = entry.config.parts[id]
        if (hiddenMats === undefined) hiddenMats = damageHiddenMaterials(entry)
        if (state.parts[id].hiddenByDamage) {
            if (part.hideMorph) return true
            if (part.hideMaterials !== true) return false
            if (hiddenMats !== null) return part.materials.every(function (mat) { return hasHiddenMaterial(hiddenMats, mat) })
            return supportsMorphApi('setMaterialsHidden')
        }
        if (part.hideMorph && weight(weights, part.hideMorph) >= 0.999) return true
        if (part.hideMaterials === true && hiddenMats)
            return part.materials.every(function (mat) { return hasHiddenMaterial(hiddenMats, mat) })
        return false
    }
    function viewers(npc) { return global.restBattleDamageViewers ? global.restBattleDamageViewers(npc) : [] }
    function snapshot(entry) {
        if (!entry.state) return null
        var state = entry.state, model = entry.config, parts = {}, hiddenParts = []
        var weights = damageWeights(entry), hiddenMats = damageHiddenMaterials(entry)
        Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id], row = state.parts[id], isHidden = hidden(entry, state, id, weights, hiddenMats)
            parts[id] = {label: part.label, layer: part.layer, durability: row.durability, maxDurability: part.maxDurability,
                hiddenByDamage: row.hiddenByDamage, hidden: isHidden, fallbackCenter: part.fallbackCenter}
            if (!isHidden && row.erosion && erosionRule(entry.model,id)) {
                var fire = entry.burning && entry.burning[id]
                parts[id].erosion = {id:row.erosion.id,progress:row.erosion.progress,
                    active:fire ? fire.mask : 0, rate:fire ? fire.rate : 0}
            }
            if (part.stageMorphs) {
                parts[id].stage = row.stage || 0
                parts[id].forced = row.forced || 0
                parts[id].forceLock = !!row.forceLock
            }
            if (isHidden) hiddenParts.push(id)
        })
        return {version: 2, model: entry.model, parts: parts, stage: state.stage, hiddenParts: hiddenParts,
            holes: state.holes.filter(function (hole) { return !parts[hole.part].hidden }),
            fires: burningHoles(entry, state),
            fills: fills(entry, state, hiddenParts),
            injuries: state.injuries,
            bloodStains: state.bloodStains,
            ownedMorphs: ownedMorphs(entry, state), ownedHiddenMaterials: ownedHiddenMaterials(entry, state)}
    }
    function immutable(value) {
        if (value && typeof value === 'object') { Object.keys(value).forEach(function (key) { immutable(value[key]) }); Object.freeze(value) }
        return value
    }
    function readOnly(value) { return immutable(JSON.parse(JSON.stringify(value))) }
    function compactInjury(injury) {
        var r = function (v) { return Math.round(v * 1000) / 1000 }
        var out = {id: injury.id, kind: injury.kind, center: injury.center.map(r), radii: injury.radii.map(r), bandaged: !!injury.bandaged,
            coverage: Math.round((injury.coverage || 0) * 100) / 100, heal: healProgress(injury)}
        // Game time a cold compress keeps it cool until (the client shows how long is left).
        if (injury.material) out.material = injury.material
        if (injury.cooledUntil) out.cooledUntil = injury.cooledUntil
        if (injury.salvedUntil) out.salvedUntil = injury.salvedUntil
        return out
    }
    function sync(entry, recipients, resetCutouts, view, fragments, impactId) {
        var target = entry.npc, now = tick(target)
        if (!recipients) { recipients = viewers(target); entry.lastSync = now }
        if (!recipients.length) return
        var state = view === undefined ? snapshot(entry) : view
        if (state) state = Object.assign({},state)
        var holes = state ? state.holes : []
        if (state) state.holes = holes.map(packHole)
        if (state) state.fills = state.fills.map(packHole)
        // Clients only outline open wounds (bandage tool): they get id, kind, shape and whether it is bandaged,
        // rounded. Blood draws on the canvas, so stains stay server-side. At the wound cap the full rows came near
        // the client's 64 KB read limit.
        if (state) state.injuries = state.injuries.map(compactInjury)
        if (state) state.bloodStains = []
        var packet = {entityId: Number(target.getId()), targetUuid: String(target.uuid), dimension: dimension(target),
            model: entry.model, tick: now, holeFormat: 3, state: state}
        if (erosionRules(entry.model)) packet.clock = gameTime(target)
        if (resetCutouts === true) packet.resetCutouts = true
        if (impactId) packet.impactId = impactId
        var json = JSON.stringify(packet), size = utf8Length(json)
        if (size > wireBudget && state) {
            // Over the NBT string limit: send the newest holes that fit. Rows are about equal in size.
            var keep = Math.max(0, Math.floor(holes.length * wireBudget / size) - 1)
            while (keep > 0) {
                state.holes = holes.slice(holes.length - keep).map(packHole)
                json = JSON.stringify(packet)
                if (utf8Length(json) <= wireBudget) break
                keep = Math.floor(keep * 0.9)
            }
            if (keep <= 0) { state.holes = []; json = JSON.stringify(packet) }
            if (!wireWarned) {
                wireWarned = true
                console.warn('[battle_damage] sync of ' + holes.length + ' holes exceeds ' + wireBudget +
                    ' bytes; sending the newest ' + state.holes.length)
            }
        }
        if (fragments) {
            packet.fragments = fragments
            var withFragments = JSON.stringify(packet)
            if (utf8Length(withFragments) <= wireBudget) json = withFragments
        }
        recipients.forEach(function (player) { player.sendData(channel + 'sync', {json: json}) })
    }
    function syncAfterWear(entry, player) {
        var recipients = viewers(entry.npc).slice()
        if (player && recipients.indexOf(player) < 0) recipients.push(player)
        sync(entry, recipients, true)
    }
    function refresh(npc) {
        if (!(npc instanceof Living) || npc.isRemoved() || npc.level.isClientSide()) return null
        var id = String(npc.uuid), name = boundModel(npc), entry = entries[id], dim = dimension(npc)
        if (!entry || entry.npc !== npc) {
            if (!name) return null
            entry = {npc: npc, model: null, generation: 0, lastSync: -Infinity}
            entries[id] = entry
        }
        if (entry.model !== name || entry.dimension !== dim) {
            entry.generation++
            entry.burning = null
            entry.dimension = dim
            entry.model = name
            entry.config = name ? cfg.models[name] : null
            entry.state = name ? load(npc, name) : null
            if (entry.state) {
                var root = npc.getPersistentData().getCompound(nbtKey)
                var savedTag = String(root.getString('model')) === name ? root : root.getCompound('archive').getCompound(name)
                var hadSaved = String(savedTag.getString('model')) === name && Number(savedTag.getInt('version')) >= 1
                var migrated = hadSaved && Number(savedTag.getInt('version')) !== 2
                var healed = healWounds(entry.state, gameTime(npc))
                restoreMorphs(entry)
                if (migrated || (hadSaved && healed)) save(entry)
            }
            sync(entry)
            syncDecals(entry)
        }
        return entry
    }
    function active(npc) {
        var entry = refresh(npc)
        return entry && entry.state ? entry : null
    }
    // Decals one entity may submit (MmdSkin keeps the newest 4096); wounds times wound materials.
    var decalLimit = 4096
    var bruiseRgb = finite(woundCfg.bruiseRgb) ? Number(woundCfg.bruiseRgb) & 0xffffff : 0x5a3f6a
    // Smallest decal [rx, ry] per wound kind. The skin canvas has about 32-39 texels per PMX unit, and the cut
    // shader draws its line at 3-9% of ry, so a slash-sized ry (~0.1) gave a sub-texel line and a puncture core of
    // ~0.07 vanished. Stored wounds keep their size; only what is drawn grows.
    var decalMin = woundCfg.decalMinRadii && typeof woundCfg.decalMinRadii === 'object' ? woundCfg.decalMinRadii :
        {cut: [0.45, 0.9], puncture: [0.28, 0.28]}
    function woundMaterials(model, row) { return row.material ? [row.material] : model.woundMaterials }
    function woundSurface(model, material) {
        var part = own(model.parts, own(model.woundSurfaces, material))
        return part && part.surface ? part : material ? null : model.skinSurface
    }
    function syncDecals(entry) {
        if (!entry || !entry.state) return
        var rows = [], kept = [], used = 0, decals = []
        entry.state.injuries.forEach(function (injury) {
            var materials = woundMaterials(entry.config, injury)
            if (materials.length) rows.push({injury:injury,materials:materials})
        })
        // Every wound (maxInjuries bounds them), oldest first so newer wounds paint on top.
        for (var i = 0; i < rows.length && used + rows[i].materials.length <= decalLimit; i++) {
            used += rows[i].materials.length
            kept.push(rows[i])
        }
        kept.forEach(function (row) {
            var injury = row.injury
            // A bandaged wound is still drawn: its wrap lies on top of it (below), so an uncovered end still shows.
            var style = injury.kind === 'cut' ? Canvas.DECAL_CUT : injury.kind === 'bruise' ? Canvas.DECAL_BRUISE :
                injury.kind === 'burn' ? Canvas.DECAL_BURN : Canvas.DECAL_PUNCTURE
            // Only the bruise shader tints by rgb; the others draw their own palette.
            var rgb = injury.kind === 'bruise' ? bruiseRgb : 0x9e1824
            var drawn = decalRadii(injury), rx = drawn[0], ry = drawn[1], normal = woundNormal(entry.config, injury)
            row.materials.forEach(function (material) {
                var decal = {material:material,style:style,x:injury.center[0],y:injury.center[1],z:injury.center[2],
                    rx:rx,ry:ry,rz:injury.radii[2],rgb:rgb,
                    opacity:Math.min(0.9,0.28+injury.severity*0.62),jagged:0.45,
                    seed:(Number(injury.id.slice(1))*13)|0}
                // On the skin's own surface frame, so a wound keeps its shape on a side-facing arm or flank.
                if (normal) decal.normal = normal
                decals.push(decal)
            })
        })
        // Wraps sit on top of the wounds on the same surface.
        entry.state.wraps.forEach(function (wrap) {
            woundMaterials(entry.config, wrap).forEach(function (material) {
                if (used >= decalLimit) return
                decals.push(global.restSkinPath.bandageStrip(bandageCfg, material, wrap, wrap.halfWidth, Number(wrap.id.slice(1)), 1))
                used++
            })
        })
        // Blood soaked into the wraps, on top of them (a mottled blotch tinted like blood).
        ;(entry.state.wrapStains || []).forEach(function (stain) {
            var normal = woundNormal(entry.config, stain), serial = Number(stain.id.slice(1))
            woundMaterials(entry.config, stain).forEach(function (material) {
                if (used >= decalLimit) return
                var decal = {material: material, style: Canvas.DECAL_BRUISE, x: stain.center[0], y: stain.center[1], z: stain.center[2],
                    rx: stain.radius, ry: stain.radius * 1.25, rz: 0.45, rgb: wrapStainRgb, opacity: clamp(0.35 + 0.55 * stain.amount, 0, 0.92),
                    jagged: 0.7, seed: wrapStainSeed(serial)}
                if (normal) decal.normal = normal
                decals.push(decal)
                used++
            })
        })
        Canvas.setDecalsJson(entry.npc,entry.model,JSON.stringify(decals))
    }
    // Seeds of wrap stains count down from the top of MmdSkin's 19-bit seed range, away from the wound seeds (id * 13)
    // the bandage outline selects by.
    function wrapStainSeed(serial) { return 524287 - (serial % 100000) }
    // The skin normal under a wound (the nearest skin sample's), or null without skin samples. Wounds do not move,
    // so it is looked up once per centre.
    var woundNormals = Object.create(null)
    function woundNormal(model, injury) {
        var surface = woundSurface(model, injury.material)
        if (!surface || !point(injury.center)) return null
        var key = model.pmx + '|' + (injury.material || '') + '|' + injury.center.join(',')
        if (!(key in woundNormals)) woundNormals[key] = nearestSample(surface, injury.center).normal
        return woundNormals[key]
    }
    function decalRadii(injury) {
        var least = own(decalMin, injury.kind), rx = injury.radii[0], ry = injury.radii[1]
        if (Array.isArray(least) && finite(least[0]) && finite(least[1])) { rx = Math.max(rx, least[0]); ry = Math.max(ry, least[1]) }
        return [rx, ry]
    }
    // Where the blood comes from, matching the decal: a cut's line (surface_canvas_stamp DECAL_CUT rotates by
    // fract(seed * 0.173) and runs along its x radius), a puncture's centre.
    function bleedShape(model, injury) {
        var r = decalRadii(injury), c = injury.center, seed = (Number(injury.id.slice(1)) * 13) | 0
        if (injury.kind !== 'cut') return {kind: injury.kind, a: c.slice(), b: c.slice(), size: Math.max(r[0], r[1]), seed: seed}
        var angle = global.restSkinPath.cutAngle(seed)
        var dx = r[0] * Math.cos(angle) * 0.8, dy = -r[1] * Math.sin(angle) * 0.8
        // In the wound's surface frame when it has one (as the decal is drawn), else in the rest xy plane.
        var frame = global.restSkinPath.decalFrame(woundNormal(model, injury))
        var off = [0, 1, 2].map(function (a) { return frame.t[a] * dx + frame.b[a] * dy })
        return {kind: 'cut', a: [c[0] - off[0], c[1] - off[1], c[2] - off[2]], b: [c[0] + off[0], c[1] + off[1], c[2] + off[2]],
            size: r[1], seed: seed}
    }
    // Blood seeps from the wound over wounds.bleed.intervalTicks x 5: the wound's line or point darkens and widens
    // over three stamps, while one or two trickles run down from it over four. Each stamp is one canvas stroke, so a
    // wound costs about 7-11 strokes, never per-tick work. Rest-space down (-y) is down.
    var bleedCfg = woundCfg.bleed && typeof woundCfg.bleed === 'object' ? woundCfg.bleed : {}
    var bleedInterval = finite(bleedCfg.intervalTicks) ? clamp(Number(bleedCfg.intervalTicks), 1, 40) : 10
    var bleedSteps = 5, softBrush = finite(Canvas.BRUSH_SOFT) ? Canvas.BRUSH_SOFT : 0
    function startBleed(entry, stain, shape) {
        var list = entry.bleeding || (entry.bleeding = [])
        if (list.length >= 16) list.shift()
        var seed = shape.seed >>> 0, random = function () { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
        var scale = clamp(stain.amount / 0.45, 0.6, 1.5), length2 = distance2(shape.a, shape.b)
        var count = shape.kind === 'cut' && length2 > 0.64 ? 2 : 1, trickles = []
        for (var i = 0; i < count; i++) {
            var at = count === 1 ? 0.35 + 0.3 * random() : (i + 0.5) / count * 0.8 + 0.1 + (random() - 0.5) * 0.1
            var from = lerp(shape.a, shape.b, at)
            from[1] -= shape.kind === 'cut' ? 0.05 : shape.size * 0.25
            trickles.push({from: from, end: from.slice(), drift: (random() - 0.5) * 0.14,
                length: (0.3 + 0.4 * random()) * (0.7 + 0.5 * scale)})
        }
        var record = {stain: stain.id, material: stain.material, shape: shape, scale: scale, start: gameTime(entry.npc), step: 0, trickles: trickles}
        list.push(record)
        bleedStep(entry, record, 0)
        record.step = 1
    }
    function bleedStep(entry, record, k) {
        var materials = woundMaterials(entry.config, record)
        var shape = record.shape, strokes = []
        if (k < 3) {
            var radius = shape.kind === 'cut' ? [0.05, 0.075, 0.1][k] : clamp(shape.size * [0.35, 0.55, 0.75][k], 0.07, 0.3)
            strokes.push([shape.a, shape.b, radius, 0.32 * record.scale])
        }
        if (k >= 1) record.trickles.forEach(function (trickle) {
            var f = k / (bleedSteps - 1), end = [trickle.from[0] + trickle.drift * f, trickle.from[1] - trickle.length * f, trickle.from[2]]
            strokes.push([trickle.end, end, k === bleedSteps - 1 ? 0.075 : 0.06, 0.42 * record.scale])
            trickle.end = end
        })
        strokes.forEach(function (s) {
            materials.forEach(function (material) {
                if (!material) return
                Canvas.stampMask(entry.npc, entry.model, material, Canvas.CHANNEL_BLOOD, softBrush,
                    s[0][0], s[0][1], s[0][2], s[1][0], s[1][1], s[1][2], s[2], clamp(s[3], 0.05, 1), shape.seed + k)
            })
        })
    }
    function advanceBleeding(entry, now) {
        if (!entry.bleeding || !entry.bleeding.length) return
        entry.bleeding = entry.bleeding.filter(function (record) {
            if (!entry.state.bloodStains.some(function (stain) { return stain.id === record.stain })) return false
            var due = Math.min(bleedSteps, Math.floor((now - record.start) / bleedInterval) + 1)
            while (record.step < due) { bleedStep(entry, record, record.step); record.step++ }
            return record.step < bleedSteps
        })
    }
    function stampBlood(entry, stain) {
        var materials = woundMaterials(entry.config, stain)
        materials.forEach(function (material) {
            if (!material) return
            Canvas.stampMask(entry.npc,entry.model,material,Canvas.CHANNEL_BLOOD,Canvas.BRUSH_DRIP,
                stain.center[0],stain.center[1],stain.center[2],stain.center[0],stain.center[1],stain.center[2],
                Math.max(stain.radii[0],stain.radii[1]),stain.amount,stain.seed)
        })
    }

    function restoreMorphs(entry) {
        var state = entry.state, model = entry.config, updates = new HashMap()
        var weights = Morphs.getMorphWeights(entry.npc, entry.model)
        var materialUpdates = new HashMap(), hiddenMats = damageHiddenMaterials(entry)
        Object.keys(model.parts).forEach(function (id) {
            var morph = model.parts[id].hideMorph
            if (state.parts[id].hiddenByDamage && morph && !weights.containsKey(morph)) updates.put(morph, Float.valueOf('1'))
            if (state.parts[id].hiddenByDamage && model.parts[id].hideMaterials === true &&
                    supportsMorphApi('setMaterialsHidden')) model.parts[id].materials.forEach(function (material) {
                if (!hasHiddenMaterial(hiddenMats, material)) materialUpdates.put(material, JBoolean.TRUE)
            })
        })
        if (model.partStages) {
            ;(state.retiredMorphs || []).forEach(function (name) { if (weight(weights, name) !== 0) updates.put(name, Float.valueOf('0')) })
            delete state.retiredMorphs
            // Stage morphs are this script's alone: at stage 0 they are all off too (a model whose saved state was
            // lost, e.g. its folder renamed, otherwise kept its old damage morphs with no way back).
            Object.keys(model.parts).forEach(function (id) {
                var part = model.parts[id], stage = state.parts[id].stage || 0
                if (part.stageMorphs) part.stageMorphs.forEach(function (name, i) {
                    var expected = stage === i + 1 ? 1 : 0
                    if (weight(weights, name) !== expected) updates.put(name, Float.valueOf(String(expected)))
                })
            })
        } else (model.damageStageMorphs || []).forEach(function (name, i) {
            var expected = (state.stage || 0) === i + 1 ? 1 : 0
            if (weight(weights, name) !== expected) updates.put(name, Float.valueOf(String(expected)))
        })
        if (!updates.isEmpty()) Morphs.setMorphWeights(entry.npc, entry.model, updates)
        if (!materialUpdates.isEmpty() && supportsMorphApi('setMaterialsHidden')) {
            try { Morphs.setMaterialsHidden(entry.npc, entry.model, materialUpdates) }
            catch (error) {
                optionalMorphApi.setMaterialsHidden = false
                console.warn('[battle_damage] MmdSkin setMaterialsHidden failed, material-hide restore skipped: ' + error)
            }
        }
    }

    function inside(p, bounds, margin) {
        return p.map(function (v, i) { return clamp(v, bounds.min[i] - margin, bounds.max[i] + margin) })
    }
    function partSections(part) {
        return part.fallbackSections || [part.restBounds.min.concat(part.restBounds.max)]
    }
    function surfaceSample(part, index) {
        var s = part.surface, k = index * 7
        return {rest: [s[k], s[k + 1], s[k + 2]], normal: [s[k + 3], s[k + 4], s[k + 5]], half: s[k + 6]}
    }
    // Nearest real cloth sample. With an attacker side, cloth facing away from it counts as 0.6 farther, so a
    // hit from the front lands on the front wall, not on the lining behind it.
    function nearestSample(part, rest, side) {
        var s = part.surface, best = 0, least = Infinity
        for (var k = 0; k < s.length; k += 7) {
            var dx = s[k] - rest[0], dy = s[k + 1] - rest[1], dz = s[k + 2] - rest[2], d = dx * dx + dy * dy + dz * dz
            if (side && s[k + 3] * side[0] + s[k + 4] * side[1] + s[k + 5] * side[2] < 0) d += 0.36
            if (d < least) { least = d; best = k / 7 }
        }
        var hit = surfaceSample(part, best)
        hit.index = best
        hit.distance2 = distance2(hit.rest, rest)
        return hit
    }
    // A point near a sample keeps its place but moves onto that sample's tangent plane; a farther one takes the
    // sample itself. Either way the hole's slab is centred on the cloth.
    function placeOn(cloth, rest) {
        if (cloth.distance2 > surfaceSpacing * surfaceSpacing) return cloth.rest.slice()
        var n = cloth.normal, off = (rest[0] - cloth.rest[0]) * n[0] + (rest[1] - cloth.rest[1]) * n[1] + (rest[2] - cloth.rest[2]) * n[2]
        return [rest[0] - n[0] * off, rest[1] - n[1] * off, rest[2] - n[2] * off]
    }
    function unitNormal(n) {
        if (!point(n)) return null
        var length = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2])
        return length > 0.5 && length < 1.5 ? n.map(function (v) { return v / length }) : null
    }
    // Gives a hole its cloth plane: a valid saved normal is kept, otherwise (older saves and items) the center
    // moves onto the nearest real cloth and takes its normal. Parts without samples cut whole ellipsoids.
    function onSurface(part, hole, normal, half) {
        delete hole.normal
        delete hole.half
        if (!part.surface) return hole
        normal = unitNormal(normal)
        if (normal && finite(half) && half > 0 && half <= 2) { hole.normal = normal; hole.half = half; return hole }
        var hit = nearestSample(part, hole.center)
        hole.center = placeOn(hit, hole.center)
        hole.normal = hit.normal
        hole.half = hit.half
        return hole
    }
    // First real cloth sample within half a sample spacing plus 0.15 of the segment, as a ray through the cloud.
    function raySurface(part, start, end) {
        var s = part.surface, d = [end[0] - start[0], end[1] - start[1], end[2] - start[2]]
        var length2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], width = surfaceSpacing * 0.5 + 0.15, best = null
        if (!(length2 > 1e-9)) return null
        for (var k = 0; k < s.length; k += 7) {
            var px = s[k] - start[0], py = s[k + 1] - start[1], pz = s[k + 2] - start[2]
            var t = clamp((px * d[0] + py * d[1] + pz * d[2]) / length2, 0, 1)
            var ex = px - d[0] * t, ey = py - d[1] * t, ez = pz - d[2] * t
            if (ex * ex + ey * ey + ez * ez < width * width && (!best || t < best.t)) best = {t: t, index: k / 7}
        }
        if (!best) return null
        var hit = surfaceSample(part, best.index)
        hit.t = best.t
        return hit
    }
    // Where a hit on the clothes wounds the body: the first skin behind it along the shot (through the hollow of a
    // flared skirt, up to wounds.shotReach), then skin right beside it (wounds.skinSnapReach). Without a shot
    // direction (developer hits), the nearest skin within maxSkinDistance. Nothing reachable, no wound.
    function skinSite(model, rest, side) {
        var skin = model.skinSurface
        var reach = finite(woundCfg.maxSkinDistance) ? Math.max(0, Number(woundCfg.maxSkinDistance)) : 1.8
        var length = point(side) ? Math.sqrt(distance2(side, [0, 0, 0])) : 0
        if (length > 1e-6) {
            var u = side.map(function (v) { return v / length })
            var shot = finite(woundCfg.shotReach) ? Math.max(0, Number(woundCfg.shotReach)) : 8
            var through = raySurface(skin, rest.map(function (v, i) { return v + u[i] * 0.5 }),
                rest.map(function (v, i) { return v - u[i] * shot }))
            if (through) return through.rest
            reach = finite(woundCfg.skinSnapReach) ? Math.max(0, Number(woundCfg.skinSnapReach)) : 0.45
        }
        var near = nearestSample(skin, rest, length > 1e-6 ? side : null)
        return near.distance2 <= reach * reach ? near.rest : null
    }
    function nearestSurface(part, rest, side) {
        if (part.surface) return nearestSample(part, rest, side)
        var best = null
        partSections(part).forEach(function (b) {
            var p = rest.map(function (v, i) { return clamp(v, b[i], b[i + 3]) })
            // Inside a slab, choose a horizontal exterior face. Slab seams aren't cloth edges.
            if (distance2(p, rest) === 0 || side) {
                var axis = side ? (Math.abs(side[0]) > Math.abs(side[2]) ? 0 : 2) : 0
                if (!side && Math.min(p[2] - b[2], b[5] - p[2]) < Math.min(p[0] - b[0], b[3] - p[0])) axis = 2
                p[axis] = (side ? side[axis] < 0 : p[axis] - b[axis] < b[axis + 3] - p[axis]) ? b[axis] : b[axis + 3]
            }
            var d = distance2(rest, p)
            if (!best || d < best.distance2) best = {rest: p, distance2: d}
        })
        return best
    }
    function radicalInverse(index, base) {
        var result = 0, fraction = 1 / base, value = Math.max(1, Math.floor(index))
        while (value > 0) {
            result += value % base * fraction
            value = Math.floor(value / base)
            fraction /= base
        }
        return result
    }
    function sampledSurface(part, index) {
        var sequence = Math.max(1, index)
        if (part.surface) return surfaceSample(part, Math.min(part.surface.length / 7 - 1,
            Math.floor(radicalInverse(sequence, 2) * part.surface.length / 7))).rest
        var sections = partSections(part)
        var section = sections[Math.floor(radicalInverse(sequence, 5) * sections.length)]
        var x = section[0] + (0.15 + 0.7 * radicalInverse(sequence, 2)) * (section[3] - section[0])
        var y = section[1] + (0.15 + 0.7 * radicalInverse(sequence, 3)) * (section[4] - section[1])
        var z = (section[2] + section[5]) * 0.5
        return nearestSurface(part, [x, y, z], [0, 0, 1]).rest
    }
    function spreadPoints(part, count, seed, existing) {
        var result = [], blocked = existing.slice(), spacing = finite(cfg.scatterSpacing) ? cfg.scatterSpacing : 0.85
        var attempts = Math.max(64, count * 48)
        for (var i = 0; i < attempts && result.length < count; i++) {
            var candidate = sampledSurface(part, seed + i), separated = true
            for (var j = 0; j < blocked.length; j++) {
                if (distance2(candidate, blocked[j]) < spacing * spacing) { separated = false; break }
            }
            if (separated) { result.push(candidate); blocked.push(candidate) }
        }
        while (result.length < count) result.push(sampledSurface(part, seed + attempts + result.length))
        return result
    }
    function burstPoints(part, center, count, side, seed) {
        var result = [{rest: center.slice(), radiusScale: 1}]
        for (var i = 1; i < count; i++) {
            var angle = (seed % 7) * 0.41 + (i - 1) * PI * 2 / Math.max(1, count - 1)
            var radius = 0.72 + 0.12 * (i % 2)
            var candidate = [center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius, center[2]]
            result.push({rest: nearestSurface(part, candidate, side).rest, radiusScale: 0.48})
        }
        return result
    }
    function slashPairPoints(part, center) {
        var bounds = part.restBounds, offset = center[1] + 0.42 <= bounds.max[1] ? 0.42 : -0.42
        var second = [center[0], center[1] + offset, center[2]]
        return [{rest: center.slice(), radiusScale: 1},
            {rest: inside(second, bounds, 0), radiusScale: 0.9}]
    }
    function injuryKind(style) {
        if (style.injuryKind) return style.injuryKind
        if (style.surfaceSlash) return 'cut'
        if (style === cfg.styles.fire || style === cfg.styles.explosion) return 'burn'
        if (style === cfg.styles.projectile || style === cfg.styles.arrow || style === cfg.styles.danmaku) return 'puncture'
        return 'bruise'
    }
    function addBloodStain(state, partId, center, radii, material) {
        var merge = Number(woundCfg.mergeRadius) || 0.42, nearest = null, least = Infinity
        state.bloodStains.forEach(function (stain) {
            if (stain.part !== partId || stain.material !== material) return
            var d = distance2(stain.center, center)
            if (d < merge * merge && d < least) { nearest = stain; least = d }
        })
        if (nearest) {
            nearest.amount = Math.min(1, nearest.amount + 0.18)
            nearest.radii = nearest.radii.map(function (r, i) { return Math.min(3, Math.max(r, radii[i] * 1.25)) })
            nearest.center = lerp(nearest.center, center, 0.18)
            return nearest
        }
        if (state.bloodStains.length >= maxBloodStains) state.bloodStains.shift()
        var serial = state.nextBloodId++
        var stainRadii = [Math.max(0.14, radii[0] * 1.15), Math.max(0.16, radii[1] * 1.45),
            Math.max(0.14, radii[2] * 1.15)]
        var stainCenter = center.slice()
        stainCenter[1] = center[1] - 0.10
        var stain = {id: 'b' + serial, part: partId, center: stainCenter, radii: stainRadii, amount: 0.45,
            seed: (serial * 1103515245) | 0}
        if (material) stain.material = material
        state.bloodStains.push(stain)
        return stain
    }
    function addInjury(state, partId, center, style, severity, radiusScale, now, material) {
        var kind = injuryKind(style), scale = (0.42 + 0.65 * severity) * radiusScale
        var radii = style.radii.map(function (r) { return clamp(r * scale, 0.07, 1.35) })
        radii[2] = Math.max(radii[2], Number(woundCfg.skinDepthRadius) || 0.7)
        var merge = Number(woundCfg.mergeRadius) || 0.42, nearest = null, least = Infinity
        state.injuries.forEach(function (injury) {
            // Only the same kind merges: a bruise beside a cut stays a bruise, and the cut stays a cut.
            if (injury.part !== partId || injury.kind !== kind || injury.material !== material) return
            var d = distance2(injury.center, center)
            if (d < merge * merge && d < least) { nearest = injury; least = d }
        })
        if (nearest) {
            nearest.severity = Math.min(1, nearest.severity + severity * 0.18)
            nearest.radii = nearest.radii.map(function (r, i) { return Math.min(2.5, Math.max(r, radii[i]) + radii[i] * 0.12) })
            nearest.kind = kind
            // Hurt again: healing restarts from here (coverWounds keeps peak at the worst severity).
            nearest.lastHealTick = now
            bleedFrom(state, nearest)
            damageWraps(state, nearest, center, severity)
            return nearest
        }
        if (state.injuries.length >= maxInjuries) state.injuries.shift()
        var serial = state.nextInjuryId++
        var injury = {id: 'w' + serial, part: partId, center: center.slice(), radii: radii, kind: kind,
            severity: clamp(0.25 + 0.72 * severity, 0.2, 0.98), bandaged: false, lastHealTick: now, coverage: 0}
        injury.peak = injury.severity
        if (material) injury.material = material
        state.injuries.push(injury)
        bleedFrom(state, injury)
        damageWraps(state, injury, center, severity)
        return injury
    }
    // A new wound where wraps lie damages them: cuts, punctures and burns (wounds.bandage.cutBy) part every wrap at the
    // hit, leaving a gap the size of the wound's narrow side, and a wound that bleeds soaks the wraps around it.
    var wrapCutBy = Array.isArray(bandageCfg.cutBy) ? bandageCfg.cutBy.map(String) : ['cut', 'puncture', 'burn']
    var maxWrapStains = Math.floor(clamp(Number(bandageCfg.maxStains) || 64, 1, 256))
    var wrapStainRgb = finite(bandageCfg.stainRgb) ? Number(bandageCfg.stainRgb) & 0xffffff : 0x7a1420
    function damageWraps(state, injury, at, severity) {
        if (!state.wraps || !state.wraps.length || !global.restSkinPath) return
        var r = decalRadii(injury), gap = clamp(Math.min(r[0], r[1]) * 0.6, 0.12, 0.8), paths = global.restSkinPath
        var reached = state.wraps.some(function (wrap) {
            return wrap.material === injury.material && paths.distanceTo(wrap.points, at) <= wrap.halfWidth + gap
        })
        if (!reached) return
        if (wrapCutBy.indexOf(injury.kind) >= 0) {
            var kept = []
            state.wraps.forEach(function (wrap) {
                if (wrap.material !== injury.material) { kept.push(wrap); return }
                var pieces = paths.cutBand(wrap.points, wrap.normals, at, gap)
                if (!pieces) { kept.push(wrap); return }
                pieces.forEach(function (piece) {
                    kept.push({id: 'r' + state.nextWrapId++, points: piece.points, normals: piece.normals, halfWidth: wrap.halfWidth,
                        covers: wrap.covers.slice(), at: wrap.at, chain: wrap.chain || wrap.id, material: wrap.material})
                })
            })
            while (kept.length > maxWraps) kept.shift()
            state.wraps = kept
        }
        if (bleedKinds.indexOf(injury.kind) >= 0) {
            if (!state.wrapStains) state.wrapStains = []
            if (state.wrapStains.length >= maxWrapStains) state.wrapStains.shift()
            if (!state.nextWrapStainId) state.nextWrapStainId = 1
            state.wrapStains.push({id: 's' + state.nextWrapStainId, center: at.slice(),
                radius: clamp(gap * 2.2, 0.25, 1.2), amount: clamp(0.4 + 0.6 * severity, 0.1, 1), material: injury.material})
            state.nextWrapStainId++
        }
    }
    // Cuts and punctures bleed; bruises and burns leave the skin unbroken (wounds.bleedKinds).
    var bleedKinds = Array.isArray(woundCfg.bleedKinds) ? woundCfg.bleedKinds : ['cut', 'puncture']
    function bleedFrom(state, injury) {
        if (bleedKinds.indexOf(injury.kind) < 0) return null
        var stain = addBloodStain(state, injury.part, injury.center, injury.radii, injury.material)
        // Transient: commit turns it into a seep animation along this wound's drawn shape, then drops it.
        stain.bleed = {injury: injury}
        return stain
    }
    function addHole(state, part, id, rest, style, severity, wear, separate, radiusScale, budget, visualSeed) {
        var sizing = null
        if (budget !== undefined) {
            var name = styleName(style)
            sizing = {area:budget,maxRadius:ripCap,minScale:finite(wearCfg.minHoleScale) ? wearCfg.minHoleScale : 0.6,
                maxScale:wearCfg.styleMaxScale && finite(own(wearCfg.styleMaxScale,name)) ? own(wearCfg.styleMaxScale,name) : 2.2}
            // A burn front is as large as the fire needs, up to ripMaxRadius, not one ember's size.
            if (burnContext) sizing.maxScale = burnCap / Math.max(style.radii[0], style.radii[1], style.radii[2])
        }
        var shape = global.restBattleDamageHoleShape(style,severity,radiusScale,sizing)
        if (!shape) return null
        // Burnt cloth is gone almost to the edge of the scorch: burns cut deep (high strength).
        if (burnContext) shape.strength = Math.max(shape.strength, finite(wearCfg && wearCfg.burnStrength) ? clamp(wearCfg.burnStrength, 0.1, 0.98) : 0.9)
        var radii = shape.radii, strength = shape.strength
        var cloth = null
        if (part.surface) {
            // Fallback points (skin hits, probe timeouts, burst fragments, the second slash) are box guesses:
            // put them on the real cloth, or make no hole when this garment is not there.
            cloth = nearestSample(part, rest)
            if (cloth.distance2 > snapReach * snapReach) return null
            rest = placeOn(cloth, rest)
            if (style.surfaceSlash && global.restBattleDamageOrientSlash)
                radii = shape.radii = global.restBattleDamageOrientSlash(radii, cloth.normal)
        }
        var nearest = null, least = Infinity
        if (!separate) state.holes.forEach(function (hole) {
            if (hole.part !== id) return
            // Opposite walls of a sleeve or skirt are separate cloth even when close.
            if (cloth && hole.normal && hole.normal[0] * cloth.normal[0] + hole.normal[1] * cloth.normal[1] +
                    hole.normal[2] * cloth.normal[2] < 0.5) return
            var d = distance2(hole.center, rest), reach = finite(cfg.mergeRadius) ? cfg.mergeRadius : 0.45
            if (d <= reach * reach && d < least) { nearest = hole; least = d }
        })
        if (nearest) {
            var before = holeArea(nearest.radii, nearest.strength)
            if (burnContext && budget !== undefined) {
                // A spreading burn widens about where it caught by the area this hit should open.
                growBurn(nearest, budget)
                nearest.wear = Math.min(part.maxDurability, nearest.wear + wear)
                markBurn(nearest)
                return {addedArea: Math.max(0, holeArea(nearest.radii, nearest.strength) - before), hole: nearest}
            }
            // Under the wear model a merge never shrinks a rip already widened past mergeMaxRadius.
            Object.assign(nearest,global.restBattleDamageMergedHole(nearest,rest,shape,mergeMaxRadius,budget !== undefined))
            if (part.surface) {
                var moved = nearestSample(part, nearest.center)
                nearest.center = placeOn(moved, nearest.center)
                nearest.normal = moved.normal
                nearest.half = moved.half
            }
            nearest.wear = Math.min(part.maxDurability, nearest.wear + wear)
            markBurn(nearest)
            return {addedArea: Math.max(0, holeArea(nearest.radii, nearest.strength) - before), hole: nearest}
        }
        if (state.holes.length >= maxHoles) state.holes.shift()
        var serial = state.nextId++
        var hole = {id: 'h' + serial, part: id, materials: part.materials, center: rest.slice(), radii: radii,
            strength: strength, jagged: style.jagged, edgeWidth: style.edgeWidth, edgeRgb: style.edgeRgb,
            seed: visualSeed === undefined ? (serial * 2654435761) | 0 : visualSeed, wear: wear}
        if (cloth) { hole.normal = cloth.normal; hole.half = cloth.half }
        markBurn(hole)
        state.holes.push(hole)
        return {addedArea: holeArea(radii, strength), hole: hole}
    }
    // erosion.spread: fire holes grow on clients over the time until the next fire damage, with an ember edge.
    var spreadCfg = cfg.erosion && cfg.erosion.spread && typeof cfg.erosion.spread === 'object' ? cfg.erosion.spread : null
    var spreadDuration = spreadCfg && finite(spreadCfg.durationTicks) ? clamp(spreadCfg.durationTicks, 4, 40) : 18
    var spreadLink = spreadCfg && finite(spreadCfg.linkTicks) ? clamp(spreadCfg.linkTicks, 10, 200) : 40
    var burnContext = null
    function markBurn(hole) {
        if (!burnContext) return
        hole.burnAt = burnContext.at
        hole.burnFor = burnContext.duration
    }
    // The hole addHole would merge a hit at rest into (same garment, within mergeRadius), or null.
    function mergeTarget(state, id, rest) {
        var reach = finite(cfg.mergeRadius) ? cfg.mergeRadius : 0.45, best = null, least = reach * reach
        state.holes.forEach(function (hole) {
            if (hole.part !== id) return
            var d = distance2(hole.center, rest)
            if (d <= least) { least = d; best = hole }
        })
        return best
    }
    // A burn front stays small enough to lie on curved cloth (a wide flat disc leaves the garment's slab and opens
    // nothing more); the fire then creeps on as a new front beside it.
    var burnCap = wearCfg && finite(wearCfg.burnMaxRadius) ? clamp(wearCfg.burnMaxRadius, 0.3, ripCap) : Math.min(1.5, ripCap)
    // How much a burn prefers to creep upward (flames climb): distance counts this much less per unit of height.
    var burnClimb = wearCfg && finite(wearCfg.burnClimb) ? clamp(wearCfg.burnClimb, 0, 0.9) : 0.3
    function cappedRadii(radii, scale) { return radii.map(function (r) { return Math.min(burnCap, r * scale) }) }
    // Planar area a burn can still add by widening (each axis stops at ripMaxRadius).
    function burnRoom(hole) {
        return Math.max(0, holeArea(cappedRadii(hole.radii, burnCap / Math.min(hole.radii[0], hole.radii[1], hole.radii[2])), hole.strength) -
            holeArea(hole.radii, hole.strength))
    }
    function growBurn(hole, area) {
        var now = holeArea(hole.radii, hole.strength), goal = now + Math.max(0, area)
        var lo = 1, hi = burnCap / Math.max(1e-6, Math.min(hole.radii[0], hole.radii[1], hole.radii[2]))
        if (holeArea(cappedRadii(hole.radii, hi), hole.strength) <= goal) { hole.radii = cappedRadii(hole.radii, hi); return }
        for (var step = 0; step < 24; step++) {
            var mid = (lo + hi) / 2
            if (holeArea(cappedRadii(hole.radii, mid), hole.strength) < goal) lo = mid; else hi = mid
        }
        hole.radii = cappedRadii(hole.radii, hi)
    }
    // Unburnt cloth just outside a burn front, on the same wall: the nearest wins, a little upward as flames climb,
    // so the scorch spreads on from its edge. Whatever it cuts loose on the way falls off, as burnt cloth does.
    function creepSpot(model, state, part, id, stage, front, anchorsOnly, avoid) {
        var s = part.surface, n = front.normal, stride = Math.max(1, Math.ceil(s.length / 7 / 1200)) * 7
        var foot = Math.max(front.radii[0], front.radii[1], front.radii[2]) * Math.sqrt(front.strength)
        var best = null, score = Infinity
        var near = foot * 0.75, far = near === 0 ? Infinity : foot + 3
        // Per sample, what holes, the stage cut and severed cloth already remove (one pass, shared with coverage);
        // without detach config, the holes are tested directly.
        var cut = detachment(model, state, id)
        var holes = cut ? null : state.holes.filter(function (hole) { return hole.part === id })
        for (var k = 0; k < s.length; k += stride) {
            var dx = s[k] - front.center[0], dy = s[k + 1] - front.center[1], dz = s[k + 2] - front.center[2]
            var d = Math.sqrt(dx * dx + dy * dy + dz * dz)
            if (d < near || d > far) continue
            if (n && s[k + 3] * n[0] + s[k + 4] * n[1] + s[k + 5] * n[2] < 0.2) continue
            // Leave where the garment hangs (waistband, straps) for last: burning through it would drop the
            // whole garment at once, long before its wear says so.
            if (part.anchorMask && part.anchorMask[k / 7] && !anchorsOnly) continue
            var value = d - burnClimb * dy
            if (value >= score) continue
            if (cut) {
                if (cut.open[k / 7] || cut.mask[k / 7]) continue
            } else {
                if (inStageCut(model, part, stage, [s[k], s[k + 1], s[k + 2]])) continue
                var open = false
                for (var i = 0; i < holes.length && !open; i++) open = insideHole(holes[i], s[k], s[k + 1], s[k + 2])
                if (open) continue
            }
            if (avoid && avoid.some(function (tried) { return distance2(tried, [s[k], s[k + 1], s[k + 2]]) < 0.36 })) continue
            score = value
            best = [s[k], s[k + 1], s[k + 2]]
        }
        if (best) return best
        // Everything around this front is burnt: jump to the nearest unburnt cloth of the garment, the hanging
        // band only when nothing else is left.
        if (near !== 0) return creepSpot(model, state, part, id, stage, {center: front.center, normal: null, radii: [0, 0, 0], strength: 0}, false, avoid)
        return anchorsOnly || !part.anchorMask ? null : creepSpot(model, state, part, id, stage, front, true, avoid)
    }
    // Holes still growing from fire: [id, duration, elapsed] so a client can join mid-way.
    function burningHoles(entry, state) {
        if (!spreadCfg) return []
        var now = gameTime(entry.npc)
        return state.holes.filter(function (hole) {
            return finite(hole.burnAt) && now - hole.burnAt >= 0 && now - hole.burnAt < hole.burnFor + 12
        }).map(function (hole) { return [hole.id, hole.burnFor, now - hole.burnAt] })
    }
    function damagePart(entry, state, id, placements, amount, ratio, style, weights, through, singleHole, visualSeed) {
        var part = entry.config.parts[id], row = state.parts[id]
        if (part.damageable === false) return false
        var hiddenMats = damageHiddenMaterials(entry)
        if (hidden(entry, state, id, weights, hiddenMats) || (!through && !canDestroy(part) && part.layer === 'inner' && ratio < cfg.innerMinimumDamage)) return false
        // Where the cloth was already open before this hit (a hole, a stage cut, cloth cut loose), it reaches the skin.
        var openBefore = placements.map(function (placement) { return openAt(entry, state, id, placement.rest) })
        var previous = row.durability
        row.durability = Math.max(0, previous - amount * wearFactor(part, style))
        var destroyed = row.durability === 0 && canHidePart(part) && !hidden(entry, state, id, weights, hiddenMats)
        if (destroyed) {
            row.hiddenByDamage = true
            state.holes = state.holes.filter(function (hole) { return hole.part !== id })
        }
        var severity = clamp(0.62 * ratio + 0.38 * (1 - row.durability / part.maxDurability), 0, 1)
        var wear = (previous - row.durability) / placements.length
        // With area sizing, the open share of the garment follows its durability loss: this hit opens the
        // missing area, split over its placements, and leftover widens the nearest existing rips.
        var deficit = null, weightSum = 0, targetNow = 0
        if (!destroyed && !(singleHole && through) && areaSizing(part)) {
            var lossNow = 1 - row.durability / part.maxDurability
            row.stage = entry.config.partStages && part.stageMorphs && !row.hiddenByDamage ? partStage(entry.config, part, row) : row.stage
            targetNow = targetCoverage(part, lossNow, styleKind(style))
            deficit = Math.max(0, targetNow - coverage(entry.config, state, id)) * part.clothArea
            placements.forEach(function (placement) { weightSum += placement.radiusScale * placement.radiusScale })
        }
        // The area still missing, measured on the cloth samples. A hole's planar area overstates what it opens on
        // curved cloth (its slab leaves the surface) or where it overlaps older rips, so each later step re-measures.
        var shortfall = function () { return Math.max(0, targetNow - coverage(entry.config, state, id)) * part.clothArea }
        var leftover = 0, credited = 0, gained = []
        placements.forEach(function (placement, index) {
            // A hit inside an already cut stage region, or on cloth already cut off, only wears the part.
            if (!(singleHole && through) && !destroyed && !inStageCut(entry.config, part, row.stage, placement.rest) &&
                    !detached(entry.config, state, id, placement.rest)) {
                var budget = deficit === null ? undefined : deficit * placement.radiusScale * placement.radiusScale / weightSum
                // With one hole per hit, a worn garment hit close to its free edge frays there: the hit's own hole
                // becomes a ragged notch on the hem instead of a row of extra ones.
                var hem = singleHole && deficit !== null ? hemNotch(entry.config, part, row, placement.rest, style) : null
                var spot = hem ? hem.rest : placement.rest, apart = placements.length > 1
                // A spreading burn grows in place up to ripMaxRadius; past that the fire creeps on beside it, so
                // the burnt share keeps pace with the wear instead of stalling at one capped hole.
                if (burnContext && budget !== undefined && !hem) {
                    var front = mergeTarget(state, id, spot)
                    // Only once the front cannot widen any further; until then it grows (growBurn).
                    if (front && burnRoom(front) < Math.min(budget, 1) * 0.5) {
                        var creep = creepSpot(entry.config, state, part, id, row.stage, front)
                        if (creep) { spot = creep; apart = true }
                    }
                }
                var burning = burnContext && budget !== undefined
                var made = addHole(state, part, id, spot, hem ? hem.style : style, severity, wear,
                    apart, placement.radiusScale, budget, visualSeed)
                if (made) credited += wear
                // Burns have no instant client cut, so one fire hit may spread to a few new fronts until the burnt
                // share has caught up with the wear (the single-hole rule is for predicted combat hits). A front
                // that cuts a piece loose lets it fall, as burnt cloth does: the burnt share may then run ahead of
                // the wear, and the next hits only spread again once the wear has caught up.
                if (burning && made && made.hole) {
                    var spreadMax = finite(wearCfg.burnSpreadPerHit) ? Math.floor(clamp(wearCfg.burnSpreadPerHit, 0, 8)) : 3
                    var edge = made.hole, avoid = []
                    for (var spread = 0; spread < spreadMax; spread++) {
                        var missing = shortfall()
                        if (missing < 0.25) break
                        var next = creepSpot(entry.config, state, part, id, row.stage, edge, false, avoid)
                        if (!next) break
                        var lit = addHole(state, part, id, next, style, severity, 0, true, 1, missing)
                        if (!lit || !lit.hole) { avoid.push(next); continue }
                        gained.push({hole: lit.hole, area: lit.addedArea})
                        edge = lit.hole
                    }
                }
                if (budget !== undefined) leftover += Math.max(0, budget - (made ? made.addedArea || 0 : 0))
            }
            if (part.canInjure === false) return
            // Through open cloth, or one this hit destroys, the skin takes this attack's own wound. Intact cloth only
            // wears: the skin under it gets at most a bruise from a hard enough blow, and fire does not burn through.
            var reached = openBefore[index] || destroyed, woundStyle = style, woundSeverity = severity
            if (!reached) {
                if (injuryKind(style) === 'burn' || ratio < clothBruiseRatio) return
                woundStyle = bruiseStyle
                woundSeverity = severity * 0.6
            }
            var woundCenter = woundSite(entry.config, placement.rest, placement.side)
            if (!woundCenter || woundCovered(entry, id, placement.origin || placement.rest, woundCenter, placement.side, weights, hiddenMats)) return
            addInjury(state, id, woundCenter, woundStyle, woundSeverity, placement.radiusScale, gameTime(entry.npc))
        })
        var grow = wearCfg && wearCfg.growNearest !== 0, tearNext = wearCfg && wearCfg.extraTear !== false
        if (deficit !== null && !singleHole && (grow || tearNext)) leftover = shortfall()
        if (!singleHole && grow && leftover > 0) {
            widenRips(state, part, id, placements[0].rest, leftover, gained)
            if (tearNext) leftover = shortfall()
        }
        // Still short of the wear: the weakened garment gives way beside the hit too (one tear per hit, no wound),
        // or anywhere on it once the cloth around the hit is used up.
        // A worn garment frays at its free edge: what this hit leaves short of its wear becomes a row of notches
        // along the hem. With singleCombatHole the hit's own hole frays instead (hemNotch), one change per hit.
        var fraying = !singleHole && deficit !== null && tatterCfg && part.edgeDistance && tatterCfg.enabled !== false && frays(style) &&
            1 - row.durability / part.maxDurability >= (finite(tatterCfg.minLoss) ? tatterCfg.minLoss : 0.35)
        var frayShort = fraying ? shortfall() : 0
        if (fraying && frayShort > 0) {
            var notches = tatterSpots(entry.config, state, part, id, row.stage, placements[0].rest), frayed = tatterStyle()
            var share = frayShort / Math.max(1, notches.length)
            notches.forEach(function (spot) {
                var notch = addHole(state, part, id, spot, frayed, severity, 0, true, 1, share)
                if (notch) { notch.hole.tatter = true; gained.push({hole: notch.hole, area: notch.addedArea}) }
            })
            if (notches.length && !singleHole) leftover = shortfall()
        }
        if (!singleHole && leftover > 0 && tearNext) {
            var spot = tearSpot(entry.config, state, part, id, row.stage, placements[0].rest)
            if (!spot) {
                var others = state.holes.filter(function (hole) { return hole.part === id }).map(function (hole) { return hole.center })
                spot = spreadPoints(part, 1, state.nextId, others)[0]
            }
            // A tear, not another bullet hole: it takes the tear style's shape (melee by default).
            var tearStyle = nonEmptyString(wearCfg.tearStyle) && own(cfg.styles, wearCfg.tearStyle) ? styleFor(wearCfg.tearStyle, null) : style
            if (spot && !inStageCut(entry.config, part, row.stage, spot)) {
                var torn = addHole(state, part, id, spot, tearStyle, severity, 0, true, 1, leftover)
                if (torn) gained.push({hole: torn.hole, area: torn.addedArea})
            }
        }
        if (deficit !== null) creditWear(state, part, id, previous - row.durability - credited, gained, placements[0].rest)
        return true
    }
    // Weakened cloth tears further: grow the nearest rips of this part by the area this hit could not open.
    // Each axis stops at ripMaxRadius on its own, so a long slash keeps widening into a gash. The cut stays in
    // its cloth layer (thin-shell slab), and a curved garment leaves the slab before the far wall.
    function widenRips(state, part, id, rest, area, gained) {
        var count = finite(wearCfg.growNearest) ? Math.floor(clamp(wearCfg.growNearest, 0, 8)) : 3
        var step = finite(wearCfg.growPerHit) ? clamp(wearCfg.growPerHit, 1, 2) : 1.35
        var cap = ripCap
        var near = state.holes.filter(function (hole) {
            return hole.part === id && Math.min(hole.radii[0], hole.radii[1], hole.radii[2]) < cap - 1e-6
        }).sort(function (a, b) { return distance2(a.center, rest) - distance2(b.center, rest) }).slice(0, count)
        near.forEach(function (hole, i) {
            if (area <= 0) return
            var now = holeArea(hole.radii, hole.strength)
            var scale = Math.min(step, Math.sqrt((now + area / (near.length - i)) / now))
            if (!(scale > 1)) return
            hole.radii = hole.radii.map(function (r) { return Math.min(cap, Math.max(r, r * scale)) })
            var grown = holeArea(hole.radii, hole.strength) - now
            area -= grown
            if (gained && grown > 0) gained.push({hole: hole, area: grown})
        })
        return Math.max(0, area)
    }
    // Under the wear model a hit's whole durability loss lives in the part's rips, so mending them gives it back.
    // The share no new hole took (an already open garment, a hit inside a stage cut, a miss of the cloth) goes to
    // the rips this hit widened or tore, by the area they gained, else to the rip nearest the hit. A part's rips
    // never carry more wear than it has lost, nor one rip more than the part's maximum.
    function creditWear(state, part, id, amount, gained, rest) {
        if (!(amount > 1e-9)) return
        var holes = state.holes.filter(function (hole) { return hole.part === id })
        if (!holes.length) return
        var carried = holes.reduce(function (sum, hole) { return sum + hole.wear }, 0)
        amount = Math.min(amount, part.maxDurability - state.parts[id].durability - carried)
        if (!(amount > 1e-9)) return
        var takers = gained.filter(function (row) { return row.area > 0 && holes.indexOf(row.hole) >= 0 })
        if (!takers.length) {
            var nearest = holes.reduce(function (best, hole) {
                return !best || distance2(hole.center, rest) < distance2(best.center, rest) ? hole : best
            }, null)
            takers = [{hole: nearest, area: 1}]
        }
        var total = takers.reduce(function (sum, row) { return sum + row.area }, 0)
        takers.forEach(function (row) {
            row.hole.wear = Math.min(part.maxDurability, row.hole.wear + amount * row.area / total)
        })
    }
    // Where the weakened garment gives way beside a hit: the nearest cloth on the hit's wall at least wear.tearGap
    // (scatterSpacing) from the hit and clear of every rip of the part by that gap, outside the stage cut, and
    // within wear.tearReach (3). Null when no such cloth is left.
    function tearSpot(model, state, part, id, stage, rest) {
        var s = part.surface, spacing = finite(cfg.scatterSpacing) ? cfg.scatterSpacing : 0.85
        var gap = finite(wearCfg.tearGap) ? clamp(wearCfg.tearGap, 0.1, 6) : spacing
        var reach = finite(wearCfg.tearReach) ? clamp(wearCfg.tearReach, gap, 12) : Math.max(gap, 3)
        var hit = nearestSample(part, rest), n = hit.normal, best = null, least = reach * reach
        // A rip's footprint is about its largest radius times sqrt(strength); the tear must clear it, or the new
        // cut mostly lands on cloth that is already open.
        var holes = state.holes.filter(function (hole) { return hole.part === id }).map(function (hole) {
            var clear = Math.max(hole.radii[0], hole.radii[1], hole.radii[2]) * Math.sqrt(hole.strength) + gap
            return {center: hole.center, clear2: clear * clear}
        })
        // Same stride as coverage(): at most about 1200 candidates per hit.
        var stride = Math.max(1, Math.ceil(s.length / 7 / 1200)) * 7
        for (var k = 0; k < s.length; k += stride) {
            var p = [s[k], s[k + 1], s[k + 2]], d = distance2(p, hit.rest)
            if (d < gap * gap || d >= least) continue
            if (s[k + 3] * n[0] + s[k + 4] * n[1] + s[k + 5] * n[2] < 0.5) continue
            if (inStageCut(model, part, stage, p)) continue
            var open = false
            for (var i = 0; i < holes.length && !open; i++) open = distance2(holes[i].center, p) < holes[i].clear2
            if (!open) { best = p; least = d }
        }
        return best
    }

    // ---- Battle damage P2: exit holes, blast soot, edge tatter. Each needs its optional cfg block. ----
    var exitCfg = cfg.exitHoles && typeof cfg.exitHoles === 'object' ? cfg.exitHoles : null
    var sootCfg = cfg.blastSoot && typeof cfg.blastSoot === 'object' ? cfg.blastSoot : null
    var tatterCfg = cfg.tatter && typeof cfg.tatter === 'object' ? cfg.tatter : null
    function styleKind(style) {
        // The wear model's damage kind when it has one, else the style's wound kind (arrow -> puncture).
        var name = styleName(style), kind = name && wearCfg && wearCfg.styleKinds ? own(wearCfg.styleKinds, name) : null
        return kind || (style && nonEmptyString(style.injuryKind) ? style.injuryKind : name)
    }
    function unit3(v) {
        var l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
        return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : null
    }
    // Samples of a flat 7-stride cloud near the ray from origin along dir (unit), as [{t, k}] by t.
    function alongRay(flat, origin, dir, from, to, width) {
        var out = []
        for (var k = 0; k < flat.length; k += 7) {
            var px = flat[k] - origin[0], py = flat[k + 1] - origin[1], pz = flat[k + 2] - origin[2]
            var t = px * dir[0] + py * dir[1] + pz * dir[2]
            if (t <= from || t >= to) continue
            var ex = px - dir[0] * t, ey = py - dir[1] * t, ez = pz - dir[2] * t
            if (ex * ex + ey * ey + ez * ez < width * width) out.push({t: t, k: k})
        }
        return out.sort(function (a, b) { return a.t - b.t })
    }
    // Where a shot that entered this garment at rest leaves it again: the first sample on the far wall (facing
    // along the shot) within maxDepth. Flesh in between stops it unless it is thin (a limb), at most maxFlesh.
    function exitPoint(model, part, rest, side) {
        var dir = unit3([-side[0], -side[1], -side[2]])
        if (!dir) return null
        var entry = nearestSample(part, rest), width = surfaceSpacing * 0.5 + 0.15
        var depth = finite(exitCfg.maxDepth) ? clamp(exitCfg.maxDepth, 0.3, 8) : 2.2
        var exit = null
        alongRay(part.surface, entry.rest, dir, 0.15, depth, width).some(function (hit) {
            var s = part.surface, k = hit.k
            if (s[k + 3] * dir[0] + s[k + 4] * dir[1] + s[k + 5] * dir[2] < 0.3) return false
            exit = {t: hit.t, sample: surfaceSample(part, k / 7)}
            return true
        })
        if (!exit) return null
        if (model.skinSurface) {
            var flesh = alongRay(model.skinSurface.surface, entry.rest, dir, 0, exit.t, width)
            var span = flesh.length ? flesh[flesh.length - 1].t - flesh[0].t + surfaceSpacing : 0
            var maxFlesh = finite(exitCfg.maxFlesh) ? clamp(exitCfg.maxFlesh, 0, 8) : 1.2
            if (flesh.length && span > maxFlesh) return null
        }
        return exit.sample
    }
    function exitStyle(style) {
        var out = Object.create(null)
        Object.keys(style).forEach(function (key) { out[key] = style[key] })
        out.jagged = clamp(style.jagged * (finite(exitCfg.jaggedScale) ? exitCfg.jaggedScale : 1.6), 0, 1)
        if (finite(exitCfg.edgeRgb)) out.edgeRgb = exitCfg.edgeRgb & 0xffffff
        if (finite(exitCfg.edgeWidth)) out.edgeWidth = clamp(exitCfg.edgeWidth, 0, 0.5)
        return out
    }
    function addExitHole(entry, state, id, style, ratio, severity, placement) {
        var part = entry.config.parts[id], kinds = Array.isArray(exitCfg.kinds) ? exitCfg.kinds : ['puncture']
        if (!part.surface || !point(placement.side) || kinds.indexOf(styleKind(style)) < 0) return null
        if (ratio < (finite(exitCfg.minRatio) ? exitCfg.minRatio : 0.25) || state.parts[id].hiddenByDamage) return null
        var out = exitPoint(entry.config, part, placement.rest, placement.side)
        if (!out || inStageCut(entry.config, part, state.parts[id].stage, out.rest) || detached(entry.config, state, id, out.rest)) return null
        var scale = finite(exitCfg.scale) ? clamp(exitCfg.scale, 0.3, 3) : 1.25
        var made = addHole(state, part, id, out.rest, exitStyle(style), severity, 0, true, scale)
        if (made && made.hole) made.hole.exit = true
        return made
    }
    // Soot around a blast on every garment and the skin within reach (rest space, so it crosses materials).
    function blastSoot(entry, style, placements, severity) {
        var styles = Array.isArray(sootCfg.styles) ? sootCfg.styles : ['explosion']
        if (styles.indexOf(styleName(style)) < 0 || !placements.length) return 0
        var radius = (finite(sootCfg.radius) ? sootCfg.radius : 1.1) * (1 + (finite(sootCfg.perSeverity) ? sootCfg.perSeverity : 0.8) * severity)
        radius = clamp(radius, 0.1, 4)
        var strength = clamp((finite(sootCfg.strength) ? sootCfg.strength : 0.55) * (0.6 + 0.4 * severity), 0.05, 1)
        var channel = finite(Canvas.CHANNEL_SOOT) ? Canvas.CHANNEL_SOOT : 8, brush = finite(Canvas.BRUSH_SPLATTER) ? Canvas.BRUSH_SPLATTER : 1
        var model = entry.config, stamped = 0
        placements.forEach(function (placement, i) {
            var c = placement.rest.slice()
            // The blast side takes the soot: shift the stamp toward it.
            var toward = point(placement.side) ? unit3(placement.side) : null
            if (toward) for (var a = 0; a < 3; a++) c[a] += toward[a] * radius * 0.3
            var materials = []
            Object.keys(model.parts).forEach(function (id) {
                var part = model.parts[id]
                if (!part.surface || entry.state.parts[id].hiddenByDamage) return
                if (nearestSample(part, c).distance2 < radius * radius) part.materials.forEach(function (m) { if (materials.indexOf(m) < 0) materials.push(m) })
            })
            if (sootCfg.skin !== false && model.skinSurface && nearestSample(model.skinSurface, c).distance2 < radius * radius)
                (model.woundMaterials || []).forEach(function (m) { if (materials.indexOf(m) < 0) materials.push(m) })
            var seed = (entry.state.nextId * 7919 + i * 131) | 0
            materials.forEach(function (material) {
                Canvas.stampMask(entry.npc, entry.model, material, channel, brush, c[0], c[1], c[2], c[0], c[1], c[2], radius, strength, seed)
                stamped++
            })
        })
        return stamped
    }
    // A row of small ragged notches along the garment's free edge near rest, once it is worn past minLoss.
    function tatterStyle() {
        var shape = tatterCfg.shape && typeof tatterCfg.shape === 'object' ? tatterCfg.shape : {}
        return {styleId: 'tatter', radii: Array.isArray(shape.radii) && shape.radii.length === 3 && shape.radii.every(finite) ? shape.radii : [0.16, 0.3, 0.16],
            jagged: finite(shape.jagged) ? shape.jagged : 0.85, edgeWidth: finite(shape.edgeWidth) ? shape.edgeWidth : 0.16,
            edgeRgb: finite(shape.edgeRgb) ? shape.edgeRgb : 0x5a4a3a, strengthBase: 0.3, strengthPerSeverity: 0.5}
    }
    function tatterSpots(model, state, part, id, stage, rest) {
        if (!part.edgeDistance) return []
        var band = finite(tatterCfg.band) ? clamp(tatterCfg.band, 0.05, 2) : 0.35
        var spacing = finite(tatterCfg.spacing) ? clamp(tatterCfg.spacing, 0.1, 2) : 0.28
        var count = finite(tatterCfg.count) ? Math.floor(clamp(tatterCfg.count, 1, 6)) : 3
        var s = part.surface, e = part.edgeDistance, hit = nearestSample(part, rest)
        var holes = state.holes.filter(function (hole) { return hole.part === id })
        function open(p) {
            return holes.some(function (hole) {
                var r = Math.max(hole.radii[0], hole.radii[1], hole.radii[2]) * Math.sqrt(hole.strength)
                return distance2(hole.center, p) < r * r
            }) || inStageCut(model, part, stage, p)
        }
        var first = null, least = Infinity
        for (var k = 0; k < s.length; k += 7) {
            if (e[k / 7] >= band) continue
            var p = [s[k], s[k + 1], s[k + 2]], d = distance2(p, hit.rest)
            if (d < least && !open(p)) { least = d; first = k }
        }
        if (first === null) return []
        var spots = [[s[first], s[first + 1], s[first + 2]]]
        while (spots.length < count) {
            var last = spots[spots.length - 1], best = null, score = Infinity
            // KubeJS Rhino scopes `var` to its loop: a new name, not the k of the loop above.
            for (var j = 0; j < s.length; j += 7) {
                if (e[j / 7] >= band) continue
                var q = [s[j], s[j + 1], s[j + 2]], step = Math.sqrt(distance2(q, last))
                if (step < spacing * 0.7 || step > spacing * 1.8) continue
                // Keep walking away from the start, along the edge.
                if (spots.some(function (taken) { return distance2(taken, q) < spacing * spacing * 0.49 })) continue
                var away = -Math.sqrt(distance2(q, spots[0]))
                if (away < score && !open(q)) { score = away; best = q }
            }
            if (!best) break
            spots.push(best)
        }
        return spots
    }
    // Only rough damage frays an edge; blades and arrows cut clean, fire chars.
    function frays(style) {
        var kinds = tatterCfg && Array.isArray(tatterCfg.kinds) ? tatterCfg.kinds : ['blunt', 'snag', 'explosion']
        return kinds.indexOf(styleKind(style)) >= 0 || kinds.indexOf(styleName(style)) >= 0
    }
    function worn(part, row) {
        return tatterCfg && tatterCfg.enabled !== false && part.edgeDistance &&
            1 - row.durability / part.maxDurability >= (finite(tatterCfg.minLoss) ? tatterCfg.minLoss : 0.35)
    }
    // {rest, style} of a notch on the free edge within hitReach of the hit, on a worn garment; else null.
    function hemNotch(model, part, row, rest, style) {
        if (!worn(part, row) || !frays(style)) return null
        var reach = finite(tatterCfg.hitReach) ? clamp(tatterCfg.hitReach, 0, 2) : 0.6
        var band = finite(tatterCfg.band) ? clamp(tatterCfg.band, 0.05, 2) : 0.35
        var s = part.surface, e = part.edgeDistance, best = null, least = reach * reach
        for (var k = 0; k < s.length; k += 7) {
            if (e[k / 7] >= band) continue
            var p = [s[k], s[k + 1], s[k + 2]], d2 = distance2(p, rest)
            if (d2 < least && !inStageCut(model, part, row.stage, p)) { least = d2; best = p }
        }
        return best ? {rest: best, style: tatterStyle()} : null
    }
    // Snags (cactus, berry bushes) catch the nearest free edge within reach instead of the middle of the cloth.
    function snagToEdge(part, rest) {
        var reach = finite(tatterCfg.snagReach) ? clamp(tatterCfg.snagReach, 0, 4) : 1
        var band = finite(tatterCfg.band) ? clamp(tatterCfg.band, 0.05, 2) : 0.35
        if (!part.edgeDistance || !(reach > 0)) return rest
        var s = part.surface, e = part.edgeDistance, best = null, least = reach * reach
        for (var k = 0; k < s.length; k += 7) {
            if (e[k / 7] >= band) continue
            var p = [s[k], s[k + 1], s[k + 2]], d = distance2(p, rest)
            if (d < least) { least = d; best = p }
        }
        return best || rest
    }
    function tear(npc, world, fragments) {
        var p = world || [Number(npc.getX()), Number(npc.getY()) + Number(npc.getBbHeight()) * 0.65, Number(npc.getZ())]
        npc.level.playSound(null, p[0], p[1], p[2], Sounds.WOOL_BREAK, npc.getSoundSource(), 0.8, 0.75)
        if (!fragments) npc.level.sendParticles(Particles.CLOUD, p[0], p[1], p[2], 8, 0.16, 0.13, 0.16, 0.035)
    }
    function fragmentMask(model, state, id) {
        var row = state.parts[id]
        if (row.hiddenByDamage) return {all:true, stage:0, patches:[]}
        var cut = detachment(model, state, id)
        function pack(hole) {
            var packed = packHole(hole)
            return packed.slice(2,10).concat([packed[12]],packed.slice(14))
        }
        var patches = state.holes.filter(function (hole) { return hole.part === id }).map(pack)
        var detachedPatches = cut ? cutPatches(cut).slice(0, maxFills).map(pack) : []
        return {all:false, stage:row.stage || 0, patches:patches, detached:detachedPatches}
    }
    // A spreading burn eats its holes away (no debris), but cloth it severs falls as fragments like any other: the
    // burn's own holes then count as already open, so only the newly cut-off pieces (or, when the garment burns
    // through, what was left of it) fly.
    function fragmentEffect(entry, before, after, effect) {
        var slotsByPart = fragmentSlots(entry.model)
        if (!slotsByPart) return
        var npc = entry.npc, batches = [], burnt = !!(effect.burn && spreadCfg)
        Object.keys(slotsByPart).forEach(function (id) {
            var old = before.parts[id], next = after.parts[id]
            if (!old || !next || old.hiddenByDamage || next.durability >= old.durability) return
            var prior = fragmentMask(entry.config,before,id), now = fragmentMask(entry.config,after,id)
            if (burnt && !now.all) prior = {all:false, stage:prior.stage, patches:now.patches, detached:prior.detached}
            if (JSON.stringify(prior) === JSON.stringify(now)) return
            batches.push({slots:slotsByPart[id], part:id, before:prior, after:now,
                seed:(after.nextId * 2654435761 + tick(npc)) | 0})
        })
        return batches.length ? {motion:point(effect.motion) ? effect.motion : [0,0,0],batches:batches,
            started:perf ? effect.started : undefined} : null
    }
    function commit(entry, state, weights, world, effect) {
        var previous = entry.state, model = entry.config, changes = new HashMap(), materialChanges = new HashMap(), released = [], torn = []
        var canSetMaterialsHidden = supportsMorphApi('setMaterialsHidden')
        coverWounds(model, state, gameTime(entry.npc))
        state.stage = calculateStage(model, state)
        var raised = recycleStageHoles(model, previous, state)
        if (entry.verifying) {
            entry.state = state
            save(entry)
            return readOnly(snapshot(entry))
        }
        Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id], morph = part.hideMorph
            if (previous.parts[id].hiddenByDamage === state.parts[id].hiddenByDamage) return
            if (state.parts[id].hiddenByDamage) {
                if (morph) changes.put(morph, Float.valueOf('1'))
                if (part.hideMaterials === true && canSetMaterialsHidden)
                    part.materials.forEach(function (material) { materialChanges.put(material, JBoolean.TRUE) })
                torn.push(id)
            } else {
                if (morph && weight(weights, morph) === 1) released.push(morph)
                if (part.hideMaterials === true && canSetMaterialsHidden)
                    part.materials.forEach(function (material) { materialChanges.put(material, JBoolean.FALSE) })
            }
        })
        // Stage morphs follow the state on every commit, not only when the stage changes, so wearing or mending
        // also clears weights left out of step with it.
        var stageMorph = function (name, on) {
            if (on ? weight(weights, name) !== 1 : weight(weights, name) !== 0) changes.put(name, Float.valueOf(on ? '1' : '0'))
        }
        if (model.partStages) {
            Object.keys(model.parts).forEach(function (id) {
                var part = model.parts[id], stage = state.parts[id].stage || 0
                if (part.stageMorphs) part.stageMorphs.forEach(function (name, i) { stageMorph(name, stage === i + 1) })
            })
        } else {
            ;(model.damageStageMorphs || []).forEach(function (name, i) { stageMorph(name, (state.stage || 0) === i + 1) })
        }
        if (!changes.isEmpty() && !Morphs.setMorphWeights(entry.npc, entry.model, changes)) return null
        var cleared = []
        for (var i = 0; i < released.length; i++) {
            if (Morphs.clearMorphWeight(entry.npc, entry.model, released[i])) cleared.push(released[i])
            else {
                for (var restored = 0; restored < cleared.length; restored++)
                    Morphs.setMorphWeight(entry.npc, entry.model, cleared[restored], 1)
                rollbackMorphs(entry, changes, weights)
                return null
            }
        }
        if (!materialChanges.isEmpty() && canSetMaterialsHidden &&
                !Morphs.setMaterialsHidden(entry.npc, entry.model, materialChanges)) {
            for (var releasedIndex = 0; releasedIndex < cleared.length; releasedIndex++)
                Morphs.setMorphWeight(entry.npc, entry.model, cleared[releasedIndex], 1)
            rollbackMorphs(entry, changes, weights)
            return null
        }
        entry.state = state
        save(entry)
        var view = snapshot(entry), debris = null
        if (effect && fragmentSlots(entry.model)) {
            try { debris = fragmentEffect(entry, previous, state, effect) }
            catch (error) { console.warn('[battle_damage] Cloth fragments: ' + error) }
        }
        sync(entry, null, false, view, debris, effect && effect.impactId)
        syncDecals(entry)
        var previousBlood = Object.create(null)
        previous.bloodStains.forEach(function (stain) { previousBlood[stain.id] = stain.amount })
        state.bloodStains.forEach(function (stain) {
            var changed = previousBlood[stain.id] === undefined || previousBlood[stain.id] !== stain.amount
            if (stain.bleed) { if (changed) startBleed(entry, stain, bleedShape(entry.config, stain.bleed.injury)); delete stain.bleed }
            else if (changed) stampBlood(entry,stain)
        })
        if (torn.length || raised.length) tear(entry.npc, world, debris)
        return effect && effect.combat ? null : readOnly(view)
    }
    // A part rising a stage absorbs its holes inside the new cut; their wear is already in durability.
    function recycleStageHoles(model, previous, state) {
        var raised = []
        if (!model.partStages) return raised
        Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id], stage = state.parts[id].stage || 0
            if (!part.stageCells || stage <= (previous.parts[id].stage || 0)) return
            raised.push(id)
            state.holes = state.holes.filter(function (hole) {
                return hole.part !== id || !inStageCut(model, part, stage, hole.center)
            })
        })
        return raised
    }
    function forceStage(npc, partId, stage, options) {
        var entry = active(npc)
        if (!entry || !entry.config.partStages || !finite(stage) || stage % 1 !== 0 ||
                stage < 0 || stage > stageCount(entry.config)) return null
        var parts = entry.config.parts
        var ids = (partId === '*' ? Object.keys(parts) : [partId]).filter(function (id) {
            var part = own(parts, id)
            return part && part.damageable !== false && part.stageMorphs
        })
        if (!ids.length) return null
        var state = JSON.parse(JSON.stringify(entry.state)), lock = !!(options && options.lock) && stage > 0
        ids.forEach(function (id) {
            var row = state.parts[id]
            row.forced = stage
            row.forceLock = lock
            row.forcedAt = row.durability
        })
        return commit(entry, state, damageWeights(entry))
    }
    function clearForcedStage(npc, partId) { return forceStage(npc, partId, 0) }
    function rollbackMorphs(entry, changes, weights) {
        var keys = changes.keySet(), morph, oldWeight
        if (typeof keys.iterator === 'function') {
            var iterator = keys.iterator()
            while (iterator.hasNext()) {
                morph = String(iterator.next())
                oldWeight = weight(weights, morph)
                if (oldWeight > 0) Morphs.setMorphWeight(entry.npc, entry.model, morph, oldWeight)
                else Morphs.clearMorphWeight(entry.npc, entry.model, morph)
            }
        } else {
            var jsIterator = keys.values(), next = jsIterator.next()
            while (!next.done) {
                morph = String(next.value)
                oldWeight = weight(weights, morph)
                if (oldWeight > 0) Morphs.setMorphWeight(entry.npc, entry.model, morph, oldWeight)
                else Morphs.clearMorphWeight(entry.npc, entry.model, morph)
                next = jsIterator.next()
            }
        }
    }
    function apply(entry, options) {
        var id = options.part, part = own(entry.config.parts, id)
        if (!part || !finite(options.damage) || options.damage <= 0 || (options.rest !== undefined && !point(options.rest))) return null
        if (options.style !== undefined && !own(cfg.styles, options.style)) return null
        if (options.count !== undefined && (!finite(options.count) || options.count % 1 !== 0 || options.count < 1 || options.count > 12)) return null
        var weights = damageWeights(entry)
        // A hit aimed at a missing garment can still meet another layer before it reaches the skin.
        if (hidden(entry, entry.state, id, weights))
            return hitSkin(entry, {part: id, rest: options.rest || part.fallbackCenter, damage: options.damage, style: options.style,
                side: options.side, world: options.world})
        if (part.woundMaterial) {
            var rest = options.rest || part.fallbackCenter
            var surface = part.surface ? nearestSample(part, rest, options.side) : null
            if (!surface) return null
            return hitSkin(entry, {part: id, rest: placeOn(surface, rest), damage: options.damage,
                style: options.style, side: options.side || surface.normal, world: options.world, material: part.woundMaterial})
        }
        if (part.damageable === false) return null
        var state = JSON.parse(JSON.stringify(entry.state))
        var side = point(options.side) ? options.side : null
        var style = styleFor(options.style, side), explicitCount = options.count !== undefined
        var singleHole = cfg.singleCombatHole === true && !explicitCount
        var ratio = options.damage / (cfg.damageReference || Math.max(1, Number(entry.npc.getMaxHealth())))
        var amount = ratio * perReference, placements
        var previous = state.parts[id].durability
        var projected = Math.max(0, previous - amount * wearFactor(part, style))
        var severity = clamp(0.62 * ratio + 0.38 * (1 - projected / part.maxDurability), 0, 1)
        var count = singleHole ? 1 : explicitCount ? options.count : Math.max(1, Math.min(12, Math.floor(Number(style.fragments) || 1)))
        if (!singleHole && !explicitCount && finite(style.extraSegmentSeverity) && severity >= style.extraSegmentSeverity)
            count = Math.max(count, 2)
        if (options.rest) {
            var rest = inside(options.rest, part.restBounds, 0)
            if (count === 2 && style.surfaceSlash && !explicitCount)
                placements = slashPairPoints(part, rest)
            else placements = count > 1 ? burstPoints(part, rest, count, side || [0, 0, 1], state.nextId) :
                    [{rest: rest, radiusScale: 1}]
        } else if (count > 1 && !explicitCount) {
            var center = spreadPoints(part, 1, state.nextId, state.holes.filter(function (hole) {
                return hole.part === id
            }).map(function (hole) { return hole.center }))[0]
            placements = count === 2 && style.surfaceSlash ? slashPairPoints(part, center) :
                burstPoints(part, center, count, side || [0, 0, 1], state.nextId)
        } else {
            placements = spreadPoints(part, count, state.nextId, state.holes.filter(function (hole) {
                return hole.part === id
            }).map(function (hole) { return hole.center })).map(function (point) {
                return {rest: point, radiusScale: 1}
            })
        }
        placements.forEach(function (placement) { placement.side = side })
        if (tatterCfg && (styleKind(style) === 'snag' || styleName(style) === 'snag') && part.edgeDistance)
            placements.forEach(function (placement) { placement.rest = snagToEdge(part, placement.rest) })
        burnContext = options.burn && finite(options.burn.at) ? options.burn : null
        var damaged = damagePart(entry, state, id, placements, amount, ratio, style, weights, false, singleHole, options.visualSeed)
        burnContext = null
        if (!damaged) return null
        if (exitCfg && !explicitCount) addExitHole(entry, state, id, style, ratio, severity, placements[0])
        if (part.penetrateTo && ratio >= cfg.penetrationThreshold) {
            var inner = own(entry.config.parts, part.penetrateTo), factor = cfg.penetrationDamageFactor
            if (inner && inner.damageable !== false) {
                var innerPlacements = placements.map(function (placement) {
                    return {rest: nearestSurface(inner, placement.rest, side).rest, origin: placement.rest,
                        radiusScale: placement.radiusScale, side: side}
                })
                damagePart(entry, state, part.penetrateTo, innerPlacements, amount * factor, ratio * factor, style, weights, true, singleHole)
            }
        }
        var committed = commit(entry, state, weights, options.world, options)
        if (committed && sootCfg && !entry.verifying) blastSoot(entry, style, placements, severity)
        return committed
    }
    // A hit on bare skin (or where the garment is gone): this attack's own wound there, no cloth wear. `part` is the
    // garment the wound is filed under (the nearest one), which only names where it is.
    function hitSkin(entry, options) {
        var model = entry.config, style = styleFor(options.style, point(options.side) ? options.side : null)
        var ratio = options.damage / (cfg.damageReference || Math.max(1, Number(entry.npc.getMaxHealth())))
        var center = point(options.rest) ? (options.exposed || options.material ? options.rest : woundSite(model, options.rest, null)) : null
        if (!center || !own(model.parts, options.part) || model.parts[options.part].canInjure === false) return null
        var weights = damageWeights(entry)
        var from = options.rest
        if (!options.exposed && options.material && point(options.side)) {
            var side = unit3(options.side), reach = Number(woundCfg.maxSkinDistance) || 1.8
            if (side) from = center.map(function (v, i) { return v + side[i] * reach })
        }
        if (!options.exposed && woundCovered(entry, options.part, from, center, options.side, weights, damageHiddenMaterials(entry))) return null
        var state = JSON.parse(JSON.stringify(entry.state))
        addInjury(state, options.part, center, style, clamp(0.25 + 0.75 * ratio, 0.1, 1), 1, gameTime(entry.npc), options.material)
        return commit(entry, state, weights, options.world)
    }
    // Where on the skin a wound at rest goes (null when the skin is out of reach): along `side` onto the skin samples,
    // or into the skin bounds within wounds.maxSkinDistance.
    function woundSite(model, rest, side) {
        if (model.skinSurface) return skinSite(model, rest, side)
        if (!model.skinBounds) return rest
        var clamped = inside(rest, model.skinBounds, 0)
        var maxDistance = finite(woundCfg.maxSkinDistance) ? Math.max(0, Number(woundCfg.maxSkinDistance)) : Infinity
        return Math.sqrt(distance2(rest, clamped)) > maxDistance ? null : clamped
    }
    // The observed mesh ray already resolves layered clothing for exposed skin. For an inferred wound, test
    // the short rest-space segment back to the impact against nearby cloth samples in the existing cutout grid.
    function woundCovered(entry, struck, from, skin, side, weights, hiddenMats) {
        var model = entry.config, state = entry.state, delta = from.map(function (v, i) { return v - skin[i] })
        var dir = unit3(delta) || (point(side) ? unit3(side) : null)
        if (!dir) return false
        var length = Math.sqrt(distance2(from, skin)) + coverReach
        var end = skin.map(function (v, i) { return v + dir[i] * length })
        return model.woundOccluders.some(function (candidate) {
            var id = candidate.id, part = model.parts[id]
            if (id === struck || entryFraction(skin, end, candidate.bounds) === null ||
                    hidden(entry, state, id, weights, hiddenMats) ||
                    part.materials.every(function (mat) { return hasHiddenMaterial(hiddenMats, mat) })) return false
            var cells = holeCells(part), size = cells.size, visited = Object.create(null), s = part.surface
            var steps = Math.ceil(length / size), width2 = coverReach * coverReach
            var cut, checkedCut = false, row = state.parts[id]
            for (var step = 0; step <= steps; step++) {
                var t = length * step / steps
                var cx = Math.floor((skin[0] + dir[0] * t) / size)
                var cy = Math.floor((skin[1] + dir[1] * t) / size)
                var cz = Math.floor((skin[2] + dir[2] * t) / size)
                // Step by at most one cell. The adjacent cells also include the ray's sample tolerance.
                for (var x = cx - 1; x <= cx + 1; x++) for (var y = cy - 1; y <= cy + 1; y++) for (var z = cz - 1; z <= cz + 1; z++) {
                    var key = x + ',' + y + ',' + z, group = cells.grid[key]
                    if (!group || visited[key]) continue
                    visited[key] = true
                    for (var i = 0; i < group.length; i++) {
                        var index = group[i], k = index * 7
                        var px = s[k] - skin[0], py = s[k + 1] - skin[1], pz = s[k + 2] - skin[2]
                        var along = px * dir[0] + py * dir[1] + pz * dir[2]
                        if (along < 0 || along > length) continue
                        var dx = px - dir[0] * along, dy = py - dir[1] * along, dz = pz - dir[2] * along
                        if (dx * dx + dy * dy + dz * dz >= width2) continue
                        var rest = [s[k] - dx, s[k + 1] - dy, s[k + 2] - dz]
                        if (inStageCut(model, part, row.stage, rest) || holeOpenAt(state, part, id, rest)) continue
                        if (!checkedCut) { cut = detachment(model, state, id); checkedCut = true }
                        if (!cut || !cut.mask[index]) return true
                    }
                }
            }
            return false
        })
    }
    function holeOpenAt(state, part, id, rest) {
        return state.holes.some(function (hole) {
            return (hole.part === id || part.split && part.split.members.indexOf(hole.part) >= 0) &&
                insideHole(hole, rest[0], rest[1], rest[2])
        })
    }
    // Whether the cloth of part id is already open at rest: inside a hole, a stage cut, or cut loose.
    function openAt(entry, state, id, rest) {
        var part = entry.config.parts[id], row = state.parts[id]
        if (!point(rest)) return false
        if (inStageCut(entry.config, part, row.stage, rest) || detached(entry.config, state, id, rest)) return true
        return holeOpenAt(state, part, id, rest)
    }
    // The garment nearest a rest point (hidden ones too), to file a skin wound under.
    function nearestPartId(model, rest) {
        var best = null, least = Infinity
        Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id]
            if (part.canInjure === false || distance2(inside(rest, part.restBounds, 0), rest) >= least) return
            var d = nearestSurface(part, rest).distance2
            if (d < least) { least = d; best = id }
        })
        return best
    }
    function getState(npc) {
        var entry = active(npc)
        return entry ? readOnly(snapshot(entry)) : null
    }
    function developerPart(entry, requested) {
        if (requested) return own(entry.config.parts, requested) && entry.config.parts[requested].canInjure !== false ? requested : null
        var ids = Object.keys(entry.config.parts)
        for (var i = 0; i < ids.length; i++) if (entry.config.parts[ids[i]].canInjure !== false) return ids[i]
        return null
    }
    // Where the index-th developer wound/stain on a part goes. With skin samples, straight in from a cloth sample
    // (as a hit there wounds, skinSite): snapping each cloth sample to its nearest skin sample put a whole loose
    // garment's wounds on the same handful of skin points, so they merged and a part stopped at 8-10 wounds.
    // With `taken`, sites closer than the merge radius to a listed center are skipped so each call adds wounds.
    function developerCenter(entry, part, index, taken) {
        var spacing = (Number(woundCfg.mergeRadius) || 0.42) * 1.15, first = null
        for (var k = 0; k < (taken ? 24 : 1); k++) {
            var center = developerSite(entry, part, index + k * 7919)
            if (!first) first = center
            if (!taken || taken.every(function (c) { return distance2(c, center) >= spacing * spacing })) return center
        }
        return first
    }
    function developerSite(entry, part, index) {
        var spec = entry.config.parts[part]
        if (spec.woundMaterial) return sampledSurface(spec, index)
        if (entry.config.skinSurface && spec.surface) {
            var count = spec.surface.length / 7
            var cloth = surfaceSample(spec, Math.min(count - 1, Math.floor(radicalInverse(Math.max(1, index), 2) * count)))
            var through = skinSite(entry.config, cloth.rest, cloth.normal)
            if (through) return through
        }
        var center = sampledSurface(spec, index)
        if (Array.isArray(spec.boneRestPos) && spec.boneRestPos.length && point(spec.boneRestPos[0])) {
            var anchor = spec.boneRestPos[index % spec.boneRestPos.length]
            center = [center[0] + (anchor[0] - center[0]) * 0.35, center[1], center[2] + (anchor[2] - center[2]) * 0.35]
        }
        if (entry.config.skinSurface) return nearestSample(entry.config.skinSurface, center).rest
        return entry.config.skinBounds ? inside(center, entry.config.skinBounds, 0) : center
    }
    function addBlood(npc, options) {
        var entry = active(npc)
        if (!entry) return null
        options = options || {}
        var part = developerPart(entry, options.part), count = finite(options.count) ? Number(options.count) : 1
        if (!part || count % 1 !== 0 || count < 1 || count > 12) return null
        var amount = finite(options.amount) ? clamp(Number(options.amount), 0.05, 1) : 0.75
        var depth = Math.max(0.85, Number(woundCfg.skinDepthRadius) || 0.7)
        var state = JSON.parse(JSON.stringify(entry.state))
        for (var i = 0; i < count; i++) {
            if (state.bloodStains.length >= maxBloodStains) state.bloodStains.shift()
            var serial = state.nextBloodId++, center = developerCenter(entry, part, serial)
            state.bloodStains.push({id:'b' + serial, part:part, center:center, radii:[0.46,0.52,depth], amount:amount,
                seed:(serial * 1103515245) | 0, material:entry.config.parts[part].woundMaterial})
        }
        return commit(entry, state, damageWeights(entry))
    }
    function clearBlood(npc) {
        var entry = active(npc)
        if (!entry) return null
        var state = JSON.parse(JSON.stringify(entry.state))
        state.bloodStains = []
        var result = commit(entry, state, damageWeights(entry))
        if (result) Canvas.clearChannels(npc,entry.model,Canvas.CHANNEL_BLOOD)
        return result
    }
    function clearPaint(npc) {
        var entry = active(npc)
        if (!entry) return null
        Canvas.clearChannels(npc,entry.model,Canvas.CHANNEL_PAINT)
        return readOnly(snapshot(entry))
    }
    function addWound(npc, options) {
        var entry = active(npc)
        if (!entry) return null
        options = options || {}
        var part = developerPart(entry, options.part), kind = options.kind || 'cut'
        var count = finite(options.count) ? Number(options.count) : 1
        if (!part || ['cut','bruise','burn','puncture'].indexOf(kind) < 0 || count % 1 !== 0 || count < 1 || count > 12) return null
        var severity = finite(options.severity) ? clamp(Number(options.severity), 0.05, 1) : 0.75
        var state = JSON.parse(JSON.stringify(entry.state)), oldBlood = JSON.parse(JSON.stringify(state.bloodStains))
        var oldNextBlood = state.nextBloodId, style = {injuryKind:kind, radii:[0.42,0.18,0.12]}
        for (var i = 0; i < count; i++) {
            var taken = state.injuries.filter(function (injury) { return injury.part === part })
                .map(function (injury) { return injury.center })
            addInjury(state, part, developerCenter(entry, part, state.nextInjuryId, taken), style, severity, 1,
                gameTime(npc), entry.config.parts[part].woundMaterial)
        }
        if (options.withBlood !== true) { state.bloodStains = oldBlood; state.nextBloodId = oldNextBlood }
        return commit(entry, state, damageWeights(entry))
    }
    function clearWounds(npc) {
        var entry = active(npc)
        if (!entry) return null
        var state = JSON.parse(JSON.stringify(entry.state))
        state.injuries = []
        state.wraps = []
        return commit(entry, state, damageWeights(entry))
    }
    function exportGarmentDamage(npc, variant) {
        var entry = active(npc), id = null
        if (!entry || typeof variant !== 'string') return null
        Object.keys(entry.config.parts).some(function (partId) {
            if (entry.config.parts[partId].garmentVariant !== variant) return false
            id = partId
            return true
        })
        if (!id || entry.state.parts[id].hiddenByDamage) return null
        var part = entry.config.parts[id], row = entry.state.parts[id]
        var holes = entry.state.holes.filter(function (hole) { return hole.part === id }).map(function (hole) {
            var carried = {center: hole.center.slice(), radii: hole.radii.slice(), strength: hole.strength,
                jagged: hole.jagged, edgeWidth: hole.edgeWidth, edgeRgb: hole.edgeRgb,
                seed: hole.seed, wear: hole.wear}
            if (hole.normal) { carried.normal = hole.normal.slice(); carried.half = hole.half }
            return carried
        })
        var item = {version: 1, variant: variant, maxDurability: part.maxDurability, durability: row.durability, holes: holes}
        if (row.erosion) item.erosion = row.erosion
        var json = JSON.stringify(item)
        // Item NBT strings are capped at 65535 bytes; keep the newest holes that fit.
        while (holes.length && utf8Length(json) > garmentBudget) {
            holes.splice(0, Math.max(1, Math.ceil(holes.length * 0.1)))
            json = JSON.stringify(item)
        }
        return json
    }
    function decodeGarmentDamage(entry, id, raw) {
        var part = entry.config.parts[id], saved
        if (part.damageable === false || !part.garmentVariant || typeof raw !== 'string' || raw.length > garmentBudget) return null
        try { saved = JSON.parse(raw) } catch (invalid) { return null }
        if (!saved || saved.version !== 1 || saved.variant !== part.garmentVariant
                || Number(saved.maxDurability) !== part.maxDurability
                || !finite(saved.durability) || saved.durability < 0 || saved.durability > part.maxDurability
                || !Array.isArray(saved.holes) || saved.holes.length > maxHoles) return null
        var holes = []
        for (var i = 0; i < saved.holes.length; i++) {
            var hole = saved.holes[i]
            if (!hole || !point(hole.center) || !point(hole.radii)
                    || !hole.radii.every(function (value) { return value > 0 && value <= 6 })
                    || !finite(hole.strength) || hole.strength <= 0 || hole.strength > 1
                    || !finite(hole.jagged) || hole.jagged < 0 || hole.jagged > 1
                    || !finite(hole.edgeWidth) || hole.edgeWidth < 0 || hole.edgeWidth > 0.5
                    || !finite(hole.edgeRgb) || hole.edgeRgb % 1 !== 0 || hole.edgeRgb < 0 || hole.edgeRgb > 0xffffff
                    || !finite(hole.seed) || hole.seed % 1 !== 0
                    || !finite(hole.wear) || hole.wear < 0 || hole.wear > part.maxDurability) return null
            holes.push(onSurface(part, {center: inside(hole.center, part.restBounds, 0), radii: hole.radii.slice(),
                strength: hole.strength, jagged: hole.jagged, edgeWidth: hole.edgeWidth,
                edgeRgb: hole.edgeRgb, seed: hole.seed | 0, wear: hole.wear}, hole.normal, hole.half))
        }
        return {durability: saved.durability, holes: holes, erosion:readErosion(entry.model,id,saved.erosion,part.maxDurability)}
    }
    function applyGarmentDamage(entry, id, raw, weights) {
        var saved = decodeGarmentDamage(entry, id, raw)
        if (!saved) return false
        var state = JSON.parse(JSON.stringify(entry.state)), part = entry.config.parts[id]
        state.parts[id] = {durability: saved.durability, hiddenByDamage: false}
        if (entry.burning) delete entry.burning[id]
        if (saved.erosion) state.parts[id].erosion = saved.erosion
        state.holes = state.holes.filter(function (hole) { return hole.part !== id })
        saved.holes.forEach(function (hole) {
            if (state.holes.length >= maxHoles) state.holes.shift()
            var serial = state.nextId++
            var restored = {id: 'h' + serial, part: id, materials: part.materials, center: hole.center,
                radii: hole.radii, strength: hole.strength, jagged: hole.jagged, edgeWidth: hole.edgeWidth,
                edgeRgb: hole.edgeRgb, seed: hole.seed, wear: hole.wear}
            if (hole.normal) { restored.normal = hole.normal; restored.half = hole.half }
            state.holes.push(restored)
        })
        return !!commit(entry, state, weights)
    }
    function findHoles(npc, rest, radius, part) {
        var state = getState(npc)
        if (!state || !point(rest) || !finite(radius) || radius < 0) return Object.freeze([])
        var matches = []
        state.holes.forEach(function (hole) {
            if (part && part !== hole.part) return
            var d = distance2(hole.center, rest)
            if (d <= radius * radius) matches.push({hole: hole, distance: Math.sqrt(d)})
        })
        matches.sort(function (a, b) { return a.distance - b.distance })
        return immutable(matches)
    }
    function shrink(hole, fraction) {
        hole.strength *= fraction
        hole.wear *= fraction
        hole.radii = hole.radii.map(function (r) { return r * Math.pow(fraction, 0.25) })
    }
    function mendHole(npc, holeId, amount) {
        var entry = active(npc)
        if (!entry || !finite(amount) || amount <= 0) return null
        var state = JSON.parse(JSON.stringify(entry.state)), weights = damageWeights(entry)
        for (var i = 0; i < state.holes.length; i++) {
            var hole = state.holes[i]
            if (hole.id !== holeId || hidden(entry, state, hole.part, weights)) continue
            var remaining = Math.max(0, hole.strength - amount), row = state.parts[hole.part]
            var fraction = remaining < 0.0001 ? 0 : remaining / hole.strength
            row.durability = durability(row.durability + hole.wear * (1 - fraction), entry.config.parts[hole.part].maxDurability)
            if (fraction) shrink(hole, fraction)
            else state.holes.splice(i, 1)
            return commit(entry, state, weights)
        }
        return null
    }
    // Mends a connected tear in one commit. The strongest hole loses `amount`; the others shrink by the same
    // fraction, so the tear closes as one and every hole gives back its own wear.
    function mendHoles(npc, holeIds, amount) {
        var entry = active(npc)
        if (!entry || !finite(amount) || amount <= 0 || !Array.isArray(holeIds) || !holeIds.length) return null
        var state = JSON.parse(JSON.stringify(entry.state)), weights = damageWeights(entry), wanted = Object.create(null)
        holeIds.forEach(function (id) { wanted[String(id)] = true })
        var members = state.holes.filter(function (hole) { return wanted[hole.id] && !hidden(entry, state, hole.part, weights) })
        if (!members.length) return null
        var strongest = Math.max.apply(null, members.map(function (hole) { return hole.strength }))
        var fraction = Math.max(0, 1 - amount / strongest)
        members.forEach(function (hole) {
            var row = state.parts[hole.part], keep = hole.strength * fraction < 0.0001 ? 0 : fraction
            row.durability = durability(row.durability + hole.wear * (1 - keep), entry.config.parts[hole.part].maxDurability)
            if (keep) shrink(hole, keep)
            else hole.closed = true
        })
        state.holes = state.holes.filter(function (hole) { return !hole.closed })
        return commit(entry, state, weights)
    }
    function findInjuries(npc, rest, radius) {
        var state = getState(npc)
        if (!state || !point(rest) || !finite(radius) || radius < 0) return Object.freeze([])
        return immutable(state.injuries.map(function (injury) {
            return {injury: injury, distance: Math.sqrt(distance2(injury.center, rest))}
        }).filter(function (entry) { return entry.distance <= radius })
            .sort(function (a, b) { return a.distance - b.distance }))
    }
    function findBloodStains(npc, rest, radius) {
        var state = getState(npc)
        if (!state || !point(rest) || !finite(radius) || radius < 0) return Object.freeze([])
        return immutable(state.bloodStains.map(function (stain) {
            return {stain: stain, distance: Math.sqrt(distance2(stain.center, rest))}
        }).filter(function (entry) { return entry.distance <= radius })
            .sort(function (a, b) { return a.distance - b.distance }))
    }
    // The skin-sample graph of a model (startup_scripts/skin_paths.js), built once.
    function skinGraph(model, material) {
        var surface = woundSurface(model, material)
        if (!surface || !global.restSkinPath) return null
        if (!surface.skinGraph) surface.skinGraph = global.restSkinPath.graph(surface.surface,model.wrapMeshes,material)
        return surface.skinGraph
    }
    // The band a wrap from `from` to `to` lays along the skin ({points, normals, length}, at most maxLength long), or
    // null when the NPC has no skin samples or the two points lie on separate skin (a clothed gap between them).
    function wrapPath(npc, from, to, maxLength, material) {
        var entry = active(npc), graph = entry && skinGraph(entry.config, material), paths = global.restSkinPath
        if (!graph || !point(from) || !point(to)) return null
        return paths.trace(graph, null, from, to, maxLength)
    }
    function validBand(band) {
        if (!band || !Array.isArray(band.points) || !Array.isArray(band.normals)) return false
        var n = band.points.length
        return n >= 6 && n <= 96 && n % 3 === 0 && band.normals.length === n && band.points.every(finite) && band.normals.every(finite)
    }
    // A wound's drawn shape on the skin (as syncDecals draws it), for how much of it wraps cover.
    function woundShape(model, injury) {
        // With the skin it is drawn on and its depth radius, so coverage follows the skin's curve (skin_paths coverage).
        var surface = woundSurface(model, injury.material)
        return {center: injury.center, normal: woundNormal(model, injury), radii: decalRadii(injury), kind: injury.kind,
            seed: (Number(injury.id.slice(1)) * 13) | 0, skin: surface ? surface.surface : null,
            depth: Number(injury.radii[2]) || 0}
    }
    function canBandage(injury) { return bandageKinds.indexOf(injury.kind) >= 0 }
    // How fast a wound heals, as a share of the bandaged rate (wounds.bandageHealPerInterval), before any cold
    // compress (healWounds adds that for the time it was cool).
    function healRate(injury) {
        if (!canBandage(injury)) return unaidedHealRate * (1 - wrapPenalty * (injury.coverage || 0))
        var covered = injury.coverage || 0
        return covered >= fullHealCoverage ? 1 : openHealRate + (1 - openHealRate) * covered / fullHealCoverage
    }
    // Share of the wound already healed: severity drops from its worst (peak) to nothing.
    function healProgress(injury) {
        var peak = injury.peak || injury.severity
        return peak > 0 ? Math.round(clamp(1 - injury.severity / peak, 0, 1) * 100) / 100 : 0
    }
    // Every commit: each wound's covered share of its drawn area (all wraps together), whether that counts as bandaged,
    // and its healing clock starting when it starts healing. A bandage laid over wounds (all strips of one chain,
    // wrapGroups) comes off whole once none of its strips lies on a wound any more; one laid on unhurt skin stays until
    // taken off.
    function coverWounds(model, state, now) {
        var paths = global.restSkinPath, wraps = state.wraps || [], live = Object.create(null), byMaterial = Object.create(null)
        var groups = wrapGroups(wraps), covering = Object.create(null)
        wraps.forEach(function (wrap, index) {
            var key = wrap.material || ''
            ;(byMaterial[key] || (byMaterial[key] = [])).push(index)
            if (wrap.covers && wrap.covers.length) covering[groups[index]] = true
        })
        state.injuries.forEach(function (injury) {
            var before = healRate(injury)
            var indices = own(byMaterial, injury.material || '')
            var surfaceWraps = indices && indices.map(function (index) { return wraps[index] })
            var result = surfaceWraps && paths ? paths.coverage(woundShape(model, injury), surfaceWraps) : null
            injury.coverage = result ? Math.round(result.fraction * 100) / 100 : 0
            if (result) result.touched.forEach(function (at) { live[groups[indices[at]]] = true })
            injury.bandaged = canBandage(injury) && injury.coverage >= fullHealCoverage
            if (before <= 0 && healRate(injury) > 0) injury.lastHealTick = now
            if (!finite(injury.peak) || injury.peak < injury.severity) injury.peak = injury.severity
        })
        if (wraps.length) state.wraps = wraps.filter(function (wrap, index) {
            return !covering[groups[index]] || live[groups[index]]
        })
        // Blood on wraps goes with them.
        if (state.wrapStains && state.wrapStains.length) state.wrapStains = state.wrapStains.filter(function (stain) {
            return !!paths && state.wraps.some(function (wrap) {
                return wrap.material === stain.material && paths.distanceTo(wrap.points, stain.center) <= wrap.halfWidth + stain.radius
            })
        })
    }
    // Lays wraps (bands from wrapPath, or one bandage chain's chainBands) on the NPC in one change. Returns {wraps: ids,
    // covered: ids of the wounds they lie on, wounds: [woundReport] for those after laying them} or null. The oldest
    // wraps give way past wounds.bandage.maxWraps.
    function addWraps(npc, bands, material) {
        var entry = active(npc)
        if (!entry || (material && !own(entry.config.woundSurfaces, material)) || !Array.isArray(bands) || !bands.length || bands.length > 64 || !bands.every(validBand) || !global.restSkinPath) return null
        var alreadyBandaged = entry.state.injuries.filter(function (injury) { return injury.bandaged }).map(function (injury) { return injury.id })
        var state = JSON.parse(JSON.stringify(entry.state)), now = gameTime(npc), covered = [], ids = [], laid = []
        var chain = 'r' + state.nextWrapId
        bands.forEach(function (band) {
            var alone = [{points: band.points, normals: band.normals, halfWidth: wrapHalfWidth}]
            state.injuries.forEach(function (injury) {
                if (injury.material !== material || global.restSkinPath.coverage(woundShape(entry.config, injury), alone).fraction <= 0) return
                if (covered.indexOf(injury.id) < 0) covered.push(injury.id)
            })
            if (state.wraps.length >= maxWraps) state.wraps.shift()
            var wrap = {id: 'r' + state.nextWrapId++, points: band.points.slice(), normals: band.normals.slice(),
                halfWidth: wrapHalfWidth, covers: null, at: now, chain: chain, material: material}
            state.wraps.push(wrap)
            laid.push(wrap)
            ids.push(wrap.id)
        })
        // The strips of one bandage share what it was laid over.
        laid.forEach(function (wrap) { wrap.covers = covered.slice() })
        if (!commit(entry, state, damageWeights(entry))) return null
        var wounds = entry.state.injuries.filter(function (injury) { return covered.indexOf(injury.id) >= 0 }).map(woundReport)
        var newlyBandaged = wounds.filter(function (wound) { return wound.bandaged && alreadyBandaged.indexOf(wound.id) < 0 })
            .map(function (wound) { return wound.id })
        return {wraps: ids, covered: covered.slice(), wounds: wounds, newlyBandaged: newlyBandaged}
    }
    function woundReport(injury) {
        return {id: injury.id, kind: injury.kind, part: injury.part, coverage: injury.coverage || 0, heal: healProgress(injury),
            bandaged: !!injury.bandaged, bandageable: canBandage(injury), cooledUntil: injury.cooledUntil || 0,
            salvedUntil: injury.salvedUntil || 0, careCredited: !!injury.careCredited}
    }
    // Wounds of `material` whose drawn area is within `reach` of `rest`, as [woundReport] (a brush checking what it
    // scrubs over).
    function woundsAt(npc, rest, reach, material) {
        var entry = active(npc)
        if (!entry || !point(rest)) return []
        var extra = finite(reach) ? clamp(Number(reach), 0, 2) : 0.3
        var surfaceMaterial = own(entry.config.woundSurfaces, material) ? material : undefined
        return entry.state.injuries.filter(function (injury) {
            if (injury.material !== surfaceMaterial) return false
            var r = decalRadii(injury), size = Math.max(r[0], r[1]) + extra
            return distance2(injury.center, rest) <= size * size
        }).map(woundReport)
    }
    // Marks the given wounds' first full bandaging as credited and returns the ids that were not yet: a wrap taken
    // off and laid again does not count twice.
    function creditBandaged(npc, ids) {
        var entry = active(npc)
        if (!entry || !Array.isArray(ids)) return []
        var fresh = []
        entry.state.injuries.forEach(function (injury) {
            if (ids.indexOf(injury.id) < 0 || !injury.bandaged || injury.careCredited) return
            injury.careCredited = true
            fresh.push(injury.id)
        })
        if (fresh.length) save(entry)
        return fresh
    }
    // Ointment rubbed on at `rest`: every wound whose drawn area is within `reach` and is not already bandaged stays
    // salved for `ticks` (default wounds.salve.ticks) from now. Called every contact
    // frame; saves and syncs at most once a second. Returns {salved: [woundReport], covered: wounds there it could not
    // reach under their wraps}.
    function salveWounds(npc, rest, reach, ticks, material) {
        var entry = active(npc)
        if (!entry || !point(rest)) return {salved: [], covered: 0}
        var add = finite(ticks) && ticks > 0 ? Number(ticks) : salveTicks
        var now = gameTime(npc), salved = [], covered = 0, extra = finite(reach) ? clamp(Number(reach), 0, 2) : 0.3
        var surfaceMaterial = own(entry.config.woundSurfaces, material) ? material : undefined
        entry.state.injuries.forEach(function (injury) {
            if (injury.material !== surfaceMaterial) return
            var r = decalRadii(injury), size = Math.max(r[0], r[1]) + extra
            if (distance2(injury.center, rest) > size * size) return
            if ((injury.coverage || 0) >= fullHealCoverage) { covered++; return }
            // A fresh coat lasts 	icks from now; rubbing on more does not stack past that.
            if (!finite(injury.salvedUntil) || injury.salvedUntil < now + add) injury.salvedUntil = now + add
            salved.push(woundReport(injury))
        })
        if (salved.length && !(now - (entry.salveSavedAt || -Infinity) < 20)) {
            entry.salveSavedAt = now
            save(entry)
            sync(entry)
        }
        return {salved: salved, covered: covered}
    }
    function salveBonus(injury) { return canBandage(injury) ? salveOpenBonus : salveSoreBonus }
    // A cold compress (cold items, a wet brush) touching the skin at `rest`: burns and bruises whose drawn area is
    // within `reach` stay cool for `ticks` longer (at most wounds.cold.maxTicks ahead), healing wounds.cold.healBonus
    // times faster meanwhile. Called every contact frame, so it changes the state in place and saves and syncs at most
    // once a second. Returns [woundReport] of the wounds it cooled ([] when there is none there).
    function coolWounds(npc, rest, reach, ticks, material) {
        var entry = active(npc)
        if (!entry || !point(rest) || !finite(ticks) || ticks <= 0) return []
        var now = gameTime(npc), cooled = [], extra = finite(reach) ? clamp(Number(reach), 0, 2) : 0.3
        var surfaceMaterial = own(entry.config.woundSurfaces, material) ? material : undefined
        entry.state.injuries.forEach(function (injury) {
            if (canBandage(injury) || injury.material !== surfaceMaterial) return
            var r = decalRadii(injury), size = Math.max(r[0], r[1]) + extra
            if (distance2(injury.center, rest) > size * size) return
            if (!finite(injury.cooledUntil) || injury.cooledUntil < now) injury.cooledUntil = now
            injury.cooledUntil = Math.min(now + coldMaxTicks, injury.cooledUntil + ticks)
            cooled.push(woundReport(injury))
        })
        if (cooled.length && !(now - (entry.coolSavedAt || -Infinity) < 20)) {
            entry.coolSavedAt = now
            save(entry)
            sync(entry)
        }
        return cooled
    }
    // Takes off the whole bandage nearest `rest` (within a strip's band plus `reach`, default wounds.bandage.removeReach):
    // every strip of its chain (wrapGroups), cut pieces included, so no part of it stays behind. A click that misses
    // every wrap of `material` (over another surface's cloth, or on a gap fill between strips) takes the nearest wrap
    // on any surface. The wounds under it lose its cover. Returns {wrap: first strip id, chain, strips: how many came
    // off, uncovered: ids of the wounds no longer bandaged} or null.
    function removeWrapAt(npc, rest, reach, material) {
        var entry = active(npc)
        if (!entry || !point(rest) || !global.restSkinPath) return null
        var extra = finite(reach) ? clamp(Number(reach), 0, 2) : wrapRemoveReach, wraps = entry.state.wraps
        var best = nearestWrap(wraps, rest, extra, material, true)
        if (best < 0) best = nearestWrap(wraps, rest, extra, material, false)
        if (best < 0) return null
        var groups = wrapGroups(wraps), group = groups[best]
        var state = JSON.parse(JSON.stringify(entry.state)), removed = []
        state.wraps = state.wraps.filter(function (wrap, index) {
            if (groups[index] !== group) return true
            removed.push(wrap)
            return false
        })
        var wasBandaged = Object.create(null)
        entry.state.injuries.forEach(function (injury) { if (injury.bandaged) wasBandaged[injury.id] = true })
        if (!commit(entry, state, damageWeights(entry))) return null
        var uncovered = entry.state.injuries.filter(function (injury) { return wasBandaged[injury.id] && !injury.bandaged })
            .map(function (injury) { return injury.id })
        return {wrap: removed[0].id, chain: removed[0].chain || removed[0].id, strips: removed.length, uncovered: uncovered}
    }
    // Index of the strip whose band passes nearest `rest` within `extra`, of `material` only (sameSurface) or of any.
    function nearestWrap(wraps, rest, extra, material, sameSurface) {
        var best = -1, least = Infinity
        wraps.forEach(function (wrap, index) {
            if (sameSurface && wrap.material !== material) return
            var d = global.restSkinPath.distanceTo(wrap.points, rest) - wrap.halfWidth
            if (d <= extra && d < least) { least = d; best = index }
        })
        return best
    }
    // Which bandage each strip belongs to, as one key per wrap: its chain (the strips laid together and the pieces
    // cuts left of them). Wraps saved before chains were recorded read back each as its own chain; the strips one
    // bandage laid then share the tick it was laid at and its surface.
    function wrapGroups(wraps) {
        var named = Object.create(null)
        wraps.forEach(function (wrap) { if (wrap.chain && wrap.chain !== wrap.id) named[wrap.chain] = true })
        return wraps.map(function (wrap) {
            var chain = wrap.chain || wrap.id
            if (chain !== wrap.id || named[chain]) return 'c:' + chain
            return 'a:' + wrap.at + '/' + (wrap.material || '')
        })
    }
    function cleanBlood(npc, stainId, amount) {
        var entry = active(npc)
        if (!entry || !nonEmptyString(stainId) || !finite(amount) || amount <= 0) return null
        var state = JSON.parse(JSON.stringify(entry.state)), changed = false
        for (var i = 0; i < state.bloodStains.length; i++) {
            var stain = state.bloodStains[i]
            if (stain.id !== stainId) continue
            stain.amount -= amount
            if (stain.amount <= 0.02) state.bloodStains.splice(i, 1)
            changed = true
            break
        }
        return changed ? commit(entry, state, damageWeights(entry)) : null
    }
    // Wounds heal by wounds.bandageHealPerInterval of severity per wounds.bandageHealIntervalTicks, times healRate.
    function healWounds(state, now) {
        var period = Math.max(1, Number(woundCfg.bandageHealIntervalTicks) || 1200)
        var perPeriod = clamp(Number(woundCfg.bandageHealPerInterval) || 0.025, 0.001, 1)
        var changed = false
        state.injuries = state.injuries.filter(function (injury) {
            var rate = healRate(injury)
            if (rate <= 0) return true
            if (!finite(injury.lastHealTick) || injury.lastHealTick <= 0 || now < injury.lastHealTick) {
                injury.lastHealTick = now
                changed = true
                return true
            }
            var periods = Math.floor((now - injury.lastHealTick) / period)
            if (periods <= 0) return true
            var previous = injury.severity, from = injury.lastHealTick, to = from + periods * period
            // A cold compress counts for the ticks it kept the wound cool in this span.
            var cool = !canBandage(injury) && finite(injury.cooledUntil) ? Math.max(0, Math.min(to, injury.cooledUntil) - from) : 0
            // Ointment likewise, for the ticks it was on; with a cold compress the two bonuses add up.
            var salved = finite(injury.salvedUntil) ? Math.max(0, Math.min(to, injury.salvedUntil) - from) : 0
            var remaining = Math.max(0, previous - perPeriod * rate * (periods + (coldHealBonus - 1) * cool / period +
                (salveBonus(injury) - 1) * salved / period))
            injury.lastHealTick += periods * period
            if (remaining <= 0.01) {
                changed = true
                return false
            }
            var scale = Math.pow(remaining / previous, 0.25)
            injury.radii = injury.radii.map(function (radius) { return radius * scale })
            injury.severity = remaining
            changed = true
            return true
        })
        return changed
    }
    function advanceHealing(entry, now) {
        // Runs every tick: copy the state only when some healing wound has a period due.
        var period = Math.max(1, Number(woundCfg.bandageHealIntervalTicks) || 1200)
        if (!entry.state || !entry.state.injuries.some(function (injury) {
            return healRate(injury) > 0 && (!finite(injury.lastHealTick) || injury.lastHealTick <= 0 ||
                now < injury.lastHealTick || now - injury.lastHealTick >= period)
        })) return null
        var state = JSON.parse(JSON.stringify(entry.state))
        if (!healWounds(state, now)) return null
        return commit(entry, state, damageWeights(entry))
    }
    function potionTreat(npc, chanceRoll, indexRoll) {
        var entry = active(npc)
        if (!entry || !entry.state.injuries.length) return null
        var chance = finite(woundCfg.potionChance) ? clamp(Number(woundCfg.potionChance), 0, 1) : 0.35
        var roll = finite(chanceRoll) ? clamp(chanceRoll, 0, 0.999999999) : Math.random()
        if (roll >= chance) return false
        var pick = finite(indexRoll) ? clamp(Math.floor(indexRoll * entry.state.injuries.length), 0, entry.state.injuries.length - 1) :
            Math.floor(Math.random() * entry.state.injuries.length)
        var state = JSON.parse(JSON.stringify(entry.state))
        state.injuries.splice(pick, 1)
        return commit(entry, state, damageWeights(entry))
    }
    function verify(npc, report) {
        var before = getState(npc)
        if (!before) throw new Error('目标未绑定已配置战损的模型')
        var entry = entries[String(npc.uuid)], model = entry.config, partIds = Object.keys(model.parts)
        var data = npc.getPersistentData(), savedTag = data.get(nbtKey), savedState = entry.state
        if (savedTag != null) savedTag = savedTag.copy()
        report.model = before.model
        report.parts = partIds.length
        report.materials = Object.keys(model.materialPart).length
        report.bodyMorphTransitionApi = typeof Morphs.getMorphWeights === 'function' &&
            typeof Morphs.setMorphWeights === 'function' && typeof Morphs.clearMorphWeight === 'function'
        if (!report.bodyMorphTransitionApi || !report.parts || !report.materials)
            throw new Error('服务端形态接口或衣料配置缺失')

        var id = partIds[0], part = model.parts[id]
        var reference = cfg.damageReference || Math.max(1, Number(npc.getMaxHealth()))
        // Keep the probe below detachment and penetration thresholds.
        var damage = Math.min(20, reference * cfg.penetrationThreshold / 2,
            reference * part.maxDurability * 0.2 / (perReference * Math.max(1, wearFactor(part, styleFor(undefined, null)))))
        report.part = id
        report.damage = damage
        try {
            // Exercise the live entity's damage and NBT paths without publishing synthetic effects.
            entry.verifying = true
            entry.state = fresh(entry.model)
            var hit = apply(entry, {part: id, damage: damage})
            if (!hit || !(hit.parts[id].durability < part.maxDurability))
                throw new Error('模拟命中未降低耐久')
            var hole = hit.holes[0]
            if (!hole || hole.part !== id || !load(npc, entry.model).holes.some(function (h) { return h.id === hole.id }))
                throw new Error('模拟命中未生成并保存破口')
            report.hole = hole.id
            var mended = mendHole(npc, hole.id, hole.strength)
            if (!mended || mended.holes.length || load(npc, entry.model).holes.length ||
                    mended.parts[id].durability !== part.maxDurability)
                throw new Error('缝补后破口或耐久未恢复')
        } finally {
            entry.state = savedState
            delete entry.verifying
            if (savedTag != null) data.put(nbtKey, savedTag)
            else data.remove(nbtKey)
            sync(entry)
        }
        if (JSON.stringify(getState(npc)) !== JSON.stringify(before))
            throw new Error('原始战损快照恢复后不一致')
    }
    function mendPart(npc, id, amount) {
        var entry = active(npc), part = entry && own(entry.config.parts, id)
        if (!part || !finite(amount) || amount <= 0) return null
        var weights = damageWeights(entry)
        if (hidden(entry, entry.state, id, weights)) return null
        var state = JSON.parse(JSON.stringify(entry.state)), row = state.parts[id]
        var remaining = part.maxDurability - (row.erosion ? row.erosion.wear : 0)
        var loss = remaining - row.durability
        if (loss <= 0 && !state.holes.some(function (h) { return h.part === id })) return null
        var fraction = loss > 0 ? Math.max(0, 1 - amount / loss) : 0
        row.durability = Math.min(remaining, row.durability + amount)
        state.holes = state.holes.filter(function (hole) {
            if (hole.part !== id) return true
            if (fraction * hole.strength < 0.0001) return false
            shrink(hole, fraction)
            return true
        })
        return commit(entry, state, weights)
    }
    function repairDamaged(npc) {
        var entry = active(npc)
        if (!entry) return null
        var state = JSON.parse(JSON.stringify(entry.state))
        Object.keys(state.parts).forEach(function (id) {
            if (!state.parts[id].hiddenByDamage) {
                state.parts[id].durability = entry.config.parts[id].maxDurability
                delete state.parts[id].erosion
            }
        })
        state.holes = state.holes.filter(function (hole) { return state.parts[hole.part].hiddenByDamage })
        var result = commit(entry, state, damageWeights(entry))
        if (result) entry.generation++
        return result
    }
    function repairAll(npc) {
        var entry = active(npc)
        if (!entry) return null
        var state = fresh(entry.model)
        state.nextId = entry.state.nextId
        var oldBurning = entry.burning
        entry.burning = null
        var result = commit(entry, state, Morphs.getMorphWeights(npc, entry.model))
        if (result) entry.generation++
        else entry.burning = oldBurning
        return result
    }

    function onWear(fact) {
        var rule = String(fact.get('ruleId')), model = String(fact.get('model'))
        var modelCfg = modelConfig(model)
        if (!modelCfg || !Array.isArray(modelCfg.clothesProfileIds) ||
                modelCfg.clothesProfileIds.indexOf(String(fact.get('profileId'))) < 0 ||
                String(fact.get('gesture')) !== 'item_use') return
        var id = own(modelCfg.wearRulePart, rule), part = id && own(modelCfg.parts, id)
        if (!part) return

        // Item use completes on the server thread with the actor and target in the same level.
        var server = Utils.server
        var player = server && server.getPlayerList().getPlayer(UUID.fromString(String(fact.get('player'))))
        var npc = player && player.level.getEntity(UUID.fromString(String(fact.get('target'))))
        var entry = npc && active(npc)
        if (!entry || entry.model !== model) return
        var weights = damageWeights(entry), loosen = modelCfg.loosenMorphs ? own(modelCfg.loosenMorphs, id) : null
        if (loosen && weight(weights, loosen) > 0) Morphs.setMorphWeight(npc, model, loosen, 0)
        var itemTag = fact.get('itemTag')
        var damageTag = String(cfg.garmentDamageTag || 'rest_garment_damage')
        var garmentDamage = itemTag && typeof itemTag.getString === 'function' ? String(itemTag.getString(damageTag) || '') : ''
        if (garmentDamage && applyGarmentDamage(entry, id, garmentDamage, weights)) {
            var restoredSnapshot = JSON.parse(garmentDamage)
            syncAfterWear(entry, player)
            console.info('[battle_damage][wear] rule=' + rule + ' part=' + id + ' snapshotHoles=' + restoredSnapshot.holes.length +
                ' stateHoles=' + entry.state.holes.filter(function (hole) { return hole.part === id }).length + ' restored=true')
            return
        }

        var current = entry.state.parts[id]
        var hasPartHoles = entry.state.holes.some(function (hole) { return hole.part === id })
        if (!current.hiddenByDamage && current.durability >= part.maxDurability && !hasPartHoles &&
                !(part.stageMorphs || []).some(function (name) { return weight(weights, name) !== 0 })) {
            syncAfterWear(entry, player)
            console.info('[battle_damage][wear] rule=' + rule + ' part=' + id + ' snapshotHoles=none stateHoles=0 restored=true')
            return
        }
        var state = JSON.parse(JSON.stringify(entry.state))
        state.parts[id] = {durability: part.maxDurability, hiddenByDamage: false}
        state.holes = state.holes.filter(function (hole) { return hole.part !== id })
        // The item-use transition already wrote the hide morph to zero.
        var restored = commit(entry, state, weights)
        if (restored) syncAfterWear(entry, player)
        console.info('[battle_damage][wear] rule=' + rule + ' part=' + id + ' snapshotHoles=none stateHoles=' +
            entry.state.holes.filter(function (hole) { return hole.part === id }).length + ' restored=' + !!restored)
    }

    function registerWear() { Morphs.register(wearListener, onWear) }
    function unregisterWear() { Morphs.unregister(wearListener) }

    // Optional (wear block): a melee blow cuts when the hitter's main-hand item carries one of wear.slashItemTags
    // (swords, axes); bare hands, tools and unarmed mobs stay blunt. wear.damageTypes overrides the damage type
    // table (cactus and berry bushes snag instead of slashing). Without the wear block every melee hit is blunt
    // and cfg.damageTypes alone decides, as before.
    var bladeTags = null
    function slashTags() {
        if (bladeTags) return bladeTags
        bladeTags = []
        var ids = wearCfg && Array.isArray(wearCfg.slashItemTags) ? wearCfg.slashItemTags.filter(nonEmptyString) : []
        if (!ids.length || !own(cfg.styles, 'slash')) return bladeTags
        var TagKey, Registries, Location
        try {
            TagKey = Java.loadClass('net.minecraft.tags.TagKey')
            Registries = Java.loadClass('net.minecraft.core.registries.Registries')
            Location = Java.loadClass('net.minecraft.resources.ResourceLocation')
        } catch (missing) {
            console.warn('[battle_damage] item tags unavailable, melee stays blunt: ' + missing)
            return bladeTags
        }
        ids.forEach(function (id) {
            try { bladeTags.push(TagKey.create(Registries.ITEM, new Location(id))) }
            catch (invalid) { console.warn('[battle_damage] ignoring slash item tag ' + id + ': ' + invalid) }
        })
        return bladeTags
    }
    function meleeStyle(hitter) {
        if (!hitter || typeof hitter.getMainHandItem !== 'function') return 'melee'
        var tags = slashTags()
        if (!tags.length) return 'melee'
        var stack = null
        try {
            stack = hitter.getMainHandItem()
            if (!stack || stack.isEmpty()) return 'melee'
            // ItemStack.is is overloaded (TagKey, Item, Holder, Predicate) and the installed Rhino cannot pick one,
            // even named by signature (the game log still reported the ambiguity). getTags has no overloads: compare
            // the stack's own tag ids instead.
            if (typeof stack.getTags === 'function') {
                var wanted = Object.create(null)
                tags.forEach(function (tag) { wanted[String(tag.location())] = true })
                var held = stack.getTags().toArray()
                // Vanilla streams TagKeys; KubeJS's ItemStack may answer ResourceLocations under the same name.
                for (var h = 0; h < held.length; h++) {
                    var id = held[h] && typeof held[h].location === 'function' ? held[h].location() : held[h]
                    if (wanted[String(id)]) return 'slash'
                }
            } else {
                for (var i = 0; i < tags.length; i++) if (stack.is(tags[i])) return 'slash'
            }
        } catch (error) { warnOnce('tag', '[battle_damage] melee weapon tag check failed, using item classes: ' + error) }
        // Swords and axes by class too: covers modded blades without the tags, and a tag check Rhino cannot resolve.
        try {
            var item = stack && !stack.isEmpty() ? stack.getItem() : null
            if (item && bladeClasses().some(function (type) { return item instanceof type })) return 'slash'
        } catch (error) { warnOnce('class', '[battle_damage] melee weapon class check failed: ' + error) }
        return 'melee'
    }
    var bladeTypes = null, warned = Object.create(null)
    function warnOnce(key, message) { if (!warned[key]) { warned[key] = true; console.warn(message) } }
    function bladeClasses() {
        if (bladeTypes) return bladeTypes
        bladeTypes = []
        var names = wearCfg && Array.isArray(wearCfg.slashItemClasses) ? wearCfg.slashItemClasses :
            ['net.minecraft.world.item.SwordItem', 'net.minecraft.world.item.AxeItem']
        names.filter(nonEmptyString).forEach(function (name) {
            try { bladeTypes.push(Java.loadClass(name)) } catch (missing) {}
        })
        return bladeTypes
    }
    // One line per new (damage type, direct source, weapon, style) combination, to trace a misread hit in game.
    var classified = Object.create(null), classifiedCount = 0
    function logClassification(type, direct, style) {
        if (classifiedCount >= 64) return
        var weapon = ''
        try {
            var hand = direct && typeof direct.getMainHandItem === 'function' ? direct.getMainHandItem() : null
            weapon = hand && !hand.isEmpty() ? String(hand.getItem()) : ''
        } catch (ignored) {}
        var kind = direct ? String(direct.getClass ? direct.getClass().getSimpleName() : typeof direct) : 'none'
        var key = type + '|' + kind + '|' + weapon + '|' + style
        if (classified[key]) return
        classified[key] = true
        classifiedCount++
        var styleDef = style && own(cfg.styles, style)
        console.info('[battle_damage] classify type=' + type + ' direct=' + kind + ' weapon=' + (weapon || '-') +
            ' style=' + style + ' wound=' + (styleDef ? injuryKind(styleDef) : '-'))
    }
    function damageStyle(source, direct, type) {
        if (cfg.ignoredDamageTypes.indexOf(type) >= 0) return null
        var style = wearCfg && wearCfg.damageTypes && typeof wearCfg.damageTypes === 'object' ? own(wearCfg.damageTypes, type) : null
        if (!nonEmptyString(style) || !own(cfg.styles, style)) style = own(cfg.damageTypes, type)
        if (style) return style
        if (source.is(DamageTags.IS_EXPLOSION)) return 'explosion'
        if (source.is(DamageTags.IS_FIRE)) return 'fire'
        if (source.is(DamageTags.IS_PROJECTILE) || direct instanceof Projectile) return direct instanceof Arrow ? 'arrow' : 'projectile'
        var actual = sourceActual(source)
        if (!actual) return null
        // The entity that struck holds the weapon; a non-living direct source (fangs, a block) stays blunt.
        return meleeStyle(direct instanceof Living ? direct : direct ? null : actual)
    }
    function aimedImpact(npc, attacker) {
        if (typeof attacker.getEyePosition !== 'function' || typeof attacker.getLookAngle !== 'function') return null
        var origin = vec(attacker.getEyePosition()), direction = vec(attacker.getLookAngle())
        var length = Math.sqrt(distance2(direction, [0, 0, 0]))
        if (!(length > 0.000001)) return null
        direction = direction.map(function (value) { return value / length })
        var x = Number(npc.getX()), y = Number(npc.getY()), z = Number(npc.getZ())
        var width = Math.max(0.1, Number(npc.getBbWidth ? npc.getBbWidth() : 0.6))
        var height = Math.max(0.1, Number(npc.getBbHeight()))
        var min = [x - width * 0.5 - 0.18, y - 0.08, z - width * 0.5 - 0.18]
        var max = [x + width * 0.5 + 0.18, y + height + 0.08, z + width * 0.5 + 0.18]
        var center = [x, y + height * 0.5, z]
        var maxDistance = Math.max(4.5, Math.sqrt(distance2(origin, center)) + 0.6)
        var enter = 0, exit = maxDistance
        for (var axis = 0; axis < 3; axis++) {
            if (Math.abs(direction[axis]) < 0.000001) {
                if (origin[axis] < min[axis] || origin[axis] > max[axis]) return null
                continue
            }
            var first = (min[axis] - origin[axis]) / direction[axis]
            var last = (max[axis] - origin[axis]) / direction[axis]
            enter = Math.max(enter, Math.min(first, last))
            exit = Math.min(exit, Math.max(first, last))
            if (enter > exit) return null
        }
        if (exit < 0 || enter > maxDistance) return null
        var contactDistance = Math.max(0, enter)
        var endDistance = Math.min(maxDistance, Math.max(contactDistance + 0.15, exit + 0.15))
        var contact = origin.map(function (value, axis) { return value + direction[axis] * contactDistance })
        var end = origin.map(function (value, axis) { return value + direction[axis] * endDistance })
        return {from: origin, to: end, contact: contact}
    }
    function impact(npc, direct, style, source) {
        var x = Number(npc.getX()), y = Number(npc.getY()), z = Number(npc.getZ()), h = Number(npc.getBbHeight())
        var center = [x, y + h * 0.62, z], incoming = source.getSourcePosition()
        var origin = incoming ? vec(incoming) : null, contact = center
        if (direct && direct !== npc) {
            var p = vec(direct.position()), v = vec(direct.getDeltaMovement())
            var speed2 = distance2(v, [0, 0, 0])
            if ((direct instanceof Projectile || style === 'projectile' || style === 'arrow' || style === 'danmaku') && speed2 > 0.000001) {
                var speed = Math.sqrt(speed2)
                // Fast projectiles can report damage before advancing their position to the collision.
                var ahead = ((x - p[0]) * v[0] + (y + h * 0.5 - p[1]) * v[1] + (z - p[2]) * v[2]) / speed
                if (ahead > 1 || ahead < -0.65) p = p.map(function (n, i) { return n + ahead * v[i] / speed })
                return {from: p.map(function (n, i) { return n - 0.8 * v[i] / speed }),
                    to: p.map(function (n, i) { return n + 1.4 * v[i] / speed }), contact: p}
            }
            if (direct instanceof Living) {
                var aimed = aimedImpact(npc, direct)
                if (aimed) return aimed
                origin = vec(direct.getEyePosition())
                contact = center
            } else {
                origin = p
                contact = [x, clamp(p[1], y + h * 0.1, y + h), z]
            }
        }
        if (!origin || distance2(origin, contact) < 0.00001) {
            var yaw = Number(npc.yBodyRot) * PI / 180
            var height = style === 'fire' ? 0.34 : style === 'explosion' ? 0.47 : 0.64
            contact = [x, y + h * height, z]
            origin = [x - Math.sin(yaw), contact[1], z + Math.cos(yaw)]
        }
        var length = Math.sqrt(distance2(origin, contact))
        return {from: lerp(contact, origin, Math.min(1 + 0.6 / length, 2.4 / length)),
            to: lerp(contact, origin, -0.85 / length), contact: contact}
    }
    function localPoint(entry, p) {
        var npc = entry.npc, angle = Number(npc.yBodyRot) * PI / 180
        var dx = p[0] - Number(npc.getX()), dz = p[2] - Number(npc.getZ())
        var scale = 1 / blocksPerUnit(entry)
        return [(dx * Math.cos(angle) + dz * Math.sin(angle)) * scale, (p[1] - Number(npc.getY())) * scale,
            (-dx * Math.sin(angle) + dz * Math.cos(angle)) * scale]
    }
    // Same rule as MmdSkin's EntityHitboxScale: player-sized types keep the model's own proportion, clearly larger
    // or smaller types (minecraft:giant, a chicken) scale by their standing height over the player's 1.8.
    function hitboxScale(npc) {
        if (npc instanceof Player) return 1
        var type = typeof npc.getType === 'function' ? npc.getType() : null
        var height = type && typeof type.getDimensions === 'function' ? Number(type.getDimensions().height) : NaN
        if (!(height > 0) || !isFinite(height)) return null
        var ratio = height / 1.8
        return ratio >= 0.8 && ratio <= 1.25 ? 1 : clamp(ratio, 0.2, 8)
    }
    // Blocks per PMX unit as MmdSkin draws the model: 0.09 x models[].renderScale (the model's size property times
    // its model_configs modelScale, 1 by default) x the hitbox scale, halved for babies. The standing type height
    // is used, so crouching or sleeping never changes the mapping. Entities without a type (test doubles) keep the
    // old fit of fallbackHeight to the current hitbox.
    function blocksPerUnit(entry) {
        var npc = entry.npc, hitbox = hitboxScale(npc)
        if (hitbox === null) return Math.max(0.1, Number(npc.getBbHeight())) / entry.config.fallbackHeight
        var render = finite(entry.config.renderScale) && entry.config.renderScale > 0 ? Number(entry.config.renderScale) : 1
        var baby = typeof npc.isBaby === 'function' && npc.isBaby() ? 0.5 : 1
        return 0.09 * render * hitbox * baby
    }
    function entryFraction(a, b, box) {
        var lo = 0, hi = 1
        for (var i = 0; i < 3; i++) {
            var delta = b[i] - a[i]
            if (Math.abs(delta) < 0.000001) {
                if (a[i] < box[i] || a[i] > box[i + 3]) return null
            } else {
                var t0 = (box[i] - a[i]) / delta, t1 = (box[i + 3] - a[i]) / delta
                lo = Math.max(lo, Math.min(t0, t1))
                hi = Math.min(hi, Math.max(t0, t1))
                if (lo > hi) return null
            }
        }
        return lo
    }
    function fallback(entry, geometry, weights) {
        var a = geometry.from, b = geometry.to, p = geometry.contact
        var side = a.map(function (v, i) { return v - b[i] }), best = null, near = null
        Object.keys(entry.config.parts).forEach(function (id) {
            if (hidden(entry, entry.state, id, weights)) return
            var part = entry.config.parts[id], scale = part.fallbackScale || [1, 1, 1], offset = part.fallbackOffset || [0, 0, 0]
            var start = a.map(function (v, i) { return (v - offset[i]) / scale[i] })
            var end = b.map(function (v, i) { return (v - offset[i]) / scale[i] })
            if (part.surface) {
                var through = raySurface(part, start, end)
                if (through && (!best || through.t < best.t)) best = {part: id, rest: through.rest, t: through.t, side: side}
            } else partSections(part).forEach(function (box) {
                var t = entryFraction(start, end, box)
                if (t !== null && (!best || t < best.t)) best = {part: id, rest: lerp(start, end, t), t: t, side: side}
            })
            var fallbackPoint = p.map(function (v, i) { return (v - offset[i]) / scale[i] })
            var hit = nearestSurface(part, fallbackPoint)
            if (hit.distance2 <= cfg.fallbackReach * cfg.fallbackReach && (!near || hit.distance2 < near.distance2))
                near = {part: id, rest: hit.rest, distance2: hit.distance2, side: side}
        })
        return best || near
    }
    function fromSurface(entry, report, weights) {
        // Bare skin: the hit wounds it directly (settle hands it to hitSkin).
        if ((entry.config.skinMaterials || []).indexOf(String(report.materialName)) >= 0) {
            var under = nearestPartId(entry.config, report.rest)
            return under ? {part: under, rest: report.rest, skin: true} : null
        }
        var id = materialOwner(entry.config, report.materialName, report.rest)
        if (id && !hidden(entry, entry.state, id, weights)) {
            var skinLike = own(entry.config.woundSurfaces, report.materialName) === id
            return {part: id, rest: report.rest, skin: skinLike, material: skinLike ? report.materialName : undefined}
        }
        var best = null
        Object.keys(entry.config.parts).forEach(function (partId) {
            if (entry.config.parts[partId].woundMaterial || hidden(entry, entry.state, partId, weights)) return
            var edge = nearestSurface(entry.config.parts[partId], report.rest)
            if (edge.distance2 <= cfg.edgeReach * cfg.edgeReach && (!best || edge.distance2 < best.distance2))
                best = {part: partId, rest: edge.rest, distance2: edge.distance2, edge: true}
        })
        return best
    }
    function forget(probe) {
        delete pending[probe.token]
        occupied--
        if (--pendingByTarget[probe.targetUuid] === 0) delete pendingByTarget[probe.targetUuid]
    }
    function settle(probe, report) {
        var started = perf ? Date.now() : 0
        var entry = active(probe.entry.npc)
        if (entry !== probe.entry || entry.generation !== probe.generation || probe.event.isCanceled()) return
        var damage = Number(probe.event.getAmount())
        if (!(damage > 0)) return
        var weights = Morphs.getMorphWeights(entry.npc, entry.model)
        var target = report && !report.miss ? fromSurface(entry, report, weights) : null
        if (!report || report.miss) {
            target = probe.fallbackPart && !hidden(entry, entry.state, probe.fallbackPart, weights) ?
                {part: probe.fallbackPart, rest: probe.fallbackRest, side: probe.fallbackSide} :
                fallback(entry, probe.geometry, weights)
        }
        // Fire keeps burning from where it caught: later fire damage spreads that burn instead of a new spot.
        var burn = null
        if (spreadCfg && probe.style === 'fire' && !(target && target.material)) {
            var clock = gameTime(entry.npc), front = entry.fireFront
            var live = front && clock - front.last <= spreadLink && !hidden(entry, entry.state, front.part, weights) &&
                entry.state.holes.some(function (hole) { return hole.id === front.hole })
            if (live) target = {part: front.part, rest: front.rest, side: front.side}
            burn = {at: clock, duration: live ? clamp(clock - front.last, 6, 30) : spreadDuration}
        }
        if (target) {
            var npc = entry.npc, now = [Number(npc.getX()),Number(npc.getY()),Number(npc.getZ())]
            if (target.skin) {
                hitSkin(entry, {part: target.part, rest: target.rest, damage: damage, style: probe.style, side: probe.fallbackSide,
                    world: report.world, exposed: true, material: target.material})
                return
            }
            var motion = now.map(function (v,i) { return v - probe.start[i] })
            if (distance2(motion,[0,0,0]) < 0.0001 && typeof npc.getDeltaMovement === 'function') motion = vec(npc.getDeltaMovement())
            if (!point(motion) || distance2(motion,[0,0,0]) < 0.0001)
                motion = probe.ray.slice(3).map(function (v,i) { return v - probe.ray[i] })
            apply(entry, {part: target.part, rest: target.rest, damage: damage * (target.edge ? 0.45 : 1), motion:motion, combat:true, started:probe.started,
                impactId:probe.visual ? probe.token : undefined, visualSeed:probe.visual ? probe.seed : undefined,
                style: probe.style, world: report && !report.miss ? report.world : probe.contact, side: target.side || probe.fallbackSide,
                burn: burn || undefined})
            if (burn) {
                var lit = entry.state.holes.filter(function (hole) { return hole.burnAt === burn.at && hole.part === target.part })[0]
                entry.fireFront = lit ? {part: target.part, hole: lit.id, rest: lit.center.slice(), side: target.side || probe.fallbackSide,
                    last: burn.at} : null
            }
            if (perf) console.info('[battle_damage] timing part=' + target.part + ' probe=' +
                (report && !report.miss ? 'mesh' : 'fallback') + ' waitMs=' + (started - probe.started) +
                ' settleMs=' + (Date.now() - started))
        }
    }
    var BurnBlockPos = null, BurnFluids = null
    if (cfg.erosion) {
        try {
            BurnBlockPos = Java.loadClass('net.minecraft.core.BlockPos')
            BurnFluids = Java.loadClass('net.minecraft.world.level.material.Fluids')
        } catch (unavailable) {}
    }
    function inWater(npc) { return typeof npc.isInWater === 'function' && npc.isInWater() }
    // Lava leaves an entity alight for a while after it steps out (vanilla 15 s). Those flames belong to the burn.
    function afterburnUntil(npc, now) {
        var left = typeof npc.getRemainingFireTicks === 'function' ? Number(npc.getRemainingFireTicks()) : NaN
        return now + (left > 0 ? left : 300)
    }
    function contactMask(entry, rule, field, source) {
        var npc = entry.npc, level = npc.level
        if (!BurnBlockPos || !BurnFluids || typeof level.getBlockState !== 'function' ||
                (source === 'hot_floor' && rule.contact !== 'floor')) return 0
        var angle = Number(npc.yBodyRot) * PI / 180, cos = Math.cos(angle), sin = Math.sin(angle)
        var scale = blocksPerUnit(entry)
        var base = [Number(npc.getX()),Number(npc.getY()),Number(npc.getZ())]
        var mask = 0
        field.contacts.forEach(function (points, i) {
            var touches = points.some(function (p) {
                var x = base[0] + (p[0] * cos - p[2] * sin) * scale
                var z = base[2] + (p[0] * sin + p[2] * cos) * scale
                var y = source === 'hot_floor' ? Math.floor(base[1] + 0.002) - 1 : base[1] + p[1] * scale + 0.025
                var pos = BurnBlockPos.containing(x,y,z)
                if (source === 'hot_floor')
                    return String(level.getBlockState(pos).getBlock().builtInRegistryHolder().key().location()) === 'minecraft:magma_block'
                var fluid = level.getFluidState(pos)
                return fluid.getType().isSame(BurnFluids.LAVA) && y <= Math.floor(y) + Number(fluid.getHeight(level,pos))
            })
            if (touches) mask |= 1 << i
        })
        return mask
    }
    function burnPacket(entry, id, state, fire, eventTime) {
        var packet = {entityId:Number(entry.npc.getId()),targetUuid:String(entry.npc.uuid),model:entry.model,
            dimension:entry.dimension,part:id,progress:state.progress,active:fire.mask,
            rate:fire.rate,tick:tick(entry.npc),clock:gameTime(entry.npc)}
        if (perf && eventTime) packet.started = eventTime
        viewers(entry.npc).forEach(function (player) { send(player,'erosion',packet) })
    }
    function ignite(entry, source, eventTime, hemsOnly) {
        if (source !== 'hot_floor' && source !== 'lava') return null
        var rules = erosionRules(entry.model)
        if (!rules || inWater(entry.npc)) return null
        var weights = damageWeights(entry), now = gameTime(entry.npc), burning = entry.burning
        // Magma under the feet burns the soles while a floor garment with an erosion field still stands; once it is
        // gone, floorBurn takes over (burns on the feet).
        var handled = source === 'hot_floor' && !!BurnBlockPos && !!BurnFluids && Object.keys(rules).some(function (id) {
            var row = entry.state.parts[id], erosion = row && row.erosion
            return rules[id].contact === 'floor' && !!erosionField(entry.model,id) && !!row && !hidden(entry,entry.state,id,weights) &&
                !(erosion && erosion.progress.every(function (x) { return x >= 1 }))
        }), started = []
        Object.keys(rules).forEach(function (id) {
            var rule = rules[id], field = erosionField(entry.model,id), row = entry.state.parts[id]
            if (!field || !row || (hemsOnly && rule.contact !== 'lava') || hidden(entry,entry.state,id,weights)) return
            var fire = burning && burning[id]
            if (fire && hemsOnly) return
            var mask = contactMask(entry,rule,field,source)
            if (!mask) return
            handled = true
            if (!burning) burning = entry.burning = Object.create(null)
            if (fire) { fire.source = source; return }
            var state = row.erosion || {id:field.id,progress:field.contacts.map(function () { return -1 }),wear:0}
            state.progress.forEach(function (value,i) {
                if (value >= 1) mask &= ~(1 << i)
                else if ((mask & (1 << i)) && value < 0) state.progress[i] = 0
            })
            if (!mask) return
            row.erosion = state
            fire = burning[id] = {source:source,mask:mask,rate:1/Math.max(20,Number(rule.duration) || 100),
                sent:now,updated:now}
            started.push(id)
            burnPacket(entry,id,state,fire,eventTime)
        })
        if (perf && started.length) console.info('[battle_damage][erosion] ignited=' + started.join(',') +
            ' source=' + source + ' notifyMs=' + (eventTime ? Date.now()-eventTime : 0))
        return handled
    }
    function erosionShare(field,progress) {
        var rows = field.coverage, count = rows[0].length, missing = 0
        var limits = progress.map(function (p) { return (p*0.9-0.035)*255 })
        for (var i = 0; i < count; i++) {
            for (var channel = 0; channel < rows.length; channel++) {
                if (rows[channel][i] < limits[channel]) { missing++; break }
            }
        }
        return missing / count
    }
    function advanceErosion(entry) {
        if (!entry.burning) return
        var now = gameTime(entry.npc), burning = entry.burning, changed = false, destroyed = []
        Object.keys(burning).forEach(function (id) {
            var fire = burning[id], row = entry.state.parts[id], state = row.erosion
            var part = entry.config.parts[id], field = erosionField(entry.model,id), rule = erosionRule(entry.model,id)
            if (!state || !field || hidden(entry,entry.state,id,damageWeights(entry))) { delete burning[id]; return }
            var water = inWater(entry.npc)
            if (now <= fire.updated && !water) return
            var mask = water ? 0 : contactMask(entry,rule,field,fire.source)
            var next = state.progress.map(function (value,i) {
                // Contact governs progress. When stepping away, the last front stays where it stopped.
                if (value >= 1) { mask &= ~(1 << i); return value }
                return mask & (1 << i) ? Math.min(1,Math.max(0,value)+fire.rate*Math.min(2,Math.max(0,now-fire.updated))) : value
            })
            var complete = rule.contact === 'floor' ? next.every(function (x) { return x >= 1 }) :
                next.some(function (x) { return x >= 1 })
            var update = !mask || mask !== fire.mask || complete || now-fire.sent >= 10
            fire.updated = now
            if (update) {
                var before = Math.min(0.97,erosionShare(field,fire.lastWear || state.progress))
                var after = Math.min(0.97,erosionShare(field,next))
                var loss = row.durability*Math.max(0,after-before)/Math.max(0.03,1-before)
                row.durability = Math.max(0.001,row.durability-loss)
                state.wear = Math.min(part.maxDurability-row.durability,state.wear+loss)
                fire.lastWear = next
                fire.mask = complete ? 0 : mask
                fire.sent = now
                changed = true
            }
            if (!fire.lastWear) fire.lastWear = state.progress
            state.progress = next
            if (update) burnPacket(entry,id,state,fire)
            if (complete) destroyed.push(id)
            if (!mask || complete) {
                delete burning[id]
                entry.afterburnUntil = water ? 0 : afterburnUntil(entry.npc, now)
                if (perf) console.info('[battle_damage][erosion] stopped part=' + id + ' water=' + water +
                    ' complete=' + complete + ' progress=' + JSON.stringify(next))
            }
        })
        if (destroyed.length) {
            var state = JSON.parse(JSON.stringify(entry.state))
            destroyed.forEach(function (id) {
                state.parts[id].durability = 0
                state.parts[id].hiddenByDamage = canHidePart(entry.config.parts[id])
                state.holes = state.holes.filter(function (hole) { return hole.part !== id })
            })
            commit(entry,state,damageWeights(entry))
        } else if (changed) save(entry)
        if (!Object.keys(burning).length) entry.burning = null
    }
    // Skin and cloth within this height of the lowest skin sample stand on the floor.
    var FLOOR_BAND = 0.8
    function floorBurn(entry, amount) {
        var skin = entry.config.skinSurface, weights = damageWeights(entry), parts = entry.config.parts
        if (!skin || !(amount > 0)) return null
        var s = skin.surface, low = Infinity
        for (var i = 1; i < s.length; i += 7) low = Math.min(low, s[i])
        var serial = entry.state.nextId || 0
        // A garment reaching the floor (shoes) burns first, as an ordinary fire hit on its soles.
        var floorPart = null, soles = []
        Object.keys(parts).forEach(function (id) {
            var part = parts[id]
            if (floorPart || !part.surface || hidden(entry, entry.state, id, weights)) return
            var list = []
            for (var k = 1; k < part.surface.length; k += 7) if (part.surface[k] <= low + FLOOR_BAND) list.push(k - 1)
            if (list.length) { floorPart = id; soles = list }
        })
        if (floorPart) {
            var at = soles[(serial * 7919) % soles.length]
            return apply(entry, {part: floorPart, rest: part3(parts[floorPart].surface, at), damage: amount, style: 'fire', side: [0, -1, 0]})
        }
        // Bare feet: a burn on the soles, merging with the ones already there as the contact goes on.
        var feet = []
        for (var j = 1; j < s.length; j += 7) if (s[j] <= low + FLOOR_BAND) feet.push(j - 1)
        if (!feet.length) return null
        var lowest = null, least = Infinity
        Object.keys(parts).forEach(function (id) {
            var part = parts[id]
            if (part.canInjure === false || !part.restBounds) return
            if (part.restBounds.min[1] < least) { least = part.restBounds.min[1]; lowest = id }
        })
        if (!lowest) return null
        var state = JSON.parse(JSON.stringify(entry.state))
        var ratio = amount / (cfg.damageReference || Math.max(1, Number(entry.npc.getMaxHealth())))
        addInjury(state, lowest, part3(s, feet[(state.nextInjuryId * 7919) % feet.length]), cfg.styles.fire,
            clamp(0.3 + ratio, 0.1, 1), 1, gameTime(entry.npc))
        return commit(entry, state, weights)
    }
    function part3(flat, k) { return [flat[k], flat[k + 1], flat[k + 2]] }
    function damage(event) {
        if (!(Number(event.getAmount()) > 0)) return
        var started = perf ? Date.now() : 0
        var npc = event.getEntity(), entry = active(npc)
        if (!entry) return
        var source = event.getSource(), direct = sourceDirect(source)
        var damageKey = source.typeHolder().unwrapKey().orElse(null)
        var type = damageKey ? String(damageKey.location().getPath()) : sourceMsgId(source)
        if (!event.isCanceled() && ignite(entry,type,started)) return
        // A hot floor (magma) burns only what touches it: the shoes, then the feet. Clothes catch fire only when
        // the entity itself burns (on_fire / in_fire / lava).
        if (type === 'hot_floor') {
            logClassification(type, direct, 'fire')
            if (!event.isCanceled()) floorBurn(entry, Number(event.getAmount()))
            return
        }
        if (type === 'on_fire' && ((entry.burning && Object.keys(entry.burning).length) ||
                gameTime(npc) < (entry.afterburnUntil || 0))) return
        var style = damageStyle(source, direct, type)
        logClassification(type, direct, style)
        if (!style) return
        var ray = impact(npc, direct, style, source)
        var geometry = {from: localPoint(entry, ray.from), to: localPoint(entry, ray.to), contact: localPoint(entry, ray.contact)}
        var observer = null, least = Infinity, recipients = viewers(npc)
        recipients.forEach(function (player) {
            var d = entityDistanceSq(player, npc)
            if (d < least) { observer = player; least = d }
        })
        var hint = cfg.singleCombatHole === true && observer ? null : fallback(entry, geometry, Morphs.getMorphWeights(npc, entry.model))
        var probe = {token: String(UUID.randomUUID()), entityId: Number(npc.getId()), targetUuid: String(npc.uuid),
            model: entry.model, dimension: entry.dimension, ray: ray.from.concat(ray.to), damage: Number(event.getAmount()),
            style: style, fallbackPart: hint && hint.part, fallbackRest: hint && hint.rest, tick: tick(npc)}
        var full = occupied >= 256 || (pendingByTarget[probe.targetUuid] || 0) >= 8
        if (cfg.singleCombatHole === true && cfg.fragments && cfg.fragments.immediate === true && fragmentSlots(entry.model) &&
                !(spreadCfg && style === 'fire')) {
            probe.visual = true
            probe.seed = parseInt(probe.token.slice(0,8),16) | 0
            probe.position = [Number(npc.getX()),Number(npc.getY()),Number(npc.getZ())]
            probe.side = geometry.from.map(function (v,i) { return v - geometry.to[i] })
            if (perf) probe.started = started
            // Spectators trace their own pose. Only the chosen observer returns a hit for wear and persistence.
            recipients.forEach(function (player) {
                send(player,'probe',Object.assign({},probe,{observe:!full && player === observer}))
            })
        } else if (observer && !full) send(observer, 'probe', probe)
        probe.entry = entry; probe.generation = entry.generation; probe.event = event; probe.contact = ray.contact
        probe.started = started
        probe.start = [Number(npc.getX()),Number(npc.getY()),Number(npc.getZ())]
        probe.geometry = geometry
        probe.fallbackSide = hint ? hint.side : geometry.from.map(function (v,i) { return v - geometry.to[i] })
        if (full) { settle(probe, null); return }
        probe.observer = observer
        var server = npc.level.server
        var local = observer && typeof server.isSingleplayerOwner === 'function' &&
            typeof observer.getGameProfile === 'function' && server.isSingleplayerOwner(observer.getGameProfile())
        var timeout = local && finite(cfg.localProbeTimeoutTicks) ? cfg.localProbeTimeoutTicks : cfg.probeTimeoutTicks
        probe.deadline = probe.tick + (observer ? timeout : 0)
        pending[probe.token] = probe
        occupied++
        pendingByTarget[probe.targetUuid] = (pendingByTarget[probe.targetUuid] || 0) + 1
    }
    function receive(event) {
        var raw = String(event.data.getString('json')), message
        if (!raw || raw.length > 1200) return
        try { message = JSON.parse(raw) } catch (invalid) { return }
        if (!message || typeof message.token !== 'string') return
        var probe = pending[message.token], player = event.player
        if (!probe || !player || probe.observer !== player || probe.targetUuid !== message.targetUuid ||
            probe.entityId !== message.entityId || probe.model !== message.model || probe.dimension !== message.dimension ||
            probe.tick !== message.tick || probe.dimension !== dimension(player) || tick(player) >= probe.deadline ||
            viewers(probe.entry.npc).indexOf(player) < 0 || Number(probe.entry.npc.getId()) !== probe.entityId) return
        if (message.miss !== true) {
            var model = probe.entry.config
            if (!model || !point(message.rest) || !point(message.world) || !finite(message.fraction) ||
                message.fraction < 0 || message.fraction > 1 || typeof message.materialName !== 'string' ||
                message.materialName.length > 128 || typeof message.boneName !== 'string' || message.boneName.length > 128 ||
                !finite(message.materialIndex) || message.materialIndex % 1 !== 0 || message.materialIndex < 0 ||
                (model.materialNames && model.materialNames[message.materialIndex] !== message.materialName)) return
            var partId = own(model.materialPart, message.materialName)
            // A material shared by split garments may be hit anywhere on the whole cloth.
            var bounds = partId && !own(model.materialParts, message.materialName) ? model.parts[partId].restBounds : model.restBounds
            if (bounds && distance2(inside(message.rest, bounds, 0.08), message.rest) > 0.000001) return
            var along = lerp(probe.ray.slice(0, 3), probe.ray.slice(3), message.fraction)
            if (distance2(along, message.world) > 0.05 * 0.05) return
        }
        forget(probe)
        settle(probe, message)
    }

    global.restBattleDamage = {
        getState: getState, findHoles: findHoles, findInjuries: findInjuries, findBloodStains: findBloodStains,
        exportGarmentDamage: exportGarmentDamage,
        applyDamage: function (npc, options) { var entry = active(npc); return entry && options ? apply(entry, options) : null },
        mendHole: mendHole, mendHoles: mendHoles, mendPart: mendPart, cleanBlood: cleanBlood,
        wrapPath: wrapPath, addWraps: addWraps, removeWrapAt: removeWrapAt, coolWounds: coolWounds,
        salveWounds: salveWounds, woundsAt: woundsAt, creditBandaged: creditBandaged,
        potionTreat: potionTreat, repairDamaged: repairDamaged, repairAll: repairAll,
        addBlood: addBlood, clearBlood: clearBlood, addWound: addWound, clearWounds: clearWounds,
        // Story floor for per-part stages: stage = max(durability stage, floor). lock keeps it through mending.
        forceStage: forceStage, clearForcedStage: clearForcedStage,
        // A model's normalized part config (explicit, from its folder's sidecar, or derived from garment semantics).
        modelConfig: modelConfig
    }
    function arrival(npc) {
        if (npc instanceof Living) arrivals[String(npc.uuid)] = npc
    }
    global.restBattleDamageEvents = {damage: function (event) {
        try { damage(event) }
        catch (error) { console.error('[battle_damage] damage handler failed: ' + error) }
    }, healingPotion: function (npc) {
        try { return potionTreat(npc) }
        catch (error) { console.error('[battle_damage] healing potion handler failed: ' + error); return null }
    }, startTracking: function (npc) {
        // StartTracking may precede the vanilla spawn packet. The server tick sends the snapshot.
        var entry = entries[String(npc.uuid)]
        if (entry && entry.npc === npc) entry.lastSync = -Infinity
        arrival(npc)
    }}
    NetworkEvents.dataReceived(channel + 'hit', receive)
    EntityEvents.spawned(function (event) { arrival(event.entity) })
    PlayerEvents.respawned(function (event) { arrival(event.player) })
    ServerEvents.tick(function (event) {
        var now = Number(event.server.tickCount)
        Object.keys(pending).forEach(function (token) {
            var probe = pending[token]
            if (now >= probe.deadline) { forget(probe); settle(probe, null) }
        })
        Object.keys(arrivals).forEach(function (id) { refresh(arrivals[id]); delete arrivals[id] })
        if (now >= nextScan) {
            nextScan = now + 20
            var entities = event.server.getEntities()
            for (var i = 0; i < entities.size(); i++) {
                var npc = entities.get(i)
                if (npc instanceof Living) refresh(npc)
            }
        }
        Object.keys(entries).forEach(function (id) {
            var npc = entries[id].npc
            if (npc.isRemoved()) { delete entries[id]; return }
            var entry = refresh(npc)
            if (!entry.model) { delete entries[id]; return }
            if (entry.burning) advanceErosion(entry)
            if (entry.bleeding) advanceBleeding(entry, gameTime(npc))
            if (cfg.erosion && (now + Number(npc.getId())) % 6 === 0 && erosionRules(entry.model))
                ignite(entry,'lava',perf ? Date.now() : 0,true)
            if (advanceHealing(entry, gameTime(npc))) return
            if (now - entry.lastSync >= cfg.syncIntervalTicks) sync(entry)
        })
    })
    registerSubcommand('battle_damage', buildCommand)
    registerWear()
    ServerEvents.loaded(registerWear)
    if (typeof CreatureChatEvents !== 'undefined' && typeof CreatureChatEvents.onScriptUnload === 'function') {
        CreatureChatEvents.onScriptUnload(function () {
            unregisterWear()
            if (Array.isArray(global.cchatScriptSubcommandBuilders)) {
                global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (item) {
                    return item && item.builder !== buildCommand
                })
            }
        })
    }
    ServerEvents.unloaded(function () {
        unregisterWear()
        entries = Object.create(null); pending = Object.create(null); pendingByTarget = Object.create(null); arrivals = Object.create(null)
        occupied = 0; nextScan = 0
    })

    function registerSubcommand(name, builder) {
        if (typeof global.registerCchatScriptSubcommand === 'function') {
            global.registerCchatScriptSubcommand(name, builder)
            return
        }
        if (!global.cchatScriptSubcommandBuilders) global.cchatScriptSubcommandBuilders = []
        global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (item) {
            return item && item.name !== name
        })
        global.cchatScriptSubcommandBuilders.push({name: name, builder: builder})
    }
    function commandSource(ctx) {
        return typeof ctx.getSource === 'function' ? ctx.getSource() : ctx.source
    }
    function buildCommand(rootNode, C, Arguments, event) {
        var Entity = Arguments.ENTITY
        var Word = Java.loadClass('com.mojang.brigadier.arguments.StringArgumentType')
        var Amount = Java.loadClass('com.mojang.brigadier.arguments.DoubleArgumentType')
        var Count = Java.loadClass('com.mojang.brigadier.arguments.IntegerArgumentType')
        var Component = Java.loadClass('net.minecraft.network.chat.Component')
        var range = 12
        function isOtherNpc(entity, executor) {
            return entity instanceof Living && !(entity instanceof Player) && !entity.isRemoved() &&
                String(entity.uuid) !== String(executor.uuid)
        }
        function defaultTarget(executor) {
            if (!(executor instanceof Living)) return null
            var aimed = executor.rayTrace(range, false).entity
            if (isOtherNpc(aimed, executor) && entityDistanceSq(executor, aimed) <= range * range && boundModel(aimed)) {
                return aimed
            }
            var nearby = executor.level.getEntitiesWithin(executor.getBoundingBox().inflate(range))
            var closest = null, least = Infinity
            for (var i = 0; i < nearby.size(); i++) {
                var other = nearby.get(i)
                if (!isOtherNpc(other, executor)) continue
                var d = entityDistanceSq(executor, other)
                if (d <= range * range && d < least && boundModel(other)) { closest = other; least = d }
            }
            return closest || executor
        }
        function resolveTarget(ctx, explicitTarget) {
            return explicitTarget ? Entity.getResult(ctx, 'target') : defaultTarget(commandSource(ctx).getEntity())
        }
        function suggestPresentParts(explicitTarget) {
            return function (ctx, builder) {
                try {
                    var npc = resolveTarget(ctx, explicitTarget), entry = npc && active(npc)
                    if (entry) {
                        var weights = damageWeights(entry), prefix = String(builder.getRemainingLowerCase())
                        Object.keys(entry.config.parts).forEach(function (id) {
                            if (!hidden(entry, entry.state, id, weights) && id.toLowerCase().indexOf(prefix) === 0)
                                builder.suggest(id)
                        })
                    }
                } catch (error) {
                    // A selector may be incomplete or resolve to no single entity during completion.
                }
                return builder.buildFuture()
            }
        }
        function suggestStyles(ctx, builder) {
            var prefix = String(builder.getRemainingLowerCase())
            Object.keys(cfg.styles).forEach(function (style) {
                if (style.toLowerCase().indexOf(prefix) === 0) builder.suggest(style)
            })
            return builder.buildFuture()
        }
        function run(action, explicitTarget) {
            return function (ctx) {
                var source = commandSource(ctx)
                var npc = resolveTarget(ctx, explicitTarget)
                var result = action(npc, ctx)
                if (!result) {
                    if (action === getState && npc) {
                        var modelId = boundModelId(npc)
                        var reason = modelId ? '目标当前模型未登记战损配置：' + modelId : '目标没有当前生效的 MmdSkin 模型绑定'
                        source.sendFailure(Component.literal(reason))
                    } else source.sendFailure(Component.literal('没有可操作的战损目标或部位'))
                    return 0
                }
                var summary = Object.keys(result.parts).map(function (id) {
                    var part = result.parts[id]
                    return id + '=' + Math.round(part.durability) + '/' + part.maxDurability + (part.hidden ? ' 隐藏' : '') +
                        (part.stage ? ' 档' + part.stage : '') + (part.forced ? (part.forceLock ? ' 锁≥' : ' 剧情≥') + part.forced : '')
                }).join('，')
                if (action === repairDamaged) {
                    var destroyed = Object.keys(result.parts).filter(function (id) { return result.parts[id].hiddenByDamage })
                    if (destroyed.length) summary += ' · 已跳过完全损毁部件：' + destroyed.join('、')
                }
                var name = String(npc.getDisplayName().getString())
                var bloodPercent = Math.round(Number(Canvas.channelCoverage(npc,result.model,Canvas.CHANNEL_BLOOD))*100)
                source.sendSuccess(Component.literal('[' + name + '] ' + result.model + ' · 战损 ' + result.stage +
                    ' · 破洞 ' + result.holes.length + ' · 伤痕 ' + result.injuries.length +
                    ' · 血污 ' + bloodPercent + '% · ' + summary), false)
                return 1
            }
        }
        function runVerify(explicitTarget) {
            return function (ctx) {
                var source = commandSource(ctx), npc = resolveTarget(ctx, explicitTarget)
                var report = {target: npc ? String(npc.uuid) : null,
                    clientApis: 'SurfaceCutoutApi/SurfaceCutoutGuideApi require client verification'}
                try {
                    verify(npc, report)
                } catch (error) {
                    report.error = String(error)
                    console.error('[battle_damage][verify] FAIL ' + JSON.stringify(report))
                    source.sendFailure(Component.literal('战损自检 FAIL · ' + report.error))
                    return 0
                }
                console.info('[battle_damage][verify] PASS ' + JSON.stringify(report))
                var name = String(npc.getDisplayName().getString())
                source.sendSuccess(Component.literal('[' + name + '] 战损自检 PASS · ' + report.part +
                    ' 破口已缝合 · 原始战损已恢复'), false)
                return 1
            }
        }
        function targetArgument() { return C.argument('target', Entity.create(event)) }
        function hit(explicitTarget) {
            function applyHit(hasStyle, hasCount) {
                return run(function (npc, ctx) {
                    var options = {part: String(Word.getString(ctx, 'part')),
                        damage: Number(Amount.getDouble(ctx, 'amount'))}
                    if (typeof npc.getDeltaMovement === 'function') options.motion = vec(npc.getDeltaMovement())
                    if (hasStyle) options.style = String(Word.getString(ctx, 'style'))
                    if (hasCount) options.count = Number(Count.getInteger(ctx, 'count'))
                    return global.restBattleDamage.applyDamage(npc, options)
                }, explicitTarget)
            }
            var style = C.argument('style', Word.word()).suggests(suggestStyles)
                .executes(applyHit(true, false))
                .then(C.argument('count', Count.integer(1, 12)).executes(applyHit(true, true)))
            return C.literal('hit').then(C.argument('part', Word.word()).suggests(suggestPresentParts(explicitTarget))
                .then(C.argument('amount', Amount.doubleArg(0.01)).executes(applyHit(false, false)).then(style)))
        }
        function stageCommand(explicitTarget) {
            function apply(lock) {
                return run(function (npc, ctx) {
                    var part = String(Word.getString(ctx, 'part'))
                    return forceStage(npc, part === 'all' ? '*' : part, Number(Count.getInteger(ctx, 'stage')), {lock: lock})
                }, explicitTarget)
            }
            function suggestStageParts(ctx, builder) {
                try {
                    var npc = resolveTarget(ctx, explicitTarget), entry = npc && active(npc)
                    var prefix = String(builder.getRemainingLowerCase())
                    if ('all'.indexOf(prefix) === 0) builder.suggest('all')
                    if (entry) Object.keys(entry.config.parts).forEach(function (id) {
                        if (entry.config.parts[id].stageMorphs && id.toLowerCase().indexOf(prefix) === 0) builder.suggest(id)
                    })
                } catch (error) {}
                return builder.buildFuture()
            }
            return C.literal('stage').then(C.argument('part', Word.word()).suggests(suggestStageParts)
                .then(C.argument('stage', Count.integer(0, 3)).executes(apply(false))
                    .then(C.literal('lock').executes(apply(true)))))
        }
        function suggestDamageParts(explicitTarget) {
            return function (ctx, builder) {
                try {
                    var npc = resolveTarget(ctx, explicitTarget), entry = npc && active(npc)
                    var prefix = String(builder.getRemainingLowerCase())
                    if (entry) Object.keys(entry.config.parts).forEach(function (id) {
                        if (entry.config.parts[id].canInjure !== false && id.toLowerCase().indexOf(prefix) === 0) builder.suggest(id)
                    })
                } catch (error) {}
                return builder.buildFuture()
            }
        }
        function suggestWoundKinds(ctx, builder) {
            var prefix = String(builder.getRemainingLowerCase())
            ;['cut','bruise','burn','puncture'].forEach(function (kind) { if (kind.indexOf(prefix) === 0) builder.suggest(kind) })
            return builder.buildFuture()
        }
        function damageCommand(explicitTarget, category) {
            if (category === 'paint') return C.literal('paint').then(C.literal('clear').executes(runDamage(clearPaint,explicitTarget,'paint')))
            var clearAction = category === 'blood' ? clearBlood : clearWounds
            var clear = C.literal('clear').executes(runDamage(clearAction, explicitTarget, category))
            var add
            if (category === 'blood') {
                var bloodCount = C.argument('count', Count.integer(1, 12)).executes(runBlood(explicitTarget, true, true))
                var bloodAmount = C.argument('amount', Amount.doubleArg(0.05)).executes(runBlood(explicitTarget, true, false)).then(bloodCount)
                add = C.literal('add').then(C.argument('part', Word.word()).suggests(suggestDamageParts(explicitTarget))
                    .executes(runBlood(explicitTarget, false, false)).then(bloodAmount))
            } else {
                var woundCount = C.argument('count', Count.integer(1, 12)).executes(runWound(explicitTarget, true, true))
                var woundSeverity = C.argument('severity', Amount.doubleArg(0.05)).executes(runWound(explicitTarget, true, false)).then(woundCount)
                add = C.literal('add').then(C.argument('part', Word.word()).suggests(suggestDamageParts(explicitTarget))
                    .then(C.argument('kind', Word.word()).suggests(suggestWoundKinds)
                        .executes(runWound(explicitTarget, false, false)).then(woundSeverity)))
            }
            return C.literal(category).then(add).then(clear)
        }
        function runDamage(action, explicitTarget, category) {
            return function (ctx) {
                var source = commandSource(ctx), npc = resolveTarget(ctx, explicitTarget), result = npc && action(npc)
                if (!result) { source.sendFailure(Component.literal('没有可操作的战损目标')); return 0 }
                source.sendSuccess(Component.literal('[' + String(npc.getDisplayName().getString()) + '] 已更新' +
                    (category === 'blood' ? '血污覆盖 ' + Math.round(Number(Canvas.channelCoverage(npc,result.model,Canvas.CHANNEL_BLOOD))*100) + '%' : '伤痕 ' + result.injuries.length)), false)
                return 1
            }
        }
        function runBlood(explicitTarget, hasAmount, hasCount) {
            return function (ctx) {
                var options = {part:String(Word.getString(ctx, 'part'))}
                if (hasAmount) options.amount = Number(Amount.getDouble(ctx, 'amount'))
                if (hasCount) options.count = Number(Count.getInteger(ctx, 'count'))
                return runDamage(function (npc) { return addBlood(npc, options) }, explicitTarget, 'blood')(ctx)
            }
        }
        function runWound(explicitTarget, hasSeverity, hasCount) {
            return function (ctx) {
                var options = {part:String(Word.getString(ctx, 'part')), kind:String(Word.getString(ctx, 'kind')), withBlood:false}
                if (hasSeverity) options.severity = Number(Amount.getDouble(ctx, 'severity'))
                if (hasCount) options.count = Number(Count.getInteger(ctx, 'count'))
                return runDamage(function (npc) { return addWound(npc, options) }, explicitTarget, 'wound')(ctx)
            }
        }
        rootNode.then(C.literal('battle_damage').requires(function (source) { return source.hasPermission(2) })
            .executes(function (ctx) {
                commandSource(ctx).sendSuccess(Component.literal('/cchat_script battle_damage ' +
                    'status|repair|reset|verify [target selector/player name/UUID] · hit <part> <amount> [style] [count] · stage <part|all> <0-3> [lock] · blood add|clear · wound add|clear · target <target selector/player name/UUID> <action>'), false)
                return 1
            })
            .then(C.literal('status').executes(run(getState)).then(targetArgument().executes(run(getState, true))))
            .then(hit(false))
            .then(stageCommand(false))
            .then(C.literal('repair').executes(run(repairDamaged)).then(targetArgument().executes(run(repairDamaged, true))))
            .then(C.literal('reset').executes(run(repairAll)).then(targetArgument().executes(run(repairAll, true))))
            .then(C.literal('verify').executes(runVerify(false)).then(targetArgument().executes(runVerify(true))))
            .then(damageCommand(false, 'blood'))
            .then(damageCommand(false, 'paint'))
            .then(damageCommand(false, 'wound'))
            .then(C.literal('target').then(targetArgument()
                .then(C.literal('status').executes(run(getState, true)))
                .then(hit(true))
                .then(stageCommand(true))
                .then(C.literal('verify').executes(runVerify(true)))
                .then(C.literal('repair').executes(run(repairDamaged, true)))
                .then(C.literal('reset').executes(run(repairAll, true)))
                .then(damageCommand(true, 'blood'))
                .then(damageCommand(true, 'wound')))))
    }
})()
