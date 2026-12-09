const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const uuid = value => ({toString: () => value, equals: other => String(other) === value});
const vec = (x, y, z) => ({x: () => x, y: () => y, z: () => z});

// The touch screen opened on the player (no crosshair target) while the brush works on an NPC.
function setup(item, toolId, trigger, options = {}) {
    const sent = [], receivers = {}, frames = [], bones = [], presses = [], logs = [], errors = [], guides = [];
    let shift = false;
    let tick;
    const self = {uuid: uuid('self'), inventory: {selected: 0}, sendData: (_, data) => sent.push(JSON.parse(data.json))};
    const npc = {uuid: uuid('npc'), isRemoved: () => false, isSleeping: () => false};
    class Body {
        width = 320
        height = 240
        focusEntityId() { return self.uuid }
        cursorOnly() { return false }
    }
    const mc = {player: self, screen: new Body(), level: {entitiesForRendering: () => {
        const list = [self, npc];
        let i = 0;
        return {iterator: () => ({hasNext: () => i < list.length, next: () => list[i++]})};
    }}};
    const descriptor = {id: toolId, needsProbe: true, skipMouthGuide: true, allowSleeping: true, trigger,
        match: id => id === item, hint: () => '', onClear() {}, onRelease() {},
        onFrame(event, session, actor, hit, context) { frames.push(actor); context.command('sample', context.sample); }};
    const classes = {DragClient: {checkContainerUse() {}, configurePress: (session, reach) => presses.push([session, reach])}, Minecraft: {getInstance: () => mc}, BodyInteractionScreen: Body,
        ModelMorphPreviewApi: {releaseOwned() {}, setOwned() {}}, Player: class {},
        Screen: {hasAltDown: () => false, hasShiftDown: () => shift, hasControlDown: () => false},
        SurfaceCutoutGuideApi: {setCanvasGuide: (...args) => { guides.push(['set', ...args]); return true; },
            clear: () => guides.push(['clear']), drawOverlay: () => guides.push(['draw'])},
        NearbyMmdEntities: {resolveModelName: () => 'reimu'},
        EntityBoneAttachmentApi: {findWorldTransform: (...args) => { bones.push(args); return {orElse: () => null}; }},
        ModelCatalogEntry: {folderNameForId: String}, Vector3d: class {},
        // Mirrors java.util.ArrayList(Collection): only size()/get() are read from the source.
        ArrayList: class { constructor(src) { this.items = []; for (let i = 0; i < src.size(); i++) this.items.push(src.get(i)); }
            size() { return this.items.length; } get(i) { return this.items[i]; } },
        Stage: {AFTER_ENTITIES: 'after'}};
    const context = vm.createContext({global: {restSurfaceToolBusClient: {resolve: () => descriptor},
        restFeedingClient: options.previous},
        console: {error: message => errors.push(message), log: options.log || (message => logs.push(message))},
        Java: {loadClass: name => classes[name.split(/[.$]/).pop()]}, Platform: {isLoaded: () => false},
        ClientEvents: {tick: fn => { tick = fn; }, loggedOut() {}},
        NetworkEvents: {dataReceived: (channel, fn) => { receivers[channel] = fn; }}});
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/touch_tools.js'), 'utf8'), context);
    const mouth = {bone: '頭', x: 0, y: 1, z: 0, width: .1, height: .1, depth: .1};
    receivers['rest:feeding_offer']({data: {getString: () => JSON.stringify({epoch: 'e', containers: [],
        profiles: {$default: mouth, $self: mouth}})}});
    tick();
    const tool = context.global.restFeedingClient;
    const stack = {id: item, count: 1, isEmpty: () => false, isEdible: () => false, getUseDuration: () => 0};
    const hit = {entityId: () => npc.uuid, modelId: () => 'reimu', material: () => 3, materialName: () => 'skin',
        worldPosition: () => vec(1, 2, 3), modelPosition: () => vec(4, 5, 6), restPosition: () => vec(7, 8, 9)};
    const event = (action, surface) => ({getAction: () => action, getSession: () => 5, getStack: () => stack,
        getBlockHit: () => null, getSurface: () => surface, getTick: () => 1, getProbe: () => null});
    // Item Drag 0.6 TICK with press state and the rendered per-frame stroke.
    const pressTick = (surface, pressed, stroke = [], pressId = 1) => Object.assign(event('TICK', surface), {
        isPressed: () => pressed, getPressId: () => pressId, getGuideDepth: () => -1,
        getStroke: () => ({size: () => stroke.length, get: i => stroke[i]})});
    const at = x => Object.assign({}, hit, {restPosition: () => vec(x, 8, 9)});
    return {sent, frames, bones, npc, tool, hit, event, pressTick, at, presses, logs, errors, guides,
        shift: value => { shift = value; },
        render: () => tool.world({getStage: () => ({equals: value => value === 'after'}),
            getCamera: () => ({getPosition: () => vec(0, 0, 0)})})};
}

