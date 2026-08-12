 // =============================================================================
 // 关卡维度状态：进入关卡维度 → 允许飞行 + 强制弹幕战斗；退出 → 关闭
 //
 // KubeJS 6 的 PlayerEvents 无维度变化事件，这里用 Forge 原生
 // PlayerChangedDimensionEvent（startup_scripts，改脚本需重启游戏）。
 // =============================================================================

 const StageDimensionStateStageDims = ['homecomingdream:stg_stage', 'homecomingdream:stage'];

 function stageDimStateIsStage(value) {
   const s = `${value}`;
   return StageDimensionStateStageDims.indexOf(s) >= 0;
 }

 function stageDimStateSetFlight(player, enabled) {
   try {
     player.abilities.mayfly = enabled;
     player.abilities.flying = enabled;
     player.onUpdateAbilities();
   } catch (e) {
     console.log(`[StageDim] set flight error: ${e}`);
   }
 }

 // 维度切换后客户端可能丢失效果/经验/飞行状态（MC 老问题），
 // 延迟几 tick（等客户端完成新维度加载）后服务端主动重新推送
 function stageDimStateRefreshClient(player) {
   try {
     player.server.scheduleInTicks(10, () => {
       try {
         // 经验条
         player.giveExperiencePoints(0);
         // 重新广播所有已生效效果
         const effects = player.getActiveEffects();
         if (effects) {
           for (const instance of effects) {
             try { player.addEffect(instance); } catch (ignored) {}
           }
         }
         // 飞行能力
         player.onUpdateAbilities();
       } catch (e) {
         console.log(`[StageDim] refresh client error: ${e}`);
       }
     });
   } catch (e) {
     console.log(`[StageDim] schedule refresh error: ${e}`);
   }
 }

 ForgeEvents.onEvent('net.minecraftforge.event.entity.player.PlayerEvent$PlayerChangedDimensionEvent', event => {
   let player = null;
   try { player = event.getEntity(); } catch (e) {}
   if (!player) return;

   let from = null;
   let to = null;
   try { from = event.getFrom(); } catch (e) {}
   try { to = event.getTo(); } catch (e) {}

   const toStage = stageDimStateIsStage(to);
   const fromStage = stageDimStateIsStage(from);

   // 任何维度切换都刷新客户端状态（effect/经验/飞行）
   if (toStage !== fromStage) {
     stageDimStateRefreshClient(player);
   }

   if (toStage === fromStage) return;

   if (toStage) {
     stageDimStateSetFlight(player, true);
     Utils.server.runCommandSilent(`yhstg combat ${player.username} true`);
     player.tell('§e已进入关卡：飞行已启用，弹幕战斗已开启。');
   } else {
     stageDimStateSetFlight(player, false);
     Utils.server.runCommandSilent(`yhstg combat ${player.username} false`);
     player.tell('§7已离开关卡：飞行已禁用，弹幕战斗已关闭。');
   }
 });

 console.log('[StageDim] stage dimension state loaded (startup)');
