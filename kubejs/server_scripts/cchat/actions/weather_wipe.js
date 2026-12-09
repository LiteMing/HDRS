// requires: mmdskin
;(function () {
    var Body = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi')
    var UUID = Java.loadClass('java.util.UUID')
    var id = 'rest:weather_wipe', fingers = Object.create(null)
    // PMX model units, channel removal fractions, displaced water and seconds of fresh exposure.
    var finger = {radius:.24, detail:1, film:.08, snow:.85, ridge:.62, refill:3}
    var sponge = {radius:.68, detail:1, film:.94, snow:1, ridge:0, refill:5}
    // A dry surface brush wipes like a smaller, slightly less absorbent sponge.
    var brushWipe = {radius:.5, detail:1, film:.85, snow:.9, ridge:0, refill:4}
    var waterChannel = 'rest:surface_water'
    // Doused water is server-authoritative. Each NPC keeps rest-space capsules {material, key, a, b, radius,
    // amount, since}; a capsule stays fully wet HOLD ticks, then dries linearly over DRY ticks (as MmdSkin does).
    // Clients receive whole snapshots with each capsule's age, so late viewers and relogs see the same water.
    var HOLD = 400, DRY = 1200, MATERIAL_LIMIT = 16, TOTAL_LIMIT = 96
    var waters = Object.create(null), serial = 0
    // Coarse rain wetness for gameplay, on the client's rule: wets at 0.64/s in rain, dries in 12 s.
    var rains = Object.create(null)

    function viewers(npc) {
        var list = npc.level.getChunkSource().chunkMap.getPlayers(npc.chunkPosition(),false), out = []
        for (var i = 0; i < list.size(); i++) out.push(list.get(i))
        return out
    }
    function validPoint(p) {
        return Array.isArray(p) && p.length === 3 && p.every(function (v) { return typeof v === 'number' && isFinite(v) && Math.abs(v) <= 100000 })
    }

    function sample(previous,player,npc,model,material,point,tick,gesture,brush) {
        if (material % 1 !== 0 || material < 0 || !model || !point || point.length !== 3 ||
                !point.every(function (v) { return typeof v === 'number' && isFinite(v) && Math.abs(v) <= 100000 })) return null
        var next = {point:point,tick:tick,material:material,gesture:gesture,
            wishReported:previous && previous.gesture === gesture && previous.wishReported}
        if (!previous || previous.gesture !== gesture || previous.material !== material ||
                tick < previous.tick || tick-previous.tick > 4) return next
        var p = previous.point
        var length = Math.sqrt(Math.pow(point[0]-p[0],2) + Math.pow(point[1]-p[1],2) + Math.pow(point[2]-p[2],2))
        if (length < .035) { previous.tick = tick; return previous }
        if (length > 2.5) return next
        var json = JSON.stringify({target:String(npc.uuid), entity:npc.getId(), dimension:String(npc.level.dimension),
            model:model,material:material,key:gesture,from:p,to:point,
            radius:brush.radius,detail:brush.detail,film:brush.film,snow:brush.snow,ridge:brush.ridge,refill:brush.refill})
        viewers(npc).forEach(function (viewer) { viewer.sendData(id,{json:json}) })
        next.sentAt = tick
        next.length = length
        next.absorbed = absorb(npc,model,material,p,point,brush.radius,brush.film,tick)
        if (global.cchatWishes && !next.wishReported) {
            next.wishReported = true
            global.cchatWishes.reportAction(player, npc, 'WEATHER_WIPE',
                {tool: brush === sponge ? 'sponge' : brush === brushWipe ? 'brush' : 'finger'})
        }
        return next
    }

    function touch(input) {
        if (String(input.get('gesture')) !== 'stroke') return
        var playerId = String(input.get('player')), phase = String(input.get('phase'))
        var previous = fingers[playerId]
        if (phase === 'end') delete fingers[playerId]
        else if (phase === 'update' && input.get('fresh') != true) return
        var gesture = String(input.get('gestureId'))
        var p = Utils.server.getPlayerList().getPlayer(UUID.fromString(playerId))
        var npc = p && p.level.getEntity(UUID.fromString(String(input.get('npc'))))
        if (!npc) { delete fingers[playerId]; return }
        var point = input.get('restX') == null ? null : [Number(input.get('restX')),Number(input.get('restY')),Number(input.get('restZ'))]
        var next = sample(previous,p,npc,String(input.get('model')),Number(input.get('materialIndex')),point,
            Number(input.get('sampleTick')),gesture,finger)
        if (phase !== 'end') fingers[playerId] = next
    }

    function item(player,npc,drag,m,tick) {
        // The item-drag handler checks the held sponge and active focus before dispatch.
        var path = drag.path
        var key = path.weather ? path.weather.gesture : String(UUID.randomUUID())
        path.weather = sample(path.weather,player,npc,m.model,m.material,m.rest,tick,key,sponge)
    }

    // A dry surface brush wipes rain and doused water: {length, absorbed} of this sample, or null.
    function wipeWithBrush(player,npc,drag,m,tick) {
        var key = drag.brushWeather ? drag.brushWeather.gesture : String(UUID.randomUUID())
        var next = sample(drag.brushWeather,player,npc,m.model,m.material,m.rest,tick,key,brushWipe)
        drag.brushWeather = next
        return next && next.sentAt === tick ? {length:next.length, absorbed:next.absorbed || 0} : null
    }
    function at(puddle, tick) {
        var age = tick - puddle.since - HOLD
        return age <= 0 ? puddle.amount : Math.max(0, puddle.amount * (1 - age / DRY))
    }
    function clamp01(t) { return Math.max(0, Math.min(1, t)) }
    function sub(a,b) { return [a[0]-b[0],a[1]-b[1],a[2]-b[2]] }
    function dot(a,b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2] }
    function pointSegment2(p,a,b) {
        var ab = sub(b,a), den = dot(ab,ab), t = den > 1e-12 ? clamp01(dot(sub(p,a),ab)/den) : 0
        var q = [a[0]+ab[0]*t-p[0],a[1]+ab[1]*t-p[1],a[2]+ab[2]*t-p[2]]
        return dot(q,q)
    }
    // Closest distance squared between two segments, sampled finely enough for capsules of these sizes.
    function segment2(a,b,c,d) {
        var best = Infinity
        for (var i = 0; i <= 8; i++) {
            var t = i / 8, p = [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]
            best = Math.min(best, pointSegment2(p,c,d))
        }
        return Math.min(best, pointSegment2(c,a,b), pointSegment2(d,a,b))
    }
    function entryFor(npc, model, create) {
        var key = String(npc.uuid), entry = waters[key]
        if (entry && (entry.model !== model || entry.npc !== npc)) {
            if (!create) return null
            entry = null
        }
        if (!entry && create) entry = waters[key] = {npc:npc, model:model, puddles:[], revision:0, sent:Object.create(null), dirty:false}
        return entry || null
    }
    function changed(entry) { entry.revision++; entry.dirty = true }
    function prune(entry, tick) {
        entry.puddles = entry.puddles.filter(function (p) { return at(p,tick) > .002 })
    }

    // Soaks a capsule of the touched material: clients render it with the rain material until it dries.
    function douse(npc,m,from,to,radius,amount,key,tick) {
        if (!(m.material % 1 === 0 && m.material >= 0) || !m.model || !validPoint(from) || !validPoint(to)
                || !(radius > 0 && radius <= 8) || !(amount > 0)) return false
        amount = Math.min(1, amount)
        var entry = entryFor(npc, m.model, true)
        prune(entry, tick)
        var list = entry.puddles, last = null
        for (var i = list.length - 1; i >= 0; i--) if (list[i].material === m.material && list[i].key === key) { last = list[i]; break }
        // One pour along a short straight run extends a capsule; a new direction starts another.
        if (last && last.radius === radius && pointSegment2(from,last.b,last.b) <= radius*radius &&
                dot(sub(to,last.a),sub(to,last.a)) <= 36*radius*radius && dot(sub(to,last.a),sub(to,from)) >= 0) {
            last.b = to.slice()
            last.amount = Math.min(1, Math.max(at(last,tick), amount))
            last.since = tick
        } else {
            var same = list.filter(function (p) { return p.material === m.material })
            if (same.length >= MATERIAL_LIMIT || list.length >= TOTAL_LIMIT) {
                var pool = same.length >= MATERIAL_LIMIT ? same : list, driest = pool[0]
                pool.forEach(function (p) { if (at(p,tick) < at(driest,tick)) driest = p })
                list.splice(list.indexOf(driest), 1)
            }
            list.push({id:'w' + (++serial), material:m.material, key:key, a:from.slice(), b:to.slice(),
                radius:radius, amount:amount, since:tick})
        }
        changed(entry)
        return true
    }
    // A wipe of radius r removes up to half its film from the water it overlaps. Returns the water removed.
    function absorb(npc,model,material,from,to,radius,film,tick) {
        var entry = entryFor(npc, model, false)
        if (!entry || !validPoint(from) || !validPoint(to) || !(film > 0)) return 0
        var removed = 0
        entry.puddles.forEach(function (p) {
            var reach = p.radius + radius
            if (p.material !== material || segment2(p.a,p.b,from,to) > reach*reach) return
            var before = at(p,tick), after = Math.max(0, before - film * .5)
            if (before <= after) return
            removed += before - after
            p.amount = after
            p.since = tick
        })
        if (removed > 0) { prune(entry,tick); changed(entry) }
        return removed
    }
    // Doused water at a surface point, 0..1.
    function waterAt(npc,model,material,point,tick) {
        var entry = entryFor(npc, model, false), best = 0
        if (!entry || !validPoint(point)) return 0
        entry.puddles.forEach(function (p) {
            if (p.material !== material) return
            var d = Math.sqrt(pointSegment2(point,p.a,p.b)) / p.radius
            if (d < 1) best = Math.max(best, at(p,tick) * (d <= .55 ? 1 : 1 - (d - .55) / .45))
        })
        return best
    }
    function raining(npc) {
        try { return !!npc.level.isRainingAt(npc.blockPosition().above()) } catch (unknown) { return false }
    }
    // Rain wetness integrated on the server. A new entry starts from the current weather, as clients converge in seconds.
    function rainWetness(npc,tick) {
        var key = String(npc.uuid), s = rains[key], wet = raining(npc)
        if (!s || s.npc !== npc) s = rains[key] = {npc:npc, value:wet ? 1 : 0, tick:tick}
        var dt = Math.max(0, Math.min(600, (tick - s.tick) / 20)), r = wet ? 1 : 0
        s.value = clamp01(s.value + dt * (.64 * r * (1 - s.value) - (1 - r) / 12))
        s.tick = tick
        s.seen = tick
        return s.value
    }
    // Overall wetness of an NPC for gameplay: rain or any doused water.
    function wetness(npc,tick) {
        var entry = waters[String(npc.uuid)], water = 0
        if (entry && entry.npc === npc) entry.puddles.forEach(function (p) { water = Math.max(water, at(p,tick)) })
        return Math.max(rainWetness(npc,tick), water)
    }
    function isWet(npc,tick) { return wetness(npc,tick) > .05 }

    function snapshot(entry, tick) {
        var npc = entry.npc
        return JSON.stringify({target:String(npc.uuid), entity:npc.getId(), dimension:String(npc.level.dimension),
            model:entry.model, puddles:entry.puddles.map(function (p) {
                return [p.material, p.id, p.a[0], p.a[1], p.a[2], p.b[0], p.b[1], p.b[2], p.radius, p.amount,
                    Math.max(0, tick - p.since) / 20]
            })})
    }
    // Sends each changed NPC's water once per tick, and catches up players who start tracking it.
    function sync(tick, catchUp) {
        Object.keys(waters).forEach(function (key) {
            var entry = waters[key], npc = entry.npc
            if (npc.isRemoved && npc.isRemoved()) { delete waters[key]; return }
            prune(entry, tick)
            var list = viewers(npc), json = null, seen = Object.create(null)
            list.forEach(function (player) {
                var id = String(player.uuid)
                seen[id] = true
                if (!entry.dirty && !(catchUp && entry.sent[id] !== entry.revision)) return
                if (!entry.puddles.length && entry.sent[id] === undefined) return
                json = json || snapshot(entry, tick)
                player.sendData(waterChannel, {json:json})
                entry.sent[id] = entry.revision
            })
            // A player who stops tracking the NPC (range, dimension, relog) gets a fresh snapshot when back.
            if (catchUp) Object.keys(entry.sent).forEach(function (id) { if (!seen[id]) delete entry.sent[id] })
            entry.dirty = false
            if (!entry.puddles.length) delete waters[key]
        })
        if (catchUp) Object.keys(rains).forEach(function (key) {
            var s = rains[key]
            if (s.npc.isRemoved && s.npc.isRemoved() || tick - s.seen > 6000 && s.value === 0) delete rains[key]
            else rainWetness(s.npc, tick)
        })
    }

    Body.register(id,touch)
    global.restWeatherSponge = item
    global.restSurfaceWater = {douse:douse, absorb:absorb, wipe:wipeWithBrush, waterAt:waterAt,
        rainWetness:rainWetness, wetness:wetness, isWet:isWet}
    if (typeof ServerEvents !== 'undefined') ServerEvents.tick(function (event) {
        var tick = Number(event.server.tickCount)
        sync(tick, tick % 20 === 0)
    })
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        Body.unregister(id)
        fingers = Object.create(null)
        if (global.restWeatherSponge === item) delete global.restWeatherSponge
        if (global.restSurfaceWater && global.restSurfaceWater.douse === douse) delete global.restSurfaceWater
        waters = Object.create(null)
        rains = Object.create(null)
    })
})()
