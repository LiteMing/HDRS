// priority: -15
// requires: mmdskin
;(function () {
    if (!global.restSkinPath || global.restSkinPath.version !== 7) {
        console.error('[injury_care] startup_scripts/skin_paths.js is outdated or missing (/reload does not rerun startup scripts): run /kubejs reload startup_scripts, then /reload; bandaging and cleaning stays off until then')
        return
    }
    var FluidTags = Java.loadClass('net.minecraft.tags.FluidTags')
    var Fluids = Java.loadClass('net.minecraftforge.registries.ForgeRegistries').FLUIDS
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var HitboxScale = Java.loadClass('com.shiroha.mmdskin.render.entity.EntityHitboxScale')
    var ClipContext = Java.loadClass('net.minecraft.world.level.ClipContext')
    var ClipBlock = Java.loadClass('net.minecraft.world.level.ClipContext$Block')
    var ClipFluid = Java.loadClass('net.minecraft.world.level.ClipContext$Fluid')
    var Hand = Java.loadClass('net.minecraft.world.InteractionHand')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var UUID = Java.loadClass('java.util.UUID')
    var config = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
    var bandage = 'kubejs:bandage'
    var brush = global.restSurfaceBrush
    // The bandage is a roll laid as a chain of connection points along the skin (wrapContact); it wears by the length
    // laid (wounds.bandage.perUnit per PMX unit) and is used up when its durability runs out.
    var bandageCfg = config.wounds && config.wounds.bandage || {}
    var perUnit = Math.max(0.1, Number(bandageCfg.perUnit) || 4)
    var maxLength = Math.max(0.5, Number(bandageCfg.maxLength) || 8)
    var fullHealCoverage = Math.max(0.05, Math.min(1, Number(bandageCfg.fullHealCoverage) || 0.8))
    // Cold compresses for burns and bruises (battle_damage.js coolWounds): wounds.cold.items maps each cold item to
    // how many contact frames one of it lasts; a wet brush cools too, a little less.
    var coldCfg = config.wounds && config.wounds.cold || {}
    var coldItems = coldCfg.items && typeof coldCfg.items === 'object' ? coldCfg.items : {}
    var coldGain = Math.max(1, Number(coldCfg.gainTicks) || 10), brushCold = Math.max(0, Number(coldCfg.brushGainTicks) || 6)
    var coldReach = Math.max(0, Number(coldCfg.reach) || 0.3)
    // Ointment (kubejs:ointment, battle_damage.js salveWounds): rubbed on any wound not bandaged yet. The jar wears by
    // one point every half second of rubbing something; the skin keeps a faint sheen for a while.
    var ointment = 'kubejs:ointment'
    var salveCfg = config.wounds && config.wounds.salve || {}
    var salveReach = Math.max(0, Number(salveCfg.reach) || 0.3)
    var sheenRgb = isFinite(Number(salveCfg.sheenRgb)) && salveCfg.sheenRgb !== null ? Number(salveCfg.sheenRgb) & 0xffffff : 0xf1e2c8
    var bandageKinds = config.wounds && Array.isArray(config.wounds.bandageKinds) ? config.wounds.bandageKinds.map(String) : ['cut', 'puncture']
    // Kinds a dry brush must not scrub (open or raw skin).
    var rawKinds = ['cut', 'puncture', 'burn', 'bruise']
    // Brush wetness gained per PMX unit of water wiped off a wet NPC: about two body-length strokes reach the
    // wet threshold, after which the brush wets instead of drying.
    var absorbPerUnit = .03
    // Brush wetness gained per unit of doused water it soaks up (a fully wet capsule gives up half per pass).
    var absorbPerWater = .12

    function kind(item) {
        if (item === bandage) return 'bandage'
        if (item === ointment) return 'ointment'
        if (brush.matches(item)) return 'cleaning'
        if (Object.prototype.hasOwnProperty.call(coldItems, item)) return 'cold'
        return ''
    }
    function point(value) {
        return Array.isArray(value) && value.length === 3 && value.every(function (n) {
            return typeof n === 'number' && isFinite(n)
        })
    }
    function show(player, text) {
        player.displayClientMessage(Component.literal(text), true)
    }
    function toolAllowed(player, npc, drag, now) {
        if (player === npc) return true
        return !!global.restCareTools && global.restCareTools.contact(player, npc, drag, now)
    }
    function paintRadius(sample,npc,battle) {
        var itemRadius = sample.itemDragRadius
        if (typeof itemRadius !== 'number' || !(itemRadius > 0) || !isFinite(itemRadius)) return .14
        var model = battle && typeof battle.modelConfig === 'function' && battle.modelConfig(sample.model)
        var modelScale = model && Number(model.renderScale)
        if (!(modelScale > 0) || !isFinite(modelScale)) modelScale = 1
        var babyScale = npc.isBaby && npc.isBaby() ? .5 : 1
        // Convert world blocks to PMX rest units and apply the canvas limit before the stroke is replayed.
        var radius = itemRadius / (.09 * modelScale * Number(HitboxScale.of(npc)) * babyScale)
        // Give the small end of the range more room for detail, down to about one skin texel across.
        if (radius < .14) radius = Math.max(.015, radius * Math.sqrt(radius / .14))
        return Math.min(.45, radius)
    }
    function removeOne(player) {
        player.inventory.removeItem(Number(player.inventory.selected), 1)
        player.inventoryMenu.broadcastChanges()
    }
    function damageCleaner(player) {
        var held = player.mainHandItem
        var next = Number(held.getDamageValue()) + 1
        held.setDamageValue(Math.min(next, Number(held.getMaxDamage()) - 1))
        if (brush.saturated(held)) show(player,'刷毛已饱和，将用擦下来的混色上色。右键水源冲洗。')
    }
    // Creative players lay wraps without wearing the roll.
    function creative(player) {
        try { return typeof player.isCreative === 'function' && !!player.isCreative() } catch (ignored) { return false }
    }
    // Bandage left on the held roll, in durability points (unlimited in creative).
    function rollLeft(held, player) {
        if (player && creative(player)) return Infinity
        return Math.max(0, Number(held.getMaxDamage()) - Number(held.getDamageValue()))
    }
    // Wears the roll by `cost`; a roll worn through is used up. Returns true when it was.
    function useRoll(player, drag, cost) {
        if (creative(player)) return false
        var held = player.mainHandItem, next = Number(held.getDamageValue()) + cost
        if (next >= Number(held.getMaxDamage())) {
            removeOne(player)
            return true
        }
        held.setDamageValue(next)
        drag.stack = held.copyWithCount(1)
        player.inventoryMenu.broadcastChanges()
        return false
    }
    // A wrap is a chain of connection points on one actor's skin: each 'node' extends it along the skin from the last
    // point (the traced segment is kept), 'undo' takes the last one back (the first one too, which cancels), 'cancel'
    // drops it, 'end' lays it as one continuous band (skin_paths.js chainBands, as the client previewed it) and wears
    // the roll by its length. 'remove' takes a laid wrap off. The whole chain is at most wounds.bandage.maxLength and
    // what the roll has left.
    function wrapContact(player, npc, drag, sample, now, battle, state, model) {
        var action = sample.wrap, touched = point(sample.rest) ? sample.rest : null, quiet = sample.auto === true
        var material = woundMaterial(model, sample)
        var chain = drag.wrapChain && drag.wrapChain.target === String(npc.uuid) && drag.wrapChain.model === String(sample.model) ?
            drag.wrapChain : null
        if (action === 'remove') {
            var off = touched && battle.removeWrapAt(npc, touched, undefined, material)
            if (!off) { show(player, '这里没有缠着的绷带。'); return declined(drag, 'no_wrap') }
            show(player, '拆下了一卷绷带' + (off.strips > 1 ? '（' + off.strips + ' 段）' : '') +
                (off.uncovered && off.uncovered.length ? ' · ' + off.uncovered.length + '处伤口不再包扎' : '') + '。')
            // Taken off a wound that is still healing: it hurts, and she notices.
            if (off.uncovered && off.uncovered.length)
                report(player, npc, drag, bandage, 'WOUND_MISCARE', bodyWord(sample), Number(npc.level.getTime()), undefined,
                    {penalty: 4, visible: false})
            return true
        }
        if (action === 'cancel') {
            if (drag.wrapChain) show(player, '已取消这次包扎。')
            drag.wrapChain = null
            return true
        }
        if (action === 'undo') {
            if (!chain) return declined(drag, 'no_chain')
            chain.nodes.pop()
            if (chain.segments.length) chain.length -= chain.segments.pop().length
            if (!chain.nodes.length) { drag.wrapChain = null; show(player, '已取消这次包扎。') }
            else show(player, '收回了一段 · ' + chainText(chain))
            return true
        }
        if (action === 'end') return layChain(player, npc, drag, chain, battle, state)
        if (action !== 'node') return declined(drag, 'no_wrap_action')
        if (!touched || (!material && (model.skinMaterials || []).indexOf(String(sample.materialName)) < 0)) {
            if (!quiet) show(player, '连接点只能选在皮肤上。')
            return declined(drag, 'not_skin')
        }
        var node = {rest: touched.slice(), where: bodyWord(sample)}
        if (!chain) {
            drag.wrapChain = {target: String(npc.uuid), model: String(sample.model), material: material, nodes: [node], segments: [], length: 0}
            if (!quiet) show(player, '已选第一个连接点 · 左键继续加点，按住左键拖动连续缠，右键确认。')
            return true
        }
        var left = Math.min(maxLength, rollLeft(player.mainHandItem, player) / perUnit) - chain.length
        if (left <= 0.05) {
            if (!quiet) show(player, '这卷绷带只够缠这么长了，右键确认。')
            return declined(drag, 'roll_short')
        }
        var last = chain.nodes[chain.nodes.length - 1]
        var band = chain.material === material ? battle.wrapPath(npc, last.rest, touched, left, material) : null
        if (!band) {
            if (!quiet) show(player, '这里和上一个连接点之间没有连着的皮肤。')
            return declined(drag, 'no_path')
        }
        if (band.length < 0.05) return declined(drag, 'same_point')
        chain.nodes.push(node)
        chain.segments.push(band)
        chain.length += band.length
        if (!quiet) show(player, chainText(chain) + ' · 右键确认，Shift+右键收回上一段。')
        return true
    }
    function chainText(chain) {
        return '连接点 ' + chain.nodes.length + ' 个 · 长 ' + chain.length.toFixed(1)
    }
    function woundMaterial(model, sample) {
        var material = String(sample.materialName), surfaces = model.woundSurfaces
        if (surfaces && Object.prototype.hasOwnProperty.call(surfaces, material)) return material
    }
    // A cold item held to burns or bruises: keeps them cool while it touches them; one item lasts wounds.cold.items
    // contact frames (creative players keep theirs).
    function coolContactWounds(player, npc, drag, sample, battle, ticks) {
        var cooled = battle.coolWounds(npc, sample.rest, coldReach, ticks, String(sample.materialName))
        if (cooled.length && player !== npc) {
            var reported = drag.coldReported || (drag.coldReported = Object.create(null)), target = String(npc.uuid)
            if (!reported[target]) {
                reported[target] = true
                report(player, npc, drag, drag.item, 'WOUND_COOLED', bodyWord(sample), Number(npc.level.getTime()), undefined,
                    {visible: false})
            }
        }
        return cooled
    }
    // Ointment held to wounds: salves every wound there not bandaged yet (cuts and punctures too, before the wrap).
    function salveContact(player, npc, drag, sample, battle, now) {
        if (typeof battle.salveWounds !== 'function') return declined(drag, 'no_salve_api')
        var result = battle.salveWounds(npc, sample.rest, salveReach, undefined, String(sample.materialName))
        var salved = result && result.salved || []
        if (!salved.length) {
            if (result && result.covered && !drag.salveCoveredShown) {
                drag.salveCoveredShown = true
                show(player, '这处伤口已经包扎好了，药膏涂不进去 · 要在包扎前涂。')
            } else if (!(result && result.covered) && !drag.salveMissShown) {
                drag.salveMissShown = true
                show(player, '这里没有伤口可以涂药。')
            }
            return declined(drag, result && result.covered ? 'salve_covered' : 'no_salve_target')
        }
        // A faint sheen where it was rubbed on; the film fades on its own and leaves no pigment.
        if (wetStroke(drag, sample, {key: 'ointment', residue: 0}, now)) {
            var start = strokeStart(drag, sample, {id: 'salve', key: 'ointment', rgb: sheenRgb}), seed = (Number(drag.id) * 1103515245) | 0
            try {
                Canvas.stampFluid(npc, sample.model, sample.materialName, 'minecraft:water', start[0], start[1], start[2],
                    sample.rest[0], sample.rest[1], sample.rest[2], .3, sheenRgb, 0, seed)
            } catch (error) { note('[Injury Care] salve sheen failed: ' + error) }
        }
        if (player !== npc) {
            var reported = drag.salveReported || (drag.salveReported = Object.create(null)), target = String(npc.uuid)
            if (!reported[target]) {
                reported[target] = true
                report(player, npc, drag, ointment, 'WOUND_SALVED', bodyWord(sample), Number(npc.level.getTime()), undefined,
                    {visible: true})
            }
        }
        var usedUp = false
        if (drag.lastSalveWear == null || now - drag.lastSalveWear >= 10) {
            drag.lastSalveWear = now
            usedUp = useRoll(player, drag, 1)
        }
        drag.salveFrames = (drag.salveFrames || 0) + 1
        if (drag.salveFrames % 20 === 1 || usedUp) {
            var heal = 0, left = 0, time = Number(npc.level.getTime())
            salved.forEach(function (wound) { heal += wound.heal; left = Math.max(left, wound.salvedUntil - time) })
            show(player, '涂药中 · ' + salved.length + '处 · 愈合 ' + Math.round(100 * heal / salved.length) + '% · 药效 ' +
                Math.round(left / 20) + ' 秒' + (usedUp ? ' · 药膏用完了' : ''))
        }
        return true
    }
    function coldContact(player, npc, drag, sample, battle) {
        var cooled = coolContactWounds(player, npc, drag, sample, battle, coldGain)
        if (!cooled.length) {
            if (!drag.coldMissShown) { drag.coldMissShown = true; show(player, '冷敷只对烫伤和瘀伤有用，这里没有。') }
            return declined(drag, 'no_cold_target')
        }
        drag.coldFrames = (drag.coldFrames || 0) + 1
        var held = player.mainHandItem, lasts = Math.max(1, Number(coldItems[String(held.id)]) || 40), melted = false
        if (!creative(player) && drag.coldFrames % lasts === 0) {
            melted = true
            removeOne(player)
            if (!player.mainHandItem.isEmpty()) drag.stack = player.mainHandItem.copyWithCount(1)
        }
        if (drag.coldFrames % 20 === 1 || melted) {
            var heal = 0, left = 0, time = Number(npc.level.getTime())
            cooled.forEach(function (wound) { heal += wound.heal; left = Math.max(left, wound.cooledUntil - time) })
            show(player, '冷敷中 · ' + cooled.length + '处 · 愈合 ' + Math.round(100 * heal / cooled.length) + '% · 能凉 ' +
                Math.round(left / 20) + ' 秒' + (melted ? ' · 化掉了一个' : ''))
        }
        return true
    }
    function layChain(player, npc, drag, chain, battle, state) {
        if (!chain || !chain.segments.length) {
            show(player, '至少要选两个连接点才能缠上。')
            return declined(drag, 'no_chain')
        }
        var bands = global.restSkinPath.chainBands(chain.segments)
        var laid = battle.addWraps(npc, bands, chain.material)
        if (!laid) return declined(drag, 'not_laid')
        drag.wrapChain = null
        var left = rollLeft(player.mainHandItem, player)
        var usedUp = useRoll(player, drag, Math.max(1, Math.min(left, Math.ceil(chain.length * perUnit - 1e-6))))
        // Wounds that need a bandage, under this wrap; bruises heal on their own (wounds.bandageKinds).
        var wounds = (laid.wounds || []).filter(function (wound) { return wound.bandageable })
        var sore = (laid.wounds || []).filter(function (wound) { return !wound.bandageable })
        var covered = wounds.length, where = covered ? wounds[0] : null
        // Where the wrap lies on the body (the bones under its first and last points), not the garment the wound was hit through.
        var from = chain.nodes[0].where, to = chain.nodes[chain.nodes.length - 1].where
        var label = from && to && from !== to ? from + '到' + to : from || to ||
            (where && state.parts[where.part] ? state.parts[where.part].label : '')
        show(player, (covered ? '用绷带缠住了' + (label ? label + '的' : '') + covered + '处伤口 · ' + careSummary(wounds) :
            (laid.wounds || []).length ? '缠上了一段绷带（瘀伤不用包扎，会自己消退）。' : '缠上了一段绷带。') +
            (usedUp ? ' 绷带用完了。' : ''))
        if (player !== npc) {
            // Credited once per wound, the first time it is bandaged in full: a wrap taken off and laid again does not
            // count twice (battle_damage.js creditBandaged).
            var fresh = typeof battle.creditBandaged === 'function' ? battle.creditBandaged(npc, laid.newlyBandaged || []) : []
            if (fresh && fresh.length) report(player, npc, drag, bandage, 'WOUND_BANDAGED', label, Number(npc.level.getTime()), undefined,
                {visible: true})
            if (sore.length) report(player, npc, drag, bandage, 'WOUND_MISCARE', label, Number(npc.level.getTime()), undefined,
                {penalty: 3, visible: false})
        }
        return true
    }
    // "覆盖 X% · 愈合 Y%" over the given wounds (averages when there are several), and how far from full speed.
    function careSummary(wounds) {
        var cover = 0, heal = 0, open = 0
        wounds.forEach(function (wound) { cover += wound.coverage; heal += wound.heal; if (!wound.bandaged) open++ })
        var text = '覆盖 ' + Math.round(100 * cover / wounds.length) + '% · 愈合 ' + Math.round(100 * heal / wounds.length) + '%'
        if (open) text += ' · ' + (wounds.length > 1 ? open + '处' : '') + '盖满 ' + Math.round(100 * fullHealCoverage) + '% 才能全速愈合'
        return text + '。'
    }
    // Body-part word of a skin sample from the bone its triangle is weighted to (cchat_pmx_touch_urge.js), '' if none.
    function bodyWord(sample) {
        var name = global.cchatPmxBodyPart
        if (typeof name !== 'function' || !sample || typeof sample.bone !== 'string' || !sample.bone) return ''
        try {
            var word = String(name(String(sample.materialName || ''), sample.bone, '', String(sample.model || '')) || '')
            return /^(?:左|右)?$/.test(word) ? '' : word
        } catch (ignored) { return '' }
    }
    // extra: {visible: she can see the result when she comes round (lucidity defer), penalty: mood a miscare costs}.
    function report(player, npc, drag, item, outcome, part, gameTick, itemName, extra) {
        if (player === npc) return
        var payload = {npc: String(npc.uuid), player: String(player.uuid), playerName: String(player.username),
            dimension: String(npc.level.dimension), gameTick: gameTick, item: item, count: 0, drag: String(drag.id),
            receipt: String(UUID.randomUUID()), outcome: outcome, region: part, itemName: itemName}
        if (extra && typeof extra.penalty === 'number') payload.penalty = extra.penalty
        var wishes = global.cchatWishes
        if (wishes && typeof wishes.reportAction === 'function' &&
                ['WOUND_BANDAGED', 'WOUND_COOLED', 'WOUND_SALVED'].indexOf(outcome) >= 0) {
            try {
                wishes.reportAction(player, npc, outcome)
                payload.wishReported = true
            } catch (error) { console.error('[Injury Care] wish action failed: ' + error) }
        }
        try {
            // Not lucid (asleep, drunk, knocked out): she takes it in when she comes round, in full when she can see
            // the result (a wrap, a salved wound, clean skin), half otherwise (body_contact_state.js lucidity).
            if (typeof global.restLucidity === 'function' && typeof global.restLucidityDefer === 'function') {
                var lucid = global.restLucidity(npc, player)
                if (lucid && lucid.tier && lucid.tier !== 'lucid') {
                    global.restLucidityDefer(npc, player, {outcome: outcome, region: part, item: item,
                        visibleResult: !!(extra && extra.visible), entry: payload})
                    return
                }
            }
            if (typeof global.bridgeFeedingFact === 'function') global.bridgeFeedingFact(payload)
        } catch (error) { console.error('[Injury Care] perception failed: ' + error) }
    }
    function note(message) { if (typeof console.info === 'function') console.info(message) }
    function reportCleaning(player,npc,drag,sample,outcome,removed) {
        if (!(Number(removed) > 0) || player === npc) return
        var reported = drag.cleanReported || (drag.cleanReported = Object.create(null))
        if (reported[outcome]) return
        reported[outcome] = true
        report(player,npc,drag,String(drag.item),outcome,bodyWord(sample) || '表面',Number(npc.level.getTime()),'身体刷',{visible: true})
    }
    // Logs why a care tool did nothing, once per drag and reason, so a "brush stopped working" report is traceable.
    function declined(drag, reason) {
        if (!drag.careDeclines) drag.careDeclines = Object.create(null)
        if (!drag.careDeclines[reason]) note('[Injury Care] sample declined drag=' + drag.id + ' item=' + drag.item + ' reason=' + reason)
        drag.careDeclines[reason] = true
        return false
    }
    function contact(player, npc, drag, sample, now) {
        var tool = kind(drag.item), battle = global.restBattleDamage
        if (!tool || !point(sample.rest) || !sample.model || !sample.materialName ||
                String(npc.uuid) !== String(sample.target) || drag.item !== String(player.mainHandItem.id)) return false
        if (tool === 'cleaning') {
            if (!toolAllowed(player,npc,drag,now)) return declined(drag, 'consent')
            var mode = brush.mode(player), touchedPoint = sample.rest
            if (mode.key === 'bristles' && !drag.saturationLogged) {
                drag.saturationLogged = true
                note('[Injury Care] brush saturated drag=' + drag.id + ' paints its collected pigment until rinsed')
            }
            var start = strokeStart(drag,sample,mode)
            var seed = (Number(drag.id)*1103515245)|0
            if (mode.id === 'paint') {
                var painted = Canvas.stampPaint(npc,sample.model,sample.materialName,Canvas.BRUSH_PEN,
                    start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                    paintRadius(sample,npc,battle),.92,mode.rgb,seed)
                return !!painted && painted.hitAny() || declined(drag, 'paint_missed')
            }
            if (mode.id === 'liquid') {
                // Lava and other liquids leave their own film and residue; water is handled below.
                if (wetStroke(drag,sample,mode,now))
                    Canvas.stampFluid(npc,sample.model,sample.materialName,mode.key,
                        start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                        .36,mode.rgb,mode.residue || 0,seed)
                return true
            }
            // Water renders as the rain material on the client: a wet brush soaks, a dry one wipes and soaks it up.
            var water = global.restSurfaceWater, wet = mode.key === 'wet' || mode.key === 'soaked', wiped = 0
            if (wet) {
                if (water && wetStroke(drag,sample,mode,now))
                    water.douse(npc,sample,start,touchedPoint,.42,mode.key === 'soaked' ? 1 : .35 + .55 * mode.wet,
                        'brush/' + drag.id + '/' + (sample.stroke || ''),now)
                // A wet brush is a cold compress for burns and bruises.
                if (brushCold > 0 && battle) coolContactWounds(player, npc, drag, sample, battle, brushCold)
            } else if (water) {
                // Only water that is really there wets the brush: rain on this NPC, or doused water it soaks up.
                var wipe = water.wipe(player,npc,drag,sample,now)
                wiped = wipe ? wipe.length : 0
                var gained = wipe ? wipe.length * absorbPerUnit * water.rainWetness(npc,now) + wipe.absorbed * absorbPerWater : 0
                if (gained > 0) {
                    brush.absorb(player.mainHandItem,gained,Number(player.level.getTime()))
                    drag.stack = player.mainHandItem.copyWithCount(1)
                    player.inventoryMenu.broadcastChanges()
                }
            }
            // Wet grime comes off more easily: up to 0.9 strength where the surface is soaked.
            var soaked = water ? Math.max(water.waterAt(npc,sample.model,sample.material,touchedPoint,now),
                water.rainWetness(npc,now)) : 0
            var channels = Canvas.CHANNEL_DIRT | Canvas.CHANNEL_BLOOD | Canvas.CHANNEL_PAINT
            var erased = Canvas.eraseMask(npc,sample.model,sample.materialName,channels,
                Canvas.BRUSH_SPONGE,start[0],start[1],start[2],touchedPoint[0],touchedPoint[1],touchedPoint[2],
                0.42,0.55 + 0.35 * Math.max(0, Math.min(1, soaked)),seed)
            // A dry brush scrubbing straight over a cut, puncture or burn hurts: once per stroke session.
            if (!wet && battle && typeof battle.woundsAt === 'function' && !drag.scrubReported && player !== npc) {
                var raw = battle.woundsAt(npc, touchedPoint, 0, String(sample.materialName)).filter(function (wound) {
                    return rawKinds.indexOf(String(wound.kind)) >= 0
                })
                if (raw.length) {
                    drag.scrubReported = true
                    show(player, '伤口上别用干刷子硬刷 · 先蘸水，或者用冷敷和药膏。')
                    report(player, npc, drag, String(drag.item), 'WOUND_MISCARE', bodyWord(sample), Number(npc.level.getTime()), '身体刷',
                        {penalty: 3, visible: false})
                }
            }
            if (!erased || !erased.hitAny()) return wet || wiped > 0 || declined(drag, 'nothing_to_erase')
            var held = player.mainHandItem
            brush.addPigment(held,erased)
            if (drag.lastCleanerWear == null || now - drag.lastCleanerWear >= 10) {
                damageCleaner(player)
                drag.lastCleanerWear = now
            }
            drag.stack = held.copyWithCount(1)
            player.inventoryMenu.broadcastChanges()
            reportCleaning(player,npc,drag,sample,'SPONGE_CLEAN',erased.removedDirt())
            reportCleaning(player,npc,drag,sample,'BLOOD_CLEANED',erased.removedBlood())
            return true
        }
        if (!battle) return false
        // The model's parts as battle_damage sees them (pack entry, its folder's sidecar, or derived from semantics).
        var state = battle.getState(npc)
        var model = state && state.model === sample.model && (typeof battle.modelConfig === 'function' ?
            battle.modelConfig(state.model) : config.models[state.model])
        if (!state || !model) return declined(drag, !state ? 'no_damage_state' : 'model ' + sample.model + ' vs ' + state.model)
        if (!toolAllowed(player, npc, drag, now)) return false
        if (tool === 'cold') return coldContact(player, npc, drag, sample, battle)
        if (tool === 'ointment') return salveContact(player, npc, drag, sample, battle, now)
        if (tool === 'bandage') {
            return wrapContact(player, npc, drag, sample, now, battle, state, model)
        }
        return false
    }
    function wetStroke(drag,sample,mode,now) {
        var previous = drag.wetStroke
        if (previous && previous.target === sample.target && previous.model === sample.model &&
                previous.material === sample.materialName && previous.mode === mode.key && previous.stroke === sample.stroke &&
                distance(previous.rest,sample.rest) < .10 && (mode.residue || now - previous.tick < 12)) return false
        drag.wetStroke = {target:sample.target,model:sample.model,material:sample.materialName,
            mode:mode.key,stroke:sample.stroke,rest:sample.rest.slice(),tick:now}
        return true
    }
    function strokeStart(drag,sample,mode) {
        var previous = drag.prevStroke, rest = sample.rest
        var stroke = typeof sample.stroke === 'string' && sample.stroke.length <= 40 ? sample.stroke : null
        var key = mode.id+'/'+mode.key+'/'+(mode.rgb || 0)
        var start = previous && previous.target === sample.target && previous.model === sample.model &&
            previous.material === sample.materialName && previous.mode === key && previous.stroke === stroke &&
            distance(previous.rest,rest) < (stroke ? 3 : 1.2) ? previous.rest : rest
        drag.prevStroke = {target:sample.target,model:sample.model,material:sample.materialName,mode:key,rest:rest.slice(),stroke:stroke}
        return start
    }
    function distance(a,b) { var x=a[0]-b[0], y=a[1]-b[1], z=a[2]-b[2]; return Math.sqrt(x*x+y*y+z*z) }
    function canRefill(player, pos, world) {
        if (!player || !brush.matches(String(player.mainHandItem.id)) || !global.restResolveDraggedBlock) return false
        var hit = global.restResolveDraggedBlock(player,pos,world)
        return !!hit && isWaterSource(player.level,hit.getBlockPos())
    }
    function isWaterSource(level, pos) {
        var fluid = level.getFluidState(pos)
        return fluid.isSource() && Fluids.tags().getTag(FluidTags.WATER).contains(fluid.getType())
    }
    function refill(player, pos, world, drag) {
        if (!canRefill(player, pos, world)) return false
        rinse(player,drag)
        return true
    }
    function rinse(player, drag) {
        var held = player.mainHandItem
        brush.rinse(held, Number(player.level.getTime()))
        if (drag) drag.stack = held.copyWithCount(1)
        player.inventoryMenu.broadcastChanges()
        show(player, '身体刷已洗净并蘸水。')
    }
    function rinseAtLookedAtWater(event) {
        var player = event.player
        if (!player || !brush.matches(String(player.mainHandItem.id)) || (event.hand && event.hand !== Hand.MAIN_HAND)) return
        var eye = player.getEyePosition(), level = player.level
        var end = eye.add(player.getLookAngle().scale(player.getBlockReach()))
        var hit = level.clip(new ClipContext(eye,end,ClipBlock.OUTLINE,ClipFluid.SOURCE_ONLY,player))
        if (String(hit.getType()) !== 'BLOCK') return
        var pos = hit.getBlockPos()
        if (!level.mayInteract(player,pos) || !isWaterSource(level,pos)) return
        rinse(player,null)
        event.cancel()
    }

    global.restInjuryCare = {kind: kind, contact: contact, canRefill: canRefill, refill: refill}
    if (typeof BlockEvents !== 'undefined') BlockEvents.rightClicked(rinseAtLookedAtWater)
    if (typeof ItemEvents !== 'undefined') ItemEvents.rightClicked('kubejs:body_brush',rinseAtLookedAtWater)
    var bus = global.restSurfaceToolBus
    if (bus) {
        bus.register('bandage', {id:'injury_care',careTool:true,exclusive:true,match:function (id) { return id === bandage },allowSleeping:true,
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
        bus.register('body_brush', {id:'surface_brush',careTool:true,exclusive:true,match:brush.matches,allowSleeping:true,
            containerRefill:true,canRefill:canRefill,refill:refill,
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
        bus.register('cold_compress', {id:'cold_compress',careTool:true,exclusive:true,allowSleeping:true,
            match:function (id) { return Object.prototype.hasOwnProperty.call(coldItems, id) },
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
        bus.register('ointment', {id:'ointment',careTool:true,exclusive:true,allowSleeping:true,
            match:function (id) { return id === ointment },
            onSample:function (player,npc,drag,sample,now) { return contact(player,npc,drag,sample,now) }})
    }
    // Wishes: a wound wants tending (WOUND_OPEN: a cut or puncture not bandaged yet; WOUND_SORE: a burn or bruise).
    // Physical completion is reported immediately, even if the relationship receipt waits for lucidity.
    var wishes = global.cchatWishes
    if (wishes && !wishes.injuryCareRegistered && typeof wishes.registerStateProvider === 'function') {
        wishes.registerStateProvider('injury_care', function (npc) {
            var battle = global.restBattleDamage, state = battle && battle.getState(npc)
            var injuries = state && state.injuries || []
            var open = false, sore = false
            for (var i = 0; i < injuries.length; i++) {
                var kindOf = String(injuries[i].kind)
                if (bandageKinds.indexOf(kindOf) >= 0 && !injuries[i].bandaged) open = true
                if (kindOf === 'burn' || kindOf === 'bruise') sore = true
            }
            return {woundOpen: open, woundSore: sore}
        })
        wishes.registerNpcWish({id: 'rest:npc_bandage_wound', title: '包扎伤口', scope: 'global', npcFilter: '*',
            triggerCondition: 'WOUND_OPEN', completeActions: ['WOUND_BANDAGED'],
            reward: {metrics: {'rest:affection': 1.25, 'rest:trust': 0.6, 'rest:mood': 22}, points: 22},
            perception: '身上的伤口还在渗血，一碰就疼，真希望有信得过的人拿绷带帮忙包扎一下。'})
        wishes.registerNpcWish({id: 'rest:npc_soothe_wound', title: '敷一敷伤处', scope: 'global', npcFilter: '*',
            triggerCondition: 'WOUND_SORE', completeActions: ['WOUND_COOLED', 'WOUND_SALVED'],
            reward: {metrics: {'rest:affection': 1, 'rest:trust': 0.48, 'rest:mood': 20}, points: 18},
            perception: '身上的烫伤和淤青火辣辣的，想有人帮忙用冰冷敷一下，或者涂点药膏。'})
        wishes.injuryCareRegistered = true
    }
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (global.restInjuryCare && global.restInjuryCare.contact === contact) delete global.restInjuryCare
        if (bus) { bus.unregister('bandage'); bus.unregister('body_brush'); bus.unregister('cold_compress'); bus.unregister('ointment') }
    })
})()
