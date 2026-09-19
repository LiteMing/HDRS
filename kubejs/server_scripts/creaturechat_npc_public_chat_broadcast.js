// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// RECIPE EXAMPLE — 1.0.0-rc API set. Place in kubejs/server_scripts/.
//
// NPC 公聊消息同步至原版公屏聊天栏 (rc-recipes):
//
// 背景与需求:
//   当玩家在公屏聊天栏喊话点名 NPC (如 "灵梦 你能吟诗作赋吗")，NPC 做出公开回复时，
//   默认只在 NPC 头顶弹出本地气泡并送入近距离 npc chatbar。
//   在多人联机、活动或希望让全体玩家都能像看原版聊天一样在普通聊天框 (Chat HUD) 看到 NPC 回话时，
//   可通过本脚本监听 `onPlayerReceiveMessage` 事件。
//
// 机制:
//   1. 事件触发时检查 `event.isPublic()`，确认本次为非私聊的公屏对话；
//   2. 获取 NPC 显示名与对白文本；
//   3. 通过 `server.getPlayerManager().broadcast(...)` 将对白以形如 `<NPC名> 对白内容` 格式
//      广播给服务器全体在线玩家。
(function () {
    var TextClass = null;

    function getTextClass() {
        if (!TextClass) {
            TextClass = Java.loadClass('net.minecraft.text.Text');
        }
        return TextClass;
    }

    CreatureChatEvents.onPlayerReceiveMessage(function (event) {
        try {
            // 只处理公开对话 (排除玩家私聊窗口中的专属私聊)
            if (!event.isPublic()) {
                return;
            }

            var player = event.getPlayer();
            if (!player) return;
            var server = player.getServer();
            if (!server) return;

            var message = event.getMessage();
            if (!message || message.trim().length === 0) return;

            var npcName = event.getEntityName();
            if (!npcName || npcName.trim().length === 0) {
                npcName = 'NPC';
            }

            // 构造原版聊天消息: <博丽灵梦> 对白内容
            var text = '<' + npcName + '> ' + message;
            if (typeof server.tell === 'function') {
                server.tell(text);
            } else if (server.getPlayerList) {
                try {
                    var Component = Java.loadClass('net.minecraft.network.chat.Component');
                    server.getPlayerList().broadcastSystemMessage(Component.literal(text), false);
                } catch (e2) {}
            }
        } catch (e) {
            console.error('[cchat-public-broadcast] Error: ' + e);
        }
    });
})();
