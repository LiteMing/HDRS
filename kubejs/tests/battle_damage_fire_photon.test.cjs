// Flames on a spreading burn: battle_damage_fire_photon.js turns front points into Photon emitters.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'kubejs/client_scripts/battle_damage_fire_photon.js'), 'utf8');
const config = fs.readFileSync(path.join(root, 'kubejs/config/battle_damage.json'), 'utf8');

function load() {
    const added = [], level = {name: 'overworld'};
    class Fn { constructor(...args) { this.args = args; } }
    class Emitter {
        constructor() {
            const setter = () => { const o = {}; return new Proxy(o, {get: (target, name) => name in target ? target[name] : (...args) => { target['_' + String(name)] = args; }}); };
            this.config = new Proxy({}, {get: (t, name) => {
                if (!(name in t)) t[name] = ['shape', 'emission', 'physics', 'material', 'renderer'].includes(name) ? setter() : (...args) => { t['set:' + name] = args; };
                return t[name];
            }});
            this.config.renderer.getCull = () => ({setEnable() {}});
            this.positions = [];
            this.removed = false;
        }
        transform() { return {position: v => this.positions.push(v)}; }
        setRGBAColor() {}
        setLevel(l) { this.level = l; }
        remove() { this.removed = true; }
    }
    const classes = {
        ParticleEmitter: Emitter, 'ParticleConfig$Space': {World: 'world', Local: 'local'}, Constant: Fn, RandomConstant: Fn,
        NumberFunction3: Fn, Color: Fn, Sphere: class { setRadius() {} }, TextureMaterial: Fn,
        'RendererSetting$Layer': {Translucent: 'translucent'}, ResourceLocation: Fn,
        Vector3f: class { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } },
        Vector4f: class { set() {} },
        Minecraft: {getInstance: () => ({level, particleEngine: {add: e => added.push(e)}})}
    };
    const global = {};
    vm.runInNewContext(source, {
        global, console, Math, JSON, Object, isFinite,
        Java: {loadClass: name => { const short = name.split('.').pop(); assert.ok(classes[short], name); return classes[short]; }},
        JsonIO: {readString: () => config}
    });
    return {api: global.restBurnFlames, added};
}

test('front points move a flame, spark and smoke emitter per burn, scaled by heat, and stop removes them', () => {
    const {api, added} = load();
    const points = [[1, 2, 3, 0, 0, 1], [4, 5, 6, 0, 1, 0]];
    api.update('npc/h1', points, 1);
    assert.equal(added.length, 3, 'flame, spark and smoke');
    for (const e of added) assert.equal(e.positions.length, 1);
    const flame = added[0].positions[0];
    assert.ok(points.some(q => Math.hypot(flame.x - q[0] - q[3] * .035, flame.y - q[1] - q[4] * .035, flame.z - q[2] - q[5] * .035) < 1e-6),
        'on a front point, lifted off the cloth along its normal');
    api.update('npc/h1', points, 0.5);
    assert.equal(added.length, 3, 'emitters are reused');
    assert.ok(added[0].positions.length === 2 && added[0].positions[1].x !== added[0].positions[0].x, 'they hop along the front');
    api.update('npc/h2', points, 1);
    assert.equal(added.length, 6, 'each burn has its own');
    api.stop('npc/h1');
    assert.ok(added.slice(0, 3).every(e => e.removed));
    assert.ok(added.slice(3).every(e => !e.removed));
    api.clear();
    assert.ok(added.every(e => e.removed));
    api.update('npc/h3', [], 1);
    assert.equal(added.length, 6, 'no points, no emitters');
});
