// requires: mmdskin
// The bandage roll in touch mode: a left click on skin marks where a wrap starts, the wrap it would lay follows the
// cursor along the skin as a preview, a second left click lays it there. Right click drops the start; Shift + right
// click takes a wrap off. The server (injury_care.js / battle_damage.js) traces the same path with the same samples
// and is authoritative. While the roll is held, the wounds no wrap covers yet get the needle's blue outline
// (MmdSkin's surface guide over their decals), the one under the cursor highlighted.
;(function () {
    var bus = global.restSurfaceToolBusClient, paths = global.restSkinPath
    if (!bus || !paths) return
    // ApricityUI can replace the console with one lacking info/warn; a log line must never throw in a render event.
    function log(level, message) {
        try {
            var c = console
            if (c && typeof c[level] === 'function') c[level](message)
            else if (c && typeof c.log === 'function') c.log(message)
        } catch (ignored) {}
    }
    var Preview = null
    try { Preview = Java.loadClass('com.shiroha.mmdskin.api.SurfaceDecalPreviewApi') } catch (missing) { Preview = null }
    // Older MmdSkin has no setSurfaceGuide: then there is no outline, silently.
    var Guide = null, Models = null
    try {
        Guide = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCutoutGuideApi')
        if (typeof Guide.setSurfaceGuide !== 'function') Guide = null
        Models = Guide && Java.loadClass('com.shiroha.mmdskin.entity.NearbyMmdEntities')
    } catch (missing) { Guide = null }
    var Screen = Java.loadClass('net.minecraft.client.gui.screens.Screen')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    if (global.restModelSidecars) cfg = global.restModelSidecars.merge('battle_damage.json', cfg)
    var bandage = cfg.wounds && cfg.wounds.bandage || {}
    var perUnit = Math.max(0.1, Number(bandage.perUnit) || 4), maxLength = Math.max(0.5, Number(bandage.maxLength) || 8)
    var halfWidth = Math.max(0.04, Math.min(0.6, Number(bandage.halfWidth) || 0.16))
    var previewOpacity = Math.max(0.1, Math.min(1, Number(bandage.previewOpacity) || 0.55))
    // Decal styles of wounds (battle_damage.js syncDecals: cut 1, bruise 2, burn 3, puncture 4) as a mask of 1 << style.
    var woundStyles = (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4)
    // The drawn size of a wound decal (battle_damage.js decalRadii), for which wound the cursor is on.
    var decalMin = cfg.wounds && cfg.wounds.decalMinRadii && typeof cfg.wounds.decalMinRadii === 'object' ?
        cfg.wounds.decalMinRadii : {cut: [0.45, 0.9], puncture: [0.28, 0.28]}
    var surfaces = null, graphs = Object.create(null)
    // start: {npc, model, rest, field}; shown: the hover the preview was traced to {npc, model, rest, length}.
    var start = null, shown = null, status = ''
    // guided: the actor whose open wounds are outlined {npc, model, count}.
    var guided = null, guideFailed = false

    function own(obj, key) { return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null }
    function graph(model) {
        if (own(graphs, model) !== null) return graphs[model]
        if (!surfaces) {
            try {
                surfaces = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage_surface.json')))
                if (global.restModelSidecars) surfaces = global.restModelSidecars.merge('battle_damage_surface.json', surfaces)
            }
            catch (unavailable) { surfaces = {models: {}} }
        }
        var data = own(surfaces.models, model), skin = data && data.skin
        graphs[model] = Array.isArray(skin) && skin.length >= 14 ? paths.graph(skin) : false
        return graphs[model]
    }
    function onSkin(sample) {
        var model = own(cfg.models, sample.model)
        return !!model && Array.isArray(sample.rest) && (model.skinMaterials || []).indexOf(String(sample.materialName)) >= 0
    }
    function rollLeft() {
        var held = mc.player && mc.player.mainHandItem
        // Creative players do not wear the roll (injury_care.js).
        try { if (mc.player && mc.player.isCreative()) return Infinity } catch (ignored) {}
        return held ? Math.max(0, Number(held.getMaxDamage()) - Number(held.getDamageValue())) : 0
    }
    function reach() { return Math.min(maxLength, rollLeft() / perUnit) }
    function withWrap(sample, action) {
        var message = {}
        Object.keys(sample).forEach(function (key) { message[key] = sample[key] })
        message.wrap = action
        return message
    }
    function clearPreview() {
        if (shown && Preview) Preview.clear(shown.npc, shown.model)
        shown = null
    }
    function reset() {
        clearPreview()
        start = null
        status = ''
    }
    function moved(a, b) {
        var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2]
        return dx * dx + dy * dy + dz * dz > 0.04 * 0.04
    }

    // A wound's decal seed, as battle_damage.js syncDecals sets it from the wound id ('w' + serial, addInjury).
    function woundSeed(injury) { return (Number(String(injury.id).slice(1)) * 13) | 0 }
    function openWounds(npc, model) {
        var battle = global.restBattleDamageClient, state = battle && battle.getState(npc)
        if (!state || state.model !== model || !Array.isArray(state.injuries)) return []
        return state.injuries.filter(function (injury) {
            return injury && !injury.bandaged && /^w\d+$/.test(String(injury.id))
        })
    }
    function woundUnder(wounds, rest) {
        if (!Array.isArray(rest)) return null
        var best = null, nearest = Infinity
        wounds.forEach(function (injury) {
            if (!Array.isArray(injury.center) || !Array.isArray(injury.radii)) return
            var least = own(decalMin, injury.kind), rx = Number(injury.radii[0]), ry = Number(injury.radii[1])
            if (Array.isArray(least)) { rx = Math.max(rx, Number(least[0]) || 0); ry = Math.max(ry, Number(least[1]) || 0) }
            var reachOf = Math.max(rx, ry) * 1.15, dx = rest[0] - injury.center[0], dy = rest[1] - injury.center[1], dz = rest[2] - injury.center[2]
            var d = dx * dx + dy * dy + dz * dz
            if (d <= reachOf * reachOf && d < nearest) { nearest = d; best = injury }
        })
        return best
    }
    function clearGuide() {
        if (!guided) return
        guided = null
        try { Guide.clear() } catch (ignored) {}
    }
    // Outlines the actor's wounds no wrap covers; the one under the cursor (rest) is active.
    function updateGuide(npc, model, rest) {
        if (!Guide || guideFailed) return
        if (!npc || !model) { clearGuide(); return }
        var wounds = openWounds(npc, model)
        if (!wounds.length) { clearGuide(); return }
        var under = woundUnder(wounds, rest)
        try {
            Guide.setSurfaceGuide(npc, model, null, null, 0, woundStyles, wounds.map(woundSeed), null, null,
                under ? [woundSeed(under)] : [])
            guided = {npc: npc, model: model, count: wounds.length}
        } catch (error) {
            guideFailed = true
            log('error', '[Bandage] wound guide failed: ' + error)
            clearGuide()
        }
    }
    function modelOf(npc, sample) {
        if (sample && sample.model) return String(sample.model)
        if (guided && npc && String(guided.npc.uuid) === String(npc.uuid)) return guided.model
        try { return npc && Models ? String(Models.resolveModelName(npc, npc === mc.player)) : '' } catch (ignored) { return '' }
    }
    function draw(graphics) {
        if (!guided || !Guide || guideFailed) return
        try { Guide.drawOverlay() }
        catch (error) {
            guideFailed = true
            log('error', '[Bandage] wound guide draw failed: ' + error)
            clearGuide()
        }
    }

    // The first pressed frame of each left press: picks the start, or with one picked on this model, the end.
    function onFrame(event, session, npc, hit, context) {
        if (!context.sample || session.wrapPress === session.pressId) return
        session.wrapPress = session.pressId
        var sample = context.sample
        if (start && npc && String(npc.uuid) === String(start.npc.uuid) && sample.model === start.model) {
            context.command('sample', withWrap(sample, 'end'))
            // A traced wrap is laid; without one the server keeps the start too, so another left click can try again.
            if ((shown && shown.length > 0) || (!Preview && onSkin(sample))) reset()
            return
        }
        context.command('sample', withWrap(sample, 'start'))
        clearPreview()
        start = onSkin(sample) && graph(sample.model) ? {npc: npc, model: sample.model, rest: sample.rest.slice(), field: null} : null
        status = start ? '' : 'not_skin'
    }
    function onHover(session, npc, sample) {
        // Off any actor the outline stays on the last one, with nothing active.
        var target = npc || (guided && guided.npc)
        updateGuide(target, modelOf(target, npc ? sample : null), npc && sample ? sample.rest : null)
        // By UUID: Rhino can hand out two wrappers for one entity.
        if (!start || !Preview || !npc || !sample || String(npc.uuid) !== String(start.npc.uuid) || sample.model !== start.model || !onSkin(sample)) return
        if (shown && !moved(shown.rest, sample.rest)) return
        var g = graph(start.model)
        if (!start.field) start.field = paths.field(g, paths.nearest(g, start.rest).index)
        var band = paths.trace(g, start.field, start.rest, sample.rest, reach())
        if (!band) {
            clearPreview()
            shown = {npc: npc, model: start.model, rest: sample.rest.slice(), length: 0}
            status = 'no_path'
            return
        }
        var decals = (own(cfg.models, start.model).woundMaterials || []).map(function (material) {
            return paths.bandageStrip(bandage, material, band, halfWidth, 0, previewOpacity)
        })
        Preview.set(npc, start.model, JSON.stringify(decals))
        shown = {npc: npc, model: start.model, rest: sample.rest.slice(), length: band.length}
        status = ''
    }
    function onUse(session, npc, sample, context) {
        if (Screen.hasShiftDown()) {
            if (sample) context.command('sample', withWrap(sample, 'remove'))
            return true
        }
        if (start && sample) context.command('sample', withWrap(sample, 'cancel'))
        reset()
        return true
    }
    function hint() {
        var outlined = guided ? ' · 蓝框为未包扎的伤口（' + guided.count + ' 处）' : ''
        if (!start) return (status === 'not_skin' ? '起点要选在皮肤上 · 左键重新选择' : '左键在皮肤上选择起点 · Shift+右键拆下绷带') + outlined
        if (status === 'no_path') return '这里和起点之间没有连着的皮肤 · 右键取消起点'
        var length = shown && shown.length
        return '再次左键选择终点' + (length ? ' · 长 ' + length.toFixed(1) + ' / 可缠 ' + reach().toFixed(1) : '') + ' · 右键取消起点' + outlined
    }
    function release() {
        reset()
        clearGuide()
    }

    bus.register('bandage', {id: 'bandage', match: function (id) { return id === 'kubejs:bandage' },
        allowSleeping: true, skipMouthGuide: true, traceBehindCutout: true, needsProbe: true, trigger: 'press',
        hint: hint, onFrame: onFrame, onHover: onHover, onUse: onUse, draw: draw, onClear: release, onRelease: release})
})()
