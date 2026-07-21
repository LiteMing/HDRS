// 使用玩家标签而不是全局变量来跟踪关卡状态
LoquatEvents.playerEnteredArea("d53c9311-2eb1-4574-acdd-b8ddb70aeef4", e => {
    const { player, area } = e;

    // 给玩家添加标记
    player.addTag("instage1");
        // 如果玩家没有"stage1_initialized"标签，说明是第一次进入
    if (!player.tags.contains("stage1_initialized")) {
        player.addTag("stage1_initialized");
    }
    // 如果玩家没有"stage1_started"标签，说明是新进入关卡
    if (!player.tags.contains("stage1_started")) {
        player.addTag("stage1_started");
        player.runCommand(`loquat spawn d53c9311-2eb1-4574-acdd-b8ddb70aeef4 stage1_road`);
        
        // 记录进入时间（可选，用于冷却检测）
        // player.persistentData.putLong("lastStageEnter", Date.now());
    }
});

LoquatEvents.playerLeftArea("d53c9311-2eb1-4574-acdd-b8ddb70aeef4", e => {
    // 可以在这里添加离开区域时的逻辑
});

LoquatEvents.playerEnteredArea("6fdc2118-9541-4f05-9897-7cfce78e3e3f", e => {
    const { player } = e;
    
    // 移除关卡标记
    player.removeTag("instage1");
    player.removeTag("stage1_started"); // 允许重新触发关卡
    player.removeTag("stage1boss_started");
    Utils.server.scheduleInTicks(10,()=>{
        // 传送回主世界
    const posStr = player.persistentData.getString('overworldPos');
    if (posStr) {
        const [x, y, z] = posStr.split(',').map(Number);
        player.runCommandSilent(`/execute in minecraft:overworld run teleport ${x} ${y} ${z}`);
        player.runCommandSilent("/immersivemessages toast @s 5 '提示' 你已回到主世界！");
    } else {
        player.runCommandSilent("/immersivemessages toast @s 5 '提示' '找不到返回坐标！已经将你送回出生点'");
        player.runCommandSilent("/spawn");
    }
    })

});
LoquatEvents.playerEnteredArea("6f2ba83b-e1c1-45ac-884c-f27bfe3c0020", e => {

        const { player } = e;    
    if (!player.tags.contains("stage1boss_started")) {
        player.addTag("stage1boss_started");
     player.runCommand(`loquat spawn 6f2ba83b-e1c1-45ac-884c-f27bfe3c0020 stage1_boss`);
     Utils.server.scheduleInTicks(20,()=>{
         //player.runCommandSilent('/damage @e[type=youkaishomecoming:youkai,limit=1] 0 youkaishomecoming:danmaku by @p')

         //无效player.runCommandSilent(`/data merge entity @e[type=youkaishomecoming:youkai,sort=nearest,limit=1] {auto-serial:{targets:{list:["${player.UUID}"]}} }`)

        })
    
    }
})
EntityEvents.death(event=>{
    if(event.entity.type=="youkaishomecoming:youkai"&&event.entity.getKillCredit().isPlayer){

        Utils.server.players.forEach(player=>{
            event.cancel()
            
        })
        

    }
})
EntityEvents.spawned(event=>{
    const item = event.entity
if(event.entity.type=="minecraft:item"&&event.entity.level.dimension==="homecomingdream:dream"){
          const GravityChangerAPI = Java.loadClass('gravitychanger.api.GravityChangerAPI')
       const gravityDirection = GravityChangerAPI.setBaseGravityDirection(item,"north")
           const gravityStrength = GravityChangerAPI.setBaseGravityStrength(item,"-0.7")
}
if(event.entity.type=="minecraft:experience_orb"&&event.entity.level.dimension==="homecomingdream:dream"){
          const GravityChangerAPI = Java.loadClass('gravitychanger.api.GravityChangerAPI')
       const gravityDirection = GravityChangerAPI.setBaseGravityDirection(item,"north")
           const gravityStrength = GravityChangerAPI.setBaseGravityStrength(item,"0.3")
}
    
})
