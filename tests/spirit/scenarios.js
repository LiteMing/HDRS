var JsonIO, PlayerEvents, ServerEvents, NetworkEvents, ItemEvents, ClientEvents, Text, Java, global, console, Color;
var passed = 0, TEST_RESULT;
function assert(value, message) { if (!value) throw new Error(message); }
function near(value, expected, message) { assert(Math.abs(value - expected) < 0.00001, message + ': ' + value + ' != ' + expected); }
function test(name, callback) { try { callback(); passed++; } catch (error) { throw new Error(name + ': ' + error); } }
function tag() {
  if (typeof REAL_TAG !== 'undefined') return new REAL_TAG();
  var values = {};
  return { contains: function(key) { return Object.prototype.hasOwnProperty.call(values, key); },
    getDouble: function(key) { return values[key] || 0; }, getInt: function(key) { return values[key] || 0; },
    putDouble: function(key, value) { values[key] = value; }, putInt: function(key, value) { values[key] = value; } };
}
function readJson(value) { return typeof REAL_DATA === 'undefined' ? JSON.parse(JSON.stringify(value)) : REAL_DATA.readJson(JSON.stringify(value)); }
function builder(name) {
  return { name: name, children: [], then: function(child) { this.children.push(child); return this; },
    executes: function(fn) { this.run = fn; return this; }, requires: function(fn) { this.allowed = fn; return this; } };
}
function fixture(overrides) {
  var s = { tick: 100, callbacks: {}, packets: [], warnings: [], messages: [], config: JSON.parse(CONFIG_JSON) };
  Object.keys(overrides || {}).forEach(function(key) { s.config[key] = overrides[key]; });
  global = {}; s.global = global;
  s.server = { players: [], getTickCount: function() { return s.tick; } };
  s.makePlayer = function(id, nbt) {
    var p = { uuid: id || 'spirit-player', persistentData: nbt || tag(), server: s.server,
      alive: true, spectator: false, creative: false, level: { isClientSide: function() { return false; } },
      isAlive: function() { return p.alive; }, isSpectator: function() { return p.spectator; },
      isCreative: function() { return p.creative; }, getId: function() { return 1; },
      sendData: function(channel, data) {
        if (s.sendThrows) throw new Error('network unavailable');
        s.packets.push({ channel: channel, data: JSON.parse(data.json) });
      }, tell: function(message) { s.messages.push(String(message)); },
      getFoodData: function() { throw new Error('Independent spirit must never access FoodData'); },
      causeFoodExhaustion: function() { throw new Error('Independent spirit must never charge hunger'); } };
    return p;
  };
  s.player = s.makePlayer(); s.server.players = [s.player];
  JsonIO = { read: function() { if (s.invalidJson) throw new Error('bad JSON'); return readJson(s.config); } };
  console = { warn: function(message) { s.warnings.push(String(message)); } };
  Text = { of: function(value) { return value; } };
  PlayerEvents = {};
  ['tick', 'loggedIn', 'loggedOut', 'respawned'].forEach(function(name) { PlayerEvents[name] = function(fn) { s.callbacks[name] = fn; }; });
  ServerEvents = {};
  ['loaded', 'unloaded'].forEach(function(name) { ServerEvents[name] = function(fn) { s.callbacks[name] = fn; }; });
  ServerEvents.commandRegistry = function(fn) {
    var args = { DOUBLE: { create: function() { return 'double'; }, getResult: function(ctx) { return ctx.amount; } } };
    fn({ getCommands: function() { return { literal: builder, argument: builder }; }, getArguments: function() { return args; },
      register: function(root) { s.commandRoot = root; } });
  };
  NetworkEvents = { dataReceived: function(channel, fn) { s.callbacks[channel] = fn; } };
  ItemEvents = { foodEaten: function(fn) { s.callbacks.food = fn; } };
  s.reload = function() { eval(SERVER_SCRIPT); s.api = global.yhSpirit; };
  s.reload();
  s.advance = function(ticks) {
    for (var i = 0; i < ticks; i++) { s.tick++; s.callbacks.tick({ player: s.player }); }
  };
  s.food = function(nutrition, saturation, id) {
    var props = typeof REAL_FOOD !== 'undefined' && nutrition === 5 && saturation === 0.6
      ? new REAL_FOOD() : { getNutrition: function() { return nutrition; }, getSaturationModifier: function() { return saturation; } };
    var stack = { id: id || 'test:food', getItem: function() { return { getFoodProperties: function(item, player) {
      assert(item === stack && player === s.player, 'Resolve actual stack/eater food properties'); return props;
    } }; } };
    s.callbacks.food({ player: s.player, item: stack });
  };
  s.command = function(path, amount) {
    var node = s.commandRoot;
    path.forEach(function(name) { node = node.children.filter(function(child) { return child.name === name; })[0]; assert(node, 'Command exists: ' + name); });
    return node.run({ amount: amount, source: { playerOrException: s.player, server: s.server,
      sendSuccess: function(message) { s.messages.push(String(message)); } } });
  };
  return s;
}

