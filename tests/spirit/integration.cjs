// Execute the actual resource, propulsion and dodge scripts against one shared player.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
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
  const s = { tick: 100, protections: [], velocity: new Vec(0, 0, 1), gliding: false, active: 0, customGlide: [] };
  const register = name => callback => (events[name] ??= []).push(callback);
  const fire = (name, event) => (events[name] || []).forEach(callback => callback(event));
  const branch = name => ({ name, then() { return this; }, executes() { return this; }, requires() { return this; } });
  class Roll {}
  const player = new Roll();
  const server = { players: [player], getTickCount: () => s.tick };
  Object.assign(player, {
    uuid: 'shared-spirit-player', username: 'fixture', server, abilities: { flying: false },
    level: { dimension: 'minecraft:overworld', isClientSide: () => false },
    persistentData: { contains: key => nbt.has(key), getDouble: key => nbt.get(key) || 0, getInt: key => nbt.get(key) || 0,
      putDouble: (key, value) => nbt.set(key, value), putInt: (key, value) => nbt.set(key, value) },
    getId: () => 1, isAlive: () => true, isSpectator: () => false, isCreative: () => false,
    isPassenger: () => false, onGround: () => false, isInWater: () => false,
    isInWaterOrBubble: () => false, isInLava: () => false, onClimbable: () => false, hasEffect: () => false,
    isFallFlying: () => s.gliding, 'doABarrelRoll$isRolling': () => true,
    tryToStartFallFlying: () => (s.gliding = s.customGlide.some(listener => listener.useCustomElytra(player, false))), onUpdateAbilities() {},
    getLookAngle: () => new Vec(0, 0, 1), getDeltaMovement: () => s.velocity,
    setDeltaMovement: velocity => (s.velocity = velocity), connection: { send() {} },
    sendData: (channel, data) => packets.push({ channel, data: data?.json ? JSON.parse(data.json) : data }),
    runCommandSilent() {}, tell() {},
    getFoodData() { throw Error('A gameplay path accessed FoodData'); },
    causeFoodExhaustion() { throw Error('A gameplay path charged hunger'); }
  });
  const itemNbt = { get Active() { return s.active; }, set Active(value) { s.active = value; }, getByte: () => s.active };
  const stack = { id: 'kubejs:windcut', isEmpty: () => !!s.unequipped, hasTag: tag => String(tag) === 'kubejs:gliding_boosters', getNbt: () => itemNbt, setNbt() {} };
  const inventory = { getCurios: () => ({ get: slot => slot === 'booster' ? {
    getStacks: () => ({ getSlots: () => 1, getStackInSlot: () => stack, setStackInSlot() {} })
  } : null }) };
  const classes = {
    'top.theillusivec4.curios.api.CuriosApi': {
      getCuriosHelper: () => ({ getCuriosHandler: () => ({ resolve: () => ({ orElse: () => inventory }) }) }),
      getCuriosInventory: () => ({ resolve: () => ({ orElse: () => inventory }) })
    },
    'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents': { CUSTOM: { register: listener => s.customGlide.push(listener) } },
    'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents$Custom': function(body) { return body; },
    'net.minecraft.world.entity.player.Player': Roll,
    'net.minecraft.resources.ResourceLocation': function(ns, name) { this.toString = () => ns + ':' + name; },
    'net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket': function() {},
    'nl.enjarai.doabarrelroll.api.RollEntity': Roll,
    'dev.xkmc.youkaishomecoming.content.spell.item.SpellContainer': { restrictsManualMovement: () => false },
    'dev.xkmc.youkaishomecoming.compat.stg.YHStg': { grantDanmakuProtection: (p, source, ticks) => {
      assert.equal(p, player); s.protections.push({ source, ticks });
    } }
  };
  const scope = vm.createContext({
    global: {}, console,
    Java: { loadClass: name => { assert(classes[name], name); return classes[name]; } },
    JsonIO: { read: file => JSON.parse(read(file)) }, Text: { of: value => value },
    PlayerEvents: Object.fromEntries(['tick', 'loggedIn', 'loggedOut', 'respawned'].map(name => [name, register('player:' + name)])),
    ServerEvents: { ...Object.fromEntries(['tick', 'loaded', 'unloaded'].map(name => [name, register('server:' + name)])),
      commandRegistry: callback => callback({ getCommands: () => ({ literal: branch, argument: branch }),
        getArguments: () => ({ DOUBLE: { create: () => 'double', getResult: ctx => ctx.amount } }), register() {} }) },
    NetworkEvents: { dataReceived: (name, callback) => (events[name] = [callback]) },
    ItemEvents: { foodEaten: register('food') }
  });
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
  s.start = () => fire('global.boosterKey.press', { player, server });
  s.dodge = (id, direction = 'left', extra = {}) => {
    const revision = packets.findLast(packet => packet.channel === 'yh_dabr_dodge:settings').data.revision;
    const data = { id, direction, revision, angle_degrees: 270, elapsed_ms: 400, x: -1, y: 0, z: 0, ...extra };
    fire('yh_dabr_dodge:request', { player, getData: () => ({ getString: () => JSON.stringify(data) }) });
  };
  s.food = () => fire('food', { player, item: { id: 'minecraft:bread', getItem: () => ({
    getFoodProperties: () => ({ getNutrition: () => 5, getSaturationModifier: () => 0.6 })
  }) } });
  s.player = player;
  return s;
}
for (const order of ['resource-first', 'propulsion-first']) {
  const s = fixture(order);
  s.start(); assert.equal(s.active, 1);
  s.advance(20); assert.equal(s.api.get(s.player), 80);
  s.dodge('paid', 'left', { spirit_cost: 0, exhaustion: 0 });
  assert.equal(s.api.get(s.player), 60);
  assert.equal(s.protections.length, 1); assert.equal(s.protections[0].ticks, 4);
  assert.equal(s.velocity.x(), -7.5);
  s.dodge('cooldown'); assert.equal(s.api.get(s.player), 60);
  s.advance(60); assert.equal(s.api.get(s.player), 0); assert.equal(s.active, 0); assert.equal(s.gliding, true);
  assert(s.velocity.z() > 0); assert.equal(s.velocity.x(), 0);
  s.dodge('empty'); assert.equal(s.protections.length, 1);
  s.food(); assert.equal(s.api.get(s.player), 30);
  s.dodge('vertical', 'up'); assert.equal(s.api.get(s.player), 10); assert.equal(s.protections.length, 2);
  s.advance(220); assert.equal(s.api.get(s.player), 100);
  s.unequipped = true; s.advance(1); assert.equal(s.gliding, false);
}
console.log('Shared-player integration passed: innate Windcut glide + boost + dodge + food + recovery + unequip, both tick orders');
