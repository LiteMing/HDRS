;(function () {
    var bus = global.restSurfaceToolBusClient
    if (!bus) return
    var brush = global.restSurfaceBrush
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    function sample(event,session,npc,hit,context) {
        if (context && context.sample && context.command) context.command('sample',context.sample)
    }
    bus.register('injury_care',{id:'injury_care',match:function (id) {
        return id === 'kubejs:bandage'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () { return '按住左键在伤处包扎' },onFrame:sample})
    if (brush) bus.register('surface_brush',{id:'surface_brush',match:brush.matches,allowSleeping:true,
        skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',containerRefill:true,
        mutableTag:brush.tagKey,pickFluidSources:true,
        hint:function () {
            if (!mc.player) return ''
            var mode = brush.mode(mc.player)
            if (mode.id === 'paint') {
                var color = '#'+('000000'+(mode.rgb & 0xffffff).toString(16)).slice(-6)
                return (mode.key === 'bristles' ? '混色 ' : '上色 ')+color+' · 左键绘制 · 右键水源冲洗'
            }
            if (mode.id === 'liquid') return '液体涂刷 · 按住左键留下湿痕'
            return (mode.key === 'wet' ? '湿刷清洁' : '清洁')+' · 按住左键擦拭 · 右键水源蘸水'
        },onFrame:sample})
    bus.register('skin_sponge',{id:'skin_sponge',sponge:true,match:function (id) {
        return id === 'minecraft:sponge' || id === 'minecraft:wet_sponge'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () { return '按住左键擦拭表面' },onFrame:sample,onClear:function () {},onRelease:function () {}})
})()

ItemEvents.tooltip(function (event) {
    event.add('kubejs:cleaning_brush', [
        '触摸模式中按住左键清洁，刷毛饱和后用擦下来的混色上色',
        '副手染料上色，副手液体桶刷出湿痕',
        '右键水源洗净并蘸水'
    ])
})