test('initial independent account is full at 100', function() {
  var s = fixture(); near(s.api.get(s.player), 100, 'Initial value'); near(s.api.getMax(s.player), 100, 'Capacity');
  assert(s.player.persistentData.contains('yh_spirit_value'), 'Stored independently in player NBT');
});
test('confirmed costs share one source', function() {
  var s = fixture(); near(s.api.cost('boost'), 20, 'Boost per second'); near(s.api.cost('dodge'), 20, 'Dodge');
  near(s.api.cost('strong_attack'), 30, 'Reserved attack'); assert(!s.api.spendAction(s.player, 'unknown'), 'Unknown action denied');
});
test('twenty tick recovery delay then ten per second', function() {
  var s = fixture(); s.api.spendAction(s.player, 'dodge'); s.advance(20); near(s.api.get(s.player), 80, 'No recovery during delay');
  s.advance(20); near(s.api.get(s.player), 90, 'Ten per second'); s.advance(100); near(s.api.get(s.player), 100, 'Clamped');
});
test('each spend refreshes recovery delay', function() {
  var s = fixture(); s.api.spendAction(s.player, 'dodge'); s.advance(19); s.api.spendAction(s.player, 'dodge');
  s.advance(20); near(s.api.get(s.player), 60, 'Delay reset by second spend'); s.advance(2); near(s.api.get(s.player), 61, 'Recovery resumes');
});
['before', 'after'].forEach(function(order) {
  test('five seconds of boost exhausts full pool with tick order ' + order, function() {
    var s = fixture(); s.api.get(s.player);
    for (var i = 0; i < 100; i++) {
      s.tick++;
      if (order === 'before') s.callbacks.tick({ player: s.player });
      assert(s.api.spendAction(s.player, 'boost', 1 / 20), 'One tick paid');
      if (order === 'after') s.callbacks.tick({ player: s.player });
    }
    near(s.api.get(s.player), 0, 'No simultaneous regeneration');
    assert(!s.api.spendAction(s.player, 'boost', 1 / 20), 'No free extra tick');
    s.advance(220); near(s.api.get(s.player), 100, 'Full recovery in eleven seconds');
  });
});
test('fractional balance cannot buy an entire boost tick', function() {
  var s = fixture(); s.api.set(s.player, 0.5); assert(!s.api.spendAction(s.player, 'boost', 1 / 20), 'No partial unpaid boost'); near(s.api.get(s.player), 0.5, 'No partial debit');
});
test('failed spends do not deduct or start regeneration delay', function() {
  var s = fixture(); s.api.set(s.player, 19); assert(!s.api.spendAction(s.player, 'dodge'), 'Denied');
  s.advance(2); near(s.api.get(s.player), 20, 'Failed action did not postpone regeneration');
});
test('invalid resource operations cannot create value', function() {
  var s = fixture(); s.api.set(s.player, 50);
  [-1, NaN, Infinity, '20', 100001].forEach(function(n) {
    assert(!s.api.spend(s.player, n), 'Invalid debit denied'); near(s.api.restore(s.player, n), 0, 'Invalid credit denied');
    assert(!s.api.set(s.player, n), 'Invalid assignment denied');
  }); near(s.api.get(s.player), 50, 'Unchanged');
});
test('food supplements spirit even when vanilla hunger is inaccessible', function() {
  var s = fixture(); s.api.set(s.player, 10); s.food(5, 0.6); near(s.api.get(s.player), 40, 'Food adds thirty');
});
test('food is capped by independent capacity', function() {
  var s = fixture(); s.api.set(s.player, 80); s.food(8, 0.8); near(s.api.get(s.player), 100, 'No overflow');
});
test('food overrides support modded consumables and explicit zero', function() {
  var s = fixture({ food_overrides: { 'test:food': 7 } }); s.api.set(s.player, 10); s.food(5, 0.6); near(s.api.get(s.player), 17, 'Override');
  s = fixture({ food_overrides: { 'test:food': 0 } }); s.api.set(s.player, 10); s.food(5, 0.6); near(s.api.get(s.player), 10, 'Zero override honored');
});
test('food does not restart the spending recovery delay', function() {
  var s = fixture(); s.api.spendAction(s.player, 'dodge'); s.advance(19); s.food(1, 0.1); s.advance(3); near(s.api.get(s.player), 82, 'One food plus one natural recovery');
});
test('nonplayer client and invalid food events do not add spirit', function() {
  var s = fixture(); s.api.set(s.player, 50); s.callbacks.food({ player: null });
  s.player.level.isClientSide = function() { return true; }; s.food(5, 0.6); near(s.api.get(s.player), 50, 'Client ignored');
  s.player.level.isClientSide = function() { return false; };
  s.callbacks.food({ player: s.player, item: { id: 'test:empty', getItem: function() { return { getFoodProperties: function() { return null; } }; } } });
  s.food(-5, 0.6); near(s.api.get(s.player), 50, 'Missing or invalid properties ignored');
});
test('capacity growth never refills the account', function() {
  var s = fixture(); s.api.set(s.player, 40); assert(s.api.setMax(s.player, 150), 'Raise capacity');
  near(s.api.get(s.player), 40, 'No free refill'); s.api.setMax(s.player, 30); near(s.api.get(s.player), 30, 'Lower cap clamps');
  assert(!s.api.setMax(s.player, 0), 'Nonzero maximum');
});
test('script reload preserves balance delay and per-player capacity', function() {
  var s = fixture(); s.api.setMax(s.player, 150); s.api.spendAction(s.player, 'dodge'); s.advance(10); s.reload();
  near(s.api.get(s.player), 80, 'Balance retained'); near(s.api.getMax(s.player), 150, 'Growth retained');
  s.advance(10); near(s.api.get(s.player), 80, 'Wait retained'); s.advance(2); near(s.api.get(s.player), 81, 'Recovery resumes');
});
test('logout persists balance and delay without offline regeneration', function() {
  var s = fixture(); s.api.spendAction(s.player, 'dodge'); s.advance(5); s.callbacks.loggedOut({ player: s.player });
  assert(Object.keys(s.global.yhSpiritState.users).length === 0, 'No retained player');
  s.tick += 2000; s.callbacks.loggedIn({ player: s.player }); near(s.api.get(s.player), 80, 'No offline catchup');
  s.advance(15); near(s.api.get(s.player), 80, 'Remaining wait persisted'); s.advance(2); near(s.api.get(s.player), 81, 'Resumes online');
});
test('death and respawn preserve account in a fresh player entity', function() {
  var s = fixture(); s.api.setMax(s.player, 150); s.api.spendAction(s.player, 'dodge'); s.player.alive = false; s.advance(40);
  s.player = s.makePlayer(); s.server.players = [s.player]; s.callbacks.respawned({ player: s.player });
  near(s.api.get(s.player), 80, 'No death refill'); near(s.api.getMax(s.player), 150, 'No lost growth');
});
test('player accounts remain independent', function() {
  var s = fixture(), other = s.makePlayer('another-player'); s.api.spendAction(s.player, 'dodge');
  near(s.api.get(other), 100, 'Other player unaffected'); near(s.api.get(s.player), 80, 'Owner charged');
});
test('creative exemption is explicit and configurable', function() {
  var s = fixture(); s.player.creative = true; s.api.spendAction(s.player, 'dodge'); near(s.api.get(s.player), 100, 'Creative free by default');
  s = fixture({ creative_consumption: true }); s.player.creative = true; s.api.spendAction(s.player, 'dodge'); near(s.api.get(s.player), 80, 'Creative testing costs enabled');
});
test('dead spectator and disabled accounts cannot authorize skills', function() {
  var s = fixture(); s.player.alive = false; assert(!s.api.spendAction(s.player, 'dodge'), 'Dead blocked');
  s.player.alive = true; s.player.spectator = true; assert(!s.api.spendAction(s.player, 'dodge'), 'Spectator blocked');
  s = fixture({ enabled: false }); assert(!s.api.spendAction(s.player, 'dodge'), 'Disabled blocked');
});
test('invalid config fails closed and supports operator recovery', function() {
  var s = fixture({ max_spirit: 0 }); assert(!s.api.spendAction(s.player, 'dodge') && s.warnings.length > 0, 'Invalid cap fails closed');
  s.config.max_spirit = 100; s.command(['reload']); assert(s.api.spendAction(s.player, 'dodge'), 'Fixed config reloads');
});
test('configuration reload changes action costs immediately', function() {
  var s = fixture(); s.config.dodge_cost = 15; s.command(['reload']); s.api.spendAction(s.player, 'dodge'); near(s.api.get(s.player), 85, 'Single pricing source');
});
test('network only accepts a rate-limited state handshake', function() {
  var s = fixture(); s.api.set(s.player, 40); s.packets = [];
  for (var i = 0; i < 20; i++) s.callbacks['yh_spirit:hello']({ player: s.player, current: 100000, max: 100000 });
  near(s.api.get(s.player), 40, 'Client cannot set resources'); assert(s.packets.length === 1, 'Handshake rate limited');
  assert(Object.keys(s.callbacks).filter(function(k) { return k.indexOf('yh_spirit:') === 0; }).length === 1, 'No client debit/credit endpoint');
});
test('full idle accounts do not generate periodic state packets', function() {
  var s = fixture(); s.callbacks.loggedIn({ player: s.player }); s.packets = []; s.advance(100); assert(s.packets.length === 0, 'No idle polling sync');
});
test('boost state synchronization is bounded to configured cadence', function() {
  var s = fixture(); s.callbacks.loggedIn({ player: s.player }); s.packets = [];
  for (var i = 0; i < 20; i++) { s.tick++; s.api.spendAction(s.player, 'boost', 1 / 20); s.callbacks.tick({ player: s.player }); }
  assert(s.packets.length <= 4 && s.packets.length >= 3, 'At most four packets per second');
});
test('transient network errors do not duplicate or cancel a debit', function() {
  var s = fixture(); s.sendThrows = true; assert(s.api.spendAction(s.player, 'dodge'), 'Debit accepted independently of HUD');
  near(s.api.get(s.player), 80, 'Charged once'); s.sendThrows = false; s.advance(5); assert(s.packets.length > 0, 'Synchronization recovers');
  near(s.api.get(s.player), 80, 'Synchronization retry does not charge again');
});
test('only operator commands change values capacity or settings', function() {
  var s = fixture(); ['set', 'max', 'refill', 'reload'].forEach(function(name) {
    var node = s.commandRoot.children.filter(function(child) { return child.name === name; })[0];
    assert(!node.allowed({ hasPermission: function() { return false; } }), name + ' is operator-only');
  });
  s.command(['set', 'amount'], 25); near(s.api.get(s.player), 25, 'Set command');
  s.command(['max', 'amount'], 150); s.command(['refill']); near(s.api.get(s.player), 150, 'Refill respects grown cap');
});

