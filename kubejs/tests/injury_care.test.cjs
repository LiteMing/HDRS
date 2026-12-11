const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const config = require('./pack_files.cjs').readJson('config/battle_damage.json');
const modelId = '博麗霊夢 ver3.00 -整合包版本';
const model = config.models[modelId];

function packet(message) { return {data: {getString: () => JSON.stringify(message)}}; }

class BlockPos {
    constructor(x, y, z) { Object.assign(this, {x, y, z}); }
    equals(other) { return this.x === other.x && this.y === other.y && this.z === other.z; }
    relative() { return this; }
}
class Vec3 {
    constructor(x, y, z) { this.coords = [x,y,z]; }
    x() { return this.coords[0]; }
    y() { return this.coords[1]; }
    z() { return this.coords[2]; }
    add(other) { return new Vec3(...this.coords.map((v,i) => v + other.coords[i])); }
    subtract(other) { return this.add(other.scale(-1)); }
    scale(factor) { return new Vec3(...this.coords.map(v => v * factor)); }
    normalize() { return this.scale(1 / Math.hypot(...this.coords)); }
    distanceToSqr(point) { return this.subtract(point).coords.reduce((sum,v) => sum + v*v,0); }
}
class ClipContext {
    constructor(eye,end,block,fluid,player) { Object.assign(this,{eye,end,block,fluid,player}); }
}
class Component {
    static literal(text) { return text; }
}

class CompoundTag {
    getCompound(key) { return this[key] || new CompoundTag(); }
    contains(key) { return Object.hasOwn(this, key); }
    getInt(key) { return this[key] || 0; }
    getLong(key) { return this.getInt(key); }
    getDouble(key) { return this.getInt(key); }
    putInt(key, value) { this[key] = value; }
    putLong(key, value) { this[key] = value; }
    putDouble(key, value) { this[key] = value; }
    put(key, value) { this[key] = value; }
}

class DyeItem {
    constructor(rgb) { this.rgb = rgb; }
    getDyeColor() { return {getFireworkColor: () => this.rgb}; }
}

class BucketItem {
    constructor(fluid) { this.fluid = fluid; }
    getFluid() { return this.fluid; }
}

function brushStack(damage = 0) {
    return {id: 'kubejs:body_brush', count: 1, damage,
        getDamageValue() { return this.damage; }, getMaxDamage() { return 96; },
        isEmpty() { return false; }, copyWithCount() { return this; },
        setDamageValue(value) { this.damage = value; }, getNbt() { return this.tag; },
        setNbt(tag) { this.tag = tag; }};
}

function setup(options = {}) {
    const messages = [];
    const facts = [];
    const surfaceTools = Object.create(null)
    const blockEvents = Object.create(null), itemEvents = Object.create(null)
    let bandaged = false, blood = 0.8;
    const state = {model: options.modelName || '博麗霊夢 ver3.00 -整合包版本', parts: {coat: {label: '外褂'}},
        injuries: [{id: 'w1', part: 'coat', center: [0, 14, 0], radii: [0.4, 0.2, 0.2], bandaged: false}],
        bloodStains: [{id: 'b1', part: 'coat', center: [0, 14, 0], radii: [0.5, 0.3, 0.3], amount: blood}]};
    const clips = [], hitPos = new BlockPos(1,2,3);
    const level = {dimension: 'overworld', time: 1000, getTime() { return this.time; },
        water: true, source: true, loaded: true, editable: true, hitPos,
        clip(ctx) {
            clips.push(ctx);
            return {getType: () => this.hitPos ? 'BLOCK' : 'MISS', getBlockPos: () => this.hitPos, getDirection: () => 'up'};
        },
        hasChunkAt() { return this.loaded; }, mayInteract() { return this.editable; },
        getFluidState(pos) {
            assert.ok(pos.equals(hitPos));
            return {isSource: () => this.source,
                getType: () => this.water ? 'minecraft:water' : 'minecraft:lava'};
        }};
    const npc = {uuid: 'npc-1', level};
    const player = {
        uuid: 'player-1', username: 'PlayerOne', mainHandItem: null, inventory: {selected: 0, removeItem(slot, amount) {
            assert.equal(slot, 0);
            this.removed = (this.removed || 0) + amount;
            if (player.mainHandItem) player.mainHandItem.count -= amount;
            if (player.mainHandItem && player.mainHandItem.count <= 0) player.mainHandItem.id = 'minecraft:air';
        }},
        inventoryMenu: {broadcastChanges() {}},
        getEyePosition: () => new Vec3(0, 1, 0),
        getLookAngle: () => new Vec3(1,1,3).normalize(),
        getBlockReach: () => 5,
        mayUseItemAt: () => true,
        displayClientMessage: text => messages.push(text)
    };
    const global = {
        restSurfaceToolBus: {register: (key, descriptor) => { surfaceTools[key] = descriptor }, unregister: key => { delete surfaceTools[key] }},
        restBattleDamage: {
            getState: () => state,
            // battle_damage's normalized model (pack entry, folder sidecar or derived); the pack file may lack it.
            modelConfig: name => options.modelConfig ? options.modelConfig(name) : config.models[name],
            findInjuries: (_npc, point, radius) => {
                const d = Math.hypot(point[0], point[1] - 14, point[2]);
                return d <= radius ? [{injury: state.injuries[0], distance: d}] : [];
            },
            findBloodStains: (_npc, point, radius) => {
                const d = Math.hypot(point[0], point[1] - 14, point[2]);
                return blood > 0 && d <= radius ? [{stain: state.bloodStains[0], distance: d}] : [];
            },
            wraps: [], paths: [], removed: [], band: {points: [0, 14, 0, 1, 14, 0], normals: [0, 0, 1, 0, 0, 1], length: 1.3},
            wrapPath(_npc, from, to, maxLength) { this.paths.push({from, to, maxLength}); return this.band; },
            addWraps(_npc, bands) {
                bands.forEach(band => this.wraps.push(band));
                const wound = {id: 'w1', kind: 'cut', part: 'coat', coverage: this.coverage === undefined ? 0.9 : this.coverage,
                    heal: 0.25, bandaged: (this.coverage === undefined ? 0.9 : this.coverage) >= 0.8, bandageable: true};
                const newlyBandaged = !bandaged && wound.bandaged && this.cover !== false ? ['w1'] : [];
                bandaged = state.injuries[0].bandaged = wound.bandaged;
                return {wraps: bands.map((_, i) => 'r' + (i + 1)), covered: this.cover === false ? [] : ['w1'],
                    wounds: this.cover === false ? [] : [wound], newlyBandaged};
            },
            creditBandaged(_npc, ids) { return ids; },
            cooled: [], coolTargets: null,
            coolWounds(_npc, rest, reach, ticks) {
                this.cooled.push({rest, reach, ticks});
                return this.coolTargets || [];
            },
            removeWrapAt(_npc, rest) { this.removed.push(rest); return this.wraps.length ? {wrap: 'r1', uncovered: ['w1']} : null; },
            cleanBlood: (_npc, id, amount) => {
                if (id !== 'b1' || blood <= 0) return null;
                blood = Math.max(0, blood - amount);
                state.bloodStains[0].amount = blood;
                if (!blood) state.bloodStains = [];
                return state;
            }
        },
        restCareTools: {contact: () => true},
        bridgeFeedingFact: fact => facts.push(fact),
        // Doused water and water wiping reach the client through weather_wipe.js; record what the brush asks for.
        restSurfaceWater: {douses: [], wipes: 0, wipeLength: 0, wet: false, absorbed: 0, here: 0,
            douse(...args) { this.douses.push(args); return true; },
            wipe() { this.wipes++; return this.wipeLength ? {length: this.wipeLength, absorbed: this.absorbed} : null; },
            rainWetness() { return this.wet ? 1 : 0; }, waterAt() { return this.here; },
            isWet() { return this.wet; }}
    };
    if (options.wishes) global.cchatWishes = options.wishes
    const canvas = {CHANNEL_DIRT:1,CHANNEL_BLOOD:2,CHANNEL_PAINT:16,BRUSH_SPONGE:4,BRUSH_PEN:3,
        eraseCalls:[],paintCalls:[],wetCalls:[],hit:true,removedDirtAmount:0,removedBloodAmount:0,removedPaintAmount:0,removedPaintRgb:0,
        stampPaint(...args) { this.paintCalls.push(args); return {hitAny: () => true}; },
        stampFluid(...args) { this.wetCalls.push(args); },
        fluidPigment: key => key === 'minecraft:lava' ? 0xed691a : 0x5488be,
        eraseMask(...args) { this.eraseCalls.push(args); return {hitAny: () => this.hit,dirtCoverage: () => 0,
            removedDirt: () => this.removedDirtAmount, removedBlood: () => this.removedBloodAmount,
            removedPaint: () => this.removedPaintAmount, removedPaintRgb: () => this.removedPaintRgb}; }};
    const context = vm.createContext({global, console: {warn() {}, error: console.error}, JsonIO: {readString: () => JSON.stringify(config)},
        BlockEvents: {rightClicked: handler => { blockEvents.rightClicked = handler }},
        ItemEvents: {rightClicked: (id,handler) => { itemEvents[id] = handler }},
        Platform: {isLoaded: () => false},
        Java: {loadClass(name) {
            const simple = name.split(/[.$]/).pop();
            if (simple === 'SurfaceCanvasApi' && options.surfaceCanvasAvailable === false) throw Error('class is absent');
            return ({BlockPos, ClipContext, Block: {OUTLINE:'outline'}, Fluid: {SOURCE_ONLY:'source'}, InteractionHand: {MAIN_HAND:'main'},
                FluidTags: {WATER: 'water'}, SurfaceCanvasApi:canvas,
                EntityHitboxScale: {of: () => options.entityScale || 1},
                Vec3, Component, CompoundTag, DyeItem, BucketItem, Fluids: {EMPTY:'minecraft:empty'},
                ForgeRegistries: {FLUIDS:{getKey:String, tags: () => ({
                    getTag: tag => ({contains: fluid => tag === 'water' && fluid === 'minecraft:water'})
                })}}, UUID: {randomUUID: () => 'receipt-1'}})[simple];
        }},
        CreatureChatEvents: {onScriptUnload() {}}
    });
    load('startup_scripts/skin_paths.js',context);
    load('startup_scripts/surface_brush_state.js',context);
    load('server_scripts/cchat/actions/touch_tools_blocks.js',context);
    load('server_scripts/cchat/actions/injury_care.js',context);
    player.level = level;
    return {api: global.restInjuryCare, global, messages, facts, npc, player, state, canvas, surfaceTools, blockEvents, itemEvents, level, clips,
        water: global.restSurfaceWater, brush: global.restSurfaceBrush,
        get bandaged() { return bandaged; }, get blood() { return blood; }};
}

