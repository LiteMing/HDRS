// 服务端授权手势闪避。客户端只报告手势与起始侧向，不提供速度、保护时长或消耗。
// 左右沿机体侧轴追加一次速度；灵梦 Booster 的纯上下翻滚沿机体上下轴闪移并保留原速度。
(() => {
  var CHANNEL = 'yh_dabr_dodge:';
  var SOURCE = 'kubejs:dabr_dodge';
  var PATH = 'kubejs/config/yh_dabr_dodge.json';
  var state = global.yhDabrDodgeServerState || { users: {} };
  global.yhDabrDodgeServerState = state;
  // 热重载只撤销诊断任务，保留冷却；旧闭包下次执行时自行退出。
  var traceSession = {};
  state.traceSession = traceSession;
  Object.keys(state.users).forEach(id => { delete state.users[id].trace; });
  var TRACE_TICKS = 10;
  var defaults = { enabled: true, window_ms: 500, angle_degrees: 270, cooldown_ticks: 10,
    protection_ticks: 8, vertical_erase_radius: 3, lateral_impulse: 0.75, booster_lateral_impulse: 7.5,
    start_speed_degrees: 180, quiet_speed_degrees: 20, rearm_idle_ms: 150,
    reverse_tolerance_degrees: 20, axis_dominance: 1.35 };
  var DamageTags = Java.loadClass('net.minecraft.tags.DamageTypeTags');
  var YHDamage = Java.loadClass('dev.xkmc.youkaishomecoming.init.data.YHDamageTypes');
  var settings, revision, Api, RollEntity, Spells, MotionPacket, available = false;
  try {
    Api = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStg');
    if (typeof Api.grantDanmakuProtection !== 'function') throw new Error('需要 YH 0.38.0 保护接口');
    RollEntity = Java.loadClass('nl.enjarai.doabarrelroll.api.RollEntity');
    Spells = Java.loadClass('dev.xkmc.youkaishomecoming.content.spell.item.SpellContainer');
    MotionPacket = Java.loadClass('net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket');
    available = true;
  } catch (error) { console.warn('[YH Dodge] 服务端接口不可用，闪避未启用：' + error); }

  function bounded(data, key, min, max, integer) {
    var n = typeof data[key] === 'undefined' ? defaults[key] : Number(data[key]);
    if (!isFinite(n) || n < min || n > max || integer && n !== Math.floor(n)) throw new Error('参数超出范围：' + key);
    return n;
  }
  function load() {
    try {
      var data = JsonIO.read(PATH) || defaults;
      var next = { enabled: typeof data.enabled === 'undefined' ? true : String(data.enabled) === 'true',
        window_ms: bounded(data, 'window_ms', 100, 2000, true),
        angle_degrees: bounded(data, 'angle_degrees', 90, 1080, false),
        cooldown_ticks: bounded(data, 'cooldown_ticks', 1, 1200, true),
        protection_ticks: bounded(data, 'protection_ticks', 1, 100, true),
        vertical_erase_radius: bounded(data, 'vertical_erase_radius', 0, 16, false),
        lateral_impulse: bounded(data, 'lateral_impulse', 0, 2, false),
        booster_lateral_impulse: bounded(data, 'booster_lateral_impulse', 0, 10, false),
        start_speed_degrees: bounded(data, 'start_speed_degrees', 1, 10000, false),
        quiet_speed_degrees: bounded(data, 'quiet_speed_degrees', 0, 1000, false),
        rearm_idle_ms: bounded(data, 'rearm_idle_ms', 0, 2000, true),
        reverse_tolerance_degrees: bounded(data, 'reverse_tolerance_degrees', 0, 90, false),
        axis_dominance: bounded(data, 'axis_dominance', 1, 4, false) };
      if (next.protection_ticks > next.cooldown_ticks || next.quiet_speed_degrees >= next.start_speed_degrees)
        throw new Error('保护不能长于冷却，静止门槛必须小于起手门槛');
      next.danmaku_protection_ticks = typeof data.danmaku_protection_ticks === 'undefined' ? next.protection_ticks
        : bounded(data, 'danmaku_protection_ticks', 1, 100, true);
      settings = next;
    } catch (error) {
      settings = Object.assign({}, defaults, { enabled: false });
      console.warn('[YH Dodge] 配置无效，已关闭闪避：' + error);
    }
    var hash = 0; var json = JSON.stringify(settings);
    for (var i = 0; i < json.length; i++) hash = ((hash * 31) + json.charCodeAt(i)) | 0;
    revision = '1:' + hash;
  }
  load();
  function user(player) {
    var id = String(player.uuid);
    if (!state.users[id]) state.users[id] = { until: 0, lastId: '', debug: false, helloAt: -Infinity };
    return state.users[id];
  }
  function tick(player) { return Number(player.server.getTickCount()); }
  EntityEvents.hurt('minecraft:player', event => {
    var player = event.entity, entry = state.users[String(player.uuid)];
    if (!entry || !(entry.ordinaryUntil > tick(player))) return;
    // YH decides danmaku protection separately, including the depleted-spirit case.
    if (event.source.is(DamageTags.BYPASSES_INVULNERABILITY) || event.source.is(YHDamage.DANMAKU_TYPE)) return;
    event.cancel();
  });
  function boosterEquipment(player) {
    try {
      return typeof global.yhBoosterEquipment === 'function' ? global.yhBoosterEquipment(player) : null;
    } catch (ignored) { return null; }
  }
  function activeBooster(player) {
    var equipment = boosterEquipment(player);
    return equipment && equipment.active ? equipment.id : '';
  }
  function impulseFor(active) {
    return active ? settings.booster_lateral_impulse : settings.lateral_impulse;
  }
  function info(message) {
    try { if (typeof console.info === 'function') console.info(message); } catch (ignored) {}
  }
  // Vec3 的 x/y/z 同时是字段与方法；Rhino 对字段包装做 Number 转换会在游戏内抛 NPE。
  // 显式调用分量方法取得 primitive，避免 FieldAndMethods 的隐式转换路径。
  function components(v) { return { x: Number(v.x()), y: Number(v.y()), z: Number(v.z()) }; }
  function position(player) { return { x: Number(player.getX()), y: Number(player.getY()), z: Number(player.getZ()) }; }
  function difference(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  function number(n) { return (Math.abs(n) < 0.0005 ? 0 : n).toFixed(3); }
  function vector(v) { return '(' + number(v.x) + ',' + number(v.y) + ',' + number(v.z) + ')'; }
  function traceLine(player, trace, message) {
    var line = '[闪避轨迹 #' + trace.number + ' ' + trace.direction + '] ' + message;
    // 聊天记录可回看；日志与聊天彼此隔离，诊断输出失败不能影响已授权闪避。
    try { player.tell('§8' + line); } catch (ignored) {}
    info('[YH Dodge Trace] ' + String(player.username) + ' ' + line);
  }
  function startTrace(player, s, direction, axis, before, movement) {
    if (!s.debug) return;
    var trace;
    try {
      s.traceNumber = (s.traceNumber || 0) + 1;
      trace = { number: s.traceNumber, direction: direction, axis: axis,
        startTick: tick(player), lastTick: tick(player), dimension: String(player.level.dimension),
        start: position(player), last: null, distance: 0, samples: 0 };
      trace.last = trace.start;
      s.trace = trace;
      var after = components(player.getDeltaMovement());
      // 分量读取只发生在成功回执之后；左右保存冲量前不可变 Vec3，上下未施加冲量。
      before = before ? components(before) : after;
      var lateral = direction.indexOf('left') >= 0 || direction.indexOf('right') >= 0;
      traceLine(player, trace, 't+0 xyz=' + vector(trace.start) + ' v前=' + (before ? vector(before) : '未知')
        + ' v后=' + vector(after) + (lateral ? ' 侧轴=' + vector(axis)
          + ' v侧前/后=' + (before ? number(dot(before, axis)) : '未知') + '/' + number(dot(after, axis))
          : movement.blink !== undefined ? ' 上下闪移=' + number(movement.blink) : ' 上下闪避：无额外位移') + ' Booster=' + (movement.booster || 'off')
        + ' 冲量=' + number(movement.impulse) + '；记录后续 ' + TRACE_TICKS + ' tick');
      var sample = function() {
        // 不调用 user()，防止下线后为旧玩家重建状态。每次闪避最多挂起一个一次性任务。
        if (state.traceSession !== traceSession || state.users[String(player.uuid)] !== s || s.trace !== trace || !s.debug) return;
        try {
          if (!player.isAlive() || player.isRemoved() || String(player.level.dimension) !== trace.dimension) {
            delete s.trace;
            traceLine(player, trace, '记录终止：死亡、实体移除或切换维度'); return;
          }
          var at = tick(player), pos = position(player), step = difference(pos, trace.last);
          var total = difference(pos, trace.start), velocity = components(player.getDeltaMovement());
          var elapsed = at - trace.startTick, interval = at - trace.lastTick;
          trace.distance += Math.sqrt(dot(step, step)); trace.samples++;
          var done = elapsed >= TRACE_TICKS || trace.samples >= TRACE_TICKS;
          traceLine(player, trace, 't+' + elapsed + ' xyz=' + vector(pos) + ' Δ[' + interval + 't]=' + vector(step)
            + ' Σ=' + vector(total) + (lateral ? ' 侧移Σ=' + number(dot(total, axis)) : '')
            + ' v=' + vector(velocity) + (lateral ? ' v侧=' + number(dot(velocity, axis)) : '')
            + (done ? '；结束 净距=' + number(Math.sqrt(dot(total, total))) + ' 采样路程=' + number(trace.distance) : ''));
          trace.last = pos; trace.lastTick = at;
          if (done) delete s.trace;
          else player.server.scheduleInTicks(1, sample);
        } catch (error) {
          if (s.trace === trace) delete s.trace;
          info('[YH Dodge Trace] 记录中止：' + error);
        }
      };
      player.server.scheduleInTicks(1, sample);
    } catch (error) {
      if (s.trace === trace) delete s.trace;
      info('[YH Dodge Trace] 无法开始记录：' + error);
    }
  }
  function sendSettings(player) {
    var cfg = Object.assign({}, settings);
    cfg.enabled = available && cfg.enabled;
    player.sendData(CHANNEL + 'settings', { json: JSON.stringify({ settings: cfg, revision: revision,
      available: available, debug: user(player).debug }) });
  }
  function result(player, id, accepted, reason, direction, movement) {
    var data = { id: id, accepted: accepted, reason: reason, direction: direction || '',
      remaining_ticks: Math.max(0, user(player).until - tick(player)), protection_ticks: accepted ? movement.protection : 0 };
    if (movement) {
      data.booster = movement.booster;
      if (movement.erased !== undefined) data.erased = movement.erased;
      if (movement.blink !== undefined) data.blink_distance = movement.blink;
      data.lateral_impulse = movement.impulse;
      if (movement.quick) {
        data.quick = true;
        data.source = movement.source || 'manual';
      }
    }
    if (accepted && (direction === 'left' || direction === 'right' || movement && (movement.quick || movement.blink !== undefined))) {
      try {
        var v = components(player.getDeltaMovement());
        if (movement && movement.blink !== undefined || Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > 3.9) {
          data.velocity = { entity_id: Number(player.getId()), x: v.x, y: v.y, z: v.z };
        }
      } catch (error) { info('[YH Dodge] 大速度快照读取失败：' + error); }
    }
    player.sendData(CHANNEL + 'result', { json: JSON.stringify(data) });
    if (user(player).debug) info('[YH Dodge] ' + String(player.username) + ' ' + JSON.stringify(data));
  }
  function blocked(player, requireBarrelRoll) {
    if (!player.isAlive() || player.isSpectator() || player.isPassenger() || player.onGround()
        || !player.isFallFlying() || player.abilities.flying || player.isInWaterOrBubble()
        || player.isInLava() || player.onClimbable() || player.hasEffect('youkaishomecoming:beaten')) return '当前状态不能闪避';
    if (requireBarrelRoll && (!(player instanceof RollEntity) || !player['doABarrelRoll$isRolling']())) return 'DABR 未激活';
    if (Spells.restrictsManualMovement(player)) return '符卡正在控制移动';
    return null;
  }
  NetworkEvents.dataReceived(CHANNEL + 'hello', event => {
    var s = user(event.player), at = tick(event.player);
    if (at >= s.helloAt && at - s.helloAt < 20) return;
    s.helloAt = at; sendSettings(event.player);
  });
  // Sweep the body along one line. Slab entry is the first contact distance,
  // including partial collision shapes and diagonal corner hits.
  function blinkDistance(player, axis, limit) {
    var box = player.getBoundingBox(), level = player.level, border = level.getWorldBorder();
    var low = [box.minX, box.minY, box.minZ], high = [box.maxX, box.maxY, box.maxZ];
    var v = [axis.x, axis.y, axis.z], stop = Infinity;
    var min = [border.getMinX(), level.getMinBuildHeight(), border.getMinZ()];
    var max = [border.getMaxX(), level.getMaxBuildHeight(), border.getMaxZ()];
    for (var i = 0; i < 3; i++) {
      if (v[i] > 1e-9) stop = Math.min(stop, (max[i] - high[i]) / v[i]);
      if (v[i] < -1e-9) stop = Math.min(stop, (min[i] - low[i]) / v[i]);
    }
    function clip(a, b) {
      var enter = -Infinity, exit = Infinity;
      for (var k = 0; k < 3; k++) {
        if (Math.abs(v[k]) < 1e-9) {
          if (high[k] <= a[k] || low[k] >= b[k]) return;
        } else {
          var t1 = (a[k] - high[k]) / v[k], t2 = (b[k] - low[k]) / v[k];
          enter = Math.max(enter, Math.min(t1,t2)); exit = Math.min(exit, Math.max(t1,t2));
        }
      }
      if (exit > Math.max(0, enter)) stop = Math.min(stop, Math.max(0, enter));
    }
    var sweep = box.expandTowards(v[0]*limit, v[1]*limit, v[2]*limit);
    for (var cx = Math.floor(sweep.minX/16); cx <= Math.floor(sweep.maxX/16); cx++) {
      for (var cz = Math.floor(sweep.minZ/16); cz <= Math.floor(sweep.maxZ/16); cz++) {
        if (!level.hasChunk(cx, cz)) clip([cx*16,-Infinity,cz*16], [(cx+1)*16,Infinity,(cz+1)*16]);
      }
    }
    var range = Math.max(0, Math.min(limit, stop));
    if (!range) return 0;
    var shapes = level.getBlockCollisions(player, box.expandTowards(v[0]*range,v[1]*range,v[2]*range)).iterator();
    while (shapes.hasNext()) {
      var parts = shapes.next().toAabbs().iterator();
      while (parts.hasNext()) {
        var part = parts.next(); clip([part.minX,part.minY,part.minZ], [part.maxX,part.maxY,part.maxZ]);
      }
    }
    return Math.max(0, Math.min(limit, stop - 0.001));
  }
  function grantProtection(player, ticks) {
    try {
      Api.grantDanmakuProtection(player, SOURCE, ticks);
      return ticks;
    } catch (error) {
      console.warn('[YH Dodge] 弹幕保护失败：' + error);
      return 0;
    }
  }
  function performDodge(player, s, at, id, direction, axis, movement) {
    var vertical = direction === 'up' || direction === 'down';
    var blink = movement.booster === 'kubejs:reimu_valkyrie' && vertical;
    if (blink) {
      movement.blink = blinkDistance(player, axis, movement.impulse);
      movement.impulse = 0;
    }
    var payment = global.yhSpirit && global.yhSpirit.payDodge && global.yhSpirit.payDodge(player);
    if (payment !== 'paid' && payment !== 'depleted') {
      result(player, id, false, '灵力系统未就绪'); return;
    }
    s.ordinaryUntil = at + settings.protection_ticks;
    movement.protection = payment === 'paid'
      ? grantProtection(player, settings.danmaku_protection_ticks) : 0;
    s.until = at + settings.cooldown_ticks; s.lastId = id;
    // Only at the start, before a Reimu blink. YH radius 0 means unbounded, so skip it.
    if (vertical && settings.vertical_erase_radius > 0) {
      try { movement.erased = Api.eraseActiveDanmaku(player, settings.vertical_erase_radius, false); }
      catch (error) { console.warn('[YH Dodge] 起手消弹失败：' + error); }
    }
    var before = null;
    if (axis.x !== 0 || axis.y !== 0 || axis.z !== 0) {
      var previousVelocity = player.getDeltaMovement(), impulse = movement.impulse;
      if (s.debug) before = previousVelocity;
      if (blink && movement.blink > 0) {
        player.teleportTo(player.getX() + axis.x * movement.blink, player.getY() + axis.y * movement.blink,
          player.getZ() + axis.z * movement.blink);
      }
      var velocity = blink ? previousVelocity : previousVelocity.add(axis.x * impulse, axis.y * impulse, axis.z * impulse);
      // 本人同步由速度包 + 成功回执中的全精度快照完成；不主动标记 hurtMarked，保留已有受击标记。
      player.setDeltaMovement(velocity); player.hasImpulse = true;
      var hold = global.yhBoosterHolds && global.yhBoosterHolds[String(player.uuid)];
      if (hold && hold.activated) hold.rollUntil = at + 1;
      player.connection.send(new MotionPacket(player));
    }
    result(player, id, true, '', direction, movement);
    if (movement.source === 'manual' && global.yhRollGrazeTime) {
      global.yhRollGrazeTime.roll(player, movement.protection);
    }
    startTrace(player, s, direction, axis, before, movement);
  }
  function maneuverAxis(pose, strafe, lift) {
    var rad = Math.atan2(1, 0) / 90;
    var yaw = pose.yaw * rad, pitch = pose.pitch * rad, roll = pose.roll * rad;
    var sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    var sr = Math.sin(roll), cr = Math.cos(roll);
    var length = Math.max(1, Math.sqrt(strafe * strafe + lift * lift));
    var left = (strafe * cr - lift * sr) / length, up = (strafe * sr + lift * cr) / length;
    return { x: left * cy - up * sy * sp, y: up * cp, z: left * sy + up * cy * sp };
  }
  function receiveManeuver(event, quick) {
    var player = event.player;
    var data, id = '';
    try {
      var json = String(event.getData().getString('json'));
      if (json.length > 2048) return;
      data = JSON.parse(json); id = String(data.id || '');
      if (!id || id.length > 40) return;
    } catch (error) { return; }
    if (!available || !settings.enabled) { result(player, id, false, '服务端未启用'); return; }
    if (String(data.revision) !== revision) { sendSettings(player); result(player, id, false, '参数已变更，请重试'); return; }
    var s = user(player), at = tick(player);
    if (id === s.lastId) { result(player, id, false, '重复请求'); return; }
    if (at < s.until) { result(player, id, false, '冷却中'); return; }
    var reason = blocked(player, !quick);
    if (reason) { result(player, id, false, reason); return; }
    var strafe = data.strafe, forward = data.forward;
    if (!quick) {
      var angle = Number(data.angle_degrees), elapsed = Number(data.elapsed_ms);
      if (!isFinite(angle) || angle < settings.angle_degrees || !isFinite(elapsed) || elapsed <= 0 || elapsed > settings.window_ms) {
        result(player, id, false, '手势未达门槛'); return;
      }
      strafe = data.direction === 'left' ? 1 : data.direction === 'right' ? -1 : 0;
      forward = data.direction === 'up' ? 1 : data.direction === 'down' ? -1 : 0;
    }
    if ([-1,0,1].indexOf(strafe) < 0 || [-1,0,1].indexOf(forward) < 0 || !strafe && !forward) {
      result(player, id, false, '无效方向'); return;
    }
    var equipment = boosterEquipment(player);
    if (quick && !equipment) { result(player, id, false, '需要装备可用推进器'); return; }
    var booster = equipment ? equipment.id : '';
    // 同时按下纵横两键时沿用普通 Booster 的侧向冲量，不把 W/S 叠成垂直速度。
    var lift = !strafe && booster === 'kubejs:reimu_valkyrie' ? forward : 0;
    var pose = data.attitude, axis;
    if (!pose && !quick && strafe) {
      // Older gesture packets supplied an already rotated unit vector.
      var x = Number(data.x), y = Number(data.y), z = Number(data.z), length = Math.sqrt(x*x+y*y+z*z);
      if (!(length >= 0.99 && length <= 1.01)) { result(player, id, false, '侧向数据无效'); return; }
      axis = {x:x/length, y:y/length, z:z/length};
    } else {
      if (pose === undefined) pose = {yaw:Number(player.yaw), pitch:Number(player.pitch),
        roll:player['doABarrelRoll$isRolling']() ? Number(player['doABarrelRoll$getRoll']()) : 0};
      if (!pose || [pose.yaw, pose.pitch, pose.roll].some(v => typeof v !== 'number' || !isFinite(v))) {
        result(player, id, false, '无法读取朝向'); return;
      }
      axis = maneuverAxis(pose, strafe, lift);
    }
    var direction = (forward > 0 ? 'up' : forward < 0 ? 'down' : '') + (strafe > 0 ? 'left' : strafe < 0 ? 'right' : '');
    performDodge(player, s, at, id, direction, axis, { booster: booster,
      impulse: strafe || lift ? impulseFor(equipment && equipment.active) : 0, quick: quick,
      source: quick && data.source === 'auto' ? 'auto' : 'manual' });
  }
  NetworkEvents.dataReceived(CHANNEL + 'quick', event => receiveManeuver(event, true));
  NetworkEvents.dataReceived(CHANNEL + 'request', event => receiveManeuver(event, false));
  PlayerEvents.loggedIn(event => sendSettings(event.player));
  PlayerEvents.loggedOut(event => { delete state.users[String(event.player.uuid)]; });
  ServerEvents.loaded(event => event.server.players.forEach(sendSettings));
  ServerEvents.unloaded(() => { state.traceSession = null; state.users = {}; });
  ServerEvents.commandRegistry(event => {
    var C = event.getCommands();
    function status(ctx) {
      var p = ctx.source.playerOrException;
      p.tell('§b[闪避] §r' + (available && settings.enabled ? '已启用' : '未启用')
        + '；' + settings.angle_degrees + '° / ' + settings.window_ms + ' ms；冷却 '
        + settings.cooldown_ticks + ' tick；原版保护 ' + settings.protection_ticks
        + ' tick；弹幕保护 ' + settings.danmaku_protection_ticks + ' tick；侧向冲量 '
        + settings.lateral_impulse + ' / Booster ' + settings.booster_lateral_impulse
        + '；Booster=' + (activeBooster(p) || 'off') + '；灵力消耗='
        + (global.yhSpirit ? global.yhSpirit.cost('dodge', 1, p) : '系统未就绪') + '。');
      sendSettings(p); p.sendData(CHANNEL + 'diagnostic', {}); return 1;
    }
    function debugCommand(enabled) {
      return ctx => {
        var p = ctx.source.playerOrException; user(p).debug = enabled; sendSettings(p);
        if (!enabled) delete user(p).trace;
        p.tell('§b[闪避] §r调试提示已' + (enabled ? '开启；成功闪避后记录 ' + TRACE_TICKS + ' tick 服务端坐标 / 位移至聊天与日志' : '关闭') + '。'); return 1;
      };
    }
    event.register(C.literal('yhdodge').executes(status)
      .then(C.literal('status').executes(status))
      .then(C.literal('debug').then(C.literal('on').executes(debugCommand(true)))
        .then(C.literal('off').executes(debugCommand(false))))
      .then(C.literal('reload').requires(source => source.hasPermission(2)).executes(ctx => {
        load(); ctx.source.server.players.forEach(sendSettings);
        ctx.source.sendSuccess(Text.of('闪避配置已重新读取。'), false); return 1;
      })));
  });
})();
