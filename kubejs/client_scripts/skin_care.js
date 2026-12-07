// requires: mmdskin
;(function () {
    var Overlay = Java.loadClass('com.shiroha.mmdskin.api.SurfaceOverlayApi')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/skin_care.json')))
    var WeakEntityMap = Java.loadClass('java.util.WeakHashMap')
    var applied = new WeakEntityMap()
    var reported = {}
    function dirtKey(zone) { return 'rest:dirt/'+zone }
    function heatKey(slot) { return 'rest:massage/mark/'+slot }
    function clearModel(npc,model) {
        var skin = cfg.models[model]
        Object.keys(Object.assign({},skin.regions,skin.garments)).forEach(function (zone) {
            Overlay.clear(npc,model,dirtKey(zone))
        })
        for (var slot=0; slot<cfg.heatSlots; slot++) Overlay.clear(npc,model,heatKey(slot))
    }
    NetworkEvents.dataReceived('rest:surface_care',function (event) {
        var state = JSON.parse(String(event.data.getString('json')))
        if (!mc.level || String(mc.level.dimension) !== state.dimension) return
        var npc = mc.level.getEntity(state.id)
        if (!npc || String(npc.uuid) !== state.target) return
        // The snapshot tick and every start tick come from the same server clock.
        var now = state.tick
        if (typeof now !== 'number' || !isFinite(now) || now%1 !== 0 || !state.marks || !state.dirt) return
        var skin = Object.prototype.hasOwnProperty.call(cfg.models,state.model) && cfg.models[state.model]
        var seen = applied.get(npc)
        if (!seen) {
            // Patches can outlive a client script reload.
            Object.keys(cfg.models).forEach(function (model) {
                if (model !== state.model) clearModel(npc,model)
            })
        } else if (seen.model !== state.model) {
            clearModel(npc,seen.model)
            applied.remove(npc)
            seen = null
        }
        if (!skin) return
        if (!seen) {
            seen = {model:state.model, marks:{}}
            applied.put(npc,seen)
        }
        var cleaned = [], regions = Object.assign({},skin.regions,skin.garments)
        var zones = Object.keys(regions), activeDirt = {}
        var budget = Math.min(cfg.overlayLimit,16)
        var dirt = zones.map(function (zone,index) {
            var profile = cfg.deposition[regions[zone].deposition]
            return {zone:zone, index:index, profile:profile, opacity:profile ? Number(state.dirt[zone] || 0)*profile.opacity : 0}
        }).filter(function (patch) { return patch.opacity >= .004 })
        dirt.sort(function (a,b) { return b.opacity-a.opacity || a.index-b.index })
        dirt = dirt.slice(0,Math.max(0,budget-cfg.reserveHeatSlots))
        dirt.forEach(function (patch) { activeDirt[patch.zone] = true })
        zones.forEach(function (zone) {
            if (activeDirt[zone]) return
            Overlay.clear(npc,state.model,dirtKey(zone))
            if (seen.dirt && seen.dirt[zone] > 0 && !state.dirt[zone]) cleaned.push(zone)
        })

        var candidates = [], kept = {}
        for (var slot=0; slot<cfg.heatSlots; slot++) {
            var mark = state.marks[slot]
            var region = mark && Object.prototype.hasOwnProperty.call(skin.regions,mark.zone) && skin.regions[mark.zone]
            if (region && region.heatRadii && now < mark.start + cfg.heatHoldTicks + cfg.heatFadeTicks)
                candidates.push({slot:slot,mark:mark,radius:region.heatRadii,
                    material:mark.material || region.material || skin.material})
        }
        candidates.sort(function (a,b) { return b.mark.serial-a.mark.serial })
        var heatBudget = Math.max(0,budget-dirt.length)
        var visible = candidates.slice(0,heatBudget)
        visible.forEach(function (item) { kept[item.slot] = item.mark.start+'/'+item.mark.serial })
        for (var j=0; j<cfg.heatSlots; j++) {
            if (!kept[j] || (seen.marks[j] && seen.marks[j] !== kept[j])) {
                if (seen.marks[j] !== null) Overlay.clear(npc,state.model,heatKey(j))
                seen.marks[j] = null
            }
        }

        // Free all obsolete keys before adding dirt or heat to the entity's shared budget.
        dirt.forEach(function (patch) {
            var region = regions[patch.zone], c = region.center, r = region.radii, scale = patch.profile.radius
            Overlay.put(npc,state.model,dirtKey(patch.zone),region.material || skin.material,20,
                c[0],c[1],c[2],r[0]*scale,r[1]*scale,r[2]*scale,
                0x6c4933,patch.opacity,.8,state.seed+patch.index*17,0,0)
        })
        if (!seen.dirt || cleaned.length) {
            console.log('[Skin Care] npc='+state.target+' cleaned='+cleaned.join(',')+' dirt='+JSON.stringify(state.dirt))
        }
        seen.dirt = state.dirt
        var drawnCount = 0
        visible.forEach(function (item) {
            var slot = item.slot, mark = item.mark, identity = kept[slot]
            // A snapshot can arrive late. Let an existing patch finish its original local fade.
            if (seen.marks[slot] === identity) { drawnCount++; return }
            var center = mark.center, radius = item.radius
            var age = Math.max(0,now-mark.start)
            var remaining = cfg.heatHoldTicks + cfg.heatFadeTicks - age
            var hold = Math.max(0,cfg.heatHoldTicks-age)
            var fade = Math.min(cfg.heatFadeTicks,remaining)
            var drawn = Overlay.put(npc,state.model,heatKey(slot),item.material,10,center[0],center[1],center[2],
                radius[0],radius[1],radius[2],0xff716c,mark.amount*fade/cfg.heatFadeTicks,0,0,hold,fade)
            if (drawn) {
                seen.marks[slot] = identity
                drawnCount++
                if (!reported[mark.zone]) {
                    reported[mark.zone] = true
                    console.log('[Skin Care] applied zone='+mark.zone+' model='+state.model)
                }
            }
        })
        if (drawnCount > 1 && !reported.multiple) {
            reported.multiple = true
            console.log('[Skin Care] simultaneous massage marks='+drawnCount+' model='+state.model)
        }
    })
})()
