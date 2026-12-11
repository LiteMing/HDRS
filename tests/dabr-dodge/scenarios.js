var Java, JsonIO, global, console, Text, EntityEvents, ClientEvents, PlayerEvents, ServerEvents, NetworkEvents;
var count = 0;
function assert(value, message) { if (!value) throw new Error(message); }
function near(a, b, message) { assert(Math.abs(a - b) < 0.000001, message + ': ' + a + ' != ' + b); }
function test(name, fn) { try { fn(); count++; } catch (e) { throw new Error(name + ': ' + e); } }
function fixture(overrides) {
  var s = { time: 1000, tick: 100, rolling: true, gliding: true, config: JSON.parse(CONFIG_JSON),
    c2s: [], s2c: [], sent: [], protects: [], erases: [], motions: [], exhaustion: 0, spirit: 100, spiritSpent: 0, messages: [], warnings: [],
    chat: [], logs: [], scheduled: [], scheduleCalls: 0, positionReads: 0, position: { x: 10, y: 80, z: -5 },
    booster: { id: 'kubejs:booster_standard', active: 0 }, curiosCalls: 0, emptyBooster: true, visuals: [],
    callbacks: {}, clientHandlers: {}, serverHandlers: {}, commands: null,
    rotation: { pitch: 0, yaw: 0, roll: 0 }, velocity: { x: 0, y: -0.1, z: 1.2 },
    clientVelocity: { x: 0, y: -0.1, z: 1.2 }, clientWrites: 0, entityId: 1 };
  Object.keys(overrides || {}).forEach(function(k) { s.config[k] = overrides[k]; });
  function velocity(v) {
    v.add = function(x, y, z) { return velocity({ x: v.x + x, y: v.y + y, z: v.z + z }); };
    return v;
  }
  s.velocity = velocity(s.velocity);
  function Roll() {}
  function player(server) {
    var p = new Roll(); p.uuid = 'fixture-player'; p.username = 'fixture';
    p.abilities = { flying: false };
    p.getId = function() { return s.entityId; };
    p.yaw = 0; p.pitch = 0;
    p['doABarrelRoll$getRoll'] = function() { return s.rotation.roll; };
    p.getLookAngle = function() { return { x: function() { return -1; }, z: function() { return 0; } }; };
    p.isAlive = function() { return !s.dead; }; p.isSpectator = function() { return !!s.spectator; };
    p.isCreative = function() { return !!s.creative; }; p.isPassenger = function() { return !!s.passenger; };
    p.isFallFlying = function() { return s.gliding; }; p.onGround = function() { return !!s.grounded; };
    p.isInWaterOrBubble = function() { return !!s.water; }; p.isInLava = function() { return !!s.lava; };
    p.onClimbable = function() { return !!s.climbing; }; p.hasEffect = function(id) { return id === 'youkaishomecoming:beaten' && !!s.beaten; };
    p['doABarrelRoll$isRolling'] = function() { return s.rolling; };
    p.getFoodData = function() { return { getFoodLevel: function() { return typeof s.food === 'undefined' ? 20 : s.food; } }; };
    p.causeFoodExhaustion = function(n) { s.exhaustion += n; };
    p.getDeltaMovement = function() {
      if (s.javaVectors && typeof REAL_VEC !== 'undefined') return new REAL_VEC(s.velocity.x, s.velocity.y, s.velocity.z);
      var v = s.velocity;
      return { x: function() { if (s.componentsThrow) throw new Error('component read failed'); return v.x; },
        y: function() { return v.y; }, z: function() { return v.z; },
        add: function(x, y, z) { return velocity({ x: v.x + x, y: v.y + y, z: v.z + z }); } };
    };
    p.setDeltaMovement = function(v, y, z) {
      assert(arguments.length === 1, 'Use the vector overload exposed in production Rhino');
      if (!server) { s.clientWrites++; s.clientVelocity = { x: Number(v.x()), y: Number(v.y()), z: Number(v.z()) }; return; }
      s.velocity = s.javaVectors && typeof REAL_VEC !== 'undefined'
        ? velocity({ x: Number(v.x()), y: Number(v.y()), z: Number(v.z()) }) : v;
    };
    p.level = { dimension: 'minecraft:overworld' }; p.isRemoved = function() { return !!s.removed; };
    ['X', 'Y', 'Z'].forEach(function(axis) { p['get' + axis] = function() {
      s.positionReads++; if (s.positionThrows) throw new Error('position unavailable'); return s.position[axis.toLowerCase()];
    }; });
    p.connection = { send: function(packet) { s.motions.push(packet); s.s2c.push({ nativeMotion: packet.velocity }); } };
    p.server = { getTickCount: function() { return s.tick; }, players: [], scheduleInTicks: function(delay, callback) {
      assert(s.inServer, 'Trace scheduled on server'); s.scheduleCalls++;
      if (s.scheduleThrows) throw new Error('scheduler unavailable');
      s.scheduled.push({ due: s.tick + delay, callback: callback });
    } };
    p.sendData = function(channel, data) { (server ? s.s2c : s.c2s).push({ channel: channel, data: data }); s.sent.push({ server: server, channel: channel, data: data }); };
    p.tell = function(message) {
      if (s.traceChatThrows && String(message).indexOf('[闪避轨迹 #') >= 0) throw new Error('chat failed');
      s.messages.push(String(message)); s.chat.push(String(message));
    };
    p.displayClientMessage = p.tell;
    return p;
  }
  s.cp = player(false); s.sp = player(true); s.sp.server.players = [s.sp];
  s.mc = { player: s.cp, level: {}, screen: null,
    isPaused: function() { return !!s.paused; }, isWindowActive: function() { return !s.unfocused; },
    mouseHandler: { isMouseGrabbed: function() { return !s.ungrabbed; } },
    getWindow: function() { return { getWindow: function() { return 1; } }; } };
  var fakeLate = { listeners: [], register: function(l) { this.listeners.push(l); },
    unregister: function(l) { this.listeners = this.listeners.filter(function(x) { return x !== l; }); },
    getListeners: function() { var a = this.listeners.slice(); return { size: function() { return a.length; }, get: function(i) { return a[i]; } }; } };
  var events = typeof REAL_EVENTS === 'undefined' ? { LATE_CAMERA_MODIFIERS: fakeLate,
    lateCameraModifiers: function(c) { fakeLate.listeners.slice().forEach(function(l) { l.applyCameraModifiers(c); }); } } : REAL_EVENTS;
  var prior = events.LATE_CAMERA_MODIFIERS.getListeners();
  for (var i = 0; i < prior.size(); i++) events.LATE_CAMERA_MODIFIERS.unregister(prior.get(i));
  function builder(name) { return { name: name, children: [], then: function(b) { this.children.push(b); return this; },
    executes: function(fn) { this.run = fn; return this; }, requires: function(fn) { this.allowed = fn; return this; } }; }
  var scriptContext = typeof REAL_RHINO_CONTEXT === 'undefined' ? {
    rootScope: null,
    hasTopCallScope: function() { return this.rootScope !== null; },
    setTopCall: function(scope) { this.rootScope = scope; },
    toObject: function(value) { return value; },
    callSync: function(fn, scope, thisObj, args) { return fn.apply(thisObj, args); }
  } : REAL_RHINO_CONTEXT;
  var rootScope = this;
  var classes = {
    'dev.latvian.mods.kubejs.KubeJS': { getClientScriptManager: function() {
      return { context: scriptContext, topLevelScope: rootScope };
    } },
    'top.theillusivec4.curios.api.CuriosApi': { getCuriosInventory: function(p) {
      assert(p === s.sp, 'Read only requesting player Booster'); s.curiosCalls++;
      if (s.curiosThrows) throw new Error('Curios unavailable');
      return { resolve: function() { return { orElse: function() {
        if (s.missingCuriosHandler) return null;
        return { getStacksHandler: function(slot) {
          assert(slot === 'booster', 'Use actual Booster slot');
          return { orElse: function(fallback) {
            if (s.missingBoosterSlot) return fallback;
            return { getStacks: function() { return { getSlots: function() { return 2; }, getStackInSlot: function(index) {
              return {
                getItem: function() { return s.booster.id; },
                isEmpty: function() { return !!s.emptyBooster || index !== (s.boosterIndex || 0); },
                getNbt: function() { return s.noBoosterNbt ? null : { getByte: function(key) {
                  assert(key === 'Active', 'Native numeric tag getter'); return s.booster.active;
                } }; }
              };
            } }; } };
          } };
        } };
      } }; } };
    } },
    'net.minecraftforge.registries.ForgeRegistries': { ITEMS: { getKey: function(item) { return item; } } },
    'nl.enjarai.doabarrelroll.api.event.RollEvents': events,
    'nl.enjarai.doabarrelroll.api.event.RollEvents$CameraModifiersEvent': typeof REAL_LISTENER === 'undefined' ? function(body) { return body; } : REAL_LISTENER,
    'net.minecraft.tags.DamageTypeTags': { BYPASSES_INVULNERABILITY: 'bypass' },
    'dev.xkmc.youkaishomecoming.init.data.YHDamageTypes': { DANMAKU_TYPE: 'danmaku' },
    'nl.enjarai.doabarrelroll.api.RollEntity': Roll,
    'net.minecraft.client.Minecraft': { getInstance: function() { return s.mc; } },
    'net.minecraft.world.phys.Vec3': typeof REAL_VEC !== 'undefined' ? REAL_VEC : function(x, y, z) {
      this.x = function() { return x; }; this.y = function() { return y; }; this.z = function() { return z; };
    },
    'net.minecraft.Util': { getNanos: function() { return s.time * 1000000; } },
    'org.lwjgl.glfw.GLFW': { GLFW_MOUSE_BUTTON_MIDDLE: 2, GLFW_PRESS: 1, glfwGetMouseButton: function() { return s.middle ? 1 : 0; } },
    'dev.xkmc.youkaishomecoming.content.capability.GrazeCapability': { HOLDER: { get: function() { return { isSpellMovementRestricted: function() { return !!s.restricted; } }; } } },
    'dev.xkmc.youkaishomecoming.events.AutoDodgeClientHandlers': { routeAssessment: function() { return s.assessment || 'NOT_EVALUATED'; }, isControllingVelocity: function() { return !!s.pilot; } },
    'dev.xkmc.youkaishomecoming.content.spell.item.SpellContainer': { restrictsManualMovement: function() { return !!s.restricted; } },
    'dev.xkmc.youkaishomecoming.compat.stg.YHStg': { eraseActiveDanmaku: function(p, radius, sessionsOnly) {
      assert(p === s.sp && s.inServer && sessionsOnly === false, 'Use the server player and native hostility policy');
      s.erases.push(radius); return 2;
    }, grantDanmakuProtection: function(p, source, ticks) {
      assert(p === s.sp && s.inServer, 'Protection is server-only');
      if (s.rejectProtection) throw new Error('Protection unavailable');
      s.protects.push({ source: source, ticks: ticks });
    } },
    'net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket': function(p) {
      assert(p === s.sp, 'Native motion packet for requesting player');
      function cap(n) { return Math.trunc(Math.max(-3.9, Math.min(3.9, n)) * 8000) / 8000; }
      this.velocity = { x: cap(s.velocity.x), y: cap(s.velocity.y), z: cap(s.velocity.z) };
    }
  };
  Java = { loadClass: function(name) {
    if (s.missingApi && name.indexOf('compat.stg.YHStg') >= 0 || s.missingCuriosApi && name === 'top.theillusivec4.curios.api.CuriosApi') throw new Error('missing');
    assert(!!classes[name], 'Unexpected class ' + name); return classes[name];
  } };
  JsonIO = { read: function() { if (s.invalidJson) throw new Error('bad JSON'); return s.config; } };
  Text = { of: function(text) { return text; } }; global = { yhRollPlayback: {start:function(p,id,x,y){s.visuals.push([x,y]);}}, yhSpirit: {
    cost: function(action) { assert(action === 'dodge', 'Read authoritative dodge cost'); return 20; },
    payDodge: function(p) {
      assert(p === s.sp && s.inServer, 'Server-only spirit debit');
      if (s.creative) return 'paid';
      if (s.spirit < 20) { s.spiritSpent += s.spirit; s.spirit = 0; return 'depleted'; }
      s.spirit -= 20; s.spiritSpent += 20; return 'paid';
    }
  } };
  console = { info: function(message) {
    if (s.logThrows) throw new Error('logger failed'); s.messages.push(String(message)); s.logs.push(String(message));
  }, warn: function(message) { s.warnings.push(String(message)); } };
  ClientEvents = { tick: function(fn) { s.clientTick = fn; }, loggedOut: function(fn) { s.clientLogout = fn; } };
  EntityEvents = { hurt: function(type, fn) {
    assert(type === 'minecraft:player', 'Only player damage is intercepted');
    s.blocks = function(tag) {
      var prevented = false;
      fn({entity:s.sp, source:{is:function(t){return t === tag;}}, cancel:function(){prevented=true;}});
      return prevented;
    };
  } };
  PlayerEvents = { loggedIn: function(fn) { s.login = fn; }, loggedOut: function(fn) { s.logout = fn; } };
  ServerEvents = { tick: function() {}, loaded: function(fn) { s.loaded = fn; }, unloaded: function(fn) { s.unloaded = fn; },
    commandRegistry: function(fn) { fn({ getCommands: function() { return { literal: builder }; }, register: function(root) { s.commands = root; } }); } };
  NetworkEvents = { dataReceived: function(id, fn) { (s.loadingClient ? s.clientHandlers : s.serverHandlers)[id] = fn; } };
  s.reloadServer = function() {
    s.loadingClient = false;
    delete global.yhBoosterEquipment;
    if (!s.missingCuriosApi) eval('(function(){\n' + BOOSTER_SCRIPT + '\n})();');
    eval(SERVER_SCRIPT);
  };
  s.reloadClient = function(logger) { s.loadingClient = true; var previous = console; if (logger) console = logger; try { eval(CLIENT_SCRIPT); } finally { console = previous; } };
  function packetEvent(packet, server) { return { player: server ? s.sp : s.cp, getData: function() { return { getString: function(k) { return packet.data[k] || ''; } }; } }; }
  s.flush = function() {
    var guard = 0;
    while (s.c2s.length || s.s2c.length) {
      assert(++guard < 30, 'No packet loops');
      while (s.c2s.length) { var c = s.c2s.shift(); s.inServer = true; s.serverHandlers[c.channel](packetEvent(c, true)); s.inServer = false; }
      while (s.s2c.length) {
        var p = s.s2c.shift();
        if (p.nativeMotion) { s.clientVelocity = p.nativeMotion; continue; }
        if (p.channel === 'yh_dabr_dodge:settings') s.settings = JSON.parse(p.data.json);
        s.clientHandlers[p.channel](packetEvent(p, false));
      }
    }
  };
  s.sample = function(roll, pitch, ms, yaw) {
    ms = typeof ms === 'number' ? ms : 40; s.time += ms;
    var r = s.rotation;
    var current, delta, context;
    if (typeof REAL_CONTEXT !== 'undefined') {
      current = REAL_ROTATION.of(r.pitch, r.yaw, r.roll);
      delta = REAL_ROTATION.of((pitch || 0) / 0.15, (yaw || 0) / 0.15, (roll || 0) / 0.15);
      context = REAL_CONTEXT.of(current, delta, ms / 1000);
    } else {
      current = { pitch: function() { return r.pitch; }, yaw: function() { return r.yaw; }, roll: function() { return r.roll; } };
      delta = { pitch: function() { return (pitch || 0) / 0.15; }, yaw: function() { return (yaw || 0) / 0.15; }, roll: function() { return (roll || 0) / 0.15; } };
      context = { getCurrentRotation: function() { return current; }, getRotationDelta: function() { return delta; }, getRenderDelta: function() { return ms / 1000; } };
    }
    events.lateCameraModifiers(context);
    s.rotation = { pitch: r.pitch + (pitch || 0), yaw: r.yaw + (yaw || 0), roll: ((r.roll + (roll || 0) + 540) % 360) - 180 };
  };
  s.roll = function(sign) { for (var i = 0; i < 9; i++) s.sample((sign || 1) * 30, 0); };
  s.requestCount = function() { return s.sent.filter(function(p) { return !p.server && p.channel === 'yh_dabr_dodge:request'; }).length; };
  s.manual = function(data) {
    var request = { id: 'manual-' + s.sent.length, revision: s.settings.revision, direction: 'right',
      angle_degrees: 270, elapsed_ms: 400, x: -1, y: 0, z: 0 };
    Object.keys(data || {}).forEach(function(k) { request[k] = data[k]; });
    s.c2s.push({ channel: 'yh_dabr_dodge:request', data: { json: JSON.stringify(request) } }); s.flush();
  };
  s.quick = function(strafe, forward) {
    var sent = global.yhDabrDodgeQuick(strafe, forward);
    s.flush();
    return sent;
  };
  s.command = function(path) {
    var node = s.commands; path.forEach(function(name) { node = node.children.filter(function(n) { return n.name === name; })[0]; assert(node, 'Command exists'); });
    s.inServer = true; node.run({ source: { playerOrException: s.sp, server: s.sp.server, sendSuccess: function(t) { s.messages.push(String(t)); } } }); s.inServer = false; s.flush();
  };
  s.listenerCount = function() { return events.LATE_CAMERA_MODIFIERS.getListeners().size(); };
  // 坐标由测试显式提供，不用运动夹具冒充 Minecraft 物理。允许跳 tick 检查真实采样间隔。
  s.advance = function(x, y, z, ticks) {
    s.tick += typeof ticks === 'number' ? ticks : 1;
    s.position.x += x || 0; s.position.y += y || 0; s.position.z += z || 0;
    var ready = s.scheduled.filter(function(task) { return task.due <= s.tick; });
    s.scheduled = s.scheduled.filter(function(task) { return task.due > s.tick; });
    s.inServer = true; ready.forEach(function(task) { assert(typeof task.callback === 'function', 'Scheduled callback: ' + JSON.stringify(task)); task.callback({}); }); s.inServer = false;
  };
  s.traceLines = function() { return s.chat.filter(function(line) { return line.indexOf('[闪避轨迹 #') >= 0; }); };
  s.reloadServer(); s.reloadClient(); s.clientTick(); s.flush();
  return s;
}