function hudFixture(config) {
  var s = { callbacks: {}, packets: [], draws: [], config: Object.assign(JSON.parse(HUD_CONFIG_JSON), config || {}) };
  s.player = { uuid: 'hud-player', isAlive: function() { return !s.dead; }, isSpectator: function() { return !!s.spectator; },
    getId: function() { return 3; }, sendData: function(channel) { s.packets.push(channel); } };
  s.mc = { player: s.player, level: {}, options: { hideGui: false },
    font: { width: function(text) { return String(text).length * 6; } },
    getWindow: function() { return { getGuiScaledWidth: function() { return s.width || 854; }, getGuiScaledHeight: function() { return s.height || 480; } }; } };
  Java = { loadClass: function(name) {
    if (name === 'net.minecraft.resources.ResourceLocation') return function(ns, path) { this.id = ns + ':' + path; };
    assert(name === 'net.minecraft.client.Minecraft', 'Only public Minecraft classes loaded');
    return { getInstance: function() { return s.mc; } };
  } };
  JsonIO = { read: function() { return readJson(s.config); } };
  Text = { translatable: function(key) { return typeof REAL_COMPONENT === 'undefined' ? { key: key } : new REAL_COMPONENT(); } };
  NetworkEvents = { dataReceived: function(channel, fn) { assert(channel === 'yh_spirit:state', 'HUD state channel'); s.receiveCallback = fn; } };
  ClientEvents = {};
  ['tick', 'loggedOut', 'paintScreen'].forEach(function(name) { ClientEvents[name] = function(fn) { s.callbacks[name] = fn; }; });
  ItemEvents = { tooltip: function(fn) { fn({ add: function(id, lines) { assert(id === 'kubejs:windcut' && lines.length === 2, 'Windcut tooltip'); } }); } };
  eval(HUD_SCRIPT);
  s.receive = function(overrides) {
    var data = Object.assign({ uuid: 'hud-player', entity_id: 3, current: 50, max: 100, enabled: true, creative_free: false, booster_per_second: 20 }, overrides || {});
    s.receiveCallback({ getData: function() { return { getString: function() { return JSON.stringify(data); } }; } });
  };
  s.paint = function(screen) {
    s.draws = [];
    s.callbacks.paintScreen({ screen: screen || null, graphics: s.graphics || {
      blit: function(texture, x, y, w, h, u, v, sw, sh, tw, th) {
        assert(arguments.length === 11 && texture.id === 'kubejs:textures/gui/spirit_bar.png', 'Unique public texture overload');
        assert(w > 0 && h > 0 && sw > 0 && sh === 5 && tw === 182 && th === 10, 'Valid source and destination');
        s.draws.push({ blit: [x, y, w, h], source: [u, v, sw, sh] });
      },
      drawString: function(font, value, x, y, color, shadow) {
        assert(typeof value === 'string' && color === (color | 0) && shadow === true, 'Unambiguous string overload and signed ARGB');
        s.draws.push({ text: value, x: x, y: y });
      }
    } });
  };
  return s;
}
test('HUD renders authoritative value and correct bar fraction', function() {
  var s = hudFixture(); s.receive(); s.paint();
  assert(s.draws.length === 2 && s.draws[0].blit[2] === 182, 'Native 182 pixel track and fill only');
  assert(s.draws[1].blit[2] === 91 && s.draws[1].source[2] === 91, 'Half-width at fifty of hundred');
  assert(s.draws[0].source[1] === 0 && s.draws[1].source[1] === 5, 'Correct empty and filled texture rows');
});
test('HUD empty full and optional numeric display use native texture bounds', function() {
  var s = hudFixture({ show_numbers: true }); s.receive({ current: 0 }); s.paint();
  assert(s.draws.length === 2 && s.draws[1].text === '0 / 100', 'Empty track with optional string');
  s.receive({ current: 100 }); s.paint(); assert(s.draws[1].source[2] === 182 && s.draws[1].blit[2] === 182, 'Full fill stays in texture');
});
test('HUD Java overloaded graphics accept the actual runtime argument types', function() {
  if (typeof REAL_GRAPHICS === 'undefined') return;
  var s = hudFixture({ show_numbers: true }); s.graphics = new REAL_GRAPHICS(); s.receive(); s.paint();
  assert(s.graphics.blits === 2 && s.graphics.texts === 1 && String(s.graphics.text) === '50 / 100', 'Real Java overloads resolved');
});
test('HUD stays directly above XP instead of following occupied health rows', function() {
  var s = hudFixture(); s.mc.gui = { leftHeight: 82, rightHeight: 69 }; s.receive(); s.paint();
    assert(s.draws[0].blit[1] === 438, 'Bar stays at H-42, above XP bar H-29 and level outline H-36');
    s.mc.gui = { leftHeight: 39, rightHeight: 39 }; s.paint();
    assert(s.draws[0].blit[1] === 438, 'Extra health or air cannot move the spirit bar');
  });
