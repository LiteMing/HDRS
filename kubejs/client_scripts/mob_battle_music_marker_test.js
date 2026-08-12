 // =============================================================================
 // MobBattleMusic 打标触发 → 聊天栏播报（客户端监听版）
 // local 场景（local/aggressive、local/idle...）的 marker 在【客户端】命中：
 //   命中 → fireClient（registerClient 监听器）→ 本脚本聊天栏播报
 // 服务端 registerServer 收不到 local 场景 marker（服务端解析不到 local URL，
 //   TimelineMarkerHitPacket 上报会被静默丢弃），所以必须监听客户端。
 //
 // /kubejs reload client_scripts 即时生效，无需重启。
 // =============================================================================

 var MBM_MARKER_IDS = ['mobbattlemusic:marker', 'mobbattlemusic:marker1'];

 var MBM_Timeline = Java.loadClass('nonamecrackers2.mobbattlemusic.timeline.MobBattleMusicTimeline');
 var MBM_Component = Java.loadClass('net.minecraft.network.chat.Component');
 var MBM_ChatFormatting = Java.loadClass('net.minecraft.ChatFormatting');

 for (let i = 0; i < MBM_MARKER_IDS.length; i++) {
   let id = String(MBM_MARKER_IDS[i]);
   try { MBM_Timeline.clearClient(id); } catch (e) {} // 清旧监听，防 reload 重复
   MBM_Timeline.registerClient(id, function(player, combatTarget, playlist, musicUrl, markerId, timeMillis) {
     let mId = '???';
     let pl = '???';
     let url = '';
     let ms = 0;
     try { mId = String(markerId); } catch (e) {}
     try { pl = String(playlist); } catch (e) {}
     try { url = String(musicUrl); } catch (e) {}
     try { ms = timeMillis; } catch (e) {}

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

     // 客户端聊天栏播报（fireClient 的 player 就是客户端玩家）
     if (player) {
       try { player.displayClientMessage(line, false); } catch (e) {}
     }
   });
   console.log(`[MBM-Test] client listening marker: ${id}`);
 }

 console.log('[MBM-Test] client marker listener registered');
