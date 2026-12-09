const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const uuid = value => ({toString: () => value, equals: other => String(other) === value});
const vec = (x, y, z) => ({x: () => x, y: () => y, z: () => z});

// The touch screen opened on the player (no crosshair target) while the brush works on an NPC.
function setup(item, toolId) {
    const sent = [], receivers = {}, frames = [], bones = [];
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
    const descriptor = {id: toolId, needsProbe: true, skipMouthGuide: true, allowSleeping: true,
        match: id => id === item, hint: () => '', onClear() {}, onRelease() {},
        onFrame(event, session, actor, hit, context) { frames.push(actor); context.command('sample', context.sample); }};
    const classes = {DragClient: {checkContainerUse() {}}, Minecraft: {getInstance: () => mc}, BodyInteractionScreen: Body,
        ModelMorphPreviewApi: {releaseOwned() {}, setOwned() {}}, Player: class {},
        Screen: {hasAltDown: () => false, hasShiftDown: () => false, hasControlDown: () => false},
        EntityBoneAttachmentApi: {findWorldTransform: (...args) => { bones.push(args); return {orElse: () => null}; }},
        NearbyMmdEntities: {}, ModelCatalogEntry: {folderNameForId: String}, Vector3d: class {},
        Stage: {AFTER_ENTITIES: 'after'}};
    const context = vm.createContext({global: {restSurfaceToolBusClient: {resolve: () => descriptor}},
        console: {error: console.error, info() {}, warn() {}},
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
    return {sent, frames, bones, npc, tool, hit, event,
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
