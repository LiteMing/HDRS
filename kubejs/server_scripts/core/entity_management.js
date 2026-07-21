// 实体管理 - 合并了 count_reimu.js 和 count_rumia.js
// 管理特定实体的数量限制

let reimuCount = 0;
let rumiaCount = 0;
let cirnoCount = 0;

// 监听实体生成事件
EntityEvents.spawned(event => {
    const world = event.server;
    const entity = event.entity;

    // 灵梦数量控制 - 确保只有一个
    if (entity.type === 'youkaishomecoming:shrine_maiden') {
        reimuCount++;
        
        if (reimuCount > 0) {
            // 移除所有灵梦实体
            world.getEntities().filter(e => {
                return e.type == 'youkaishomecoming:shrine_maiden'
            }).forEach(e => { e.discard() });
            
            reimuCount--;
        }
    }
    
    // 露米娅数量控制 - 最多3个
    if (entity.type === 'youkaishomecoming:rumia') {
        rumiaCount++;
        
        if (rumiaCount > 3) {
            Utils.server.runCommandSilent('/execute as @p run kill @e[type=youkaishomecoming:rumia,limit=1,sort=furthest]');
            rumiaCount = 3;
        }
    }
    
    // 琪露诺数量控制 - 最多3个
    if (entity.type === 'youkaishomecoming:cirno') {
        cirnoCount++;
        
        if (cirnoCount > 3) {
            Utils.server.runCommandSilent('/execute as @p run kill @e[type=youkaishomecoming:cirno,limit=1,sort=furthest]');
            cirnoCount = 3;
        }
    }
});
