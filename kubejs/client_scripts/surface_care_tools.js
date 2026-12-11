;(function () {
    var bus = global.restSurfaceToolBusClient
    if (!bus) return
    var brush = global.restSurfaceBrush
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    function sample(event,session,npc,hit,context) {
        if (context && context.sample && context.command) context.command('sample',context.sample)
    }
    function brushSample(event,session,npc,hit,context) {
        if (context && context.sample && session.probe) {
            var radius = Number(session.probe.radius())
            if (radius > 0 && isFinite(radius)) context.sample.itemDragRadius = radius
        }
        sample(event,session,npc,hit,context)
    }
    // The brush's mode as {status, controls}: the hint line reads status, Smart Key Prompts the controls
    // ([keys, key label, action]); hint() joins them for a screen without prompts.
    function brushState() {
        if (!mc.player) return {status: '', controls: []}
        var mode = brush.mode(mc.player)
        if (mode.id === 'paint') {
            var color = '#'+('000000'+(mode.rgb & 0xffffff).toString(16)).slice(-6)
            return {status: (mode.key === 'bristles' ? '混色 ' : '上色 ')+color,
                controls: [['left','左键','绘制'],['right','右键水源','冲洗']]}
        }
        if (mode.id === 'liquid') return {status: '液体涂刷', controls: [['left','按住左键','留下湿痕']]}
        if (mode.key === 'soaked') return {status: '水桶湿刷', controls: [['left','按住左键','打湿并清洁']]}
        var percent = Math.round(100 * (mode.wet || 0))
        return {status: (mode.key === 'wet' ? '湿刷清洁 · 会打湿表面' : '清洁 · 可擦干水渍')+' · 湿润 '+percent+'%',
            controls: [['left','按住左键','擦拭'],['right','右键水源','蘸水']]}
    }
    if (brush) bus.register('surface_brush',{id:'surface_brush',match:brush.matches,allowSleeping:true,
        skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',containerRefill:true,
        mutableTag:brush.tagKey,pickFluidSources:true,
        hint:function () {
            var state = brushState()
            if (!state.status) return ''
            // Wiping is the brush's plain use: the line names only the water source, as it always did.
            var rows = state.controls.filter(function (row) { return row[2] !== '擦拭' })
            return [state.status].concat(rows.map(function (row) { return row[1]+row[2] })).join(' · ')
        },
        status:function () { return brushState().status },
        controls:function () { return brushState().controls },onFrame:brushSample})
    bus.register('skin_sponge',{id:'skin_sponge',sponge:true,match:function (id) {
        return id === 'minecraft:sponge' || id === 'minecraft:wet_sponge'
    },allowSleeping:true,skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () { return '按住左键擦拭表面' },status:function () { return '' },
        controls:function () { return [['left','按住左键','擦拭表面']] },
        onFrame:sample,onClear:function () {},onRelease:function () {}})
})()

ItemEvents.tooltip(function (event) {
    event.add('kubejs:bandage', [
        '触摸模式中左键在皮肤上选连接点，右键确认缠上 · Shift+右键收回上一段',
        '按住左键拖动会沿途自动加点，松开即缠上，途中右键取消',
        '用于割伤和刺伤；盖住 80% 以上全速愈合 · 烫伤和瘀伤缠了反而好得慢，请用冰或湿刷冷敷',
        '按缠的长度消耗耐久'
    ])
    event.add('kubejs:body_brush', [
        '触摸模式中按住左键清洁，刷毛饱和后用擦下来的混色上色',
        '副手染料上色，副手水桶打湿表面（像淋过雨），其它液体桶刷出痕迹',
        '右键水源洗净并蘸水 · 干刷可擦干水渍，擦多了刷子会变湿'
    ])
    event.add('kubejs:ointment', [
        '触摸模式中按住左键涂在伤处，药效约 5 分钟',
        '烫伤和瘀伤好得更快，还能和冷敷叠加 · 割伤和刺伤也有用，但要在包扎前涂',
        '按涂抹时间消耗'
    ])
})
