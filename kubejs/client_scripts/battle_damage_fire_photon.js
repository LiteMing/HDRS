// requires: photon
// Flames, sparks and smoke on a spreading cloth burn, driven by battle_damage.js through global.restBurnFlames.
// battle_damage.js supplies world points (position + outward normal) on the burn front each tick while it spreads;
// this file owns the look. Tune kubejs/config/battle_damage.json erosion.spread.flames (no MmdSkin rebuild).
;(function () {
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
    var cfg = {}
    try {
        var damage = JSON.parse(String(JsonIO.readString('kubejs/config/battle_damage.json')))
        cfg = damage.erosion && damage.erosion.spread && damage.erosion.spread.flames || {}
    } catch (error) {}
    function num(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : fallback }
    var lift = num(cfg.lift, 0.035), smokeEvery = Math.max(0, Math.floor(num(cfg.smokeEvery, 3)))
    var looks = {
        flame: {texture: 'minecraft:textures/particle/flame.png', rate: num(cfg.flameRate, 1.5), life: [5, 10], size: num(cfg.flameSize, 0.07),
            speed: [0.004, 0.018], gravity: -0.012, rgb: 0xffffff, bloom: true},
        spark: {texture: 'minecraft:textures/particle/glow.png', rate: num(cfg.sparkRate, 0.35), life: [8, 16], size: 0.025,
            speed: [0.02, 0.05], gravity: 0.008, rgb: 0xffb347, bloom: true},
        smoke: {texture: 'minecraft:textures/particle/big_smoke_0.png', rate: num(cfg.smokeRate, 0.4), life: [18, 30], size: num(cfg.smokeSize, 0.16),
            speed: [0.002, 0.01], gravity: -0.006, rgb: 0x2b2622, bloom: false}
    }
    var effects = Object.create(null), tint = new Tint(1, 1, 1, 1)
    function make(look) {
        var effect = new Emitter(), p = effect.config, shape = new Sphere()
        shape.setRadius(0.02)
        p.shape.setShape(shape)
        p.setSimulationSpace(Space.World)
        p.setLooping(true)
        p.setMaxParticles(48)
        p.setStartLifetime(new Random(look.life[0], look.life[1], true))
        p.setStartSpeed(new Random(look.speed[0], look.speed[1], true))
        p.setStartSize(new Size(look.size, look.size, look.size))
        p.setStartColor(new Color(-1))
        p.emission.setEmissionRate(new Constant(look.rate))
        p.physics.setEnable(true)
        p.physics.setHasCollision(false)
        p.physics.setGravity(new Constant(look.gravity))
        p.material.setMaterial(new Texture(new Resource(look.texture)))
        p.material.setDepthMask(false)
        p.renderer.setLayer(Layer.Translucent)
        p.renderer.setBloomEffect(look.bloom)
        p.renderer.getCull().setEnable(false)
        tint.set((look.rgb >> 16 & 255) / 255, (look.rgb >> 8 & 255) / 255, (look.rgb & 255) / 255, 1)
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
                place(effect, points[(row.turn + i) % points.length], name === 'smoke' ? lift * 2 : lift)
                effect.config.emission.setEmissionRate(new Constant(looks[name].rate * Math.max(0, Math.min(1, heat))))
            })
        },
        stop: stop,
        clear: function () { Object.keys(effects).forEach(stop) }
    }
})()
