// requires: mmdskin
;(function () {
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var dyes = {white:0xf9fffe,orange:0xf9801d,magenta:0xc74ebd,light_blue:0x3ab3da,yellow:0xfed83d,
        lime:0x80c71f,pink:0xf38baa,gray:0x474f52,light_gray:0x9d9d97,cyan:0x169c9c,purple:0x8932b8,
        blue:0x3c44aa,brown:0x835432,green:0x5e7c16,red:0xb02e26,black:0x1d1d21}
    function rgb(player) {
        var id = String(player.offHandItem.id), name = id.indexOf('minecraft:') === 0 ? id.slice(10) : ''
        if (name.slice(-4) === '_dye') name = name.slice(0,-4)
        return Object.prototype.hasOwnProperty.call(dyes,name) ? dyes[name] : 0x22222a
    }
    function distance(a,b) { var x=a[0]-b[0],y=a[1]-b[1],z=a[2]-b[2]; return Math.sqrt(x*x+y*y+z*z) }
    function sample(player,npc,drag,m,now) {
        if (!m || m.phase !== 'sample' || !Array.isArray(m.rest) || m.rest.length !== 3 || !m.model || !m.materialName ||
                m.rest.some(function (n) { return typeof n !== 'number' || !isFinite(n) }) || String(npc.uuid) !== String(m.target)) return false
        if (player !== npc && (!global.restCareTools || !global.restCareTools.contact(player,npc,drag,now))) return false
        // Item Drag 0.6 samples every rendered frame of one press and names its stroke; older clients send one point
        // per tick and rely on the distance gap alone.
        var stroke = typeof m.stroke === 'string' && m.stroke.length <= 40 ? m.stroke : null
        var prev = drag.prevPaint, start = prev && prev.model === m.model && prev.material === m.materialName &&
            (stroke ? prev.stroke === stroke && distance(prev.rest,m.rest) < 3 : distance(prev.rest,m.rest) < 1.2) ? prev.rest : m.rest
        drag.prevPaint = {model:m.model,material:m.materialName,rest:m.rest.slice(),stroke:stroke}
        var result = Canvas.stampPaint(npc,m.model,m.materialName,Canvas.BRUSH_PEN,start[0],start[1],start[2],
            m.rest[0],m.rest[1],m.rest[2],0.14,0.92,rgb(player),(Number(drag.id)*1103515245)|0)
        if (result && typeof result.hitAny === 'function' && !result.hitAny() && !drag.paintMissLogged) {
            drag.paintMissLogged = true
            console.info('[Graffiti] stamp hit no canvas cell drag=' + drag.id + ' model=' + m.model + ' material=' + m.materialName)
        }
        return true
    }
    var bus = global.restSurfaceToolBus
    if (bus) bus.register('graffiti_brush',{id:'graffiti_brush',exclusive:true,match:function (id) { return id === 'kubejs:graffiti_brush' },
        allowSleeping:true,onSample:sample})
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (bus) bus.unregister('graffiti_brush')
    })
})()
