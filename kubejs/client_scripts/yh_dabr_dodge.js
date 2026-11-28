// DABR 实际局部转动手势；服务端掌握参数、冷却、消耗和弹幕保护。
// /yhdodge status；/yhdodge debug on|off。无需中键，按住中键调整镜头时不识别。
// DABR invokes the adapter from mouse handling, outside KubeJS event dispatch.
function yhDabrDodgeCameraCallback(rollContext) {
  var bridge = global.yhDabrDodgeClientSession.cameraBridge;
  bridge.context.callSync(bridge.dispatch, bridge.scope, bridge.scope, [rollContext]);
}

function yhDabrDodgeCameraDispatch(rollContext) {
  var bridge = global.yhDabrDodgeClientSession.cameraBridge;
  var ownsTopCall = !bridge.context.hasTopCallScope();
  if (ownsTopCall) bridge.context.setTopCall(bridge.rootScope);
  try {
    bridge.observe(bridge.context.toObject(rollContext, bridge.scope));
  } finally {
    if (ownsTopCall) bridge.context.setTopCall(null);
  }
}

(function (scope) {
  var CHANNEL = 'yh_dabr_dodge:';
  var KEY = 'yhDabrDodgeClientSession';
  var log = typeof console !== 'undefined' ? console : null;
  function writeLog(level, message) {
    // AUI 可能替换共享 console；诊断失败不得打断原生旋转事件或网络回执。
    try { if (log && typeof log[level] === 'function') log[level](message); } catch (ignored) {}
  }
  var session = global[KEY] || { sequence: 0 };
  global[KEY] = session;
  var Events, Listener, scriptManager, Minecraft, Vec3, Clock, GLFW, Graze, Pilot;
  try {
    Events = Java.loadClass('nl.enjarai.doabarrelroll.api.event.RollEvents');
    Listener = Java.loadClass('nl.enjarai.doabarrelroll.api.event.RollEvents$CameraModifiersEvent');
    // 保存真正的 Java listener，重载时按身份撤销，不能重新适配同一个 JS 函数。
    if (session.listener) Events.LATE_CAMERA_MODIFIERS.unregister(session.listener);
    delete session.listener;
    delete session.cameraBridge;
    scriptManager = Java.loadClass('dev.latvian.mods.kubejs.KubeJS').getClientScriptManager();
    Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
    Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3');
    Clock = Java.loadClass('net.minecraft.Util');
    GLFW = Java.loadClass('org.lwjgl.glfw.GLFW');
    Graze = Java.loadClass('dev.xkmc.youkaishomecoming.content.capability.GrazeCapability');
    Pilot = Java.loadClass('dev.xkmc.youkaishomecoming.events.AutoDodgeClientHandlers');
  } catch (error) {
    writeLog('warn', '[YH Dodge] 客户端接口不可用，闪避识别未启用：' + error);
    return;
  }

  var settings = null, revision = '', debug = false;
  var rescueSide = 1;
  function predictedHit() {
    return typeof Pilot.routeAssessment === 'function' && String(Pilot.routeAssessment()) === 'PREDICTED_HIT';
  }
  global.yhDodgeRescue = function() {
    var mc = Minecraft.getInstance();
    if (settings && !pending && now() >= cooldownUntil && predictedHit() && quickEligible(mc, true)
        && global.yhHasGlidingBooster && global.yhHasGlidingBooster(mc.player)
        && global.yhDabrDodgeQuick(rescueSide, 0, 'auto')) rescueSide = -rescueSide;
  };
  var playerRef = null, levelRef = null, helloAt = -Infinity;
  var candidate = null, latched = false, quietSince = null;
  var pending = null, cooldownUntil = 0, lastStatus = '等待服务端参数';
  var lastDebugAt = -Infinity, warned = false;

  function now() { return Number(Clock.getNanos()) / 1000000; }
  function diagnostic(reason, force) {
    lastStatus = reason;
    var time = now();
    if (!debug || !force && time - lastDebugAt < 500) return;
    lastDebugAt = time;
    writeLog('info', '[YH Dodge] ' + reason);
    var player = Minecraft.getInstance().player;
    if (player) player.displayClientMessage(Text.of('§b[闪避] §r' + reason), true);
  }
  function clear(reason) {
    if (candidate) diagnostic(reason, false);
    candidate = null;
  }
  function eligible(mc) {
    var p = mc.player;
    return !!(p && mc.level && p.isAlive() && !p.isSpectator() && !p.isPassenger()
      && p.isFallFlying() && !p.onGround() && !p.abilities.flying
      && !p.isInWaterOrBubble() && !p.isInLava() && !p.onClimbable()
      && !p.hasEffect('youkaishomecoming:beaten')
      && p['doABarrelRoll$isRolling']() && !Graze.HOLDER.get(p).isSpellMovementRestricted()
      && !Pilot.isControllingVelocity() && !mc.isPaused() && mc.screen === null
      && mc.isWindowActive() && mc.mouseHandler.isMouseGrabbed()
      && GLFW.glfwGetMouseButton(mc.getWindow().getWindow(), GLFW.GLFW_MOUSE_BUTTON_MIDDLE) !== GLFW.GLFW_PRESS);
  }
  function sendManeuver(player, input, strafe, forward, attitude, gesture) {
    var time = now(), id = String(++session.sequence);
    var quick = input !== 'gesture';
    var data = { id: id, revision: revision, strafe: strafe, forward: forward, attitude: attitude, source: input };
    if (gesture) {
      data.elapsed_ms = time - gesture.start;
      data.angle_degrees = gesture.angle;
      data.direction = strafe > 0 ? 'left' : strafe < 0 ? 'right' : forward > 0 ? 'up' : 'down';
    }
    pending = { id: id, at: time, quick: quick, strafe: strafe, forward: forward };
    candidate = null; latched = true;
    cooldownUntil = time + settings.cooldown_ticks * 50;
    player.sendData(CHANNEL + (quick ? 'quick' : 'request'), { json: JSON.stringify(data) });
    diagnostic('翻滚 ' + id + '：等待服务端确认', true);
    return true;
  }
  function quickEligible(mc, automatic) {
    var p = mc.player;
    return !!(p && mc.level && p.isAlive() && !p.isSpectator() && !p.isPassenger()
      && p.isFallFlying() && !p.onGround() && !p.abilities.flying
      && !p.isInWaterOrBubble() && !p.isInLava() && !p.onClimbable()
      && !p.hasEffect('youkaishomecoming:beaten')
      && !Graze.HOLDER.get(p).isSpellMovementRestricted()
      && (automatic || !Pilot.isControllingVelocity())
      && mc.isWindowActive() && !mc.isPaused() && mc.screen === null
      && (automatic || GLFW.glfwGetMouseButton(mc.getWindow().getWindow(), GLFW.GLFW_MOUSE_BUTTON_MIDDLE) !== GLFW.GLFW_PRESS));
  }
  global.yhDabrDodgeQuick = function(strafe, forward, source) {
    var mc = Minecraft.getInstance(), time = now();
    var p = mc.player;
    var automatic = source === 'auto';
    strafe = Number(strafe); forward = Number(forward);
    var reason = !settings || !revision ? '等待参数同步' : !settings.enabled ? '服务端关闭'
      : p !== playerRef || mc.level !== levelRef ? '玩家会话切换' : pending ? '等待回执'
      : time < cooldownUntil ? '冷却中' : !quickEligible(mc, automatic) ? '滑翔或控制状态受限' : '';
    if (reason && !automatic) writeLog('info', '[YH Dodge] 方向键已识别：' + reason);
    if (reason || (automatic && !predictedHit())
        || !isFinite(strafe) || !isFinite(forward)
        || Math.abs(strafe) > 1 || Math.abs(forward) > 1
        || strafe !== Math.floor(strafe) || forward !== Math.floor(forward)
        || strafe === 0 && forward === 0) return false;
    return sendManeuver(p, automatic ? 'auto' : 'manual', strafe, forward, {
      yaw: Number(p.yaw), pitch: Number(p.pitch),
      roll: p['doABarrelRoll$isRolling']() ? Number(p['doABarrelRoll$getRoll']()) : 0
    });
  };
  function rearm(time) {
    if (latched && !pending && time >= cooldownUntil && quietSince !== null
        && time - quietSince >= settings.rearm_idle_ms) latched = false;
  }
  function observe(context) {
    try {
      var mc = Minecraft.getInstance(), time = now();
      if (!settings || !settings.enabled || mc.player !== playerRef || mc.level !== levelRef
          || !eligible(mc)) { quietSince = null; clear('当前状态不接收手势'); return; }
      var delta = context.getRotationDelta();
      // DABR 输入量在真实应用处还有 0.15 倍换算，不是直接以度为单位。
      var roll = Number(delta.roll()) * 0.15, pitch = Number(delta.pitch()) * 0.15;
      var yaw = Number(delta.yaw()) * 0.15, dt = Number(context.getRenderDelta()) * 1000;
      if (!isFinite(roll) || !isFinite(pitch) || !isFinite(yaw) || !isFinite(dt)
          || dt <= 0 || dt > settings.window_ms) { quietSince = null; clear('采样间隔异常'); return; }
      var magnitude = Math.max(Math.abs(roll), Math.abs(pitch), Math.abs(yaw));
      var speed = magnitude * 1000 / dt;
      // 用实际零 / 低速输入确认停手，不能把低 FPS 的长采样间隔当成空闲。
      if (speed > settings.quiet_speed_degrees) quietSince = null;
      else if (quietSince === null) quietSince = time - dt;
      rearm(time);
      if (pending || latched || time < cooldownUntil) { clear('冷却或等待停手'); return; }
      if (candidate && time - candidate.start > settings.window_ms) clear('超过识别窗口');
      if (!candidate) {
        if (speed < settings.start_speed_degrees) return;
        var axis = Math.abs(roll) >= Math.abs(pitch) ? 'roll' : 'pitch';
        var value = axis === 'roll' ? roll : pitch;
        var other = Math.max(axis === 'roll' ? Math.abs(pitch) : Math.abs(roll), Math.abs(yaw));
        if (Math.abs(value) < other * settings.axis_dominance || value === 0) return;
        var attitude = context.getCurrentRotation();
        candidate = { axis: axis, sign: value > 0 ? 1 : -1, angle: 0, peak: 0,
          start: time - dt, attitude: {yaw: Number(attitude.yaw()), pitch: Number(attitude.pitch()), roll: Number(attitude.roll())} };
      }
      var value = candidate.axis === 'roll' ? roll : pitch;
      var other = Math.max(candidate.axis === 'roll' ? Math.abs(pitch) : Math.abs(roll), Math.abs(yaw));
      if (other > Math.abs(value) * settings.axis_dominance
          && other * 1000 / dt >= settings.start_speed_degrees) { clear('转动轴改变'); return; }
      candidate.angle += value * candidate.sign;
      candidate.peak = Math.max(candidate.peak, candidate.angle);
      if (candidate.peak - candidate.angle > settings.reverse_tolerance_degrees) {
        clear('反向转动，取消本次手势'); return;
      }
      if (time - candidate.start > settings.window_ms) { clear('超过识别窗口'); return; }
      if (candidate.angle < settings.angle_degrees) return;
      sendManeuver(mc.player, 'gesture', candidate.axis === 'roll' ? -candidate.sign : 0,
        candidate.axis === 'pitch' ? -candidate.sign : 0, candidate.attitude, candidate);
    } catch (error) {
      candidate = null;
      if (!warned) { warned = true; writeLog('warn', '[YH Dodge] 识别失败：' + error); }
    }
  }

  session.cameraBridge = {
    context: scriptManager.context,
    rootScope: scriptManager.topLevelScope,
    scope: scope,
    dispatch: yhDabrDodgeCameraDispatch,
    observe: observe
  };
  session.listener = new Listener({ applyCameraModifiers: yhDabrDodgeCameraCallback });
  // 现有 DABR 灵敏度、平滑、banking 之后；只观察，不改旋转。
  Events.LATE_CAMERA_MODIFIERS.register(session.listener, 2000000000);

  NetworkEvents.dataReceived(CHANNEL + 'settings', event => {
    var data = JSON.parse(String(event.getData().getString('json')));
    settings = data.settings; revision = String(data.revision); debug = !!data.debug;
    clear('参数已同步');
    diagnostic(data.available && settings.enabled ? '识别已就绪' : '服务端未启用闪避', false);
  });
  NetworkEvents.dataReceived(CHANNEL + 'result', event => {
    var data = JSON.parse(String(event.getData().getString('json')));
    if (!pending || String(data.id) !== pending.id) return;
    var request = pending;
    if (request.quick) writeLog('info', '[YH Dodge] 翻滚回执 #' + request.id + ' ' + (data.accepted ? data.direction + (data.blink_distance !== undefined ? ' 闪移=' + data.blink_distance : ' 冲量=' + data.lateral_impulse) : data.reason));
    pending = null;
    cooldownUntil = now() + Number(data.remaining_ticks) * 50;
    // 原版速度包已先到；仅对当前请求和同一玩家会话修正逐轴 ±3.9 的截断。
    var v = data.velocity, mc = Minecraft.getInstance(), p = mc.player;
    if (data.accepted && data.quick && request.quick && p && p === playerRef && mc.level === levelRef && p.isAlive()) {
      if (global.yhRollPlayback) global.yhRollPlayback.start(p, request.id, request.strafe, request.forward);
    }
    if (data.accepted && v && p === playerRef && mc.level === levelRef && p && p.isAlive()
        && p.isFallFlying() && !p.abilities.flying && !p.isPassenger()
        && (!Pilot.isControllingVelocity() || data.quick && data.source === 'auto')
        && !Graze.HOLDER.get(p).isSpellMovementRestricted()) {
      var x = Number(v.x), y = Number(v.y), z = Number(v.z);
      if (Number(v.entity_id) === Number(p.getId()) && isFinite(x) && isFinite(y) && isFinite(z))
        p.setDeltaMovement(new Vec3(x, y, z));
    }
    diagnostic(data.accepted ? '已触发 ' + data.direction + '，保护 ' + data.protection_ticks + ' tick'
      : '未触发：' + data.reason, true);
  });
  NetworkEvents.dataReceived(CHANNEL + 'diagnostic', () => {
    var mc = Minecraft.getInstance();
    if (mc.player) mc.player.tell('§b[闪避客户端] §r' + lastStatus + '；接口=' + (session.listener ? '已注册' : '缺失')
      + '；参数=' + (settings ? '已同步' : '未收到') + '；输入=' + (settings && eligible(mc) ? '可用' : '受限')
      + '；调试=' + (debug ? 'on' : 'off'));
  });
  ClientEvents.tick(() => {
    var mc = Minecraft.getInstance(), time = now();
    if (mc.player !== playerRef || mc.level !== levelRef) {
      global.yhDodgePose = false; playerRef = mc.player; levelRef = mc.level; settings = null; revision = '';
      candidate = null; pending = null; latched = false; quietSince = null;
      helloAt = -Infinity; cooldownUntil = 0;
    }
    if (!mc.player || !mc.level) return;
    if (!settings && time - helloAt >= 2000) {
      helloAt = time; mc.player.sendData(CHANNEL + 'hello', {});
    }
    if (pending && time - pending.at > 2000) {
      pending = null; diagnostic('服务端确认超时；请检查服务端脚本 / YH 版本', true);
    }
    if (!settings) return;
    if (!eligible(mc)) { quietSince = null; clear('当前状态不接收手势'); }
    else rearm(time);
  });
  ClientEvents.loggedOut(() => {
    global.yhDodgePose = false; candidate = null; pending = null; settings = null; playerRef = null; levelRef = null;
    latched = false; quietSince = null; cooldownUntil = 0;
  });
})(this);
