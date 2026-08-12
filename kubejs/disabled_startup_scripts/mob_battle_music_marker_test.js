 // =============================================================================
 // 测试脚本：MobBattleMusic 打标（Timeline Marker）触发 → 聊天栏播报
 // 当服务端播放音乐触发打标时，聊天栏输出：已触发「打标id」，其他信息：...
 //
 // 原理：服务端打标触发时，模组会向 Forge 总线 post
 //   MusicTimelineMarkerEvent（fireServer → MinecraftForge.EVENT_BUS.post）
 // 这里订阅该事件即可捕获所有打标，无需知道具体打标 id。
 // =============================================================================

 // 注意：server_scripts 共享顶层作用域；creaturechat_self_chat.js 已声明
 // const Component / const ChatFormatting，本脚本用独立前缀名避免冲突

 var MBM_Component = Java.loadClass('net.minecraft.network.chat.Component');
 var MBM_ChatFormatting = Java.loadClass('net.minecraft.ChatFormatting');

 ForgeEvents.onEvent('nonamecrackers2.mobbattlemusic.timeline.MusicTimelineMarkerEvent', event => {
   let markerId = '???';
   let playlist = '???';
   let url = '';
   let timeMs = 0;

   try { markerId = String(event.getMarkerId()); } catch (e) {}
   try { playlist = String(event.getPlaylist()); } catch (e) {}
   try { url = String(event.getMusicUrl()); } catch (e) {}
   try { timeMs = event.getTimeMillis(); } catch (e) {}

   // 其他信息：播放列表 / 曲目URL / 触发时间 / 战斗目标
   let extra = `playlist=${playlist}, url=${url}, time=${(timeMs / 1000.0).toFixed(1)}s`;
   try {
     let target = event.getCombatTarget();
     if (target) {
       let targetName = target.getDisplayName().getString();
       extra += `, target=${targetName}`;
     }
   } catch (e) {}

   // 组装聊天消息：已触发「id」，其他信息：...
   let line = MBM_Component.empty()
     .append(MBM_Component.literal('已触发「').withStyle(MBM_ChatFormatting.RESET))
     .append(MBM_Component.literal(markerId).withStyle(MBM_ChatFormatting.GOLD))
     .append(MBM_Component.literal('」，其他信息：').withStyle(MBM_ChatFormatting.RESET))
     .append(MBM_Component.literal(extra).withStyle(MBM_ChatFormatting.GRAY));

   console.log(`[MBM-Test] marker fired: ${markerId} | ${extra}`);

   // 优先发给事件关联的玩家；无关联玩家（如离线 cue）则广播全服
   let recipients = [];
   let owner = null;
   try { owner = event.getPlayer(); } catch (e) {}
   if (owner) {
     recipients.push(owner);
   } else {
     try {
       let ServerLifecycleHooks = Java.loadClass('net.minecraftforge.server.ServerLifecycleHooks');
       recipients = ServerLifecycleHooks.getCurrentServer().getPlayerList().getPlayers();
     } catch (e) {
       return;
     }
   }

   for (let p of recipients) {
     try { p.sendSystemMessage(line); } catch (e) {}
   }
 });

 console.log('[MBM-Test] timeline marker broadcast script loaded');
