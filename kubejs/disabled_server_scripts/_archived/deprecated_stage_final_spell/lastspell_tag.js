EntityEvents.spawned(event => {
    const { entity } = event;
    // 检查是否是对象
    if (entity.type === 'youkaishomecoming:kirisame_marisa') {
        // 赋予 "has_lastspell" 的 Tag
        entity.addTag('has_lastspell');
    }
});