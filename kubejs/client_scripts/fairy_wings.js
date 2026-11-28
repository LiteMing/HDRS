ItemEvents.tooltip(event => {
    event.add('kubejs:fairy_wings', [
        Text.translatable('tooltip.kubejs.fairy_wings.floating'),
        Text.translatable('tooltip.kubejs.fairy_wings.health').red()
    ]);
});
