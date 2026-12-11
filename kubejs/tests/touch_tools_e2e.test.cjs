// End-to-end touch tool regressions: the real client scripts talk to the real server scripts through one fake
// network, so a stroke only passes when it actually reaches its server effect (mend a hole, erase, paint).
// Unit tests mock the other side; these catch wiring breaks between them, like a server gate the client never sees.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const {read} = require('./pack_files.cjs');
const damageConfig = JSON.parse(read('config/battle_damage.json'));
const modelName = '博麗霊夢r18-私模';
const model = damageConfig.models[modelName];
const sleeve = model.parts.left_sleeve;
const npcId = '3a2c6cf8-8433-4638-bca9-f63028d8bb67', playerId = '01c022e1-4ed4-435e-ab10-44e1238d2578';

class Vec3 {
    constructor(x, y, z) { this.px = x; this.py = y; this.pz = z; }
    x() { return this.px; } y() { return this.py; } z() { return this.pz; }
    get xValue() { return this.px; }
    distanceToSqr(o) { return (this.px - o.px) ** 2 + (this.py - o.py) ** 2 + (this.pz - o.pz) ** 2; }
}
class AABB {
    constructor(x0, y0, z0, x1, y1, z1) { Object.assign(this, {x0, y0, z0, x1, y1, z1}); }
    inflate(x, y = x, z = x) { return new AABB(this.x0 - x, this.y0 - y, this.z0 - z, this.x1 + x, this.y1 + y, this.z1 + z); }
    expandTowards(x, y, z) {
        return new AABB(Math.min(this.x0, this.x0 + x), Math.min(this.y0, this.y0 + y), Math.min(this.z0, this.z0 + z),
            Math.max(this.x1, this.x1 + x), Math.max(this.y1, this.y1 + y), Math.max(this.z1, this.z1 + z));
    }
    contains(p) { return p.px >= this.x0 && p.px < this.x1 && p.py >= this.y0 && p.py < this.y1 && p.pz >= this.z0 && p.pz < this.z1; }
}
class Living {}
class CompoundTag extends Map {
    put(k, v) { this.set(k, v); } getCompound(k) { return this.get(k) || new CompoundTag(); } contains(k) { return this.has(k); }
    putDouble(k, v) { this.set(k, v); } getDouble(k) { return this.get(k) || 0; } putInt(k, v) { this.set(k, v); }
    getInt(k) { return this.get(k) || 0; } putLong(k, v) { this.set(k, v); } getLong(k) { return this.get(k) || 0; }
}
class DyeItem { getDyeColor() { return {getFireworkColor: () => 0xb02e26}; } }
class BucketItem { constructor(fluid) { this.fluid = fluid; } getFluid() { return this.fluid; } }

/** Any Java class the test does not model: callable, constructible and readable without throwing. */
function permissive(name) {
    const target = function () {};
    return new Proxy(target, {
        get: (_, key) => key === Symbol.toPrimitive ? () => name : key === 'prototype' ? Object.prototype
            : key === Symbol.hasInstance ? () => false : permissive(name + '.' + String(key)),
        apply: () => permissive(name + '()'), construct: () => permissive('new ' + name)
    });
}

/** KubeJS event groups whose registrations these tests do not drive. */
const noEvents = new Proxy({}, {get: () => () => {}});
const withTick = ticks => new Proxy({}, {get: (_, key) => key === 'tick' ? fn => ticks.push(fn) : () => {}});

