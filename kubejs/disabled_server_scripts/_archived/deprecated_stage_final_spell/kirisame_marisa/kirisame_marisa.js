let lastRunTime = 0; 
let first_hit_protect = 0;
const LAST_SPELL_DURATION = 20 * 40; // 20秒(400 ticks)

EntityEvents.hurt(event => {
    const currentTime = event.server.tickCount + LAST_SPELL_DURATION;
    const entity = event.entity;
    const players = event.level.getPlayers();
    
    if (entity.type === 'youkaishomecoming:kirisame_marisa' && entity.tags.contains("has_lastspell")) {
        // 检查血量是否低于特定值
        if (entity.health < entity.maxHealth * 0.1 && first_hit_protect == 1) {
            // 检查时间间隔 
            if (currentTime - lastRunTime >= LAST_SPELL_DURATION) {
                Utils.server.runCommandSilent("/setTickrate @e[type=youkaishomecoming:kirisame_marisa,limit=1] 0")
                Utils.server.runCommandSilent('execute as @a at @s if entity @s[distance=..200,type=player] run tag @s add instage');
                lastRunTime = currentTime;
                
                // 向玩家发送消息，提醒脚本运行
                event.entity.playSound('touhou:spellcard', 0.5, 1);
                Utils.server.tell("对方进入了终符状态，无视所受攻击，请专心躲避");
                Utils.server.runCommandSilent("/data merge entity @e[type=minecraft:zombie,limit=1,sort=nearest] {PersistenceRequired:1}")
                Utils.server.runCommandSilent('/execute as @p at @e[type=youkaishomecoming:kirisame_marisa] if entity @e[type=minecraft:player,distance=..100] run tp @p ~ ~ ~40');
                Utils.server.runCommandSilent('/execute as @p at @e[type=youkaishomecoming:kirisame_marisa] if entity @e[type=minecraft:player,distance=..300] run tp @e[type=youkaishomecoming:kirisame_marisa] ~ ~ ~');
                Utils.server.runCommandSilent('/execute as @p at @e[type=youkaishomecoming:kirisame_marisa] if entity @e[type=minecraft:player,distance=..300] run place template loquat:lastspell ~-16 ~-16 ~40');
                Utils.server.runCommandSilent('execute as @a at @s if entity @s[distance=..200,type=player] run loquat restrict @p @a exit false');

                // 安排倒计时音效
                Utils.server.scheduleInTicks(LAST_SPELL_DURATION - 20 * 5, () => {
                    Utils.server.tell("5");
                    Utils.server.runCommandSilent(`/playsound touhou:se_timeout player @a ${entity.x} ${entity.y} ${entity.z} 50`);
                });
                
                Utils.server.scheduleInTicks(LAST_SPELL_DURATION - 20 * 4, () => {
                    Utils.server.tell("4");
                    Utils.server.runCommandSilent(`/playsound touhou:se_timeout player @a ${entity.x} ${entity.y} ${entity.z} 50`);
                });
                
                Utils.server.scheduleInTicks(LAST_SPELL_DURATION - 20 * 3, () => {
                    Utils.server.tell("3");
                    Utils.server.runCommandSilent(`/playsound touhou:se_timeout player @a ${entity.x} ${entity.y} ${entity.z} 50`);
                });
                
                Utils.server.scheduleInTicks(LAST_SPELL_DURATION - 20 * 2, () => {
                    Utils.server.tell("2");
                    Utils.server.runCommandSilent(`/playsound touhou:se_timeout player @a ${entity.x} ${entity.y} ${entity.z} 50`);
                });
                
                Utils.server.scheduleInTicks(LAST_SPELL_DURATION - 20 * 1, () => {
                    Utils.server.tell("1");
                    Utils.server.runCommandSilent(`/playsound touhou:se_timeout2 player @a ${entity.x} ${entity.y} ${entity.z} 50`);
                });
                
                // 启动计时器，结束后清理
                Utils.server.scheduleInTicks(LAST_SPELL_DURATION, () => {
                    entity.tags.remove("has_lastspell");
                    
                    Utils.server.runCommandSilent('/execute as @a at @s if entity @s[distance=..200,type=player] run tag @s remove instage');
                    Utils.server.runCommandSilent('execute as @a at @s if entity @s[distance=..200,type=player] run loquat delete @p');
                    Utils.server.runCommandSilent('/execute as @p run damage @e[type=youkaishomecoming:kirisame_marisa,limit=1] 200 youkaishomecoming:danmaku by @p');
                });
            }
            event.cancel();
        } else if (entity.health <= entity.maxHealth * 0.1 && first_hit_protect == 0) {
            first_hit_protect = 1;
            event.cancel();
        } else if (!entity.tags.contains("has_lastspell")) {
            // 正常处理
        }
    }
});
