const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const dyes = {
    'minecraft:white_dye': 0xf9fffe, 'minecraft:orange_dye': 0xf9801d, 'minecraft:magenta_dye': 0xc74ebd,
    'minecraft:light_blue_dye': 0x3ab3da, 'minecraft:yellow_dye': 0xfed83d, 'minecraft:lime_dye': 0x80c71f,
    'minecraft:pink_dye': 0xf38baa, 'minecraft:gray_dye': 0x474f52, 'minecraft:light_gray_dye': 0x9d9d97,
    'minecraft:cyan_dye': 0x169c9c, 'minecraft:purple_dye': 0x8932b8, 'minecraft:blue_dye': 0x3c44aa,
    'minecraft:brown_dye': 0x835432, 'minecraft:green_dye': 0x5e7c16, 'minecraft:red_dye': 0xb02e26,
    'minecraft:black_dye': 0x1d1d21
};

function fixture() {
    const calls = [];
    let descriptor;
    const Canvas = {BRUSH_PEN: 3, CHANNEL_PAINT: 16, stampPaint(...args) { calls.push(args); }};
    const global = {restSurfaceToolBus: {register(_id, value) { descriptor = value; }},
        restCareTools: {contact() { return true; }}};
    const context = vm.createContext({global, console,
        Java: {loadClass(name) { assert.equal(name, 'com.shiroha.mmdskin.api.SurfaceCanvasApi'); return Canvas; }},
        CreatureChatEvents: {onScriptUnload() {}}});
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/graffiti_brush.js'), 'utf8'), context);
    return {calls, descriptor};
}

test('graffiti brush stamps continuous pen strokes with every offhand dye and default ink', () => {
    const f = fixture(), npc = {uuid: 'npc'}, drag = {item: 'kubejs:graffiti_brush', id: 4};
    for (const [id, rgb] of Object.entries(dyes)) {
        const player = {offHandItem: {id}, mainHandItem: {id: 'kubejs:graffiti_brush'}};
        assert.equal(f.descriptor.onSample(player, npc, drag, {phase: 'sample', target: 'npc', model: 'model',
            materialName: 'cloth', rest: [0, 1, 0]}, 10), true);
        assert.equal(f.calls.at(-1)[12], rgb);
    }
    const player = {offHandItem: {id: 'minecraft:stick'}, mainHandItem: {id: 'kubejs:graffiti_brush'}};
    f.descriptor.onSample(player, npc, drag, {phase: 'sample', target: 'npc', model: 'model',
        materialName: 'cloth', rest: [0.2, 1, 0]}, 11);
    assert.equal(f.calls.at(-1)[12], 0x22222a);
    assert.equal(f.calls.at(-1)[0], npc);
    assert.equal(f.calls.at(-1)[2], 'cloth');
    assert.equal(f.calls.at(-1)[3], 3);
    assert.deepEqual(f.calls.at(-1).slice(4, 10), [0, 1, 0, 0.2, 1, 0]);
});
