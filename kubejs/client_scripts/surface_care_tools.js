;(function () {
    var bus = global.restSurfaceToolBusClient
    if (!bus) return
    function sample(event,session,npc,hit,context) {
        if (context && context.sample && context.command) context.command('sample',context.sample)
    }
    bus.register('injury_care',{id:'injury_care',match:function (id) {
        return id === 'kubejs:bandage' || id === 'kubejs:cleaning_brush'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        containerRefill:true,hint:function (session) {
            return session.item === 'kubejs:bandage' ? '按住左键在伤处包扎' : '按住左键擦拭污渍或血迹，右键水源冲洗'
        },onFrame:sample,onClear:function () {},onRelease:function () {}})
    bus.register('skin_sponge',{id:'skin_sponge',sponge:true,match:function (id) {
        return id === 'minecraft:sponge' || id === 'minecraft:wet_sponge'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () { return '按住左键擦拭表面' },onFrame:sample,onClear:function () {},onRelease:function () {}})
})()

ItemEvents.tooltip(function (event) {
    event.add('kubejs:cleaning_brush', [
        '触摸模式中按住左键在角色全身任意部位擦拭泥污、血迹与涂鸦',
        '右键水源方块可冲洗恢复耐久'
    ])
    event.add('kubejs:graffiti_brush', [
        '触摸模式中按住左键在角色表面连笔涂鸦，点一下点涂',
        '副手持任意原版染料切换颜色（默认深墨色）',
        '涂鸦可用清洁刷擦除'
    ])
})