function load(script, context) {
    vm.runInContext(fs.readFileSync(path.join(root,'kubejs',script),'utf8'),context);
}

function sample(npc) {
    return {target: npc.uuid, model: modelId, materialName: model.skinMaterials[0], rest: [0, 14, 0]};
}

function rollStack(damage = 0) {
    return {id: 'kubejs:bandage', count: 1, damage,
        getDamageValue() { return this.damage; }, getMaxDamage() { return config.wounds.bandage.durability; },
        isEmpty() { return false; }, copyWithCount() { return this; }, setDamageValue(value) { this.damage = value; }};
}

function rollStack(damage = 0) {
    return {id: 'kubejs:bandage', count: 1, damage,
        getDamageValue() { return this.damage; }, getMaxDamage() { return config.wounds.bandage.durability; },
        isEmpty() { return false; }, copyWithCount() { return this; }, setDamageValue(value) { this.damage = value; }};
}
const node = (f, rest, extra = {}) => ({...sample(f.npc), rest, wrap: 'node', ...extra});

test('the bandage chain: each left click adds a connection point along the skin, right click lays it and wears the roll', () => {
    const f = setup(), battle = f.global.restBattleDamage, perUnit = config.wounds.bandage.perUnit;
    f.player.mainHandItem = rollStack(0);
    const drag = {id: 7, item: 'kubejs:bandage', stack: null};
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 10), false, 'a plain press does nothing');
    assert.equal(f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0]), 10), true);
    assert.match(f.messages.at(-1), /第一个连接点/);
    // Laying with one point only is refused.
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, 11), false);
    assert.match(f.messages.at(-1), /两个连接点/);
    assert.equal(f.api.contact(f.player, f.npc, drag, node(f, [1, 14, 0]), 12), true);
    assert.equal(f.api.contact(f.player, f.npc, drag, node(f, [1, 15, 0]), 13), true);
    assert.deepEqual(battle.paths.map(p => [p.from, p.to]), [[[0, 14, 0], [1, 14, 0]], [[1, 14, 0], [1, 15, 0]]], 'each segment from the last point');
    const max = Math.min(config.wounds.bandage.maxLength, config.wounds.bandage.durability / perUnit);
    assert.equal(battle.paths[0].maxLength, max);
    assert.ok(Math.abs(battle.paths[1].maxLength - (max - 1.3)) < 1e-9, 'the rest of the roll after the first segment');
    assert.match(f.messages.at(-1), /连接点 3 个 · 长 2\.6/);
    assert.equal(battle.wraps.length, 0, 'nothing laid before the right click');
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, 14), true);
    assert.ok(battle.wraps.length >= 1, 'laid as one chain');
    assert.equal(f.player.mainHandItem.damage, Math.ceil(2.6 * perUnit - 1e-6), 'worn by the whole length');
    assert.equal(drag.stack, f.player.mainHandItem);
    assert.match(f.messages.at(-1), /外褂的1处伤口 · 覆盖 90% · 愈合 25%/);
    assert.equal(f.facts.at(-1).outcome, 'WOUND_BANDAGED');
    // The chain is used up.
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, 15), false);
});

test('Shift + right click takes points back one by one until the chain is gone; cancel drops it at once', () => {
    const f = setup(), battle = f.global.restBattleDamage;
    f.player.mainHandItem = rollStack(0);
    const drag = {id: 8, item: 'kubejs:bandage'};
    f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0]), 10);
    f.api.contact(f.player, f.npc, drag, node(f, [1, 14, 0]), 11);
    f.api.contact(f.player, f.npc, drag, node(f, [1, 15, 0]), 12);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'undo'}, 13), true);
    assert.match(f.messages.at(-1), /收回了一段 · 连接点 2 个 · 长 1\.3/);
    f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'undo'}, 14);
    f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'undo'}, 15);
    assert.match(f.messages.at(-1), /取消/);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'undo'}, 16), false, 'nothing left to take back');
    f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0]), 17);
    f.api.contact(f.player, f.npc, drag, node(f, [1, 14, 0]), 18);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'cancel'}, 19), true);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, 20), false);
    assert.equal(battle.wraps.length, 0);
    assert.equal(f.player.mainHandItem.damage, 0);
});

