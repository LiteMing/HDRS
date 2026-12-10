// requires: mmdskin
// The bandage roll in touch mode: a left click on skin marks where a wrap starts, the wrap it would lay follows the
// cursor along the skin as a preview, a second left click lays it there. Right click drops the start; Shift + right
// click takes a wrap off. The server (injury_care.js / battle_damage.js) traces the same path with the same samples
// and is authoritative.
;(function () {
    var bus = global.restSurfaceToolBusClient, paths = global.restSkinPath
    if (!bus || !paths) return
    var Preview = null
    try { Preview = Java.loadClass('com.shiroha.mmdskin.api.SurfaceDecalPreviewApi') } catch (missing) { Preview = null }
    var Screen = Java.loadClass('net.minecraft.client.gui.screens.Screen')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    if (global.restModelSidecars) cfg = global.restModelSidecars.merge('battle_damage.json', cfg)
    var bandage = cfg.wounds && cfg.wounds.bandage || {}
    var perUnit = Math.max(0.1, Number(bandage.perUnit) || 4), maxLength = Math.max(0.5, Number(bandage.maxLength) || 8)
    var halfWidth = Math.max(0.04, Math.min(0.6, Number(bandage.halfWidth) || 0.16))
    var previewOpacity = Math.max(0.1, Math.min(1, Number(bandage.previewOpacity) || 0.55))
    var surfaces = null, graphs = Object.create(null)
    // start: {npc, model, rest, field}; shown: the hover the preview was traced to {npc, model, rest, length}.
    var start = null, shown = null, status = ''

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
        if (!start) return status === 'not_skin' ? '起点要选在皮肤上 · 左键重新选择' : '左键在皮肤上选择起点 · Shift+右键拆下绷带'
        if (status === 'no_path') return '这里和起点之间没有连着的皮肤 · 右键取消起点'
        var length = shown && shown.length
        return '再次左键选择终点' + (length ? ' · 长 ' + length.toFixed(1) + ' / 可缠 ' + reach().toFixed(1) : '') + ' · 右键取消起点'
    }

    bus.register('bandage', {id: 'bandage', match: function (id) { return id === 'kubejs:bandage' },
        allowSleeping: true, skipMouthGuide: true, traceBehindCutout: true, needsProbe: true, trigger: 'press',
        hint: hint, onFrame: onFrame, onHover: onHover, onUse: onUse, onClear: reset, onRelease: reset})
})()
