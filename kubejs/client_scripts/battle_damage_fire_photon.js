// requires: photon
// Flames, embers and smoke on a spreading cloth burn, driven by battle_damage.js through global.restBurnFlames.
// battle_damage.js supplies world points (position + outward normal) on the burn front each tick while it spreads;
// this file owns the look: small particles with 128 px flipbook frames (kubejs/assets/rest/textures/particle,
// made by tools/build_burn_fx_textures.py), additive flames and embers with bloom, soft alpha-blended smoke, and
// turbulence. Tune kubejs/config/battle_damage.json erosion.spread.flames (no MmdSkin rebuild).
;(function () {
    // ApricityUI can replace the console with one lacking info/warn; a log line must never throw in a render event.
    function log(level, message) {
        try {
            var c = console
            if (c && typeof c[level] === 'function') c[level](message)
            else if (c && typeof c.log === 'function') c.log(message)
        } catch (ignored) {}
    }
    var Emitter = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.particle.ParticleEmitter')
    var Space = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.particle.ParticleConfig$Space')
    var Constant = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.number.Constant')
    var Random = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.number.RandomConstant')
    var Size = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.number.NumberFunction3')
    var Color = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.number.color.Color')
    var Sphere = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.shape.Sphere')
    var Texture = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.material.TextureMaterial')
    var Layer = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.RendererSetting$Layer')
    var Resource = Java.loadClass('net.minecraft.resources.ResourceLocation')
    var Vec = Java.loadClass('org.joml.Vector3f')
    var Tint = Java.loadClass('org.joml.Vector4f')
    var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance()
    // Optional parts of the look: each falls back on its own if this Photon build lacks it.
    function optional(name) { try { return Java.loadClass(name) } catch (missing) { return null } }
    var Curve = optional('com.lowdragmc.photon.client.gameobject.emitter.data.number.curve.Curve')
    var Bezier = optional('com.lowdragmc.photon.client.gameobject.emitter.data.number.curve.ECBCurves')
    var Range = optional('com.lowdragmc.lowdraglib.utils.Range')
    var Sheet = optional('com.lowdragmc.photon.client.gameobject.emitter.data.UVAnimationSetting$Animation')
    var Src = optional('com.mojang.blaze3d.platform.GlStateManager$SourceFactor')
    var Dst = optional('com.mojang.blaze3d.platform.GlStateManager$DestFactor')
    var cfg = {}
    try {
        var damage = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
        cfg = damage.erosion && damage.erosion.spread && damage.erosion.spread.flames || {}
    } catch (error) {}
    function num(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : fallback }
    var lift = num(cfg.lift, 0.02), smokeEvery = Math.max(0, Math.floor(num(cfg.smokeEvery, 2)))
    var TILES = 6
    var looks = {
        flame: {texture: 'rest:textures/particle/burn_flame.png', tiles: TILES, additive: true, bloom: true,
            rate: num(cfg.flameRate, 2), life: [7, 12], size: num(cfg.flameSize, 0.055),
            speed: [0.002, 0.008], gravity: -0.006, argb: -1, turbulence: 0.012},
        ember: {texture: 'rest:textures/particle/burn_ember.png', tiles: 0, additive: true, bloom: true,
            rate: num(cfg.sparkRate, 0.5), life: [10, 22], size: num(cfg.sparkSize, 0.016),
            speed: [0.012, 0.035], gravity: -0.0025, argb: 0xffffc070 | 0, turbulence: 0.03},
        smoke: {texture: 'rest:textures/particle/burn_smoke.png', tiles: TILES, additive: false, bloom: false,
            rate: num(cfg.smokeRate, 0.35), life: [26, 40], size: num(cfg.smokeSize, 0.2),
            speed: [0.001, 0.005], gravity: -0.003, argb: num(cfg.smokeArgb, 0xb0332c28) | 0, turbulence: 0.02}
    }
    var effects = Object.create(null), tint = new Tint(1, 1, 1, 1), styled = {uv: true, blend: true, noise: true}
    // Frame index 0 .. tiles² over each particle's life (Photon reads frameOverTime in frames).
    function frames(count) {
        var c = new Curve(0, count, 0, count, 0, 'lifetime', 'frame')
        c.setCurves(new Bezier(0, 0, 0.33, 0.33, 0.66, 0.66, 1, 1))
        c.setLower(0)
        c.setUpper(count - 0.01)
        return c
    }
    function style(p, look) {
        if (look.tiles && styled.uv && Curve && Bezier && Range && Sheet) {
            try {
                p.uvAnimation.setEnable(true)
                p.uvAnimation.setTiles(new Range(look.tiles, look.tiles))
                p.uvAnimation.setAnimation(Sheet.WholeSheet)
                p.uvAnimation.setFrameOverTime(frames(look.tiles * look.tiles))
                p.uvAnimation.setCycle(1)
            } catch (error) { styled.uv = false; log('warn','[burn flames] flipbook unavailable: ' + error) }
        }
        if (styled.blend && Src && Dst) {
            try {
                var blend = p.material.getBlendMode()
                blend.setEnableBlend(true)
                blend.setSrcColorFactor(Src.SRC_ALPHA)
                blend.setDstColorFactor(look.additive ? Dst.ONE : Dst.ONE_MINUS_SRC_ALPHA)
            } catch (error) { styled.blend = false; log('warn','[burn flames] blend mode unavailable: ' + error) }
        }
        if (look.turbulence > 0 && styled.noise) {
            try {
                p.noise.setEnable(true)
                p.noise.setFrequency(1.6)
                p.noise.setPosition(new Size(look.turbulence, look.turbulence * 0.6, look.turbulence))
            } catch (error) { styled.noise = false }
        }
    }
    function make(look) {
        var effect = new Emitter(), p = effect.config, shape = new Sphere()
        shape.setRadius(0.012)
        p.shape.setShape(shape)
        p.setSimulationSpace(Space.World)
        p.setLooping(true)
        p.setMaxParticles(64)
        p.setStartLifetime(new Random(look.life[0], look.life[1], true))
        p.setStartSpeed(new Random(look.speed[0], look.speed[1], true))
        p.setStartSize(new Size(look.size, look.size, look.size))
        p.setStartColor(new Color(look.argb))
        p.emission.setEmissionRate(new Constant(look.rate))
        p.physics.setEnable(true)
        p.physics.setHasCollision(false)
        p.physics.setGravity(new Constant(look.gravity))
        var material = new Texture(new Resource(look.texture))
        try { material.discardThreshold = 0 } catch (error) {}
        p.material.setMaterial(material)
        p.material.setDepthMask(false)
        p.renderer.setLayer(Layer.Translucent)
        p.renderer.setBloomEffect(look.bloom)
        p.renderer.getCull().setEnable(false)
        style(p, look)
        tint.set(1, 1, 1, 1)
        effect.setRGBAColor(tint)
        effect.setLevel(mc.level)
        mc.particleEngine.add(effect)
        return effect
    }
    function stop(key) {
        var row = effects[key]
        if (!row) return
        Object.keys(row.emitters).forEach(function (name) { try { row.emitters[name].remove(false) } catch (error) {} })
        delete effects[key]
    }
    function place(effect, point, out) {
        effect.transform().position(new Vec(point[0] + point[3] * out, point[1] + point[4] * out, point[2] + point[5] * out))
    }
    global.restBurnFlames = {
        // points: [[x, y, z, nx, ny, nz], ...] on the front this tick; heat 0..1 thins the flames while it cools.
        update: function (key, points, heat) {
            if (!mc.level || !points || !points.length) return
            var row = effects[key]
            if (row && row.level !== mc.level) { stop(key); row = null }
            if (!row) row = effects[key] = {level: mc.level, emitters: {}, turn: 0}
            row.turn++
            Object.keys(looks).forEach(function (name, i) {
                if (name === 'smoke' && smokeEvery > 0 && row.turn % smokeEvery !== 0 && row.emitters.smoke) return
                var effect = row.emitters[name] || (row.emitters[name] = make(looks[name]))
                // Each emitter hops to a different front point, so flames run along the edge.
                place(effect, points[(row.turn + i) % points.length], name === 'smoke' ? lift * 3 : lift)
                effect.config.emission.setEmissionRate(new Constant(looks[name].rate * Math.max(0, Math.min(1, heat))))
            })
        },
        stop: stop,
        clear: function () { Object.keys(effects).forEach(stop) }
    }
})()
