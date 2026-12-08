const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '../..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/skin_care.json'), 'utf8'));
const model = '博麗霊夢 ver3.00 · 触摸与战损';

class Living {}
class Node {
    constructor(name, type) { this.name = name; this.type = type; this.children = {}; }
    then(node) { this.children[node.name] = node; return this; }
    requires(fn) { this.allowed = fn; return this; }
    executes(fn) { this.run = fn; return this; }
    suggests(fn) { this.suggest = fn; return this; }
}

function setup() {
    const sent = [], messages = [], failures = [], handlers = {}, player = Object.create(Living.prototype);
    const npc = Object.create(Living.prototype), values = {};
    npc.uuid = 'npc-1'; npc.type = 'minecraft:villager'; npc.name = '灵梦'; npc.model = model;
    npc.isRemoved = () => false; npc.getX = () => 3; npc.getY = () => 64; npc.getZ = () => 2;
    npc.getId = () => 7; npc.chunkPosition = () => ({}); npc.getDisplayName = () => ({getString: () => npc.name});
    npc.getPersistentData = () => ({getString: key => values[key] || '', putString: (key, value) => { values[key] = value; }});
    const viewer = {sendData: (channel, data) => sent.push({channel, data: JSON.parse(data.json)})};
    npc.level = {dimension: 'overworld', getGameTime: () => 400, getChunkSource: () => ({chunkMap: {getPlayers: () => ({size: () => 1, get: () => viewer})}})};
    player.uuid = 'player-1'; player.type = 'minecraft:player'; player.isRemoved = () => false;
    player.getX = () => 0; player.getY = () => 64; player.getZ = () => 0;
    player.getBoundingBox = () => ({inflate: () => ({})}); player.rayTrace = () => ({entity: npc});
    player.level = {getEntitiesWithin: () => ({size: () => 1, get: () => npc})};
    player.getDisplayName = () => ({getString: () => 'Player'});
    const global = {};
    const classes = {
        ModelStateApi: {getState: entity => entity.model ? {modelId: () => entity.model} : null},
        SurfaceCanvasApi: {CHANNEL_DIRT:1,CHANNEL_PAINT:16,channelCoverage: () => 0.1,clearChannels() {},
            setAmbientDirt() {},depositAmbientDirt() {},eraseMask() { return {hitAny: () => true,dirtCoverage: () => 0.1}; },stampHeat() {}},
        BodyMorphTransitionApi: {getMorphWeights: () => new Map()},
        UUID: {fromString: String},
        LivingEntity: Living,
        FluidTags: {}, ForgeMod: {WATER_TYPE: {get: () => 'water'}},
        ForgeRegistries: {BLOCKS: {getKey: () => 'minecraft:grass_block'}},
        StringArgumentType: {word: () => 'word', getString: (ctx, key) => ctx.args[key]},
        DoubleArgumentType: {doubleArg: min => min, getDouble: (ctx, key) => ctx.args[key]},
        Component: {literal: text => ({getString: () => text})}
    };
    const context = vm.createContext({global, console, JsonIO: {readString: () => JSON.stringify(config)},
        Java: {loadClass: name => {
            const value = classes[name.split(/[.$]/).pop()];
            assert.ok(value, name);
            return value;
        }},
        EntityEvents: {spawned: fn => { handlers.spawned = fn; }},
        ServerEvents: {tick: fn => { handlers.tick = fn; }},
        CreatureChatEvents: {onScriptUnload: fn => { handlers.unload = fn; }},
        Utils: {server: null}
    });
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts/cchat/actions/skin_care.js'), 'utf8'), context);
    const event = {commands: {literal: name => new Node(name), argument: (name, type) => new Node(name, type)},
        arguments: {ENTITY: {create: () => 'entity', getResult: (ctx, key) => ctx.args[key]}}};
    const rootNode = new Node('cchat_script'), [entry] = global.cchatScriptSubcommandBuilders;
    entry.builder(rootNode, event.commands, event.arguments, event);
    const command = rootNode.children.skin_care;
    const source = {getEntity: () => player, hasPermission: level => level === 2,
        sendSuccess: text => messages.push(text.getString()), sendFailure: text => failures.push(text.getString())};
    function run(route, args = {}) {
        const node = route.split(' ').reduce((current, part) => current.children[part], command);
        return node.run({getSource: () => source, args});
    }
    return {api: global.restSkinCare, command, global, npc, player, sent, messages, failures, values, run, source, event};
}

test('skin-care developer API sets one zone, all zones, and clears persisted synced state', () => {
    const f = setup(), zone = 'left';
    const one = f.api.setDirt(f.npc, zone, 1.4);
    assert.equal(one.dirt[zone], 1);
    assert.equal(one.maxDirt, 1);
    assert.ok(f.values['rest:surface_care']);
    assert.equal(f.sent.at(-1).channel, 'rest:surface_care');
    const all = f.api.setDirt(f.npc, 'all', .35);
    assert.ok(all.zones.every(key => all.dirt[key] === .35));
    assert.equal(f.api.setDirt(f.npc, 'unknown', .5), null);
    const cleared = f.api.clearDirt(f.npc);
    assert.ok(cleared.zones.every(key => cleared.dirt[key] === 0));
    assert.ok(Object.values(JSON.parse(f.values['rest:surface_care']).dirt).every(value => value === 0));
    f.npc.model = 'missing';
    assert.equal(f.api.getState(f.npc).model, 'missing');
});

test('skin-care commands resolve targets, require operator level 2, and suggest active model zones', () => {
    const f = setup(), future = {}, zones = [];
    assert.equal(f.command.allowed(f.source), true);
    assert.equal(f.command.allowed({hasPermission: level => level === 1}), false);
    assert.equal(f.command.children.status.children.target.type, 'entity');
    assert.equal(f.command.children.clear.children.target.type, 'entity');
    const zoneArgument = f.command.children.dirt.children.zone;
    assert.equal(zoneArgument.suggest({getSource: () => f.source, args: {}}, {
        getRemainingLowerCase: () => 'left', suggest: value => zones.push(value), buildFuture: () => future
    }), future);
    assert.ok(zones.includes('left'));
    assert.ok(!zones.includes('right'));
    const all = [];
    zoneArgument.suggest({getSource: () => f.source, args: {}}, {
        getRemainingLowerCase: () => '', suggest: value => all.push(value), buildFuture: () => future
    });
    assert.ok(all.includes('all'));
    assert.ok(config.models[model].garments && Object.keys(config.models[model].garments).every(key => all.includes(key)));
    f.npc.model = '宝改-幽々子';
    const targetGarments = [];
    zoneArgument.suggest({getSource: () => f.source, args: {target:f.npc}}, {
        getRemainingLowerCase: () => 'ki', suggest: value => targetGarments.push(value), buildFuture: () => future
    });
    assert.deepEqual(targetGarments, ['kimono']);
    f.npc.model = model;

    assert.equal(f.run('dirt zone amount', {zone: 'all', amount: .6}), 1);
    assert.ok(f.messages.at(-1).startsWith('[灵梦]'));
    assert.ok(f.api.getState(f.npc).zones.every(key => f.api.getState(f.npc).dirt[key] === .6));
    assert.equal(f.run('target target dirt zone amount', {target: f.npc, zone: 'left', amount: .2}), 1);
    assert.equal(f.api.getState(f.npc).dirt.left, .2);
    assert.equal(f.run('target target clear', {target: f.npc}), 1);
    assert.equal(f.api.getState(f.npc).maxDirt, 0);
    assert.equal(f.failures.length, 0);
});