test('a nearly empty roll stops taking points and is used up; partial cover and wraps on unhurt skin are reported', () => {
    const f = setup(), battle = f.global.restBattleDamage, perUnit = config.wounds.bandage.perUnit;
    const max = config.wounds.bandage.durability;
    f.player.mainHandItem = rollStack(max - 2);
    battle.band = {...battle.band, length: 2 / perUnit};
    battle.coverage = 0.5;
    const drag = {id: 9, item: 'kubejs:bandage'};
    f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0]), 10);
    f.api.contact(f.player, f.npc, drag, node(f, [1, 14, 0]), 11);
    assert.equal(battle.paths[0].maxLength, 2 / perUnit, 'cut where the roll runs out');
    assert.equal(f.api.contact(f.player, f.npc, drag, node(f, [2, 14, 0]), 12), false, 'no roll left for another segment');
    assert.match(f.messages.at(-1), /只够缠这么长/);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, 13), true);
    assert.equal(f.player.inventory.removed, 1, 'the roll is used up');
    assert.match(f.messages.at(-1), /覆盖 50% · 愈合 25% · 盖满 80% 才能全速愈合。 绷带用完了/);
    const g = setup(), other = g.global.restBattleDamage;
    other.cover = false;
    g.player.mainHandItem = rollStack(0);
    g.api.contact(g.player, g.npc, {id: 10, item: 'kubejs:bandage'}, node(g, [0, 14, 0]), 10);
    g.api.contact(g.player, g.npc, {id: 10, item: 'kubejs:bandage'}, node(g, [1, 14, 0]), 11);
    const d = {id: 11, item: 'kubejs:bandage'};
    g.api.contact(g.player, g.npc, d, node(g, [0, 14, 0]), 12);
    g.api.contact(g.player, g.npc, d, node(g, [1, 14, 0]), 13);
    g.api.contact(g.player, g.npc, d, {...sample(g.npc), wrap: 'end'}, 14);
    assert.match(g.messages.at(-1), /缠上了一段绷带。/);
    assert.equal(g.facts.length, 0);
});

test('connection points go on skin only and need a reachable path; a sneaking right click takes a laid wrap off', () => {
    const f = setup(), battle = f.global.restBattleDamage;
    f.player.mainHandItem = rollStack(0);
    const drag = {id: 12, item: 'kubejs:bandage'};
    assert.equal(f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0], {materialName: '外褂'}), 10), false);
    assert.match(f.messages.at(-1), /皮肤/);
    f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0]), 13);
    battle.band = null;
    assert.equal(f.api.contact(f.player, f.npc, drag, node(f, [5, 14, 0]), 14), false);
    assert.match(f.messages.at(-1), /没有连着的皮肤/);
    // Dragged points (auto) do not announce themselves.
    const said = f.messages.length;
    assert.equal(f.api.contact(f.player, f.npc, drag, node(f, [5, 14, 0], {auto: true}), 15), false);
    assert.equal(f.messages.length, said);
    assert.equal(f.player.mainHandItem.damage, 0, 'nothing laid, nothing worn');
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'remove'}, 16), false);
    battle.wraps.push({});
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), rest: [0.5, 14, 0], wrap: 'remove'}, 17), true);
    assert.deepEqual(battle.removed.at(-1), [0.5, 14, 0]);
    assert.match(f.messages.at(-1), /拆下/);
});

test('the body brush removes dirt, blood and paint, consumes durability, and rinses in source water', () => {
    const f = setup();
    f.player.mainHandItem = brushStack(9);
    const drag = {item: 'kubejs:body_brush', stack: null};
    f.canvas.removedDirtAmount = 0.25
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 20), true);
    assert.equal(f.player.mainHandItem.damage, 10);
    assert.equal(drag.stack, f.player.mainHandItem);
    assert.equal(f.canvas.eraseCalls.length, 1);
    assert.equal(f.canvas.eraseCalls[0][3], 19, 'the brush clears dirt, blood and paint channels together');
    assert.equal(f.facts[0].outcome, 'SPONGE_CLEAN');
    assert.equal(f.facts[0].itemName, '身体刷');
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 25), true,
        'continued cleaning remains active without charging durability on every sample');
    assert.equal(f.player.mainHandItem.damage, 10);
    assert.equal(f.facts.length, 1, 'one held cleaning action produces a single relationship receipt');
    f.canvas.removedDirtAmount = 0
    f.canvas.removedBloodAmount = .1
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 30), true);
    assert.equal(f.player.mainHandItem.damage, 11, 'durability advances once per ten game ticks of active cleaning');
    assert.equal(f.facts[1].outcome, 'BLOOD_CLEANED', 'blood or paint removal is distinguished from dirt cleaning');
    f.canvas.hit = false
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 40), false,
        'empty wiping does not consume durability');
    assert.equal(f.player.mainHandItem.damage, 11);
    assert.equal(f.api.canRefill(f.player, [1, 2, 3], [1, 2, 3]), true);
    assert.equal(f.api.refill(f.player, [1, 2, 3], [1, 2, 3], drag), true);
    assert.equal(f.player.mainHandItem.damage, 0);
    assert.equal(drag.stack, f.player.mainHandItem);
});

test('right-clicking a source-water block rinses the body brush outside item dragging', () => {
    const f = setup();
    f.player.mainHandItem = brushStack(12);
    let cancelled = false;
    f.blockEvents.rightClicked({player: f.player, item: f.player.mainHandItem,
        block: {pos: new BlockPos(1, 2, 3)}, cancel() { cancelled = true; }});
    assert.equal(f.player.mainHandItem.damage, 0);
    assert.equal(cancelled, true);
    assert.match(f.messages[0], /洗净并蘸水/);
    assert.equal(f.clips[0].fluid, 'source');
    assert.equal(f.clips[0].block, 'outline');
    assert.ok(Math.abs(f.clips[0].eye.distanceToSqr(f.clips[0].end) - 25) < 1e-10);
    const clean = setup();
    clean.player.mainHandItem = brushStack();
    cancelled = false;
    clean.itemEvents['kubejs:body_brush']({player: clean.player, hand:'main',
        cancel() { cancelled = true; }});
    assert.equal(cancelled, true);
    assert.match(clean.messages[0], /洗净并蘸水/);
});

test('rinsing requires a reachable, permitted water source at the first hit', () => {
    const f = setup(), held = f.player.mainHandItem = brushStack(12);
    const use = () => f.api.refill(f.player,[1,2,3],[1,2,3],{});
    for (const [property, bad] of [['hitPos',new BlockPos(1,2,2)],['source',false],['water',false],['editable',false],['loaded',false]]) {
        const previous = f.level[property];
        f.level[property] = bad;
        assert.equal(use(), false, property);
        f.level[property] = previous;
    }
    assert.equal(f.api.canRefill(f.player,[1,2,3],[1,2,4.2]),false,'forged point outside the block');
    assert.equal(f.api.canRefill(f.player,[1,2,9],[1,2,9]),false,'out of reach');
    f.level.source = false;
    f.itemEvents[held.id]({player:f.player, hand:'main', cancel() { assert.fail('flowing water consumed right-click'); }});
    assert.equal(held.damage,12);
});