function world({sleeping = false, raining = false, handshake = true} = {}) {
    const events = {client: {}, server: {}}, effects = [], logs = [], overlay = [], serverTicks = [];
    const tracking = {player: true};
    let serverTick = 100;
    const on = (side, channel, fn) => { events[side][channel] = fn; };
    // Server entities: a villager-sized box, or the 0.2 block box Minecraft uses while sleeping.
    const npcPos = sleeping ? [0.5, 64.56, 0.5] : [0.5, 64, 0.5];
    const npc = Object.assign(Object.create(Living.prototype), {uuid: npcId, type: 'youkaishomecoming:shrine_maiden',
        isSleeping: () => sleeping, isRemoved: () => false, isAlive: () => true, getX: () => npcPos[0], getY: () => npcPos[1],
        getZ: () => npcPos[2], getDimensions: () => ({width: .6, height: 1.95}),
        getBoundingBox: () => sleeping ? new AABB(.4, 64.56, .4, .6, 64.76, .6) : new AABB(.2, 64, .2, .8, 65.95, .8),
        getSoundSource: () => 'neutral', getPersistentData: () => permissive('data')});
    const held = {stack: null};
    const player = Object.assign(Object.create(Living.prototype), {uuid: playerId, type: 'minecraft:player',
        username: 'Little_Ming', inventory: {selected: 0, removeItem() {}}, inventoryMenu: {broadcastChanges() {}},
        offHandItem: {id: 'minecraft:air', getItem: () => null},
        isAlive: () => true, isSpectator: () => false, isUsingItem: () => false, isSleeping: () => false,
        getBoundingBox: () => new AABB(.2, 64, 1.9, .8, 65.8, 2.5), getId: () => 1, chunkPosition: () => 0,
        getEyePosition: () => new Vec3(.5, 65.62, 2.2), displayClientMessage() {},
        sendData: (channel, data) => events.client[channel] && events.client[channel]({data: {getString: () => data.json}})});
    // Object.assign copies getter values, so define the live main hand separately.
    Object.defineProperty(player, 'mainHandItem', {get: () => held.stack});
    const level = {dimension: 'minecraft:overworld', isClientSide: () => false, getTime: () => serverTick,
        isRainingAt: () => raining, getChunkSource: () => ({chunkMap: {getPlayers: () => tracking.player
            ? {size: () => 1, get: () => player} : {size: () => 0, get: () => null}}}),
        getEntity: id => String(id) === npcId ? npc : String(id) === playerId ? player : null,
        clip: () => ({getType: () => 'MISS'}), playSound() {}, sendParticles() {}};
    npc.level = player.level = level;
    Object.assign(npc, {getId: () => 12, chunkPosition: () => 0, blockPosition: () => ({above: () => 0})});
    const server = {get tickCount() { return serverTick; }, players: [player]};

    // Server-side downstream effects. A hole on the left sleeve at the part's fallback center.
    const hole = {id: 'h1', part: 'left_sleeve', materials: sleeve.materials, center: sleeve.fallbackCenter.slice(),
        radii: [.5, .5, .5], strength: .8, jagged: .2, edgeWidth: .05, edgeRgb: 0, seed: 1, wear: 4};
    const parts = Object.fromEntries(Object.entries(model.parts).map(([id, part]) => [id,
        {label: part.label, durability: part.maxDurability - (id === 'left_sleeve' ? 4 : 0), maxDurability: part.maxDurability,
            hiddenByDamage: false, hidden: false}]));
    let state = {version: 2, model: modelName, parts, holes: [hole], injuries: [], bloodStains: []};
    const Canvas = {CHANNEL_DIRT: 1, CHANNEL_BLOOD: 2, CHANNEL_PAINT: 16, BRUSH_SPONGE: 4, BRUSH_PEN: 3,
        stampPaint: (...args) => { effects.push(['paint', args[2], args[10]]); return {hitAny: () => true}; },
        eraseMask: (...args) => { effects.push(['erase', args[2], args[12], args[0].uuid]); return {hitAny: () => true, removedDirt: () => .1,
            removedBlood: () => 0, removedPaint: () => 0, removedPaintRgb: () => 0, dirtCoverage: () => 0}; },
        stampFluid() {}, fluidPigment: () => 0};
    const serverGlobal = {
        restBattleDamage: {getState: entity => entity === npc ? state : null,
            mendHole(entity, id, amount) { effects.push(['mendHole', id, amount]); return state; },
            mendPart(entity, id, amount) { effects.push(['mendPart', id, amount]); return state; },
            wrapPath(entity, from, to, maxLength) { effects.push(['wrapPath', from, to, maxLength]); return {points: [...from, ...to], normals: [0, 0, 1, 0, 0, 1], length: 1}; },
            addWraps(entity, bands) { effects.push(['wrap', bands]); return {wraps: ['r1'], covered: [],
                wounds: [{id: 'w1', bandageable: true, bandaged: true, coverage: 1, heal: 0}], newlyBandaged: ['w1']}; },
            creditBandaged: (_npc, ids) => ids,
            coolWounds() { return []; }},
        bridgeFeedingFact: fact => effects.push(['fact', fact.outcome]),
        restCareTools: {contact: () => true}, restBattleDamageViewers: () => [player]
    };
    const serverClasses = {UUID: {randomUUID: () => 'epoch-1', fromString: String}, LivingEntity: Living,
        BodyInteractionApi: {canReach: () => true, entityReach: () => 4, register() {}, unregister() {}}, Vec3,
        ItemStack: {isSameItemSameTags: (a, b) => a === b},
        SurfaceCanvasApi: Canvas, EntityHitboxScale: {of: () => 1}, DyeItem, BucketItem, CompoundTag, Component: {literal: String},
        ForgeRegistries: {FLUIDS: {getKey: fluid => fluid}}, Fluids: {EMPTY: 'minecraft:empty'}};
    const serverContext = vm.createContext({global: serverGlobal, Utils: {server},
        console: {info: m => logs.push(String(m)), log: m => logs.push(String(m)), warn: m => logs.push(String(m)), error: m => logs.push('ERROR ' + m)},
        Java: {loadClass: name => serverClasses[name.split(/[.$]/).pop()] || permissive(name)},
        JsonIO: {read: file => JSON.parse(read(file.slice('kubejs/'.length))), readString: file => read(file.slice('kubejs/'.length))},
        NetworkEvents: {dataReceived: (channel, fn) => on('server', channel, fn)},
        PlayerEvents: noEvents, ServerEvents: withTick(serverTicks), BlockEvents: noEvents, ItemEvents: noEvents, EntityEvents: noEvents});
    for (const file of ['startup_scripts/skin_paths.js', 'startup_scripts/surface_brush_state.js', 'server_scripts/cchat/actions/surface_tool_bus.js',
        'server_scripts/cchat/actions/touch_tools.js', 'server_scripts/cchat/actions/injury_care.js',
        'server_scripts/cchat/actions/clothes_mending.js', 'server_scripts/cchat/actions/weather_wipe.js']) vm.runInContext(read(file), serverContext, {filename: file});

    // Client: the touch screen, the NPC as the client sees it, and the real tool registrations.
    const uuid = value => ({toString: () => value, equals: other => String(other) === value});
    const clientNpc = {uuid: uuid(npcId), isRemoved: () => false, isSleeping: () => sleeping};
    const clientPlayer = {uuid: uuid(playerId), inventory: {selected: 0}, offHandItem: player.offHandItem,
        get mainHandItem() { return held.stack; },
        sendData: (channel, data) => events.server[channel] && events.server[channel]({player, server,
            data: {getString: () => data.json}})};
    class Body {
        width = 320; height = 240;
        focusEntityId() { return clientPlayer.uuid; }
        cursorOnly() { return false; }
    }
    const mc = {player: clientPlayer, screen: new Body(), gameRenderer: {getMainCamera: () => ({getPosition: () => new Vec3(.5, 65.62, 2.2)})}, level: {dimension: 'minecraft:overworld',
        getEntity: id => id === 12 ? clientNpc : null, entitiesForRendering: () => {
        const list = [clientPlayer, clientNpc];
        let i = 0;
        return {iterator: () => ({hasNext: () => i < list.length, next: () => list[i++]})};
    }}};
    let clientTick = () => {};
    const clientGlobal = {restSurfaceBrush: serverGlobal.restSurfaceBrush,
        restBattleDamageClient: {getState: () => JSON.parse(JSON.stringify(state)), traceBehindCutout: () => null}};
    let dragState = 'HELD';
    const clientClasses = {DragClient: {checkContainerUse() {}, configurePress() {}, state: () => dragState}, Minecraft: {getInstance: () => mc},
        BodyInteractionScreen: Body, ModelMorphPreviewApi: {releaseOwned() {}, setOwned() {}}, Player: class {},
        Screen: {hasAltDown: () => false, hasShiftDown: () => false, hasControlDown: () => false},
        EntityBoneAttachmentApi: {findWorldTransform: () => ({orElse: () => null})},
        NearbyMmdEntities: {resolveModelName: () => modelName}, ModelCatalogEntry: {folderNameForId: String},
        SurfaceCutoutGuideApi: {setGuide() {}, setCanvasGuide() { return true; }, clear() {}, drawOverlay() {}},
        ArrayList: class { constructor(src) { this.items = []; for (let i = 0; i < src.size(); i++) this.items.push(src.get(i)); }
            size() { return this.items.length; } get(i) { return this.items[i]; } },
        Stage: {AFTER_ENTITIES: 'after'}, DyeItem, BucketItem, ForgeRegistries: {FLUIDS: {getKey: fluid => fluid}},
        Fluids: {EMPTY: 'minecraft:empty'},
        // The client render API that rain wipes and doused water land in.
        SurfaceWeatherMaskApi: {douse: (...args) => { overlay.push(['douse', ...args]); return true; },
            clearWater: () => overlay.push(['clearWater']),
            stroke: (...args) => { overlay.push(['wipe', ...args]); return true; }}};
    const clientContext = vm.createContext({global: clientGlobal, Text: {of: String}, Utils: {server},
        console: {info: m => logs.push(String(m)), log: m => logs.push(String(m)), warn: m => logs.push(String(m)), error: m => logs.push('ERROR ' + m)},
        Java: {loadClass: name => clientClasses[name.split(/[.$]/).pop()] || permissive(name)}, Platform: {isLoaded: () => false},
        JsonIO: {readString: file => read(file.slice('kubejs/'.length))},
        ClientEvents: {tick: fn => { clientTick = fn; }, loggedOut() {}},
        NetworkEvents: {dataReceived: (channel, fn) => on('client', channel, fn)}, ItemEvents: noEvents});
    for (const file of ['startup_scripts/skin_paths.js', 'client_scripts/surface_tool_bus.js', 'client_scripts/clothes_mending.js',
        'client_scripts/surface_care_tools.js', 'client_scripts/bandage_tool.js', 'client_scripts/touch_tools.js', 'client_scripts/weather_wipe.js'])
        vm.runInContext(read(file), clientContext, {filename: file});
    if (handshake) clientTick(); // hello -> offer
    const tool = clientGlobal.restFeedingClient;
    assert.ok(tool && !tool.failed, 'client touch tools loaded');

    // A rendered pick on the left sleeve. The PMX surface point sits where the sleeve renders in the world.
    const sleeveWorld = sleeping ? [1.55, 64.66, .5] : [.95, 65.2, .5];
    const hitAt = (offset = 0) => ({entityId: () => clientNpc.uuid, modelId: () => modelName,
        material: () => model.materialNames.indexOf(sleeve.materials[0]), materialName: () => sleeve.materials[0],
        restPosition: () => new Vec3(sleeve.fallbackCenter[0] + offset, sleeve.fallbackCenter[1], sleeve.fallbackCenter[2]),
        modelPosition: () => new Vec3(...sleeve.fallbackCenter), worldPosition: () => new Vec3(sleeveWorld[0], sleeveWorld[1], sleeveWorld[2])});
    const render = () => tool.world({getStage: () => ({equals: v => v === 'after'}),
        getCamera: () => ({getPosition: () => new Vec3(.5, 65.62, 2.2)}),
        getProjectionMatrix: () => ({}), getPoseStack: () => ({last: () => ({pose: () => ({})})})});
    function pick(item, extra = {}) {
        held.stack = {id: item, count: 1, isEmpty: () => false, isEdible: () => false, getUseDuration: () => 0,
            copyWithCount() { return this; }, getHoverName: () => ({getString: () => item}),
            nbt: null, getNbt() { return this.nbt; }, setNbt(tag) { this.nbt = tag; },
            getMaxDamage: () => 96, getDamageValue: () => 0, setDamageValue() {}, isDamageableItem: () => true, ...extra};
        tool.contact({getAction: () => 'START', getSession: () => 7, getStack: () => held.stack});
    }
    function contactTick(hit, pressed, pressId, probeRadius) {
        tool.contact({getAction: () => 'TICK', getSession: () => 7, getStack: () => held.stack, getBlockHit: () => null,
            getSurface: () => hit, getTick: () => serverTick,
            getProbe: () => probeRadius == null ? null : {radius: () => probeRadius},
            isPressed: () => pressed, getPressId: () => pressId, getGuideDepth: () => -1,
            getStroke: () => ({size: () => pressed ? 1 : 0, get: () => hit})});
        render();
    }
    function stroke(hits, pressId = 1, probeRadius) {
        for (const hit of hits) {
            serverTick++;
            contactTick(hit, true, pressId, probeRadius);
        }
    }
    const runServer = (ticks = 1) => { for (let i = 0; i < ticks; i++) { serverTick++; serverTicks.forEach(fn => fn({server})); } };
    // A pick on the skin: a skin sample's rest point, rendered where the sleeve is (inside the NPC's box).
    const skin = JSON.parse(read('config/battle_damage_surface.json')).models[modelName].skin;
    const skinHit = (index, self = false) => ({entityId: () => self ? clientPlayer.uuid : clientNpc.uuid, modelId: () => modelName,
        material: () => model.materialNames.indexOf(model.skinMaterials[0]), materialName: () => model.skinMaterials[0],
        restPosition: () => new Vec3(...skin.slice(index * 7, index * 7 + 3)),
        modelPosition: () => new Vec3(...skin.slice(index * 7, index * 7 + 3)),
        worldPosition: () => self ? new Vec3(.5, 65.2, 2.2) : new Vec3(...sleeveWorld)});
    function hover(hit, ticks, pressId = 0) {
        for (let i = 0; i < ticks; i++) {
            runServer();
            clientTick();
            contactTick(hit, false, pressId);
        }
    }
    const use = hit => tool.use({getSession: () => 7, getSurface: () => hit});
    function pressEnd(hit, terminal) {
        dragState = terminal ? 'HAND' : 'HELD';
        tool.contact({getAction: () => 'PRESS_END', getSession: () => 7, getPressId: () => 1, getSurface: () => hit});
        if (terminal) tool.contact({getAction: () => terminal, getSession: () => 7, getSurface: () => hit});
    }
    return {pick, stroke, hover, hitAt, skinHit, skin, use, effects, logs, player, overlay, brush: serverGlobal.restSurfaceBrush, held, level, runServer, tracking, pressEnd, clientTick,
        water: serverGlobal.restSurfaceWater, npc, release: () => tool.contact({getAction: () => 'RELEASE',
        getSession: () => 7, getStack: () => held.stack, getSurface: () => null})};
}

