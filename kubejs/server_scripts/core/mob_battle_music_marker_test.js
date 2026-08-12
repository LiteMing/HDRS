 // =============================================================================
 // 测试脚本：MobBattleMusic 打标（Timeline Marker）触发 → 聊天栏播报
 // 当服务端播放音乐触发打标时，聊天栏输出：已触发「打标id」，其他信息：...
 //
 // 实现方式：模组官方 API MobBattleMusicTimeline.registerServer(markerId, listener)
 //   （FireServer → 按 markerId 查表分发），用 Java.extend 实现 ServerListener 接口，
 //   无 Forge 总线泛型推断问题，放 server_scripts，/reload 即时生效。
 //
 // reload 安全：加载时先 clearServer 清掉旧监听再注册新的，不会重复触发。
 // =============================================================================

 // 要监听的打标 id（ResourceLocation 格式 namespace:path），按需增删
 var MBM_MARKER_IDS = ['mobbattlemusic:marker', 'mobbattlemusic:marker1'];

 var MBM_Timeline = Java.loadClass('nonamecrackers2.mobbattlemusic.timeline.MobBattleMusicTimeline');
 var MBM_Component = Java.loadClass('net.minecraft.network.chat.Component');
 var MBM_ChatFormatting = Java.loadClass('net.minecraft.ChatFormatting');

 for (let i = 0; i < MBM_MARKER_IDS.length; i++) {
   let id = String(MBM_MARKER_IDS[i]);
   try { MBM_Timeline.clearServer(id); } catch (e) {} // 清旧监听，防 reload 重复
   MBM_Timeline.registerServer(id, function(player, combatTarget, playlist, musicUrl, markerId, timeMillis) {
     let mId = '???';
     let pl = '???';
     let url = '';
     let ms = 0;
     try { mId = String(markerId); } catch (e) {}
     try { pl = String(playlist); } catch (e) {}
     try { url = String(musicUrl); } catch (e) {}
     try { ms = timeMillis; } catch (e) {}

     // 其他信息：播放列表 / 曲目URL / 触发时间 / 战斗目标
     let extra = `playlist=${pl}, url=${url}, time=${(ms / 1000.0).toFixed(1)}s`;
     try {
       if (combatTarget) {
         let targetName = combatTarget.getDisplayName().getString();
         extra += `, target=${targetName}`;
       }
     } catch (e) {}

     let line = MBM_Component.empty()
       .append(MBM_Component.literal('已触发「').withStyle(MBM_ChatFormatting.RESET))
       .append(MBM_Component.literal(mId).withStyle(MBM_ChatFormatting.GOLD))
       .append(MBM_Component.literal('」，其他信息：').withStyle(MBM_ChatFormatting.RESET))
       .append(MBM_Component.literal(extra).withStyle(MBM_ChatFormatting.GRAY));

     console.log(`[MBM-Test] marker fired: ${mId} | ${extra}`);

     // 优先发给事件关联的玩家；无关联玩家（如离线 cue）则广播全服
     let recipients = [];
     if (player) {
       recipients.push(player);
     } else {
       try {
         let hooks = Java.loadClass('net.minecraftforge.server.ServerLifecycleHooks');
         recipients = hooks.getCurrentServer().getPlayerList().getPlayers();
       } catch (e) {
         return;
       }
     }
     for (let p of recipients) {
       try { p.sendSystemMessage(line); } catch (e) {}
     }
   });
   console.log(`[MBM-Test] listening marker: ${id}`);
 }

 console.log('[MBM-Test] server_scripts marker listener registered');