test('a saturated brush paints the weighted pigment and water restores wet cleaning', () => {
    const f = setup(), held = f.player.mainHandItem = brushStack(93);
    const drag = {item: held.id, id: 2};
    const apply = (x,tick) => f.api.contact(f.player,f.npc,drag,
        {...sample(f.npc),rest:[x,14,0],stroke:'1/1',itemDragRadius:.027},tick);
    f.canvas.removedPaintAmount = 1;
    f.canvas.removedPaintRgb = 0xff0000;
    assert.equal(apply(0,10),true);
    f.canvas.removedPaintAmount = 3;
    f.canvas.removedPaintRgb = 0x0000ff;
    assert.equal(apply(.2,20),true);
    assert.equal(held.damage,95);
    assert.equal(held.getNbt().getCompound('RestSurfaceBrush').getInt('Rgb'),0x4000bf);
    assert.equal(apply(.4,21),true);
    assert.equal(f.canvas.paintCalls[0][10],.3,'collected pigment uses the same brush width as dye');
    assert.equal(f.canvas.paintCalls[0][12],0x4000bf);
    assert.deepEqual(f.canvas.paintCalls[0].slice(4,10),[.4,14,0,.4,14,0]);
    assert.equal(f.canvas.eraseCalls.length,2);
    assert.equal(f.api.refill(f.player,[1,2,3],[1,2,3],drag),true);
    f.canvas.hit = false;
    assert.equal(apply(.5,22),true);
    assert.equal(held.damage,0);
    assert.equal(held.getNbt().getCompound('RestSurfaceBrush').getDouble('Mass'),0);
    assert.equal(f.canvas.wetCalls.length,0,'water is never painted on as a blue film');
    assert.equal(f.water.douses.length,1,'a freshly rinsed brush soaks what it touches');
    assert.ok(f.water.douses[0][5] > .85);
    f.level.time += 300;
    assert.equal(f.brush.mode(f.player).key,'dry','the brush dries out after half a minute');
    assert.equal(apply(.6,23),false);
    assert.equal(f.water.douses.length,1);
});

test('graffiti width accounts for the target scale and stays within the canvas limit', () => {
    const f = setup({modelConfig: () => ({...model, renderScale: 2}), entityScale: 2});
    f.npc.isBaby = () => true;
    const held = f.player.mainHandItem = brushStack();
    const drag = {item: held.id, id: 101};
    f.player.offHandItem = {id: 'minecraft:red_dye', getItem: () => new DyeItem(0xff0000)};
    function stamp(radius) {
        assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), itemDragRadius: radius}, 10), true);
        return f.canvas.paintCalls.at(-1)[10];
    }
    assert.ok(Math.abs(stamp(.036) - .2) < 1e-12);
    assert.equal(stamp(.5), .45);
    for (const invalid of [undefined, 0, -1, NaN, Infinity, '.036']) assert.equal(stamp(invalid), .14);
});

test('dye and liquid bucket modes use the live offhand and do not change the brush load', () => {
    const f = setup(), held = f.player.mainHandItem = brushStack(12);
    const drag = {item:held.id,id:3};
    const apply = (x,tick,stroke = '1/1') => f.api.contact(f.player,f.npc,drag,{...sample(f.npc),rest:[x,14,0],stroke},tick);
    f.player.offHandItem = {id:'minecraft:red_dye',getItem:() => new DyeItem(0xff0000)};
    assert.equal(apply(0,10),true);
    assert.equal(apply(2,11),true);
    assert.deepEqual(f.canvas.paintCalls[1].slice(4,10),[0,14,0,2,14,0]);
    assert.equal(apply(2.2,12,'1/2'),true);
    assert.deepEqual(f.canvas.paintCalls[2].slice(4,10),[2.2,14,0,2.2,14,0]);
    f.player.offHandItem = {id:'minecraft:lava_bucket',getItem:() => new BucketItem('minecraft:lava')};
    assert.equal(apply(2.4,13),true);
    assert.equal(apply(2.42,14),true);
    assert.equal(f.canvas.wetCalls.length,1,'keeping the brush still does not build up color');
    assert.equal(f.canvas.wetCalls[0][3],'minecraft:lava');
    assert.equal(f.canvas.wetCalls[0][12],.08);
    assert.equal(held.damage,12);
    assert.equal(f.canvas.eraseCalls.length,0);
});

test('server and client tool registries recognize only the body-brush ID', () => {
    const f = setup(), descriptor = f.surfaceTools.body_brush
    assert.equal(descriptor.containerRefill, true)
    assert.equal(descriptor.match('kubejs:body_brush'), true)
    assert.equal(descriptor.match('kubejs:cleaning_brush'), false)
    assert.equal(descriptor.match('kubejs:blood_cleaner'), false)
    assert.equal(descriptor.match('kubejs:graffiti_brush'), false)

    const clientTools = Object.create(null)
    const client = vm.createContext({global: {restSurfaceBrush:f.global.restSurfaceBrush, restSurfaceToolBusClient: {
        register: (key, value) => { clientTools[key] = value }, unregister: key => { delete clientTools[key] }
    }}, Java:{loadClass:() => ({getInstance:() => ({player:f.player})})}, JsonIO: {readString: () => JSON.stringify(config)},
        ClientEvents: {loggedOut() {}}, ItemEvents: {tooltip() {}}})
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/surface_care_tools.js'), 'utf8'), client)
    const clientDescriptor = clientTools.surface_brush
    assert.equal(clientDescriptor.match('kubejs:body_brush'), true)
    assert.equal(clientDescriptor.match('kubejs:cleaning_brush'), false)
    assert.equal(clientDescriptor.match('kubejs:blood_cleaner'), false)
    assert.equal(clientDescriptor.match('kubejs:graffiti_brush'), false)
    // Cold items are their own tool (the client side lives in bandage_tool.js, with the wound outline).
    assert.equal(f.surfaceTools.cold_compress.match('minecraft:snowball'), true)
});

test('Forge remaps the old cleaning brush to the registered body brush', () => {
    const oldBrush = 'kubejs:cleaning_brush';
    const bodyBrush = {id: 'kubejs:body_brush'};
    const registryKey = {};
    const changes = [];
    let handleMissingMappings;
    const context = {
        global: {},
        ResourceLocation: class {
            constructor(id) { this.id = id; }
        },
        Java: {loadClass(name) {
            if (name.endsWith('.KubeJS')) return {getStartupScriptManager: () => ({firstLoad: true})};
            if (name.endsWith('$Keys')) return {ITEMS: registryKey};
            if (name.endsWith('.ForgeRegistries')) return {ITEMS: {getValue(key) {
                assert.equal(key.id, bodyBrush.id);
                return bodyBrush;
            }}};
            if (name === 'java.util.ArrayList') return class {
                constructor(values) { this.values = values; }
                size() { return this.values.length; }
                get(index) { return this.values[index]; }
            };
            return {};
        }},
        ForgeEvents: {onEvent(name, callback) {
            assert.equal(name, 'net.minecraftforge.registries.MissingMappingsEvent');
            handleMissingMappings = callback;
        }}
    };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'kubejs/startup_scripts/surface_brush_state.js'), 'utf8'), context);
    handleMissingMappings({getMappings(key, namespace) {
        assert.equal(key, registryKey);
        assert.equal(namespace, 'kubejs');
        return [oldBrush, 'kubejs:graffiti_brush', 'kubejs:other_item'].map(id => ({
            getKey: () => id,
            remap: item => changes.push([id, item]),
            ignore: () => changes.push([id, 'ignored']),
        }));
    }});
    assert.deepEqual(changes, [[oldBrush, bodyBrush], ['kubejs:graffiti_brush', 'ignored']]);
});