for (const sleeping of [false, true]) {
    test(`the needle stitches a sleeve hole through client and server${sleeping ? ' on a sleeping NPC' : ''}`, () => {
        const w = world({sleeping});
        w.pick('kubejs:sewing_needle');
        w.stroke([w.hitAt(0), w.hitAt(.3), w.hitAt(0), w.hitAt(.3)]);
        w.release();
        const mended = w.effects.filter(e => e[0] === 'mendHole');
        assert.ok(mended.length >= 1, 'server mended the hole; log:\n' + w.logs.join('\n'));
        assert.equal(mended[0][1], 'h1');
        assert.ok(!w.logs.some(line => /dropped/.test(line)), w.logs.join('\n'));
    });

    test(`the cleaning brush erases through client and server${sleeping ? ' on a sleeping NPC' : ''}`, () => {
        const w = world({sleeping});
        w.pick('kubejs:body_brush');
        w.stroke([w.hitAt(0), w.hitAt(.2)]);
        assert.ok(w.effects.some(e => e[0] === 'erase'), w.logs.join('\n'));
        assert.ok(!w.logs.some(line => /dropped|ERROR/.test(line)), w.logs.join('\n'));
    });
}

test('the player can scrub their own model through consecutive strokes without an NPC care receipt', () => {
    const w = world();
    let damage = 0;
    w.pick('kubejs:body_brush', {getDamageValue: () => damage, setDamageValue: value => { damage = value; }});
    w.stroke([w.skinHit(0, true), w.skinHit(1, true)]);
    w.release();
    const erases = w.effects.filter(e => e[0] === 'erase');
    assert.deepEqual(erases.map(e => e[3]), [playerId, playerId], w.logs.join('\n'));
    assert.equal(damage, 1);
    assert.ok(!w.effects.some(e => e[0] === 'fact'));
    assert.ok(!w.logs.some(line => /stack_changed|dropped|ERROR/.test(line)), w.logs.join('\n'));
});