test('270 degrees in 360ms triggers server protection and preserves forward velocity', function() {
  var s = fixture(); s.roll(); assert(s.protects.length === 0 && s.requestCount() === 1, 'No client protection; requests=' + s.requestCount() + '; warnings=' + s.warnings.join(' | ')); s.flush();
  assert(s.protects.length === 1 && s.protects[0].ticks === 8 && s.protects[0].source === 'kubejs:dabr_dodge', 'Separate YH protection source with ordinary graze range');
  near(s.velocity.x, -0.75, 'Right impulse'); near(s.velocity.y, -0.1, 'Vertical velocity preserved'); near(s.velocity.z, 1.2, 'Forward preserved');
  assert((s.spiritSpent === 20 && s.exhaustion === 0) && s.motions.length === 1 && s.sp.hasImpulse && !s.sp.hurtMarked, 'Native cost and sync without a later duplicate self packet');
});
test('a rejected protection grant still allows quick roll movement and receipt', function() {
  var s = fixture(); s.emptyBooster = false; s.rejectProtection = true;
  assert(s.quick(1, 0), 'Quick roll sent');
  near(s.velocity.x, .75, 'Movement survives protection failure');
  var receipt = s.sent.filter(function(p) { return p.server && p.channel === 'yh_dabr_dodge:result'; })[0];
  var result = JSON.parse(receipt.data.json);
  assert(result.accepted && result.protection_ticks === 0 && s.visuals.length === 1,
    'Client receives and plays a successful roll with the actual protection duration');
  assert(s.spiritSpent === 20, 'A successful roll costs spirit once');
});
test('left roll uses starting side rather than wrapped ending roll', function() { var s = fixture(); s.roll(-1); s.flush(); near(s.velocity.x, 0.75, 'Left impulse'); });
test('under threshold gives no dodge', function() { var s = fixture(); for (var i = 0; i < 8; i++) s.sample(30, 0); s.flush(); assert(s.protects.length === 0 && s.requestCount() === 0, '240 insufficient'); });
test('slow continuous rotation cannot accumulate beyond 500ms', function() { var s = fixture(); for (var i = 0; i < 30; i++) s.sample(30, 0, 100); s.flush(); assert(s.requestCount() === 0, 'No long-window accumulation'); });
test('small reverse motion subtracts angle', function() { var s = fixture(); for (var i = 0; i < 5; i++) s.sample(30, 0, 30); s.sample(-10, 0, 30); for (var j = 0; j < 4; j++) s.sample(30, 0, 30); assert(s.requestCount() === 0, '260 net'); s.sample(10, 0, 30); assert(s.requestCount() === 1, '270 net'); });
test('alternating 90-degree swings never sum absolute angles', function() { var s = fixture(); for (var i = 0; i < 12; i++) s.sample(i % 2 ? -90 : 90, 0, 35); assert(s.requestCount() === 0, 'No oscillation exploit'); });
test('pitch up/down grant protection without an extra impulse', function() {
  [1, -1].forEach(function(sign) { var s = fixture(); for (var i = 0; i < 9; i++) s.sample(0, 30 * sign); s.flush(); assert(s.protects.length === 1 && s.motions.length === 0 && (s.spiritSpent === 20 && s.exhaustion === 0), 'Pitch protects without adding velocity'); near(s.velocity.z, 1.2, 'No extra pitch motion'); assert(s.erases.join() === '3', 'Unequipped vertical gesture erases once'); });
});
test('only authorized pure vertical rolls pulse, also when spirit is depleted', function() {
  var s = fixture({vertical_erase_radius: 2.5}); s.emptyBooster = false;
  s.quick(1,0); s.tick += 10; s.time += 600;
  s.quick(1,1); s.tick += 10; s.time += 600;
  assert(s.erases.length === 0, 'Lateral and mixed rolls do not erase');
  s.spirit = 1; s.quick(0,-1);
  assert(s.spirit === 0 && s.protects.length === 2 && s.erases.join() === '2.5', 'Depleted roll still pulses but has no danmaku iframes');
  s.manual({direction:'up', id:'cooling'}); s.tick += 10;
  s.manual({direction:'up', id:'denied',angle_degrees:10});
  assert(s.erases.length === 1, 'Cooldown and invalid gestures cannot erase');
  s.config.vertical_erase_radius = 0; s.command(['reload']);
  s.manual({direction:'up', id:'disabled',vertical_erase_radius:10});
  assert(s.erases.length === 1 && s.spirit === 0, 'Disabled never passes zero to YH or accepts a client radius');
});
test('pure yaw is not a barrel-roll gesture', function() { var s = fixture(); for (var i = 0; i < 9; i++) s.sample(0, 0, 40, 30); assert(s.requestCount() === 0, 'Yaw alone ignored'); });
test('changing dominant axis cancels original candidate', function() { var s = fixture(); for (var i = 0; i < 5; i++) s.sample(30, 0); for (var j = 0; j < 5; j++) s.sample(0, 30); assert(s.requestCount() === 0, 'Mixed axes do not combine'); });
test('500ms window includes first sample duration', function() { var s = fixture(); s.sample(270, 0, 501); assert(s.requestCount() === 0, 'Stalled input cannot trigger'); s.sample(270, 0, 500); assert(s.requestCount() === 1, 'Exact boundary permitted'); });
test('high frame rate input keeps the same angular threshold', function() { var s = fixture(); for (var i = 0; i < 180; i++) s.sample(1.5, 0, 2); assert(s.requestCount() === 1, 'FPS-independent angles'); });
test('cooldown shared across axes and repeated spin does not chain', function() {
  var s = fixture(); s.roll(); s.flush(); s.tick += 10;
  for (var i = 0; i < 100; i++) s.sample(30, 0, 30);
  assert(s.requestCount() === 1, 'Continuous rotation remains latched');
  s.sample(0, 0, 200); s.clientTick(); s.roll(-1); s.flush(); assert(s.protects.length === 2, 'Idle rearms after cooldown');
});
test('all accepted maneuvers protect against ordinary damage for precisely four ticks', function() {
  ['gesture','quick','auto'].forEach(function(kind) {
    [0,100].forEach(function(spirit) {
      var s = fixture(); s.spirit = spirit; s.emptyBooster = false;
      if (kind === 'auto') {s.assessment = 'PREDICTED_HIT'; global.yhHasGlidingBooster = function(){return true;}; global.yhDodgeRescue(); s.flush();}
      else if (kind === 'quick') s.quick(1,0); else s.manual();
      assert(s.blocks('sword') && !s.blocks('bypass') && !s.blocks('danmaku'), 'Only ordinary hits are intercepted');
      assert(s.protects.length === (spirit ? 1 : 0), 'Danmaku protection requires spirit');
      s.tick += 7; assert(s.blocks('arrow'), 'Last protected tick');
      s.manual(); s.tick++; assert(!s.blocks('arrow'), 'Rejected request did not renew protection');
    });
  });
});
test('server dodge cooldown is exactly ten ticks', function() {
  var s = fixture(); s.manual({ id: 'first' });
  s.tick += 9; s.manual({ id: 'early' }); assert(s.protects.length === 1, 'Still cooling down at nine ticks');
  s.tick += 1; s.manual({ id: 'ready' }); assert(s.protects.length === 2, 'Available at ten ticks');
});
test('Mouse gestures and Booster rolls coexist with shared cooldown', function() {
  [0, 1].forEach(function(active) {
    var roll = fixture(); roll.emptyBooster = false; roll.booster.active = active;
    global.yhHasGlidingBooster = function() { return true; };
    roll.roll(-1); roll.flush();
    assert(!roll.quick(1, 0), 'Mouse gesture starts shared cooldown');
    var s = fixture(); s.emptyBooster = false; s.booster.active = active; s.boosterIndex = 1;
    assert(s.quick(1, 0), 'Local left input passes client gates');
    assert(roll.spiritSpent === 20 && roll.protects.length === 1, 'Equipped mouse gesture accepted exactly once');
    near(roll.velocity.x, active ? 7.5 : 0.75, 'Both inputs use the equipped impulse tier');
    assert(s.visuals.length === 1 && s.visuals[0][0] === 1 && s.visuals[0][1] === 0, 'Accepted left dodge rolls once');
    near(s.velocity.x, active ? 7.5 : 0.75, 'Selects the active or normal impulse');
    near(s.velocity.y, -0.1, 'Vertical motion preserved');
    near(s.velocity.z, 1.2, 'Forward motion preserved');
    assert(s.protects.length === 1 && s.protects[0].ticks === 8
      && s.spiritSpent === 20 && s.exhaustion === 0, 'Server spends spirit and grants protection');
    near(s.clientVelocity.x, s.velocity.x, 'Client receives same movement');
    assert(s.clientWrites === active, 'Only the large impulse needs an exact correction');
    var reply = s.sent.filter(function(p) { return p.server && p.channel === 'yh_dabr_dodge:result'; })[0];
    var data = JSON.parse(reply.data.json);
    assert(data.accepted && data.quick && data.direction === 'left' && data.booster === 'kubejs:booster_standard', 'Quick result identifies authorized action');
    assert(!s.quick(0, 1), 'Shared client cooldown prevents a second request');
    s.manual(); assert(s.protects.length === 1 && s.spiritSpent === 20, 'Server also shares the cooldown with gestures');
  });
});
test('quick dodge supports diagonals and needs an actual movement direction', function() {
  var s = fixture(); s.emptyBooster = false; s.booster.active = 1;
  assert(!s.quick(0, 0), 'No direction does not spend resources');
  assert(!s.quick(2, 0), 'Out-of-range input rejected locally');
  assert(s.quick(-1, 1), 'Diagonal input accepted');
  near(s.velocity.x, -7.5, 'Standard booster has only lateral impulse');
  near(s.velocity.z, 1.2, 'W adds no forward impulse');
  near(s.clientVelocity.x, s.velocity.x, 'Diagonal quick dodge is corrected after packet cap');
  near(s.clientVelocity.z, s.velocity.z, 'Diagonal forward velocity is corrected after packet cap');
});
test('gesture and button follow the same banked body axis without double playback', function() {
  [90, 180].forEach(function(bank) {
    [false, true].forEach(function(button) {
      var s = fixture(); s.emptyBooster = false; s.booster.active = 1;
      s.rotation = {yaw:90, pitch:30, roll:bank}; s.mc.player.yaw = 90; s.mc.player.pitch = 30;
      if (button) s.quick(-1,0); else { s.roll(); s.flush(); }
      near(s.velocity.x, bank === 90 ? 3.75 : 0, 'Bank and pitch rotate lateral displacement');
      near(s.velocity.y, -0.1 - (bank === 90 ? Math.sqrt(3)*3.75 : 0), 'Local right points below horizon');
      near(s.velocity.z, 1.2 + (bank === 180 ? 7.5 : 0), 'Inverted side follows heading');
      assert(s.visuals.length === (button ? 1 : 0), 'Only the button needs scripted playback');
    });
  });
});
test('quick dodge uses the server look direction when the mapped yaw property is unavailable', function() {
  var s = fixture(); s.emptyBooster = false; delete s.sp.yaw;
  assert(s.quick(0, 1) && s.spiritSpent === 20, 'Server-authorized forward dodge without a yaw property');
  near(s.velocity.x, 0, 'Up roll adds no forward impulse');
  near(s.velocity.z, 1.2, 'No sideways change');
});
test('quick dodge requires an equipped booster and adequate server spirit', function() {
  var s = fixture(); s.emptyBooster = true;
  assert(s.quick(1, 0) && s.protects.length === 0 && s.spiritSpent === 0, 'Server rejects empty slot without cost');
  s = fixture(); s.emptyBooster = false; s.spirit = 19;
  assert(s.quick(1, 0) && s.protects.length === 0 && s.spirit === 0 && s.spiritSpent === 19 && s.visuals.length === 1, 'Low balance rolls with no protection');
});
test('manual quick dodge yields to the YH pilot while an explicit rescue signal may request', function() {
  var s = fixture(); s.emptyBooster = false; s.pilot = true; s.booster.active = 1;
  assert(!global.yhDabrDodgeQuick(1, 0, 'manual'), 'Manual impulse does not fight active YH control');
  global.yhHasGlidingBooster = function() { return true; };
  global.yhDodgeRescue(); s.assessment = 'CLEAR'; global.yhDodgeRescue(); assert(!s.c2s.length, 'Unassessed and clear never rescue');
  s.assessment = 'PREDICTED_HIT'; global.yhDodgeRescue(); global.yhDodgeRescue();
  assert(s.c2s.length === 1, 'YH rescue request uses the same server-gated dodge channel');
  var packet = s.sent.filter(function(p) { return !p.server && p.channel === 'yh_dabr_dodge:quick'; })[0];
  assert(JSON.parse(packet.data.json).source === 'auto', 'Request preserves the signal origin');
  s.flush(); assert(s.protects.length === 1 && s.spiritSpent === 20, 'Server still authorizes cost and protection');
  near(s.clientVelocity.x, 7.5, 'Auto rescue gets the exact local velocity despite YH pilot control');
});
test('client reload unregisters Java listener by identity', function() { var s = fixture(); s.reloadClient(); s.clientTick(); s.flush(); s.time += 2000; s.tick += 40; s.clientTick(); s.flush(); assert(s.listenerCount() === 1, 'One native Java listener'); s.roll(); s.flush(); assert(s.protects.length === 1, 'No duplicate callbacks'); });
test('low FPS continuous movement is not mistaken for idle', function() { var s = fixture(); s.roll(); s.flush(); for (var i = 0; i < 10; i++) { s.tick += 4; s.sample(180, 0, 200); s.flush(); } assert(s.requestCount() === 1, 'A long moving frame cannot rearm'); });
test('MMB camera adjustments cannot generate dodge', function() { var s = fixture(); s.middle = true; s.roll(); assert(s.requestCount() === 0, 'Camera drag ignored'); });
test('GUI, pause, focus, pilot and movement restrictions cancel', function() {
  ['paused', 'unfocused', 'ungrabbed', 'pilot', 'restricted', 'beaten', 'water', 'lava', 'passenger', 'spectator', 'dead', 'grounded'].forEach(function(flag) {
    var s = fixture(); s[flag] = true; s.roll(); assert(s.requestCount() === 0, flag + ' blocked');
  }); var s = fixture(); s.mc.screen = {}; s.roll(); assert(s.requestCount() === 0, 'GUI blocked');
});
test('world change drops partial candidate and resynchronizes', function() { var s = fixture(); for (var i = 0; i < 5; i++) s.sample(30, 0); s.mc.level = {}; s.clientTick(); s.flush(); for (var j = 0; j < 4; j++) s.sample(30, 0); assert(s.requestCount() === 0, 'No cross-world gesture'); });
test('server rejects cooldown and duplicate request', function() { var s = fixture(); s.manual({ id: 'one' }); s.manual({ id: 'two' }); assert(s.protects.length === 1, 'Cooldown authoritative'); s.tick += 10; s.manual({ id: 'one' }); assert(s.protects.length === 1, 'Old successful id cannot replay'); });
test('server reload retains active cooldown', function() { var s = fixture(); s.manual(); s.reloadServer(); s.manual(); assert(s.protects.length === 1, 'Reload is not a cooldown reset'); });
test('spirit replaces hunger gate; creative is free', function() { var s = fixture(); s.food = 0; s.manual(); assert(s.protects.length === 1 && s.spiritSpent === 20 && s.exhaustion === 0, 'Hunger is independent'); s = fixture(); s.spirit = 19; s.manual(); assert(s.protects.length === 0 && s.spirit === 0 && s.motions.length === 1, 'Low balance rolls'); s = fixture(); s.creative = true; s.manual(); assert(s.protects.length === 1 && s.spiritSpent === 0 && s.exhaustion === 0, 'Creative free'); });
test('server independently rejects invalid physical state', function() {
  ['grounded', 'water', 'lava', 'beaten', 'passenger', 'spectator', 'dead', 'restricted'].forEach(function(flag) { var s = fixture(); s[flag] = true; s.manual(); assert(s.protects.length === 0, flag + ' server gate'); });
  var s = fixture(); s.rolling = false; s.manual(); assert(s.protects.length === 0, 'DABR off');
});
test('server validates telemetry, direction and unit basis', function() {
  [{ angle_degrees: 269 }, { elapsed_ms: 501 }, { elapsed_ms: 0 }, { angle_degrees: 'nan' }, { direction: 'teleport' }, { x: 200 }, { x: 0, y: 0, z: 0 }, { revision: 'old' }].forEach(function(value) { var s = fixture(); s.manual(value); assert(s.protects.length === 0, JSON.stringify(value)); });
});
test('client cannot select protection duration impulse or cost', function() { var s = fixture(); s.manual({ protection_ticks: 99999, lateral_impulse: 99, exhaustion: 0 }); assert(s.protects[0].ticks === 8 && (s.spiritSpent === 20 && s.exhaustion === 0), 'Server values'); near(s.velocity.x, -0.75, 'Fixed impulse'); });
test('custom initial bank and yaw define machine-local side', function() { var s = fixture(); s.rotation = { pitch: 0, yaw: 90, roll: 90 }; s.roll(); s.flush(); near(s.velocity.x, 0, 'Banked x'); near(s.velocity.y, -0.85, 'Machine right points down'); near(s.velocity.z, 1.2, 'Banked z'); });
test('operator reload updates parameters and debug/status commands work', function() { var s = fixture(); s.command(['debug', 'on']); s.command(['status']); s.config.angle_degrees = 180; s.command(['reload']); for (var i = 0; i < 6; i++) s.sample(30, 0); s.flush(); assert(s.protects.length === 1 && s.messages.length > 0, 'Live parameter sync'); var reload = s.commands.children.filter(function(n) { return n.name === 'reload'; })[0]; assert(!reload.allowed({ hasPermission: function() { return false; } }), 'Reload is operator-only'); });
test('replaced or throwing client console cannot break debug or dodge', function() {
  [{}, { info: function() { throw new Error('UI logger failed'); }, warn: function() { throw new Error('UI logger failed'); } }].forEach(function(logger) {
    var s = fixture(); s.reloadClient(logger); s.clientTick(); s.loaded({ server: s.sp.server }); s.flush();
    s.command(['debug', 'on']); s.roll(); s.flush(); assert(s.protects.length === 1, 'Dodge works with UI console');
    assert(s.messages.some(function(m) { return m.indexOf('已触发') >= 0; }), 'Actionbar survives failed logger');
  });
});
test('disabled or invalid config cannot grant protection', function() { var s = fixture({ enabled: false }); s.roll(); s.manual(); assert(s.protects.length === 0, 'Disabled'); s = fixture({ protection_ticks: 21 }); s.manual(); assert(s.protects.length === 0 && s.warnings.length > 0, 'Invalid config disabled'); });
test('missing YH API disables server without crashing other scripts', function() { var s = fixture(); s.missingApi = true; s.reloadServer(); s.loaded({ server: s.sp.server }); s.flush(); s.manual(); assert(s.protects.length === 0 && s.warnings.length > 0, 'Missing API graceful'); });
test('malformed packets have no side effects', function() { var s = fixture(); ['{', '{}', new Array(2050).join('x')].forEach(function(json) { s.c2s.push({ channel: 'yh_dabr_dodge:request', data: { json: json } }); s.flush(); }); assert(s.protects.length === 0 && s.exhaustion === 0, 'Invalid data ignored'); });
test('unload clears transient server state', function() { var s = fixture(); s.manual(); s.unloaded(); assert(Object.keys(global.yhDabrDodgeServerState.users).length === 0, 'No entities or world references retained'); });
test('debug off performs no coordinate reads or trace scheduling', function() {
  var s = fixture(); s.manual(); for (var i = 0; i < 12; i++) s.advance(-0.1, 0, 1);
  assert(s.positionReads === 0 && s.scheduleCalls === 0 && s.traceLines().length === 0, 'Debug off has no trace work');
});
test('active standard fast and slow Boosters use tenfold lateral impulse', function() {
  ['kubejs:booster_standard', 'kubejs:booster_fast', 'kubejs:booster_slow', 'kubejs:windcut'].forEach(function(id) {
    [-1, 1].forEach(function(sign) {
      var s = fixture(); s.javaVectors = true; s.booster.id = id; s.booster.active = 1;
      s.emptyBooster = false; s.quick(sign, 0);
      near(s.velocity.x, sign * 7.5, 'Booster impulse'); near(s.velocity.y, -0.1, 'Y preserved'); near(s.velocity.z, 1.2, 'Forward preserved');
      assert(s.protects.length === 1 && s.protects[0].ticks === 8 && (s.spiritSpent === 20 && s.exhaustion === 0) && s.motions.length === 1, 'Same authorization cost and protection');
      var reply = s.sent.filter(function(p) { return p.server && p.channel === 'yh_dabr_dodge:result'; })[0];
      assert(JSON.parse(reply.data.json).booster === id && JSON.parse(reply.data.json).lateral_impulse === 7.5, 'Server reports actual choice');
      for (var i = 0; i < 10; i++) s.advance(); assert(s.curiosCalls === 1, 'No permanent equipment polling');
    });
  });
});
test('inactive missing unsupported or stale Booster flags retain ordinary impulse', function() {
  ['inactive', 'emptyBooster', 'noBoosterNbt', 'missingBoosterSlot', 'missingCuriosHandler', 'curiosThrows', 'unsupported', 'staleFlag', 'missingApi'].forEach(function(kind) {
    var s = fixture(); s.booster.active = 1;
    if (kind === 'inactive' || kind === 'staleFlag') s.booster.active = 0;
    if (kind === 'staleFlag') s.sp.persistentData = { inboost: 1 };
    else if (kind === 'unsupported') s.booster.id = 'kubejs:booster_empty';
    else if (kind === 'missingApi') { s.missingCuriosApi = true; s.reloadServer(); }
    else s[kind] = true;
    s.manual(); near(s.velocity.x, -0.75, kind + ' ordinary impulse'); assert(s.protects.length === 1, 'Optional Curios cannot disable dodge');
  });
});
test('active Booster never adds movement to up or down dodge', function() {
  ['up', 'down'].forEach(function(direction) {
    var s = fixture(); s.booster.active = 1; s.manual({ direction: direction });
    near(s.velocity.x, 0, 'No X impulse'); near(s.velocity.y, -0.1, 'No Y impulse'); near(s.velocity.z, 1.2, 'No Z impulse');
    assert(s.protects.length === 1 && s.motions.length === 0 && (s.spiritSpent === 20 && s.exhaustion === 0), 'Protection and cost only');
  });
});
test('Booster impulse is independently configurable reloadable and defaulted for older JSON', function() {
  var s = fixture({ lateral_impulse: 0.6, booster_lateral_impulse: 1.8 }); s.emptyBooster = false; s.booster.active = 1; s.quick(-1,0); near(s.velocity.x, -1.8, 'Independent Booster value');
  s.config.booster_lateral_impulse = 2.75; s.command(['reload']); s.tick += 21; s.time += 1100; s.velocity.x = 0; s.quick(-1,0); near(s.velocity.x, -2.75, 'Reload updated value');
  s = fixture(); delete s.config.booster_lateral_impulse; s.command(['reload']); s.emptyBooster = false; s.booster.active = 1; s.quick(-1,0); near(s.velocity.x, -7.5, 'Older JSON uses default');
});
test('invalid Booster impulse disables configuration rather than applying unchecked movement', function() {
  [-0.1, 10.1, 'nan'].forEach(function(value) {
    var s = fixture({ booster_lateral_impulse: value }); s.booster.active = 1; s.manual();
    assert(s.protects.length === 0 && s.motions.length === 0 && s.warnings.length > 0, 'Invalid Booster impulse rejected');
  });
});
test('Booster choice cannot be spoofed by a client and is visible in debug', function() {
  var s = fixture(); s.command(['debug', 'on']); s.manual({ booster: 'kubejs:booster_fast', booster_lateral_impulse: 99 });
  near(s.velocity.x, -0.75, 'Client cannot claim equipped Booster');
  assert(s.traceLines()[0].indexOf('Booster=off 冲量=0.750') >= 0, 'Ordinary trace metadata');
  s.tick += 21; s.booster.active = 1; s.velocity.x = 0; s.emptyBooster = false; s.quick(-1,0);
  near(s.velocity.x, -7.5, 'Client cannot override server Booster impulse');
  assert(s.traceLines()[1].indexOf('Booster=kubejs:booster_standard 冲量=7.500') >= 0, 'Booster trace metadata');
  s.command(['status']); assert(s.chat.some(function(line) { return line.indexOf('0.75 / Booster 7.5') >= 0; }), 'Status exposes both values');
});
test('tenfold gesture reaches client after capped native packet with all components intact', function() {
  var s = fixture(); s.javaVectors = true; s.booster.active = 1; s.velocity.z = 8;
  s.emptyBooster = false; s.quick(-1,0);
  near(s.motions[0].velocity.x, -3.9, 'Verified native component cap');
  near(s.clientVelocity.x, -7.5, 'Full lateral speed on client');
  near(s.clientVelocity.z, 8, 'Preserve uncapped forward speed');
  assert(s.clientWrites === 1 && s.protects.length === 1 && (s.spiritSpent === 20 && s.exhaustion === 0), 'One authorized correction, cost and protection');
  assert(!s.sp.hurtMarked, 'Entity tracker will not send a later capped self packet for this impulse');
});
test('banked tenfold impulse retains its full vertical component on client', function() {
  var s = fixture(); s.booster.active = 1; s.rotation.roll = 90; s.roll(); s.flush();
  near(s.clientVelocity.y, -0.85, 'Ordinary banked gesture has a vertical component');
  near(s.clientVelocity.z, 1.2, 'Forward preserved');
});
test('ordinary dodge does not send or apply an extra full precision correction', function() {
  var s = fixture(); s.roll(); s.flush();
  near(s.clientVelocity.x, -0.75, 'Native packet still sufficient');
  assert(s.clientWrites === 0, 'No extra correction below native cap');
  var reply = s.sent.filter(function(p) { return p.server && p.channel === 'yh_dabr_dodge:result'; })[0];
  assert(!JSON.parse(reply.data.json).velocity, 'Avoid unnecessary payload');
});
test('stale rejected wrong-entity or invalid velocity results never apply a snapshot', function() {
  ['stale', 'rejected', 'entity', 'nonFinite', 'newSession', 'pilot', 'hover'].forEach(function(kind) {
    var s = fixture(); s.roll();
    var request = JSON.parse(s.c2s[0].data.json);
    var data = { id: request.id, accepted: true, remaining_ticks: 20, protection_ticks: 4, direction: 'right',
      velocity: { entity_id: 1, x: -7.5, y: 0, z: 1.2 } };
    if (kind === 'stale') data.id = 'old';
    else if (kind === 'rejected') data.accepted = false;
    else if (kind === 'entity') data.velocity.entity_id = 2;
    else if (kind === 'nonFinite') data.velocity.x = 'nan';
    else if (kind === 'newSession') s.mc.level = {};
    else if (kind === 'pilot') s.pilot = true;
    else if (kind === 'hover') s.cp.abilities.flying = true;
    s.clientHandlers['yh_dabr_dodge:result']({ getData: function() { return { getString: function() { return JSON.stringify(data); } }; } });
    assert(s.clientWrites === 0, kind + ' cannot overwrite current movement');
  });
});
test('dodge leaves pre-existing native hurt synchronization intact', function() {
  var s = fixture(); s.sp.hurtMarked = true; s.manual();
  assert(s.sp.hurtMarked === true, 'Do not suppress real damage synchronization');
});
test('native Java vector field/method collisions cannot suppress server acknowledgement', function() {
  var s = fixture(); s.javaVectors = true; s.command(['debug', 'on']); s.roll(); s.flush();
  assert(s.messages.some(function(line) { return line.indexOf('已触发 right') >= 0; }), 'Client receives success acknowledgement');
  assert(s.traceLines()[0].indexOf('v前=(0.000,-0.100,1.200) v后=(-0.750,-0.100,1.200)') >= 0, 'Native vector components');
  for (var i = 0; i < 10; i++) s.advance(-0.1, 0, 1);
  assert(s.traceLines().length === 11 && s.traceLines()[10].indexOf('侧移Σ=1.000') >= 0, 'All follow-up native vector reads work');
  s.time += 2100; s.clientTick(); assert(!s.messages.some(function(line) { return line.indexOf('确认超时') >= 0; }), 'No false timeout after accepted request');
});
test('debug traces t0 through t10 with XYZ and signed lateral projection', function() {
  var s = fixture(); s.command(['debug', 'on']); s.manual();
  var first = s.traceLines()[0];
  assert(first.indexOf('t+0 xyz=(10.000,80.000,-5.000)') >= 0, 'Start position');
  assert(first.indexOf('v前=(0.000,-0.100,1.200) v后=(-0.750,-0.100,1.200)') >= 0, 'Impulse before/after');
  assert(first.indexOf('v侧前/后=0.000/0.750') >= 0, 'Projected impulse');
  for (var i = 0; i < 10; i++) s.advance(-0.2, 0.03, 1);
  var lines = s.traceLines(), last = lines[10];
  assert(lines.length === 11 && s.scheduleCalls === 10 && s.scheduled.length === 0, 'Exactly ten bounded follow-up tasks');
  assert(last.indexOf('t+10 xyz=(8.000,80.300,5.000) Δ[1t]=(-0.200,0.030,1.000) Σ=(-2.000,0.300,10.000) 侧移Σ=2.000') >= 0, 'Measured coordinates and signed side distance');
  assert(last.indexOf('结束 净距=10.202 采样路程=10.202') >= 0, 'Summary');
  assert(s.logs.filter(function(line) { return line.indexOf('[YH Dodge Trace]') >= 0; }).length === 11, 'Each sample logged too');
  near(s.velocity.x, -0.75, 'Trace never mutates velocity'); assert(s.protects.length === 1 && (s.spiritSpent === 20 && s.exhaustion === 0) && s.motions.length === 1, 'No repeated gameplay effects');
  s.advance(); assert(s.traceLines().length === 11 && !global.yhDabrDodgeServerState.users['fixture-player'].trace, 'Finished trace released');
});
test('trace retains frozen banked side and exposes velocity damping', function() {
  var s = fixture(); s.command(['debug', 'on']); s.manual({ x: 0, y: -1, z: 0 });
  s.velocity = { x: 0, y: -0.425, z: 1.2 }; s.advance(0, -0.25, 2);
  var line = s.traceLines()[1]; assert(line.indexOf('侧移Σ=0.250') >= 0 && line.indexOf('v侧=0.425') >= 0, 'Banked projection uses Y, separates forward Z');
  s.advance(0, 0.5, 0); assert(s.traceLines()[2].indexOf('侧移Σ=-0.250') >= 0, 'Opposite movement stays signed');
});
test('pitch trace reports positions without claiming a lateral impulse', function() {
  var s = fixture(); s.command(['debug', 'on']); s.manual({ direction: 'up' }); s.advance(0, 1, 2);
  var lines = s.traceLines(); assert(lines[0].indexOf('上下闪避：无额外位移') >= 0 && lines[1].indexOf('Σ=(0.000,1.000,2.000)') >= 0, 'Pitch observed normally');
  assert(lines.join('|').indexOf('侧移Σ=') < 0 && s.motions.length === 0, 'No fabricated lateral axis or motion');
});
test('rejected dodge never starts another trace', function() {
  var s = fixture(); s.command(['debug', 'on']); s.grounded = true; s.manual(); assert(s.scheduleCalls === 0, 'Rejected state has no trace');
  s.grounded = false; s.manual(); s.manual(); assert(s.scheduleCalls === 1 && s.traceLines().length === 1, 'Cooldown rejection does not replace successful trace');
});
test('debug off cancels existing trace and does not revive it on enable', function() {
  var s = fixture(); s.command(['debug', 'on']); s.manual(); s.command(['debug', 'off']); s.command(['debug', 'on']);
  s.advance(5, 0, 5); assert(s.traceLines().length === 1 && s.scheduled.length === 0 && s.positionReads === 3, 'No stale samples after toggle');
});
test('death removal dimension logout and unload cancel pending trace', function() {
  ['death', 'removal', 'dimension', 'logout', 'unload'].forEach(function(kind) {
    var s = fixture(); s.command(['debug', 'on']); s.manual();
    if (kind === 'death') s.dead = true;
    if (kind === 'removal') s.removed = true;
    if (kind === 'dimension') s.sp.level.dimension = 'minecraft:the_nether';
    if (kind === 'logout') s.logout({ player: s.sp });
    if (kind === 'unload') s.unloaded();
    s.advance(100, 0, 100);
    assert(s.scheduleCalls === 1 && s.scheduled.length === 0 && s.positionReads === 3, kind + ' stops before reading new position');
    assert(!s.traceLines().some(function(line) { return line.indexOf('t+1 ') >= 0; }), kind + ' never combines worlds or players');
    if (kind === 'logout' || kind === 'unload') assert(Object.keys(global.yhDabrDodgeServerState.users).length === 0, 'No resurrected user state');
  });
});
test('server reload cancels old callbacks but retains debug and cooldown', function() {
  var s = fixture(); s.command(['debug', 'on']); s.manual(); s.reloadServer(); s.advance(1, 0, 1);
  assert(s.traceLines().length === 1 && s.positionReads === 3 && s.scheduled.length === 0, 'Old session discarded');
  s.manual(); assert(s.protects.length === 1 && global.yhDabrDodgeServerState.users['fixture-player'].debug, 'Debug and cooldown preserved');
});
test('a new dodge replaces an old trace without stale samples', function() {
  var s = fixture({ cooldown_ticks: 4, protection_ticks: 4 }); s.command(['debug', 'on']); s.manual();
  s.tick += 4; s.manual({ direction: 'left', x: 1 }); s.advance(0.1, 0, 1);
  assert(s.traceLines().length === 3 && s.traceLines()[2].indexOf('#2 left] t+1 ') >= 0, 'Only current trace continues');
  assert(s.scheduled.length === 1 && s.protects.length === 2, 'One live continuation');
});
test('delayed trace callback labels actual elapsed ticks without invented samples', function() {
  var s = fixture(); s.command(['debug', 'on']); s.manual(); s.advance(-0.3, 0, 2, 3);
  assert(s.traceLines()[1].indexOf('t+3 ') >= 0 && s.traceLines()[1].indexOf('Δ[3t]=') >= 0, 'True interval');
  s.advance(-0.7, 0, 7, 9); var lines = s.traceLines();
  assert(lines.length === 3 && lines[2].indexOf('t+12 ') >= 0 && lines[2].indexOf('结束') >= 0 && s.scheduled.length === 0, 'Bound by elapsed time too');
});
test('chat logger scheduler and position failures cannot break an authorized dodge', function() {
  ['traceChatThrows', 'logThrows', 'scheduleThrows', 'positionThrows', 'componentsThrow'].forEach(function(flag) {
    var s = fixture(); s.command(['debug', 'on']); s[flag] = true; s.manual(); s.advance(-0.1, 0, 1);
    assert(s.protects.length === 1 && s.motions.length === 1 && (s.spiritSpent === 20 && s.exhaustion === 0), flag + ' leaves gameplay effects once');
    near(s.velocity.x, -0.75, flag + ' leaves impulse');
    assert(s.sent.some(function(p) { return p.server && p.channel === 'yh_dabr_dodge:result' && JSON.parse(p.data.json).accepted; }), 'Success response delivered');
    if (flag === 'traceChatThrows') assert(s.logs.some(function(line) { return line.indexOf('[YH Dodge Trace]') >= 0; }), 'Log survives chat failure');
    if (flag === 'logThrows') assert(s.traceLines().length === 2, 'Chat survives log failure');
    if (flag === 'scheduleThrows' || flag === 'positionThrows' || flag === 'componentsThrow') assert(!global.yhDabrDodgeServerState.users['fixture-player'].trace, 'Failed trace released');
  });
  var s = fixture(); s.command(['debug', 'on']); s.manual(); s.positionThrows = true; s.advance();
  assert(s.scheduled.length === 0 && !global.yhDabrDodgeServerState.users['fixture-player'].trace, 'Mid-trace failure stops cleanly');
});
test('rejected telemetry cannot spend spirit or start cooldown', function() {
  var s = fixture(); s.manual({ angle_degrees: 1 });
  assert(s.spiritSpent === 0 && s.protects.length === 0, 'No debit before validation');
  s.manual(); assert(s.spiritSpent === 20 && s.protects.length === 1, 'Valid follow-up succeeds');
});
test('cooldown and replay reject without duplicate resource charges', function() {
  var s = fixture(); s.manual({ id: 'paid' }); s.manual({ id: 'duplicate' }); s.tick += 21; s.manual({ id: 'paid' });
  assert(s.spiritSpent === 20 && s.protects.length === 1 && s.exhaustion === 0, 'One successful debit only');
});
test('missing spirit service grants neither movement nor protection', function() {
  var s = fixture(); delete global.yhSpirit; s.manual();
  assert(s.protects.length === 0 && s.motions.length === 0 && s.spiritSpent === 0, 'Fail closed');
});
test('exactly twenty spirit can pay for one dodge', function() {
  var s = fixture(); s.spirit = 20; s.manual(); s.tick += 21; s.manual();
  assert(s.spirit === 0 && s.spiritSpent === 20 && s.protects.length === 1, 'No negative balance or free second dodge');
});
var TEST_RESULT = 'DABR Dodge: ' + count + ' scenarios passed' + (typeof REAL_EVENTS === 'undefined' ? '' : ' (installed Rhino + DABR event/SAM)');

// Leave a listener registered for a native call after Rhino leaves script evaluation.
var nativeCameraReads = 0, nativeCameraInput;
if (typeof REAL_EVENTS !== 'undefined') {
  var nativeCameraProbe = fixture();
  nativeCameraProbe.mc.isPaused = function() { nativeCameraReads++; return false; };
  var nativeCameraRotation = REAL_ROTATION.of(0, 0, 0);
  nativeCameraInput = REAL_CONTEXT.of(nativeCameraRotation, nativeCameraRotation, 0.04);
}