test('the body brush is admitted as a refill container and forwards hover/use to injury care', () => {
    const checkContainerUse = [], clientPackets = [], playerResponses = [], serverPackets = [], receivers = {};
    const pos = {getX: () => 1, getY: () => 2, getZ: () => 3, equals(other) { return other === pos; }};
    const blockHit = {getBlockPos: () => pos, getLocation: () => ({x: () => 1, y: () => 2, z: () => 3})};
    const stack = {id: 'kubejs:body_brush', count: 1, damage: 12, isEmpty: () => false,
        isEdible: () => false, getUseDuration: () => 0, copyWithCount() { return this; },
        getHoverName: () => ({getString: () => '身体刷'}), getDamageValue() { return this.damage; },
        getMaxDamage: () => 96, setDamageValue(value) { this.damage = value; }};
    const player = {uuid: 'player', inventory: {selected: 0}, inventoryMenu: {broadcastChanges() {}},
        mainHandItem: stack, isAlive: () => true, isSpectator: () => false,
        sendData: (channel, data) => {
            const sent = {channel, value: JSON.parse(data.json)};
            if (channel === 'rest:feeding_input') clientPackets.push(sent);
            else playerResponses.push(sent);
        }};
    class Body { focusEntityId() { return null; } }
    class Player {}
    const mc = {player, screen: new Body(), level: {entitiesForRendering: () => ({iterator: () => ({hasNext: () => false})})}};
    const dragClient = {checkContainerUse: (session, enabled) => checkContainerUse.push([session, enabled]),
        offerBlockAction() {}, resolveBlockAction() {}, finishSession() {}, nextPortion() { return false; }};
    const clientClasses = {DragClient: dragClient, Minecraft: {getInstance: () => mc}, BodyInteractionScreen: Body,
        ModelMorphPreviewApi: {releaseOwned() {}, setOwned() {}}, Player, Screen: {hasAltDown: () => false,
            hasShiftDown: () => false, hasControlDown: () => false}, EntityBoneAttachmentApi: {findWorldTransform() { return {orElse: () => null}; }},
        NearbyMmdEntities: {}, ModelCatalogEntry: {folderNameForId: String}, Vector3d: class {},
        Stage: {AFTER_ENTITIES: 'after'}};
    const clientReceivers = {};
    const clientTool = {id:'injury_care',containerRefill:true,needsProbe:true,allowSleeping:true,
        match: id => id === 'kubejs:body_brush',hint: () => '',onFrame() {},onClear() {},onRelease() {}};
    const clientContext = vm.createContext({global: {restSurfaceToolBusClient:{resolve:() => clientTool}}, console, Date,
        Java: {loadClass: name => clientClasses[name.split(/[.$]/).pop()]}, Platform: {isLoaded: () => false},
        ClientEvents: {tick() {}, loggedOut() {}},
        NetworkEvents: {dataReceived: (channel, fn) => { clientReceivers[channel] = fn; }}});
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/touch_tools.js'), 'utf8'), clientContext);

    let refills = 0;
    const serverTool = {id:'injury_care',containerRefill:true,allowSleeping:true,match:id => id === 'kubejs:body_brush',
        canRefill: () => false, refill: () => { refills++; stack.damage = 0; return true; },onSample() {}};
    const global = {restSurfaceToolBus:{resolve:() => serverTool}};
    class Living {}
    class Vec3 { constructor(x, y, z) { Object.assign(this, {x, y, z}); } }
    const server = {tickCount: 10};
    player.level = {getEntity: () => null};
    const serverClasses = {UUID: {randomUUID: () => 'care-epoch', fromString: String}, LivingEntity: Living,
        BodyInteractionApi: {canReach: () => true, entityReach: () => 4}, Vec3, ClipContext: class {},
        Block: {}, Fluid: {}, ParticleTypes: {}, SoundEvents: {}, ItemParticleOption: class {},
        ItemStack: {isSameItemSameTags: (a, b) => a.id === b.id}, ForgeEventFactory: {}, InteractionHand: {MAIN_HAND: 'main'}};
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/touch_tools.js'), 'utf8'),
        vm.createContext({global, console: {info() {}}, JsonIO: {read: () => ({})},
            Java: {loadClass: name => serverClasses[name.split(/[.$]/).pop()]},
            PlayerEvents: {loggedIn() {}, loggedOut() {}}, ServerEvents: {tick() {}},
            NetworkEvents: {dataReceived: (channel, fn) => { receivers[channel] = fn; }}}));
    receivers['rest:feeding_hello']({server, player});
    clientReceivers['rest:feeding_offer'](packet({epoch: 'care-epoch', containers: [], profiles: {}, mouthGrace: 5, mouthEdge: 1.2}));

    const tool = clientContext.global.restFeedingClient;
    const contact = action => tool.contact({getAction: () => action, getSession: () => 7, getStack: () => stack,
        getBlockHit: () => blockHit, getSurface: () => null, getTick: () => 1, getProbe: () => null});
    contact('START');
    contact('TICK');
    assert.deepEqual(checkContainerUse, [[7, true]]);
    contact('BLOCK_USE');
    for (const sent of clientPackets) {
        serverPackets.push(sent.value.phase);
        receivers['rest:feeding_input']({server, player, ...packet(sent.value)});
        for (const response of playerResponses.splice(0)) {
            const channel = response.channel;
            if (clientReceivers[channel]) clientReceivers[channel](packet(response.value));
        }
    }
    assert.ok(serverPackets.includes('block_hover'));
    assert.ok(serverPackets.includes('block'));
    assert.equal(refills, 1);
    assert.equal(stack.damage, 0);
});

