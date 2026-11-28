// Native model components are character-specific; flight mechanics work with any player model.
// Item registration requires a full restart. The item bar mirrors independent spirit.
StartupEvents.registry('item', event => {
  ['reimu_valkyrie', 'marisa_speed_gear'].forEach(id => {
    event.create(id)
      .displayName(Text.translatable('item.kubejs.' + id))
      .maxStackSize(1)
      .rarity('rare')
      .texture('kubejs:item/' + id)
      .barWidth(stack => global.yhSpiritItemBarWidth())
      .barColor(stack => global.yhSpiritItemBarColor());
  });
});
