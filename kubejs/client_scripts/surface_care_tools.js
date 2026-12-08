;(function () {
    var bus = global.restSurfaceToolBusClient
    if (!bus) return
    function sample(event,session,npc,hit,context) {
        if (context && context.sample && context.command) context.command('sample',context.sample)
    }
    bus.register('injury_care',{id:'injury_care',match:function (id) {
        return id === 'kubejs:bandage' || id === 'kubejs:cleaning_brush' || id === 'kubejs:blood_cleaner'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,
        containerRefill:true,hint:function (session) {
            return session.item === 'kubejs:bandage' ? '拖动绷带包扎伤处' : '拖动清洁刷擦拭污渍或血迹，右键水源冲洗'
        },onFrame:sample,onClear:function () {},onRelease:function () {}})
    bus.register('skin_sponge',{id:'skin_sponge',sponge:true,match:function (id) {
        return id === 'minecraft:sponge' || id === 'minecraft:wet_sponge'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,
        hint:function () { return '拖动海绵擦拭表面' },onFrame:sample,onClear:function () {},onRelease:function () {}})
    ClientEvents.loggedOut(function () { bus.unregister('injury_care'); bus.unregister('skin_sponge') })
})()