for (const [item, toolId] of [['kubejs:graffiti_brush', 'graffiti_brush'], ['kubejs:cleaning_brush', 'injury_care']]) {
    test(`${item} samples an NPC surface while the touch screen focuses the player`, () => {
        const f = setup(item, toolId);
        f.tool.contact(f.event('START', null));
        f.tool.contact(f.event('TICK', f.hit));
        f.render();
        const samples = f.sent.filter(m => m.phase === 'sample');
        assert.equal(samples.length, 1);
        assert.equal(samples[0].target, 'npc');
        assert.equal(samples[0].materialName, 'skin');
        assert.deepEqual(samples[0].rest, [7, 8, 9]);
        if (toolId === 'graffiti_brush') assert.equal(f.frames[0], f.npc);
    });
}

test('brushes never fall back to the mouth guide on an Item Drag build without world receivers', () => {
    const f = setup('kubejs:graffiti_brush', 'graffiti_brush');
    f.tool.contact(f.event('START', null));
    let bone = null;
    f.tool.guide({getSession: () => 5, getEntity: () => f.npc, getModelId: () => 'reimu',
        setBoneReceiver: (...args) => { bone = args; }});
    assert.equal(bone, null);
    assert.equal(f.bones.length, 0);
});

for (const [item, toolId] of [['kubejs:graffiti_brush', 'graffiti_brush'], ['kubejs:cleaning_brush', 'injury_care']]) {
    test(`${item} only works while the left button presses it on Item Drag 0.6`, () => {
        const f = setup(item, toolId, 'press');
        f.tool.contact(f.event('START', null));
        assert.deepEqual(f.presses, [[5, .18]]);
        f.tool.contact(f.pressTick(f.hit, false));
        f.render();
        assert.equal(f.sent.filter(m => m.phase === 'sample').length, 0, 'hovering does not use the tool');
        f.tool.contact(f.pressTick(f.hit, true, [f.at(1), f.at(2), f.at(3)]));
        f.render();
        const samples = f.sent.filter(m => m.phase === 'sample');
        assert.deepEqual(samples.map(m => m.rest[0]), [1, 2, 3], 'every rendered frame of the press is sent');
        assert.ok(samples.every(m => m.stroke === samples[0].stroke && m.target === 'npc'));
    });
}

test('a pressed frame off the surface or a new press starts a new stroke segment', () => {
    const f = setup('kubejs:graffiti_brush', 'graffiti_brush', 'press');
    f.tool.contact(f.event('START', null));
    f.tool.contact(f.event('PRESS_START', f.hit));
    f.tool.contact(f.pressTick(f.hit, true, [f.at(1)]));
    f.render();
    f.tool.contact(f.pressTick(null, true, []));
    f.render();
    f.tool.contact(f.pressTick(f.hit, true, [f.at(2)]));
    f.render();
    const strokes = f.sent.filter(m => m.phase === 'sample').map(m => m.stroke);
    assert.equal(strokes.length, 2);
    assert.notEqual(strokes[0], strokes[1]);
});

