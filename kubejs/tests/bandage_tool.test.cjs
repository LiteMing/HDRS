const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const {read} = require('./pack_files.cjs');
const config = JSON.parse(read('config/battle_damage.json'));
const surface = JSON.parse(read('config/battle_damage_surface.json'));
const model = '博麗霊夢r18·衣装迁移';
const skinMaterial = config.models[model].skinMaterials[0];

function setup({preview = true, guide = false, states = {}} = {}) {
    const previews = [], cleared = [], tools = Object.create(null), guides = [], overlays = [];
    let shift = false;
    const held = {damage: 0, getMaxDamage: () => config.wounds.bandage.durability, getDamageValue() { return this.damage; }};
    const mc = {player: {mainHandItem: held}};
    const global = {restSurfaceToolBusClient: {register: (id, tool) => { tools[id] = tool; }},
        restBattleDamageClient: {getState: entity => states[entity.uuid] ? JSON.parse(JSON.stringify(states[entity.uuid])) : null}};
    const classes = {
        SurfaceDecalPreviewApi: {set: (npc, m, json) => { previews.push({npc, model: m, decals: JSON.parse(json)}); return 1; },
            clear: (npc, m) => cleared.push({npc, model: m})},
        SurfaceCutoutGuideApi: {
            setSurfaceGuide: (npc, m, cutouts, materials, channels, styles, seeds, activeKey, activeMaterials, active) => {
                guides.push({npc, model: m, cutouts, materials, channels, styles, seeds: [...seeds], activeKey, activeMaterials, active: [...active]});
                return true;
            },
            clear: () => guides.push(null),
            drawOverlay: () => overlays.push(1)},
        NearbyMmdEntities: {resolveModelName: () => model},
        Screen: {hasShiftDown: () => shift},
        Minecraft: {getInstance: () => mc}
    };
    const ctx = vm.createContext({global, Math, JSON, Object, Array, Number, String,
        JsonIO: {readString: file => read(file.replace(/^kubejs\//, ''))},
        Java: {loadClass(name) {
            const simple = name.split('.').pop();
            if (simple === 'SurfaceDecalPreviewApi' && !preview) throw Error('absent');
            if (simple === 'SurfaceCutoutGuideApi' && !guide) throw Error('absent');
            return classes[simple];
        }}});
    vm.runInContext(read('startup_scripts/skin_paths.js'), ctx);
    vm.runInContext(read('client_scripts/bandage_tool.js'), ctx);
    const sent = [];
    const context = sample => ({sample, command: (phase, data) => sent.push({phase, ...data})});
    return {tool: tools.bandage, previews, cleared, sent, context, held, global, guides, overlays, setShift: v => { shift = v; }};
}

const npc = {uuid: 'npc'};
function skinSample(index) {
    const s = surface.models[model].skin;
    return {target: 'npc', model, materialName: skinMaterial, rest: s.slice(index * 7, index * 7 + 3), world: [0, 0, 0]};
}

test('the bandage tool marks a start on the first pressed frame and previews the wrap the server would lay', () => {
    const f = setup(), session = {pressId: 1};
    assert.equal(f.tool.match('kubejs:bandage'), true);
    assert.match(f.tool.hint(session), /左键在皮肤上选择起点/);
    const from = skinSample(0);
    f.tool.onFrame(null, session, npc, null, f.context(from));
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(1)));
    assert.deepEqual(f.sent.map(m => m.wrap), ['start'], 'one start per press');
    assert.deepEqual([...f.sent[0].rest], from.rest);
    // Hovering a far skin point shows the band along the skin, on every wound material.
    const g = f.global.restSkinPath.graph(surface.models[model].skin);
    const field = f.global.restSkinPath.field(g, 0);
    const far = field.dist.reduce((best, d, i) => isFinite(d) && d < 4 && d > field.dist[best] ? i : best, 0);
    const to = skinSample(far);
    f.tool.onHover(session, npc, to);
    assert.equal(f.previews.length, 1);
    const shown = f.previews[0];
    assert.equal(shown.model, model);
    assert.deepEqual(shown.decals.map(d => d.material).sort(), [...config.models[model].woundMaterials].sort());
    const band = f.global.restSkinPath.trace(g, field, from.rest, to.rest, config.wounds.bandage.maxLength);
    assert.deepEqual(shown.decals[0].points, [...band.points], 'the same path the server traces');
    assert.equal(shown.decals[0].style, 6);
    assert.equal(shown.decals[0].opacity, config.wounds.bandage.previewOpacity);
    assert.equal(shown.decals[0].texture, config.wounds.bandage.texture);
    assert.equal(shown.decals[0].fillGaps, config.wounds.bandage.fillGaps, 'the preview fills gaps like the laid wraps');
    assert.match(f.tool.hint(session), /再次左键选择终点 · 长 .* · 右键取消起点/);
    // Cursor jitter does not retrace.
    f.tool.onHover(session, npc, {...to, rest: to.rest.map(v => v + 0.01)});
    assert.equal(f.previews.length, 1);
    // Right click drops the start; the next press picks a new one.
    f.tool.onUse(session, npc, to, f.context());
    assert.equal(f.sent.at(-1).wrap, 'cancel');
    assert.match(f.tool.hint(session), /左键在皮肤上选择起点/);
    session.pressId = 2;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(far)));
    assert.deepEqual(f.sent.map(m => m.wrap), ['start', 'cancel', 'start']);
    assert.ok(f.cleared.length >= 1, 'the old preview goes');
});

