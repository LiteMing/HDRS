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

test('per-frame samples connect within one named stroke and never across strokes', () => {
    const f = fixture(), npc = {uuid: 'npc'}, drag = {item: 'kubejs:graffiti_brush', id: 9};
    const player = {offHandItem: {id: 'minecraft:red_dye'}, mainHandItem: {id: 'kubejs:graffiti_brush'}};
    const paint = (rest, stroke) => f.descriptor.onSample(player, npc, drag, {phase: 'sample', target: 'npc',
        model: 'model', materialName: 'skin', rest, stroke}, 1);
    paint([0, 0, 0], '3/1');
    paint([2, 0, 0], '3/1');
    assert.deepEqual(f.calls.at(-1).slice(4, 10), [0, 0, 0, 2, 0, 0], 'a fast frame within the stroke still connects');
    paint([2.5, 0, 0], '3/2');
    assert.deepEqual(f.calls.at(-1).slice(4, 10), [2.5, 0, 0, 2.5, 0, 0], 'a new segment starts a dot');
    paint([10, 0, 0], '3/2');
    assert.deepEqual(f.calls.at(-1).slice(4, 7), [10, 0, 0], 'a jump across the model is not bridged');
});

test('client dispatch forwards the fifth-argument command context and reports live offhand dye color', () => {
    const calls = [], loggedOut = []
    const mc = {player: {offHandItem: {id: 'minecraft:red_dye'}}}
    const bus = {register(_id, value) { this.descriptor = value }}
    const context = vm.createContext({global: {restSurfaceToolBusClient: bus}, console,
        Java: {loadClass(name) {
            assert.equal(name, 'net.minecraft.client.Minecraft')
            return {getInstance: () => mc}
        }}, ClientEvents: {loggedOut(fn) { loggedOut.push(fn) }}})
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/graffiti_brush.js'), 'utf8'), context)
    const emitted = []
    const sample = {target: 'npc', rest: [1, 2, 3]}
    bus.descriptor.onFrame({}, {}, {}, {}, {sample, command: (phase, value) => emitted.push([phase, value])})
    assert.deepEqual(emitted, [['sample', sample]])
    assert.match(bus.descriptor.hint(), /当前颜色：红色/)
    mc.player.offHandItem.id = 'minecraft:stick'
    assert.match(bus.descriptor.hint(), /当前颜色：深墨色/)
    assert.equal(loggedOut.length, 0)
})

test('client surface-tool registry retains registered tools through logout and tooltips explain both brushes', () => {
    const loggedOut = [], tooltips = Object.create(null)
    const client = vm.createContext({global: {}, ClientEvents: {loggedOut(fn) { loggedOut.push(fn) }}})
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/surface_tool_bus.js'), 'utf8'), client)
    const bus = client.global.restSurfaceToolBusClient
    bus.register('test-tool', {match: id => id === 'test:item'})
    loggedOut.forEach(fn => fn())
    assert.ok(bus.resolve('test:item'))
    assert.equal(loggedOut.length, 0)

    const added = {}
    const care = vm.createContext({global: {restSurfaceToolBusClient: {register() {}}},
        ItemEvents: {tooltip(fn) { fn({add: (id, lines) => { added[id] = lines }}) }}})
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/surface_care_tools.js'), 'utf8'), care)
    assert.deepEqual(Array.from(added['kubejs:cleaning_brush']), [
        '触摸模式中按住左键在角色全身任意部位擦拭泥污、血迹与涂鸦', '右键水源方块可冲洗恢复耐久'
    ])
    assert.deepEqual(Array.from(added['kubejs:graffiti_brush']), [
        '触摸模式中按住左键在角色表面连笔涂鸦，点一下点涂',
        '副手持任意原版染料切换颜色（默认深墨色）', '涂鸦可用清洁刷擦除'
    ])
    for (const lines of Object.values(added)) for (const line of lines) assert.doesNotMatch(line, /F8/)
})
