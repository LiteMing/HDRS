// requires: mmdskin
;(function () {
    var Models = Java.loadClass('com.shiroha.mmdskin.api.ModelStateApi')
    var Canvas = Java.loadClass('com.shiroha.mmdskin.api.SurfaceCanvasApi')
    var Morphs = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    var UUID = Java.loadClass('java.util.UUID')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var Fluids = Java.loadClass('net.minecraft.tags.FluidTags')
    var waterType = Java.loadClass('net.minecraftforge.common.ForgeMod').WATER_TYPE.get()
    var Blocks = Java.loadClass('net.minecraftforge.registries.ForgeRegistries')
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/skin_care.json')))
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    if (global.restModelSidecars) cfg = global.restModelSidecars.merge('skin_care.json', cfg)
    var mudHeight = Number(cfg.mudHeight) || 1.0
    var tracked = Object.create(null), nextScan = 0
    var nbtKey = 'rest:surface_care'

    function isNpc(npc) {
        return npc && (typeof Living === 'function' ? npc instanceof Living : typeof npc.getPersistentData === 'function') &&
            String(npc.type) !== 'minecraft:player'
    }
    function register(npc,model) {
        var id = String(npc.uuid)
        var entry = tracked[id]
        if (entry && entry.npc === npc) return entry
        if (model === undefined) model = currentModel(npc)
        if (!model) return null
        entry = {npc:npc, marks:{}, nextMark:0, nextWash:null, lastXZ:null, lastSync:-100}
        tracked[id] = entry
        return entry
    }
    function loadSkin(entry) {
        var npc = entry.npc, raw = String(npc.getPersistentData().getString(nbtKey))
        var saved = null
        if (raw) {
            try { saved = JSON.parse(raw) }
            catch (error) { console.warn('[Skin Care] Invalid dirt record for '+npc.uuid) }
        }
        var valid = saved && (saved.version === 1 || saved.version === 2) && modelConfig(saved.model)
        var seed = valid && saved.seed
        entry.seed = typeof seed === 'number' && seed % 1 === 0 ? seed : parseInt(String(npc.uuid).slice(0,8),16) % 1024
        entry.dirt = {}
        Object.keys(entry.regions).forEach(function (zone) {
            entry.dirt[zone] = valid && saved.dirt ? Math.max(0,Math.min(1,Number(saved.dirt[zone]) || 0)) : 0
        })
    }
    function save(entry) {
        entry.npc.getPersistentData().putString(nbtKey, JSON.stringify({
            version:2, model:entry.model, seed:entry.seed, dirt:entry.dirt
        }))
    }
    function change(entry,zone,delta) {
        var old = entry.dirt[zone]
        var next = Math.round(Math.max(0,Math.min(1,old + delta))*1000000)/1000000
        entry.dirt[zone] = next
        return old !== next
    }
    function maxDirt(entry) {
        return Math.max.apply(null, Object.keys(entry.regions).map(function (zone) { return entry.dirt[zone] }))
    }
    function stateSnapshot(entry) {
        return {model:entry.model, dirt:Object.assign({},entry.dirt), maxDirt:maxDirt(entry), zones:Object.keys(entry.regions)}
    }
    function getState(npc) {
        if (!isNpc(npc)) return null
        var model = currentModel(npc)
        if (!model) return null
        var entry = register(npc, model)
        bind(entry, model, Number(npc.level.getGameTime ? npc.level.getGameTime() : npc.level.getTime()))
        if (!entry.skin) {
            var coverage = Math.max(0,Math.min(1,Number(Canvas.channelCoverage(npc,model,Canvas.CHANNEL_DIRT)) || 0))
            return {model:model,dirt:{all:coverage},maxDirt:coverage,zones:['all','feet','legs','torso','full']}
        }
        return entry.skin ? stateSnapshot(entry) : null
    }
    function setDirt(npc, zone, amount) {
        var state = getState(npc), entry = state && tracked[String(npc.uuid)]
        if (!entry || typeof zone !== 'string' || !isFinite(Number(amount))) return null
        var value = Math.max(0, Math.min(1, Number(amount)))
        if (!entry.skin) {
            var bounds = {all:[0,1],feet:[0,0.18],legs:[0.18,0.55],torso:[0.55,0.9],full:[0,1]}[zone]
            if (!bounds) return null
            Canvas.setAmbientDirt(npc,entry.model,bounds[0],bounds[1],value,entry.seed || 0)
            return {model:entry.model,dirt:{all:value},maxDirt:value,zones:['all']}
        }
        if (zone === 'all') Object.keys(entry.regions).forEach(function (key) { entry.dirt[key] = value })
        else if (Object.prototype.hasOwnProperty.call(entry.regions, zone)) entry.dirt[zone] = value
        else return null
        Canvas.setAmbientDirt(npc,entry.model,0.0,1.0,value,entry.seed)
        save(entry)
        sync(entry, Number(npc.level.getGameTime ? npc.level.getGameTime() : npc.level.getTime()))
        return stateSnapshot(entry)
    }
    function clearDirt(npc) {
        var state = getState(npc), entry = state && tracked[String(npc.uuid)]
        if (!entry) return null
        if (!entry.skin) {
            Canvas.clearChannels(npc,entry.model,Canvas.CHANNEL_DIRT | Canvas.CHANNEL_PAINT)
            return {model:entry.model,dirt:{all:0},maxDirt:0,zones:['all']}
        }
        Object.keys(entry.regions).forEach(function (zone) { entry.dirt[zone] = 0 })
        Canvas.clearChannels(npc,entry.model,Canvas.CHANNEL_DIRT | Canvas.CHANNEL_PAINT)
        save(entry)
        sync(entry, Number(npc.level.getGameTime ? npc.level.getGameTime() : npc.level.getTime()))
        return stateSnapshot(entry)
    }
    function modelConfig(model) {
        return Object.prototype.hasOwnProperty.call(cfg.models,model) ? cfg.models[model] : null
    }
    function currentModel(npc) {
        var binding = Models.getState(npc)
        return binding && String(binding.modelId()) || null
    }
    function bind(entry,model,now) {
        if (entry.model === model) return
        entry.model = model
        entry.skin = modelConfig(model)
        entry.regions = entry.skin ? Object.assign({},entry.skin.regions,entry.skin.garments) : null
        entry.nextWash = null
        entry.lastXZ = null
        entry.marks = {}
        entry.pendingSync = true
        if (entry.skin) {
            loadSkin(entry)
            save(entry)
        } else if (entry.dirt) sync(entry,now)
    }
    function sync(entry,now) {
        var npc = entry.npc
        Object.keys(entry.marks).forEach(function (slot) {
            if (entry.marks[slot].start + cfg.heatHoldTicks + cfg.heatFadeTicks <= now) delete entry.marks[slot]
        })
        var json = JSON.stringify({target:String(npc.uuid), id:npc.getId(), dimension:String(npc.level.dimension),
            model:entry.model, seed:entry.seed, dirt:entry.model ? entry.dirt : {}, marks:entry.marks, tick:now})
        var viewers = npc.level.getChunkSource().chunkMap.getPlayers(npc.chunkPosition(),false)
        for (var i = 0; i < viewers.size(); i++) viewers.get(i).sendData('rest:surface_care',{json:json})
        entry.pendingSync = false
        entry.lastSync = now
    }
    function regionAt(rest,materialName,regions,defaultMaterial) {
        var best = null, least = 1
        Object.keys(regions).forEach(function (zone) {
            var region = regions[zone], d = 0
            if (materialName !== (region.material || defaultMaterial)) return
            for (var i=0; i<3; i++) d += Math.pow((rest[i]-region.center[i])/region.radii[i],2)
            if (d <= 1 && (best === null || d < least)) { best = zone; least = d }
        })
        return best
    }
    function contact(player,npc,drag,m,tick,gesture) {
        var sponge = drag.sponge
        if ((!sponge && !gesture) || m.phase !== 'sample') return
        if (sponge && Array.isArray(m.rest) && m.rest.length === 3 && m.materialName && m.model) {
            var previousPoint = drag.prevDirtStroke
            var from = previousPoint && previousPoint.model === m.model && previousPoint.material === m.materialName ? previousPoint.rest : m.rest
            drag.prevDirtStroke = {model:m.model,material:m.materialName,rest:m.rest.slice()}
            var beforeCoverage = Number(Canvas.channelCoverage(npc,m.model,Canvas.CHANNEL_DIRT))
            // Wet dirt wipes off more easily, rain-soaked or doused.
            var water = global.restSurfaceWater, soaked = water ? Math.max(water.waterAt(npc,m.model,m.material,m.rest,tick),
                water.rainWetness(npc,tick)) : 0
            var dirtResult = Canvas.eraseMask(npc,m.model,m.materialName,Canvas.CHANNEL_DIRT,Canvas.BRUSH_SPONGE,
                from[0],from[1],from[2],m.rest[0],m.rest[1],m.rest[2],0.52,0.55 + 0.35 * Math.max(0, Math.min(1, soaked)),
                (Number(drag.id)*1664525)|0)
            var afterCoverage = dirtResult && Number(dirtResult.dirtCoverage())
            if (dirtResult && dirtResult.hitAny() && beforeCoverage >= 0.08 && afterCoverage < 0.05) {
                if (player === npc && global.cchatWishes) global.cchatWishes.reportNpcSelfClean(npc,'SPONGE_CLEAN')
                if (global.bridgeFeedingFact) global.bridgeFeedingFact({npc:String(npc.uuid),player:String(player.uuid),
                    dimension:String(npc.level.dimension),gameTick:Number(npc.level.getTime()),item:drag.item,count:0,
                    drag:drag.id,receipt:String(UUID.randomUUID()),outcome:'SPONGE_CLEAN'})
            }
            drag.dirtWasHigh = !!(dirtResult && afterCoverage >= 0.08)
            return
        }
        var prev = drag.path.wipe
        drag.path.wipe = null
        var skin = modelConfig(m.model)
        if (!skin || !isNpc(npc) || typeof m.materialName !== 'string' ||
                (!sponge && !(skin.materials ? skin.materials.indexOf(m.materialName) >= 0 : m.materialName === skin.material)) ||
                !Array.isArray(m.rest) || m.rest.length !== 3 ||
                !m.rest.every(function (n) { return typeof n === 'number' && isFinite(n) })) return
        if (currentModel(npc) !== m.model) return
        var entry = register(npc,m.model)
        bind(entry,m.model,tick)
        var zone = regionAt(m.rest,m.materialName,sponge ? entry.regions : skin.regions,skin.material)
        if (!sponge) {
            if (drag.item !== 'kubejs:massage_ball' || (gesture.outcome !== 'ITEM_TAP' && gesture.outcome !== 'MASSAGE_ROLL')) return
            if (Object.prototype.hasOwnProperty.call(skin.regions,gesture.zone) && skin.regions[gesture.zone].heatRadii)
                zone = gesture.zone
            if (!zone || !skin.regions[zone].heatRadii) return
            // Equal lifetimes make the next slot either free or the oldest live mark.
            var serial = entry.nextMark++
            Canvas.stampHeat(npc,m.model,m.materialName,m.rest[0],m.rest[1],m.rest[2],
                gesture.outcome === 'ITEM_TAP' ? 0.24 : 0.32,gesture.outcome === 'ITEM_TAP' ? .53 : .68)
            entry.marks[serial % cfg.heatSlots] = {serial:serial, zone:zone, center:m.rest.slice(), material:m.materialName,
                start:tick, amount:gesture.outcome === 'ITEM_TAP' ? .53 : .68}
            sync(entry,tick)
            return
        }
        if (!zone) return
        var continuous = prev && prev.model === m.model && prev.target === entry &&
            prev.zone === zone && prev.material === m.materialName
        if (continuous && prev.tick === tick) { drag.path.wipe = prev; return }
        drag.path.wipe = {zone:zone,model:m.model,material:m.materialName,target:entry,tick:tick,point:m.rest.slice()}
        if (!continuous || tick <= prev.tick || tick-prev.tick > 3) return
        var step = 0
        for (var i=0; i<3; i++) step += Math.pow(m.rest[i]-prev.point[i],2)
        step = Math.sqrt(step)
        var before = maxDirt(entry)
        if (step < .015 || step > 1.7 || !change(entry,zone,-step*cfg.wipeCleanPerPmxUnit)) return
        save(entry)
        entry.pendingSync = true
        if (tick-entry.lastSync >= 3) sync(entry,tick)
        if (before >= .08 && maxDirt(entry) < .08 && global.bridgeFeedingFact) {
            global.bridgeFeedingFact({npc:String(npc.uuid),player:String(player.uuid),dimension:String(npc.level.dimension),
                gameTick:Number(npc.level.getTime()),item:drag.item,itemName:drag.name,count:0,drag:drag.id,
                receipt:String(UUID.randomUUID()),outcome:'SPONGE_CLEAN',region:zone})
        }
    }
    function inBath(npc) {
        if (Number(npc.getFluidHeight(Fluids.WATER)) >= cfg.bathDepth) return true
        if (npc.isPassenger()) return false
        // A floating NPC may bob at the top of a full water block with little measured immersion.
        var pos = npc.blockPosition(), feet = Number(npc.getY())
        for (var i=0; i<2; i++,pos=pos.below()) {
            var block = npc.level.getBlockState(pos), fluid = block.getFluidState()
            if (!fluid.isSource() || !waterType.equals(fluid.getFluidType())) continue
            if (!block.getCollisionShape(npc.level,pos).isEmpty()) continue
            var height = Number(fluid.getHeight(npc.level,pos))
            if (height >= cfg.bathDepth && feet <= Number(pos.getY())+height+.18) return true
        }
        return false
    }
    function update(entry,now) {
        var npc = entry.npc
        bind(entry,currentModel(npc),now)
        if (!entry.model) return false
        if (!entry.skin) {
            var xNow = Number(npc.getX()), zNow = Number(npc.getZ()), prior = entry.lastXZ
            var moved = prior ? Math.sqrt(Math.pow(xNow-prior[0],2)+Math.pow(zNow-prior[1],2)) : 0
            entry.lastXZ = [xNow,zNow]
            if (inBath(npc)) {
                var dirtCoverage = Number(Canvas.channelCoverage(npc,entry.model,Canvas.CHANNEL_DIRT))
                if (dirtCoverage < 0.01) Canvas.clearChannels(npc,entry.model,Canvas.CHANNEL_DIRT)
                else Canvas.setAmbientDirt(npc,entry.model,0.0,1.0,Math.max(0,dirtCoverage-cfg.bathCleanPerSecond),entry.seed || 0)
            } else if (now%20 === 0 && moved >= .1 && moved < 16 && npc.onGround()) {
                var groundId = String(Blocks.BLOCKS.getKey(npc.level.getBlockState(npc.getOnPos()).getBlock()))
                var mudAmount = Object.prototype.hasOwnProperty.call(cfg.muddyGround,groundId) ? cfg.muddyGround[groundId] : 0
                var depositionProfiles = Object.keys(cfg.deposition).map(function (key) { return cfg.deposition[key] })
                var dryRate = Math.max.apply(null,depositionProfiles.map(function (profile) { return Number(profile.dry) || 0 }))
                var mudRate = Math.max.apply(null,depositionProfiles.map(function (profile) { return Number(profile.mud) || 0 }))
                Canvas.depositAmbientDirt(npc,entry.model,0.0,mudHeight,(dryRate+mudAmount*mudRate)*Math.min(1,moved),entry.seed || 0)
            }
            return true
        }
        var zones = Object.keys(entry.regions)
        var immersed = inBath(npc), changed = false, bathCleaned = false
        if (!immersed) entry.nextWash = null
        else if (entry.nextWash === null) {
            entry.nextWash = now+20*cfg.bathWarmupSeconds
            if (zones.some(function (zone) { return entry.dirt[zone] > 0 }))
                console.info('[Skin Care] bath entered npc='+npc.uuid+' at='+npc.blockPosition())
        } else if (now >= entry.nextWash) {
            entry.nextWash = now+20
            var before = maxDirt(entry)
            zones.forEach(function (zone) { if (change(entry,zone,-cfg.bathCleanPerSecond)) changed = true })
            bathCleaned = before >= .08 && maxDirt(entry) < .08
            if (changed) console.info('[Skin Care] bath npc='+npc.uuid+' dirt='+JSON.stringify(entry.dirt))
        }
        if (now%20 === 0) {
            var x = Number(npc.getX()), z = Number(npc.getZ()), last = entry.lastXZ
            var distance = last ? Math.sqrt(Math.pow(x-last[0],2) + Math.pow(z-last[1],2)) : 0
            entry.lastXZ = [x,z]
            if (!immersed && distance >= .1 && distance < 16 && npc.onGround()) {
                var ground = String(Blocks.BLOCKS.getKey(npc.level.getBlockState(npc.getOnPos()).getBlock()))
                var mud = Object.prototype.hasOwnProperty.call(cfg.muddyGround,ground) ? cfg.muddyGround[ground] : 0
                var layers = entry.skin.layers || {}, hidden = {}
                var weights = null
                Object.keys(layers).forEach(function (layer) {
                    var morphs = layers[layer].hiddenBy
                    if (!morphs) return
                    if (!weights) weights = Morphs.getMorphWeights(npc,entry.model)
                    if (!Array.isArray(morphs)) morphs = [morphs]
                    hidden[layer] = morphs.every(function (morph) {
                        return Number(weights.getOrDefault(morph,0)) >= .99
                    })
                })
                zones.forEach(function (zone) {
                    var region = entry.regions[zone], profile = cfg.deposition[region.deposition]
                    if (!profile || hidden[region.layer] || (region.coveredBy || []).some(function (layer) {
                        return !hidden[layer]
                    })) return
                    var rate = profile.dry + mud * profile.mud
                    if (change(entry,zone,rate*Math.min(1,distance))) changed = true
                })
                var depositionProfiles = Object.keys(cfg.deposition).map(function (key) { return cfg.deposition[key] })
                var dryRate = Math.max.apply(null,depositionProfiles.map(function (profile) { return Number(profile.dry) || 0 }))
                var mudRate = Math.max.apply(null,depositionProfiles.map(function (profile) { return Number(profile.mud) || 0 }))
                Canvas.depositAmbientDirt(npc,entry.model,0.0,mudHeight,
                    (dryRate+mud*mudRate)*Math.min(1,distance),entry.seed)
            }
        }
        if (changed) save(entry)
        if (immersed && changed) {
            var ambient = Number(Canvas.channelCoverage(npc,entry.model,Canvas.CHANNEL_DIRT))-cfg.bathCleanPerSecond
            if (ambient <= 0.01) Canvas.clearChannels(npc,entry.model,Canvas.CHANNEL_DIRT)
            else Canvas.setAmbientDirt(npc,entry.model,0.0,1.0,ambient,entry.seed)
        }
        if (changed || entry.pendingSync || now-entry.lastSync >= 60) sync(entry,now)
        if (global.cchatWishes && bathCleaned) global.cchatWishes.reportNpcSelfClean(npc, 'SELF_BATH_CLEAN')
        return true
    }
    global.restSkinCare = {contact:contact, getState:getState, setDirt:setDirt, clearDirt:clearDirt}
    var toolBus = global.restSurfaceToolBus
    if (toolBus) toolBus.register('skin_sponge',{id:'skin_sponge',sponge:true,match:function (id) { return id === 'minecraft:sponge' || id === 'minecraft:wet_sponge' },
        allowSleeping:true,containerRefill:false,onSample:function (player,npc,drag,sample,now) {
            return contact(player,npc,drag,sample,now,null)
        }})
    registerCommand('skin_care', buildCommand)
    EntityEvents.spawned(function (event) { if (isNpc(event.entity)) register(event.entity) })
    ServerEvents.tick(function (event) {
        var now = Number(event.server.tickCount)
        if (now%5 !== 0) return
        // A model can be assigned after spawn. Only compatible bindings enter the frequent update loop.
        if (now >= nextScan) {
            nextScan = now + 20
            var entities = event.server.getEntities()
            for (var i = 0; i < entities.size(); i++) {
                var npc = entities.get(i)
                if (isNpc(npc)) register(npc)
            }
        }
        Object.keys(tracked).forEach(function (id) {
            var entry = tracked[id]
            if (entry.npc.isRemoved() || !update(entry,now)) delete tracked[id]
        })
    })
    if (typeof CreatureChatEvents !== 'undefined' && typeof CreatureChatEvents.onScriptUnload === 'function') {
        CreatureChatEvents.onScriptUnload(function () {
            if (global.restSkinCare && global.restSkinCare.contact === contact) delete global.restSkinCare
            if (toolBus) toolBus.unregister('skin_sponge')
            if (Array.isArray(global.cchatScriptSubcommandBuilders)) global.cchatScriptSubcommandBuilders =
                global.cchatScriptSubcommandBuilders.filter(function (item) { return item && item.builder !== buildCommand })
        })
    }

    function registerCommand(name, builder) {
        if (typeof global.registerCchatScriptSubcommand === 'function') {
            global.registerCchatScriptSubcommand(name, builder)
            return
        }
        if (!global.cchatScriptSubcommandBuilders) global.cchatScriptSubcommandBuilders = []
        global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (item) {
            return item && item.name !== name
        })
        global.cchatScriptSubcommandBuilders.push({name:name, builder:builder})
    }
    function buildCommand(rootNode, C, Arguments, event) {
        var Entity = Arguments.ENTITY, Word = Java.loadClass('com.mojang.brigadier.arguments.StringArgumentType')
        var Amount = Java.loadClass('com.mojang.brigadier.arguments.DoubleArgumentType')
        var Component = Java.loadClass('net.minecraft.network.chat.Component'), range = 12
        function sourceOf(ctx) { return typeof ctx.getSource === 'function' ? ctx.getSource() : ctx.source }
        function validTarget(entity, executor) {
            return entity && entity !== executor && String(entity.type) !== 'minecraft:player' && !entity.isRemoved() && !!currentModel(entity)
        }
        function defaultTarget(executor) {
            if (!executor) return null
            var aimed = executor.rayTrace(range, false).entity
            if (validTarget(aimed, executor) && entityDistance(executor, aimed) <= range * range) return aimed
            var nearby = executor.level.getEntitiesWithin(executor.getBoundingBox().inflate(range)), closest = null, least = Infinity
            for (var i = 0; i < nearby.size(); i++) {
                var candidate = nearby.get(i)
                if (!validTarget(candidate, executor)) continue
                var distance = entityDistance(executor, candidate)
                if (distance <= range * range && distance < least) { closest = candidate; least = distance }
            }
            return closest
        }
        function entityDistance(a, b) {
            var x = Number(a.getX()) - Number(b.getX()), y = Number(a.getY()) - Number(b.getY()), z = Number(a.getZ()) - Number(b.getZ())
            return x*x + y*y + z*z
        }
        function resolve(ctx, explicit) { return explicit ? Entity.getResult(ctx, 'target') : defaultTarget(sourceOf(ctx).getEntity()) }
        function suggestZones(explicit) {
            return function (ctx, builder) {
                try {
                    var npc = resolve(ctx, explicit), state = npc && getState(npc), prefix = String(builder.getRemainingLowerCase())
                    if (state) ['all'].concat(state.zones).forEach(function (zone) {
                        if (zone.toLowerCase().indexOf(prefix) === 0) builder.suggest(zone)
                    })
                } catch (error) {}
                return builder.buildFuture()
            }
        }
        function run(action, explicit) {
            return function (ctx) {
                var source = sourceOf(ctx), npc = resolve(ctx, explicit), result = npc && action(npc, ctx)
                if (!result) { source.sendFailure(Component.literal('没有可操作的皮肤护理目标或区域')); return 0 }
                source.sendSuccess(Component.literal('[' + String(npc.getDisplayName().getString()) + '] ' + result.model +
                    ' · 脏污 ' + result.maxDirt.toFixed(3)), false)
                return 1
            }
        }
        function status(explicit) { return run(function (npc) { return getState(npc) }, explicit) }
        function clear(explicit) { return run(function (npc) { return clearDirt(npc) }, explicit) }
        function dirt(explicit) {
            return run(function (npc, ctx) { return setDirt(npc, String(Word.getString(ctx, 'zone')), Number(Amount.getDouble(ctx, 'amount'))) }, explicit)
        }
        function targetArgument() { return C.argument('target', Entity.create(event)) }
        function dirtNode(explicit) {
            return C.literal('dirt').then(C.argument('zone', Word.word()).suggests(suggestZones(explicit))
                .then(C.argument('amount', Amount.doubleArg(0)).executes(dirt(explicit))))
        }
        rootNode.then(C.literal('skin_care').requires(function (source) { return source.hasPermission(2) })
            .executes(function (ctx) {
                sourceOf(ctx).sendSuccess(Component.literal('/cchat_script skin_care status [target] · dirt <zone|all> <amount> · clear [target] · target <target> status|clear|dirt <zone|all> <amount>'), false)
                return 1
            })
            .then(C.literal('status').executes(status(false)).then(targetArgument().executes(status(true))))
            .then(dirtNode(false))
            .then(C.literal('clear').executes(clear(false)).then(targetArgument().executes(clear(true))))
            .then(C.literal('target').then(targetArgument()
                .then(C.literal('status').executes(status(true)))
                .then(C.literal('clear').executes(clear(true)))
                .then(dirtNode(true)))))
    }
})()
