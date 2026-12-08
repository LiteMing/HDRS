// requires: mmdskin
;(function () {
    var Cutout = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCutoutApi')
    var Overlay = Java.loadClass('com.shiroha.mmdskin.api.SurfaceOverlayApi')
    var Raycast = Java.loadClass('com.shiroha.mmdskin.api.ModelRaycastApi')
    var Stage = Java.loadClass('net.minecraftforge.client.event.RenderLevelStageEvent$Stage')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var channel = 'rest:battle_damage_', slots = Math.min(24, cfg.maxHoles)
    var STYLE_CUT = 1, STYLE_BRUISE = 2, STYLE_BURN = 3
    var STYLE_PUNCTURE = 4, STYLE_BLOOD = 5, STYLE_BANDAGE = 6
    var entries = Object.create(null), queue = [], level = null, frameTick = 0, styledOverlayApi = null

    if (global.restBattleDamageClient) global.restBattleDamageClient.dispose()

    function own(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null }
    function number(value) { return typeof value === 'number' && isFinite(value) }
    function vector(value, n) { return Array.isArray(value) && value.length === n && value.every(number) }
    function vec(p) { return [Number(p.x()), Number(p.y()), Number(p.z())] }
    function key(id) { return 'rest:battle_damage/' + id }
    function surfaceKey(kind, id, materialIndex) { return 'rest:injury/' + kind + '/' + id + '/' + materialIndex }
    function clearSurface(entity, model, applied) {
        Object.keys(applied || {}).forEach(function (patchKey) { Overlay.clear(entity, model, patchKey) })
    }
    function reset() {
        Object.keys(entries).forEach(function (id) {
            var old = entries[id]
            if (old.model) Cutout.clearModel(old.entity, old.model)
            if (old.model) clearSurface(old.entity, old.model, old.appliedSurfaces)
        })
        entries = Object.create(null)
        queue = []
    }
    function world() {
        if (level !== mc.level) { reset(); level = mc.level }
        return level
    }
    function read(event, max) {
        var raw = String(event.data.getString('json'))
        if (!raw || raw.length > max) return null
        try { return JSON.parse(raw) } catch (invalid) { return null }
    }
    function matches(packet) { return packet && world() && packet.dimension === String(level.dimension) }
    function entityFor(packet) {
        var entity = level.getEntity(packet.entityId)
        return entity && String(entity.uuid) === packet.targetUuid ? entity : null
    }
    function acceptHole(model, hole) {
        if (!hole || !/^h[1-9][0-9]{0,9}$/.test(hole.id)) return false
        var part = own(model.parts, hole.part)
        return part && Array.isArray(hole.materials) && hole.materials.length === part.materials.length &&
            hole.materials.every(function (name, i) {
                return name === part.materials[i] && (model.skinMaterials || []).indexOf(name) < 0
            }) && vector(hole.center, 3) && vector(hole.radii, 3) && hole.radii.every(function (n) { return n > 0 && n <= 6 }) &&
            number(hole.strength) && hole.strength > 0 && hole.strength <= 1 && number(hole.jagged) && hole.jagged >= 0 && hole.jagged <= 1 &&
            number(hole.edgeWidth) && hole.edgeWidth >= 0 && hole.edgeWidth <= 0.5 && number(hole.edgeRgb) && number(hole.seed)
    }
    function acceptInjury(model, injury) {
        return injury && /^w[1-9][0-9]{0,9}$/.test(injury.id) && own(model.parts, injury.part) &&
            vector(injury.center, 3) && vector(injury.radii, 3) && injury.radii.every(function (n) { return n > 0 && n <= 6 }) &&
            ['bruise','cut','burn','puncture'].indexOf(injury.kind) >= 0 && number(injury.severity) &&
            injury.severity > 0 && injury.severity <= 1 && typeof injury.bandaged === 'boolean'
    }
    function acceptBlood(model, stain) {
        return stain && /^b[1-9][0-9]{0,9}$/.test(stain.id) && own(model.parts, stain.part) &&
            vector(stain.center, 3) && vector(stain.radii, 3) && stain.radii.every(function (n) { return n > 0 && n <= 6 }) &&
            number(stain.amount) && stain.amount > 0 && stain.amount <= 1 && number(stain.seed)
    }
    function woundColor(kind) {
        if (kind === 'cut') return {style: STYLE_CUT, rgb: 0x9e1824, grain: 0.35, jagged: 0.42, normal: 0.35, solid: false}
        if (kind === 'burn') return {style: STYLE_BURN, rgb: 0x5c2b1a, grain: 0.65, jagged: 0.72, normal: 0.40, solid: false}
        if (kind === 'puncture') return {style: STYLE_PUNCTURE, rgb: 0x8f1420, grain: 0.45, jagged: 0.35, normal: 0.25, solid: false}
        return {style: STYLE_BRUISE, rgb: 0x623966, grain: 0.55, jagged: 0.65, normal: 0, solid: false}
    }
    function applySurface(entity, modelName, model, state, previous) {
        var materials = model.woundMaterials || [], wanted = Object.create(null), applied = Object.create(null)
        var configuredBudget = Number(cfg.wounds && cfg.wounds.maxSurfacePatches) || 8
        var budget = Math.min(10, Math.max(0, Math.floor(configuredBudget))), candidates = []
        function put(kind, id, materialIndex, material, center, radii, rgb, opacity, grain, normal, solid, seed, priority, style, jagged) {
            var patchKey = surfaceKey(kind, id, materialIndex)
            wanted[patchKey] = true
            var signature = JSON.stringify([center,radii,rgb,opacity,grain,normal,solid,seed,style,jagged])
            var wasApplied = previous && previous.appliedSurfaces && previous.appliedSurfaces[patchKey] === signature
            if (!wasApplied && styledOverlayApi !== false) {
                try {
                    if (typeof Overlay.putStyled === 'function') {
                        styledOverlayApi = true
                        wasApplied = Overlay.putStyled(entity, modelName, patchKey, material, priority,
                            center[0],center[1],center[2],radii[0],radii[1],radii[2],rgb,opacity,grain,seed,
                            0,0,normal,solid,style,jagged)
                    } else styledOverlayApi = false
                } catch (missingStyledApi) {
                    styledOverlayApi = false
                }
                if (styledOverlayApi === false)
                    console.info('[battle_damage] MmdSkin putStyled is unavailable; using putDetailed for surface overlays')
            }
            if (!wasApplied && styledOverlayApi === false)
                wasApplied = Overlay.putDetailed(entity, modelName, patchKey, material, priority,
                    center[0],center[1],center[2],radii[0],radii[1],radii[2],rgb,opacity,grain,seed,
                    0,0,normal,solid)
            if (wasApplied) applied[patchKey] = signature
        }
        var injuryItems = state.injuries.map(function (injury) {
            return {kind:injury.bandaged ? 'bandage' : 'wound', item:injury, priority:injury.bandaged ? 100 : 60}
        })
        var bloodItems = state.bloodStains.map(function (stain) {
            return {kind:'blood', item:stain, priority:55}
        })
        function byPriorityAndId(a, b) {
            if (a.priority !== b.priority) return b.priority - a.priority
            return Number(b.item.id.slice(1)) - Number(a.item.id.slice(1))
        }
        injuryItems.sort(byPriorityAndId)
        bloodItems.sort(byPriorityAndId)
        var slotsPerItem = Math.max(1, materials.length)
        var totalSlots = Math.floor(budget / slotsPerItem)
        var reservedBlood = Math.min(bloodItems.length, Math.floor(totalSlots / 2))
        var injurySlots = Math.min(injuryItems.length, totalSlots - reservedBlood)
        var bloodSlots = Math.min(bloodItems.length, totalSlots - injurySlots)
        candidates = injuryItems.slice(0, injurySlots).concat(bloodItems.slice(0, bloodSlots))
        candidates.forEach(function (candidate) {
            if (budget < materials.length) return
            budget -= materials.length
            var item = candidate.item
            if (candidate.kind === 'bandage') {
                var wrapRadii = [Math.min(6, Math.max(0.38, item.radii[0] * 1.25)),
                    Math.min(6, Math.max(0.24, item.radii[1] * 0.85)),
                    Math.min(6, Math.max(0.55, item.radii[2] * 1.15))]
                materials.forEach(function (material, index) {
                    put('bandage',item.id,index,material,item.center,wrapRadii,0xf1e5d1,0.98,0.35,0.45,true,
                        Number(item.id.slice(1))*13+index,100,STYLE_BANDAGE,0)
                })
            } else if (candidate.kind === 'wound') {
                var style = woundColor(item.kind)
                materials.forEach(function (material, index) {
                    put('wound',item.id,index,material,item.center,item.radii,style.rgb,
                        Math.min(0.9,0.28+item.severity*0.62),style.grain,style.normal,style.solid,
                        Number(item.id.slice(1))*7+index,60,style.style,style.jagged)
                })
            } else {
                var stain = item
                materials.forEach(function (material, index) {
                    put('blood',stain.id,index,material,stain.center,stain.radii,0x6b0d17,
                        Math.min(0.92,0.35+stain.amount*0.57),0.65,0,false,stain.seed+index,55,STYLE_BLOOD,0.75)
                })
            }
        })
        if (previous && previous.appliedSurfaces) Object.keys(previous.appliedSurfaces).forEach(function (patchKey) {
            if (!wanted[patchKey]) Overlay.clear(entity,modelName,patchKey)
        })
        return applied
    }
    function receiveSync(event) {
        var packet = read(event, 45000)
        if (!matches(packet)) return
        var entity = entityFor(packet)
        if (!entity) return
        var old = entries[packet.targetUuid], model = own(cfg.models, packet.model), state = packet.state
        if (old && old.entity === entity && packet.tick < old.tick) return
        if (old && (old.entity !== entity || old.model !== packet.model)) {
            if (old.model) Cutout.clearModel(old.entity, old.model)
            if (old.model) clearSurface(old.entity, old.model, old.appliedSurfaces)
            delete entries[packet.targetUuid]
            old = null
        }
        if (!model || !state || (state.version !== 1 && state.version !== 2)
                || state.model !== packet.model || !Array.isArray(state.holes)) return
        if (!Array.isArray(state.injuries)) state.injuries = []
        if (!Array.isArray(state.bloodStains)) state.bloodStains = []
        var holes = state.holes.slice(0, slots).filter(function (hole) { return acceptHole(model, hole) })
        state.injuries = state.injuries.filter(function (injury) { return acceptInjury(model, injury) })
        state.bloodStains = state.bloodStains.filter(function (stain) { return acceptBlood(model, stain) })
        var visible = Object.create(null), applied = Object.create(null)
        holes.forEach(function (hole) { visible[hole.id] = true })
        if (!holes.length && (!old || old.state.holes.length)) Cutout.clearModel(entity, packet.model)
        else if (old) {
            Object.keys(old.applied).forEach(function (id) { if (!visible[id]) Cutout.clear(entity, packet.model, key(id)) })
        }
        holes.forEach(function (hole) {
            var c = hole.center, r = hole.radii, signature = JSON.stringify(hole)
            // This Rhino fork coerces native JS arrays to the method's unambiguous String[] parameter.
            if ((old && old.applied[hole.id] === signature) || Cutout.putMaterials(entity, packet.model, key(hole.id), hole.materials,
                c[0], c[1], c[2], r[0], r[1], r[2], hole.strength, hole.jagged, hole.edgeWidth, hole.edgeRgb, hole.seed))
                applied[hole.id] = signature
        })
        state.holes = holes
        var appliedSurfaces = applySurface(entity,packet.model,model,state,old)
        entries[packet.targetUuid] = {entity: entity, model: packet.model, tick: packet.tick, state: state,
            applied: applied, appliedSurfaces: appliedSurfaces}
    }
    function receiveProbe(event) {
        var probe = read(event, 2400)
        if (!matches(probe) || !own(cfg.models, probe.model) || !vector(probe.ray, 6) || queue.length >= 32) return
        probe.expires = frameTick + cfg.probeTimeoutTicks
        queue.push(probe)
    }

    // MmdSkin 0.9.5 raycasts the geometry before fragment alpha. Skip hits inside our cutout core.
    function cutOut(hole, rest) {
        var extent = hole.strength - 0.475 * hole.jagged
        if (extent <= 0) return false
        var d = 0
        for (var i = 0; i < 3; i++) d += Math.pow((rest[i] - hole.center[i]) / hole.radii[i], 2)
        return d < extent
    }
    function throughCutout(entry, sample) {
        return entry.state.holes.some(function (hole) {
            return entry.applied[hole.id] && hole.materials.indexOf(sample.materialName) >= 0 && cutOut(hole, sample.rest)
        })
    }
    function trace(entity, probe, behind) {
        var r = probe.ray, at = 0, first = null, entry = entries[probe.targetUuid]
        if (entry && entry.model !== probe.model) entry = null
        for (var i = 0; i < 3 && at < 1; i++) {
            var hit = Raycast.raycastModel(entity, probe.model, r[0] + (r[3]-r[0])*at,
                r[1] + (r[4]-r[1])*at, r[2] + (r[5]-r[2])*at, r[3], r[4], r[5]).orElse(null)
            if (!hit || String(hit.modelId()) !== probe.model) break
            var sample = {materialName: String(hit.materialName() || ''), materialIndex: Number(hit.materialIndex()),
                boneName: String(hit.boneName() || ''), rest: vec(hit.restPosition()), world: vec(hit.worldPosition()),
                fraction: at + (1 - at) * Number(hit.fraction())}
            if (!first) first = sample
            if (!entry || !throughCutout(entry, sample)) {
                if (behind) sample.pmx = vec(hit.modelPosition())
                return sample
            }
            at = sample.fraction + 0.0002
        }
        // A ray leaving the model can still widen the opening it passed through.
        return behind ? null : first
    }
    function traceBehindCutout(entity, sample, camera) {
        var entry = world() && entries[sample.target]
        if (!entry || entry.entity !== entity || entry.model !== sample.model || !sample.rest || !throughCutout(entry, sample))
            return null
        // Item Drag's picker can still return the cloth triangle discarded by the cutout shader.
        var eye = vec(camera), delta = sample.world.map(function (n, i) { return n - eye[i] })
        var length = Math.sqrt(delta[0]*delta[0] + delta[1]*delta[1] + delta[2]*delta[2])
        if (!(length > 0)) return null
        var from = sample.world.map(function (n, i) { return n + delta[i] * 0.002 / length })
        var to = sample.world.map(function (n, i) { return n + delta[i] * 0.8 / length })
        return trace(entity, {ray: from.concat(to), model: sample.model, targetUuid: sample.target}, true)
    }
    function render(event) {
        if (!event.getStage().equals(Stage.AFTER_ENTITIES) || !world() || !mc.player) return
        var batch = queue.splice(0, 4)
        batch.forEach(function (probe) {
            if (probe.expires <= frameTick || !matches(probe)) return
            var entity = entityFor(probe)
            var result = entity ? trace(entity, probe) : null
            if (!result) result = {miss: true}
            result.token = probe.token
            result.entityId = probe.entityId
            result.targetUuid = probe.targetUuid
            result.dimension = probe.dimension
            result.model = probe.model
            result.tick = probe.tick
            mc.player.sendData(channel + 'hit', {json: JSON.stringify(result)})
        })
    }
    function getState(entity) {
        if (!entity || !world()) return null
        var row = entries[String(entity.uuid)]
        return row && row.entity === entity ? JSON.parse(JSON.stringify(row.state)) : null
    }
    global.restBattleDamageClient = {getState: getState, traceBehindCutout: traceBehindCutout, render: render, dispose: reset}
    NetworkEvents.dataReceived(channel + 'sync', receiveSync)
    NetworkEvents.dataReceived(channel + 'probe', receiveProbe)
    ClientEvents.tick(function () {
        frameTick++
        if (!world()) return
        queue = queue.filter(function (probe) { return probe.expires > frameTick })
        Object.keys(entries).forEach(function (id) {
            var entry = entries[id]
            if (entry.entity.isRemoved() || level.getEntity(entry.entity.getId()) !== entry.entity) {
                Cutout.clearModel(entry.entity, entry.model)
                clearSurface(entry.entity, entry.model, entry.appliedSurfaces)
                delete entries[id]
            }
        })
    })
})()
