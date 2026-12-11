// requires: mmdskin
// Touch-mode item tool policy and inventory settlement run on the server.
// This script owns the touch-mode item tools. Removing it and reloading withdraws the tool from connected clients.
;(function () {
    var UUID = Java.loadClass('java.util.UUID')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var Reach = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3')
    var Clip = Java.loadClass('net.minecraft.world.level.ClipContext')
    var Block = Java.loadClass('net.minecraft.world.level.ClipContext$Block')
    var Fluid = Java.loadClass('net.minecraft.world.level.ClipContext$Fluid')
    var Particles = Java.loadClass('net.minecraft.core.particles.ParticleTypes')
    var Sounds = Java.loadClass('net.minecraft.sounds.SoundEvents')
    var ItemParticle = Java.loadClass('net.minecraft.core.particles.ItemParticleOption')
    var Stacks = Java.loadClass('net.minecraft.world.item.ItemStack')
    var Forge = Java.loadClass('net.minecraftforge.event.ForgeEventFactory')
    var Hand = Java.loadClass('net.minecraft.world.InteractionHand')
    var Pose = null
    try { Pose = Java.loadClass('net.minecraft.world.entity.Pose') } catch (missing) { Pose = null }
    var channel = 'rest:feeding_'
    var profiles = JsonIO.read('kubejs/config/feeding_mouths.json')
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    if (global.restModelSidecars && global.restModelSidecars.models().length)
        profiles = global.restModelSidecars.merge('feeding_mouths.json', JSON.parse(String(JsonIO.readString('kubejs/config/feeding_mouths.json'))))
    var mouthGrace = 5, mouthEdge = 1.2
    var epoch = String(UUID.randomUUID())
    var users = Object.create(null), cold = true, retired = false

    function send(player, type, data) { player.sendData(channel + type, {json: JSON.stringify(data)}) }
    function offer(player) { send(player, 'offer', {epoch: epoch, profiles: profiles, mouthGrace:mouthGrace, mouthEdge:mouthEdge, massageJson: global.restMassage && String(global.restMassage.json), containers: global.restFeedingContainers || []}) }
    function clearTrace(trace) {
        trace.zone = 'outside'
        trace.armed = false
        trace.core = null
        trace.open = trace.rub = trace.deep = 0
    }
    function newTrace() {
        var t = {tick: 0, distance: 3, withdrawn: 0, peripheral: 0, contact: 0, linger: 0}
        clearTrace(t)
        return t
    }
    // Keep endpoints and bends on each material. Remove the least pronounced bend first.
    function appendPoint(points, point) {
        var last = points[points.length - 1]
        if (last && last.every(function (v, i) { return v === point[i] })) return
        points.push(point)
        if (points.length <= 5) return
        var least = Infinity, remove = 1
        for (var i = 1; i < points.length - 1; i++) {
            var a = points[i-1], b = points[i], c = points[i+1]
            var extra = length(a,b) + length(b,c) - length(a,c)
            if (extra < least) { least = extra; remove = i }
        }
        points.splice(remove, 1)
    }
    function length(a,b) {
        var x=a[0]-b[0], y=a[1]-b[1], z=a[2]-b[2]
        return Math.sqrt(x*x+y*y+z*z)
    }
    function endPath(player, drag) {
        var path = drag.path
        if (!path) return
        var npc = player.level.getEntity(UUID.fromString(path.target))
        if (npc && path.dirty) {
            var outcome = path.lastOutcome || 'ITEM_CONTACT'
            fact(player, npc, drag, newTrace(), outcome, !!path.lastOutcome)
        }
        drag.path = null
    }
    function observe(player, npc, drag, m, now) {
        var path = drag.path
        if (path) {
            var changedTarget = path.target !== m.target || path.model !== m.model
            if (changedTarget) leave(player, drag, now, false)
            // Surface trajectories can expire while a series of valid mouth probes continues.
            if (changedTarget || now - path.last > 10) {
                endPath(player, drag)
                path = null
            }
        }
        if (!path) path = drag.path = {target:m.target, model:m.model, last:now, segments:[], dirty:true}
        var segments = path.segments, segment = segments[segments.length-1]
        if (!segment || segment.material !== m.material) {
            segment = {material:m.material, name:String(m.materialName || '').slice(0,32), pmx_path:[], ticks:1}
            segments.push(segment)
            if (segments.length > 4) segments.shift()
        } else segment.ticks += Math.max(0, now - path.last)
        appendPoint(segment.pmx_path, m.pmx.map(function (n) { return Math.round(n*1000)/1000 }))
        path.last = now
        path.dirty = true
    }
    function fact(player, npc, drag, t, outcome, refresh) {
        if (npc === player || !global.bridgeFeedingFact) return
        var event = {npc: String(npc.uuid), player: String(player.uuid), playerName: String(player.username),
            dimension: String(player.level.dimension), gameTick: Number(player.level.getTime()),
            item: drag.item, itemName: drag.name, consumed: outcome === 'COMPLETED' && !player.isCreative(), count: outcome === 'COMPLETED' ? 1 : 0, seated: npc.isPassenger(),
            drag: drag.id, receipt: String(UUID.randomUUID()), outcome: outcome, withdrawnCount: t.withdrawn,
            peripheralTicks: t.peripheral, contactTicks: t.contact, lingerTicks: t.linger}
        if (drag.path && drag.path.target === String(npc.uuid)
                && (!drag.mouthOnly || outcome === 'ITEM_CONTACT' || refresh)) {
            if (outcome === 'ITEM_TAP' || outcome === 'MASSAGE_ROLL') event.region = drag.path.region
            event.refreshPath = !!refresh
            drag.path.lastOutcome = outcome
            event.model = drag.path.model
            event.trajectory = JSON.parse(JSON.stringify(drag.path.segments))
            drag.path.dirty = false
        }
        global.bridgeFeedingFact(event)
    }
    function advance(player, npc, drag, trace, d, now) {
        var zone = d <= 1 ? 'core' : d < 2.5 ? 'peripheral' : 'outside'
        var old = trace.zone, prev = trace.distance
        var dt = old === 'outside' ? 0 : Math.max(0, now - trace.tick)
        if (old === 'core') dt = zone === 'core' ? Math.min(dt,1) : 0
        var hover = trace.peripheral
        if (old === 'peripheral' && prev < 2) {
            trace.peripheral += dt
            trace.rub += dt
            if (trace.rub >= 25) trace.rubQualified = true
        }
        if (old === 'peripheral' && (2.5 - prev) * .48 >= .35) {
            trace.open += dt
            if (trace.open >= 6) trace.armed = true
        }
        if (old === 'core') {
            trace.core += dt
            trace.contact += dt
            if (prev <= .45) {
                trace.linger += dt
                trace.deep += dt
            }
            if (trace.deep >= 6 && !trace.reportedDeep) {
                trace.reportedDeep = true
                fact(player, npc, drag, trace, 'DEEP_LINGER')
            }
        }
        if (hover < 20 && trace.peripheral >= 20) fact(player, npc, drag, trace, 'PERIPHERAL_HOVER')
        var withdrawn = trace.armed && d > 1.4 && (zone === 'outside' || d > prev)
        if (withdrawn) {
            trace.withdrawn++
            trace.armed = false
            trace.open = 0
            fact(player, npc, drag, trace, 'WITHDRAWN')
        }
        if (zone !== old) {
            if (zone === 'outside' && trace.rubQualified) fact(player, npc, drag, trace, 'PERIPHERAL_RUB')
            else if (!withdrawn) fact(player, npc, drag, trace, zone === 'core' ? 'LIP_CONTACT'
                : zone === 'peripheral' ? 'APPROACHED' : 'CONTACT_ENDED')
            if (zone === 'core') {
                trace.core = 0
                trace.armed = true
                trace.rubQualified = false
            } else trace.core = null
        }
        if (zone !== 'peripheral' || d >= 2) trace.rub = 0
        if (zone !== 'peripheral' || (2.5 - d) * .48 < .35) trace.open = 0
        if (zone !== 'core' || d > .45) trace.deep = 0
        trace.distance = d
        trace.zone = zone
        trace.tick = now
        if (zone === 'outside') { clearTrace(trace); trace.rubQualified = false }
    }
    function point(coords) {
        if (!Array.isArray(coords) || coords.length !== 3
                || !coords.every(function (v) { return typeof v === 'number' && isFinite(v) })) return null
        return new Vec3(coords[0], coords[1], coords[2])
    }
    function distance(p, local) {
        var x = (local.x() - p.x) / p.width, y = (local.y() - p.y) / p.height
        var z = (local.z() - p.z) / (p.depth * (local.z() < p.z ? 2.5 : 1))
        return Math.sqrt(x*x + y*y + z*z)
    }
    function holdCore(trace, now) {
        return trace && trace.core !== null && now - trace.tick <= mouthGrace
    }
    function leave(player, drag, now, release) {
        if (!drag.target) return
        var t = drag.traces[drag.target]
        var npc = player.level.getEntity(UUID.fromString(drag.target))
        if (release && npc && Reach.canReach(player,npc) && now - t.tick <= 10)
            advance(player, npc, drag, t, 2.5, now)
        else { clearTrace(t); t.rubQualified = false }
        drag.target = null
    }
    // The PMX surface can extend past the vanilla box. A sleeping entity's box shrinks to 0.2 blocks while the
    // model lies at full length beside its bed position, so widen it by the standing height.
    function standingHeight(npc) {
        try {
            var size = Pose && npc.getDimensions(Pose.STANDING)
            var height = size && Number(size.height)
            if (height > 0 && isFinite(height)) return height
        } catch (ignored) {}
        return 1.95
    }
    function contactBox(npc) {
        var box = npc.getBoundingBox().inflate(.55)
        if (!npc.isSleeping()) return box
        var length = standingHeight(npc)
        return box.inflate(length, 0, length).expandTowards(0, .45, 0)
    }
    function reachablePoint(player,npc,world) {
        if (!world || !contactBox(npc).contains(world)) return false
        var eye = player.getEyePosition(), reach = Reach.entityReach(player)
        return eye.distanceToSqr(world) <= reach*reach
            && String(player.level.clip(new Clip(eye,world,Block.COLLIDER,Fluid.NONE,player)).getType()) === 'MISS'
    }
    function validSurface(player, npc, m, world) {
        return Number.isInteger(m.material) && m.material >= 0 && point(m.pmx) &&
            !m.pmx.some(function (n) { return Math.abs(n) > 100000 }) && reachablePoint(player, npc, world)
    }
    function surfaceRejection(player, npc, m, world) {
        if (!Number.isInteger(m.material) || m.material < 0) return 'material'
        if (!point(m.pmx) || m.pmx.some(function (n) { return Math.abs(n) > 100000 })) return 'pmx'
        if (!world) return 'world'
        if (!contactBox(npc).contains(world)) return 'outside_hitbox'
        var reach = Reach.entityReach(player)
        if (player.getEyePosition().distanceToSqr(world) > reach*reach) return 'reach'
        return 'blocked'
    }
    // Logs each tool rejection reason once per drag so an in-game miss can be explained.
    // Counts every rejection; logs each reason once per drag, with the numbers that explain it.
    // A message no drag takes (wrong epoch or slot, a refused begin, no drag): logged once per drag id so a tool that
    // "does nothing" in game shows why. Cheap: a handful of ids are remembered.
    var orphans = []
    function orphan(m, reason) {
        if (!m || !Number.isSafeInteger(m.id) || orphans.indexOf(m.id) >= 0) return
        orphans.push(m.id)
        if (orphans.length > 32) orphans.shift()
        console.info('[Touch Tools] message ignored drag=' + m.id + ' phase=' + m.phase + ' reason=' + reason)
    }
    function toolDrop(drag, reason, detail) {
        if (!drag.toolDrops) drag.toolDrops = Object.create(null)
        drag.toolDrops[reason] = (drag.toolDrops[reason] || 0) + 1
        if (drag.toolDrops[reason] > 1) return
        console.info('[Touch Tools] tool sample dropped drag='+drag.id+' item='+drag.item+' reason='+reason+(detail ? ' '+detail : ''))
    }
    function rejectionDetail(npc, world) {
        if (!npc || !world) return ''
        var f = function (n) { return Number(n).toFixed(2) }
        return 'point='+f(world.x())+','+f(world.y())+','+f(world.z())+' entity='+f(npc.getX())+','+f(npc.getY())+','+f(npc.getZ())+
            ' sleeping='+!!npc.isSleeping()
    }
    function logToolSummary(drag, reason) {
        if (!drag.surfaceTool || drag.toolSummaryLogged) return
        drag.toolSummaryLogged = true
        console.info('[Touch Tools] tool drag summary drag=' + drag.id + ' item=' + drag.item + ' end=' + reason +
            ' samples=' + (drag.toolSamples || 0) + ' accepted=' + (drag.toolAccepted || 0) +
            ' drops=' + Object.keys(drag.toolDrops || {}).map(function (k) { return k + ':' + drag.toolDrops[k] }).join(','))
    }
    function logUnfinished(drag, reason) {
        if (!drag.bite) return
        console.info('[Touch Tools] unfinished drag='+drag.id+' item='+drag.item+' end='+reason
            +' mouthSamples='+drag.bite.samples+' colliderSamples='+drag.bite.collider
            +' maxTicks='+drag.bite.max+'/'+drag.duration+' last='+drag.bite.last)
    }
    function isWaterBottle(stack) {
        return String(stack.id) === 'minecraft:potion' && !!stack.nbt && String(stack.nbt.getString('Potion')) === 'minecraft:water'
    }
    function bindItem(drag, held) {
        drag.stack = held.copyWithCount(1)
        drag.item = String(held.id)
        drag.surfaceTool = global.restSurfaceToolBus && global.restSurfaceToolBus.resolve(drag.item)
        drag.sponge = !!(drag.surfaceTool && drag.surfaceTool.sponge)
        drag.injuryCare = !!(drag.surfaceTool && drag.surfaceTool.careTool)
        drag.injuryLastClean = Object.create(null)
        drag.name = String(held.getHoverName().getString())
        drag.duration = Math.max(1, Number(held.getUseDuration()))
        drag.waterBottle = isWaterBottle(held)
        drag.bite = (held.isEdible() || drag.waterBottle) ? {samples:0,collider:0,max:0,last:'no_contact'} : null
        drag.traces = Object.create(null)
        drag.target = null
        drag.careRecognized = drag.careNotice = null
    }
    function sameDraggedStack(held, tracked) {
        if (!held || !tracked || held.isEmpty() || tracked.isEmpty()) return false
        if (Stacks.isSameItemSameTags(held, tracked)) return true
        if (String(held.id) !== String(tracked.id)) return false
        var damageable = typeof held.isDamageableItem === 'function' ? held.isDamageableItem() : Number(held.getMaxDamage()) > 0
        if (!damageable) return false
        function withoutDamage(stack) {
            var tag = stack.getNbt()
            if (!tag) return null
            tag = tag.copy()
            tag.remove('Damage')
            return tag.isEmpty() ? null : tag
        }
        var a = withoutDamage(held), b = withoutDamage(tracked)
        return a === null ? b === null : b !== null && a.equals(b)
    }
    function command(event) {
        if (retired) return
        var raw = String(event.data.getString('json'))
        if (raw.length > 1200) return
        var m
        try { m = JSON.parse(raw) } catch (invalid) { return }
        var player = event.player
        if (!m || !player.isAlive() || player.isSpectator()) return
        if (m.epoch !== epoch) { orphan(m, 'epoch ' + m.epoch + ' vs ' + epoch); return }
        var key = String(player.uuid), user = users[key]
        var now = Number(event.server.tickCount), slot = Number(player.inventory.selected)
        var held = player.mainHandItem
        if (!Number.isSafeInteger(m.id) || !Number.isSafeInteger(m.seq) || m.slot !== slot) {
            orphan(m, 'slot ' + m.slot + ' vs ' + slot)
            if (user && user.drag && user.drag.slot !== slot) {
                if (user.drag.level === player.level) endPath(player, user.drag)
                user.drag = null
            }
            return
        }
        if (m.phase === 'begin' || m.phase === 'seat') {
            if (held.isEmpty() || (m.phase === 'seat' && !held.isEdible()) || m.seq !== 0 || m.id <= (user ? user.last : 0)) {
                orphan(m, held.isEmpty() ? 'empty_hand' : m.seq !== 0 ? 'seq ' + m.seq : 'id ' + m.id + ' <= ' + (user ? user.last : 0))
                return
            }
            if (user && user.drag) endPath(player, user.drag)
            user = users[key] = {last: m.id, player: player, drag: null}
            if (m.phase === 'seat') {
                var seated = findTarget(player, m.target)
                if (seated && global.bridgeFeedingSeat) global.bridgeFeedingSeat(seated)
                return
            }
            user.drag = {id:m.id, seq:0, slot:slot, level:player.level, effect:-10, last:now}
            var picked = Number.isSafeInteger(m.count) ? Math.min(Math.max(1,m.count),held.count) : 1
            user.drag.unselected = held.count - picked
            bindItem(user.drag,held)
            return
        }
        var drag = user && user.drag
        if (!drag || m.id !== drag.id || m.seq <= drag.seq) {
            if (m.phase === 'sample' && drag && drag.surfaceTool)
                toolDrop(drag, m.id !== drag.id ? 'stale_drag' : 'out_of_order')
            else if (!drag) orphan(m, 'no_drag')
            return
        }
        drag.seq = m.seq
        var sameStack = sameDraggedStack(held, drag.stack)
        if (sameStack && !Stacks.isSameItemSameTags(held, drag.stack)) drag.stack = held.copyWithCount(1)
        if (drag.level !== player.level || drag.slot !== slot || !sameStack
                || m.phase === 'cancel') {
            if (drag.surfaceTool && m.phase !== 'cancel') console.info('[Touch Tools] tool drag ended drag=' + drag.id +
                ' item=' + drag.item + ' reason=' + (drag.level !== player.level ? 'level' : drag.slot !== slot ? 'slot' : 'stack_changed'))
            logToolSummary(drag, m.phase)
            if (drag.level === player.level) endPath(player, drag)
            user.drag = null
            return
        }
        drag.last = now
        if (m.phase === 'idle') return
        if (m.phase === 'block_hover') {
            var tool = drag.surfaceTool
            var available = !!(tool && tool.containerRefill && tool.canRefill && tool.canRefill(player,m.pos,m.world))
            available = !!available || (!!global.restCanFillDraggedContainer && global.restCanFillDraggedContainer(player,m.pos,m.world))
            drag.blockOffer = available ? m.pos.join(',') : null
            send(player,'block_offer',{epoch:epoch,id:drag.id,seq:m.seq,available:available})
            return
        }
        if (m.phase === 'block') {
            // Right-click consumes its hover offer. A duplicate click requires another eligible sample.
            leave(player, drag, now, true)
            endPath(player, drag)
            var match = drag.blockOffer && Array.isArray(m.pos) && m.pos.join(',') === drag.blockOffer
            drag.blockOffer = null
            if (drag.surfaceTool && drag.surfaceTool.containerRefill) {
                var refilled = drag.surfaceTool.refill && drag.surfaceTool.refill(player,m.pos,m.world,drag)
                if (refilled) {
                    bindItem(drag,player.mainHandItem)
                    send(player,'block_result',{epoch:epoch,id:drag.id,seq:m.seq,item:drag.item})
                } else send(player,'block_result',{epoch:epoch,id:drag.id,seq:m.seq,item:'vanilla'})
                return
            }
            var original = drag.item
            var eligible = global.restCanFillDraggedContainer && global.restCanFillDraggedContainer(player,m.pos,m.world)
            var fallback = !match && !eligible ? 'vanilla' : ''
            try {
                if (eligible && global.restFillDraggedContainer) global.restFillDraggedContainer(player,m.pos,m.world)
            } finally {
                var current = player.mainHandItem
                var changed = !current.isEmpty() && String(current.id) !== original
                if (changed) {
                    drag.unselected = current.count - 1
                    bindItem(drag,current)
                    player.inventoryMenu.broadcastChanges()
                }
                send(player,'block_result',{epoch:epoch,id:drag.id,seq:m.seq,item:changed ? drag.item : fallback})
            }
            return
        }
        if (m.phase === 'miss' && holdCore(drag.traces[drag.target],now)) return
        if (m.phase === 'release' || m.phase === 'miss' || m.phase === 'reset') {
            leave(player, drag, now, m.phase !== 'reset')
            endPath(player, drag)
            if (m.phase === 'release') {
                logUnfinished(drag,'release')
                logToolSummary(drag,'release')
                user.drag = null
            }
            return
        }
        var mouthOnly = m.phase === 'mouth'
        if (!mouthOnly && m.phase !== 'sample' && m.phase !== 'surface') return
        if (player.isUsingItem()) {
            if (m.phase === 'sample' && drag.surfaceTool) toolDrop(drag,'using_item')
            leave(player,drag,now,false); endPath(player,drag); return
        }
        var npc = findTarget(player, m.target, true, !!(drag.bite || (drag.surfaceTool && drag.surfaceTool.allowSleeping)))
        var world = point(m.world)
        var activeMassage = global.restMassage && drag.item === String(global.restMassage.ball)
        if (drag.surfaceTool && drag.surfaceTool.exclusive && drag.surfaceTool.onSample && !drag.sponge && !activeMassage) {
            var validToolSurface = npc && validSurface(player,npc,m,world)
            var guided = drag.surfaceTool.guidedSamples && m.mendGuide && reachablePoint(player,npc,point(m.mendGuide.world))
            if (m.phase !== 'sample' || !npc || typeof m.model !== 'string' || !m.model || m.model.length > 200 ||
                    (!validToolSurface && !guided)) {
                if (m.phase === 'sample') {
                    // A guide-only needle sample has no mesh fields; report why its guide point was refused.
                    var guideOnly = drag.surfaceTool.guidedSamples && m.mendGuide && !Number.isInteger(m.material)
                    var rejectedAt = guideOnly ? point(m.mendGuide.world) : world
                    toolDrop(drag, !npc ? 'no_target' :
                        typeof m.model !== 'string' || !m.model || m.model.length > 200 ? 'model' :
                        guideOnly ? 'guide_' + (!rejectedAt ? 'world' : !contactBox(npc).contains(rejectedAt) ? 'outside_hitbox' : 'reach_or_blocked') :
                        surfaceRejection(player,npc,m,world), rejectionDetail(npc, rejectedAt))
                }
                if (drag.surfaceTool.id === 'sewing_needle') endPath(player,drag)
                return
            }
            if (!validToolSurface) m.rest = m.materialName = null
            drag.toolSamples = (drag.toolSamples || 0) + 1
            if (drag.surfaceTool.onSample(player,npc,drag,m,now) === false) toolDrop(drag,'tool_declined')
            else drag.toolAccepted = (drag.toolAccepted || 0) + 1
            return
        }
        var profile = m.folder !== '$self' && m.folder !== '$default' &&
            Object.prototype.hasOwnProperty.call(profiles, m.folder) && profiles[m.folder]
        if (!profile) profile = npc === player ? profiles.$self : profiles.$default
        var local = point(m.local)
        var mouthPoint = m.mouthWorld == null ? null : point(m.mouthWorld)
        if (drag.bite && m.phase !== 'surface') {
            drag.bite.samples++
            if (mouthPoint) drag.bite.collider++
            drag.bite.last = !npc ? 'unreachable_target' : !profile ? 'no_mouth_profile' :
                !local ? 'no_bone_sample' : 'invalid_or_obstructed_point'
        }
        if (!npc || typeof m.model !== 'string' || !m.model || m.model.length > 200
                || (mouthOnly && (!mouthPoint || !local || !profile || !drag.bite))
                || (m.mouthWorld != null && !reachablePoint(player,npc,mouthPoint))
                || (!mouthOnly && !validSurface(player, npc, m, world))) {
            leave(player, drag, now, false)
            endPath(player, drag)
            return
        }
        if (!mouthOnly) {
            var massage = global.restMassage
            var ball = massage && drag.item === String(massage.ball)
            var care = global.restCareTools
            if ((drag.sponge || ball) && ((ball && !m.massage) || !care || !care.contact(player,npc,drag,now))) {
                endPath(player, drag)
                return
            }
            if (drag.sponge && npc !== player && (!global.restSpongeContact || !global.restSpongeContact(key,m.target,drag.id))) {
                endPath(player, drag)
                return
            }
            observe(player, npc, drag, m, now)
            if (drag.sponge && global.restWeatherSponge) global.restWeatherSponge(player,npc,drag,m,now)
            if (m.phase === 'sample') {
                var tapPermitted = m.massage && (ball || (global.restItemTapPermitted && global.restItemTapPermitted(key,m.target)))
                var gesture = massage && tapPermitted && massage.contact(player,npc,drag,m,now)
                if (gesture && !gesture.continuation) {
                    console.info('[PMX Massage] settled npc='+m.target+' zone='+gesture.zone+' action='+gesture.outcome)
                    drag.path.region = gesture.label
                    try { fact(player,npc,drag,newTrace(),gesture.outcome) }
                    catch (error) { console.error('[PMX Massage] perception failed: '+error) }
                    var tap = gesture.outcome === 'ITEM_TAP'
                    player.level.playSound(null,world.x(),world.y(),world.z(),tap ? Sounds.SLIME_BLOCK_HIT : Sounds.WOOL_STEP,
                        npc.getSoundSource(),tap ? .54 : .34,tap ? 1.24 : .82)
                    player.level.sendParticles(tap ? Particles.CRIT : Particles.WAX_ON,world.x(),world.y(),world.z(),
                        tap ? 6 : 3,.021,.016,.021,tap ? .045 : .009)
                    send(player,'massage',{epoch:epoch,id:drag.id,target:m.target,model:m.model,zone:gesture.zone,
                        local:gesture.local,outcome:gesture.outcome,label:gesture.label})
                }
                if (global.restSkinCare) global.restSkinCare.contact(player,npc,drag,m,now,gesture)
            }
            if (drag.sponge && npc !== player && !drag.path.lastOutcome) fact(player,npc,drag,newTrace(),'ITEM_CONTACT')
        }
        if (m.phase === 'surface') return
        if (!profile || !drag.bite) { leave(player, drag, now, false); return }
        if (!local) {
            if (drag.target !== m.target) leave(player,drag,now,false)
            else if (!holdCore(drag.traces[m.target],now)) leave(player,drag,now,true)
            return
        }
        var properties = held.getFoodProperties(npc)
        if (!drag.waterBottle && (!properties || (npc === player && !player.canEat(properties.canAlwaysEat())))) {
            leave(player,drag,now,false)
            return
        }
        if (drag.target !== m.target) leave(player, drag, now, true)
        if (npc !== player && typeof global.restLucidityFeedAllowed === 'function') {
            var feedable = global.restLucidityFeedAllowed(npc, player, drag.stack)
            if (feedable && !feedable.allowed) {
                leave(player,drag,now,false)
                if (drag.lucidityNotice !== feedable.reason) {
                    drag.lucidityNotice = feedable.reason
                    player.displayClientMessage(Text.of(feedable.text), true)
                }
                return
            }
            drag.lucidityNotice = null
        }
        var t = drag.traces[m.target]
        if (!t) {
            if (Object.keys(drag.traces).length >= 64) return
            t = drag.traces[m.target] = newTrace()
        }
        var d = distance(profile, local)
        drag.bite.last = 'distance='+d.toFixed(2)
        if (holdCore(t,now) && d > 1 && d <= mouthEdge) return
        if (now - t.tick > (t.core !== null ? mouthGrace : 10)) { clearTrace(t); t.rubQualified = false }
        drag.target = m.target
        drag.mouthOnly = mouthOnly
        advance(player, npc, drag, t, d, now)
        if (t.zone === 'outside') { drag.target = null; return }
        if (t.core === null) return
        var available = held.count - drag.unselected
        if (available <= 0) { user.drag = null; finishOwner(player,drag,npc); return }
        var age = t.core, done = age >= drag.duration
        drag.bite.max = Math.max(drag.bite.max,age)
        if (!done && now - drag.effect < 4) return
        drag.effect = now
        var food = held.copyWithCount(1)
        if (done) {
            user.drag = null
            var portion = drag.stack.copy()
            var remainder
            try {
                remainder = drag.waterBottle ? Item.of('minecraft:glass_bottle') : portion.finishUsingItem(player.level, npc)
                remainder = Forge.onItemUseFinish(npc, drag.stack.copy(), 0, remainder)
                // A custom container may decline this use by returning the original, untouched portion.
                if (!(npc === player && player.isCreative()) && remainder.count === 1 && Stacks.isSameItemSameTags(remainder, drag.stack)) {
                    finishOwner(player, drag, npc)
                    return
                }
            } catch (error) {
                finishOwner(player, drag, npc)
                console.error('[Touch Tools] item finish failed for '+drag.item+': '+error)
                return
            }
            if (!player.isCreative()) {
                held.shrink(1)
                returnRemainder(player, remainder)
            }
            finishOwner(player, drag, npc, available - 1)
            var remaining = held.count
            console.info('[Touch Tools] completed player=' + key + ' npc=' + m.target + ' drag=' + m.id
                + ' item=' + drag.item + ' remaining=' + remaining + ' ticks=' + age)
            if (mouthOnly) endPath(player,drag)
            fact(player, npc, drag, t, 'COMPLETED')
            // A sobering drink takes drunk levels off; a drink of sake shows up through the lucidity watch.
            if (npc !== player && typeof global.restLucidityAfterFeed === 'function') {
                try { global.restLucidityAfterFeed(npc, player, drag.stack) }
                catch (error) { console.warn('[Touch Tools] lucidity after feed failed: ' + error) }
            }
        }
        if (age >= drag.duration / 4) {
            world = mouthPoint || world
            player.level.sendParticles(new ItemParticle(Particles.ITEM, food), world.x(), world.y(), world.z(),
                done ? 10 : 3, .035, .025, .035, .025)
            player.level.playSound(null, world.x(), world.y(), world.z(), (String(food.getUseAnimation()) === 'DRINK' ? food.getDrinkingSound() : food.getEatingSound()), npc.getSoundSource(), .6, 1)
        }
        event.server.players.forEach(function (other) {
            if (!(done && other === player) && other.level === player.level && other.distanceToSqr(npc) <= 1024)
                send(other, 'chew', {epoch: epoch, id: drag.id, player: key, entity: npc.getId(),
                    target: m.target, age: age, duration: drag.duration, done: done})
        })
    }
    function finishOwner(player, drag, npc, remaining) {
        send(player, 'chew', {epoch:epoch, id:drag.id, player:String(player.uuid), target:String(npc.uuid), done:true, remaining:remaining || 0})
    }
    function returnRemainder(player, stack) {
        if (stack.isEmpty()) return
        if (player.mainHandItem.isEmpty()) player.setItemInHand(Hand.MAIN_HAND,stack)
        else if (!player.inventory.add(stack)) player.drop(stack,false)
    }
    function findTarget(player, id, allowSelf, allowSleeping) {
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return null
        var uuid
        try { uuid = UUID.fromString(id) } catch (invalid) { return null }
        var npc = player.level.getEntity(uuid)
        return npc instanceof Living && (String(npc.type) !== 'minecraft:player' || (allowSelf && npc === player)) && (allowSleeping || !npc.isSleeping())
            && Reach.canReach(player, npc) ? npc : null
    }
    NetworkEvents.dataReceived(channel + 'input', command)
    NetworkEvents.dataReceived(channel + 'hello', function (event) { if (!retired) offer(event.player) })
    PlayerEvents.loggedIn(function (event) { offer(event.player) })
    PlayerEvents.loggedOut(function (event) { delete users[String(event.player.uuid)] })
    ServerEvents.tick(function (event) {
        if (retired) return
        if (cold) { cold = false; event.server.players.forEach(offer) }
        var now = Number(event.server.tickCount)
        Object.keys(users).forEach(function (id) {
            var drag = users[id].drag
            if (!drag) return
            var p = users[id].player, stack = p.mainHandItem
            var expired = now - drag.last > 40
            if (expired || !p.isAlive() || p.isSpectator() || p.level !== drag.level
                    || Number(p.inventory.selected) !== drag.slot
                    || !sameDraggedStack(stack,drag.stack)) {
                if (p.level === drag.level) endPath(p, drag)
                users[id].drag = null
                logToolSummary(drag, expired ? 'timeout' : 'invalidated')
            } else if (!Stacks.isSameItemSameTags(stack, drag.stack)) {
                drag.stack = stack.copyWithCount(1)
            }
        })
    })
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        retired = true
        if (Utils.server) Utils.server.players.forEach(function (p) { send(p, 'close', {epoch: epoch}) })
        users = Object.create(null)
    })
})()
