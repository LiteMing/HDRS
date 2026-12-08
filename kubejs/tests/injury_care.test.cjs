const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/battle_damage.json'), 'utf8'));
const modelId = '博麗霊夢 ver3.00 · 触摸与战损';
const model = config.models[modelId];

function packet(message) { return {data: {getString: () => JSON.stringify(message)}}; }

class BlockPos {
    constructor(x, y, z) { Object.assign(this, {x, y, z}); }
}
class Vec3 {
    constructor(x, y, z) { Object.assign(this, {x, y, z}); }
    distanceToSqr(point) { return (this.x - point.x) ** 2 + (this.y - point.y) ** 2 + (this.z - point.z) ** 2; }
}
class Component {
    static literal(text) { return text; }
}

function setup(options = {}) {
    const messages = [];
    const facts = [];
    const surfaceTools = Object.create(null)
    const blockEvents = Object.create(null)
    let bandaged = false, blood = 0.8;
    const state = {model: '博麗霊夢 ver3.00 · 触摸与战损', parts: {coat: {label: '外褂'}},
        injuries: [{id: 'w1', part: 'coat', center: [0, 14, 0], radii: [0.4, 0.2, 0.2], bandaged: false}],
        bloodStains: [{id: 'b1', part: 'coat', center: [0, 14, 0], radii: [0.5, 0.3, 0.3], amount: blood}]};
    const level = {dimension: 'overworld', getTime: () => 1000};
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
        displayClientMessage: text => messages.push(text)
    };
    const global = {
        restSurfaceToolBus: {register: (key, descriptor) => { surfaceTools[key] = descriptor }, unregister: key => { delete surfaceTools[key] }},
        restBattleDamage: {
            getState: () => state,
            findInjuries: (_npc, point, radius) => {
                const d = Math.hypot(point[0], point[1] - 14, point[2]);
                return d <= radius ? [{injury: state.injuries[0], distance: d}] : [];
            },
            findBloodStains: (_npc, point, radius) => {
                const d = Math.hypot(point[0], point[1] - 14, point[2]);
                return blood > 0 && d <= radius ? [{stain: state.bloodStains[0], distance: d}] : [];
            },
            bandageInjury: (_npc, id) => {
                if (id !== 'w1' || bandaged) return null;
                bandaged = true;
                state.injuries[0].bandaged = true;
                return state;
            },
            cleanBlood: (_npc, id, amount) => {
                if (id !== 'b1' || blood <= 0) return null;
                blood = Math.max(0, blood - amount);
                state.bloodStains[0].amount = blood;
                if (!blood) state.bloodStains = [];
                return state;
            }
        },
        restCareTools: {contact: () => true},
        bridgeFeedingFact: fact => facts.push(fact)
    };
    const canvas = {CHANNEL_DIRT:1,CHANNEL_BLOOD:2,CHANNEL_PAINT:16,BRUSH_SPONGE:4,eraseCalls:[],hit:true,removedDirtAmount:0,
        eraseMask(...args) { this.eraseCalls.push(args); return {hitAny: () => this.hit,dirtCoverage: () => 0,
            removedDirt: () => this.removedDirtAmount}; }};
    const context = vm.createContext({global, console: {warn() {}, error: console.error}, JsonIO: {readString: () => JSON.stringify(config)},
        BlockEvents: {rightClicked: handler => { blockEvents.rightClicked = handler }},
        Java: {loadClass(name) {
            const simple = name.split(/[.$]/).pop();
            if (simple === 'SurfaceCanvasApi' && options.surfaceCanvasAvailable === false) throw Error('class is absent');
            return ({BlockPos, FluidTags: {WATER: 'water'}, BodyInteractionApi: {entityReach: () => 4},SurfaceCanvasApi:canvas,
                Vec3, Component, UUID: {randomUUID: () => 'receipt-1'}})[simple];
        }},
        CreatureChatEvents: {onScriptUnload() {}}
    });
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/injury_care.js'), 'utf8'), context);
    level.getFluidState = function (pos) {
        assert.deepEqual([pos.x, pos.y, pos.z], [1, 2, 3]);
        return {isSource: () => true, is: tag => tag === 'water'};
    }
    player.level = level;
    return {api: global.restInjuryCare, global, messages, facts, npc, player, state, canvas, surfaceTools, blockEvents,
        get bandaged() { return bandaged; }, get blood() { return blood; }};
}

function sample(npc) {
    return {target: npc.uuid, model: modelId, materialName: model.skinMaterials[0], rest: [0, 14, 0]};
}

