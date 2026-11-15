var Java, NetworkEvents, PlayerEvents, ServerEvents, ClientEvents, global;
var count = 0, state;
function assert(value, label) { if (!value) throw new Error(label); count++; }
function list(values) { return { size: function() { return values.length; }, get: function(i) { return values[i]; } }; }
function event(data, player) {
  return { player: player, getData: function() { return { getString: function(k) { return data[k]; } }; } };
}
function reset() {
  state = { time: 0, range: 64, mode: 'EXTERNAL', scans: 0, policyCalls: 0, c2s: [], s2c: [], ticks: {},
    network: { server: {}, client: {} }, events: { server: {}, client: {} }, filter: null,
    entities: [] };
  // Do not mock getGameTime: the installed KubeJS runtime does not expose it here.
  var level = { dimension: 'minecraft:overworld',
    getEntitiesOfClass: function(type, box) { state.scans++; state.scanRange = box; return list(state.entities); } };
  state.level = level;
  state.serverPlayer = { uuid: 'pilot', level: level, isAlive: function() { return true; },
    isSpectator: function() { return false; }, getBoundingBox: function() { return { inflate: function(r) { return r; } }; },
    distanceToSqr: function(e) { return e.distance * e.distance; },
    sendData: function(channel, data) { state.s2c.push({ channel: channel, data: data }); } };
  state.clientPlayer = { uuid: 'pilot', sendData: function(channel, data) { state.c2s.push({ channel: channel, data: data }); } };
  state.mc = { player: state.clientPlayer, level: level };
  var classes = {
    'net.minecraft.world.entity.LivingEntity': {},
    'dev.xkmc.youkaishomecoming.content.capability.GrazeHelper': {
      SPELL_TARGET_RANGE: 64, isUntargetedPlayerSpellTarget: function(p, target) {
        assert(p === state.serverPlayer, 'YH policy receives server player');
        state.policyCalls++; return target.eligible;
      }
    },
    'net.minecraft.client.Minecraft': { getInstance: function() { return state.mc; } },
    'java.util.Objects': { equals: function(a, b) { return a === b; } },
    'tfar.lockon.LockOnTargeting': {
      clearExternalTargetFilter: function() { state.filter = null; },
      setExternalTargetFilter: function(fn) { state.filter = fn; },
      hasExternalTargetFilter: function() { return state.filter !== null; }
    },
    'tfar.lockon.LockOnKubeJSIntegration': { Config: {
      getLockOnRange: function() { return state.range; }, getTargetFilterMode: function() { return state.mode; }
    } }
  };
  Java = { loadClass: function(name) { assert(!!classes[name], 'Only declared read-only integration class: ' + name); return classes[name]; } };
  global = {};
  loadSide('server', SERVER_SCRIPT);
  loadSide('client', CLIENT_SCRIPT);
}
function loadSide(side, script) {
  NetworkEvents = { dataReceived: function(name, fn) { state.network[side][name] = fn; } };
  PlayerEvents = { tick: function(fn) { state.ticks.server = fn; },
    loggedOut: function(fn) { state.events[side].logout = fn; } };
  ServerEvents = { loaded: function(fn) { state.events.server.loaded = fn; } };
  ClientEvents = { tick: function(fn) { state.ticks.client = fn; },
    loggedOut: function(fn) { state.events.client.logout = fn; } };
  eval(script);
}
function route(side, packets) {
  while (packets.length) {
    var packet = packets.shift(), fn = state.network[side][packet.channel];
    assert(!!fn, 'Registered channel ' + packet.channel);
    fn(event(packet.data, state.serverPlayer));
  }
}
function connect() { state.ticks.client(); route('server', state.c2s); route('client', state.s2c); }
function playerTicks(ticks) {
  for (var i = 0; i < ticks; i++) {
    state.time++;
    state.ticks.server({ player: state.serverPlayer });
  }
}
function serverTick() { playerTicks(5); }
function allowed(entity) { return state.filter !== null && state.filter(state.clientPlayer, entity); }

