// Execute the actual resource, propulsion and dodge scripts against one shared player.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const equipmentId = process.env.VALKYRIE_TEST_ITEM || 'kubejs:windcut';
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
class Vec {
  constructor(x, y, z) { this.v = [x, y, z]; }
  x() { return this.v[0]; } y() { return this.v[1]; } z() { return this.v[2]; }
  lengthSqr() { return this.dot(this); }
  dot(v) { return this.x() * v.x() + this.y() * v.y() + this.z() * v.z(); }
  scale(n) { return new Vec(...this.v.map(x => x * n)); }
  add(x, y, z) { return typeof x === 'number' ? new Vec(this.x() + x, this.y() + y, this.z() + z) : this.add(x.x(), x.y(), x.z()); }
}
function fixture(order) {
  const events = {}, packets = [], nbt = new Map();
  const s = { tick: 100, protections: [], velocity: new Vec(0, 0, 1), gliding: false, active: 0, customGlide: [], commands: [], motionPackets: 0 };
  const register = name => callback => (events[name] ??= []).push(callback);
  const fire = (name, event) => (events[name] || []).forEach(callback => callback(event));
  const branch = name => ({ name, then() { return this; }, executes() { return this; }, requires() { return this; } });
  class Roll {}
  const player = new Roll();
  const server = { players: [player], getTickCount: () => s.tick };
  Object.assign(player, {
    uuid: 'shared-spirit-player', username: 'fixture', server, abilities: { flying: false, mayfly: false },
    level: { dimension: 'minecraft:overworld', isClientSide: () => false },
    persistentData: { contains: key => nbt.has(key), getDouble: key => nbt.get(key) || 0, getInt: key => nbt.get(key) || 0,
      getBoolean: key => !!nbt.get(key), putBoolean: (key, value) => nbt.set(key, !!value), remove: key => nbt.delete(key),
      putDouble: (key, value) => nbt.set(key, value), putInt: (key, value) => nbt.set(key, value) },
    getId: () => 1, isAlive: () => true, isSpectator: () => false, isCreative: () => false,
    isPassenger: () => false, onGround: () => false, isInWater: () => false,
    isInWaterOrBubble: () => false, isInLava: () => false, onClimbable: () => false, hasEffect: () => false,
    isFallFlying: () => s.gliding, 'doABarrelRoll$isRolling': () => true, 'doABarrelRoll$getRoll': () => 0,
    tryToStartFallFlying: () => (s.gliding = s.customGlide.some(listener => listener.useCustomElytra(player, false))),
    stopFallFlying: () => (s.gliding = false), onUpdateAbilities() {},
    getLookAngle: () => new Vec(0, 0, 1), getDeltaMovement: () => s.velocity,
    setDeltaMovement: velocity => (s.velocity = velocity), connection: { send() { s.motionPackets++; } },
    sendData: (channel, data) => packets.push({ channel, data: data?.json ? JSON.parse(data.json) : data }),
    runCommandSilent(command) { s.commands.push(command); }, tell() {},
    getFoodData() { throw Error('A gameplay path accessed FoodData'); },
    causeFoodExhaustion() { throw Error('A gameplay path charged hunger'); }
  });
  s.pos = [0,64,0]; s.solids = []; s.eraseOrigins = [];
  const list = values => ({iterator(){let i=0;return {hasNext:()=>i<values.length,next:()=>values[i++]};}});
  player.getX = () => s.pos[0]; player.getY = () => s.pos[1]; player.getZ = () => s.pos[2];
  player.yaw = player.pitch = 0;
  player.teleportTo = (x,y,z) => {s.pos=[x,y,z];s.velocity=new Vec(0,0,0);};
  player.getBoundingBox = () => ({minX:s.pos[0]-.3,maxX:s.pos[0]+.3,minY:s.pos[1],maxY:s.pos[1]+.6,
    minZ:s.pos[2]-.3,maxZ:s.pos[2]+.3,expandTowards(){return this;}});
  Object.assign(player.level,{getWorldBorder:()=>({getMinX:()=>-100,getMinZ:()=>-100,getMaxX:()=>100,getMaxZ:()=>100}),
    getMinBuildHeight:()=>-64,getMaxBuildHeight:()=>320,hasChunk:()=>true,
    getBlockCollisions:()=>list(s.solids.map(solid=>({toAabbs:()=>list([solid])})))});
  const item = { registryId: equipmentId };
  const itemNbt = { getByte: key => key === 'Active' ? s.active : 0,
    putByte: (key, value) => { assert.equal(key, 'Active'); s.active = value; } };
  const stack = { id: equipmentId, getItem: () => item, isEmpty: () => !!s.unequipped,
    hasTag: tag => String(tag) === 'kubejs:gliding_boosters', getNbt: () => itemNbt, getOrCreateTag: () => itemNbt };
  const slotHandler = { getStacks: () => ({ getSlots: () => 1, getStackInSlot: () => stack }) };
  const inventory = {
    getCurios: () => ({ get: slot => slot === 'booster' ? slotHandler : null }),
    getStacksHandler: slot => ({ orElse: fallback => slot === 'booster' ? slotHandler : fallback }),
    setEquippedCurio: (slot, index, equipped) => { assert.equal(slot, 'booster'); assert.equal(index, 0); assert.equal(equipped, stack); }
  };
  const classes = {
    'net.minecraft.tags.DamageTypeTags': { BYPASSES_INVULNERABILITY: 'bypass' },
    'dev.xkmc.youkaishomecoming.init.data.YHDamageTypes': { DANMAKU_TYPE: 'danmaku' },

    'top.theillusivec4.curios.api.CuriosApi': {
      getCuriosHelper: () => ({ getCuriosHandler: () => ({ resolve: () => ({ orElse: () => inventory }) }) }),
      getCuriosInventory: () => ({ resolve: () => ({ orElse: () => inventory }) })
    },
    'net.minecraftforge.registries.ForgeRegistries': { ITEMS: { getKey: value => value.registryId } },
    'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents': { CUSTOM: { register: listener => s.customGlide.push(listener) } },
    'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents$Custom': function(body) { return body; },
    'net.minecraft.world.entity.player.Player': Roll,
    'net.minecraft.resources.ResourceLocation': function(ns, name) { this.toString = () => ns + ':' + name; },
    'net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket': function() {},
    'nl.enjarai.doabarrelroll.api.RollEntity': Roll,
    'dev.xkmc.youkaishomecoming.content.spell.item.SpellContainer': { restrictsManualMovement: () => false },
    'dev.xkmc.youkaishomecoming.compat.stg.YHStg': { eraseActiveDanmaku: (p, radius, onlySessions) => {
      assert.equal(p,player); assert.equal(radius,3); assert.equal(onlySessions,false); s.eraseOrigins.push([...s.pos]); return 0;
    }, grantDanmakuProtection: (p, source, ticks) => {
      assert.equal(p, player); s.protections.push({ source, ticks });
    } },
    'dev.latvian.mods.kubejs.KubeJS': { getStartupScriptManager: () => s.manager }
  };
  const scriptContext = {
    active: false,
    hasTopCallScope() { return this.active; },
    toBoolean(value) { return !!value; },
    toObject(value) { return value; },
    setTopCall(scope) {
      if (scope === null) { this.active = false; return; }
      assert.equal(this.active, false, 'Top-call scope must not be nested');
      this.active = true;
    },
    callSync(fn, scope, thisObj, args) { return fn.apply(thisObj, args); },
    doTopCall(rootScope, fn, scope, thisObj, args) { return fn.apply(thisObj, args); }
  };
  const scope = vm.createContext({
    global: {}, console,
    Java: { loadClass: name => { assert(classes[name], name); return classes[name]; } },
    JsonIO: { read: file => JSON.parse(read(file)) }, Text: { of: value => value },
    EntityEvents: {hurt: (type, callback) => register('hurt:'+type)(callback)},
    PlayerEvents: Object.fromEntries(['tick', 'loggedIn', 'loggedOut', 'respawned'].map(name => [name, register('player:' + name)])),
    ServerEvents: { ...Object.fromEntries(['tick', 'loaded', 'unloaded'].map(name => [name, register('server:' + name)])),
      commandRegistry: callback => callback({ getCommands: () => ({ literal: branch, argument: branch }),
        getArguments: () => ({ DOUBLE: { create: () => 'double', getResult: ctx => ctx.amount } }), register() {} }) },
    NetworkEvents: { dataReceived: (name, callback) => (events[name] = [callback]) },
    ItemEvents: { foodEaten: register('food') }
  });
  s.manager = { context: scriptContext, topLevelScope: scope.global };
  vm.runInContext(read('kubejs/startup_scripts/booster_gliding.js'), scope, { filename: 'booster_gliding.js' });
  for (const file of ['00_yh_spirit.js', 'keybinds.js', 'yh_dabr_dodge.js']) {
    vm.runInContext('(function(){\n' + read('kubejs/server_scripts/battle/' + file) + '\n})();', scope, { filename: file });
  }
  fire('server:loaded', { server });
  s.api = scope.global.yhSpirit;
  s.advance = ticks => {
    for (let i = 0; i < ticks; i++) {
      s.tick++;
      if (s.gliding && !s.customGlide.some(listener => listener.useCustomElytra(player, true))) s.gliding = false;
      if (order === 'resource-first') fire('player:tick', { player });
      fire('server:tick', { server });
      if (order !== 'resource-first') fire('player:tick', { player });
    }
  };
  s.start = () => fire('global.boosterKey.press', { player });
  s.stop = returnToFlight => fire(returnToFlight ? 'global.boosterKey.releaseToFlight' : 'global.boosterKey.release', { player });
  s.dodge = (id, direction = 'left', extra = {}) => {
    const revision = packets.findLast(packet => packet.channel === 'yh_dabr_dodge:settings').data.revision;
    const data = { id, direction, revision, angle_degrees: 270, elapsed_ms: 400, x: -1, y: 0, z: 0, ...extra };
    fire('yh_dabr_dodge:request', { player, getData: () => ({ getString: () => JSON.stringify(data) }) });
  };
  s.quick = (id, strafe, forward) => {
    const revision = packets.findLast(packet => packet.channel === 'yh_dabr_dodge:settings').data.revision;
    const data = { id, revision, strafe, forward, source: 'manual' };
    fire('yh_dabr_dodge:quick', { player, getData: () => ({ getString: () => JSON.stringify(data) }) });
  };
  s.food = () => fire('food', { player, item: { id: 'minecraft:bread', getItem: () => ({
    getFoodProperties: () => ({ getNutrition: () => 5, getSaturationModifier: () => 0.6 })
  }) } });
  s.player = player;
  return s;
}
const discount = equipmentId === 'kubejs:windcut' ? 0.75 : 1;
for (const order of ['resource-first', 'propulsion-first']) {
  const s = fixture(order);
  s.advance(14); assert.equal(s.active, 0);
  s.start(); assert.equal(s.active, 1);
  s.advance(19); assert.equal(s.api.get(s.player), 100 - 20*discount);
  s.quick('paid', -1, 0);
  assert.equal(s.api.get(s.player), 100 - 40*discount);
  assert.equal(s.protections.length, 1); assert.equal(s.protections[0].ticks, 4);
  assert.equal(s.velocity.x(), -7.5);
  assert.deepEqual(s.pos, [0,64,0], 'A side roll never teleports');
  s.dodge('cooldown'); assert.equal(s.api.get(s.player), 100 - 40*discount);
  s.advance(1); assert.equal(s.velocity.x(), -7.5, 'Next thrust tick preserves the dodge impulse');
  s.advance(Math.ceil((100 - 40*discount)/discount)-1); const remainder = discount === 0.75 ? 0.25 : 0; assert.equal(s.api.get(s.player), remainder); assert.equal(s.active, 0); assert.equal(s.gliding, true);
  assert(s.velocity.z() > 0); assert.equal(s.velocity.x(), 0);
  s.dodge('empty'); assert.equal(s.protections.length, 1); assert.equal(s.api.get(s.player), 0);
  s.advance(10); // The equipped mouse gesture also starts the shared cooldown.
  s.food(); assert.equal(s.api.get(s.player), 30);
  s.quick('forward', 0, 1); assert.equal(s.api.get(s.player), 30 - 20*discount); assert.equal(s.protections.length, 2);
  s.advance(220); assert.equal(s.api.get(s.player), 100);
  s.unequipped = true; s.advance(1); assert.equal(s.gliding, false);
}
{
  const s = fixture('propulsion-first');
  s.player.abilities.flying = true;
  s.start();
  assert.equal(s.player.abilities.flying, false, 'Activation exits hover through the old glide entry');
  assert.equal(s.active, 1, 'Booster activates as soon as the threshold packet arrives');
  assert.equal(s.api.get(s.player), 100 - discount, 'First thrust is paid immediately');
  const accelerated = s.velocity.z();
  assert(accelerated > 1, 'First thrust adds forward speed before the next server tick');
  assert(s.commands.some(command => command.startsWith('playsound minecraft:item.firecharge.use')), 'Activation plays the original sound');
  assert(s.motionPackets > 0, 'Server sends the propulsion motion to the local player');
  s.stop();
  assert.equal(s.active, 0, 'Releasing the same hold session stops thrust');
  s.advance(1);
  assert.equal(s.velocity.z(), accelerated, 'Same-tick release retains the first forward impulse');
  assert.equal(s.gliding, true, 'Releasing normally preserves glide');
}
{
  const s = fixture('propulsion-first');
  s.start(); s.advance(15);
  s.stop();
  assert.equal(s.active, 0, 'Cancelled input still stops thrust');
  assert.equal(s.gliding, true, 'Cancelled input leaves glide intact');
  assert.equal(s.player.abilities.flying, false, 'Cancelled input cannot switch to flight');
}
{
  const s = fixture('propulsion-first');
  s.advance(1);
  assert.equal(s.player.abilities.mayfly, true, 'A usable equipped Booster grants survival flight permission');
  assert.equal(s.player.persistentData.getBoolean('yh_booster_granted_mayfly'), true, 'Track permission granted by the Booster');
  s.start(); s.advance(15);
  assert.equal(s.gliding, true, 'Long hold enters glide');
  s.active = 0; // Resource exhaustion may stop thrust before the input session ends.
  s.stop(true);
  assert.equal(s.active, 0, 'Release leaves propulsion stopped');
  assert.equal(s.gliding, false, 'Jump-modified release exits glide');
  assert.equal(s.player.abilities.flying, true, 'Jump-modified release returns to flight');
  s.unequipped = true; s.advance(1);
  assert.equal(s.player.abilities.mayfly, false, 'Unequip removes the permission granted by Booster');
  assert.equal(s.player.abilities.flying, false, 'Unequip also ends Booster-granted flight');
}
{
  const s = fixture('propulsion-first');
  s.player.abilities.mayfly = true;
  s.advance(1);
  s.unequipped = true; s.advance(1);
  assert.equal(s.player.abilities.mayfly, true, 'Pre-existing creative or administrator flight permission is preserved');
}
{
  const s = fixture('propulsion-first');
  s.advance(1); s.player.level.dimension = 'dynamicstage:stg_stage'; s.unequipped = true; s.advance(1);
  assert.equal(s.player.abilities.mayfly, true, 'Do not remove permission while stage flight is active');
  s.player.level.dimension = 'minecraft:overworld'; s.advance(1);
  assert.equal(s.player.abilities.mayfly, false, 'Reconcile Booster-owned permission after leaving stage flight');
}
{
  const s = fixture('propulsion-first');
  s.start(); s.stop();
  const glidingVelocity = s.velocity.z();
  s.quick('quick-glide', 1, 0);
  assert.equal(s.velocity.x(), 0.75);
  assert.deepEqual(s.pos, [0,64,0]);
  assert.equal(s.velocity.z(), glidingVelocity, 'Side dodge retains forward speed');
  assert.equal(s.api.get(s.player), 100 - 21*discount, 'Quick dodge pays the same 20 spirit as the roll');
  s.dodge('same-cooldown');
  assert.equal(s.protections.length, 1, 'Quick dodge and old roll share the cooldown');
  assert.equal(s.api.get(s.player), 100 - 21*discount);
}
{
  const s = fixture('resource-first'); s.start(); s.stop(); s.api.set(s.player, 3);
  const before = s.velocity.y(); s.quick('depleted', 0, 1);
  assert.equal(s.api.get(s.player), 0); assert.equal(s.protections.length, 0);
  assert.equal(s.velocity.y(), before);
  assert.equal(s.pos[1], equipmentId === 'kubejs:reimu_valkyrie' ? 64.75 : 64);
  s.advance(40); assert.equal(s.api.get(s.player), equipmentId === 'kubejs:windcut' ? 15 : 10);
}
if (equipmentId === 'kubejs:reimu_valkyrie') {
  for (const gesture of [true, false]) {
    const banked = fixture('resource-first'); banked.start();
    banked.player['doABarrelRoll$getRoll'] = () => 90;
    if (gesture) banked.dodge('banked-up','up',{attitude:{yaw:0,pitch:0,roll:90}});
    else banked.quick('banked-up',0,1);
    assert(Math.abs(banked.pos[0]+7.5)<1e-6 && Math.abs(banked.pos[1]-64)<1e-6);
    const lateral = fixture('resource-first'); lateral.start();
    lateral.player['doABarrelRoll$getRoll'] = () => 90;
    lateral.velocity = new Vec(1,-0.4,5.2);
    if (gesture) lateral.dodge('banked-right','right',{attitude:{yaw:0,pitch:0,roll:90}});
    else lateral.quick('banked-right',-1,0);
    assert.deepEqual(lateral.pos,[0,64,0], 'A local side roll remains an impulse even when the side axis is vertical');
    assert(Math.abs(lateral.velocity.x()-1)<1e-6 && Math.abs(lateral.velocity.y()+7.9)<1e-6);
    assert.equal(lateral.velocity.z(),5.2);
  }
  const diagonal=fixture('resource-first'); diagonal.start(); diagonal.velocity=new Vec(1,-0.4,5.2);
  diagonal.quick('down-left',1,-1);
  assert.deepEqual(diagonal.pos,[0,64,0]); assert.deepEqual(diagonal.velocity.v,[8.5,-0.4,5.2]);
  const down=fixture('resource-first'); down.start(); down.velocity=new Vec(1.1,-0.4,5.2);
  down.quick('down',0,-1);
  assert.deepEqual(down.pos,[0,56.5,0]); assert.deepEqual(down.velocity.v,[1.1,-0.4,5.2]);
  const s=fixture('resource-first'); s.start(); s.velocity=new Vec(1.1,-0.4,5.2);
  s.solids.push({minX:-1,maxX:1,minZ:-1,maxZ:1,minY:67,maxY:67.125});
  s.quick('ceiling',0,1); assert(Math.abs(s.pos[1]-66.399)<1e-6); assert.deepEqual(s.velocity.v,[1.1,-0.4,5.2]);
  assert.deepEqual(s.eraseOrigins,[[0,64,0]],'One pulse at takeoff even if the blink ends against a ceiling');
}
console.log(equipmentId + ' integration passed: flight permission, glide return-to-flight, boost, roll/quick dodge, food and recovery');
