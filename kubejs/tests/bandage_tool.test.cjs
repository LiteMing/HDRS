const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const {read} = require('./pack_files.cjs');
const config = JSON.parse(read('config/battle_damage.json'));
const surface = JSON.parse(read('config/battle_damage_surface.json'));
const model = '博麗霊夢r18-私模';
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
    return {tool: tools.bandage, cold: tools.cold_compress, salve: tools.ointment, mc, previews, cleared, sent, context, held, global, guides, overlays, setShift: v => { shift = v; }};
}

const npc = {uuid: 'npc'};
function skinSample(index) {
    const s = surface.models[model].skin;
    return {target: 'npc', model, materialName: skinMaterial, rest: s.slice(index * 7, index * 7 + 3), world: [0, 0, 0]};
}

test('bandage preview follows a configured cloth wound surface without crossing onto nearby skin', () => {
    const f = setup(), [model] = Object.keys(config.models), material = 'その他';
    const samples = surface.models[model].parts.sarashi, paths = f.global.restSkinPath;
    const g = paths.graph(samples), field = paths.field(g, 0);
    const second = field.dist.findIndex(d => d > 0.6 && d < 2);
    assert.ok(second > 0, 'chest-wrap samples have a connected path');
    const sample = index => ({...skinSample(0), model, materialName: material, rest: samples.slice(index * 7, index * 7 + 3)});
    const first = {pressId: 1}, next = {pressId: 2};
    f.tool.onFrame(null, first, npc, null, f.context(sample(0)));
    f.tool.onHover({}, npc, sample(second));
    assert.ok(f.previews.at(-1).decals.length);
    assert.ok(f.previews.at(-1).decals.every(d => d.material === material));
    f.tool.onFrame(null, next, npc, null, f.context({...sample(second), materialName: config.models[model].skinMaterials[0]}));
    assert.match(f.tool.hint(next), /连接点 1/);
    f.tool.onFrame(null, {pressId: 3}, npc, null, f.context(sample(second)));
    assert.match(f.tool.hint(next), /连接点 2/);
});

// Skin samples of one island at growing distances along the skin from sample 0, for chains of points.
function along(f, ...distances) {
    const g = f.global.restSkinPath.graph(surface.models[model].skin), field = f.global.restSkinPath.field(g, 0);
    return distances.map(want => field.dist.reduce((best, d, i) => isFinite(d) && Math.abs(d - want) < Math.abs(field.dist[best] - want) ? i : best, 0));
}

