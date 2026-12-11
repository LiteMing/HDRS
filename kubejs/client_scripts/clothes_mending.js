// requires: itemdrag
;(function () {
    // ApricityUI can replace the console with one lacking info/warn; a log line must never throw in a render event.
    function log(level, message) {
        try {
            var c = console
            if (c && typeof c[level] === 'function') c[level](message)
            else if (c && typeof c.log === 'function') c.log(message)
        } catch (ignored) {}
    }
    var Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
    var Bones = Java.loadClass('com.shiroha.mmdskin.api.EntityBoneAttachmentApi')
    var Models = Java.loadClass('com.shiroha.mmdskin.entity.NearbyMmdEntities')
    var Matrix = Java.loadClass('org.joml.Matrix4d')
    var Projection = Java.loadClass('org.joml.Matrix4f')
    var Vector = Java.loadClass('org.joml.Vector3d')
    var Pixel = Java.loadClass('org.joml.Vector3f')
    var Guide
    try { Guide = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCutoutGuideApi') }
    catch (e) { Guide = null }
    var mc = Minecraft.getInstance(), config = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    if (global.restModelSidecars) config = global.restModelSidecars.merge('battle_damage.json', config)
    var labels = [], hover = '', message = null, tracked = '', guideFailureLogged = false
    var frameFailureLogged = false, labelFailureLogged = false
    var guideColor = (235 << 24) | 0x8ad4ff, activeColor = (235 << 24) | 0xd6f6ff

    function array(p) { return [Number(p.x()), Number(p.y()), Number(p.z())] }
    function squared(a, b) {
        return a.reduce(function (sum, n, i) { return sum + Math.pow(n - b[i], 2) }, 0)
    }
    function disableGuide(operation, error) {
        var failedGuide = Guide
        Guide = null
        if (failedGuide) {
            try { failedGuide.clear() }
            catch (ignored) {}
        }
        if (!guideFailureLogged) {
            guideFailureLogged = true
            log('error','[Clothes Mending] MmdSkin guide ' + operation + ' failed: ' + error)
        }
    }
    function clearGuide() {
        if (!Guide) return
        try { Guide.clear() }
        catch (error) { disableGuide('clear', error) }
    }
    function setGuide(entity, model, cutoutKeys, materialNames, activeCutoutKey, activeMaterialNames) {
        if (!Guide) return
        try { Guide.setGuide(entity, model, cutoutKeys, materialNames, activeCutoutKey, activeMaterialNames) }
        catch (error) { disableGuide('selection', error) }
    }
    function release() {
        clearGuide()
        labels = []
        hover = ''
        tracked = ''
    }
    function clear() { release(); message = null }
    function key(id, target, model) { return id + '/' + target + '/' + model }
    var groupTouch = typeof config.mending.groupTouch === 'number' && config.mending.groupTouch > 0 ? config.mending.groupTouch : 1
    function targets(state, model) {
        var active = Object.create(null)
        // Touching holes of one garment are one tear: every hole still picks, but the tear has one label.
        var tears = global.restBattleDamageHoleGroups ? global.restBattleDamageHoleGroups(state.holes, groupTouch) :
            state.holes.map(function (hole) { return {id: hole.id, part: hole.part, holes: [hole], center: hole.center, strength: hole.strength} })
        var list = []
        tears.forEach(function (tear) {
            active[tear.part] = true
            var count = tear.holes.length, owner = tear.holes[0], least = Infinity
            tear.holes.forEach(function (hole) {
                var d = squared(hole.center, tear.center)
                if (d < least) { least = d; owner = hole }
            })
            tear.text = state.parts[tear.part].label + ' · 破口 ' + Math.max(1, Math.round(tear.strength * 100)) + '%' +
                (count > 1 ? '（' + count + ' 处相连）' : '')
            tear.holes.forEach(function (hole) {
                list.push({id: hole.id, hole: true, part: model.parts[hole.part], center: hole.center, tear: tear,
                    owner: hole === owner,
                    reach: Math.max(config.mending.holeMinimumReach, Math.max.apply(null, hole.radii) * config.mending.holeReachScale),
                    text: tear.text})
            })
        })
        Object.keys(state.parts).forEach(function (id) {
            var row = state.parts[id], part = model.parts[id]
            if (!part || row.hiddenByDamage || row.hidden || row.durability >= row.maxDurability || active[id]) return
            list.push({id: id, part: part, center: part.fallbackCenter, reach: config.mending.partReach,
                text: row.label + ' · 受损 ' + Math.min(99, Math.round(row.durability * 100 / row.maxDurability)) + '%'})
        })
        return list
    }
    function frameInternal(event, drag, npc, hit, tick) {
        labels = []
        if (!drag || !npc) { clear(); return null }
        var model = String(Models.resolveModelName(npc, npc === mc.player))
        var target = String(npc.uuid), next = key(drag.id, target, model)
        if (next !== tracked) { clear(); tracked = next }
        var battle = global.restBattleDamageClient, state = battle && battle.getState(npc)
        var definition = Object.prototype.hasOwnProperty.call(config.models, model) && config.models[model]
        if (!definition || !state || state.model !== model) {
            clearGuide()
            hover = definition ? '正在同步衣物状态…' : '当前模型未配置战损衣物'
            return null
        }
        var guides = targets(state, definition)
        if (!guides.length) {
            var destroyed = Object.keys(state.parts).filter(function (id) {
                return state.parts[id] && state.parts[id].hiddenByDamage
            }).map(function (id) { return state.parts[id].label })
            hover = destroyed.length ? destroyed.join('、') + '已完全损毁，需重新制作后穿戴' : '衣物完好，无需修补'
            clearGuide()
            return null
        }
        hover = '沿着破口来回轻拖针尖'

        // Cut-off cloth is part of the damage to sew back: the guide shows it with the holes.
        var cutoutKeys = state.holes.concat(state.fills || []).map(function (h) { return 'rest:battle_damage/' + h.id })
        var materials = Object.create(null)
        var projection = mc.screen && new Projection(event.getProjectionMatrix()).mul(event.getPoseStack().last().pose())
        var camera = event.getCamera().getPosition(), bones = Object.create(null)
        var probe = drag.probe && tick - drag.sampled <= 1 && drag.probe.position()
        var eye = array(camera), ray = probe && array(probe).map(function (n, i) { return n - eye[i] })
        var rayLengthSquared = ray && squared(ray, [0, 0, 0])
        var surface = hit && String(hit.entityId()) === target && String(hit.modelId()) === model && hit.restPosition()
        var surfaceRest = surface && array(surface)
        var best = null, bestSample = null, nearest = Infinity, onMesh = null, onMeshSample = null, meshDistance = Infinity
        guides.forEach(function (guide) {
            var part = guide.part, p = guide.center
            if (!guide.hole) part.materials.forEach(function (name) { materials[name] = true })
            var bone = null, anchor, nearestAnchor = Infinity, i
            for (i = 0; i < part.bone.length; i++) {
                var name = part.bone[i]
                if (!Object.prototype.hasOwnProperty.call(bones, name))
                    bones[name] = Bones.findWorldTransform(npc, model, name).orElse(null)
                var candidate = bones[name]
                if (!candidate) continue
                var candidateAnchor = part.boneRestPos[i], anchorDistance = squared(p, candidateAnchor)
                if (anchorDistance < nearestAnchor) {
                    bone = candidate
                    anchor = candidateAnchor
                    nearestAnchor = anchorDistance
                }
            }
            if (surfaceRest) {
                var d = squared(surfaceRest, p)
                if (d <= guide.reach * guide.reach && d < meshDistance) {
                    onMesh = guide
                    meshDistance = d
                    onMeshSample = {id: guide.id, rest: surfaceRest, world: array(hit.worldPosition())}
                }
            }
            if (!bone) return
            var world = bone.transformPosition(new Vector(p[0]-anchor[0], p[1]-anchor[1], p[2]-anchor[2]))
            if (!guide.tear || guide.owner) addLabel(projection, camera, [world.x(),world.y(),world.z()], guide, guideColor)
            if (!rayLengthSquared || (hit && !surface)) return
            // Test the needle's pick ray at the animated location of the guide.
            var center = array(world)
            var depth = ray.reduce(function (sum, n, axis) { return sum + n * (center[axis] - eye[axis]) }, 0) / rayLengthSquared
            if (depth <= 0) return
            var at = ray.map(function (n, axis) { return eye[axis] + depth * n })
            var distance = squared(at, center)
            if (distance >= nearest || distance > 0.18 * 0.18) return
            var local = new Matrix(bone).invert().transformPosition(new Vector(at[0], at[1], at[2]))
            var rest = [local.x()+anchor[0], local.y()+anchor[1], local.z()+anchor[2]]
            if (squared(p, rest) > guide.reach * guide.reach) return
            nearest = distance
            best = guide
            bestSample = {id: guide.id, rest: rest, world: at}
        })
        var hovered = best || onMesh
        if (onMesh && !labelOf(onMesh) && hit)
            addLabel(projection, camera, array(hit.worldPosition()), onMesh, guideColor)
        var activeCutoutKey = '', activeMaterialNames = []
        if (hovered) {
            hover = hovered.text
            if (labelOf(hovered)) labelOf(hovered).color = activeColor
            if (hovered.hole) activeCutoutKey = 'rest:battle_damage/' + hovered.id
            else activeMaterialNames = hovered.part.materials.slice()
        }
        var materialNames = Object.keys(materials)
        setGuide(npc, model, cutoutKeys, materialNames, activeCutoutKey, activeMaterialNames)
        var mendSample = onMeshSample || bestSample
        return mendSample && {target: target, model: model, mendGuide: mendSample}
    }
    function labelOf(guide) { return guide.tear ? guide.tear.label : guide.label }
    function frame(event, drag, npc, hit, tick) {
        try { return frameInternal(event, drag, npc, hit, tick) }
        catch (error) {
            labels = []
            clearGuide()
            hover = '针尖未对准可修补的衣物，请移到破口上'
            if (!frameFailureLogged) {
                frameFailureLogged = true
                log('error','[Clothes Mending] surface guide failed: ' + error)
            }
            return null
        }
    }
    function addLabel(projection, camera, world, guide, color) {
        if (!projection || !world) return
        var clip = projection.transformProject(new Pixel(world[0]-camera.x(), world[1]-camera.y(), world[2]-camera.z()))
        if (!clip.isFinite() || Math.abs(clip.x()) >= 1 || Math.abs(clip.y()) >= 1 || Math.abs(clip.z()) >= 1) return
        guide.label = {x:(1+clip.x())*mc.screen.width/2, y:(1-clip.y())*mc.screen.height/2,
            text:guide.text, color:color}
        if (guide.tear) guide.tear.label = guide.label
        labels.push(guide.label)
    }
    function draw(gui) {
        if (Guide) {
            try { Guide.drawOverlay() }
            catch (error) { disableGuide('draw', error) }
        }
        try {
            labels.forEach(function (p) {
                gui.drawWordWrap(mc.font, Text.of(p.text), Math.floor(p.x)+4, Math.floor(p.y)-8, 84, p.color)
            })
        } catch (error) {
            if (!labelFailureLogged) {
                labelFailureLogged = true
                log('error','[Clothes Mending] part label drawing failed: ' + error)
            }
        }
    }
    function label(tick) {
        if (message && tick < message.until) return message.label
        return hover || (tracked ? '把针尖移到衣物破口上，按住左键沿着破口缝' : '')
    }
    // Beside Smart Key Prompts (controls): the same line without the control.
    function status(tick) {
        if (message && tick < message.until) return message.label
        return hover || (tracked ? '把针尖移到衣物破口上' : '')
    }
    function controls() { return [['left', '按住左键', '沿着破口缝']] }
    function feedback(packet, tick, drag, epoch) {
        if (!drag || packet.id !== drag.id || packet.epoch !== epoch || typeof packet.label !== 'string' ||
                key(packet.id, packet.target, packet.model) !== (tracked || drag.mendTarget)) return
        message = {label: packet.label, until: tick + (packet.kind === 'progress' ? 8 : 24)}
    }
    if (global.restClothesMendingSurface) {
        global.restClothesMendingSurface.clear()
        clear()
    }
    global.restClothesMendingSurface = {frame: frame, draw: draw, label: label, status: status, controls: controls,
        feedback: feedback, clear: clear, release: release}
    var toolBus = global.restSurfaceToolBusClient
    if (toolBus) toolBus.register('sewing_needle',{id:'sewing_needle',match:function (id) { return id === 'kubejs:sewing_needle' },
        allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () { return label(Number(Utils.server ? Utils.server.tickCount : 0)) },
        status:function () { return status(Number(Utils.server ? Utils.server.tickCount : 0)) },controls:controls,
        onFrame:function (event,session,npc,hit) { return frame(event,session,npc,hit,Number(Utils.server ? Utils.server.tickCount : 0)) },
        onClear:clear,onRelease:release})
})()
