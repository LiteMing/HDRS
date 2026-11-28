ItemEvents.tooltip(event => {
  [
    { id: 'booster_empty', empty: true },
    { id: 'booster_standard', tier: 'standard' },
    { id: 'booster_fast', tier: 'fast' },
    { id: 'booster_slow', tier: 'slow' },
    { id: 'windcut', tier: 'standard', detail: 'tooltip.kubejs.windcut.test' },
    { id: 'reimu_valkyrie', tier: 'standard', detail: 'tooltip.kubejs.reimu_valkyrie.model' },
    { id: 'marisa_speed_gear', tier: 'standard', detail: 'tooltip.kubejs.marisa_speed_gear.model' }
  ].forEach(item => {
    if (item.empty) {
      event.add('kubejs:' + item.id, [Text.translatable('tooltip.kubejs.booster.empty.performance')]);
      return;
    }
    var lines = [
      Text.translatable('tooltip.kubejs.booster.slot'),
      Text.translatable('tooltip.kubejs.booster.' + item.tier + '.performance'),
      Text.translatable('tooltip.kubejs.booster.dodge')
    ];
    if (item.detail) lines.push(Text.translatable(item.detail));
    event.add('kubejs:' + item.id, lines);
  });
});