test('left clicks add connection points along the skin, the chain and the segment to the cursor are previewed, right click lays it', () => {
    const f = setup(), session = {pressId: 1};
    assert.equal(f.tool.match('kubejs:bandage'), true);
    assert.match(f.tool.hint(session), /左键在皮肤上选连接点 · 按住左键拖动连续缠/);
    const [a, b, c] = along(f, 0, 1.5, 3);
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(a)));
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(a)));
    assert.deepEqual(f.sent.map(m => m.wrap), ['node'], 'one point per click');
    f.tool.onPressEnd(session, f.context());
    assert.deepEqual(f.sent.map(m => m.wrap), ['node'], 'a click does not lay anything');
    // Hovering shows the segment from the last point to the cursor, on every wound material.
    f.tool.onHover(session, npc, skinSample(b));
    const live = f.previews.at(-1);
    assert.equal(live.model, model);
    assert.deepEqual([...new Set(live.decals.map(d => d.material))].sort(), [...config.models[model].woundMaterials].sort());
    assert.ok(live.decals.every(d => d.points.length <= 96), 'dense corridors fit the renderer in consecutive strips');
    assert.equal(live.decals[0].style, 6);
    assert.ok(live.decals[0].opacity < config.wounds.bandage.previewOpacity, 'the cursor segment is fainter');
    assert.equal(live.decals[0].fillGaps, config.wounds.bandage.fillGaps);
    // Cursor jitter does not retrace.
    f.tool.onHover(session, npc, {...skinSample(b), rest: skinSample(b).rest.map(v => v + 0.01)});
    assert.equal(f.previews.length, 1);
    session.pressId = 2;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(b)));
    session.pressId = 3;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(c)));
    assert.deepEqual(f.sent.map(m => m.wrap), ['node', 'node', 'node']);
    assert.match(f.tool.hint(session), /连接点 3 · 长 .* · 左键加点 · 右键确认 · Shift\+右键收回上一段/);
    // The placed chain is previewed as the bands the server lays (chainBands of the traced segments).
    f.tool.onHover(session, null, null);
    const paths = f.global.restSkinPath, g = paths.graph(surface.models[model].skin, surface.models[model].wrapMeshes);
    const seg1 = paths.trace(g, paths.field(g, paths.nearest(g, skinSample(a).rest).index), skinSample(a).rest, skinSample(b).rest, config.wounds.bandage.maxLength);
    const seg2 = paths.trace(g, paths.field(g, paths.nearest(g, skinSample(b).rest).index), skinSample(b).rest, skinSample(c).rest, config.wounds.bandage.maxLength - seg1.length);
    const expected = paths.chainBands([seg1, seg2]);
    const placed = f.previews.at(-1).decals.filter(d => d.opacity === config.wounds.bandage.previewOpacity);
    assert.equal(JSON.stringify(placed.slice(0, expected.length).map(d => d.points)), JSON.stringify(expected.map(band => band.points)));
    assert.equal(f.tool.onUse(session, npc, skinSample(c), f.context()), true, 'the item does not use itself');
    assert.equal(f.sent.at(-1).wrap, 'end');
    assert.match(f.tool.hint(session), /左键在皮肤上选连接点/, 'laid: a new chain starts with the next click');
    assert.ok(f.cleared.length >= 1, 'the preview goes');
});

test('holding the left button and dragging adds points as it moves and lays the chain on release; right click meanwhile cancels', () => {
    const f = setup(), session = {pressId: 1, pressed: true};
    const stops = along(f, 0, 0.3, 0.7, 1.2, 1.8, 2.4);
    for (const index of stops) f.tool.onFrame(null, session, npc, null, f.context(skinSample(index)));
    const nodes = f.sent.filter(m => m.wrap === 'node');
    assert.ok(nodes.length >= 3, 'points every autoSpacing: ' + nodes.length);
    assert.equal(nodes[0].auto, undefined, 'the first point is the click');
    assert.ok(nodes.slice(1).every(m => m.auto === true), 'dragged points are quiet');
    assert.match(f.tool.hint(session), /松开左键缠上 · 右键取消/);
    session.pressed = false;
    f.tool.onPressEnd(session, f.context());
    assert.equal(f.sent.at(-1).wrap, 'end', 'release lays it');
    // A second drag cancelled with a right click lays nothing on release.
    const g = setup(), drag = {pressId: 1, pressed: true};
    for (const index of stops) g.tool.onFrame(null, drag, npc, null, g.context(skinSample(index)));
    g.tool.onUse(drag, npc, skinSample(stops.at(-1)), g.context());
    assert.equal(g.sent.at(-1).wrap, 'cancel');
    for (const index of stops.slice().reverse()) g.tool.onFrame(null, drag, npc, null, g.context(skinSample(index)));
    drag.pressed = false;
    g.tool.onPressEnd(drag, g.context());
    assert.ok(!g.sent.some(m => m.wrap === 'end'));
});

