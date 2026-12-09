// requires: mmdskin
;(function () {
    var Cutout = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCutoutApi')
    var Raycast = Java.loadClass('com.shiroha.mmdskin.api.ModelRaycastApi')
    var Stage = Java.loadClass('net.minecraftforge.client.event.RenderLevelStageEvent$Stage')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var channel = 'rest:battle_damage_', entries = Object.create(null), queue = [], level = null, frameTick = 0
    if (global.restBattleDamageClient) global.restBattleDamageClient.dispose()
    function own(obj,key) { return Object.prototype.hasOwnProperty.call(obj,key) ? obj[key] : null }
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
        Object.keys(entries).forEach(function (id) { if (entries[id].model) Cutout.clearModel(entries[id].entity,entries[id].model) })
        entries = Object.create(null); queue = []
    }
    function matches(packet) { return packet && world() && packet.dimension === String(level.dimension) }
    function entityFor(packet) {
        var entity = level.getEntity(packet.entityId)
        return entity && String(entity.uuid) === packet.targetUuid ? entity : null
    }
    function validHole(model,hole) {
        var part = hole && own(model.parts,hole.part)
        return part && /^h[1-9][0-9]{0,9}$/.test(hole.id) && Array.isArray(hole.materials) &&
            hole.materials.length === part.materials.length && hole.materials.every(function (name,i) {
                return name === part.materials[i] && (model.skinMaterials || []).indexOf(name) < 0
            }) && vector(hole.center,3) && vector(hole.radii,3) && hole.radii.every(function (n) { return n > 0 && n <= 6 }) &&
            number(hole.strength) && hole.strength > 0 && hole.strength <= 1 && number(hole.jagged) &&
            hole.jagged >= 0 && hole.jagged <= 1 && number(hole.edgeWidth) && hole.edgeWidth >= 0 &&
            hole.edgeWidth <= 0.5 && number(hole.edgeRgb) && number(hole.seed)
    }
    // Format 2 rows: [id, part, cx, cy, cz, rx, ry, rz, strength, jagged, edgeWidth, edgeRgb, seed, wear].
    function unpackHole(model,row) {
        if (!Array.isArray(row)) return row
        var part = typeof row[1] === 'string' ? own(model.parts,row[1]) : null
        if (!part || row.length !== 14) return null
        return {id:row[0],part:row[1],materials:part.materials.slice(),center:row.slice(2,5),radii:row.slice(5,8),
            strength:row[8],jagged:row[9],edgeWidth:row[10],edgeRgb:row[11],seed:row[12],wear:row[13]}
    }
    function receiveSync(event) {
        var packet = read(event,65535)
        if (!matches(packet)) return
        var entity = entityFor(packet), model = own(cfg.models,packet.model), state = packet.state
        if (!entity) return
        var id = packet.targetUuid, old = entries[id]
        if (old && old.entity === entity && packet.tick < old.tick) return
        if (!model || !state || state.model !== packet.model || !Array.isArray(state.holes)) {
            if (old) { Cutout.clearModel(old.entity,old.model); delete entries[id] }
            return
        }
        if (old && (old.entity !== entity || old.model !== packet.model)) {
            Cutout.clearModel(old.entity,old.model); delete entries[id]; old = null
        }
        var holes = state.holes.map(function (row) { return unpackHole(model,row) })
            .filter(function (hole) { return validHole(model,hole) })
        var applied = Object.create(null)
        if (old) Object.keys(old.applied).forEach(function (holeId) {
            if (!holes.some(function (hole) { return hole.id === holeId })) Cutout.clear(entity,packet.model,'rest:battle_damage/'+holeId)
        })
        holes.forEach(function (hole) {
            var signature = JSON.stringify(hole), c = hole.center, r = hole.radii
            if (old && old.applied[hole.id] === signature || Cutout.putMaterials(entity,packet.model,'rest:battle_damage/'+hole.id,
                    hole.materials,c[0],c[1],c[2],r[0],r[1],r[2],hole.strength,hole.jagged,hole.edgeWidth,hole.edgeRgb,hole.seed))
                applied[hole.id] = signature
        })
        state.holes = holes
        entries[id] = {entity:entity,model:packet.model,tick:packet.tick,state:state,applied:applied}
    }
    function receiveProbe(event) {
        var probe = read(event,2400)
        if (!matches(probe) || !own(cfg.models,probe.model) || !vector(probe.ray,6) || queue.length >= 32) return
        probe.expires = frameTick + cfg.probeTimeoutTicks
        queue.push(probe)
    }
    function cutOut(hole,rest) {
        var extent = hole.strength - 0.475 * hole.jagged
        if (extent <= 0) return false
        var d = 0
        for (var i=0;i<3;i++) d += Math.pow((rest[i]-hole.center[i])/hole.radii[i],2)
        return d < extent
    }
    function through(entry,sample) {
        return entry.state.holes.some(function (hole) {
            return entry.applied[hole.id] && hole.materials.indexOf(sample.materialName) >= 0 && cutOut(hole,sample.rest)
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
    function render(event) {
        if (!event.getStage().equals(Stage.AFTER_ENTITIES) || !world() || !mc.player) return
        queue.splice(0,4).forEach(function (probe) {
            if (probe.expires<=frameTick || !matches(probe)) return
            var entity = entityFor(probe), result = entity ? trace(entity,probe) : null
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
    global.restBattleDamageClient = {getState:getState,traceBehindCutout:traceBehindCutout,render:render,dispose:reset}
    NetworkEvents.dataReceived(channel+'sync',receiveSync)
    NetworkEvents.dataReceived(channel+'probe',receiveProbe)
    ClientEvents.tick(function () {
        frameTick++
        if (!world()) return
        queue=queue.filter(function (probe) { return probe.expires>frameTick })
        Object.keys(entries).forEach(function (id) {
            var row=entries[id]
            if (row.entity.isRemoved() || level.getEntity(row.entity.getId())!==row.entity) {
                Cutout.clearModel(row.entity,row.model); delete entries[id]
            }
        })
    })
})()
