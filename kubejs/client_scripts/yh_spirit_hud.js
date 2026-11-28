// 使用 KubeJS 原生 paintScreen：只画 HUD，不读取或预测 FoodData。
(() => {
  var Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
  var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
  var texture = new ResourceLocation('kubejs', 'textures/gui/spirit_bar.png');
  var Curios = null, boosterTag = null;
  try {
    Curios = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
    boosterTag = new ResourceLocation('kubejs', 'gliding_boosters');
  } catch (ignored) {}
  var hud = { enabled: true, item_bar_enabled: true, width: 182, height: 5, x_offset: -91, bottom_offset: 29, show_numbers: false };
  try {
    var data = JsonIO.read('kubejs/config/yh_spirit_hud.json') || {};
    Object.keys(hud).forEach(function(key) {
      // JsonIO.read 返回 Java Map；Rhino 包装值的 typeof 不一定是 boolean/number。
      if (typeof hud[key] === 'boolean') {
        if (String(data[key]) === 'true') hud[key] = true;
        else if (String(data[key]) === 'false') hud[key] = false;
      } else if (typeof data[key] !== 'undefined' && data[key] !== null && isFinite(Number(data[key]))) {
        hud[key] = Math.round(Number(data[key]));
      }
    });
    hud.width = Math.max(64, Math.min(600, hud.width));
    hud.height = Math.max(3, Math.min(16, hud.height));
    hud.bottom_offset = Math.max(hud.height + 4, Math.min(1000, hud.bottom_offset));
  } catch (ignored) {}
  var state = null, playerRef = null, levelRef = null, retry = 0;
  var hasBooster = false, boosterCheckTicks = 0;
  function reset() {
    state = null; playerRef = null; levelRef = null; retry = 0;
    hasBooster = false; boosterCheckTicks = 0;
  }
  function equippedBooster(player) {
    if (!Curios || !boosterTag) return false;
    try {
      var inventory = Curios.getCuriosInventory(player).resolve().orElse(null);
      var slot = inventory && inventory.getCurios().get('booster');
      if (!slot) return false;
      var stacks = slot.getStacks();
      for (var i = 0; i < stacks.getSlots(); i++) {
        var stack = stacks.getStackInSlot(i);
        if (!stack.isEmpty() && stack.hasTag(boosterTag)) return true;
      }
    } catch (ignored) {}
    return false;
  }
  function visible(mc) {
    var p = mc.player;
    return hud.enabled && state && state.enabled && hasBooster && mc.screen == null && p && mc.level
      && p === playerRef && mc.level === levelRef && p.isAlive() && !p.isSpectator() && !mc.options.hideGui;
  }
  function barY(height) { return Math.max(14, Math.min(height - hud.height - 4, height - hud.bottom_offset)); }
  // Keep vanilla status rows in place; the spirit bar occupies the XP slot.
  global.yhSpiritReserveHud = function() {
    return;
  };
  global.yhSpiritClient = {
    getBarFraction: function() {
      var mc = Minecraft.getInstance();
      return !hud.item_bar_enabled || !state || !state.enabled || mc.player !== playerRef || mc.level !== levelRef
        ? null : state.current / state.max;
    },
    // 仅决定是否预测进入滑翔；服务端仍会独立校验并扣费。
    canBoost: function() {
      var mc = Minecraft.getInstance();
      if (!state || mc.player !== playerRef || mc.level !== levelRef) return null;
      return state.enabled && (state.creativeFree || state.current + 1e-9 >= state.boosterPerSecond / 20);
    }
  };
  NetworkEvents.dataReceived('yh_spirit:state', event => {
    var mc = Minecraft.getInstance(), p = mc.player;
    if (!p || !mc.level) return;
    try {
      var json = String(event.getData().getString('json'));
      if (json.length > 2048) return;
      var next = JSON.parse(json), current = Number(next.current), max = Number(next.max);
      if (String(next.uuid) !== String(p.uuid) || Number(next.entity_id) !== Number(p.getId())
          || !isFinite(current) || !isFinite(max) || max < 1 || max > 100000 || current < 0 || current > max) return;
      playerRef = p; levelRef = mc.level;
      var boosterCost = Number(next.booster_per_second);
      if (!isFinite(boosterCost) || boosterCost < 0 || boosterCost > 100000) return;
      state = { current: current, max: max, enabled: next.enabled === true,
        creativeFree: next.creative_free === true, boosterPerSecond: boosterCost };
      hasBooster = equippedBooster(p);
      boosterCheckTicks = 0;
    } catch (ignored) {}
  });
  ClientEvents.tick(() => {
    var mc = Minecraft.getInstance(), p = mc.player;
    if (!p || !mc.level) { reset(); return; }
    if (p !== playerRef || mc.level !== levelRef) {
      reset(); playerRef = p; levelRef = mc.level;
    }
    if (++boosterCheckTicks >= 5) {
      boosterCheckTicks = 0;
      hasBooster = equippedBooster(p);
    }
    // 登录/重载/换玩家实体时握手；收到状态后不再周期轮询。
    if (!state && retry-- <= 0) { retry = 40; p.sendData('yh_spirit:hello', {}); }
  });
  ClientEvents.loggedOut(reset);
  ClientEvents.paintScreen(event => {
    var mc = Minecraft.getInstance(), p = mc.player;
    if (event.screen != null || !visible(mc)) return;
    var window = mc.getWindow(), width = Number(window.getGuiScaledWidth()), height = Number(window.getGuiScaledHeight());
    var w = Math.min(hud.width, Math.max(1, width - 8));
    var x = Math.max(4, Math.min(width - w - 4, Math.floor(width / 2) + hud.x_offset));
    // The XP slot sits below the chat's final line, so chat text cannot cover this bar.
    var y = barY(height);
    var g = event.graphics, value = state.current, max = state.max;
    // The atlas stores cyan, amber and red at y=5, 10 and 20. Rows 15 and 25 are empty tracks.
    g.blit(texture, x, y, w, hud.height, 0, 0, 182, 5, 182, 30);
    if (value > 0) {
      var fraction = value / max;
      // Keep some of the coloured center visible even when only a fraction of a point remains.
      var sourceFill = Math.max(3, Math.min(182, Math.floor(182 * fraction)));
      var fill = Math.max(1, Math.floor(w * sourceFill / 182));
      var fillRow = fraction <= 0.15 ? 20 : fraction <= 0.30 ? 10 : 5;
      g.blit(texture, x, y, fill, hud.height, 0, fillRow, sourceFill, 5, 182, 30);
    }
    if (hud.show_numbers) {
      var label = Math.floor(value + 1e-6) + ' / ' + max + (state.creativeFree ? '  ∞' : '');
      // 不把 MutableComponent 交给 drawString：当前 Rhino 映射会在三个文字重载间歧义。
      g.drawString(mc.font, String(label), x + Math.floor((w - Number(mc.font.width(String(label)))) / 2), y - 10, 0xFFD4F5F7 | 0, true);
    }
  });
})();
