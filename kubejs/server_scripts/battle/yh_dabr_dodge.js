// 服务端授权手势闪避。客户端只报告手势与起始侧向，不提供速度、保护时长或消耗。
// 左右为一次原生速度冲量，上下无额外位移；不循环接管物理，不修改 DABR / CMDCam。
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
  var defaults = { enabled: true, window_ms: 500, angle_degrees: 270, cooldown_ticks: 20,
    protection_ticks: 4, lateral_impulse: 0.75, booster_lateral_impulse: 7.5,
    start_speed_degrees: 180, quiet_speed_degrees: 20, rearm_idle_ms: 150,
    reverse_tolerance_degrees: 20, axis_dominance: 1.35 };
  var settings, revision, Api, RollEntity, Spells, MotionPacket, Curios, available = false;
  try {
    Api = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStg');
    if (typeof Api.grantDanmakuProtection !== 'function') throw new Error('需要 YH 0.38.0 保护接口');
    RollEntity = Java.loadClass('nl.enjarai.doabarrelroll.api.RollEntity');
    Spells = Java.loadClass('dev.xkmc.youkaishomecoming.content.spell.item.SpellContainer');
    MotionPacket = Java.loadClass('net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket');
    available = true;
  } catch (error) { console.warn('[YH Dodge] 服务端接口不可用，闪避未启用：' + error); }
  // 可选整合包适配：仅在成功请求时读取实际装备，不以可能残留的 inboost 标记判定。
  try { Curios = Java.loadClass('top.theillusivec4.curios.api.CuriosApi'); } catch (ignored) {}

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
        lateral_impulse: bounded(data, 'lateral_impulse', 0, 2, false),
        booster_lateral_impulse: bounded(data, 'booster_lateral_impulse', 0, 10, false),
        start_speed_degrees: bounded(data, 'start_speed_degrees', 1, 10000, false),
        quiet_speed_degrees: bounded(data, 'quiet_speed_degrees', 0, 1000, false),
        rearm_idle_ms: bounded(data, 'rearm_idle_ms', 0, 2000, true),
        reverse_tolerance_degrees: bounded(data, 'reverse_tolerance_degrees', 0, 90, false),
        axis_dominance: bounded(data, 'axis_dominance', 1, 4, false) };
      if (next.protection_ticks > next.cooldown_ticks || next.quiet_speed_degrees >= next.start_speed_degrees)
        throw new Error('保护不能长于冷却，静止门槛必须小于起手门槛');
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
  function activeBooster(player) {
    if (!Curios) return '';
    try {
      var handler = Curios.getCuriosHelper().getCuriosHandler(player).resolve().orElse(null);
      if (!handler) return '';
      var slot = handler.getCurios().get('booster');
      if (!slot) return '';
      var stack = slot.getStacks().getStackInSlot(0);
      if (stack.isEmpty()) return '';
      var id = String(stack.id);
      if (['kubejs:booster_standard', 'kubejs:booster_fast', 'kubejs:booster_slow', 'kubejs:windcut'].indexOf(id) < 0) return '';
      var nbt = stack.getNbt();
      return nbt && Number(nbt.getByte('Active')) === 1 ? id : '';
    } catch (ignored) { return ''; }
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
      var lateral = direction === 'left' || direction === 'right';
      traceLine(player, trace, 't+0 xyz=' + vector(trace.start) + ' v前=' + (before ? vector(before) : '未知')
        + ' v后=' + vector(after) + (lateral ? ' 侧轴=' + vector(axis)
          + ' v侧前/后=' + (before ? number(dot(before, axis)) : '未知') + '/' + number(dot(after, axis))
          : ' 上下闪避：无额外位移') + ' Booster=' + (movement.booster || 'off')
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
      remaining_ticks: Math.max(0, user(player).until - tick(player)), protection_ticks: accepted ? settings.protection_ticks : 0 };
    if (movement) { data.booster = movement.booster; data.lateral_impulse = movement.impulse; }
    if (accepted && (direction === 'left' || direction === 'right')) {
      try {
        var v = components(player.getDeltaMovement());
        if (Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > 3.9) {
          data.velocity = { entity_id: Number(player.getId()), x: v.x, y: v.y, z: v.z };
        }
      } catch (error) { info('[YH Dodge] 大速度快照读取失败：' + error); }
    }
    player.sendData(CHANNEL + 'result', { json: JSON.stringify(data) });
    if (user(player).debug) info('[YH Dodge] ' + String(player.username) + ' ' + JSON.stringify(data));
  }
  function blocked(player) {
    if (!player.isAlive() || player.isSpectator() || player.isPassenger() || player.onGround()
        || !player.isFallFlying() || player.abilities.flying || player.isInWaterOrBubble()
        || player.isInLava() || player.onClimbable() || player.hasEffect('youkaishomecoming:beaten')) return '当前状态不能闪避';
    if (!(player instanceof RollEntity) || !player['doABarrelRoll$isRolling']()) return 'DABR 未激活';
    if (Spells.restrictsManualMovement(player)) return '符卡正在控制移动';
    return null;
  }
  NetworkEvents.dataReceived(CHANNEL + 'hello', event => {
    var s = user(event.player), at = tick(event.player);
    if (at >= s.helloAt && at - s.helloAt < 20) return;
    s.helloAt = at; sendSettings(event.player);
  });
  NetworkEvents.dataReceived(CHANNEL + 'request', event => {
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
    var reason = blocked(player);
    if (reason) { result(player, id, false, reason); return; }
    var direction = String(data.direction);
    if (['left', 'right', 'up', 'down'].indexOf(direction) < 0) { result(player, id, false, '无效方向'); return; }
    var angle = Number(data.angle_degrees), elapsed = Number(data.elapsed_ms);
    if (!isFinite(angle) || angle < settings.angle_degrees || !isFinite(elapsed) || elapsed <= 0 || elapsed > settings.window_ms) {
      result(player, id, false, '手势未达门槛'); return;
    }
    var x = 0, y = 0, z = 0;
    if (direction === 'left' || direction === 'right') {
      x = Number(data.x); y = Number(data.y); z = Number(data.z);
      var length = Math.sqrt(x * x + y * y + z * z);
      if (!isFinite(length) || length < 0.99 || length > 1.01) { result(player, id, false, '侧向数据无效'); return; }
      x /= length; y /= length; z /= length;
    }
    var booster = activeBooster(player);
    var impulse = x !== 0 || y !== 0 || z !== 0 ? (booster ? settings.booster_lateral_impulse : settings.lateral_impulse) : 0;
    var movement = { booster: booster, impulse: impulse };
    // 资源仅由服务端独立灵力账户支付；不读写 FoodData，不接受客户端成本。
    if (!global.yhSpirit || !global.yhSpirit.spendAction(player, 'dodge')) {
      result(player, id, false, '灵力不足，或灵力系统未就绪'); return;
    }
    Api.grantDanmakuProtection(player, SOURCE, settings.protection_ticks);
    s.until = at + settings.cooldown_ticks; s.lastId = id;
    var before = null;
    if (x !== 0 || y !== 0 || z !== 0) {
      var previousVelocity = player.getDeltaMovement();
      if (s.debug) before = previousVelocity;
      var velocity = previousVelocity.add(x * impulse, y * impulse, z * impulse);
      // 本人同步由速度包 + 成功回执中的全精度快照完成；不再主动标记 hurtMarked，
      // 避免原版实体追踪器稍后用逐轴 ±3.9 截断值覆盖快照。保留已有受击标记。
      player.setDeltaMovement(velocity); player.hasImpulse = true;
      player.connection.send(new MotionPacket(player));
    }
    result(player, id, true, '', direction, movement);
    startTrace(player, s, direction, { x: x, y: y, z: z }, before, movement);
  });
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
        + settings.cooldown_ticks + ' tick；保护 ' + settings.protection_ticks + ' tick；侧向冲量 '
        + settings.lateral_impulse + ' / Booster ' + settings.booster_lateral_impulse
        + '；Booster=' + (activeBooster(p) || 'off') + '；灵力消耗='
        + (global.yhSpirit ? global.yhSpirit.cost('dodge') : '系统未就绪') + '。');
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
