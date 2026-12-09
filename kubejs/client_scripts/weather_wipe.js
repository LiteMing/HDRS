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
    // Doused water: a water bucket or a wet brush soaks the touched material until it dries.
    NetworkEvents.dataReceived('rest:surface_water',function (event) {
        if (typeof Overlay.douse !== 'function') return
        var m = JSON.parse(String(event.data.getString('json')))
        if (!mc.level || String(mc.level.dimension) !== m.dimension) return
        var npc = mc.level.getEntity(m.entity)
        if (!npc || String(npc.uuid) !== m.target) return
        var a = m.from, b = m.to
        Overlay.douse(npc,m.model,m.material,m.key,a[0],a[1],a[2],b[0],b[1],b[2],m.radius,m.amount)
    })
})()