test('a second left click ends the wrap, Shift + right click takes one off, and a roll running low shortens the preview', () => {
    const f = setup(), session = {pressId: 1};
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(0)));
    const g = f.global.restSkinPath.graph(surface.models[model].skin), field = f.global.restSkinPath.field(g, 0);
    const far = field.dist.reduce((best, d, i) => isFinite(d) && d < 6 && d > field.dist[best] ? i : best, 0);
    f.held.damage = config.wounds.bandage.durability - config.wounds.bandage.perUnit; // one unit left
    f.tool.onHover(session, npc, skinSample(far));
    const points = f.previews.at(-1).decals[0].points;
    let length = 0;
    for (let i = 3; i < points.length; i += 3) length += Math.hypot(points[i] - points[i - 3], points[i + 1] - points[i - 2], points[i + 2] - points[i - 1]);
    assert.ok(length <= 1 + 1e-6, 'cut where the roll runs out: ' + length);
    session.pressId = 2;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(far)));
    assert.equal(f.sent.at(-1).wrap, 'end');
    assert.deepEqual([...f.sent.at(-1).rest], skinSample(far).rest);
    assert.match(f.tool.hint(session), /选择起点/, 'a laid wrap needs a new start');
    // Held over several frames, one press ends once.
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(far)));
    assert.equal(f.sent.filter(m => m.wrap === 'end').length, 1);
    f.setShift(true);
    assert.equal(f.tool.onUse(session, npc, skinSample(5), f.context()), true, 'the item does not use itself');
    assert.equal(f.sent.at(-1).wrap, 'remove');
});

test('a start off the skin is refused locally, and without the preview API the tool still works', () => {
    const f = setup({preview: false}), session = {pressId: 1};
    f.tool.onFrame(null, session, npc, null, f.context({...skinSample(0), materialName: 'coat'}));
    assert.equal(f.sent[0].wrap, 'start', 'the server still reports why');
    assert.match(f.tool.hint(session), /起点要选在皮肤上/);
    session.pressId = 2;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(0)));
    f.tool.onHover(session, npc, skinSample(40));
    assert.equal(f.previews.length, 0);
    session.pressId = 3;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(40)));
    assert.equal(f.sent.at(-1).wrap, 'end');
    f.tool.onRelease();
    assert.match(f.tool.hint(session), /左键在皮肤上选择起点/);
});

test('held, the roll outlines the wounds no wrap covers on the decals battle_damage draws for them', () => {
    const at = skinSample(0).rest, far = skinSample(40).rest;
    const injuries = [
        {id: 'w3', kind: 'cut', center: at, radii: [0.1, 0.1, 0.1], bandaged: false},
        {id: 'w5', kind: 'puncture', center: far, radii: [0.05, 0.05, 0.05], bandaged: false},
        {id: 'w7', kind: 'bruise', center: far, radii: [0.2, 0.2, 0.2], bandaged: true}
    ];
    const states = {npc: {model, injuries}};
    const f = setup({guide: true, states}), session = {pressId: 1};
    // On the first wound: every open wound is selected by its decal seed (id serial * 13), that one active.
    f.tool.onHover(session, npc, skinSample(0));
    let g = f.guides.at(-1);
    assert.equal(g.npc, npc);
    assert.equal(g.model, model);
    assert.equal(g.styles, (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4), 'wound styles only, never strips (6)');
    assert.deepEqual(g.seeds, [39, 65], 'the bandaged wound is not outlined');
    assert.deepEqual(g.active, [39]);
    assert.equal(g.cutouts, null);
    assert.equal(g.channels, 0);
    assert.match(f.tool.hint(session), /蓝框为未包扎的伤口（2 处）/);
    f.tool.draw({});
    assert.equal(f.overlays.length, 1);
    // Off the actor the outline stays, with nothing active.
    f.tool.onHover(session, null, null);
    g = f.guides.at(-1);
    assert.deepEqual(g.seeds, [39, 65]);
    assert.deepEqual(g.active, []);
    // Once the wounds are wrapped the outline goes.
    injuries.forEach(injury => { injury.bandaged = true; });
    f.tool.onHover(session, npc, skinSample(0));
    assert.equal(f.guides.at(-1), null);
    assert.doesNotMatch(f.tool.hint(session), /蓝框/);
    f.tool.draw({});
    assert.equal(f.overlays.length, 1, 'nothing to draw without a guide');
    injuries[0].bandaged = false;
    f.tool.onHover(session, npc, skinSample(40));
    assert.deepEqual(f.guides.at(-1).seeds, [39]);
    assert.deepEqual(f.guides.at(-1).active, []);
    // Letting go of the roll clears it.
    f.tool.onRelease();
    assert.equal(f.guides.at(-1), null);
    f.tool.onHover(session, npc, skinSample(0));
    f.tool.onClear();
    assert.equal(f.guides.at(-1), null);
});

test('the wound seeds match what battle_damage.js submits for the wound decals', () => {
    const server = read('server_scripts/cchat/actions/battle_damage.js');
    assert.match(server, /seed:\(Number\(injury\.id\.slice\(1\)\)\*13\)\|0/);
    const client = read('client_scripts/bandage_tool.js');
    assert.match(client, /Number\(String\(injury\.id\)\.slice\(1\)\) \* 13\) \| 0/);
});

test('without the MmdSkin surface guide the roll works and shows no outline', () => {
    const states = {npc: {model, injuries: [{id: 'w1', kind: 'cut', center: skinSample(0).rest, radii: [0.1, 0.1, 0.1], bandaged: false}]}};
    const f = setup({guide: false, states}), session = {pressId: 1};
    f.tool.onHover(session, npc, skinSample(0));
    f.tool.draw({});
    assert.equal(f.guides.length, 0);
    assert.equal(f.overlays.length, 0);
    assert.doesNotMatch(f.tool.hint(session), /蓝框/);
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(0)));
    assert.equal(f.sent[0].wrap, 'start');
});
