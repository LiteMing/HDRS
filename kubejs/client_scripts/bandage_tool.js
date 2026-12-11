// requires: mmdskin
// The bandage roll in touch mode, laid like a real bandage as a chain of connection points on the skin: left clicks
// add points (each joined to the last along the skin, previewed with the segment to the cursor), right click lays the
// chain, Shift + right click takes the last point back until nothing is left (then it takes a laid wrap off). Holding
// the left button and dragging adds points as it moves and lays the chain on release; right click meanwhile cancels.
// The server (injury_care.js / battle_damage.js) traces the same paths and is authoritative. While the roll is held,
// the wounds not yet fully bandaged get the needle's blue outline (MmdSkin's surface guide over their decals), the one
// under the cursor highlighted, and the hint shows how much of it wraps cover and how far it has healed.
;(function () {
    var bus = global.restSurfaceToolBusClient, paths = global.restSkinPath
    // ApricityUI can replace the console with one lacking info/warn; a log line must never throw in a render event.
    function log(level, message) {
        try {
            var c = console
            if (c && typeof c[level] === 'function') c[level](message)
            else if (c && typeof c.log === 'function') c.log(message)
        } catch (ignored) {}
    }
    if (!bus) return
    if (!paths || paths.version !== 7) {
        log('error', '[Bandage] startup_scripts/skin_paths.js is outdated or missing: run /kubejs reload startup_scripts; the bandage tool stays off until then')
        return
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
    // Kinds that need a bandage (battle_damage.js healRate); burns and bruises are cooled instead (cold compress).
    var bandageKinds = cfg.wounds && Array.isArray(cfg.wounds.bandageKinds) ? cfg.wounds.bandageKinds.map(String) : ['cut', 'puncture']
    var fullHealCoverage = Math.max(0.05, Math.min(1, Number(bandage.fullHealCoverage) || 0.8))
    var surfaces = null, graphs = Object.create(null)
    // chain: the connection points being laid {npc, model, nodes: rest points, segments: traced bands between them,
    // length, version}; shown: what the preview was drawn for.
    var chain = null, shown = null, status = ''
    // A dragged press places a connection point every this far along the skin.
    var AUTO_SPACING = Math.max(0.2, Number(bandage.autoSpacing) || 0.5)
    // guided: the actor whose open wounds are outlined {npc, model, count}.
    var guided = null, guideFailed = false
    // hovered: the wound under the cursor {injury, model, preview: share the previewed wrap alone covers}.
    var hovered = null
    var KIND_WORDS = {cut: '割伤', puncture: '刺伤', burn: '烫伤', bruise: '瘀伤'}

    function own(obj, key) { return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null }
    function graph(model, material) {
        var modelGraphs = graphs[model] || (graphs[model] = Object.create(null)), key = material || ''
        if (own(modelGraphs, key) !== null) return modelGraphs[key]
        if (!surfaces) {
            try {
                surfaces = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage_surface.json')))
                if (global.restModelSidecars) surfaces = global.restModelSidecars.merge('battle_damage_surface.json', surfaces)
            }
            catch (unavailable) { surfaces = {models: {}} }
        }
        var data = own(surfaces.models, model), skin = data && data.skin
        if (material) {
            var config = own(cfg.models, model), id = config && own(config.woundSurfaces, material)
            skin = data && own(data.parts, id)
            var part = config && own(config.parts, id), aliases = part && part.aliases
            if (!skin && data && Array.isArray(aliases)) {
                for (var i = 0; i < aliases.length && !skin; i++) skin = own(data.parts, aliases[i])
            }
        }
        modelGraphs[key] = Array.isArray(skin) && skin.length >= 14 ? paths.graph(skin,data.wrapMeshes,material) : false
        return modelGraphs[key]
    }
    // Use an empty key for the model's skin group, and a separate key for each cloth wound surface.
    function surfaceKey(sample) {
        if (!sample || !Array.isArray(sample.rest)) return null
        var model = own(cfg.models, sample.model)
        var material = String(sample.materialName)
        if (model && own(model.woundSurfaces, material)) return material
        return model && (model.skinMaterials || []).indexOf(material) >= 0 ? '' : null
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
    function moved(a, b, by) {
        var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2]
        return dx * dx + dy * dy + dz * dz > by * by
    }

    // A wound's decal seed, as battle_damage.js syncDecals sets it from the wound id ('w' + serial, addInjury).
    function woundSeed(injury) { return (Number(String(injury.id).slice(1)) * 13) | 0 }
    function allWounds(npc, model) {
        var battle = global.restBattleDamageClient, state = battle && battle.getState(npc)
        if (!state || state.model !== model || !Array.isArray(state.injuries)) return []
        return state.injuries.filter(function (injury) { return injury && /^w\d+$/.test(String(injury.id)) })
    }
    function bandageable(injury) { return bandageKinds.indexOf(String(injury.kind)) >= 0 }
    function careWounds(npc, model) { return allWounds(npc, model).filter(bandageable) }
    // Burns and bruises: the cold compress's wounds.
    function coldWounds(npc, model) {
        return allWounds(npc, model).filter(function (injury) { return !bandageable(injury) })
    }
    function openWounds(npc, model) {
        return careWounds(npc, model).filter(function (injury) { return !injury.bandaged })
    }
    // A wound's drawn shape as battle_damage.js woundShape sees it, for what the previewed wrap would cover.
    function woundShape(model, injury) {
        var g = graph(model, injury.material), normal = null
        if (g) {
            var k = paths.nearest(g, injury.center).index * 7
            normal = [g.flat[k + 3], g.flat[k + 4], g.flat[k + 5]]
        }
        var least = own(decalMin, injury.kind), rx = Number(injury.radii[0]), ry = Number(injury.radii[1])
        if (Array.isArray(least)) { rx = Math.max(rx, Number(least[0]) || 0); ry = Math.max(ry, Number(least[1]) || 0) }
        return {center: injury.center, normal: normal, radii: [rx, ry], kind: String(injury.kind), seed: woundSeed(injury),
            skin: g ? g.flat : null, depth: Number(injury.radii[2]) || 0}
    }
    function woundUnder(wounds, sample) {
        var material = surfaceKey(sample)
        if (material === null) return null
        var rest = sample.rest
        var best = null, nearest = Infinity
        wounds.forEach(function (injury) {
            if ((injury.material || '') !== material || !Array.isArray(injury.center) || !Array.isArray(injury.radii)) return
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
    // Outlines the given wounds of the actor (default: the ones a bandage should still cover); the one under the
    // cursor is active.
    function updateGuide(npc, model, sample, pick) {
        if (!Guide || guideFailed) return
        if (!npc || !model) { clearGuide(); return }
        var wounds = (pick || openWounds)(npc, model)
        if (!wounds.length) { clearGuide(); return }
        var under = woundUnder(wounds, sample)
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

    // A connection point at the sample: the first starts a chain on this actor's skin, later ones extend it along the
    // skin from the last (the same trace the server makes, so the preview is what gets laid). auto: placed by a
    // dragged press, which the server does not announce.
    function addNode(npc, sample, auto, context) {
        var same = chain && npc && String(npc.uuid) === String(chain.npc.uuid) && sample.model === chain.model
        var material = surfaceKey(sample)
        if (!same) {
            if (auto) return false
            context.command('sample', withWrap(sample, 'node'))
            chain = material !== null && graph(sample.model, material) ?
                {npc: npc, model: sample.model, material: material, firstSample: sample, nodes: [sample.rest.slice()], segments: [], length: 0, version: 1} : null
            status = chain ? '' : 'not_skin'
            clearPreview()
            return !!chain
        }
        if (material !== chain.material) {
            if (!auto) { context.command('sample', withWrap(sample, 'node')); status = material === null ? 'not_skin' : 'no_path' }
            return false
        }
        var band = traceFrom(sample.rest, reach() - chain.length)
        if (!band || band.length < 0.05) {
            if (!auto && !band) { context.command('sample', withWrap(sample, 'node')); status = 'no_path' }
            return false
        }
        context.command('sample', auto ? withAuto(withWrap(sample, 'node')) : withWrap(sample, 'node'))
        chain.nodes.push(sample.rest.slice())
        chain.segments.push(band)
        chain.length += band.length
        chain.version++
        status = ''
        return true
    }
    function withAuto(message) { message.auto = true; return message }
    // The skin path from the chain's last point to `rest`, at most `limit` long (null across separate skin).
    function traceFrom(rest, limit) {
        if (!(limit > 0.05)) return null
        var g = graph(chain.model, chain.material), last = chain.nodes[chain.nodes.length - 1]
        return paths.trace(g, null, last, rest, limit)
    }
    function dropChain() {
        clearPreview()
        chain = null
        status = ''
    }

    // Left press: a click adds a connection point; holding and dragging adds one every AUTO_SPACING along the way,
    // and letting go then lays the chain (onPressEnd).
    function onFrame(event, session, npc, hit, context) {
        var sample = context.sample
        if (!sample) return
        if (session.wrapPress !== session.pressId) {
            session.wrapPress = session.pressId
            session.wrapAuto = 0
            session.wrapLast = sample
            addNode(npc, sample, false, context)
            return
        }
        if (!chain || String(npc.uuid) !== String(chain.npc.uuid) || sample.model !== chain.model ||
                surfaceKey(sample) !== chain.material) return
        session.wrapLast = sample
        if (!moved(chain.nodes[chain.nodes.length - 1], sample.rest, AUTO_SPACING)) return
        if (addNode(npc, sample, true, context)) session.wrapAuto++
    }
    function onPressEnd(session, context) {
        var dragged = session.wrapAuto > 0
        session.wrapAuto = 0
        if (!dragged || !chain) return
        var last = session.wrapLast
        if (last && moved(chain.nodes[chain.nodes.length - 1], last.rest, 0.1)) addNode(chain.npc, last, true, context)
        if (chain.segments.length && last) context.command('sample', withWrap(last, 'end'))
        dropChain()
    }
    // Right click lays the chain (cancels it while the left button is held); Shift + right click takes back the last
    // connection point, and with no chain takes a laid wrap off.
    function onUse(session, npc, sample, context) {
        if (!sample && (!chain || (!session.pressed && !Screen.hasShiftDown()))) return false
        if (Screen.hasShiftDown()) {
            if (chain) {
                context.command('sample', withWrap(chain.firstSample, 'undo'))
                chain.nodes.pop()
                if (chain.segments.length) chain.length -= chain.segments.pop().length
                chain.version++
                if (!chain.nodes.length) dropChain()
            } else if (sample) context.command('sample', withWrap(sample, 'remove'))
            return true
        }
        if (session.pressed) {
            if (chain) context.command('sample', withWrap(chain.firstSample, 'cancel'))
            session.wrapAuto = 0
            dropChain()
            return true
        }
        if (chain && sample && npc && String(npc.uuid) === String(chain.npc.uuid) &&
                sample.model === chain.model && surfaceKey(sample) === chain.material) {
            context.command('sample', withWrap(sample, 'end'))
            if (chain.segments.length) dropChain()
        }
        return true
    }
    function onHover(session, npc, sample) {
        // Off any actor the outline stays on the last one, with nothing active.
        var target = npc || (guided && guided.npc)
        updateGuide(target, modelOf(target, npc ? sample : null), npc ? sample : null)
        hoverWound(npc, sample, allWounds)
        if (!chain || !Preview) return
        // By UUID: Rhino can hand out two wrappers for one entity.
        var sameActor = npc && sample && String(npc.uuid) === String(chain.npc.uuid) && sample.model === chain.model
        var here = sameActor && surfaceKey(sample) === chain.material ? sample.rest : null
        // The segment to the cursor is shown between clicks; while dragging, the points follow the cursor anyway.
        if (session.pressed) here = null
        if (shown && shown.version === chain.version && (here ? shown.rest && !moved(shown.rest, here, 0.04) : !shown.rest)) return
        var bands = paths.chainBands(chain.segments), live = here ? traceFrom(here, reach() - chain.length) : null
        var cursorBands = live ? paths.chainBands([live]) : []
        var decals = []
        var materials = chain.material ? [chain.material] : (own(cfg.models, chain.model).woundMaterials || [])
        materials.forEach(function (material) {
            bands.forEach(function (band) { decals.push(paths.bandageStrip(bandage, material, band, halfWidth, 0, previewOpacity)) })
            cursorBands.forEach(function (band) { decals.push(paths.bandageStrip(bandage, material, band, halfWidth, 0, previewOpacity * 0.6)) })
        })
        if (decals.length) Preview.set(chain.npc, chain.model, JSON.stringify(decals.slice(0, 64)))
        else Preview.clear(chain.npc, chain.model)
        shown = {npc: chain.npc, model: chain.model, rest: here ? here.slice() : null, version: chain.version, live: live ? live.length : 0}
        status = here && !live && chain.length < reach() - 0.05 ? 'no_path' : ''
        if (hovered && sameActor && (hovered.injury.material || '') === chain.material) {
            var all = bands.concat(live ? [live] : []).map(function (band) { return {points: band.points, normals: band.normals, halfWidth: halfWidth} })
            hovered.preview = all.length ? paths.coverage(woundShape(chain.model, hovered.injury), all).fraction : null
        }
    }
    // The controls of the moment as [keys, key label, action] rows: Smart Key Prompts shows them (body_contact_prompts.js)
    // and the hint line then carries only status(); without it, hint() reads them inline as before.
    function controls(session) {
        if (!chain) return [['left', '左键', '在皮肤上选连接点'], ['left', '按住左键拖动', '连续缠'], ['shift+right', 'Shift+右键', '拆下整卷绷带']]
        if (session && session.pressed && session.wrapAuto > 0) return [['left', '松开左键', '缠上'], ['right', '右键', '取消']]
        return [['left', '左键', '加点'], ['right', '右键', '确认'], ['shift+right', 'Shift+右键', '收回上一段']]
    }
    function controlText(rows) { return rows.map(function (row) { return row[1] + row[2] }).join(' · ') }
    function outlinedText() {
        return careHint() + (guided ? ' · 蓝框为未包扎的伤口（' + guided.count + ' 处）' : '')
    }
    function chainSize() {
        return '连接点 ' + chain.nodes.length + ' · 长 ' + chain.length.toFixed(1) +
            (shown && shown.live ? '+' + shown.live.toFixed(1) : '') + ' / 可缠 ' + reach().toFixed(1)
    }
    // What the hint line says beside the prompts: the chain, the wound under the cursor, the outline.
    function statusText(session) {
        var text = !chain ? (status === 'not_skin' ? '连接点要选在皮肤上' : '') :
            chainSize() + (status === 'no_path' && !(session && session.pressed && session.wrapAuto > 0) ? ' · 这里和上一个连接点之间没有连着的皮肤' : '')
        return (text + outlinedText()).replace(/^ · /, '')
    }
    function hint(session) {
        var outlined = outlinedText()
        if (!chain) return (status === 'not_skin' ? '连接点要选在皮肤上 · ' : '') + controlText(controls(session)) + outlined
        var size = chainSize()
        if (session && session.pressed && session.wrapAuto > 0) return size + ' · ' + controlText(controls(session)) + outlined
        if (status === 'no_path') return size + ' · 这里和上一个连接点之间没有连着的皮肤' + outlined
        return size + ' · ' + controlText(controls(session)) + outlined
    }
    // The wound under the cursor, as the server last synced it (覆盖 = share of it under wraps, 愈合 = share healed),
    // and while previewing, the share this wrap alone would cover. Burns and bruises say to cool them instead.
    function careHint() {
        if (!hovered) return ''
        var injury = hovered.injury, cover = Math.round(100 * (Number(injury.coverage) || 0))
        if (!bandageable(injury)) return ' · 这处' + kindWord(injury) + ' 愈合 ' + percent(injury.heal) + '% · 不用包扎，缠了反而好得慢，用冰或湿刷冷敷'
        var text = ' · 这处' + kindWord(injury) + ' 覆盖 ' + cover + '% · 愈合 ' + percent(injury.heal) + '%'
        if (chain && hovered.preview !== null) text += '（这一段盖住 ' + Math.round(100 * hovered.preview) + '%）'
        else if (cover < Math.round(100 * fullHealCoverage)) text += '（盖满 ' + Math.round(100 * fullHealCoverage) + '% 全速愈合）'
        return text
    }
    function release() {
        dropChain()
        hovered = null
        clearGuide()
    }
    function kindWord(injury) { return own(KIND_WORDS, String(injury.kind)) || '伤口' }
    function percent(value) { return Math.round(100 * (Number(value) || 0)) }
    function hoverWound(npc, sample, pick) {
        var hoverModel = npc ? modelOf(npc, sample) : ''
        var under = npc && sample ? woundUnder(pick(npc, hoverModel), sample) : null
        if (!under) hovered = null
        else if (!hovered || hovered.injury.id !== under.id) hovered = {injury: under, model: hoverModel, preview: null}
        else hovered.injury = under
    }

    // Cold items (wounds.cold.items) held to burns and bruises: they are outlined (the one under the cursor active), and
    // the hint says how far it has healed and how long it stays cool (injury_care.js coldContact does the cooling).
    var coldItems = cfg.wounds && cfg.wounds.cold && cfg.wounds.cold.items || {}
    function coolLeft(injury) {
        var until = Number(injury.cooledUntil) || 0, now = 0
        try { now = Number(mc.level.getGameTime()) } catch (ignored) { return 0 }
        return Math.max(0, Math.round((until - now) / 20))
    }
    function coldStatus() {
        var outlined = guided ? ' · 蓝框为可冷敷的烫伤和瘀伤（' + guided.count + ' 处）' : ' · 这里没有烫伤或瘀伤'
        var here = ''
        if (hovered) {
            var left = coolLeft(hovered.injury)
            here = ' · 这处' + kindWord(hovered.injury) + ' 愈合 ' + percent(hovered.injury.heal) + '%' + (left ? ' · 还能凉 ' + left + ' 秒' : ' · 没在冷敷')
        }
        return '冷敷时愈合更快' + here + outlined
    }
    function coldHint() { return '按住左键冷敷，' + coldStatus() }
    function coldControls() { return [['left', '按住左键', '冷敷']] }
    function coldHover(session, npc, sample) {
        var target = npc || (guided && guided.npc)
        updateGuide(target, modelOf(target, npc ? sample : null), npc ? sample : null, coldWounds)
        hoverWound(npc, sample, coldWounds)
    }
    function coldFrame(event, session, npc, hit, context) {
        if (context && context.sample && context.command) context.command('sample', context.sample)
    }
    function coldRelease() {
        hovered = null
        clearGuide()
    }

    // Ointment (kubejs:ointment): every wound not bandaged yet can take it (cuts before their wrap); they are outlined,
    // and the status says how long the coat on the one under the cursor still works (injury_care.js salveContact).
    function salveWounds(npc, model) {
        return allWounds(npc, model).filter(function (injury) { return (Number(injury.coverage) || 0) < fullHealCoverage })
    }
    function salveLeft(injury) {
        var until = Number(injury.salvedUntil) || 0, now = 0
        try { now = Number(mc.level.getGameTime()) } catch (ignored) { return 0 }
        return Math.max(0, Math.round((until - now) / 20))
    }
    function salveStatus() {
        var outlined = guided ? ' · 蓝框为还能涂药的伤口（' + guided.count + ' 处）' : ' · 这里没有能涂药的伤口'
        var here = ''
        if (hovered) {
            var left = salveLeft(hovered.injury)
            here = ' · 这处' + kindWord(hovered.injury) + ' 愈合 ' + percent(hovered.injury.heal) + '%' +
                (left ? ' · 药效还剩 ' + left + ' 秒' : ' · 还没涂药')
        }
        return '涂药后愈合更快 · 割伤要在包扎前涂' + here + outlined
    }
    function salveHint() { return '按住左键涂抹，' + salveStatus() }
    function salveControls() { return [['left', '按住左键', '涂抹药膏']] }
    function salveHover(session, npc, sample) {
        var target = npc || (guided && guided.npc)
        updateGuide(target, modelOf(target, npc ? sample : null), npc ? sample : null, salveWounds)
        hoverWound(npc, sample, salveWounds)
    }

    bus.register('bandage', {id: 'bandage', match: function (id) { return id === 'kubejs:bandage' },
        allowSleeping: true, skipMouthGuide: true, traceBehindCutout: true, needsProbe: true, trigger: 'press',
        hint: hint, status: statusText, controls: controls,
        onFrame: onFrame, onPressEnd: onPressEnd, onHover: onHover, onUse: onUse, draw: draw, onClear: release, onRelease: release})
    bus.register('cold_compress', {id: 'cold_compress', match: function (id) { return Object.prototype.hasOwnProperty.call(coldItems, id) },
        allowSleeping: true, skipMouthGuide: true, traceBehindCutout: true, needsProbe: true, trigger: 'press',
        hint: coldHint, status: coldStatus, controls: coldControls,
        onFrame: coldFrame, onHover: coldHover, draw: draw, onClear: coldRelease, onRelease: coldRelease})
    bus.register('ointment', {id: 'ointment', match: function (id) { return id === 'kubejs:ointment' },
        allowSleeping: true, skipMouthGuide: true, traceBehindCutout: true, needsProbe: true, trigger: 'press',
        hint: salveHint, status: salveStatus, controls: salveControls,
        onFrame: coldFrame, onHover: salveHover, draw: draw, onClear: coldRelease, onRelease: coldRelease})
})()