reset();
var fairy = { uuid: 'fairy', eligible: true, distance: 20 };
var zombie = { uuid: 'zombie', eligible: true, distance: 14 };
var maiden = { uuid: 'maiden', eligible: false, distance: 12 };
var far = { uuid: 'far', eligible: true, distance: 80 };
state.entities = [fairy, zombie, maiden, far];
serverTick(); assert(state.scans === 0, 'No subscription means no entity scan');
connect();
assert(allowed(fairy) && allowed(zombie) && !allowed(maiden) && !allowed(far), 'Ordinary hostile mobs and hostile fairies are eligible without entering danmaku combat; neutral NPCs are excluded');
assert(state.scanRange === 64, 'Range comes from configured lock range');
assert(!state.filter({ uuid: 'pilot' }, fairy), 'External target filter is bound to the actual local player');
playerTicks(4);
assert(state.scans === 1, 'First four subscribed player ticks do not scan');
playerTicks(1);
assert(state.scans === 2, 'Fifth subscribed player tick scans without a world time method');
serverTick(); assert(state.s2c.length === 0, 'Unchanged targets send no repeat snapshot');
maiden.eligible = true; serverTick(); route('client', state.s2c);
assert(allowed(maiden) && allowed(zombie), 'An NPC becoming hostile is added without requiring player danmaku state');
maiden.eligible = false; serverTick(); route('client', state.s2c);
assert(!allowed(maiden) && allowed(zombie), 'Neutrality is restored per NPC while ordinary hostile markers remain eligible');
state.entities = []; serverTick(); route('client', state.s2c);
assert(!allowed(fairy), 'Empty snapshot clears previous candidates');

reset(); state.entities = [fairy];
state.ticks.client(); route('server', state.c2s);
var delayed = state.s2c.shift(); route('client', [delayed]);
assert(allowed(fairy), 'Initial target available');
state.mc.level = { dimension: 'minecraft:overworld' };
state.ticks.client();
assert(!allowed(fairy), 'Changing world instance immediately invalidates old targets');
route('client', [delayed]);
assert(!allowed(fairy), 'Old world/subscription packet cannot populate new world');
state.entities = [];
route('server', state.c2s); route('client', state.s2c);
assert(!allowed(fairy), 'New world uses newly subscribed snapshot');

reset(); state.entities = [fairy]; connect();
state.range = 100; connect();
assert(state.scanRange === 64, 'Server caps requests to YH spell target range');
state.range = 10; connect();
assert(state.scanRange === 10 && !allowed(fairy), 'Runtime range change resubscribes and clears excluded entities');
scans = state.scans;
playerTicks(4);
assert(state.scans === scans, 'Resubscribe resets the per-player countdown');
playerTicks(1);
assert(state.scans === scans + 1, 'Resubscribed player scans after exactly five ticks');

reset(); state.entities = [fairy]; connect();
loadSide('client', CLIENT_SCRIPT);
assert(!allowed(fairy), 'Client reload immediately releases stale callback');
connect(); assert(allowed(fairy), 'Client reload reinstalls and resubscribes');
loadSide('server', SERVER_SCRIPT);
serverTick(); assert(state.s2c.length === 0, 'Server reload clears subscriptions');
state.events.server.loaded({ server: { players: { forEach: function(fn) { fn(state.serverPlayer); } } } });
route('client', state.s2c); route('server', state.c2s); route('client', state.s2c);
assert(allowed(fairy), 'Server reload refresh restores subscription without heartbeat');
state.events.server.logout({ player: state.serverPlayer });
var scans = state.scans; serverTick(); assert(state.scans === scans, 'Logout removes server scan state');
state.events.client.logout(); assert(state.filter === null, 'Logout releases native callback');

reset(); state.entities = [fairy]; state.mode = 'HOSTILE'; connect();
assert(state.scans === 0 && state.filter === null, 'Native-only policy does not start server scans');
state.mode = 'EXTERNAL'; connect(); assert(allowed(fairy), 'External mode activates subscription');
state.mode = 'ALL_LIVING'; connect();
scans = state.scans; serverTick();
assert(state.scans === scans && state.filter === null, 'Leaving external mode unsubscribes and releases callback');
state.mode = 'EXTERNAL'; connect(); assert(allowed(fairy), 'External mode can be enabled again');

var TEST_RESULT = 'LockOn/YH snapshot integration: ' + count + ' checks passed';
