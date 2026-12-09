// requires: mmdskin
;(function () {
    var Bucket = Java.loadClass('net.minecraft.world.item.BucketItem')
    var Dye = Java.loadClass('net.minecraft.world.item.DyeItem')
    var Fluids = Java.loadClass('net.minecraft.world.level.material.Fluids')
    var Registry = Java.loadClass('net.minecraftforge.registries.ForgeRegistries')
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var CompoundTag = Java.loadClass('net.minecraft.nbt.CompoundTag')
    var item = 'kubejs:cleaning_brush'
    var tagKey = 'RestSurfaceBrush'
    var wetTime = 240
    function matches(id) { return id === item }
    function state(stack) {
        var root = stack.getNbt()
        return root && root.getCompound(tagKey)
    }
    function saveState(stack, tag) {
        var root = stack.getNbt() || new CompoundTag()
        root.put(tagKey,tag)
        stack.setNbt(root)
    }
    function saturated(stack) {
        return stack.getMaxDamage() > 0 && stack.getDamageValue() >= stack.getMaxDamage() - 1
    }
    function mode(player) {
        var brush = player.mainHandItem, offhand = player.offHandItem
        var held = offhand && offhand.getItem()
        if (held instanceof Dye)
            return {id:'paint', key:String(offhand.id), rgb:Number(held.getDyeColor().getFireworkColor())}
        if (held instanceof Bucket) {
            var fluid = held.getFluid()
            var key = fluid !== Fluids.EMPTY && Registry.FLUIDS.getKey(fluid)
            if (key) {
                var id = String(key), water = id === 'minecraft:water'
                return {id:'liquid', key:id, rgb:Number(Canvas.fluidPigment(fluid)), residue:water ? .035 : .08}
            }
        }
        var tag = state(brush)
        if (saturated(brush))
            return {id:'paint', key:'bristles', rgb:tag && tag.contains('Rgb') ? tag.getInt('Rgb') : 0x22222a}
        var now = Number(player.level.getTime())
        var wet = tag && Number(tag.getLong('WetUntil')) > now
        return {id:'clean', key:wet ? 'wet' : 'dry'}
    }
    function rinse(brush, now) {
        brush.setDamageValue(0)
        var tag = new CompoundTag()
        tag.putLong('WetUntil', now + wetTime)
        saveState(brush,tag)
    }
    function addPigment(brush, result) {
        var dirt = Number(result.removedDirt()), blood = Number(result.removedBlood()), paint = Number(result.removedPaint())
        var weight = dirt + blood + paint
        if (!(weight > 0)) return
        var tag = state(brush) || new CompoundTag(), old = Number(tag.getDouble('Mass'))
        var rgb = Number(tag.getInt('Rgb')), removed = Number(result.removedPaintRgb())
        var mix = 0
        for (var shift = 16; shift >= 0; shift -= 8) {
            var component = ((rgb >> shift) & 255) * old + ((removed >> shift) & 255) * paint
            component += ((0x594530 >> shift) & 255) * dirt + ((0x69131c >> shift) & 255) * blood
            mix |= Math.round(component / (old + weight)) << shift
        }
        tag.putDouble('Mass', Math.min(4096, old + weight))
        tag.putInt('Rgb', mix)
        saveState(brush,tag)
    }
    global.restSurfaceBrush = {matches:matches, tagKey:tagKey, mode:mode, saturated:saturated, rinse:rinse, addPigment:addPigment}
    if (typeof ForgeEvents !== 'undefined' &&
            Java.loadClass('dev.latvian.mods.kubejs.KubeJS').getStartupScriptManager().firstLoad) {
        var Keys = Java.loadClass('net.minecraftforge.registries.ForgeRegistries$Keys')
        var ArrayList = Java.loadClass('java.util.ArrayList')
        ForgeEvents.onEvent('net.minecraftforge.registries.MissingMappingsEvent',function (event) {
            var mappings = new ArrayList(event.getMappings(Keys.ITEMS,'kubejs'))
            for (var i = 0; i < mappings.size(); i++) {
                var mapping = mappings.get(i)
                if (String(mapping.getKey()) === 'kubejs:graffiti_brush') mapping.ignore()
            }
        })
    }
})()
