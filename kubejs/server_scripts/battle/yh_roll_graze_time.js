(() => {
  var NORMAL_RATE = 20;
  var SLOW_RATE = 4;
  var HOLD_TICKS = 120;
  var RECOVERY_TICKS = 30;
  var TOTAL_TICKS = HOLD_TICKS + RECOVERY_TICKS;
  var GRAZE_LEAD_TICKS = 4;
  var SOURCE = 'kubejs:roll_graze_slow';
  var LEGACY_SOURCE = 'kubejs:roll_graze';
  var TimeData, TimeConfig, YHStg;
  var state = global.yhRollGrazeTimeState;
  if (!state || !state.slowdowns) state = { recent: new Map(), pending: new Map(), slowdowns: new Map() };
  global.yhRollGrazeTimeState = state;
  var initialized = false;

  try {
    TimeData = Java.loadClass('io.github.suel_ki.timeclock.core.data.TimeData');
    TimeConfig = Java.loadClass('io.github.suel_ki.timeclock.core.config.TCConfig');
    YHStg = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStg');
  } catch (error) {
    global.yhRollGrazeTime = false;
    console.warn('[Roll Graze Time] 时缩接口不可用：' + error);
    return;
  }

  function dimension(level) { return String(level.dimension); }
  function rateKey(dim) { return SOURCE + '/' + dim; }
  function rateIs(data, rate) {
    var current = Number(data.getTickrate()) === NORMAL_RATE ? Number(data.getTimeScale()) * NORMAL_RATE
      : Number(data.writeToTag().getFloat('virtualTickrate'));
    return Math.abs(current - rate) < 0.0001;
  }
  function publishRate(field, rate) {
    field.server.persistentData.putFloat(rateKey(field.dimension), rate);
    field.data.setVirtualTickrate(rate);
    field.rate = rate;
    field.data.sync(field.level);
  }

  function finish(field, reason) {
    state.slowdowns.delete(field.dimension);
    if (rateIs(field.data, field.rate)) field.data.setVirtualTickrate(NORMAL_RATE);
    field.server.persistentData.remove(rateKey(field.dimension));
    field.data.getWhitelist().remove(field.uuid, SOURCE);
    field.data.sync(field.level);
    YHStg.clearDanmakuProtection(field.player, SOURCE);
    console.info('[Roll Graze Time] Slowdown ended in ' + field.dimension + ': ' + reason);
  }

  function begin(player, at, cause, projectileId) {
    var level = player.level;
    var dim = dimension(level);
    if (!player.isAlive() || player.isRemoved() || state.slowdowns.has(dim)) return false;
    var data = TimeData.get(level).orElse(null);
    if (!data || data.isTimePaused() || Number(data.getTickrate()) !== NORMAL_RATE || !rateIs(data, NORMAL_RATE)) return false;

    var field = { player: player, uuid: player.getUuid(), server: player.server, level: level,
      dimension: dim, data: data, started: at, rate: NORMAL_RATE };
    YHStg.grantDanmakuProtection(player, SOURCE, TOTAL_TICKS + 1);
    state.slowdowns.set(dim, field);
    data.getWhitelist().putIfAbsent(field.uuid, SOURCE);
    publishRate(field, SLOW_RATE);
    console.info('[Roll Graze Time] Slowdown started for ' + player.username + ' in ' + dim
      + ': ' + cause + (projectileId === null ? '' : ' projectile #' + projectileId)
      + ', TPS=' + SLOW_RATE + ', hold=' + HOLD_TICKS + ', recovery=' + RECOVERY_TICKS);
    player.runCommandSilent('playsound timeclock:sakuya_the_world master @s ~ ~ ~ 0.6 1.25 1');
    player.displayClientMessage(Text.of('§b擦弹时缩'), true);
    return true;
  }

  function observe(player, isRoll, projectile, contact, protectionTicks) {
    if (!player || player.level.isClientSide() || !player.isAlive() || !player.isFallFlying()) return;
    var dim = dimension(player.level);
    if (state.slowdowns.has(dim) || state.pending.has(dim)) return;
    var at = Number(player.server.getTickCount());
    var uuid = String(player.getUuid());
    var entityId = Number(player.getId());
    var entry = state.recent.get(uuid);
    if (!entry || entry.dimension !== dim || entry.entityId !== entityId) {
      entry = { dimension: dim, entityId: entityId, armedUntil: -1, grazeAt: -Infinity };
      state.recent.set(uuid, entry);
    }
    if (isRoll) {
      entry.armedUntil = protectionTicks > 0 ? at + protectionTicks : -1;
      if (!protectionTicks || at - entry.grazeAt > GRAZE_LEAD_TICKS) return;
    } else {
      if (!projectile) return;
      entry.grazeAt = at;
      entry.grazeContact = contact;
      entry.projectileId = Number(projectile.getId());
      if (at >= entry.armedUntil) return;
    }
    state.pending.set(dim, { player: player, cause: entry.grazeContact, projectileId: entry.projectileId });
    state.recent.delete(uuid);
  }

  global.yhRollGrazeTime = {
    roll: function (player, protectionTicks) { observe(player, true, null, null, Number(protectionTicks) || 0); },
    graze: function (player, projectile, contact) { observe(player, false, projectile, contact || 'graze', 0); }
  };

  function initialize(server) {
    // Use TimeClock's native exemption for shots owned by a whitelisted player.
    TimeConfig.server().entity.entity_ownership_bypass = true;
    for (var level of server.getAllLevels()) {
      var dim = dimension(level);
      if (state.slowdowns.has(dim)) continue;
      var data = TimeData.get(level).orElse(null);
      if (!data) continue;
      var savedRate = Number(server.persistentData.getFloat(rateKey(dim)));
      if (savedRate > 0 && rateIs(data, savedRate)) data.setVirtualTickrate(NORMAL_RATE);
      server.persistentData.remove(rateKey(dim));
      var changed = data.getTimeBoxManager().removeTimeBoxIf(box => String(box.getId()).startsWith(LEGACY_SOURCE + '/'));
      var whitelist = data.getWhitelist().values();
      while (whitelist.remove(SOURCE)) changed = true;
      while (whitelist.remove(LEGACY_SOURCE)) changed = true;
      var frozen = data.getFreezeList().values();
      while (frozen.remove(LEGACY_SOURCE)) changed = true;
      if (changed || savedRate > 0) data.sync(level);
    }
    initialized = true;
  }

  ServerEvents.commandRegistry(event => {
    var commands = event.getCommands();
    event.register(commands.literal('rollgrazetime').requires(source => source.hasPermission(2))
      .then(commands.literal('test').executes(ctx => {
        var player = ctx.source.playerOrException;
        if (begin(player, Number(player.server.getTickCount()), 'preview', null)) return 1;
        ctx.source.sendFailure(Text.of('当前维度已有时缩、时停或其他时间设定'));
        return 0;
      })));
  });

  ServerEvents.loaded(event => initialize(event.server));
  ServerEvents.tick(event => {
    if (!initialized) initialize(event.server);
    var at = Number(event.server.getTickCount());
    state.slowdowns.forEach(field => {
      var elapsed = at - field.started;
      if (field.player.isRemoved() || !field.player.isAlive() || dimension(field.player.level) !== field.dimension) {
        finish(field, 'player left');
      } else if (field.data.isTimePaused() || Number(field.data.getTickrate()) !== NORMAL_RATE || !rateIs(field.data, field.rate)) {
        finish(field, 'TimeClock changed externally');
      } else if (elapsed >= TOTAL_TICKS) {
        finish(field, 'restored to 20 TPS');
      } else if (elapsed > HOLD_TICKS && elapsed % 2 === 0) {
        var t = (elapsed - HOLD_TICKS) / RECOVERY_TICKS;
        publishRate(field, SLOW_RATE + (NORMAL_RATE - SLOW_RATE) * t * t * (3 - 2 * t));
      }
    });
    state.pending.forEach((request, dim) => {
      if (dimension(request.player.level) === dim) begin(request.player, at, request.cause, request.projectileId);
    });
    state.pending.clear();
  });

  PlayerEvents.loggedOut(event => {
    var uuid = String(event.player.getUuid());
    state.recent.delete(uuid);
    state.pending.forEach((request, dim) => {
      if (String(request.player.getUuid()) === uuid) state.pending.delete(dim);
    });
    state.slowdowns.forEach(field => {
      if (String(field.uuid) === uuid) finish(field, 'player logged out');
    });
  });

  ServerEvents.unloaded(() => {
    state.slowdowns.forEach(field => finish(field, 'server stopped'));
    state.pending.clear();
    state.recent.clear();
    initialized = false;
  });
})();