test('Shift + right click takes points back until the chain is gone, then takes a laid wrap off; a low roll shortens the preview', () => {
    const f = setup(), session = {pressId: 1};
    const [a, b, c] = along(f, 0, 1.5, 3);
    for (const [i, index] of [a, b, c].entries()) {
        session.pressId = i + 1;
        f.tool.onFrame(null, session, npc, null, f.context(skinSample(index)));
    }
    f.setShift(true);
    f.tool.onUse(session, npc, skinSample(c), f.context());
    assert.equal(f.sent.at(-1).wrap, 'undo');
    assert.match(f.tool.hint(session), /连接点 2/);
    f.tool.onUse(session, npc, skinSample(c), f.context());
    f.tool.onUse(session, npc, skinSample(c), f.context());
    assert.deepEqual(f.sent.slice(-3).map(m => m.wrap), ['undo', 'undo', 'undo']);
    assert.match(f.tool.hint(session), /左键在皮肤上选连接点/);
    f.tool.onUse(session, npc, skinSample(c), f.context());
    assert.equal(f.sent.at(-1).wrap, 'remove', 'with no chain it takes a laid wrap off');
    f.setShift(false);
    // One unit of roll left: the cursor segment stops there.
    const [, far] = along(f, 0, 6);
    f.held.damage = config.wounds.bandage.durability - config.wounds.bandage.perUnit;
    session.pressId = 9;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(a)));
    f.tool.onHover(session, npc, skinSample(far));
    const points = f.previews.at(-1).decals[0].points;
    let length = 0;
    for (let i = 3; i < points.length; i += 3) length += Math.hypot(points[i] - points[i - 3], points[i + 1] - points[i - 2], points[i + 2] - points[i - 1]);
    assert.ok(length <= 1 + 1e-6, 'cut where the roll runs out: ' + length);
});

test('a point off the skin is refused locally, and without the preview API the tool still works', () => {
    const f = setup({preview: false}), session = {pressId: 1};
    f.tool.onFrame(null, session, npc, null, f.context({...skinSample(0), materialName: 'coat'}));
    assert.equal(f.sent[0].wrap, 'node', 'the server still reports why');
    assert.match(f.tool.hint(session), /连接点要选在皮肤上/);
    const [a, b] = along(f, 0, 1.5);
    session.pressId = 2;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(a)));
    f.tool.onHover(session, npc, skinSample(b));
    assert.equal(f.previews.length, 0);
    session.pressId = 3;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(b)));
    f.tool.onUse(session, npc, skinSample(b), f.context());
    assert.equal(f.sent.at(-1).wrap, 'end');
    f.tool.onRelease();
    assert.match(f.tool.hint(session), /左键在皮肤上选连接点/);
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
    assert.equal(f.sent[0].wrap, 'node');
});

test('burns and bruises are not outlined for the bandage; its hint says to cool them, and the cold compress outlines them', () => {
    const at = skinSample(0).rest, far = skinSample(40).rest;
    const injuries = [
        {id: 'w2', kind: 'burn', center: at, radii: [0.2, 0.2, 0.2], bandaged: false, heal: 0.3, cooledUntil: 1200},
        {id: 'w4', kind: 'cut', center: far, radii: [0.1, 0.1, 0.1], bandaged: false, coverage: 0, heal: 0}
    ];
    const f = setup({guide: true, states: {npc: {model, injuries}}}), session = {pressId: 1};
    f.mc.level = {getGameTime: () => 1000};
    f.tool.onHover(session, npc, skinSample(0));
    assert.deepEqual(f.guides.at(-1).seeds, [52], 'only the cut is outlined for the bandage');
    assert.match(f.tool.hint(session), /这处烫伤 愈合 30% · 不用包扎.*冷敷/);
    f.tool.onRelease();
    assert.equal(f.cold.match('minecraft:ice'), true);
    assert.equal(f.cold.match('kubejs:bandage'), false);
    f.cold.onHover(session, npc, skinSample(0));
    const g = f.guides.at(-1);
    assert.deepEqual(g.seeds, [26], 'the cold compress outlines the burn');
    assert.deepEqual(g.active, [26]);
    assert.match(f.cold.hint(session), /这处烫伤 愈合 30% · 还能凉 10 秒 · 蓝框为可冷敷的烫伤和瘀伤（1 处）/);
    f.cold.onRelease();
    assert.equal(f.guides.at(-1), null);
});

