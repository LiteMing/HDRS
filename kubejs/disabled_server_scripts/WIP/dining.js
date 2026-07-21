
PlayerEvents.tick(event => {
    const player = event.player
    
    // 当玩家骑乘时给予dining效果
    if (player.isPassenger() && !player.hasEffect('solonion:dining')) {
        player.potionEffects.add('solonion:dining', 300, 0, false, true)
    }
})