test('the Item Drag brush size changes the width of dyed strokes on the server', () => {
    const w = world();
    w.player.offHandItem.id = 'minecraft:red_dye';
    w.player.offHandItem.getItem = () => new DyeItem();
    w.pick('kubejs:body_brush');
    w.stroke([w.hitAt(0)], 1, .018);
    w.stroke([w.hitAt(.2)], 1, .036);
    w.stroke([w.hitAt(.3)], 1, .0045);
    w.stroke([w.hitAt(.35)], 1, .001);
    w.stroke([w.hitAt(.4)]);
    const widths = w.effects.filter(e => e[0] === 'paint').map(e => Number(e[2].toFixed(6)));
    assert.deepEqual(widths, [.2, .4, .029881, .015, .14], w.logs.join('\n'));
    assert.ok(!w.effects.some(e => e[0] === 'erase'));
});

test('an offhand water bucket soaks the touched material through to the client rain render', () => {
    const w = world();
    w.player.offHandItem.id = 'minecraft:water_bucket';
    w.player.offHandItem.getItem = () => new BucketItem('minecraft:water');
    w.pick('kubejs:body_brush');
    w.stroke([w.hitAt(0), w.hitAt(.3)]);
    w.runServer();
    const douses = w.overlay.filter(e => e[0] === 'douse');
    assert.ok(douses.length >= 1, w.logs.join('\n'));
    assert.equal(douses[0][2], modelName);
    assert.equal(douses[0][3], model.materialNames.indexOf(sleeve.materials[0]));
    assert.equal(douses[0][12], 1, 'a bucket soaks fully');
    assert.ok(w.overlay.some(e => e[0] === 'clearWater'), 'the client replaces its state with the snapshot');
    assert.ok(w.effects.some(e => e[0] === 'erase'), 'and still cleans');
    assert.ok(!w.effects.some(e => e[0] === 'paint'), 'no blue water film is painted');
});