test('controls go to Smart Key Prompts and the hint line keeps the status; without prompts the hint reads both', () => {
    const f = setup(), session = {pressId: 1};
    const text = rows => rows.map(r => r[1] + r[2]).join(' · '), plain = v => JSON.parse(JSON.stringify(v));
    // No chain yet: the controls to start one, no status.
    assert.deepEqual(plain(f.tool.controls(session).map(r => r[0])), ['left', 'left', 'shift+right']);
    assert.equal(f.tool.status(session), '');
    assert.equal(f.tool.hint(session), text(f.tool.controls(session)));
    // A chain: its size is the status, the controls change to adding, laying and taking back.
    const [a, b] = along(f, 0, 1.5);
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(a)));
    session.pressId = 2;
    f.tool.onFrame(null, session, npc, null, f.context(skinSample(b)));
    assert.match(f.tool.status(session), /^连接点 2 · 长 [\d.]+ \/ 可缠 [\d.]+$/);
    assert.deepEqual(plain(f.tool.controls(session).map(r => r[2])), ['加点', '确认', '收回上一段']);
    assert.equal(f.tool.hint(session), f.tool.status(session) + ' · ' + text(f.tool.controls(session)));
    assert.doesNotMatch(f.tool.status(session), /左键|右键/, 'no control in the status');
    // Dragging: release lays, right click cancels.
    const drag = {pressId: 3, pressed: true, wrapAuto: 2};
    assert.deepEqual(plain(f.tool.controls(drag).map(r => r[1] + r[2])), ['松开左键缠上', '右键取消']);
    // The cold compress: one control, the rest is status.
    assert.deepEqual(plain(f.cold.controls()), [['left', '按住左键', '冷敷']]);
    assert.equal(f.cold.hint(), '按住左键冷敷，' + f.cold.status());
    assert.doesNotMatch(f.cold.status(), /按住左键/);
});
test('the ointment outlines every wound not bandaged yet, burns and cuts alike, and says how long its coat lasts', () => {
    const at = skinSample(0).rest, far = skinSample(40).rest;
    const injuries = [
        {id: 'w2', kind: 'burn', center: at, radii: [0.2, 0.2, 0.2], bandaged: false, heal: 0.3, salvedUntil: 1000 + 20 * 120},
        {id: 'w4', kind: 'cut', center: far, radii: [0.1, 0.1, 0.1], bandaged: false, coverage: 0, heal: 0},
        {id: 'w6', kind: 'cut', center: far, radii: [0.1, 0.1, 0.1], bandaged: true, coverage: 0.95, heal: 0.5}
    ];
    const f = setup({guide: true, states: {npc: {model, injuries}}}), session = {pressId: 1};
    f.mc.level = {getGameTime: () => 1000};
    assert.equal(f.salve.match('kubejs:ointment'), true);
    assert.equal(f.salve.match('kubejs:bandage'), false);
    f.salve.onHover(session, npc, skinSample(0));
    assert.deepEqual(f.guides.at(-1).seeds, [26, 52], 'the burn and the open cut, not the wrapped cut');
    assert.match(f.salve.status(session), /这处烫伤 愈合 30% · 药效还剩 120 秒 · 蓝框为还能涂药的伤口（2 处）/);
    assert.deepEqual(JSON.parse(JSON.stringify(f.salve.controls())), [['left', '按住左键', '涂抹药膏']]);
    assert.doesNotMatch(f.salve.status(session), /按住左键/);
    f.salve.onFrame(null, session, npc, null, f.context(skinSample(0)));
    assert.equal(f.sent.length, 1, 'each contact goes to the server');
    f.salve.onRelease();
    assert.equal(f.guides.at(-1), null);
});