test('care items are craftable, the bandage roll, body brush and ointment jar have durability, and no recipe consumes a sponge', () => {
    const registered = {};
    const startup = vm.createContext({JsonIO: {read: file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))},
        StartupEvents: {registry(type, fn) {
        assert.equal(type, 'item');
        fn({create(id) {
            const item = registered[id] = {};
            const builder = {
                displayName(value) { item.name = value; return this; },
                maxStackSize(value) { item.stackSize = value; return this; },
                maxDamage(value) { item.maxDamage = value; return this; },
                modelJson(value) { item.model = value; return this; }
            };
            return builder;
        }});
    }}});
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/startup_scripts/injury_care_items.js'), 'utf8'), startup);
    assert.equal(registered.bandage.name, '绷带');
    // A roll: one per slot, worn by the length it lays.
    assert.equal(registered.bandage.stackSize, 1);
    assert.equal(registered.bandage.maxDamage, config.wounds.bandage.durability);
    assert.equal(registered.body_brush.name, '身体刷');
    assert.equal(registered.body_brush.maxDamage, 96);
    assert.deepEqual(Object.keys(registered).sort(), ['bandage', 'body_brush', 'ointment']);
    assert.equal(registered.ointment.name, '药膏');
    assert.equal(registered.ointment.stackSize, 1);
    assert.equal(registered.ointment.maxDamage, config.wounds.salve.durability);
    assert.ok(registered.ointment.model.elements.length >= 3, 'a jar, its salve and a lid');
    assert.ok(registered.bandage.model.elements.length > 0);
    const brushModel = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/assets/kubejs/models/item/body_brush.json'), 'utf8'));
    const back = brushModel.elements.find(element => element.name === 'Back center');
    const pad = brushModel.elements.find(element => element.name === 'Bristles center');
    const handle = brushModel.elements.find(element => element.name === 'Handle');
    const neck = brushModel.elements.find(element => element.name === 'Back neck');
    assert.ok(handle.to[1] - handle.from[1] > 2 * (back.to[0] - back.from[0]));
    assert.equal(handle.from[1], neck.to[1], 'the handle extends from the end of the back');
    assert.equal(handle.to[2], back.to[2], 'the handle runs in the plane of the back');
    assert.equal(pad.to[2], back.from[2], 'short bristles sit against the back');
    const brushEnd = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/assets/kubejs/itemdrag/work_ends/body_brush.json'), 'utf8'));
    assert.deepEqual(brushEnd.tip, [(pad.from[0] + pad.to[0]) / 2, (pad.from[1] + pad.to[1]) / 2, pad.from[2]]);
    assert.deepEqual(brushEnd.base, [brushEnd.tip[0], brushEnd.tip[1], back.to[2]], 'press along the bristle face normal');
    const jarEnd = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/assets/kubejs/itemdrag/work_ends/ointment.json'), 'utf8'));
    assert.ok(jarEnd.tip[1] > jarEnd.base[1], 'the jar dabs with its mouth');
    const bandageRecipe = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/data/kubejs/recipes/bandage.json'), 'utf8'));
    const cleanerRecipe = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/data/kubejs/recipes/body_brush.json'), 'utf8'));
    const recipes = [];
    vm.runInNewContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/items/recipes.js'), 'utf8'), {
        ServerEvents: {recipes: fn => fn({custom() {}, shapeless: (result, ingredients) => ({id: id => recipes.push([id, result, [...ingredients]])})})}
    });
    assert.deepEqual(recipes, [['kubejs:ointment', 'kubejs:ointment', ['minecraft:honey_bottle', '#minecraft:small_flowers', 'minecraft:bowl']]]);
    const recipeIds = ['kubejs:bandage', 'kubejs:body_brush', 'kubejs:ointment'];
    assert.equal(bandageRecipe.result.item, 'kubejs:bandage');
    assert.equal(bandageRecipe.result.count, 1);
    assert.equal(cleanerRecipe.result.item, 'kubejs:body_brush');
    assert.notEqual(bandageRecipe.result.item, 'minecraft:bandage');
    assert.notEqual(cleanerRecipe.result.item, 'minecraft:blood_cleaner');
    assert.equal(new Set(recipeIds).size, recipeIds.length);
    assert.ok(recipeIds.every(id => id.indexOf('minecraft:') !== 0), 'care recipe IDs use the kubejs namespace and cannot shadow vanilla IDs');
    assert.equal(JSON.stringify(cleanerRecipe).includes('minecraft:sponge'), false);
});

test('an offhand water bucket keeps the brush soaked: it wets like rain and still cleans', () => {
    const f = setup(), held = f.player.mainHandItem = brushStack(12);
    const drag = {item: held.id, id: 5};
    f.player.offHandItem = {id: 'minecraft:water_bucket', getItem: () => new BucketItem('minecraft:water')};
    assert.equal(f.brush.mode(f.player).key, 'soaked');
    f.global.restBattleDamage.coolTargets = [{id: 'w1', kind: 'bruise'}];
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), material: 4, rest: [0, 14, 0], stroke: '1/1'}, 10), true);
    assert.equal(f.canvas.wetCalls.length, 0);
    assert.equal(f.water.douses.length, 1);
    assert.equal(f.water.douses[0][5], 1);
    assert.equal(f.canvas.eraseCalls.length, 1, 'a soaked brush also cleans');
    assert.equal(f.water.wipes, 0, 'a soaked brush never dries');
    assert.equal(f.facts.filter(fact => fact.outcome === 'WOUND_COOLED').length, 1);
});

test('a dry brush wipes water off a wet NPC and grows wetter until it starts wetting instead', () => {
    const f = setup(), held = f.player.mainHandItem = brushStack(0);
    const drag = {item: held.id, id: 6};
    f.canvas.hit = false;
    f.water.wet = true;
    f.water.wipeLength = 2;
    assert.equal(f.brush.mode(f.player).key, 'dry');
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), material: 4, stroke: '1/1'}, 10), true,
        'wiping water counts as work even with nothing to erase');
    assert.ok(Math.abs(f.brush.wetness(held, f.level.time) - .06) < 1e-9);
    for (let i = 0; i < 9; i++) f.api.contact(f.player, f.npc, drag, {...sample(f.npc), material: 4, stroke: '1/1'}, 11 + i);
    assert.equal(f.brush.mode(f.player).key, 'wet');
    const wipes = f.water.wipes;
    f.api.contact(f.player, f.npc, drag, {...sample(f.npc), material: 4, rest: [.5, 14, 0], stroke: '1/1'}, 30);
    assert.equal(f.water.wipes, wipes, 'a wet brush no longer dries');
    assert.equal(f.water.douses.length, 1);
    f.water.wet = false;
    const dry = setup(), dryHeld = dry.player.mainHandItem = brushStack(0);
    dry.canvas.hit = false;
    dry.water.wipeLength = 2;
    dry.api.contact(dry.player, dry.npc, {item: dryHeld.id, id: 7}, {...sample(dry.npc), material: 4}, 10);
    assert.equal(dry.brush.wetness(dryHeld, dry.level.time), 0, 'wiping a dry NPC does not wet the brush');
});

test('only real water wets a dry brush, and wet grime erases more strongly', () => {
    const f = setup(), held = f.player.mainHandItem = brushStack(0);
    const drag = {item: held.id, id: 8};
    f.canvas.hit = false;
    f.water.wipeLength = 2;
    f.water.absorbed = .5;
    f.api.contact(f.player, f.npc, drag, {...sample(f.npc), material: 4}, 10);
    assert.ok(Math.abs(f.brush.wetness(held, f.level.time) - .06) < 1e-9, 'soaked-up doused water wets the brush');
    f.canvas.hit = true;
    f.water.absorbed = 0;
    f.water.here = 0;
    f.api.contact(f.player, f.npc, drag, {...sample(f.npc), material: 4}, 20);
    const dryStrength = f.canvas.eraseCalls.at(-1)[12];
    f.water.here = 1;
    f.api.contact(f.player, f.npc, drag, {...sample(f.npc), material: 4}, 30);
    const wetStrength = f.canvas.eraseCalls.at(-1)[12];
    assert.equal(dryStrength, .55);
    assert.ok(Math.abs(wetStrength - .9) < 1e-9);
});

test('the bandage works on a model whose parts live in its own folder, not in battle_damage.json', () => {
    const elsewhere = 'a model kept in its folder';
    assert.equal(config.models[elsewhere], undefined);
    const f = setup({modelName: elsewhere, modelConfig: name => name === elsewhere ? model : null});
    f.player.mainHandItem = rollStack(0);
    const drag = {id: 21, item: 'kubejs:bandage'}, at = {...sample(f.npc), model: elsewhere};
    assert.equal(f.api.contact(f.player, f.npc, drag, {...at, wrap: 'node'}, 10), true);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...at, rest: [1, 14, 0], wrap: 'node'}, 11), true);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...at, wrap: 'end'}, 12), true);
    assert.ok(f.global.restBattleDamage.wraps.length >= 1);
    // A model nobody knows is declined with a reason instead of silently.
    const g = setup({modelName: elsewhere, modelConfig: () => null});
    g.player.mainHandItem = rollStack(0);
    assert.equal(g.api.contact(g.player, g.npc, {id: 22, item: 'kubejs:bandage'}, {...at, wrap: 'node'}, 10), false);
});