test('a dry brush wipes rain off an NPC on the client and soaks up water on the server', () => {
    const w = world({raining: true});
    w.pick('kubejs:body_brush');
    w.stroke([w.hitAt(0), w.hitAt(.3), w.hitAt(.6), w.hitAt(.9)]);
    assert.ok(w.overlay.some(e => e[0] === 'wipe'), w.logs.join('\n'));
    assert.ok(w.brush.wetness(w.held.stack, w.level.getTime()) > 0, 'the brush got wetter');
    assert.ok(!w.overlay.some(e => e[0] === 'douse'));
});

test('doused water lives on the server: late viewers get it with its age, and it dries on schedule', () => {
    const w = world();
    w.player.offHandItem.id = 'minecraft:water_bucket';
    w.player.offHandItem.getItem = () => new BucketItem('minecraft:water');
    w.tracking.player = false;
    w.pick('kubejs:body_brush');
    w.stroke([w.hitAt(0), w.hitAt(.3)]);
    w.runServer(60);
    assert.equal(w.overlay.filter(e => e[0] === 'douse').length, 0, 'nobody tracks the NPC yet');
    assert.ok(w.water.wetness(w.npc, w.level.getTime()) > .99);
    w.tracking.player = true;
    w.runServer(20);
    const late = w.overlay.filter(e => e[0] === 'douse');
    assert.ok(late.length >= 1, 'a player who starts tracking the NPC receives the water');
    assert.ok(late.at(-1)[13] > 1, 'with the age it already has');
    w.runServer(1700);
    assert.ok(w.water.wetness(w.npc, w.level.getTime()) < .01, 'dried after 80 s');
});

