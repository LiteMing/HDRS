ItemEvents.rightClicked('minecraft:feather', event => {
    const player = event.player;
    const level = event.level;
    
    if (level.isClientSide()) return;
    
    const KubeJSIntegration = Java.loadClass('com.liteming.flightmomentum.integration.KubeJSIntegration');
    
    // 切换飞行模式
    const isEnabled = KubeJSIntegration.isFlightModEnabled(player);
    KubeJSIntegration.enableFlightMod(player, !isEnabled);
    
    if (!isEnabled) {
        player.tell('§a已启用无惯性飞行');
    } else {
        player.tell('§c无惯性飞行已禁用');
    }
});
// PlayerEvents.loggedIn(event => {
//     const player = event.player;
    
//     // 为新玩家设置默认飞行参数
//     const KubeJSIntegration = Java.loadClass('com.liteming.flightmomentum.integration.KubeJSIntegration');
    
//     // 设置默认最大速度倍数
//     KubeJSIntegration.setPlayerMaxSpeed(player, 10);
    
//     // 启用飞行模式
//     KubeJSIntegration.enableFlightMod(player, false);
    
//     player.tell('§6欢迎！飞行动量系统已关闭');
// });