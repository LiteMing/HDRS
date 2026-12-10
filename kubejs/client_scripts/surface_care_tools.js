;(function () {
    var bus = global.restSurfaceToolBusClient
    if (!bus) return
    var brush = global.restSurfaceBrush
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    function sample(event,session,npc,hit,context) {
        if (context && context.sample && context.command) context.command('sample',context.sample)
    }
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
            if (mode.key === 'soaked') return '水桶湿刷 · 按住左键打湿并清洁'
            var percent = Math.round(100 * (mode.wet || 0))
            return (mode.key === 'wet' ? '湿刷清洁 · 会打湿表面' : '清洁 · 可擦干水渍')+' · 湿润 '+percent+'% · 右键水源蘸水'
        },onFrame:sample})
    // Cold items held to burns and bruises cool them so they heal faster (injury_care.js coldContact).
    var damageCfg = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var coldItems = (damageCfg.wounds && damageCfg.wounds.cold && damageCfg.wounds.cold.items) || {}
    bus.register('cold_compress',{id:'cold_compress',match:function (id) { return Object.prototype.hasOwnProperty.call(coldItems, id) },
        allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () { return '按住左键冷敷烫伤或瘀伤 · 冷敷时愈合更快，冰比雪球耐用' },onFrame:sample})
    bus.register('skin_sponge',{id:'skin_sponge',sponge:true,match:function (id) {
        return id === 'minecraft:sponge' || id === 'minecraft:wet_sponge'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () { return '按住左键擦拭表面' },onFrame:sample,onClear:function () {},onRelease:function () {}})
})()

ItemEvents.tooltip(function (event) {
    event.add('kubejs:bandage', [
        '触摸模式中左键在皮肤上选连接点，右键确认缠上 · Shift+右键收回上一段',
        '按住左键拖动会沿途自动加点，松开即缠上，途中右键取消',
        '用于割伤和刺伤；盖住 80% 以上全速愈合 · 烫伤和瘀伤缠了反而好得慢，请用冰或湿刷冷敷',
        '按缠的长度消耗耐久'
    ])
    event.add('kubejs:cleaning_brush', [
        '触摸模式中按住左键清洁，刷毛饱和后用擦下来的混色上色',
        '副手染料上色，副手水桶打湿表面（像淋过雨），其它液体桶刷出痕迹',
        '右键水源洗净并蘸水 · 干刷可擦干水渍，擦多了刷子会变湿'
    ])
})