test('in creative the roll lays a full-length chain and does not wear', () => {
    const f = setup(), battle = f.global.restBattleDamage;
    f.player.isCreative = () => true;
    f.player.mainHandItem = rollStack(config.wounds.bandage.durability - 1);
    const drag = {id: 31, item: 'kubejs:bandage'};
    f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0]), 10);
    f.api.contact(f.player, f.npc, drag, node(f, [1, 14, 0]), 11);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, 12), true);
    assert.equal(battle.paths[0].maxLength, config.wounds.bandage.maxLength, 'not cut short by the worn roll');
    assert.equal(f.player.mainHandItem.damage, config.wounds.bandage.durability - 1, 'no wear');
    assert.equal(f.player.inventory.removed || 0, 0, 'not used up');
});

test('the wrap message names where on the body it lies, from the bones under its first and last points', () => {
    const f = setup();
    f.global.cchatPmxBodyPart = (material, bone) => ({'左足首': '左脚踝', '左ひざ': '左膝盖'})[bone] || '';
    f.player.mainHandItem = rollStack(0);
    const drag = {id: 41, item: 'kubejs:bandage'};
    const lay = (first, last) => {
        f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0], first ? {bone: first} : {}), 10);
        f.api.contact(f.player, f.npc, drag, node(f, [1, 14, 0], last ? {bone: last} : {}), 11);
        f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, 12);
    };
    lay('左ひざ', '左足首');
    assert.match(f.messages.at(-1), /左膝盖到左脚踝的1处伤口/);
    assert.equal(f.facts.at(-1).region, '左膝盖到左脚踝');
    lay('左足首', '左足首');
    assert.match(f.messages.at(-1), /缠住了左脚踝的1处伤口/);
    // Without bones: the garment label as before.
    lay(null, null);
    assert.match(f.messages.at(-1), /外褂的1处伤口/);
});

test('cold items cool burns and bruises, melt after their contact frames, and say so when there is nothing to cool', () => {
    const f = setup(), battle = f.global.restBattleDamage, lasts = config.wounds.cold.items['minecraft:snowball'];
    f.player.mainHandItem = {id: 'minecraft:snowball', count: 2, isEmpty() { return this.count <= 0; }, copyWithCount() { return this; }};
    const drag = {id: 51, item: 'minecraft:snowball'};
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 10), false);
    assert.match(f.messages.at(-1), /只对烫伤和瘀伤/);
    assert.equal(f.facts.length, 0);
    battle.coolTargets = [{id: 'w2', kind: 'burn', heal: 0.4, cooledUntil: f.level.time + 200}];
    for (let i = 0; i < lasts; i++) assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 11 + i), true);
    assert.equal(battle.cooled.at(-1).ticks, config.wounds.cold.gainTicks);
    assert.equal(f.player.inventory.removed, 1, 'one snowball melted');
    assert.deepEqual(f.facts.map(fact => [fact.outcome, fact.item]), [['WOUND_COOLED', drag.item]]);
    const fixtures = [], memories = [];
    const context = {global: {}, Utils: {server: {tickCount: 100}}, ServerEvents: {tick() {}},
        CreatureChatEvents: {onScriptUnload() {}, registerPerceptionProducer: () => ({isSuccess: () => true}),
            beginPlayerObservation: () => ({recognizedName: () => 'Alex', record: (...args) => memories.push(args)}),
            emitPerceptionFixture(npc, json) { fixtures.push(JSON.parse(json)); return {isSuccess: () => true}; }}};
    vm.runInNewContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/bridge_feeding_fact.js'), 'utf8'), context);
    context.global.bridgeFeedingFact(f.facts[0]);
    context.global.bridgeFeedingFact(f.facts[0]);
    assert.equal(fixtures.length, 1);
    assert.equal(fixtures[0].playerId, f.facts[0].player);
    assert.equal(fixtures[0].payload.latest, 'WOUND_COOLED');
    assert.match(fixtures[0].summary, /冷敷/);
    assert.equal(memories.length, 1);
    assert.match(f.messages.at(-1), /冷敷中 · 1处 · 愈合 40% · 能凉 10 秒 · 化掉了一个/);
});

// ---- care settlement: credited once, miscare, ointment, lucidity defer, wishes ----
function ointmentStack(damage = 0) {
    return {id: 'kubejs:ointment', count: 1, damage,
        getDamageValue() { return this.damage; }, getMaxDamage() { return config.wounds.salve.durability; },
        isEmpty() { return this.count <= 0; }, copyWithCount() { return this; }, setDamageValue(value) { this.damage = value; }};
}
function lay(f, drag, at) {
    f.api.contact(f.player, f.npc, drag, node(f, [0, 14, 0]), at);
    f.api.contact(f.player, f.npc, drag, node(f, [1, 14, 0]), at + 1);
    return f.api.contact(f.player, f.npc, drag, {...sample(f.npc), wrap: 'end'}, at + 2);
}

test('a wound counts as bandaged once: only its first full wrapping is reported, a partial wrap or a second one is not', () => {
    const f = setup(), battle = f.global.restBattleDamage, credited = new Set();
    battle.creditBandaged = (_npc, ids) => ids.filter(id => !credited.has(id) && credited.add(id));
    f.player.mainHandItem = rollStack(0);
    battle.coverage = 0.5;
    assert.equal(lay(f, {id: 20, item: 'kubejs:bandage'}, 10), true);
    assert.equal(f.facts.filter(fact => fact.outcome === 'WOUND_BANDAGED').length, 0, 'half covered is not bandaged yet');
    battle.coverage = 0.9;
    lay(f, {id: 21, item: 'kubejs:bandage'}, 20);
    assert.equal(f.facts.filter(fact => fact.outcome === 'WOUND_BANDAGED').length, 1);
    // Taken off and laid again: the same wound is not credited twice.
    lay(f, {id: 22, item: 'kubejs:bandage'}, 30);
    assert.equal(f.facts.filter(fact => fact.outcome === 'WOUND_BANDAGED').length, 1);
});