test('HUD reserves native survival rows after the Forge frame reset', function() {
    var s = hudFixture(); s.receive(); s.mc.gui = { leftHeight: 39, rightHeight: 39 };
    global.yhSpiritReserveHud();
    assert(s.mc.gui.leftHeight === 53 && s.mc.gui.rightHeight === 53, 'Fourteen pixels reserved before health/food/mount/armor/air');
    assert(480 - s.mc.gui.leftHeight + 9 < 480 - 42, 'Nine-pixel hearts leave a gap above spirit');
    s.mc.gui.leftHeight=39;s.mc.gui.rightHeight=39;global.yhSpiritReserveHud();
    assert(s.mc.gui.leftHeight === 53, 'Forge frame reset prevents accumulation');
    s.mc.options.hideGui=true;s.mc.gui.leftHeight=39;global.yhSpiritReserveHud();
    assert(s.mc.gui.leftHeight===39,'F1 does not reserve invisible bar');
    s.mc.options.hideGui=false;s.mc.screen={};global.yhSpiritReserveHud();
    assert(s.mc.gui.leftHeight===39,'Menus do not move native HUD');
  });
test('Forge-shaped Java integer fields accept Rhino layout reservation', function() {
    if(typeof REAL_GUI_STATE==='undefined')return;
    var s=hudFixture();s.receive();s.mc.gui=new REAL_GUI_STATE();global.yhSpiritReserveHud();
    assert(Number(s.mc.gui.leftHeight)===53&&Number(s.mc.gui.rightHeight)===53,'Public int field arithmetic on actual Java object');
  });
