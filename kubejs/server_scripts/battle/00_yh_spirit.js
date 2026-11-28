// 独立灵力账户：不读写玩家 FoodData。公开 API 在调用时由其他脚本动态获取。
(() => {
  var PATH = 'kubejs/config/yh_spirit.json';
  var VALUE = 'yh_spirit_value', MAX = 'yh_spirit_max_override', WAIT = 'yh_spirit_regen_wait';
  var state = global.yhSpiritState || { users: {} };
  global.yhSpiritState = state;
  var settings;
  var defaults = { enabled: true, max_spirit: 100, regen_per_second: 10, regen_delay_ticks: 20,
    booster_per_second: 20, dodge_cost: 20, strong_attack_cost: 30,
    food_saturation_multiplier: 5, food_overrides: {}, creative_consumption: false, sync_interval_ticks: 5 };

  function warn(message) {
    try { console.warn('[灵力] ' + message); } catch (ignored) {}
  }
  function load() {
    try {
      var data = JsonIO.read(PATH);
      if (!data) throw new Error('缺少配置 ' + PATH);
      var next = {};
      Object.keys(defaults).forEach(function(key) {
        var value = typeof data[key] === 'undefined' ? defaults[key] : data[key];
        if (typeof defaults[key] === 'boolean') {
          if (value !== true && value !== false) throw new Error('需要布尔值：' + key);
          next[key] = value;
        } else if (key !== 'food_overrides') {
          var n = Number(value);
          if (!isFinite(n) || n < 0 || n > 100000) throw new Error('参数超出范围：' + key);
          if ((key === 'max_spirit' || key === 'sync_interval_ticks') && n < 1) throw new Error('参数必须大于零：' + key);
          if ((key === 'regen_delay_ticks' || key === 'sync_interval_ticks') && n !== Math.floor(n)) throw new Error('需要整数：' + key);
          next[key] = n;
        }
      });
      var overrides = data.food_overrides || {};
      if (typeof overrides !== 'object' || Array.isArray(overrides) || Object.keys(overrides).length > 512) throw new Error('食物覆盖表无效');
      next.food_overrides = {};
      Object.keys(overrides).forEach(function(id) {
        var amount = Number(overrides[id]);
        if (id.indexOf(':') < 1 || !isFinite(amount) || amount < 0 || amount > 100000) throw new Error('食物补灵值无效：' + id);
        next.food_overrides[id] = amount;
      });
      settings = next;
    } catch (error) {
      settings = Object.assign({}, defaults, { enabled: false });
      warn('配置无效，恢复和资源技能已关闭：' + error);
    }
  }
  load();
  function now(player) { return Number(player.server.getTickCount()); }
  function maximum(s) { return s.maxOverride > 0 ? s.maxOverride : settings.max_spirit; }
  function clamp(value, max) { return Math.max(0, Math.min(max, value)); }
  function save(player, s) {
    var nbt = player.persistentData;
    nbt.putDouble(VALUE, s.value);
    nbt.putDouble(MAX, s.maxOverride);
    nbt.putInt(WAIT, Math.ceil(s.wait));
    s.dirty = false; s.savedAt = now(player);
  }
  function user(player) {
    var id = String(player.uuid), s = state.users[id];
    if (!s) {
      var nbt = player.persistentData;
      var override = nbt.contains(MAX) ? Number(nbt.getDouble(MAX)) : 0;
      if (!isFinite(override) || override < 0 || override > 100000) override = 0;
      var max = override || settings.max_spirit;
      var value = nbt.contains(VALUE) ? Number(nbt.getDouble(VALUE)) : max;
      var wait = nbt.contains(WAIT) ? Number(nbt.getInt(WAIT)) : 0;
      s = { value: isFinite(value) ? clamp(value, max) : 0, maxOverride: override,
        wait: isFinite(wait) ? clamp(wait, 100000) : settings.regen_delay_ticks,
        lastTick: now(player), lastSync: -Infinity, sent: '', helloAt: -Infinity };
      state.users[id] = s;
      save(player, s);
    }
    return s;
  }
  function windcut(player) {
    var equipment = global.yhBoosterEquipment && global.yhBoosterEquipment(player);
    return equipment && equipment.id === 'kubejs:windcut';
  }
  function advance(player) {
    var s = user(player), at = now(player), elapsed = Math.max(0, at - s.lastTick);
    s.lastTick = at;
    var oldValue = s.value, oldWait = s.wait;
    s.value = clamp(s.value, maximum(s));
    if (settings.enabled && player.isAlive() && !player.isSpectator() && elapsed > 0) {
      var recovering = Math.max(0, elapsed - s.wait);
      s.wait = Math.max(0, s.wait - elapsed);
      if (recovering && s.value < maximum(s)) s.value = Math.min(maximum(s), s.value + recovering * settings.regen_per_second / 20 * (windcut(player) ? 1.5 : 1));
    }
    if (s.value !== oldValue || s.wait !== oldWait) s.dirty = true;
    return s;
  }
  function free(player) { return !settings.creative_consumption && player.isCreative(); }
  function sync(player, force) {
    var s = advance(player), at = now(player);
    if (!force && at - s.lastSync < settings.sync_interval_ticks) return;
    s.lastSync = at;
    var json = JSON.stringify({ uuid: String(player.uuid), entity_id: Number(player.getId()),
      current: Math.min(maximum(s), Math.round(s.value * 1000) / 1000), max: maximum(s),
      regen_wait_ticks: Math.ceil(s.wait), enabled: settings.enabled, creative_free: free(player),
      dodge_cost: cost('dodge', 1, player), booster_per_second: cost('boost', 1, player) });
    if (!force && json === s.sent) return;
    try {
      player.sendData('yh_spirit:state', { json: json });
      s.sent = json;
    } catch (error) {
      if (!s.warnedSync) { s.warnedSync = true; warn('状态同步失败：' + error); }
    }
  }
  function validAmount(amount) { return typeof amount === 'number' && isFinite(amount) && amount >= 0 && amount <= 100000; }
  function cost(action, scale, player) {
    var key = { boost: 'booster_per_second', dodge: 'dodge_cost', strong_attack: 'strong_attack_cost' }[action];
    if (!key) return NaN;
    return settings[key] * (player && windcut(player) ? 0.75 : 1) * (typeof scale === 'undefined' ? 1 : scale);
  }
  function canSpend(player, amount) {
    return settings.enabled && validAmount(amount) && player.isAlive() && !player.isSpectator()
      && (free(player) || advance(player).value + 1e-9 >= amount);
  }
  function spend(player, amount, source) {
    if (!canSpend(player, amount)) return false;
    if (free(player) || amount === 0) return true;
    var s = advance(player);
    s.value = Math.max(0, s.value - amount); s.wait = settings.regen_delay_ticks;
    save(player, s);
    if (source !== 'boost') sync(player, true);
    return true;
  }
  function restore(player, amount) {
    if (!validAmount(amount)) return 0;
    var s = advance(player), before = s.value;
    s.value = Math.min(maximum(s), s.value + amount);
    save(player, s); sync(player, true);
    return s.value - before;
  }
  var api = {
    get: function(player) { return advance(player).value; },
    getMax: function(player) { return maximum(advance(player)); },
    getSettings: function() { return JSON.parse(JSON.stringify(settings)); },
    cost: cost, isFree: free, canSpend: canSpend, spend: spend, restore: restore,
    canSpendAction: function(player, action, scale) { return canSpend(player, cost(action, scale, player)); },
    spendAction: function(player, action, scale) { return spend(player, cost(action, scale, player), action); },
    payDodge: function(player) {
      if (!settings.enabled || !player.isAlive() || player.isSpectator()) return 'unavailable';
      if (spend(player, cost('dodge', 1, player), 'dodge')) return 'paid';
      var s = advance(player);
      s.value = 0; s.wait = settings.regen_delay_ticks;
      save(player, s); sync(player, true);
      return 'depleted';
    },
    set: function(player, amount) {
      if (!validAmount(amount)) return false;
      var s = advance(player); s.value = clamp(amount, maximum(s));
      save(player, s); sync(player, true); return true;
    },
    setMax: function(player, amount) {
      if (!validAmount(amount) || amount < 1) return false;
      var s = advance(player); s.maxOverride = amount; s.value = Math.min(s.value, amount);
      save(player, s); sync(player, true); return true;
    }
  };
  global.yhSpirit = api;

  PlayerEvents.tick(event => {
    var p = event.player, s = advance(p);
    if (s.dirty && now(p) - s.savedAt >= 20) save(p, s);
    sync(p, false);
  });
  PlayerEvents.loggedIn(event => { sync(event.player, true); });
  PlayerEvents.loggedOut(event => {
    var p = event.player; save(p, advance(p)); delete state.users[String(p.uuid)];
  });
  PlayerEvents.respawned(event => {
    var p = event.player, s = user(p);
    // UUID 账户延续到新的玩家实体，不因死亡/返回末地重填灵力或丢失成长上限。
    s.lastTick = now(p); save(p, s); sync(p, true);
  });
  ServerEvents.loaded(event => event.server.players.forEach(p => sync(p, true)));
  ServerEvents.unloaded(event => {
    if (event && event.server) event.server.players.forEach(p => save(p, advance(p)));
    state.users = {};
  });
  NetworkEvents.dataReceived('yh_spirit:hello', event => {
    var p = event.player, s = user(p), at = now(p);
    if (at >= s.helloAt && at - s.helloAt < 20) return;
    s.helloAt = at; sync(p, true);
  });
  ItemEvents.foodEaten(event => {
    var p = event.player;
    if (!settings.enabled || !p || p.level.isClientSide() || !p.isAlive() || p.isSpectator()) return;
    var stack = event.item, amount;
    try {
      var id = String(stack.id);
      if (Object.prototype.hasOwnProperty.call(settings.food_overrides, id)) amount = settings.food_overrides[id];
      else {
        var props = stack.getItem().getFoodProperties(stack, p);
        if (!props) return;
        amount = Number(props.getNutrition()) * Number(props.getSaturationModifier()) * 2 * settings.food_saturation_multiplier;
      }
      if (validAmount(amount) && amount > 0) restore(p, amount);
    } catch (error) { warn('读取食物补灵失败：' + error); }
  });
  ServerEvents.commandRegistry(event => {
    var C = event.getCommands(), A = event.getArguments();
    function status(ctx) {
      var p = ctx.source.playerOrException, s = advance(p);
      p.tell('§b[灵力] §r' + s.value.toFixed(1) + ' / ' + maximum(s)
        + '；恢复 ' + settings.regen_per_second + '/秒；恢复等待 ' + Math.ceil(s.wait) + ' tick'
        + '；推进 ' + settings.booster_per_second + '/秒；闪避 ' + settings.dodge_cost
        + '；强攻 ' + settings.strong_attack_cost + '（接口预留）'
        + (free(p) ? '；创造模式免消耗' : '') + (settings.enabled ? '' : '；系统已关闭'));
      sync(p, true); return 1;
    }
    function setCommand(maximumValue) {
      return ctx => {
        var p = ctx.source.playerOrException, n = Number(A.DOUBLE.getResult(ctx, 'amount'));
        if (!(maximumValue ? api.setMax(p, n) : api.set(p, n))) { p.tell('§c灵力数值无效。'); return 0; }
        return status(ctx);
      };
    }
    event.register(C.literal('yhspirit').executes(status)
      .then(C.literal('status').executes(status))
      .then(C.literal('set').requires(source => source.hasPermission(2))
        .then(C.argument('amount', A.DOUBLE.create(event)).executes(setCommand(false))))
      .then(C.literal('max').requires(source => source.hasPermission(2))
        .then(C.argument('amount', A.DOUBLE.create(event)).executes(setCommand(true))))
      .then(C.literal('refill').requires(source => source.hasPermission(2)).executes(ctx => {
        var p = ctx.source.playerOrException; api.set(p, api.getMax(p)); return status(ctx);
      }))
      .then(C.literal('reload').requires(source => source.hasPermission(2)).executes(ctx => {
        ctx.source.server.players.forEach(p => save(p, advance(p)));
        load(); ctx.source.server.players.forEach(p => sync(p, true));
        ctx.source.sendSuccess(Text.of(settings.enabled ? '灵力配置已重新读取。' : '灵力配置未启用，请检查日志。'), false);
        return settings.enabled ? 1 : 0;
      })));
  });
})();