test('bandaging a visible wound consumes one bandage and records the wrap', () => {
    const f = setup();
    f.player.mainHandItem = {id: 'kubejs:bandage', count: 2};
    assert.equal(f.api.contact(f.player, f.npc, {item: 'kubejs:bandage'}, sample(f.npc), 10), true);
    assert.equal(f.bandaged, true);
    assert.equal(f.player.mainHandItem.count, 1);
    assert.match(f.messages[0], /缠上绷带/);
    assert.equal(f.facts[0].outcome, 'WOUND_BANDAGED');
    assert.equal(f.facts[0].region, '外褂');
});

test('the cleaning brush removes dirt, blood and paint, consumes durability, and rinses in source water', () => {
    const f = setup();
    f.player.mainHandItem = {id: 'kubejs:cleaning_brush', count: 1, damage: 9,
        getDamageValue() { return this.damage; }, getMaxDamage() { return 96; },
        isEmpty() { return false; }, copyWithCount() { return this; },
        setDamageValue(value) { this.damage = value; }};
    const drag = {item: 'kubejs:cleaning_brush', stack: null};
    f.canvas.removedDirtAmount = 0.25
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 20), true);
    assert.equal(f.player.mainHandItem.damage, 10);
    assert.equal(drag.stack, f.player.mainHandItem);
    assert.equal(f.canvas.eraseCalls.length, 1);
    assert.equal(f.canvas.eraseCalls[0][3], 19, 'the brush clears dirt, blood and paint channels together');
    assert.equal(f.facts[0].outcome, 'SPONGE_CLEAN');
    assert.equal(f.facts[0].itemName, '清洁刷');
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 25), true,
        'continued cleaning remains active without charging durability on every sample');
    assert.equal(f.player.mainHandItem.damage, 10);
    assert.equal(f.facts.length, 1, 'one held cleaning action produces a single relationship receipt');
    f.canvas.removedDirtAmount = 0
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

test('legacy blood-cleaner stacks remain usable and refillable as cleaning brushes', () => {
    const f = setup();
    f.player.mainHandItem = {id: 'kubejs:blood_cleaner', count: 1, damage: 3,
        getDamageValue() { return this.damage; }, getMaxDamage() { return 96; },
        isEmpty() { return false; }, copyWithCount() { return this; },
        setDamageValue(value) { this.damage = value; }};
    const drag = {item: 'kubejs:blood_cleaner', stack: null};
    assert.equal(f.api.kind(drag.item), 'cleaning');
    assert.equal(f.api.contact(f.player, f.npc, drag, sample(f.npc), 20), true);
    assert.equal(f.canvas.eraseCalls[0][3], 18, 'blood cleaner removes blood and paint channels');
    assert.equal(f.player.mainHandItem.damage, 4);
    assert.equal(f.api.canRefill(f.player, [1, 2, 3], [1, 2, 3]), true);
    assert.equal(f.api.refill(f.player, [1, 2, 3], [1, 2, 3], drag), true);
    assert.equal(f.player.mainHandItem.damage, 0);
});

test('right-clicking a source-water block rinses both cleaning-brush IDs outside item dragging', () => {
    for (const id of ['kubejs:cleaning_brush', 'kubejs:blood_cleaner']) {
        const f = setup();
        f.player.mainHandItem = {id, count: 1, damage: 12,
            getDamageValue() { return this.damage; }, setDamageValue(value) { this.damage = value; }};
        let cancelled = false;
        f.blockEvents.rightClicked({player: f.player, item: f.player.mainHandItem,
            block: {pos: new BlockPos(1, 2, 3)}, cancel() { cancelled = true; }});
        assert.equal(f.player.mainHandItem.damage, 0);
        assert.equal(cancelled, true);
        assert.match(f.messages[0], /水源中洗净/);
    }
    const clean = setup();
    clean.player.mainHandItem = {id: 'kubejs:cleaning_brush', count: 1, damage: 0,
        getDamageValue() { return this.damage; }, setDamageValue(value) { this.damage = value; }};
    let cancelled = false;
    clean.blockEvents.rightClicked({player: clean.player, block: {pos: new BlockPos(1, 2, 3)},
        cancel() { cancelled = true; }});
    assert.equal(cancelled, true);
    assert.match(clean.messages[0], /无需冲洗/);
});

test('server and client tool registries recognize both cleaning-brush IDs', () => {
    const f = setup(), descriptor = f.surfaceTools.cleaning_brush
    assert.equal(descriptor.containerRefill, true)
    assert.equal(descriptor.match('kubejs:cleaning_brush'), true)
    assert.equal(descriptor.match('kubejs:blood_cleaner'), true)

    const clientTools = Object.create(null)
    const client = vm.createContext({global: {restSurfaceToolBusClient: {
        register: (key, value) => { clientTools[key] = value }, unregister: key => { delete clientTools[key] }
    }}, ClientEvents: {loggedOut() {}}})
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/surface_care_tools.js'), 'utf8'), client)
    const clientDescriptor = clientTools.injury_care
    assert.equal(clientDescriptor.match('kubejs:cleaning_brush'), true)
    assert.equal(clientDescriptor.match('kubejs:blood_cleaner'), true)
});

