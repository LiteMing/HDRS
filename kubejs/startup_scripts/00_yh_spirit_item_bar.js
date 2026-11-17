// 物品槽中的灵力投影，不写 Damage/NBT，不给物品增加损坏机制。
(() => {
  var normal = Color.of('#79d8dd'), low = Color.of('#e4ad65');
  function fraction() {
    var api = global.yhSpiritClient;
    return api && typeof api.getBarFraction === 'function' ? api.getBarFraction() : null;
  }
  global.yhSpiritItemBarWidth = function() {
    var ratio = fraction();
    // KJS 原生 barWidth > 13 时回退原版显隐；这些物品无耐久，所以未同步时隐藏。
    return ratio === null || !isFinite(Number(ratio)) ? 14 : Math.max(0, Math.min(13, Math.round(Number(ratio) * 13)));
  };
  global.yhSpiritItemBarColor = function() {
    var ratio = fraction();
    return ratio !== null && Number(ratio) < 0.2 ? low : normal;
  };
})();