test('a dry brush gains wetness only on wet spots, and wet spots clean more strongly', () => {
    const w = world();
    w.pick('kubejs:body_brush');
    w.stroke([w.hitAt(0), w.hitAt(.3), w.hitAt(.6)]);
    assert.equal(w.brush.wetness(w.held.stack, w.level.getTime()), 0, 'wiping a dry NPC leaves the brush dry');
    const before = w.effects.length, dry = w.effects.filter(e => e[0] === 'erase').at(-1)[2];
    w.water.douse(w.npc, {model: modelName, material: model.materialNames.indexOf(sleeve.materials[0])},
        sleeve.fallbackCenter, sleeve.fallbackCenter.map((v, i) => i === 0 ? v + .9 : v), .6, 1, 'test', w.level.getTime());
    w.stroke([w.hitAt(0), w.hitAt(.3), w.hitAt(.6)]);
    assert.ok(w.brush.wetness(w.held.stack, w.level.getTime()) > 0, 'soaking up the doused water wets the brush');
    // The dry brush soaks the water up as it goes, so the first pass over it is the strongest.
    const wet = Math.max(...w.effects.slice(before).filter(e => e[0] === 'erase').map(e => e[2]));
    assert.ok(wet > dry + .2, `wet ${wet} vs dry ${dry}`);
});

