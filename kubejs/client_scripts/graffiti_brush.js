// requires: mmdskin
;(function () {
    var bus = global.restSurfaceToolBusClient
    if (!bus) return
    bus.register('graffiti_brush',{match:function (id) { return id === 'kubejs:graffiti_brush' },allowSleeping:true,
        skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,
        hint:function () { return '拖动涂鸦画笔绘制，副手染料决定颜色' },
        onFrame:function (event,session,hit,context) {
            if (context && context.sample && context.command) context.command('sample',context.sample)
        },onClear:function () {},onRelease:function () {}})
    ClientEvents.loggedOut(function () { bus.unregister('graffiti_brush') })
})()
