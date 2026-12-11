;(function () {
    var UUID = Java.loadClass('java.util.UUID')
    var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation')
    var ForgeRegistries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries')
    // These are the active MobEffect registry entries in ReSt's Youkai's Homecoming.
    var hypnosis = new ResourceLocation('youkaishomecoming:hypnosis')
    var aphrodisiac = new ResourceLocation('youkaishomecoming:aphrodisiac')
    var beaten = new ResourceLocation('youkaishomecoming:beaten')
    var drunkEffect = new ResourceLocation('youkaishomecoming:drunk')
    var FieldOfView = Java.loadClass('com.owlmaddie.controls.look.FieldOfView')
    var Vision = Java.loadClass('com.owlmaddie.perception.observer.VisionObserver')
    // Keep the config in Rhino's own arrays so array callbacks receive JavaScript functions.
    var cfg = JSON.parse(String(JsonIO.readString('kubejs/config/lucidity.json') || '{}')) || {}

    function num(value, fallback) { var n = Number(value); return isFinite(n) ? n : fallback }
    var drunkValues = Array.isArray(cfg.drunkValues) && cfg.drunkValues.length === 6 ? cfg.drunkValues.map(Number) : [100, 90, 75, 55, 40, 20]
    var beatenValue = num(cfg.beaten, 25), hypnoValue = num(cfg.hypnotized, 15), sleepValue = num(cfg.sleep, 10)
    var lucidAt = num(cfg.lucidAt, 70), hazyAt = num(cfg.hazyAt, 30), hysteresis = Math.max(0, num(cfg.hysteresis, 5))
    var familiarFriendship = num(cfg.familiarFriendship, 2)
    var wakeCfg = cfg.wake || {}
    var wakeThreshold = Math.max(1, num(wakeCfg.threshold, 60)), wakeDecay = Math.max(0, num(wakeCfg.decayPerSecond, 1))
    var awakeTicks = Math.max(0, num(wakeCfg.awakeTicks, 2400))
    var TIERS = ['unconscious', 'hazy', 'lucid']

    // Per NPC (uuid): tier (hysteresis), wake {progress, tick}, awakeUntil (game time a scripted rest no longer counts
    // as sleep). Kept in memory only: lucidity is a live reading, never a saved metric.
    var memory = Object.create(null)
    function remember(npc) {
        var id = String(npc.uuid)
        return memory[id] || (memory[id] = {tier: 2, wake: 0, wakeTick: 0, awakeUntil: -1})
    }

    function hasEffect(npc, id) {
        var effect = ForgeRegistries.MOB_EFFECTS.getValue(id)
        return effect != null && npc.hasEffect(effect)
    }

    function drunkLevel(npc) {
        try {
            var effect = ForgeRegistries.MOB_EFFECTS.getValue(drunkEffect)
            var instance = effect != null && npc.getEffect(effect)
            if (!instance) return 0
            return Math.max(1, Math.min(5, Number(instance.getAmplifier()) + 1))
        } catch (error) { return 0 }
    }

    function isBeaten(npc) {
        return !!npc && ((typeof npc.isBeaten === 'function' && npc.isBeaten()) || hasEffect(npc, beaten))
    }

    function gameTime(npc) {
        try { return Number(npc.level.getTime()) } catch (error) { return 0 }
    }

    function inSight(npc, player) {
        if (!npc || !player || !npc.level.equals(player.level)) return 'unknown'
        if (player.isInvisible() || player.isSpectator()) return 'unseen'
        var eye = npc.getEyePosition()
        var target = player.getEyePosition()
        var dx = Number(target.x()) - Number(eye.x())
        var dz = Number(target.z()) - Number(eye.z())
        if (!isFinite(dx) || !isFinite(dz) || dx * dx + dz * dz < 1e-10) return 'unknown'
        var yaw = Number(npc.getYHeadRot()), pitch = Number(npc.pitch)
        if (!isFinite(yaw) || !isFinite(pitch)) return 'unknown'
        var horizontal = Number(FieldOfView.horizontalAngleTo(eye, yaw, target))
        var vertical = Number(FieldOfView.verticalAngleTo(eye, pitch, target))
        if (!isFinite(horizontal) || !isFinite(vertical)) return 'unknown'
        if (horizontal > Vision.HALF_FOV_HORIZONTAL || vertical > Vision.HALF_FOV_VERTICAL) return 'unseen'
        var visible = npc.hasLineOfSight(player)
        return visible === true ? 'seen' : visible === false ? 'unseen' : 'unknown'
    }

    // What the NPC's own state says: vanilla or scripted sleep, hypnosis, arousal, beaten.
    function rawState(npc, player) {
        var raw = {sleeping: false, hypnotized: false, aroused: false, beaten: false}
        if (!npc) return raw
        try {
            raw.sleeping = !!npc.isSleeping()
            raw.hypnotized = hasEffect(npc, hypnosis)
            raw.aroused = hasEffect(npc, aphrodisiac)
            var beatenCheck = global.restBodyContactBeaten
            raw.beaten = typeof beatenCheck === 'function' ? beatenCheck(npc) === true : isBeaten(npc)
            // The Reimu routine's active REST phase owns scripted sleep.
            var routine = global.reimuRoutine
            if (!raw.sleeping && routine && typeof routine.getStatus === 'function') {
                var status = routine.getStatus(npc)
                raw.scriptedSleep = !!status && status.phase === 'resting'
                raw.sleeping = raw.scriptedSleep
            }
            var provider = global.bodyContactStateOverride
            if (typeof provider === 'function') {
                var custom = provider(npc, player)
                if (custom) {
                    if (!raw.sleeping && custom.sleeping === true) raw.scriptedSleep = raw.sleeping = true
                    raw.hypnotized = raw.hypnotized || custom.hypnotized === true
                    raw.aroused = raw.aroused || custom.aroused === true
                }
            }
        } catch (error) {
            // Unavailable poses or callbacks read as awake; the tier below then follows the effects alone.
        }
        return raw
    }

    // Wake progress fades while nobody keeps waking her.
    function wakeProgress(entry, now) {
        if (entry.wake > 0 && wakeDecay > 0 && now > entry.wakeTick) {
            entry.wake = Math.max(0, entry.wake - wakeDecay * (now - entry.wakeTick) / 20)
            entry.wakeTick = now
        }
        return entry.wake
    }

    function tierOf(value, previous) {
        var lucid = previous === 2 && hysteresis ? value > lucidAt - hysteresis : value >= lucidAt + hysteresis
        var hazy = previous >= 1 && hysteresis ? value > hazyAt - hysteresis : value >= hazyAt + hysteresis
        return lucid ? 2 : hazy ? 1 : 0
    }

    function friendship(npc, player) {
        try { return Number(CreatureChatEvents.getFriendshipLevel(String(npc.uuid), String(player.uuid))) } catch (error) { return 0 }
    }

    // How aware the NPC is now: {value 0-100, tier, sources [{id, value}], drunkLevel, canConsent, perceives,
    // identifies, wakeable (sleep is what holds her below lucid), raw}. Lowest source wins.
    function lucidity(npc, player, raw) {
        var result = {value: 100, tier: 'lucid', sources: [], drunkLevel: 0, canConsent: true, perceives: true,
            identifies: true, wakeable: false, sleeping: false}
        if (!npc) return result
        raw = raw || rawState(npc, player)
        var entry = remember(npc), now = gameTime(npc)
        entry.npc = npc
        var drunk = drunkLevel(npc)
        result.drunkLevel = drunk
        if (drunk > 0) result.sources.push({id: 'drunk', value: drunkValues[drunk]})
        if (raw.beaten) result.sources.push({id: 'beaten', value: beatenValue})
        if (raw.hypnotized) result.sources.push({id: 'hypnotized', value: hypnoValue})
        var asleep = raw.sleeping && !(raw.scriptedSleep && now < entry.awakeUntil)
        if (asleep) {
            result.sleeping = true
            result.sources.push({id: 'sleep', value: Math.round(Math.min(lucidAt - 1, sleepValue + wakeProgress(entry, now)))})
        } else entry.wake = 0
        result.sources.forEach(function (source) { result.value = Math.min(result.value, source.value) })
        result.value = Math.round(Math.max(0, Math.min(100, result.value)))
        entry.tier = tierOf(result.value, entry.tier)
        // A sleeper cannot consent even if wake progress is near the lucid boundary.
        if (asleep) entry.tier = Math.min(1, entry.tier)
        result.tier = TIERS[entry.tier]
        result.wakeable = asleep && !raw.beaten && !raw.hypnotized
        result.canConsent = result.tier === 'lucid'
        result.perceives = result.tier !== 'unconscious'
        result.identifies = result.tier === 'lucid' || (result.tier === 'hazy' && !!player && friendship(npc, player) >= familiarFriendship)
        if (result.tier !== 'lucid' || drunk > 0) entry.watched = true
        return result
    }

    // Gentle contact while asleep: progress towards waking; at the threshold she wakes (vanilla sleep stops, a scripted
    // rest no longer counts as sleep for awakeTicks). Returns true when she woke.
    function wakeBy(npc, amount) {
        if (!npc) return false
        var entry = remember(npc), now = gameTime(npc)
        wakeProgress(entry, now)
        entry.wake = Math.max(0, entry.wake + Math.max(0, Number(amount) || 0))
        entry.wakeTick = now
        if (entry.wake < wakeThreshold) return false
        return wakeNow(npc)
    }
    function wakeNow(npc) {
        var entry = remember(npc)
        entry.wake = 0
        entry.awakeUntil = gameTime(npc) + awakeTicks
        try { if (npc.isSleeping()) npc.stopSleeping() } catch (error) { /* a scripted rest pose ends on its own */ }
        var routine = global.reimuRoutine
        if (routine && typeof routine.getStatus === 'function' && typeof routine.suspendForDirector === 'function') {
            try {
                var status = routine.getStatus(npc)
                if (status && status.phase === 'resting') routine.suspendForDirector(npc, 'rest:lucidity')
            } catch (error) { console.warn('[Lucidity] could not release scripted rest: ' + error) }
        }
        return true
    }

    function readState(npc, player) {
        var state = {sleeping: false, hypnotized: false, aroused: false, beaten: false, impaired: false,
            visibility: 'unknown', lucidity: null}
        if (!npc) return state
        try {
            var raw = rawState(npc, player), luc = lucidity(npc, player, raw)
            state.lucidity = luc
            // The old flags follow lucidity: a woken NPC still in a rest phase is not sleeping.
            state.sleeping = luc.sleeping
            state.hypnotized = raw.hypnotized
            state.aroused = raw.aroused
            state.beaten = raw.beaten
            state.drunk = luc.drunkLevel
            state.impaired = luc.tier !== 'lucid'
            state.visibility = !luc.perceives || luc.sleeping || raw.hypnotized ? 'unseen'
                : luc.identifies ? inSight(npc, player) : 'unseen'
        } catch (error) {
            // Unavailable poses or callbacks cannot identify the player.
        }
        return state
    }

    // Prefix for what an impaired NPC half-perceived (urge observations and perception facts).
    function stateText(state) {
        if (!state) return ''
        if (state.sleeping) return '睡梦中隐约感觉到，'
        if (state.hypnotized) return '催眠中隐约感觉到，'
        if (state.lucidity && state.lucidity.tier === 'hazy' && state.drunk > 0) return '醉意朦胧中感觉到，'
        if (state.lucidity && state.lucidity.tier === 'lucid' && state.drunk > 0) return '微醺中轻快地感觉到，'
        if (state.impaired) return '意识模糊中隐约感觉到，'
        return ''
    }

    function tactilePolicy(npcId, playerId) {
        var server = Utils.server
        var player = server && server.getPlayerList().getPlayer(UUID.fromString(playerId))
        var npc = player && player.level.getEntity(UUID.fromString(npcId))
        var state = readState(npc, player)
        var impaired = state.impaired === true
        return {identifyPlayer: state.visibility === 'seen', urgeScale: impaired ? 0.1 : 1,
            sleeping: state.sleeping, hypnotized: state.hypnotized, impaired: impaired,
            tier: state.lucidity ? state.lucidity.tier : 'lucid', stateText: stateText(state)}
    }

    var api = {lucidity: lucidity, wakeBy: wakeBy, wakeNow: wakeNow, drunkLevel: drunkLevel, stateText: stateText,
        memory: function () { return memory }, config: cfg}
    global.restBodyContactBeaten = isBeaten
    global.bodyContactState = readState
    global.cchatPmxTouchPolicy = tactilePolicy
    global.restLucidityCore = api
    // The public reading (A's care scripts and the display ask this): see lucidity() above.
    var reading = function (npc, player) { return lucidity(npc, player) }
    global.restLucidity = reading
    CreatureChatEvents.onScriptUnload(function () {
        if (global.restBodyContactBeaten === isBeaten) delete global.restBodyContactBeaten
        if (global.bodyContactState === readState) delete global.bodyContactState
        if (global.cchatPmxTouchPolicy === tactilePolicy) delete global.cchatPmxTouchPolicy
        if (global.restLucidityCore === api) delete global.restLucidityCore
        if (global.restLucidity === reading) delete global.restLucidity
    })
})()
