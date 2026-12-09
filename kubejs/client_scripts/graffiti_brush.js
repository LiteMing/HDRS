// requires: mmdskin
;(function () {
    var bus = global.restSurfaceToolBusClient
    if (!bus) return
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    var colors = {
        'minecraft:white_dye':'白色', 'minecraft:orange_dye':'橙色', 'minecraft:magenta_dye':'品红色',
        'minecraft:light_blue_dye':'淡蓝色', 'minecraft:yellow_dye':'黄色', 'minecraft:lime_dye':'黄绿色',
        'minecraft:pink_dye':'粉色', 'minecraft:gray_dye':'灰色', 'minecraft:light_gray_dye':'浅灰色',
        'minecraft:cyan_dye':'青色', 'minecraft:purple_dye':'紫色', 'minecraft:blue_dye':'蓝色',
        'minecraft:brown_dye':'棕色', 'minecraft:green_dye':'绿色', 'minecraft:red_dye':'红色',
        'minecraft:black_dye':'黑色'
    }
    bus.register('graffiti_brush',{match:function (id) { return id === 'kubejs:graffiti_brush' },allowSleeping:true,
        skipMouthGuide:true,traceBehindCutout:true,needsProbe:true,trigger:'press',
        hint:function () {
            var offhand = mc.player && mc.player.offHandItem
            var color = offhand && colors[String(offhand.id)] || '深墨色'
            return '涂鸦画笔 [当前颜色：' + color + '] · 按住左键绘制 · 点一下点涂 · 副手换染料改色 · 清洁刷可擦除'
        },
        onFrame:function (event,session,npc,hit,context) {
            if (context && context.sample && context.command) context.command('sample',context.sample)
        },onClear:function () {},onRelease:function () {}})
})()