test('the server expires a bandage drag once Item Drag stops sending ticks', () => {
    const w = world();
    w.pick('kubejs:bandage');
    w.runServer(41);
    assert.ok(w.logs.some(line => line.includes('item=kubejs:bandage end=timeout')));
    w.stroke([w.skinHit(0)]);
    assert.ok(w.logs.some(line => line.includes('phase=sample reason=no_drag')));
});

test('a held bandage survives a late handshake; only an accepted release lays, wears and reports', () => {
    for (const terminal of ['CANCEL', 'RELEASE', null]) {
        const w = world({handshake: false});
        let wear = 0;
        w.pick('kubejs:bandage', {setDamageValue: () => wear++});
        w.clientTick();
        w.stroke([w.skinHit(0)]);
        // The final pick reaches the tool only on PRESS_END. A cancellation also discards a chain with auto nodes.
        if (terminal === 'CANCEL') w.stroke([w.skinHit(8)]);
        w.pressEnd(w.skinHit(8), terminal);
        w.release();
        const expected = terminal === 'CANCEL' ? 0 : 1;
        assert.equal(w.effects.filter(e => e[0] === 'wrap').length, expected, w.logs.join('\n'));
        assert.equal(w.effects.filter(e => e[1] === 'WOUND_BANDAGED').length, expected);
        assert.equal(wear, expected);
    }
});

test('right-click outside the model cancels a pressed chain without consuming a band', () => {
    const w = world();
    w.pick('kubejs:bandage', {setDamageValue: () => assert.fail('cancel consumed the bandage')});
    assert.equal(w.use(null), false);
    w.stroke([w.skinHit(0), w.skinHit(8)]);
    assert.equal(w.use(null), true);
    w.pressEnd(w.skinHit(8), null);
    w.release();
    assert.ok(!w.effects.some(e => e[0] === 'wrap' || e[1] === 'WOUND_BANDAGED'));
});

test('the bandage chain survives hovering between clicks: two clicks place its points, a right click lays it on the server', () => {
    const w = world();
    w.pick('kubejs:bandage', {getMaxDamage: () => damageConfig.wounds.bandage.durability});
    w.hover(w.skinHit(0), 100);
    w.stroke([w.skinHit(0)]);
    w.hover(w.skinHit(3), 100, 1);
    assert.equal(w.effects.length, 0, 'hovering sends no treatment samples');
    w.stroke([w.skinHit(3)], 2);
    const traced = w.effects.find(e => e[0] === 'wrapPath');
    assert.ok(traced, w.logs.join('\n'));
    assert.deepEqual([...traced[1]], w.skin.slice(0, 3));
    assert.deepEqual([...traced[2]], w.skin.slice(21, 24));
    assert.equal(w.effects.some(e => e[0] === 'wrap'), false, 'nothing laid before the right click');
    w.hover(w.skinHit(3), 2, 2);
    // A right click is the tool's (it lays the chain), not the item's own use.
    assert.equal(w.use(w.skinHit(3)), true, 'the right click is the tool\'s, not the item\'s own use');
    assert.ok(w.effects.some(e => e[0] === 'wrap'), w.logs.join('\n'));
    assert.ok(!w.logs.some(line => /dropped|ERROR/.test(line)), w.logs.join('\n'));
    // Without a tool that takes right clicks, they stay the item's own.
    w.pick('kubejs:sewing_needle');
    assert.equal(w.use(w.skinHit(3)), false);
});
