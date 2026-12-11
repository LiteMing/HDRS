// requires: mmdskin
;(function () {
    // ApricityUI can replace the console with one lacking info/warn; a log line must never throw in a render event.
    function log(level, message) {
        try {
            var c = console
            if (c && typeof c[level] === 'function') c[level](message)
            else if (c && typeof c.log === 'function') c.log(message)
        } catch (ignored) {}
    }
    var Cutout = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCutoutApi')
    var Raycast = Java.loadClass('com.shiroha.mmdskin.api.ModelRaycastApi')
    var Stage = Java.loadClass('net.minecraftforge.client.event.RenderLevelStageEvent$Stage')
    var ArrayList = Java.loadClass('java.util.ArrayList')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    function sidecars(file, value) { return global.restModelSidecars && value ? global.restModelSidecars.merge(file, value) : value }
    var cfg = sidecars('battle_damage.json', JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json'))))
    var channel = 'rest:battle_damage_', entries = Object.create(null), queue = [], level = null, frameTick = 0
    var FragmentApi = null, fragmentQueue = [], pendingViews = [], fragmentRegions = {}, renderFrame = 0
    var surfaces = null, MorphPreview = null, nextCuts = [], previews = Object.create(null)
    // MmdSkin 0.9.52: SurfacePointApi maps a rest point to this frame's world position for flames on a burn front.
    var SurfacePoint = null
    try { SurfacePoint = Java.loadClass('com.shiroha.mmdskin.api.SurfacePointApi') } catch (unavailable) {}
    if (cfg.fragments) {
        try { FragmentApi = Java.loadClass('com.shiroha.mmdskin.api.ClothFragmentApi') }
        catch (unavailable) {}
        if (FragmentApi) {
            try { fragmentRegions = sidecars('battle_damage_regions.json', JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage_regions.json'))) || {}) }
            catch (unavailable) {}
            if (cfg.fragments.immediate === true) {
                try { MorphPreview = Java.loadClass('com.shiroha.mmdskin.api.ModelMorphPreviewApi') }
                catch (unavailable) {}
            }
            if (cfg.fragments.immediate === true || cfg.fragments.auto === true) {
                try { surfaces = sidecars('battle_damage_surface.json', JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage_surface.json')))) }
                catch (unavailable) {}
            }
        }
    }
    var Erosion = null, erosionFields = {}, erosionViews = Object.create(null), uploadedFields = Object.create(null)
    if (cfg.erosion) {
        try {
            Erosion = Java.loadClass('com.shiroha.mmdskin.api.SurfaceErosionApi')
            erosionFields = sidecars('battle_damage_erosion.json', JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage_erosion.json')))).models
        } catch (unavailable) { Erosion = null }
    }
    if (global.restBattleDamageClient) global.restBattleDamageClient.dispose()
    function own(obj,key) { return obj && Object.prototype.hasOwnProperty.call(obj,key) ? obj[key] : null }
    // Sidecars are keyed by part id; a part derived from garment semantics also finds data under its legacy id,
    // and a garment split out of a shared material reads its group's cloth (same rule as the server).
    function sidecarKey(table, model, id) {
        if (own(table,id)) return id
        var part = model && own(model.parts,id), aliases = part && part.aliases
        if (Array.isArray(aliases)) for (var i = 0; i < aliases.length; i++) if (own(table,aliases[i])) return aliases[i]
        if (part && part.split) for (var j = 0; j < part.split.members.length; j++) {
            var member = part.split.members[j], other = own(model.parts,member)
            if (own(table,member)) return member
            if (other && Array.isArray(other.aliases))
                for (var k = 0; k < other.aliases.length; k++) if (own(table,other.aliases[k])) return other.aliases[k]
        }
        return id
    }
    function keyed(table, modelName, id) {
        var model = own(cfg.models,modelName)
        return own(table, model ? sidecarKey(table,model,id) : id)
    }
    // A sidecar key back to the part it belongs to (legacy id -> unified id for derived models).
    function partForKey(model, key) { return model && own(model.parts,key) ? key : model && own(model.partAliases,key) }
    // MmdSkin 0.9.53 cuts away, at mesh precision, visible cloth the holes sever from where a garment hangs (the
    // server's sample-based detach misses slivers finer than the sample spacing). Each sampled garment is one cloth:
    // its materials and the rest points of its anchor samples (none: each intact piece keeps its largest bit).
    var declaredCloths = []
    function surfaceFile() {
        if (surfaces) return surfaces
        try { return sidecars('battle_damage_surface.json', JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage_surface.json')))) }
        catch (unavailable) { return null }
    }
    function declareModelCloths(name, data) {
        var model = cfg.models[name], surface = data && own(data.models,name), done = Object.create(null)
        if (!surface || !surface.parts) return
        Object.keys(model.parts).forEach(function (id) {
            // Garments split out of one material are one cloth: declared once, with the shared anchors.
            var key = sidecarKey(surface.parts,model,id)
            if (done[key]) return
            done[key] = true
            var flat = own(surface.parts,key), materials = model.parts[id].materials
            if (!Array.isArray(flat) || !Array.isArray(materials) || !materials.length) return
            var points = []
            ;(own(surface.anchors || {},key) || []).forEach(function (k) {
                if (k % 1 === 0 && k >= 0 && k * 7 + 2 < flat.length) points.push(flat[k * 7],flat[k * 7 + 1],flat[k * 7 + 2])
            })
            if (Cutout.setCloth(name,materials,points)) declaredCloths.push(name)
        })
    }
    function declareCloths() {
        if (!cfg.detach || cfg.detach.enabled === false || typeof Cutout.setCloth !== 'function') return
        var data = surfaceFile()
        if (!data) return
        Object.keys(cfg.models).forEach(function (name) { declareModelCloths(name,data) })
    }
    try { declareCloths() }
    catch (error) { log('warn','[battle_damage] Declaring cloths for severed-bit cleanup failed: ' + error) }
    // Models without an explicit entry, derived from garment semantics + geometry sidecar like on the server.
    var deriveTried = Object.create(null)
    function modelConfig(name) {
        var explicit = own(cfg.models,name)
        if (explicit || !name || !cfg.derive || cfg.derive.enabled === false || !global.restGarments) return explicit
        var now = Date.now(), tried = deriveTried[name]
        if (tried && now - tried < 60000) return null
        deriveTried[name] = now
        try {
            var lib = global.restGarments, semantics = lib.readSemantics(name)
            var geometry = semantics && lib.readGeometry(name,semantics.pmxSha256)
            var result = lib.deriveBattleDamage(name,semantics,geometry,cfg.derive)
            if (!result.model) return null
            var model = JSON.parse(JSON.stringify(result.model))
            if (cfg.erosion) {
                var rules = lib.erosionRulesByRole(model,cfg.erosion.byRole)
                if (rules) model.erosionRules = JSON.parse(JSON.stringify(rules))
            }
            cfg.models[name] = model
            if (cfg.detach && cfg.detach.enabled !== false && typeof Cutout.setCloth === 'function') declareModelCloths(name,surfaceFile())
            log('info','[battle_damage] Derived ' + name + ' from garment semantics: ' + Object.keys(model.parts).join(','))
            return model
        } catch (error) { log('warn','[battle_damage] Could not derive ' + name + ': ' + error); return null }
    }
    function erosionRules(modelName) {
        if (!cfg.erosion) return null
        var explicit = own(cfg.erosion.models,modelName), model = own(cfg.models,modelName)
        return explicit || (model && model.derived ? model.erosionRules || null : null)
    }
    // Same rule as the server: explicit fragments.models, else with fragments.auto every sampled non-wood part.
    var autoSlots = Object.create(null)
    function fragmentSlots(modelName) {
        var f = cfg.fragments
        if (!f) return null
        var explicit = own(f.models,modelName)
        if (explicit) return explicit
        if (f.auto !== true) return null
        if (Object.prototype.hasOwnProperty.call(autoSlots,modelName)) return autoSlots[modelName]
        var model = modelConfig(modelName), surface = surfaces && own(surfaces.models,modelName), slots = null
        var skip = Array.isArray(f.skipCloths) ? f.skipCloths : ['wood','metal']
        if (model && surface && surface.parts && Array.isArray(model.materialNames)) Object.keys(model.parts).forEach(function (id) {
            var part = model.parts[id], cloth = part.cloth || (cfg.wear && own(cfg.wear.partCloth,id))
            if (!own(surface.parts,sidecarKey(surface.parts,model,id)) || skip.indexOf(cloth) >= 0) return
            var list = []
            model.materialNames.forEach(function (name,i) { if ((part.materials || []).indexOf(name) >= 0) list.push(i) })
            if (list.length) (slots || (slots = {}))[id] = list
        })
        autoSlots[modelName] = slots
        return slots
    }
    function number(n) { return typeof n === 'number' && isFinite(n) }
    function vector(v,n) { return Array.isArray(v) && v.length === n && v.every(number) }
    function vec(p) { return [Number(p.x()),Number(p.y()),Number(p.z())] }
    function read(event,max) {
        var raw = String(event.data.getString('json'))
        if (!raw || raw.length > max) return null
        try { return JSON.parse(raw) } catch (invalid) { return null }
    }
    function world() {
        if (level !== mc.level) { reset(); level = mc.level }
        return level
    }
    function reset() {
        Object.keys(erosionViews).forEach(function (id) { releaseErosion(id) })
        Object.keys(previews).forEach(function (id) { clearPreview(id,false) })
        Object.keys(entries).forEach(function (id) { if (entries[id].model) Cutout.clearModel(entries[id].entity,entries[id].model) })
        entries = Object.create(null); queue = []; fragmentQueue = []; pendingViews = []
        nextCuts = []; previews = Object.create(null); burns = Object.create(null)
    }
    function matches(packet) { return packet && world() && packet.dimension === String(level.dimension) }
    function entityFor(packet) {
        var entity = level.getEntity(packet.entityId)
        return entity && String(entity.uuid) === packet.targetUuid ? entity : null
    }
    function validHole(model,hole) {
        var part = hole && own(model.parts,hole.part)
        // h<n> holes, f<n> cloth that holes cut off (cut the same way, derived on the server).
        return part && /^[hf][1-9][0-9]{0,9}$/.test(hole.id) && Array.isArray(hole.materials) &&
            hole.materials.length === part.materials.length && hole.materials.every(function (name,i) {
                return name === part.materials[i] && (model.skinMaterials || []).indexOf(name) < 0
            }) && vector(hole.center,3) && vector(hole.radii,3) && hole.radii.every(function (n) { return n > 0 && n <= 6 }) &&
            number(hole.strength) && hole.strength > 0 && hole.strength <= 1 && number(hole.jagged) &&
            hole.jagged >= 0 && hole.jagged <= 1 && number(hole.edgeWidth) && hole.edgeWidth >= 0 &&
            hole.edgeWidth <= 0.5 && number(hole.edgeRgb) && number(hole.seed)
    }
    // Format 2 rows: [id, part, cx, cy, cz, rx, ry, rz, strength, jagged, edgeWidth, edgeRgb, seed, wear].
    // Format 3 appends [nx, ny, nz, half]: the cloth normal and the half-thickness of the cut (0 = whole ellipsoid).
    function unpackHole(model,row) {
        if (!Array.isArray(row)) return row
        var part = typeof row[1] === 'string' ? own(model.parts,row[1]) : null
        if (!part || (row.length !== 14 && row.length !== 18)) return null
        var hole = {id:row[0],part:row[1],materials:part.materials.slice(),center:row.slice(2,5),radii:row.slice(5,8),
            strength:row[8],jagged:row[9],edgeWidth:row[10],edgeRgb:row[11],seed:row[12],wear:row[13]}
        if (row.length === 18 && vector(row.slice(14,17),3) && number(row[17]) && row[17] > 0 && row[17] <= 2) {
            hole.normal = row.slice(14,17)
            hole.half = row[17]
        }
        return hole
    }
    // MmdSkin 0.9.40 cuts only the cloth layer around the hit; older builds cut the whole ellipsoid.
    var planeCutouts = true
    function putHole(entity,model,hole,key) {
        var c = hole.center, r = hole.radii, n = hole.normal
        key = key || 'rest:battle_damage/'+hole.id
        if (planeCutouts && n) {
            try {
                return Cutout.putMaterials(entity,model,key,hole.materials,c[0],c[1],c[2],r[0],r[1],r[2],hole.strength,
                    hole.jagged,hole.edgeWidth,hole.edgeRgb,hole.seed,n[0],n[1],n[2],hole.half)
            } catch (error) {
                planeCutouts = false
                log('warn','[battle_damage] MmdSkin without layer cutouts (needs 0.9.40), holes cut through: ' + error)
            }
        }
        return Cutout.putMaterials(entity,model,key,hole.materials,c[0],c[1],c[2],r[0],r[1],r[2],hole.strength,
            hole.jagged,hole.edgeWidth,hole.edgeRgb,hole.seed)
    }
    function clearManagedCutouts(entity, model) {
        var patches = new ArrayList(), keys = [], prefix = 'rest:battle_damage/'
        patches.addAll(Cutout.forDraw(entity))
        for (var i = 0; i < patches.size(); i++) {
            var patch = patches.get(i), key = String(patch.key())
            if (String(patch.model()) === model && key.indexOf(prefix) === 0) keys.push(key)
        }
        keys.forEach(function (key) { Cutout.clear(entity,model,key) })
        return keys.length
    }
    function receiveSync(event) {
        var packet = read(event,65535)
        if (!matches(packet)) return
        if (FragmentApi && fragmentSlots(packet.model)) {
            packet.receivedAt = Date.now()
            if (pendingViews.length >= 64) applySync(pendingViews.shift(),false)
            pendingViews.push(packet)
            return
        }
        applySync(packet,false)
    }
    function clearPreview(id, restore) {
        var preview = previews[id]
        if (preview) {
            if (preview.morphs) MorphPreview.releaseOwned(preview.entity,preview.owner)
            if (preview.key) {
                if (restore && preview.previous) putHole(preview.entity,preview.model,preview.previous)
                else Cutout.clear(preview.entity,preview.model,preview.key)
            }
            delete previews[id]
        }
        return preview
    }
    function applySync(packet, animate) {
        if (!matches(packet)) return
        var entity = entityFor(packet), model = modelConfig(packet.model), state = packet.state
        var id = packet.targetUuid, old = entries[id]
        if (!entity) { clearPreview(id,false); return }
        if (old && old.entity === entity && packet.tick < old.tick) return
        if (Erosion) applyErosionSnapshot(packet,entity)
        var preview = previews[id], matched = preview && preview.token === packet.impactId
        if (preview && (matched || packet.resetCutouts === true || !state ||
                preview.model !== packet.model || preview.entity !== entity ||
                (packet.impactId && packet.tick > preview.tick))) clearPreview(id,true)
        if (matched && preview.emitted && packet.fragments && Array.isArray(packet.fragments.batches)) {
            packet.fragments.batches.forEach(function (batch) {
                if (!batch || batch.part !== preview.part || !batch.before) return
                // Reconciliation emits only cloth that is still present in this observer's view.
                if (preview.after.all) batch.before.all = true
                if (preview.mask && Array.isArray(batch.before.patches)) batch.before.patches.push(preview.mask)
                var regionModel = own(fragmentRegions,packet.model)
                var region = regionModel && keyed(regionModel.parts,packet.model,batch.part)
                if (region && preview.after.stage > batch.before.stage)
                    batch.previewCells = region.cells[preview.after.stage-1]
            })
        }
        if (!model || !state || state.model !== packet.model || !Array.isArray(state.holes)) {
            if (old) { Cutout.clearModel(old.entity,old.model); delete entries[id] }
            return
        }
        if (old && (old.entity !== entity || old.model !== packet.model)) {
            Cutout.clearModel(old.entity,old.model); delete entries[id]; old = null
        }
        var holes = state.holes.map(function (row) { return unpackHole(model,row) })
            .filter(function (hole) { return validHole(model,hole) })
        var fills = (Array.isArray(state.fills) ? state.fills : []).map(function (row) { return unpackHole(model,row) })
            .filter(function (fill) { return validHole(model,fill) && fill.id.charAt(0) === 'f' })
        var resetCutouts = !old || packet.resetCutouts === true
        var removed = resetCutouts ? clearManagedCutouts(entity,packet.model) : 0, applied = Object.create(null)
        var nextCutouts = holes.concat(fills)
        var fires = Object.create(null)
        ;(Array.isArray(state.fires) ? state.fires : []).forEach(function (row) {
            if (Array.isArray(row) && typeof row[0] === 'string' && number(row[1]) && number(row[2])) fires[row[0]] = {duration:row[1],elapsed:row[2]}
        })
        Object.keys(burns).forEach(function (key) {
            var burn = burns[key]
            if (burn.target === id && !nextCutouts.some(function (hole) { return hole.id === burn.to.id })) { stopFlames(key); delete burns[key] }
        })
        if (!resetCutouts) {
            var present = Object.create(null)
            nextCutouts.forEach(function (hole) { present[hole.id] = true })
            Object.keys(old.applied).forEach(function (key) {
                if (!present[key]) { Cutout.clear(entity,packet.model,'rest:battle_damage/' + key); removed++ }
            })
        }
        nextCutouts.forEach(function (hole) {
            var serialized = JSON.stringify(hole)
            var unchanged = !resetCutouts && old.applied[hole.id] === serialized
            var fire = !unchanged && own(fires,hole.id)
            if (fire && startBurn(id,entity,packet.model,hole,old && old.applied[hole.id],fire)) applied[hole.id] = serialized
            else if (unchanged || putHole(entity,packet.model,hole))
                applied[hole.id] = serialized
        })
        state.holes = holes
        state.fills = fills
        entries[id] = {entity:entity,model:packet.model,tick:packet.tick,state:state,applied:applied}
        if (animate && packet.fragments) queueFragments(packet)
        if (packet.resetCutouts === true) log('info','[battle_damage][client_sync] model=' + packet.model +
            ' removed=' + removed + ' incoming=' + holes.length + ' applied=' + Object.keys(applied).length)
    }
    // erosion.spread: a fire hole grows from its previous size (or a spark) to the synced size over the time until
    // the next fire damage. The edge glows ember while it spreads, then cools to char. MmdSkin 0.9.52 plays this in
    // the shader from one put and SurfaceCutoutApi.animate (no per-tick patch changes); older builds re-put per tick.
    // While it spreads, global.restBurnFlames (battle_damage_fire_photon.js) gets flame points along the front.
    var spread = cfg.erosion && cfg.erosion.spread && typeof cfg.erosion.spread === 'object' ? cfg.erosion.spread : null
    var fireEdge = cfg.erosion && cfg.erosion.edges && cfg.erosion.edges.fire || {}
    var emberLow = spread && number(spread.emberRgb) ? spread.emberRgb : number(fireEdge.low) ? fireEdge.low : 0xef2e10
    var emberHigh = number(fireEdge.high) ? fireEdge.high : 0xffeb86
    var coolTicks = spread && number(spread.coolTicks) ? Math.max(0, spread.coolTicks) : 12
    var burns = Object.create(null), maxBurns = 24
    var shaderBurns = true
    try { shaderBurns = typeof Cutout.animate === 'function' } catch (missing) { shaderBurns = false }
    var emberGlow = number(fireEdge.glow) ? Math.max(0, Math.min(4, fireEdge.glow)) : 0.9
    function holeKey(hole) { return 'rest:battle_damage/' + hole.id }
    // Linear scale between two holes' areas (two largest radii and strength), for the shader's start size.
    function areaScale(from, to) {
        var a = from.radii.slice().sort(function (x, y) { return y - x }), b = to.radii.slice().sort(function (x, y) { return y - x })
        var ratio = (a[0] * a[1] * from.strength) / Math.max(1e-6, b[0] * b[1] * to.strength)
        return Math.max(0.05, Math.min(1, Math.sqrt(ratio)))
    }
    // Size shown at this tick by an animated burn (same ease-out as the shader).
    function shownScale(burn) {
        var t = Math.max(0, Math.min(1, (frameTick - burn.start) / burn.duration))
        return burn.growFrom + (1 - burn.growFrom) * (1 - (1 - t) * (1 - t))
    }
    function mixRgb(a,b,t) {
        var c = function (s) { return Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) }
        return (c(16) << 16) | (c(8) << 8) | c(0)
    }
    function startBurn(target, entity, model, hole, previous, fire) {
        if (!spread) return false
        var key = target + '/' + hole.id, running = burns[key], from = null
        if (running) from = running.animated ?
            {radii: running.to.radii.map(function (r) { return r * shownScale(running) }), strength: running.to.strength} : running.shown
        else if (previous) { try { from = JSON.parse(previous) } catch (ignored) {} }
        if (!from || !Array.isArray(from.radii)) from = {radii: hole.radii.map(function (r) { return r * 0.15 }), strength: hole.strength}
        if (!running && Object.keys(burns).length >= maxBurns) return false
        var burn = {target:target, entity:entity, model:model, from:{radii:from.radii.slice(), strength:from.strength}, to:hole,
            start:frameTick - Math.max(0, fire.elapsed), duration:Math.max(4, fire.duration), shown:from}
        if (shaderBurns) {
            burn.growFrom = areaScale(from, hole)
            // The shader starts now; skip what the server says has already elapsed.
            var remaining = Math.max(1, burn.duration - Math.max(0, fire.elapsed))
            try {
                if (putHole(entity, model, hole) && Cutout.animate(entity, model, holeKey(hole), burn.growFrom, remaining,
                        coolTicks, emberLow, emberHigh, emberGlow)) {
                    burn.animated = true
                    burn.start = frameTick
                    burn.duration = remaining
                    burns[key] = burn
                    return true
                }
            } catch (error) {
                shaderBurns = false
                log('warn','[battle_damage] SurfaceCutoutApi.animate unavailable (needs MmdSkin 0.9.52), burns redraw per tick: ' + error)
            }
        }
        burns[key] = burn
        return burnFrame(burn) !== null
    }
    // Returns true when finished, false while running, null when the cutout could not be put.
    function burnFrame(burn) {
        var age = frameTick - burn.start, t = Math.min(1, age / burn.duration), grow = 1 - (1 - t) * (1 - t)
        var to = burn.to, from = burn.from
        var hole = Object.assign({}, to, {
            radii: to.radii.map(function (r,i) { return from.radii[i] + (r - from.radii[i]) * grow }),
            strength: from.strength + (to.strength - from.strength) * grow})
        var heat = age < burn.duration ? 1 : Math.max(0, 1 - (age - burn.duration) / Math.max(1, coolTicks))
        if (heat > 0) {
            var flicker = 0.5 + 0.5 * Math.sin(frameTick * 1.7 + (to.seed % 97)) * Math.sin(frameTick * 0.63 + 1.3)
            hole.edgeRgb = mixRgb(to.edgeRgb, mixRgb(emberLow, emberHigh, flicker * 0.6 * heat), 0.55 + 0.45 * heat)
            hole.edgeWidth = to.edgeWidth * (1 + 0.5 * heat)
        }
        burn.shown = hole
        if (!putHole(burn.entity, burn.model, hole)) return null
        return heat <= 0 && t >= 1
    }
    function tickBurns() {
        Object.keys(burns).forEach(function (key) {
            var burn = burns[key]
            if (burn.entity.isRemoved()) { stopFlames(key); delete burns[key]; return }
            if (burn.animated) {
                if (frameTick - burn.start >= burn.duration + coolTicks) { stopFlames(key); delete burns[key] }
                return
            }
            var done = burnFrame(burn)
            if (done !== false) { if (done) putHole(burn.entity, burn.model, burn.to); stopFlames(key); delete burns[key] }
        })
    }
    // Flame points on the burn front: around the hole's edge in its cloth plane, mapped to this frame's world
    // positions. Once per tick per burn while it spreads; the effect itself lives in battle_damage_fire_photon.js.
    var flameCfg = spread && spread.flames && typeof spread.flames === 'object' ? spread.flames : {}
    var flamePoints = number(flameCfg.points) ? Math.max(1, Math.min(8, Math.floor(flameCfg.points))) : 4
    function stopFlames(key) {
        var flames = global.restBurnFlames
        if (flames && typeof flames.stop === 'function') { try { flames.stop(key) } catch (error) {} }
    }
    function frontPoints(burn, count) {
        var hole = burn.to, n = hole.normal || [0, 0, 1], scale = burn.animated ? shownScale(burn) : 1
        var helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
        var t1 = [n[1] * helper[2] - n[2] * helper[1], n[2] * helper[0] - n[0] * helper[2], n[0] * helper[1] - n[1] * helper[0]]
        var l1 = Math.sqrt(t1[0] * t1[0] + t1[1] * t1[1] + t1[2] * t1[2]) || 1
        t1 = t1.map(function (v) { return v / l1 })
        var t2 = [n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0]]
        var rest = [], normals = [], turn = (frameTick * 0.618 + (hole.seed % 101) * 0.01) % 1
        // KubeJS Rhino rejects reusing a loop variable that a nested function also names: keep every name unique.
        var tau = Math.acos(-1) * 2
        for (var i = 0; i < count; i++) {
            var angle = (turn + i / count) * tau, ca = Math.cos(angle), sa = Math.sin(angle)
            var dir = [ca * t1[0] + sa * t2[0], ca * t1[1] + sa * t2[1], ca * t1[2] + sa * t2[2]]
            var inv = Math.pow(dir[0] / hole.radii[0], 2) + Math.pow(dir[1] / hole.radii[1], 2) + Math.pow(dir[2] / hole.radii[2], 2)
            var reach = scale * Math.sqrt(hole.strength / Math.max(1e-9, inv))
            rest.push(hole.center[0] + dir[0] * reach, hole.center[1] + dir[1] * reach, hole.center[2] + dir[2] * reach)
            normals.push(n[0], n[1], n[2])
        }
        return {rest: rest, normals: normals}
    }
    function renderFlames() {
        var flames = global.restBurnFlames
        // Off by default: vanilla already shows the entity on fire; the burn itself is the shader's ember edge.
        if (flameCfg.enabled !== true || !SurfacePoint || !flames || typeof flames.update !== 'function') return
        Object.keys(burns).forEach(function (key) {
            var burn = burns[key], age = frameTick - burn.start
            if (burn.flameTick === frameTick) return
            burn.flameTick = frameTick
            // Flames while spreading, thinning out over the first half of the cooling.
            var heat = age < burn.duration ? 1 : Math.max(0, 1 - (age - burn.duration) / Math.max(1, coolTicks * 0.5))
            if (heat <= 0) { stopFlames(key); return }
            var front = frontPoints(burn, flamePoints), world = null
            try { world = SurfacePoint.worldPoints(burn.entity, burn.model, front.rest, front.normals) }
            catch (error) { SurfacePoint = null; log('warn','[battle_damage] SurfacePointApi failed, no burn flames: ' + error); return }
            if (!world) return
            var points = []
            for (var i = 0; i + 5 < world.length; i += 6) {
                if (!(world[i] === world[i])) continue
                points.push([world[i], world[i + 1], world[i + 2], world[i + 3], world[i + 4], world[i + 5]])
            }
            try { flames.update(key, points, heat) } catch (error) { log('warn','[battle_damage] burn flames: ' + error) }
        })
    }
    function receiveProbe(event) {
        var probe = read(event,2400)
        if (!matches(probe) || !modelConfig(probe.model) || !vector(probe.ray,6) || queue.length >= 32) return
        probe.receivedAt = Date.now()
        probe.expires = frameTick + cfg.probeTimeoutTicks
        queue.push(probe)
    }
    function cutOut(hole,rest,area) {
        var extent = hole.strength - (area ? 0 : 0.475 * hole.jagged)
        if (extent <= 0) return false
        if (hole.normal && Math.abs((rest[0]-hole.center[0])*hole.normal[0] + (rest[1]-hole.center[1])*hole.normal[1] +
                (rest[2]-hole.center[2])*hole.normal[2]) >= hole.half) return false
        var d = 0
        for (var i=0;i<3;i++) d += Math.pow((rest[i]-hole.center[i])/hole.radii[i],2)
        return d < extent
    }
    function through(entry,sample) {
        var preview = previews[String(entry.entity.uuid)]
        if (preview && (preview.model !== entry.model || preview.entity !== entry.entity)) preview = null
        return (preview && preview.hole && preview.hole.materials.indexOf(sample.materialName) >= 0 && cutOut(preview.hole,sample.rest)) ||
            entry.state.holes.concat(entry.state.fills || []).some(function (hole) {
            return (!preview || hole !== preview.previous) && entry.applied[hole.id] && hole.materials.indexOf(sample.materialName) >= 0 && cutOut(hole,sample.rest)
        })
    }
    function trace(entity,probe,behind) {
        var r = probe.ray, at = 0, first = null, entry = entries[probe.targetUuid]
        if (entry && entry.model !== probe.model) entry = null
        for (var i=0;i<3 && at<1;i++) {
            var hit = Raycast.raycastModel(entity,probe.model,r[0]+(r[3]-r[0])*at,r[1]+(r[4]-r[1])*at,
                r[2]+(r[5]-r[2])*at,r[3],r[4],r[5]).orElse(null)
            if (!hit || String(hit.modelId()) !== probe.model) break
            var sample = {materialName:String(hit.materialName() || ''),materialIndex:Number(hit.materialIndex()),
                boneName:String(hit.boneName() || ''),rest:vec(hit.restPosition()),world:vec(hit.worldPosition()),
                fraction:at+(1-at)*Number(hit.fraction())}
            if (!first) first = sample
            if (!entry || !through(entry,sample)) { if (behind) sample.pmx=vec(hit.modelPosition()); return sample }
            at = sample.fraction + 0.0002
        }
        return behind ? null : first
    }
    function traceBehindCutout(entity,sample,camera) {
        var entry = world() && entries[sample.target]
        if (!entry || entry.entity !== entity || entry.model !== sample.model || !sample.rest || !through(entry,sample)) return null
        var eye = vec(camera), delta = sample.world.map(function (n,i) { return n-eye[i] })
        var length = Math.sqrt(delta[0]*delta[0]+delta[1]*delta[1]+delta[2]*delta[2])
        if (!(length>0)) return null
        var from = sample.world.map(function (n,i) { return n+delta[i]*0.002/length })
        var to = sample.world.map(function (n,i) { return n+delta[i]*0.8/length })
        return trace(entity,{ray:from.concat(to),model:sample.model,targetUuid:sample.target},true)
    }
    function patchRow(hole) {
        var row = hole.center.concat(hole.radii,[hole.strength,hole.jagged,hole.seed])
        return hole.normal ? row.concat(hole.normal,[hole.half]) : row.concat([0,0,0,0])
    }
    function partMask(stage,holes,fills) {
        return {all:false,stage:stage,patches:holes.map(patchRow),detached:fills.map(patchRow)}
    }
    function lengthSquared(v) { return v[0]*v[0] + v[1]*v[1] + v[2]*v[2] }
    function cutPosition(samples, rest, spacing) {
        var best = 0, distance = Infinity
        for (var i=0;i<samples.length;i+=7) {
            var x = rest[0]-samples[i], y = rest[1]-samples[i+1], z = rest[2]-samples[i+2]
            var squared = x*x+y*y+z*z
            if (squared < distance) { best = i; distance = squared }
        }
        var p = samples.slice(best,best+3), n = samples.slice(best+3,best+6)
        if (distance <= spacing*spacing) {
            var off = (rest[0]-p[0])*n[0]+(rest[1]-p[1])*n[1]+(rest[2]-p[2])*n[2]
            p = rest.map(function (v,i) { return v-off*n[i] })
        }
        return {center:p,normal:n,half:samples[best+6],distance:distance}
    }
    function openArea(samples, cells, cell, holes) {
        var stride = Math.max(1,Math.ceil(samples.length/7/1200))*7, open = 0, count = 0
        for (var i=0;i<samples.length;i+=stride) {
            var x = samples[i], y = samples[i+1], z = samples[i+2], rest = [x,y,z]
            if ((cells && cells[Math.floor(x/cell)+','+Math.floor(y/cell)+','+Math.floor(z/cell)]) ||
                holes.some(function (hole) { return cutOut(hole,rest,true) })) open++
            count++
        }
        return open/count
    }
    var cellSets = Object.create(null)
    function stageCells(modelId, part, stage) {
        var model = own(fragmentRegions,modelId), region = model && keyed(model.parts,modelId,part)
        var key = modelId + '/' + part + '/' + stage
        if (!(stage > 0) || !region || !region.cells[stage-1]) return null
        if (!cellSets[key]) {
            var flat = region.cells[stage-1], cells = Object.create(null)
            for (var i=0;i<flat.length;i+=3) cells[flat[i]+','+flat[i+1]+','+flat[i+2]] = true
            cellSets[key] = cells
        }
        return cellSets[key]
    }
    function targetShare(curve,loss) {
        if (loss <= curve[0][0]) return curve[0][1]
        for (var i=1;i<curve.length;i++) {
            var a = curve[i-1], b = curve[i]
            if (loss <= b[0]) return a[1] + (b[1]-a[1])*(loss-a[0])/(b[0]-a[0])
        }
        return curve[curve.length-1][1]
    }
    function previewHole(probe, part, def, hit, samples, cells, cell, holes, fills, style, sizing, severity) {
        var rest = hit.rest.map(function (v,i) { return Math.min(def.restBounds.max[i],Math.max(def.restBounds.min[i],v)) })
        if ((cells && cells[rest.map(function (v) { return Math.floor(v/cell) }).join(',')]) ||
                fills.some(function (fill) { return cutOut(fill,rest,true) })) return null
        var shape = global.restBattleDamageHoleShape(style,severity,1,sizing)
        if (!shape) return null
        var spacing = surfaces.spacing || 0.3, cut = cutPosition(samples,rest,spacing)
        var reach = number(cfg.surfaceSnapReach) ? cfg.surfaceSnapReach : 0.8
        if (cut.distance > reach*reach) return null
        if (style.surfaceSlash && cut.normal && global.restBattleDamageOrientSlash)
            shape.radii = global.restBattleDamageOrientSlash(shape.radii, cut.normal)
        var nearest = null, merge = number(cfg.mergeRadius) ? cfg.mergeRadius : 0.45, distance = merge*merge
        holes.forEach(function (hole) {
            var n = hole.normal, m = cut.normal
            if (n && n[0]*m[0]+n[1]*m[1]+n[2]*m[2] < 0.5) return
            var d = lengthSquared(hole.center.map(function (v,i) { return v-cut.center[i] }))
            if (d <= distance && (!nearest || d < distance)) { nearest = hole; distance = d }
        })
        if (nearest) {
            var merged = global.restBattleDamageMergedHole(nearest,cut.center,shape,cfg.mergeMaxRadius || 1.6,!!sizing)
            var moved = cutPosition(samples,merged.center,spacing)
            return {previous:nearest,hole:Object.assign({},nearest,merged,moved)}
        }
        return {previous:null,hole:Object.assign(cut,shape,{part:part,materials:def.materials,seed:probe.seed,
            jagged:style.jagged,edgeWidth:style.edgeWidth,edgeRgb:style.edgeRgb})}
    }
    function paintImpact(probe, hit) {
        var id = probe.targetUuid, entry = entries[id], model = modelConfig(probe.model)
        if (!entry || entry.model !== probe.model || entry.entity !== entityFor(probe) || previews[id] || !hit ||
            !surfaces || !number(probe.damage) || !number(probe.seed)) return
        var modelSlots = fragmentSlots(probe.model), surface = own(surfaces.models,probe.model)
        if (!modelSlots || !surface) return
        var part = Object.keys(modelSlots).filter(function (name) {
            var def = own(model.parts,name)
            return def && def.materials.indexOf(hit.materialName) >= 0
        })[0]
        var row = part && own(entry.state.parts,part), def = row && model.parts[part]
        // A garment split out of a shared material has no samples of its own here: the server answers it.
        var samples = part && !(def && def.split) && keyed(surface.parts,probe.model,part)
        if (!row || row.hidden || def.damageable === false || !Array.isArray(samples) || !samples.length) return
        var styleId = probe.style, style = own(cfg.styles,styleId)
        if (typeof style === 'string') { styleId = style; style = own(cfg.styles,styleId) }
        if (!style) { styleId = 'projectile'; style = cfg.styles.projectile }
        var wear = cfg.wear, cloth = wear && own(wear.cloths,def.cloth || own(wear.partCloth,part))
        var factor = own(cloth,wear && own(wear.styleKinds,style.styleId || styleId))
        var ratio = probe.damage / (cfg.damageReference || Math.max(1,Number(entry.entity.getMaxHealth())))
        var baseWear = wear && number(wear.perReference) && wear.perReference > 0 ? wear.perReference : cfg.durabilityPerReference
        var durability = Math.max(0,row.durability-ratio*baseWear*(number(factor) ? Math.max(0,Math.min(4,factor)) : 1))
        if (durability >= row.durability) return
        var loss = 1-durability/row.maxDurability, stage = row.stage || 0, nextStage = stage
        var region = own(fragmentRegions,probe.model), stagePart = region && keyed(region.parts,probe.model,part)
        var thresholds = def.stageThresholds || model.damageStageThresholds || []
        var entity = entry.entity, owner = 'rest:battle_damage/preview/' + probe.token, morphs = []
        var holes = entry.state.holes.filter(function (hole) { return hole.part === part && entry.applied[hole.id] })
        var fills = entry.state.fills.filter(function (fill) { return fill.part === part && entry.applied[fill.id] })
        var before = partMask(stage,holes,fills), after, patch, mask, key
        if (durability === 0) {
            if (!MorphPreview || !def.hideMorph || !MorphPreview.setOwned(entity,def.hideMorph,1,owner)) return
            morphs.push(def.hideMorph)
            after = {all:true,stage:0,patches:[]}
        } else {
            if (stagePart) thresholds.forEach(function (threshold,i) {
                if (loss >= threshold) nextStage = Math.max(nextStage,i+1)
            })
            if (nextStage !== stage) {
                if (!MorphPreview) return
                stagePart.morphs.forEach(function (name,i) {
                    if (MorphPreview.setOwned(entity,name,i+1 === nextStage ? 1 : 0,owner)) morphs.push(name)
                })
                if (morphs.length !== stagePart.morphs.length) { MorphPreview.releaseOwned(entity,owner); return }
            }
            var cells = stageCells(probe.model,part,nextStage), cell = region && region.cell
            var curve = wear && (def.areaCurve || wear.areaCurve), sizing = null
            var area = surface.areas && keyed(surface.areas,probe.model,part)
            if (curve && curve.length >= 2 && number(area)) {
                var target = targetShare(curve,loss), present = openArea(samples,cells,cell,holes.concat(fills))
                var styleLimit = own(wear.styleMaxScale,style.styleId || styleId)
                sizing = {area:Math.max(0,target-present)*area,
                    minScale:number(wear.minHoleScale) ? wear.minHoleScale : 0.6,
                    maxScale:number(styleLimit) ? styleLimit : 2.2,
                    maxRadius:number(wear.ripMaxRadius) ? Math.max(cfg.mergeMaxRadius || 1.6,Math.min(6,wear.ripMaxRadius)) : 3}
            }
            if (style.surfaceSlash && vector(probe.side,3) && Math.abs(probe.side[0]) > Math.abs(probe.side[2]))
                style = Object.assign({},style,{radii:[style.radii[2],style.radii[1],style.radii[0]]})
            patch = previewHole(probe,part,def,hit,samples,cells,cell,holes,fills,style,sizing,Math.min(1,0.62*ratio+0.38*loss))
            if (patch) {
                key = patch.previous ? 'rest:battle_damage/' + patch.previous.id : owner
                if (!putHole(entity,probe.model,patch.hole,key)) { patch = null; key = null }
            }
            if (!patch && nextStage === stage) return
            after = partMask(nextStage,holes.filter(function (hole) { return !patch || hole !== patch.previous }),fills)
            if (patch) { mask = patchRow(patch.hole); after.patches.push(mask) }
        }
        var motion = vector(probe.position,3) ? [Number(entity.getX()),Number(entity.getY()),Number(entity.getZ())].map(function (v,i) {
            return v-probe.position[i]
        }) : [0,0,0]
        if (lengthSquared(motion)<0.0001 && typeof entity.getDeltaMovement === 'function') motion = vec(entity.getDeltaMovement())
        var trackMotion = lengthSquared(motion)<0.0001
        if (trackMotion) motion = probe.ray.slice(3).map(function (v,i) { return v-probe.ray[i] })
        var preview = {entity:entity,model:probe.model,key:key,token:probe.token,part:part,hole:patch && patch.hole,
            previous:patch && patch.previous,mask:mask,after:after,morphs:morphs.length > 0,owner:owner,tick:probe.tick,trackMotion:trackMotion,
            expires:frameTick+cfg.probeTimeoutTicks+2}
        previews[id] = preview
        queueFragments({entityId:probe.entityId,targetUuid:id,dimension:probe.dimension,model:probe.model,
            receivedAt:probe.receivedAt,preview:preview,fragments:{motion:motion,started:probe.started,
                batches:[{slots:modelSlots[part],part:part,before:before,after:after,seed:probe.seed}]}})
    }
    function render(event) {
        var stage = event.getStage()
        if (!world() || !mc.player) return
        if (FragmentApi && (stage.equals(Stage.AFTER_SKY) || (pendingViews.length || nextCuts.length) && stage.equals(Stage.AFTER_SOLID_BLOCKS))) {
            renderFrame++
            var settled = Object.create(null)
            pendingViews.splice(0).forEach(function (view) {
                if (view.impactId) settled[view.impactId] = true
                applySync(view,true)
            })
            nextCuts.splice(0).forEach(function (cut) {
                if (!settled[cut.probe.token] && cut.probe.expires > frameTick) paintImpact(cut.probe,cut.hit)
            })
            return
        }
        if (!stage.equals(Stage.AFTER_ENTITIES)) return
        // Flames are decoration: an error here must never escape the render event (it crashes the client).
        try { renderFlames() }
        catch (error) {
            SurfacePoint = null
            log('error','[battle_damage] burn flames disabled after an error: ' + error)
        }
        if (FragmentApi) {
            var debug = cfg.fragments.debug === true, completed = []
            fragmentQueue = fragmentQueue.filter(function (packet) {
                if (packet.expires <= frameTick || !matches(packet)) return false
                var entity = entityFor(packet)
                if (!entity) return false
                try {
                    var started = debug ? Date.now() : 0
                    var motion = packet.motion, partial = event.getPartialTick()
                    var tracking = packet.preview && packet.preview.trackMotion
                    var emitted = tracking ?
                        FragmentApi.emit(entity,packet.model,packet.payload,motion[0],motion[1],motion[2],partial,true) :
                        FragmentApi.emit(entity,packet.model,packet.payload,motion[0],motion[1],motion[2],partial)
                    if (emitted > 0 && packet.preview) packet.preview.emitted = true
                    if (emitted >= 0 && started)
                        completed.push({packet:packet,line:'[battle_damage] Cloth fragments emitted=' + emitted + ' motion=' + JSON.stringify(packet.motion) +
                            ' renderQueueMs=' + (started - packet.receivedAt) + ' geometryMs=' + (Date.now() - started) +
                            ' cutFrame=' + packet.cutFrame + ' fragmentFrame=' + renderFrame + ' predicted=' + !!packet.preview +
                            ' regions=' + JSON.stringify(packet.batches.map(function (b) { return [b.part,b.after.all] }))})
                    return false
                }
                catch (error) { log('warn','[battle_damage] Cloth fragment render: ' + error); return false }
            })
            var eye = vec(event.getCamera().getPosition())
            var drawStart = completed.length ? Date.now() : 0
            FragmentApi.render(event.getPoseStack().last().pose(),eye[0],eye[1],eye[2],event.getPartialTick())
            if (drawStart) {
                var painted = Date.now()
                completed.forEach(function (row) {
                    log('info',row.line + ' drawMs=' + (painted - drawStart) +
                        (row.packet.started ? ' clockDeltaMs=' + (painted - row.packet.started) : ''))
                })
            }
        }
        queue.splice(0,4).forEach(function (probe) {
            if (probe.expires<=frameTick || !matches(probe)) return
            var started = cfg.fragments && cfg.fragments.debug === true ? Date.now() : 0
            var entity = entityFor(probe), result = entity ? trace(entity,probe) : null
            if (started) log('info','[battle_damage] timing raycastMs=' + (Date.now() - started))
            if (result && FragmentApi && probe.visual === true && cfg.fragments.immediate === true)
                nextCuts.push({probe:probe,hit:result})
            if (probe.observe === false) return
            if (!result) result = {miss:true}
            result.token=probe.token; result.entityId=probe.entityId; result.targetUuid=probe.targetUuid
            result.dimension=probe.dimension; result.model=probe.model; result.tick=probe.tick
            mc.player.sendData(channel+'hit',{json:JSON.stringify(result)})
        })
    }
    function getState(entity) {
        if (!entity || !world()) return null
        var row = entries[String(entity.uuid)]
        return row && row.entity === entity ? JSON.parse(JSON.stringify(row.state)) : null
    }
    global.restBattleDamageClient = {getState:getState,traceBehindCutout:traceBehindCutout,render:render,dispose:function () {
        reset()
        // A reload declares them again; a config without detach then leaves none behind.
        if (typeof Cutout.clearCloths === 'function') declaredCloths.filter(function (name, i) { return declaredCloths.indexOf(name) === i })
            .forEach(function (name) { Cutout.clearCloths(name) })
    }}
    function releaseErosion(id) {
        var view = erosionViews[id]
        if (!view) return
        Erosion.clear(view.entity,view.model,null)
        delete erosionViews[id]
    }
    function localTime() { return Number(level.getTime()) }
    function setErosion(id, entity, packet) {
        var model = modelConfig(packet.model), def = model && own(model.parts,packet.part)
        var fields = own(erosionFields,packet.model), field = def && def.split ? null : keyed(fields,packet.model,packet.part)
        var defs = erosionRules(packet.model), rule = own(defs,packet.part)
        var edge = rule && own(cfg.erosion.edges,rule.edge)
        if (!field || !edge || !model || !def || !vector(packet.progress,field.contacts.length)) return
        var existing = erosionViews[id]
        if (existing && (existing.model !== packet.model || existing.entity !== entity)) {
            releaseErosion(id)
            existing = null
        }
        var previous = existing && own(existing.parts,packet.part)
        if (previous && packet.tick < previous.tick) return
        var stats = cfg.erosion.debug === true, at = stats ? Date.now() : 0
        if (!uploadedFields[field.id]) {
            var p = field.origin, n = field.size
            if (!Erosion.defineField(field.id,p[0],p[1],p[2],field.step,n[0],n[1],n[2],field.arrival)) return
            uploadedFields[field.id] = true
        }
        var material = rule.materials || model.parts[packet.part].materials
        var wet = entity.isInWater(), requested = packet.active | 0
        var active = wet ? 0 : requested, rate = number(packet.rate) ? packet.rate : 0
        var elapsed = Math.max(0,Math.min(12,localTime()-(number(packet.clock) ? packet.clock : localTime())))
        var progress = [-1,-1,-1,-1], rates = [0,0,0,0]
        packet.progress.forEach(function (p,i) {
            rates[i] = (active & (1 << i)) !== 0 ? rate : 0
            progress[i] = Math.min(1,p+rates[i]*elapsed)
        })
        if (!Erosion.set(entity,packet.model,field.id,material,progress,rates,active,
                edge.dark,edge.low,edge.high,edge.fringe,edge.width,edge.flow,edge.glow)) return
        if (!existing) existing = erosionViews[id] = {model:packet.model,entity:entity,parts:Object.create(null)}
        existing.parts[packet.part] = {tick:packet.tick,at:localTime(),active:active,rate:rate,progress:progress.slice(0,packet.progress.length),
            materials:material,pending:wet && requested ? packet : null}
        if (at && packet.started) log('info','[battle_damage][erosion] local part=' + packet.part +
            ' active=' + active + ' notifyToPreviewMs=' + (Date.now()-packet.started) + ' setupMs=' + (Date.now()-at))
    }
    function applyErosionSnapshot(packet,entity) {
        var id = packet.targetUuid, view = erosionViews[id], state = packet.state
        if (view && (view.model !== packet.model || view.entity !== entity || !state)) releaseErosion(id)
        if (!state || !state.parts) return
        var fields = own(erosionFields,packet.model)
        if (!fields) return
        var fieldModel = own(cfg.models,packet.model)
        Object.keys(fields).forEach(function (key) {
            var part = partForKey(fieldModel,key) || key
            var row = own(state.parts,part), current = erosionViews[id], previous = current && own(current.parts,part)
            if (row && row.erosion) {
                setErosion(id,entity,{model:packet.model,part:part,progress:row.erosion.progress,
                    active:row.erosion.active,rate:row.erosion.rate,clock:packet.clock,tick:packet.tick})
            } else if (previous && packet.tick >= previous.tick) {
                Erosion.clear(entity,packet.model,previous.materials)
                delete current.parts[part]
            }
        })
    }
    if (Erosion) NetworkEvents.dataReceived(channel+'erosion',function (event) {
        var packet = read(event,2000)
        if (!matches(packet)) return
        var entity = entityFor(packet)
        if (entity) setErosion(packet.targetUuid,entity,packet)
    })
    NetworkEvents.dataReceived(channel+'sync',receiveSync)
    NetworkEvents.dataReceived(channel+'probe',receiveProbe)
    function queueFragments(packet) {
        var effect = packet.fragments
        if (!vector(effect.motion,3) || !Array.isArray(effect.batches) || effect.batches.length > 12) return
        var model = own(fragmentRegions,packet.model)
        var batches = effect.batches.filter(function (batch) {
            return batch && batch.before && batch.after && !batch.before.all
        })
        batches.forEach(function (batch) {
            var part = model && model.parts && keyed(model.parts,packet.model,batch.part)
            if (part && part.cells) {
                batch.cell = model.cell
                var cells = part.cells[batch.before.stage - 1]
                batch.before.cells = batch.previewCells ? (cells || []).concat(batch.previewCells) : cells
                delete batch.previewCells
                batch.after.cells = part.cells[batch.after.stage - 1]
            }
        })
        if (!batches.length) return
        if (fragmentQueue.length >= 16) fragmentQueue.shift()
        fragmentQueue.push({entityId:packet.entityId, targetUuid:packet.targetUuid, dimension:packet.dimension,
            model:packet.model, batches:batches, payload:JSON.stringify(batches), motion:effect.motion,
            started:effect.started, receivedAt:packet.receivedAt, preview:packet.preview,
            cutFrame:renderFrame, expires:frameTick+1})
    }
    function tickErosion(id) {
        var view = erosionViews[id], entity = view.entity
        if (entity.isRemoved() || level.getEntity(entity.getId()) !== entity) { releaseErosion(id); return }
        Object.keys(view.parts).forEach(function (part) {
            var burn = view.parts[part], elapsed = localTime()-burn.at
            var wet = entity.isInWater()
            if (burn.pending && !wet && elapsed < 24) { setErosion(id,entity,burn.pending); return }
            if (!burn.active || (!wet && elapsed < 24)) return
            var progress = burn.progress.map(function (value,i) {
                return burn.active & (1 << i) ? Math.min(1,value+burn.rate*Math.max(0,elapsed)) : value
            })
            setErosion(id,entity,{model:view.model,part:part,progress:progress,active:0,rate:0,tick:burn.tick})
        })
    }
    ClientEvents.tick(function () {
        frameTick++
        if (!world()) return
        Object.keys(erosionViews).forEach(tickErosion)
        tickBurns()
        queue=queue.filter(function (probe) { return probe.expires>frameTick })
        Object.keys(previews).forEach(function (id) {
            var preview = previews[id]
            if (preview.entity.isRemoved() || level.getEntity(preview.entity.getId()) !== preview.entity) clearPreview(id,false)
            else if (preview.expires<=frameTick) clearPreview(id,true)
        })
        Object.keys(entries).forEach(function (id) {
            var row=entries[id]
            if (row.entity.isRemoved() || level.getEntity(row.entity.getId())!==row.entity) {
                Cutout.clearModel(row.entity,row.model); delete entries[id]
            }
        })
    })
})()