test('custom bar height cannot overlap the native XP level', function() {
    var s=hudFixture({height:16,bottom_offset:20});s.receive();s.paint();
    assert(s.draws[0].blit[1]+16 <= 480-37,'Minimum offset follows bar height');
  });
test('optional resource numbers and taller tracks leave native XP and health clear', function() {
    var s=hudFixture({show_numbers:true,height:8,bottom_offset:47});s.receive();s.mc.gui={leftHeight:39,rightHeight:39};
    global.yhSpiritReserveHud();s.paint();
    assert(s.mc.gui.leftHeight===68,'Numeric resource label reserves ten more pixels');
    assert(s.draws[0].blit[1]+s.draws[0].blit[3] < 480-36,'Taller custom track does not touch XP level outline');
});
test('HUD never invents a value before server synchronization', function() {
  var s = hudFixture(); s.paint(); assert(s.draws.length === 0, 'Wait for server');
  s.callbacks.tick(); assert(s.packets[0] === 'yh_spirit:hello', 'Handshake'); s.receive();
  for (var i = 0; i < 100; i++) s.callbacks.tick(); assert(s.packets.length === 1, 'No polling after sync');
});
test('HUD rejects stale entity and malformed resource snapshots', function() {
  [{ uuid: 'other' }, { entity_id: 4 }, { current: -1 }, { current: 101 }, { max: 0 }].forEach(function(data) {
    var s = hudFixture(); s.receive(data); s.paint(); assert(s.draws.length === 0, 'Reject wrong session or range');
  });
});
test('HUD respects F1 menus death spectator and local preference', function() {
  ['F1', 'menu', 'dead', 'spectator', 'disabled'].forEach(function(flag) {
    var s = hudFixture(flag === 'disabled' ? { enabled: false } : {}); s.receive();
    if (flag === 'F1') s.mc.options.hideGui = true;
    if (flag === 'dead') s.dead = true;
    if (flag === 'spectator') s.spectator = true;
    s.paint(flag === 'menu' ? {} : null); assert(s.draws.length === 0, flag + ' hides HUD');
  });
});
test('HUD clears old state on logout and player replacement', function() {
  var s = hudFixture(); s.receive(); s.callbacks.loggedOut(); s.paint(); assert(s.draws.length === 0, 'Logout clears');
  s.receive(); s.mc.player = Object.assign({}, s.player); s.callbacks.tick(); s.paint(); assert(s.draws.length === 0, 'Wait for new entity state');
});
test('HUD remains inside a small scaled viewport', function() {
  var s = hudFixture(); s.width = 160; s.height = 90; s.receive(); s.paint();
  assert(s.draws.length === 2, 'Visible at small scale');
  s.draws.filter(function(d) { return !!d.blit; }).forEach(function(d) {
    assert(d.blit[0] >= 0 && d.blit[1] >= 0 && d.blit[0] + d.blit[2] <= 160 && d.blit[1] + d.blit[3] <= 90, 'No offscreen bar');
  });
});
test('HUD Java Map preferences change dimensions offsets and numeric visibility', function() {
  var s = hudFixture({ width: 100, height: 8, x_offset: -50, bottom_offset: 80, show_numbers: false });
  s.receive(); s.paint();
  assert(s.draws[0].blit[2] === 100 && s.draws[0].blit[3] === 8, 'Custom dimensions');
  assert(s.draws[0].blit[0] === 377 && s.draws[0].blit[1] === 400, 'Custom offset');
  assert(s.draws[1].blit[2] === 50 && s.draws[1].source[2] === 91, 'Scaled source fraction');
  assert(s.draws.length === 2, 'No permanent title or number when disabled');
});
test('fractional capacity snapshots never round over maximum', function() {
  var s = fixture(); s.api.setMax(s.player, 100.0005); s.api.set(s.player, 100.0005);
  var last = s.packets[s.packets.length - 1].data;
  assert(last.current <= last.max, 'HUD accepts fractional cap');
});
test('server unload flushes regeneration and releases transient accounts', function() {
  var s = fixture(); s.api.set(s.player, 50); s.advance(5); s.callbacks.unloaded({ server: s.server });
  near(Number(s.player.persistentData.getDouble('yh_spirit_value')), 52.5, 'Final regeneration flushed');
  assert(Object.keys(s.global.yhSpiritState.users).length === 0, 'No server state leak');
});
test('client prediction checks synchronized resources without mutating them', function() {
  var s = hudFixture(); assert(global.yhSpiritClient.canBoost() === null, 'Unknown before synchronization');
  s.receive({ current: 0 }); assert(global.yhSpiritClient.canBoost() === false, 'Empty pool prevents glide prediction');
  s.receive({ current: 1 }); assert(global.yhSpiritClient.canBoost() === true, 'One paid tick available');
  s.receive({ current: 0, creative_free: true }); assert(global.yhSpiritClient.canBoost() === true, 'Creative exemption');
});
test('HUD and item-bar visibility are independent preferences', function() {
  var s = hudFixture({ enabled: false }); s.receive(); s.paint();
  assert(s.draws.length === 0 && global.yhSpiritClient.getBarFraction() === 0.5, 'Item-only display available');
  s = hudFixture({ item_bar_enabled: false }); s.receive(); s.paint();
  assert(s.draws.length > 0 && global.yhSpiritClient.getBarFraction() === null, 'HUD-only display available');
});
function glideFixture() {
  var s = { listeners: [], warnings: [], scans: 0, allowed: true };
  function Player() {}
  s.player = new Player();
  var stack = { isEmpty: function() { return !!s.empty; }, hasTag: function(t) { assert(String(t) === 'kubejs:gliding_boosters', 'Native data tag'); return s.allowed; },
    is: function() { throw new Error('Ambiguous ItemStack.is overload must not be used'); },
    getNbt: function() { throw new Error('Gliding eligibility must not depend on Active or energy'); } };
  var classes = {
    'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents': { CUSTOM: { register: function(l) { s.listeners.push(l); } } },
    'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents$Custom': function(body) { return body; },
    'net.minecraft.world.entity.player.Player': Player,
    'net.minecraft.resources.ResourceLocation': function(ns, path) { this.toString = function() { return ns + ':' + path; }; },
    'top.theillusivec4.curios.api.CuriosApi': { getCuriosInventory: function(p) {
      assert(p === s.player, 'Actual wearer'); s.scans++;
      if (s.error) throw new Error('Curios unavailable');
      return { resolve: function() { return { orElse: function() {
        return s.noInventory ? null : { getCurios: function() { return { get: function(slot) {
          assert(slot === 'booster', 'Booster slot only');
          return s.noSlot ? null : { getStacks: function() { return {
            getSlots: function() { return 1; }, getStackInSlot: function() { return stack; }
          }; } };
        } }; } };
      } }; } };
    } }
  };
  Java = { loadClass: function(name) { if (s.noApi) throw new Error('Missing native API'); assert(classes[name], name); return classes[name]; } };
  console = { warn: function(message) { s.warnings.push(String(message)); } };
  global = {}; s.global = global;
  s.load = function() { eval(GLIDE_SCRIPT); };
  s.load(); s.check = function(tick) { return s.listeners[0].useCustomElytra(s.player, !!tick); };
  return s;
}
test('equipped booster grants both native entry and continued glide without a chest item', function() {
  var s = glideFixture(); assert(s.check(false) && s.check(true), 'Both native calls grant');
  assert(s.scans === 2, 'Only native hook queries equipment');
});
test('gliding provider observes unequip empty and unsupported items', function() {
  ['noInventory', 'noSlot', 'empty'].forEach(function(flag) { var s = glideFixture(); s[flag] = true; assert(!s.check(), flag + ' denies'); });
  var s = glideFixture(); s.allowed = false; assert(!s.check(), 'Unsupported item'); s.allowed = true; assert(s.check(), 'Tag change observed without re-registration');
});
test('gliding provider ignores nonplayers and registers once', function() {
  var s = glideFixture(); s.load(); assert(s.listeners.length === 1, 'No duplicate listeners');
  assert(!s.listeners[0].useCustomElytra(null, false) && !s.listeners[0].useCustomElytra({}, true) && s.scans === 0, 'No scans for nonplayers');
});
test('optional gliding API failures are bounded and do not crash startup', function() {
  var s = glideFixture(); s.error = true; assert(!s.check() && !s.check(), 'Failure denies eligibility'); assert(s.warnings.length === 1, 'Warn once');
  s = glideFixture(); delete s.global.yhBoosterGlideListener; s.noApi = true; s.load(); assert(s.warnings.length === 1, 'Missing API reported');
});
test('item bar maps independent spirit without assigning item damage', function() {
  var ratio = null;
  Color = { of: function(hex) { return { hex: hex }; } };
  global = { yhSpiritClient: { getBarFraction: function() { return ratio; } } };
  eval(BAR_SCRIPT);
  assert(global.yhSpiritItemBarWidth() === 14, 'Hidden until synchronized');
  ratio = 1; assert(global.yhSpiritItemBarWidth() === 13, 'Full');
  ratio = 0.5; assert(global.yhSpiritItemBarWidth() === 7, 'Half');
  ratio = 0; assert(global.yhSpiritItemBarWidth() === 0 && global.yhSpiritItemBarColor().hex === '#e4ad65', 'Empty and low color');
  ratio = 1; assert(global.yhSpiritItemBarColor().hex === '#79d8dd', 'Normal cyan');
});
TEST_RESULT = 'Spirit / HUD / innate glide: ' + passed + ' scenarios passed';
