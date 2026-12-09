// requires: mmdskin
;(function () {
    var Overlay = Java.loadClass('com.shiroha.mmdskin.api.SurfaceWeatherMaskApi')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    NetworkEvents.dataReceived('rest:weather_wipe',function (event) {
        var m = JSON.parse(String(event.data.getString('json')))
        if (!mc.level || String(mc.level.dimension) !== m.dimension) return
        var npc = mc.level.getEntity(m.entity)
        if (!npc || String(npc.uuid) !== m.target) return
        var a = m.from, b = m.to
        Overlay.stroke(npc,m.model,m.material,m.key,a[0],a[1],a[2],b[0],b[1],b[2],
            m.radius,m.detail,m.film,m.snow,m.ridge,m.refill)
    })
    // Doused water is server-authoritative: each packet is the NPC's whole state, with every capsule's age.
    NetworkEvents.dataReceived('rest:surface_water',function (event) {
        if (typeof Overlay.douse !== 'function') return
        var m = JSON.parse(String(event.data.getString('json')))
        if (!mc.level || String(mc.level.dimension) !== m.dimension || !Array.isArray(m.puddles)) return
        var npc = mc.level.getEntity(m.entity)
        if (!npc || String(npc.uuid) !== m.target) return
        var aged = typeof Overlay.clearWater === 'function'
        if (aged) Overlay.clearWater(npc)
        m.puddles.forEach(function (p) {
            if (!Array.isArray(p) || p.length !== 11) return
            if (aged) Overlay.douse(npc,m.model,p[0],'server/'+p[1],p[2],p[3],p[4],p[5],p[6],p[7],p[8],p[9],Math.min(3600,p[10]))
            else Overlay.douse(npc,m.model,p[0],'server/'+p[1],p[2],p[3],p[4],p[5],p[6],p[7],p[8],p[9])
        })
    })
})()
