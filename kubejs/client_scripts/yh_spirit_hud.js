// 使用 KubeJS 原生 paintScreen：只画 HUD，不读取或预测 FoodData。
(() => {
  var Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
  var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
  var texture = new ResourceLocation('kubejs', 'textures/gui/spirit_bar.png');
  var hud = { enabled: true, item_bar_enabled: true, width: 182, height: 5, x_offset: -91, bottom_offset: 42, show_numbers: false };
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
    // 经验等级阴影最上沿为 H-36；即使自定义高度也保留一像素间隙。
    hud.bottom_offset = Math.max(hud.height + 37, Math.min(1000, hud.bottom_offset));
  } catch (ignored) {}
  var state = null, playerRef = null, levelRef = null, retry = 0;
  function reset() { state = null; playerRef = null; levelRef = null; retry = 0; }
  function visible(mc) {
    var p = mc.player;
    return hud.enabled && state && state.enabled && mc.screen == null && p && mc.level
      && p === playerRef && mc.level === levelRef && p.isAlive() && !p.isSpectator() && !mc.options.hideGui;
  }
  function barY(height) { return Math.max(14, Math.min(height - hud.height - 4, height - hud.bottom_offset)); }
  // Forge 每帧先把两侧占行重置为 39，再发送 RenderGuiEvent.Pre。
  // 留出固定灵力行；血量/护甲/饥饿/坐骑/氧气继续由原生 HUD 自行叠放。
  global.yhSpiritReserveHud = function() {
    var mc = Minecraft.getInstance();
    if (!visible(mc) || !mc.gui) return;
    var height = Number(mc.getWindow().getGuiScaledHeight());
    var reserve = Math.max(0, height - barY(height) - 28 + (hud.show_numbers ? 10 : 0));
    mc.gui.leftHeight += reserve;
    mc.gui.rightHeight += reserve;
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
    } catch (ignored) {}
  });
  ClientEvents.tick(() => {
    var mc = Minecraft.getInstance(), p = mc.player;
    if (!p || !mc.level) { reset(); return; }
    if (p !== playerRef || mc.level !== levelRef) {
      reset(); playerRef = p; levelRef = mc.level;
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
    // 原版经验槽 y=H-29、等级数字 y=H-35；灵力槽固定在它们上方，不随血量行跳动。
    var y = barY(height);
    var g = event.graphics, value = state.current, max = state.max;
    // 原版经验条的 182×5 像素轮廓与层次；只将填充换为灵力青色。
    // 11 参数 blit 无重载歧义，源尺寸与目标尺寸明确分开。
    g.blit(texture, x, y, w, hud.height, 0, 0, 182, 5, 182, 10);
    var sourceFill = Math.max(0, Math.min(182, Math.floor(182 * value / max)));
    var fill = Math.floor(w * sourceFill / 182);
    if (fill > 0) g.blit(texture, x, y, fill, hud.height, 0, 5, sourceFill, 5, 182, 10);
    if (hud.show_numbers) {
      var label = Math.floor(value + 1e-6) + ' / ' + max + (state.creativeFree ? '  ∞' : '');
      // 不把 MutableComponent 交给 drawString：当前 Rhino 映射会在三个文字重载间歧义。
      g.drawString(mc.font, String(label), x + Math.floor((w - Number(mc.font.width(String(label)))) / 2), y - 10, 0xFFD4F5F7 | 0, true);
    }
  });
  ItemEvents.tooltip(event => event.add('kubejs:windcut', [
    Text.translatable('tooltip.kubejs.windcut.slot'), Text.translatable('tooltip.kubejs.windcut.test')
  ]));
})();