test('miscare: a wrap over a bruise only, a bandage off a healing wound, a dry brush scrubbing a cut', () => {
    const f = setup(), battle = f.global.restBattleDamage;
    f.player.mainHandItem = rollStack(0);
    battle.addWraps = function (_npc, bands) {
        bands.forEach(band => this.wraps.push(band));
        return {wraps: ['r1'], covered: ['w2'], wounds: [{id: 'w2', kind: 'bruise', part: 'coat', coverage: 1, heal: 0, bandaged: false, bandageable: false}]};
    };
    lay(f, {id: 30, item: 'kubejs:bandage'}, 10);
    assert.deepEqual(f.facts.map(fact => [fact.outcome, fact.penalty]), [['WOUND_MISCARE', 3]]);
    // Off a wound still under care (removeWrapAt reports it uncovered).
    f.api.contact(f.player, f.npc, {id: 31, item: 'kubejs:bandage'}, {...sample(f.npc), rest: [0.5, 14, 0], wrap: 'remove'}, 20);
    assert.deepEqual(f.facts.at(-1).outcome, 'WOUND_MISCARE');
    assert.equal(f.facts.at(-1).penalty, 4);
    // A dry brush straight over a cut: once per drag.
    const g = setup(), drag = {id: 32, item: 'kubejs:body_brush'};
    g.player.mainHandItem = brushStack();
    g.global.restBattleDamage.woundsAt = () => [{id: 'w1', kind: 'cut'}];
    g.api.contact(g.player, g.npc, drag, sample(g.npc), 10);
    g.api.contact(g.player, g.npc, drag, sample(g.npc), 11);
    assert.equal(g.facts.filter(fact => fact.outcome === 'WOUND_MISCARE').length, 1);
    assert.match(g.messages.join('\n'), /别用干刷子硬刷/);
    // A dry brush can also irritate a bruise.
    const h = setup();
    h.player.mainHandItem = brushStack();
    h.global.restBattleDamage.woundsAt = () => [{id: 'w1', kind: 'bruise'}];
    h.api.contact(h.player, h.npc, {id: 33, item: 'kubejs:body_brush'}, sample(h.npc), 10);
    assert.equal(h.facts.filter(fact => fact.outcome === 'WOUND_MISCARE').length, 1);
});

test('ointment salves wounds not bandaged yet, reports once per drag, wears the jar and leaves a fading sheen only', () => {
    const f = setup(), battle = f.global.restBattleDamage, calls = [];
    assert.equal(f.api.kind('kubejs:ointment'), 'ointment');
    assert.ok(f.surfaceTools.ointment && f.surfaceTools.ointment.careTool && f.surfaceTools.ointment.allowSleeping);
    let result = {salved: [], covered: 1};
    battle.salveWounds = (...args) => { calls.push(args); return result; };
    f.player.mainHandItem = ointmentStack(0);
    const drag = {id: 40, item: 'kubejs:ointment'};
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 10), false);
    assert.match(f.messages.at(-1), /包扎前涂/);
    result = {salved: [{id: 'w1', kind: 'cut', heal: 0.2, salvedUntil: 1000 + 6000}], covered: 0};
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 20), true);
    assert.equal(f.api.contact(f.player, f.npc, drag, {...sample(f.npc), rest: [0.2, 14, 0]}, 21), true);
    assert.equal(calls[0][2], config.wounds.salve.reach);
    assert.equal(f.facts.filter(fact => fact.outcome === 'WOUND_SALVED').length, 1, 'once per drag and NPC');
    assert.equal(f.player.mainHandItem.damage, 1, 'one point per half second of rubbing');
    assert.match(f.messages.at(-1), /涂药中 · 1处 · 愈合 20% · 药效 300 秒/);
    const sheen = f.canvas.wetCalls.at(-1);
    assert.equal(sheen[3], 'minecraft:water');
    assert.equal(sheen[12], 0, 'no pigment residue');
    assert.equal(sheen[11], config.wounds.salve.sheenRgb);
    // Nothing there to salve.
    result = {salved: [], covered: 0};
    assert.equal(f.api.contact(f.player, f.npc, {id: 41, item: 'kubejs:ointment'}, sample(f.npc), 30), false);
    assert.match(f.messages.at(-1), /没有伤口可以涂药/);
});

test('care while she is not lucid waits for her to come round; without the lucidity API it settles at once', () => {
    const deferred = [], wishActions = [];
    const f = setup({wishes: {reportAction: (player, npc, kind) => wishActions.push([player, npc, kind])}});
    f.global.restBattleDamage.salveWounds = () => ({salved: [{id: 'w1', kind: 'burn', heal: 0, salvedUntil: 7000}], covered: 0});
    f.global.restLucidity = () => ({tier: 'unconscious'});
    f.global.restLucidityDefer = (npc, player, item) => deferred.push({npc, player, item});
    f.player.mainHandItem = ointmentStack(0);
    f.api.contact(f.player, f.npc, {id: 50, item: 'kubejs:ointment'}, sample(f.npc), 10);
    assert.equal(f.facts.length, 0, 'not settled yet');
    assert.deepEqual(wishActions, [[f.player, f.npc, 'WOUND_SALVED']], 'the physical result completes the wish before waking');
    assert.equal(deferred.length, 1);
    assert.equal(deferred[0].item.outcome, 'WOUND_SALVED');
    assert.equal(deferred[0].item.visibleResult, true, 'she sees the salved wound when she wakes');
    assert.equal(deferred[0].item.entry.outcome, 'WOUND_SALVED');
    assert.equal(deferred[0].item.entry.wishReported, true);
    assert.equal(deferred[0].npc, f.npc);
    // A cold compress she will only half remember.
    f.global.restBattleDamage.coolTargets = [{id: 'w1', heal: 0.1, cooledUntil: 1200}];
    f.player.mainHandItem = {id: 'minecraft:ice', count: 4, isEmpty() { return false; }, copyWithCount() { return this; }};
    f.api.contact(f.player, f.npc, {id: 51, item: 'minecraft:ice'}, sample(f.npc), 20);
    assert.equal(deferred.at(-1).item.outcome, 'WOUND_COOLED');
    assert.equal(deferred.at(-1).item.visibleResult, false);
    // Lucid: settled at once.
    f.global.restLucidity = () => ({tier: 'lucid'});
    f.player.mainHandItem = ointmentStack(0);
    f.api.contact(f.player, f.npc, {id: 52, item: 'kubejs:ointment'}, sample(f.npc), 30);
    assert.equal(f.facts.at(-1).outcome, 'WOUND_SALVED');
    // No lucidity script: always at once.
    const g = setup();
    g.global.restBattleDamage.salveWounds = () => ({salved: [{id: 'w1', kind: 'burn', heal: 0, salvedUntil: 7000}], covered: 0});
    g.player.mainHandItem = ointmentStack(0);
    g.api.contact(g.player, g.npc, {id: 53, item: 'kubejs:ointment'}, sample(g.npc), 10);
    assert.equal(g.facts.at(-1).outcome, 'WOUND_SALVED');
});

test('wounds raise wishes: an open cut asks for a bandage, a burn or bruise for cooling or salve', () => {
    const providers = {}, wishes = [];
    const f = setup({wishes: {registerStateProvider: (id, fn) => { providers[id] = fn; }, registerNpcWish: wish => wishes.push(wish)}});
    assert.ok(providers.injury_care, 'its own provider id (battle_damage is the mending one)');
    assert.deepEqual(wishes.map(w => [w.id, w.triggerCondition, w.completeActions.join('/')]),
        [['rest:npc_bandage_wound', 'WOUND_OPEN', 'WOUND_BANDAGED'], ['rest:npc_soothe_wound', 'WOUND_SORE', 'WOUND_COOLED/WOUND_SALVED']]);
    f.state.injuries = [{id: 'w1', kind: 'cut', bandaged: false}];
    assert.deepEqual(JSON.parse(JSON.stringify(providers.injury_care(f.npc))), {woundOpen: true, woundSore: false});
    f.state.injuries = [{id: 'w1', kind: 'cut', bandaged: true}, {id: 'w2', kind: 'burn', bandaged: false}];
    assert.deepEqual(JSON.parse(JSON.stringify(providers.injury_care(f.npc))), {woundOpen: false, woundSore: true});
    f.state.injuries = [];
    assert.deepEqual(JSON.parse(JSON.stringify(providers.injury_care(f.npc))), {woundOpen: false, woundSore: false});
});
