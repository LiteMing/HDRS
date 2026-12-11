// requires: mmdskin
;(function () {
    var Bucket = Java.loadClass('net.minecraft.world.item.BucketItem')
    var Dye = Java.loadClass('net.minecraft.world.item.DyeItem')
    var Fluids = Java.loadClass('net.minecraft.world.level.material.Fluids')
    var Registry = Java.loadClass('net.minecraftforge.registries.ForgeRegistries')
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var CompoundTag = Java.loadClass('net.minecraft.nbt.CompoundTag')
    var item = 'kubejs:body_brush'
    var tagKey = 'RestSurfaceBrush'
    // Wetness 0..1 is stored with the game time it was set and dries linearly over dryTicks.
    var dryTicks = 600, wetThreshold = .6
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
    function wetness(stack, now) {
        var tag = state(stack)
        if (!tag) return 0
        if (tag.contains('Wet'))
            return Math.max(0, Math.min(1, Number(tag.getDouble('Wet')) - (now - Number(tag.getLong('WetAt'))) / dryTicks))
        // Brushes rinsed before wetness existed carry only a wet-until time.
        return Number(tag.getLong('WetUntil')) > now ? 1 : 0
    }
    function setWetness(stack, value, now) {
        var tag = state(stack) || new CompoundTag()
        tag.putDouble('Wet', Math.max(0, Math.min(1, value)))
        tag.putLong('WetAt', now)
        saveState(stack,tag)
    }
    // A dry brush soaks up water it wipes; once wet past the threshold it wets instead of drying.
    function absorb(stack, amount, now) {
        if (!(amount > 0)) return
        setWetness(stack, wetness(stack, now) + amount, now)
    }
    function mode(player) {
        var brush = player.mainHandItem, offhand = player.offHandItem
        var held = offhand && offhand.getItem()
        var now = Number(player.level.getTime())
        if (held instanceof Dye)
            return {id:'paint', key:String(offhand.id), rgb:Number(held.getDyeColor().getFireworkColor())}
        if (held instanceof Bucket) {
            var fluid = held.getFluid()
            var key = fluid !== Fluids.EMPTY && Registry.FLUIDS.getKey(fluid)
            if (key) {
                var id = String(key)
                // A water bucket keeps the brush fully wet: it soaks and cleans, rendered like rain.
                if (id === 'minecraft:water') return {id:'clean', key:'soaked', wet:1}
                return {id:'liquid', key:id, rgb:Number(Canvas.fluidPigment(fluid)), residue:.08}
            }
        }
        var tag = state(brush)
        if (saturated(brush))
            return {id:'paint', key:'bristles', rgb:tag && tag.contains('Rgb') ? tag.getInt('Rgb') : 0x22222a}
        var wet = wetness(brush, now)
        return {id:'clean', key:wet >= wetThreshold ? 'wet' : 'dry', wet:wet}
    }
    function rinse(brush, now) {
        brush.setDamageValue(0)
        var tag = new CompoundTag()
        tag.putDouble('Wet', 1)
        tag.putLong('WetAt', now)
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
    global.restSurfaceBrush = {matches:matches, tagKey:tagKey, mode:mode, saturated:saturated, rinse:rinse, addPigment:addPigment,
        wetness:wetness, absorb:absorb, wetThreshold:wetThreshold}
    if (typeof ForgeEvents !== 'undefined' &&
            Java.loadClass('dev.latvian.mods.kubejs.KubeJS').getStartupScriptManager().firstLoad) {
        var Keys = Java.loadClass('net.minecraftforge.registries.ForgeRegistries$Keys')
        var ArrayList = Java.loadClass('java.util.ArrayList')
        var newBrush = new ResourceLocation(item)
        ForgeEvents.onEvent('net.minecraftforge.registries.MissingMappingsEvent',function (event) {
            var mappings = new ArrayList(event.getMappings(Keys.ITEMS,'kubejs'))
            for (var i = 0; i < mappings.size(); i++) {
                var mapping = mappings.get(i)
                var key = String(mapping.getKey())
                // Remap the item type in saved stacks while retaining their damage and brush NBT.
                if (key === 'kubejs:cleaning_brush') mapping.remap(Registry.ITEMS.getValue(newBrush))
                else if (key === 'kubejs:graffiti_brush') mapping.ignore()
            }
        })
    }
})()
