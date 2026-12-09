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
    // Game tick until which each NPC carries doused water; the client dries it over the same 80 s.
    var wetUntil = Object.create(null)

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

    // A dry surface brush wipes rain and doused water. Returns the stroke length it wiped, or 0.
    function wipeWithBrush(player,npc,drag,m,tick) {
        var key = drag.brushWeather ? drag.brushWeather.gesture : String(UUID.randomUUID())
        var next = sample(drag.brushWeather,player,npc,m.model,m.material,m.rest,tick,key,brushWipe)
        drag.brushWeather = next
        return next && next.sentAt === tick ? next.length : 0
    }
    // Soaks a capsule of the touched material: the client renders it with the rain material until it dries.
    function douse(npc,m,from,to,radius,amount,key,tick) {
        if (!(m.material % 1 === 0 && m.material >= 0) || !m.model || !validPoint(from) || !validPoint(to)
                || !(radius > 0) || !(amount > 0)) return false
        var json = JSON.stringify({target:String(npc.uuid), entity:npc.getId(), dimension:String(npc.level.dimension),
            model:m.model, material:m.material, key:key, from:from, to:to, radius:radius, amount:Math.min(1,amount)})
        viewers(npc).forEach(function (viewer) { viewer.sendData(waterChannel,{json:json}) })
        wetUntil[String(npc.uuid)] = tick + 1600
        return true
    }
    // Wet enough for a dry tool to soak something up: doused recently, or standing in rain.
    function isWet(npc,tick) {
        if (wetUntil[String(npc.uuid)] > tick) return true
        try { return !!npc.level.isRainingAt(npc.blockPosition().above()) } catch (unknown) { return false }
    }

    Body.register(id,touch)
    global.restWeatherSponge = item
    global.restSurfaceWater = {douse:douse, isWet:isWet, wipe:wipeWithBrush}
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        Body.unregister(id)
        fingers = Object.create(null)
        if (global.restWeatherSponge === item) delete global.restWeatherSponge
        if (global.restSurfaceWater && global.restSurfaceWater.douse === douse) delete global.restSurfaceWater
        wetUntil = Object.create(null)
    })
})()
