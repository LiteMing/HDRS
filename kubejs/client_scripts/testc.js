NetworkEvents.dataReceived('standstill',event => {
  // 执行客户端指令（通过模拟聊天命令发送）
const player=event.player
    // 执行客户端指令（通过模拟聊天命令发送）
player.setRotation(180,0)
player.setMotion(0,0,0)

});