test('a tap paints one dot without holding the button', () => {
    const f = setup('kubejs:graffiti_brush', 'graffiti_brush', 'press');
    f.tool.contact(f.event('START', null));
    f.tool.contact(f.event('TAP', f.at(4)));
    f.tool.contact(f.pressTick(f.hit, false));
    f.render();
    const samples = f.sent.filter(m => m.phase === 'sample');
    assert.deepEqual(samples.map(m => m.rest[0]), [4]);
    f.tool.contact(f.pressTick(f.hit, false));
    f.render();
    assert.equal(f.sent.filter(m => m.phase === 'sample').length, 1, 'the tap is consumed once');
});

test('hover tools keep press travel at zero', () => {
    const f = setup('kubejs:graffiti_brush', 'graffiti_brush');
    f.tool.contact(f.event('START', null));
    assert.deepEqual(f.presses, [[5, 0]]);
    f.tool.contact(f.pressTick(f.hit, false));
    f.render();
    assert.equal(f.sent.filter(m => m.phase === 'sample').length, 1);
});

test('release completes with the ApricityUI console', () => {
    const f = setup('kubejs:graffiti_brush', 'graffiti_brush', 'press');
    f.tool.contact(f.event('START', null));
    f.tool.contact(f.event('TAP', f.hit));
    f.tool.contact(f.pressTick(f.hit, false));
    f.render();
    f.tool.contact(f.event('RELEASE', f.hit));
    assert.deepEqual(f.sent.map(m => m.phase), ['begin', 'sample', 'release']);
    assert.equal(f.tool.isDragging(), false);
    assert.match(f.logs[0], /item=kubejs:graffiti_brush end=release.*taps=1.*sent=1/);
});

test('a broken diagnostic logger cannot interrupt release or cancel', () => {
    const f = setup('kubejs:sewing_needle', 'sewing_needle', 'press', {
        log() { throw new Error('logger failed'); }
    });
    f.tool.contact(f.event('START', null));
    f.tool.contact(f.event('RELEASE', null));
    assert.equal(f.tool.isDragging(), false);
    f.tool.contact(f.event('START', null));
    f.tool.contact(f.event('CANCEL', null));
    assert.equal(f.tool.isDragging(), false);
    assert.deepEqual(f.sent.map(m => m.phase), ['begin', 'release', 'begin', 'cancel']);
});

test('client reload replaces a handler left broken by the old diagnostic', () => {
    const f = setup('kubejs:graffiti_brush', 'graffiti_brush', 'press', {
        previous: {failed: true, clear() { throw new TypeError('Cannot find function info'); }}
    });
    f.tool.contact(f.event('START', null));
    f.tool.contact(f.event('RELEASE', null));
    assert.equal(f.tool.failed, false);
    assert.deepEqual(f.sent.map(m => m.phase), ['begin', 'release']);
    assert.match(f.errors[0], /previous handler cleanup failed.*Cannot find function info/);
});

test('holding Shift with a cleaning tool outlines the remaining canvas marks on the touched NPC', () => {
    for (const [toolId, channels] of [['surface_brush', 1 | 2 | 16], ['skin_sponge', 1], ['graffiti_brush', 0]]) {
        const f = setup('kubejs:tool', toolId, 'press');
        f.tool.contact(f.event('START', null));
        f.tool.contact(f.pressTick(f.hit, false));
        f.render();
        assert.deepEqual(f.guides, [], 'no guide without Shift');
        f.shift(true);
        f.tool.contact(f.pressTick(f.hit, false));
        f.render();
        f.tool.contact(f.pressTick(null, false));
        f.render();
        if (!channels) { assert.deepEqual(f.guides, []); continue; }
        assert.deepEqual(f.guides, [['set', f.npc, 'reimu', channels], ['set', f.npc, 'reimu', channels]],
            'the last touched NPC keeps its guide while the cursor leaves it');
        f.shift(false);
        f.render();
        assert.deepEqual(f.guides.at(-1), ['clear']);
    }
});