test('the cleaning brush is admitted as a refill container and forwards hover/use to injury care', () => {
    const checkContainerUse = [], clientPackets = [], playerResponses = [], serverPackets = [], receivers = {};
    const pos = {getX: () => 1, getY: () => 2, getZ: () => 3, equals(other) { return other === pos; }};
    const blockHit = {getBlockPos: () => pos, getLocation: () => ({x: () => 1, y: () => 2, z: () => 3})};
    const stack = {id: 'kubejs:cleaning_brush', count: 1, damage: 12, isEmpty: () => false,
        isEdible: () => false, getUseDuration: () => 0, copyWithCount() { return this; },
        getHoverName: () => ({getString: () => '清洁刷'}), getDamageValue() { return this.damage; },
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
        match: id => id === 'kubejs:cleaning_brush',hint: () => '',onFrame() {},onClear() {},onRelease() {}};
    const clientContext = vm.createContext({global: {restSurfaceToolBusClient:{resolve:() => clientTool}}, console, Date,
        Java: {loadClass: name => clientClasses[name.split(/[.$]/).pop()]}, Platform: {isLoaded: () => false},
        ClientEvents: {tick() {}, loggedOut() {}},
        NetworkEvents: {dataReceived: (channel, fn) => { clientReceivers[channel] = fn; }}});
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/client_scripts/f8_feeding.js'), 'utf8'), clientContext);

    let refills = 0;
    const serverTool = {id:'injury_care',containerRefill:true,allowSleeping:true,match:id => id === 'kubejs:cleaning_brush',
        canRefill: () => true, refill: () => { refills++; stack.damage = 0; return true; },onSample() {}};
    const global = {restSurfaceToolBus:{resolve:() => serverTool}};
    class Living {}
    class Vec3 { constructor(x, y, z) { Object.assign(this, {x, y, z}); } }
    const server = {tickCount: 10};
    player.level = {getEntity: () => null};
    const serverClasses = {UUID: {randomUUID: () => 'care-epoch', fromString: String}, LivingEntity: Living,
        BodyInteractionApi: {canReach: () => true, entityReach: () => 4}, Vec3, ClipContext: class {},
        Block: {}, Fluid: {}, ParticleTypes: {}, SoundEvents: {}, ItemParticleOption: class {},
        ItemStack: {isSameItemSameTags: (a, b) => a.id === b.id}, ForgeEventFactory: {}, InteractionHand: {MAIN_HAND: 'main'}};
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/f8_feeding.js'), 'utf8'),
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

test('care items are craftable, the cleaning brush has durability, and its recipe does not consume a sponge', () => {
    const registered = {};
    const startup = vm.createContext({StartupEvents: {registry(type, fn) {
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
    assert.equal(registered.bandage.stackSize, 16);
    assert.equal(registered.cleaning_brush.name, '清洁刷');
    assert.equal(registered.cleaning_brush.maxDamage, 96);
    assert.equal(registered.blood_cleaner.name, '旧版清洁刷');
    assert.equal(registered.blood_cleaner.maxDamage, 96);
    assert.ok(registered.bandage.model.elements.length > 0);
    assert.ok(registered.cleaning_brush.model.elements.length > 0);
    assert.ok(registered.blood_cleaner.model.elements.length > 0);
    const bandageRecipe = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/data/kubejs/recipes/bandage.json'), 'utf8'));
    const cleanerRecipe = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/data/kubejs/recipes/cleaning_brush.json'), 'utf8'));
    const recipeIds = ['kubejs:bandage', 'kubejs:cleaning_brush'];
    assert.equal(bandageRecipe.result.item, 'kubejs:bandage');
    assert.equal(bandageRecipe.result.count, 4);
    assert.equal(cleanerRecipe.result.item, 'kubejs:cleaning_brush');
    assert.notEqual(bandageRecipe.result.item, 'minecraft:bandage');
    assert.notEqual(cleanerRecipe.result.item, 'minecraft:blood_cleaner');
    assert.equal(new Set(recipeIds).size, recipeIds.length);
    assert.ok(recipeIds.every(id => id.indexOf('minecraft:') !== 0), 'care recipe IDs use the kubejs namespace and cannot shadow vanilla IDs');
    assert.equal(JSON.stringify(cleanerRecipe).includes('minecraft:sponge'), false);
});
