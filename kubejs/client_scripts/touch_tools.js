// requires: itemdrag
;(function () {
    var DragClient = Java.loadClass('dev.liteming.itemdrag.client.DragClient')
    var Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
    var Body = Java.loadClass('com.shiroha.mmdskin.ui.selector.BodyInteractionScreen')
    var Morph = Java.loadClass('com.shiroha.mmdskin.api.ModelMorphPreviewApi')
    var Player = Java.loadClass('net.minecraft.world.entity.player.Player')
    var Screen = Java.loadClass('net.minecraft.client.gui.screens.Screen')
    var Bones = Java.loadClass('com.shiroha.mmdskin.api.EntityBoneAttachmentApi')
    var Models = Java.loadClass('com.shiroha.mmdskin.entity.NearbyMmdEntities')
    var Catalog = Java.loadClass('com.shiroha.mmdskin.asset.catalog.ModelCatalogEntry')
    var Vector = Java.loadClass('org.joml.Vector3d')
    var ArrayList = Java.loadClass('java.util.ArrayList')
    var Stage = Java.loadClass('net.minecraftforge.client.event.RenderLevelStageEvent$Stage')
    var Guide = null
    try { Guide = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCutoutGuideApi') } catch (missing) { Guide = null }
    var canvasGuide = null, canvasGuideFailed = false
    var affect, Vad
    if (Platform.isLoaded('cchat_voicechat_bridge')) {
        affect = Java.loadClass('vibe.liteming.voicechat.client.ClientEmotionRuntime')
        Vad = Java.loadClass('vibe.liteming.voicechat.emotion.VadVector')
    }
    // ApricityUI can replace the console with one lacking error/info; a log line must never throw in a render event.
    function log(level, message) {
        try {
            var c = console
            if (c && typeof c[level] === 'function') c[level](message)
            else if (c && typeof c.log === 'function') c.log(message)
        } catch (ignored) {}
    }
    var owner = 'rest:feeding', channel = 'rest:feeding_', mc = Minecraft.getInstance()
    var epoch = '', profiles, massage, containers = [], screen, drag, seatMode = false, nextId = Date.now(), clientTick = 0
    var mouthGrace = 0, mouthEdge = 1
    var dragHeartbeatTicks = 20
    var massageError = false, labelError = false, released = null
    var peers = Object.create(null), actor, lastHello = -100
    function read(e) { return JSON.parse(String(e.data.getString('json'))) }
    function send(data) {
        if (!mc.player || !epoch) return
        data.epoch = epoch
        mc.player.sendData(channel + 'input', {json: JSON.stringify(data)})
    }
    function command(phase, extra) {
        if (!drag) return
        var m = extra || {}
        m.phase = phase
        m.id = drag.id
        m.slot = drag.slot
        m.seq = ++drag.seq
        if (drag.stats && phase === 'sample') drag.stats.sent++
        send(m)
        drag.lastSent = clientTick
        return m.seq
    }
    function clearFace() {
        if (actor) Morph.releaseOwned(actor, owner)
        actor = null
    }
    function end(phase) {
        released = phase === 'release' && drag && (drag.mending ? global.restClothesMendingSurface :
            massage && global.restMassageSurface) ? drag : null
        if (released) {
            released.until = clientTick + 24
            released.released = true
            released.probe = released.pending = null
        }
        if (global.restMassageSurface) {
            if (released && !released.mending) global.restMassageSurface.release()
            else global.restMassageSurface.clear()
        }
        if (global.restClothesMendingSurface) {
            if (released && released.mending) global.restClothesMendingSurface.release()
            else global.restClothesMendingSurface.clear()
        }
        if (drag && drag.surfaceTool && drag.surfaceTool.onRelease) drag.surfaceTool.onRelease()
        clearCanvasGuide()
        if (drag && drag.surfaceTool && drag.stats) logStats(drag, phase)
        if (drag) command(phase)
        drag = null
        clearFace()
    }
    // One line per surface-tool drag so an in-game "nothing happens" can be traced to a stage.
    function logStats(session, phase) {
        try {
            var s = session.stats, why = Object.keys(s.why).map(function (k) { return k + ':' + s.why[k] }).join(',')
            console.log('[Touch Tools] drag summary id=' + session.id + ' item=' + session.item + ' end=' + phase +
                ' tool=' + (session.surfaceTool.id || '?') + ' pressApi=' + !!session.pressApi + ' ticks=' + s.ticks +
                ' pressed=' + s.pressed + ' surface=' + s.surface + ' strokeFrames=' + s.stroke + ' taps=' + s.taps +
                ' probe=' + s.probe + ' worked=' + s.worked + ' sent=' + s.sent + (why ? ' skipped=' + why : ''))
        } catch (ignored) {
            // ApricityUI can replace the console. Diagnostics must never block drag cleanup.
        }
    }
    function skip(reason) {
        if (drag && drag.stats) drag.stats.why[reason] = (drag.stats.why[reason] || 0) + 1
    }
    function detach() {
        end('cancel')
        seatMode = false
        screen = null
    }
    function clearPeers() {
        Object.keys(peers).forEach(function (key) { Morph.releaseOwned(peers[key].npc, owner + '/' + key) })
        peers = Object.create(null)
    }
    function pulse(npc, reaction) {
        if (!affect) return
        var retreat = reaction === 'withdraw'
        affect.nudgeLocal(npc.uuid, retreat ? 'embarrassed' : 'shy',
            retreat ? new Vad(-.12,.42,-.4) : new Vad(.25,.30,-.45),
            retreat ? .55 : .45, 1.2, retreat ? 'embarrassed_fidget' : reaction === 'hover' ? 'shy_avert_then_peek' : '')
    }
    function weight(age, duration) {
        var first = Math.max(1, duration / 4)
        return age < first ? .7 - .57 * age / first : .13 + .29 * (1 - Math.cos((age-first)*Math.PI/2))
    }
    function surfaceSample(hit, folder) {
        var world = hit.worldPosition(), pmx = hit.modelPosition(), rest = hit.restPosition()
        // The bone the hit triangle is weighted to (Item Drag 0.6+), so the server can name the body part touched.
        var bone = ''
        try { bone = typeof hit.boneName === 'function' && hit.boneName() ? String(hit.boneName()).slice(0, 64) : '' } catch (ignored) {}
        return {target:String(hit.entityId()), model:String(hit.modelId()), folder:folder, bone:bone,
            material:Number(hit.material()), materialName:String(hit.materialName() || ''),
            rest:rest ? [rest.x(),rest.y(),rest.z()] : null,
            pmx:[pmx.x(),pmx.y(),pmx.z()], world:[world.x(),world.y(),world.z()]}
    }
    function mouth(npc, folder) {
        if (!profiles || !npc || (npc instanceof Player && npc !== mc.player)) return null
        if (folder !== '$self' && folder !== '$default' && Object.prototype.hasOwnProperty.call(profiles, folder))
            return profiles[folder]
        if (npc === mc.player) return profiles.$self || null
        return profiles.$default || null
    }
    function resolveHeadBone(npc, model, preferred) {
        var candidates = [preferred, '頭', 'Head', 'head', '头', 'Bip001 Head', 'Bip01 Head', 'J_Bip_C_Head', 'mixamorig:Head']
        for (var i = 0; i < candidates.length; i++) {
            var name = candidates[i]
            if (!name || candidates.indexOf(name) !== i) continue
            var matrix = Bones.findWorldTransform(npc, model, name).orElse(null)
            if (matrix) return {name: name, matrix: matrix}
        }
        return null
    }
    // Item Drag 0.6 reports how far a press pushes a guided item into the mouth receiver.
    function mouthBoost(weight) {
        return drag && drag.pressed && drag.guideDepth >= 0 ? Math.max(weight, .35 + .35 * drag.guideDepth) : weight
    }
    // Press tools act only while the left button pushes the item. Item Drag 0.5 has no press, so they act on hover.
    function pressBlocked(session) {
        return !!(session && session.pressTool && session.pressApi && !session.pressed && !session.tap)
    }
    function holdCore() {
        return drag.core !== null && clientTick - drag.lastCore <= mouthGrace
    }
    function update(npc, folder, local, hit, massageSample, mouthPoint) {
        if (!drag) return
        var p = mouth(npc, folder)
        if (!npc && holdCore()) { command('miss'); return }
        if (!npc || (npc instanceof Player && npc !== mc.player) || (!drag.sponge && npc.isSleeping())) {
            if (actor && drag.armed) pulse(actor, 'withdraw')
            if (drag.target) command('miss')
            clearFace()
            drag.target = null
            drag.core = null
            drag.armed = false
            drag.open = 0
            return
        }
        var id = String(npc.uuid), phase = hit ? 'sample' : 'mouth'
        var sample = hit ? surfaceSample(hit, folder) :
            {target:id, model:mouthPoint.model, folder:folder}
        if (mouthPoint) sample.mouthWorld = [mouthPoint.x,mouthPoint.y,mouthPoint.z]
        if (massageSample) sample.massage = massageSample
        if (!local || !p) {
            if (p && id === drag.target && holdCore()) { command(phase, sample); return }
            clearFace()
            drag.target = id
            drag.armed = false
            drag.core = null
            drag.open = 0
            command(phase, sample)
            return
        }
        var lx=local.x(), ly=local.y(), lz=local.z()
        sample.local = [lx,ly,lz]
        var dx=(lx-p.x)/p.width, dy=(ly-p.y)/p.height
        var dz=(lz-p.z)/(p.depth*(lz < p.z ? 2.5 : 1))
        var d=Math.sqrt(dx*dx+dy*dy+dz*dz)
        var changed = drag.target !== id
        if (!changed && d > 1 && d <= mouthEdge && holdCore()) { command(phase, sample); return }
        if (changed) {
            clearFace()
            drag.armed = false
            drag.open = 0
            drag.core = null
        }
        if (!drag.edible) {
            if (hit.workEnd() && d < 2.5) {
                if (actor && actor !== npc) clearFace()
                actor = npc
                Morph.setOwned(npc, 'あ', mouthBoost(Math.min(.7, (2.5-d)*.48)), owner)
            } else clearFace()
        } else {
            if (d <= 1) {
                if (!holdCore()) drag.core = 0
                else if (clientTick > drag.lastCore) drag.core++
                drag.lastCore = clientTick
                drag.armed = true
            } else drag.core = null
            if (d > 1 && d < 2.5 && (2.5-d)*.48 >= .35) {
                if (++drag.open >= 6) drag.armed = true
            } else drag.open = 0
            var retreat = drag.armed && d > 1.4 && (d >= 2.5 || d > drag.distance)
            if (retreat) { pulse(npc, 'withdraw'); drag.armed = false; drag.open = 0 }
            else if (d < 2.5 && (changed || drag.distance >= 2.5 || (d <= 1 && drag.distance > 1))) pulse(npc, 'enter')
            if (d > 1 && d < 2) {
                drag.peripheral[id] = (drag.peripheral[id] || 0) + 1
                if (drag.peripheral[id] === 20) pulse(npc, 'hover')
            }
            if (d < 2.5) {
                actor = npc
                Morph.setOwned(npc, 'あ', mouthBoost(d <= 1 ? weight(drag.core, drag.duration)
                    : Math.min(.7, (2.5-d)*.48)), owner)
            } else clearFace()
        }
        drag.target = id
        drag.distance = d
        command(phase, sample)
    }
    function edible(stack) {
        return stack && !stack.isEmpty() && stack.isEdible()
    }
    function blockSample(hit) {
        var pos = hit.getBlockPos(), point = hit.getLocation()
        return {pos:[pos.getX(),pos.getY(),pos.getZ()], world:[point.x(),point.y(),point.z()]}
    }
    function hover(hit) {
        if (!drag.container || drag.filling) return
        var pos = hit && hit.getBlockPos()
        var changed = pos ? !pos.equals(drag.blockPos) : !!drag.blockPos
        if (changed) {
            DragClient.offerBlockAction(drag.session,null)
            drag.blockPos = pos
            drag.offerFloor = drag.seq + 1
        }
        if (pos && (changed || clientTick-drag.hoverTick >= 10)) {
            drag.hoverTick = clientTick
            command('block_hover',blockSample(hit))
        }
    }
    function guideAlpha(session) {
        var age = clientTick-session.guideStart
        return Math.round(255*Math.max(0,Math.min(1,(40-age)/10)))
    }
    function setItem(stack) {
        if (drag.surfaceTool && drag.surfaceTool.onClear) drag.surfaceTool.onClear()
        if (global.restMassageSurface) global.restMassageSurface.clear()
        if (global.restClothesMendingSurface) global.restClothesMendingSurface.clear()
        drag.item = String(stack.id)
        drag.surfaceTool = global.restSurfaceToolBusClient && global.restSurfaceToolBusClient.resolve(drag.item)
        drag.mending = !!(drag.surfaceTool && drag.surfaceTool.id === 'sewing_needle')
        drag.mendTarget = null
        drag.sponge = !!(drag.surfaceTool && drag.surfaceTool.sponge)
        drag.guideStart = clientTick
        drag.probe = drag.probeTick = null
        drag.edible = edible(stack)
        drag.duration = Number(stack.getUseDuration())
        drag.container = !!(drag.surfaceTool && drag.surfaceTool.containerRefill) || containers.indexOf(String(stack.id)) >= 0
        DragClient.checkContainerUse(drag.session,drag.container)
        drag.pressTool = !!(drag.surfaceTool && drag.surfaceTool.trigger === 'press') || !!(massage && drag.item === String(massage.ball))
        if (typeof DragClient.configurePress === 'function')
            DragClient.configurePress(drag.session, drag.pressTool ? (drag.surfaceTool && drag.surfaceTool.reach) || .18 : 0)
        try {
            DragClient.configureMutableTag(drag.session, drag.surfaceTool && drag.surfaceTool.mutableTag || null)
            DragClient.configureFluidSources(drag.session, !!(drag.surfaceTool && drag.surfaceTool.pickFluidSources))
        } catch (ignored) {
            // Rhino throws on missing Java methods when client scripts reload before the JAR is updated.
        }
        drag.pressed = drag.pressApi = false
        drag.endingPress = null
        drag.tap = null
        drag.stroke = []
        drag.strokeSegment = 0
        drag.guideDepth = -1
        drag.target = null
        drag.core = null
        drag.armed = false
        drag.open = 0
        drag.distance = 3
        drag.peripheral = Object.create(null)
        drag.pending = drag.blockPos = null
        drag.pendingSample = false
        drag.offerFloor = drag.seq + 1
        drag.filling = false
    }
    function contact(event) {
        var phase = String(event.getAction()), session = Number(event.getSession())
        // ItemDrag only emits START once. Its next live TICK can open a session after a late offer or reload.
        if (phase === 'START' || (!drag && phase === 'TICK')) {
            if (!epoch || !mc.player || !(mc.screen instanceof Body)) return
            var stack = event.getStack()
            if (stack.isEmpty()) return
            end('cancel')
            screen = mc.screen
            drag = {session:session, id:++nextId, seq:-1, slot:Number(mc.player.inventory.selected),
                sampled:-1, stats:{ticks:0, pressed:0, surface:0, stroke:0, taps:0, probe:0, worked:0, sent:0,
                    why:Object.create(null)}}
            setItem(stack)
            command('begin',{count:Number(stack.count)})
            if (phase === 'START') return
        }
        if (!drag || drag.session !== session) return
        if (phase === 'REPLACED') { setItem(event.getStack()); clearFace(); return }
        if (phase === 'BLOCK_USE') {
            drag.filling = true
            drag.pending = null
            drag.pendingSample = false
            drag.useSeq = command('block',blockSample(event.getBlockHit()))
            return
        }
        if (phase === 'RELEASE' || phase === 'CANCEL') {
            if (phase === 'RELEASE' && drag.endingPress) finishPress(drag.endingPress)
            var hit = event.getSurface()
            if (phase === 'RELEASE' && !drag.filling && hit && !drag.surfaceTool) {
                command('surface',surfaceSample(hit, String(Catalog.folderNameForId(String(hit.modelId())))))
            }
            end(phase.toLowerCase())
            return
        }
        if (phase === 'TAP') {
            drag.stats.taps++
            if (drag.pressTool && event.getSurface()) drag.tap = event.getSurface()
            return
        }
        if (phase === 'PRESS_START' || phase === 'PRESS_END') {
            if (phase === 'PRESS_END' && drag.surfaceTool && drag.surfaceTool.onPressEnd) {
                // end(reason) also emits PRESS_END, after clearing ItemDrag's active session.
                // Its terminal RELEASE or CANCEL determines whether that press may commit.
                if (String(DragClient.state()) === 'HAND') drag.endingPress = event
                else finishPress(event)
            }
            drag.strokeSegment++
            return
        }
        // A press tool can hover for several seconds without sending a work sample.
        if (phase === 'TICK' && clientTick - drag.lastSent >= dragHeartbeatTicks) command('idle')
        if (phase === 'TICK' && !drag.filling) {
            drag.pressApi = typeof event.isPressed === 'function'
            drag.pressed = drag.pressApi ? !!event.isPressed() : true
            drag.pressId = drag.pressApi ? Number(event.getPressId()) : 0
            drag.guideDepth = typeof event.getGuideDepth === 'function' ? Number(event.getGuideDepth()) : -1
            drag.stroke = []
            if (drag.pressed && typeof event.getStroke === 'function') {
                // Rhino cannot call methods on JDK-internal immutable lists; copy into a public ArrayList first.
                var frames = new ArrayList(event.getStroke())
                for (var f = 0; f < frames.size(); f++) drag.stroke.push(frames.get(f))
            }
            var block = event.getBlockHit()
            hover(block)
            drag.pending = event.getSurface()
            drag.stats.ticks++
            if (drag.pressed) drag.stats.pressed++
            if (drag.pending) drag.stats.surface++
            drag.stats.stroke += drag.stroke.length
            // A pressed tick that left the surface breaks the stroke, so it never bridges a gap.
            if (drag.pressApi && drag.pressed && !drag.pending) drag.strokeSegment++
            drag.probe = typeof event.getProbe === 'function' ? event.getProbe() : null
            if (drag.probe) { drag.probeTick = Number(event.getTick()); drag.stats.probe++ }
            drag.sampled = clientTick
            // The probe is already suppressed by Item Drag when the pickup ray is obstructed.
            drag.pendingSample = !!drag.pending || !!((drag.edible || (drag.surfaceTool && drag.surfaceTool.needsProbe)) && drag.probe)
            if (!drag.pendingSample) {
                if (block && drag.target) { command('reset'); drag.target = drag.core = null }
                update(null)
            }
        }
    }
    function finishPress(event) {
        var camera = mc.gameRenderer.getMainCamera().getPosition()
        var hits = drag.pendingSample && drag.pressed ? workHits(drag.pending) : []
        var last = event.getSurface()
        if (last && hits[hits.length - 1] !== last) hits.push(last)
        drag.pendingSample = false
        drag.pressId = Number(event.getPressId())
        var tool = drag.surfaceTool
        sendWork(camera, hits, !!tool.traceBehindCutout, function (npc, surface, sample) {
            tool.onFrame(event, drag, npc, surface, {sample:sample, command:command})
        })
        drag.pressed = false
        tool.onPressEnd(drag, {command:command})
    }
    function findActor(id, session) {
        if (mc.player.uuid.equals(id)) return mc.player
        var npc = session.entity
        if (npc && !npc.isRemoved() && npc.uuid.equals(id)) return npc
        var iter = mc.level.entitiesForRendering().iterator()
        while (iter.hasNext()) {
            npc = iter.next()
            if (npc.uuid.equals(id)) { session.entity = npc; return npc }
        }
        return null
    }
    // One touch session can work on every nearby PMX actor. focusEntityId() stays the subject
    // the screen opened on (often the player when opened without aiming), so a picked surface
    // names the actor. Without a hit, keep the last touched actor for guides and mouth probes.
    function surfaceActor(hit, session) {
        if (!screen || screen !== mc.screen) return null
        if (hit) {
            var touched = findActor(hit.entityId(), session)
            if (touched) session.surfaceActor = hit.entityId()
            return touched
        }
        var id = session.surfaceActor || screen.focusEntityId()
        return id ? findActor(id, session) : null
    }
    // Use a point on the food collider toward the animated mouth center.
    function probeMouth(probe, bone, profile, model) {
        var world = probe.position(), center = bone.transformPosition(new Vector(profile.x,profile.y,profile.z))
        var dx = center.x() - world.x(), dy = center.y() - world.y(), dz = center.z() - world.z()
        var distance = Math.sqrt(dx*dx+dy*dy+dz*dz), radius = Number(probe.radius())
        if (!isFinite(distance) || !isFinite(radius) || radius <= 0) return null
        var fraction = distance > 0 ? Math.min(1,radius/distance) : 0
        return {model:model,x:world.x()+dx*fraction,y:world.y()+dy*fraction,z:world.z()+dz*fraction}
    }
    function applyMending(event, hit) {
        var npc = surfaceActor(hit, drag), surface = global.restClothesMendingSurface
        var guide = surface && surface.frame(event, drag, npc, hit, clientTick)
        if (!npc) hit = null
        if (!drag.pendingSample) return
        drag.pendingSample = false
        drag.pending = null
        if (pressBlocked(drag)) {
            skip('not_pressed')
            if (drag.target) command('miss')
            drag.target = null
            return
        }
        drag.tap = null
        if (!npc || clientTick - drag.sampled > 1 || (!hit && !guide)) {
            skip(!npc ? 'no_actor' : clientTick - drag.sampled > 1 ? 'stale' : 'no_guide')
            if (drag.target) command('miss')
            drag.target = null
            if (clientTick % 20 === 0) command('idle')
            return
        }
        var sample = hit ? surfaceSample(hit, '') : guide
        var battle = global.restBattleDamageClient
        var behind = hit && battle && battle.traceBehindCutout &&
            battle.traceBehindCutout(npc, sample, event.getCamera().getPosition())
        if (behind) {
            sample.material = behind.materialIndex
            sample.materialName = behind.materialName
            sample.rest = behind.rest
            sample.world = behind.world
            sample.pmx = behind.pmx
        }
        if (guide && sample.model === guide.model) sample.mendGuide = guide.mendGuide
        drag.target = sample.target
        drag.mendTarget = drag.id + '/' + sample.target + '/' + sample.model
        command('sample', sample)
    }
    // Surfaces to work this tick: a tap, every rendered pick while pressed (Item Drag 0.6), or the latest hit.
    function workHits(hit) {
        if (drag.tap) { var tapped = drag.tap; drag.tap = null; return [tapped] }
        if (pressBlocked(drag) || clientTick - drag.sampled > 1) return []
        if (drag.stroke && drag.stroke.length) return drag.stroke.slice(-6)
        return hit ? [hit] : []
    }
    // A picked surface as a sample; with traceCutout, the skin behind a torn-away piece of cloth instead.
    function workSample(camera, npc, hit, traceCutout) {
        var sample = surfaceSample(hit, ''), battle = global.restBattleDamageClient
        var behind = traceCutout && battle && battle.traceBehindCutout && battle.traceBehindCutout(npc, sample, camera)
        if (behind) {
            sample.material = behind.materialIndex
            sample.materialName = behind.materialName
            sample.rest = behind.rest
            sample.world = behind.world
            sample.pmx = behind.pmx
        }
        return sample
    }
    function sendWork(camera, hits, traceCutout, deliver) {
        var sent = 0
        if (!hits.length) skip(pressBlocked(drag) ? 'not_pressed' : clientTick - drag.sampled > 1 ? 'stale' : 'no_hit')
        for (var i = 0; i < hits.length; i++) {
            var npc = surfaceActor(hits[i], drag)
            if (!npc) { skip('no_actor'); continue }
            drag.stats.worked++
            var sample = workSample(camera, npc, hits[i], traceCutout)
            // A stroke never connects across presses or across a pressed frame that left the surface.
            if (drag.pressApi) sample.stroke = drag.pressId + '/' + drag.strokeSegment
            drag.target = sample.target
            deliver(npc, hits[i], sample)
            sent++
        }
        return sent
    }
    function missWork() {
        if (drag.pressed) drag.strokeSegment++
        if (drag.target) command('miss')
        drag.target = null
    }
    // Canvas channels a cleaning tool can still remove: 1 dirt, 2 blood, 16 paint.
    function markChannels(session) {
        var id = session && session.surfaceTool && session.surfaceTool.id
        return id === 'surface_brush' ? 1 | 2 | 16 : id === 'skin_sponge' ? 1 : 0
    }
    // Whether Smart Key Prompts shows the touch controls now (smartkey/ui_toggle.js: not hidden with Tab + F, and the
    // touch group not filtered out); otherwise the hint line keeps them inline.
    function prompted() {
        var shows = global.skpUiShows, result = false, why = typeof shows !== 'function' ? 'no skpUiShows' : ''
        try { result = !why && !!shows('rest_body_contact') } catch (error) { why = 'skpUiShows failed: ' + error }
        // Logged when it changes, so "the old hint is still there" can be told apart from the status line.
        if (result !== lastPrompted) {
            lastPrompted = result
            log('info', '[Touch Tools] hint line ' + (result ? 'shows status only (controls in Smart Key Prompts)' :
                'shows controls inline' + (why ? ' (' + why + ')' : ' (Smart Key Prompts hidden or filtered)')))
        }
        return result
    }
    var lastPrompted = null
    function clearCanvasGuide() {
        if (!canvasGuide) return
        canvasGuide = null
        try { Guide.clear() } catch (ignored) {}
    }
    // Holding Shift with a cleaning tool outlines the remaining marks with the mending guide's blue outline.
    function updateCanvasGuide(hit) {
        var channels = drag && screen && screen === mc.screen ? markChannels(drag) : 0
        if (channels && !Screen.hasShiftDown()) channels = 0
        var npc = channels && Guide && !canvasGuideFailed && typeof Guide.setCanvasGuide === 'function'
            ? surfaceActor(hit, drag) : null
        if (!npc) { clearCanvasGuide(); return }
        try {
            Guide.setCanvasGuide(npc, String(Models.resolveModelName(npc, npc === mc.player)), channels)
            canvasGuide = npc
        } catch (error) {
            canvasGuideFailed = true
            log('error', '[Touch Tools] canvas mark guide failed: ' + error)
            clearCanvasGuide()
        }
    }
    function applyContact(e) {
        var session = drag || released
        if (e.getStage().equals(Stage.AFTER_ENTITIES)) updateCanvasGuide(drag && drag.pending)
        if (!session || !e.getStage().equals(Stage.AFTER_ENTITIES)) return
        var hit = drag && drag.pending, massageSample = null
        if (session.mending) {
            if (drag) applyMending(e, hit)
            return
        }
        if (drag && drag.surfaceTool && drag.surfaceTool.needsProbe && !drag.sponge) {
            applyBusTool(e,hit)
            return
        }
        if (massage && !massageError && global.restMassageSurface) {
            var npc = surfaceActor(hit,session)
            try {
                massageSample = global.restMassageSurface.frame(e,session,massage,npc,hit,clientTick,guideAlpha(session))
            } catch (error) {
                massageError = true
                log('error', '[PMX Massage] render failed: '+error)
                global.restMassageSurface.clear()
            }
        }
        if (!drag || !drag.pendingSample) return
        drag.pendingSample = false
        drag.pending = null
        if (pressBlocked(drag)) { update(null); return }
        drag.tap = null
        if (clientTick-drag.sampled > 1 || mc.screen !== screen) { update(null); return }
        var npc = surfaceActor(hit,drag)
        if (!npc) { update(null); return }
        var model = hit ? String(hit.modelId()) : Models.resolveModelName(npc,npc === mc.player)
        var folder = model && String(Catalog.folderNameForId(model))
        var profile = model && !drag.sponge && mouth(npc,folder)
        var head = profile && resolveHeadBone(npc,model,profile.bone)
        var bone = head && head.matrix
        var mouthPoint = bone && drag.edible && drag.probe && probeMouth(drag.probe,bone,profile,model)
        var world = mouthPoint ? new Vector(mouthPoint.x,mouthPoint.y,mouthPoint.z) :
            hit && new Vector(hit.worldPosition().x(),hit.worldPosition().y(),hit.worldPosition().z())
        if (!hit && !mouthPoint) { update(null); return }
        var local = bone && world && bone.invert().transformPosition(world)
        update(npc,folder,local,hit,massageSample,mouthPoint)
    }
    function applyBusTool(event,hit) {
        if (!drag.pendingSample && !drag.tap) return
        drag.pendingSample = false
        drag.pending = null
        var tool = drag.surfaceTool, context = {command:function (phase,data) { command(phase,data) }}
        // Tools that show something under the cursor (the bandage's wrap preview) see every fresh pick, pressed or not.
        if (tool.onHover) {
            var hovered = hit && surfaceActor(hit, drag)
            tool.onHover(drag, hovered || null, hovered ? workSample(event.getCamera().getPosition(), hovered, hit, !!tool.traceBehindCutout) : null)
        }
        if (!sendWork(event.getCamera().getPosition(), workHits(hit), !!tool.traceBehindCutout, function (npc, surface, sample) {
            context.sample = sample
            tool.onFrame(event,drag,npc,surface,context)
        })) missWork()
    }
    function seat(phase,e) {
        if (!epoch || drag || !screen || screen!==mc.screen || e.getScreen()!==screen
                || screen.cursorOnly() || !edible(mc.player.mainHandItem)) return false
        var x=Math.floor(screen.width/2)+16, y=screen.height-42
        if (phase === 'draw') {
            e.getGuiGraphics().drawWordWrap(mc.font, Text.of(seatMode?'点击角色':'请坐 / 起身'),x,y+4,64,0xffffff)
            return false
        }
        if (e.getMouseY() >= screen.height-22 && Math.abs(e.getMouseX()-Math.floor(screen.width/2)) < 90) return false
        if (e.getButton()!==0 || Screen.hasAltDown() || Screen.hasShiftDown() || Screen.hasControlDown()) return false
        if (e.getMouseX() >= x && e.getMouseX() < x+58 && e.getMouseY() >= y-3 && e.getMouseY() < y+19) {
            seatMode=!seatMode
            return true
        }
        if (!seatMode) return false
        seatMode=false
        var view=screen, stamp=epoch, slot=Number(mc.player.inventory.selected)
        view.pickSurface(e.getMouseX(),e.getMouseY(),function(hit) {
            if (hit && view===mc.screen && stamp===epoch)
                send({phase:'seat',id:++nextId,seq:0,slot:slot,target:String(hit.entity().uuid)})
        })
        return true
    }
    if (global.restFeedingClient) {
        try { global.restFeedingClient.clear() }
        catch (error) { log('error', '[Touch Tools] previous handler cleanup failed: ' + error) }
    }
    var tool = global.restFeedingClient = {
        press:function(e){return seat('press',e)}, contact:contact,
        // A right click on a sampled surface goes to a tool with onUse (the bandage: where its wrap ends); true
        // cancels the item's own use.
        use:function(e) {
            if (!epoch || !drag || Number(e.getSession()) !== drag.session || !drag.surfaceTool || !drag.surfaceTool.onUse) return false
            var hit = e.getSurface(), npc = hit && surfaceActor(hit, drag)
            var sample = npc ? workSample(mc.gameRenderer.getMainCamera().getPosition(), npc, hit, !!drag.surfaceTool.traceBehindCutout) : null
            return drag.surfaceTool.onUse(drag, npc, sample, {command:function (phase,data) { return command(phase,data) }}) === true
        },
        isDragging:function(){return !!drag && mc.screen === screen},
        guide:function(e) {
            // Surface tools follow the cursor and press; a receiver on the hovered point fed back into its own pick.
            if (epoch && drag && drag.surfaceTool && drag.surfaceTool.skipMouthGuide) return
            if (!epoch || !drag || drag.sponge || drag.mending || Number(e.getSession()) !== drag.session || e.getEntity().isSleeping()) return
            var npc = e.getEntity(), model = String(e.getModelId())
            var p = mouth(npc, String(Catalog.folderNameForId(model)))
            var head = p && resolveHeadBone(npc, model, p.bone)
            if (head) e.setBoneReceiver(head.name, p.x, p.y, p.z, 0, 0, -1, p.width * 2.5)
        },
        draw:function(e){
            var session = drag || released
            if (canvasGuide && screen === e.getScreen()) {
                try { Guide.drawOverlay() }
                catch (error) { canvasGuideFailed = true; log('error', '[Touch Tools] canvas mark guide draw failed: ' + error) }
            }
            // Tools with their own overlay (the bandage's wound outline) draw it here; they guard themselves.
            if (session && session.surfaceTool && session.surfaceTool.draw && screen === e.getScreen())
                session.surfaceTool.draw(e.getGuiGraphics())
            var surface = global.restClothesMendingSurface
            if (session && session.mending && surface && screen === e.getScreen()) {
                var graphics = e.getGuiGraphics()
                surface.draw(graphics)
                var mendingHint = prompted() && surface.status ? surface.status(clientTick) : surface.label(clientTick)
                if (mendingHint) graphics.drawWordWrap(mc.font, Text.of(mendingHint), 12, screen.height-39, screen.width-24, -1)
            }
            if (session && session.surfaceTool && !session.mending &&
                    screen === e.getScreen() && session.surfaceTool.hint) {
                // With Smart Key Prompts showing the controls (controls() below), the line keeps only the tool's status.
                var statusOnly = prompted() && typeof session.surfaceTool.status === 'function'
                var toolHint = statusOnly ? session.surfaceTool.status(session) : session.surfaceTool.hint(session)
                if (markChannels(session) && (toolHint || statusOnly)) {
                    if (canvasGuide) toolHint = toolHint ? toolHint + ' · 蓝框为残留痕迹' : '蓝框为残留痕迹'
                    else if (!statusOnly) toolHint += ' · 按住 Shift 标出残留'
                }
                if (toolHint) e.getGuiGraphics().drawWordWrap(mc.font,Text.of(toolHint),12,screen.height-39,screen.width-24,-1)
            }
            if (!labelError && session && massage && session.item === String(massage.ball) && screen === e.getScreen()) {
                var alpha = guideAlpha(session)
                try {
                    var gui = e.getGuiGraphics()
                    if (alpha && global.restMassageSurface) global.restMassageSurface.draw(gui)
                    var label = global.restMassageSurface && global.restMassageSurface.label()
                    var hint = clientTick < session.feedbackUntil ? session.feedback
                        : label || (drag && !prompted() ? '按住左键贴近身体各部位：慢滚按揉 / 轻压敲击' : '')
                    if (!hint) return seat('draw',e)
                    gui.drawWordWrap(mc.font,Text.of(hint),12,screen.height-39,screen.width-24,-1)
                } catch (error) {
                    labelError = true
                    log('error', '[PMX Massage] label failed: '+error)
                }
            }
            return seat('draw',e)
        }, world:applyContact,
        // The controls of the held tool as [keys, key label, action] rows for Smart Key Prompts
        // (smartkey/body_contact_prompts.js), or null when no tool here has its own.
        controls:function () {
            if (!epoch || !drag || !screen || screen !== mc.screen) return null
            var rows = null
            if (drag.mending && global.restClothesMendingSurface && global.restClothesMendingSurface.controls)
                rows = global.restClothesMendingSurface.controls()
            else if (drag.surfaceTool && typeof drag.surfaceTool.controls === 'function') rows = drag.surfaceTool.controls(drag)
            else if (massage && drag.item === String(massage.ball)) rows = [['left', '按住左键贴近身体', '慢滚按揉 / 轻压敲击']]
            if (!rows) return null
            rows = rows.slice()
            if (drag.surfaceTool && !drag.mending && markChannels(drag) && !canvasGuide) rows.push(['shift', '按住 Shift', '标出残留'])
            return rows
        },
        clear:function(){detach(); clearPeers(); epoch=''},
        failed:false, fail:function(method,error) {
            if (tool.failed) return
            tool.failed=true
            log('error', '[Touch Tools] '+method+' failed: '+error)
            try { tool.clear() } catch (cleanup) { log('error', '[Touch Tools] cleanup failed: '+cleanup) }
        }
    }
    NetworkEvents.dataReceived(channel+'offer', function (event) {
        var m=read(event)
        if (epoch!==m.epoch) { detach(); clearPeers() }
        containers=m.containers || []
        massage=m.massageJson ? JSON.parse(m.massageJson) : null
        profiles=m.profiles
        mouthGrace=Number(m.mouthGrace) || 0
        mouthEdge=Number(m.mouthEdge) || 1
        epoch=m.epoch
    })
    NetworkEvents.dataReceived(channel+'close', function (event) {
        if (read(event).epoch===epoch) { detach(); clearPeers(); epoch='' }
    })
    NetworkEvents.dataReceived(channel+'block_offer', function(event) {
        var m = read(event)
        if (m.epoch !== epoch || !drag || m.id !== drag.id || m.seq < drag.offerFloor || !drag.blockPos || drag.filling) return
        drag.offerFloor = m.seq + 1
        DragClient.offerBlockAction(drag.session, m.available ? drag.blockPos : null)
    })
    NetworkEvents.dataReceived(channel+'block_result', function(event) {
        var m = read(event)
        if (m.epoch !== epoch || !drag || m.id !== drag.id || m.seq !== drag.useSeq || !drag.filling) return
        if (!m.item || m.item === 'vanilla') { drag.filling = false; drag.blockPos = null }
        DragClient.resolveBlockAction(drag.session, m.item)
    })
    NetworkEvents.dataReceived(channel+'massage', function(event) {
        var m=read(event)
        var session = drag || released
        if (session && m.epoch===epoch && session.id===m.id && global.restMassageSurface) {
            session.feedback = m.label+' · '+(m.outcome==='MASSAGE_ROLL' ? '已按揉' : '已敲击')
            session.feedbackUntil = clientTick + 24
            if (released) released.until = session.feedbackUntil
            global.restMassageSurface.pulse(m,clientTick)
        }
    })
    NetworkEvents.dataReceived(channel+'mend', function (event) {
        var session = drag || released
        if (session && session.mending && global.restClothesMendingSurface)
            global.restClothesMendingSurface.feedback(read(event), clientTick, session, epoch)
    })
    NetworkEvents.dataReceived(channel+'chew', function (event) {
        var m=read(event)
        if (m.epoch!==epoch || !mc.level || !mc.player) return
        if (String(mc.player.uuid)===m.player) {
            if (drag && drag.id===m.id && m.done) {
                var session = drag.session
                if (global.restMassageSurface) global.restMassageSurface.clear()
                drag = null
                clearFace()
                if (!(m.remaining > 0 && DragClient.nextPortion(session, m.remaining))) DragClient.finishSession(session)
            }
            return
        }
        var npc=mc.level.getEntity(m.entity), key=m.player
        if (!npc || String(npc.uuid)!==m.target) return
        if (peers[key] && (peers[key].npc!==npc || m.done)) {
            Morph.releaseOwned(peers[key].npc,owner+'/'+key)
            delete peers[key]
        }
        if (!m.done) peers[key]={npc:npc,age:m.age,duration:m.duration,tick:clientTick}
    })
    ClientEvents.loggedOut(function () { detach(); clearPeers(); epoch=''; lastHello=-100 })
    ClientEvents.tick(function () {
        clientTick++
        if (released && clientTick >= released.until) {
            released = null
            if (global.restMassageSurface) global.restMassageSurface.clear()
            if (global.restClothesMendingSurface) global.restClothesMendingSurface.clear()
        }
        if (tool.failed || !mc.player) return
        if (!epoch && clientTick-lastHello>=60) {
            lastHello=clientTick
            mc.player.sendData(channel+'hello',{})
        }
        var next=epoch && mc.screen instanceof Body ? mc.screen : null
        if (next!==screen) { detach(); screen=next }
        Object.keys(peers).forEach(function (key) {
            var p=peers[key], age=clientTick-p.tick
            if (age>6 || p.npc.isRemoved()) { Morph.releaseOwned(p.npc,owner+'/'+key); delete peers[key] }
            else Morph.setOwned(p.npc,'あ',weight(p.age+age,p.duration),owner+'/'+key)
        })
    })
})()
