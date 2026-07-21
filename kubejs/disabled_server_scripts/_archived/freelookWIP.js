    let noticed=0
ServerEvents.tick(event => {
    // 获取服务器实例
    const server = event.server;

    // 遍历所有在线玩家
    server.playerList.players.forEach(player => {
        // 每20tick（1秒）检查一次，避免过度执行
        if (player.age % 1 !== 0) return;
        
        // 加载Freelook API类
        const FreelookAPI = Java.loadClass('freelook.freelook.api.FreelookAPI');
        
        try {
            // 检查玩家是否开启了自由视角
            if (player.tags.contains("test")) {

                
                // 自动关闭自由视角
                FreelookAPI.activateFreelook();
                
                // 可选：向玩家发送消息
if(noticed==0){server.runCommandSilent("/immersivemessages send @p 2 '!' 你处在freelook模式，镜头朝向已被锁定")
                noticed=1}
                
                // 可选：播放声音提示
                player.playSound('minecraft:block.note_block.pling', 1.0, 1.0);
            }
        } catch (error) {
            // 错误处理 - 可能是客户端模组未加载
            console.error(`Error checking freelook for player ${player.name.string}: ${error}`);
        }
    });
});