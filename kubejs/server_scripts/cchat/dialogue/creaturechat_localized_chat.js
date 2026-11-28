// priority: 5
/**
 * CreatureChat Localized Addressed Chat & Remote Tell Prototype
 * 
 * 1. 玩家默认公屏聊天无感切换：
 *    当玩家在公屏发言，如果周围 16 格内存在被点名的 CreatureChat NPC，
 *    自动拦截全服广播，仅向周围 16 格的玩家广播聊天，实现局部化。
 * 
 * 2. 全服大喇叭 /shout <message> 与远程私聊 /tell_reimu <message>
 */

PlayerEvents.chat(event => {
    let player = event.player;
    if (!player) return;
    let message = String(event.message || "").trim();
    if (!message) return;

    // 检查周围 16 格内的生物
    let level = player.level;
    let pPos = player.blockPosition();
    let aabb = player.getBoundingBox().inflate(16.0);
    let nearbyEntities = level.getEntities(player, aabb);

    let matchedEntity = null;
    let matchedName = "";

    for (let i = 0; i < nearbyEntities.length; i++) {
        let ent = nearbyEntities[i];
        if (!ent || !ent.isAlive()) continue;
        let displayName = ent.displayName ? ent.displayName.string : (ent.name ? ent.name.string : "");
        if (!displayName) continue;

        // 简易名字/昵称匹配规则：包含至少 2 个连续字符的昵称命中
        let cleanName = displayName.toLowerCase();
        let cleanMsg = message.toLowerCase();

        // 经典候选匹配（博丽灵梦、灵梦、蕾米莉亚、魔理沙等，或直接包含实体全名）
        let hit = false;
        if (cleanName.length >= 2 && cleanMsg.includes(cleanName)) {
            hit = true;
        } else {
            // 尝试按常见分隔符（如 " - "）拆分主名与称号
            let parts = cleanName.split(/[\s\-_§]+/);
            for (let p of parts) {
                if (p.length >= 2 && cleanMsg.includes(p)) {
                    hit = true;
                    break;
                }
            }
        }

        if (hit) {
            matchedEntity = ent;
            matchedName = displayName;
            break;
        }
    }

    // 如果命中了周围 16 格内的 NPC 点名
    if (matchedEntity) {
        event.cancel(); // 阻断原版全服公共聊天广播！

        // 仅向周围 16 格内的玩家发送局部聊天文本
        let localPlayers = level.getPlayers(p => p.distanceTo(player) <= 16.0);
        let Component = Java.loadClass('net.minecraft.network.chat.Component');
        let localChatText = Component.literal("§7[附近] §f<" + player.displayName.string + "> " + message);

        for (let lp of localPlayers) {
            lp.sendSystemMessage(localChatText);
        }

        // 触发 CreatureChat 的公共喊话监听（ProximityResponder 会正常拾取该点名并生成回复）
        try {
            let ChatListener = Java.loadClass('com.owlmaddie.listener.ChatListener');
            ChatListener.onPlayerChat(player, message);
        } catch (e) {
            // ChatListener 若已被自动监听则无需手动触发
        }
    }
});

ServerEvents.commandRegistry(event => {
    const { commands: Commands, arguments: Arguments } = event;

    // 1. 全服大喇叭指令 /shout <message>
    event.register(
        Commands.literal('shout')
            .then(Commands.argument('message', Arguments.GREEDY_STRING.create(event))
                .executes(ctx => {
                    let player = ctx.source.player;
                    let msg = Arguments.GREEDY_STRING.getResult(ctx, 'message');
                    let Component = Java.loadClass('net.minecraft.network.chat.Component');
                    let shoutText = Component.literal("§6§l[全服广播] §e<" + (player ? player.displayName.string : "控制台") + "> §f" + msg);
                    
                    let server = ctx.source.server;
                    server.playerList.broadcastSystemMessage(shoutText, false);

                    // 如果玩家在线，也投递给附近及相关监听
                    if (player) {
                        try {
                            let ChatListener = Java.loadClass('com.owlmaddie.listener.ChatListener');
                            ChatListener.onPlayerChat(player, msg);
                        } catch (ignored) {}
                    }
                    return 1;
                })
            )
    );

    // 2. 远程千里传音 /tell_reimu <message>
    event.register(
        Commands.literal('tell_reimu')
            .then(Commands.argument('message', Arguments.GREEDY_STRING.create(event))
                .executes(ctx => {
                    let player = ctx.source.player;
                    if (!player) {
                        ctx.source.sendFailure(Component.literal("只有玩家可以使用千里传音"));
                        return 0;
                    }
                    let msg = Arguments.GREEDY_STRING.getResult(ctx, 'message');
                    let Component = Java.loadClass('net.minecraft.network.chat.Component');
                    player.sendSystemMessage(Component.literal("§d[千里传音 -> 博丽灵梦] §f" + msg));

                    // 查找已加载世界的灵梦实体
                    let server = ctx.source.server;
                    let foundReimu = null;
                    let allLevels = server.getAllLevels();
                    for (let lvl of allLevels) {
                        let entities = lvl.getAllEntities();
                        for (let ent of entities) {
                            if (!ent.isAlive()) continue;
                            let dName = ent.displayName ? ent.displayName.string : "";
                            if (dName.includes("博丽灵梦") || dName.includes("灵梦")) {
                                foundReimu = ent;
                                break;
                            }
                        }
                        if (foundReimu) break;
                    }

                    if (!foundReimu) {
                        player.sendSystemMessage(Component.literal("§7[提示] 未能感应到博丽灵梦的气息（目标可能处于未加载区块或未出现）..."));
                        return 0;
                    }

                    // 调用 KubeJSEventHelper 发送千里传音私聊
                    try {
                        let KubeJSEventHelper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
                        let ServerPackets = Java.loadClass('com.owlmaddie.network.ServerPackets');
                        let ChatDataManager = Java.loadClass('com.owlmaddie.chat.ChatDataManager');
                        let chatDataManager = ChatDataManager.getServerInstance();
                        let chatData = chatDataManager.getOrCreateChatData(foundReimu.uuid.toString());
                        let lang = ServerPackets.resolvePlayerLanguage(player, chatData);
                        
                        let ok = KubeJSEventHelper.fakePlayerSendMessage(player, foundReimu.uuid.toString(), msg, lang, function(reply) {
                            if (reply) {
                                player.sendSystemMessage(Component.literal("§d[博丽灵梦 -> 千里回音] §f" + reply));
                            }
                        });
                        if (ok) {
                            player.sendSystemMessage(Component.literal("§7[提示] 传音已送达，灵梦正在感应..."));
                        } else {
                            player.sendSystemMessage(Component.literal("§c[提示] 传音未被接收（实体状态不符或已被阻断）"));
                        }
                    } catch (e) {
                        player.sendSystemMessage(Component.literal("§c[错误] 传音投递失败: " + e.message));
                    }
                    return 1;
                })
            )
    );
});
