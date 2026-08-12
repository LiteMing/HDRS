 // =============================================================================
 // 关卡维度状态：进入关卡维度 → 允许飞行 + 强制弹幕战斗；退出 → 关闭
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

 PlayerEvents.afterChangedDimension(event => {
   const player = event.player;
   if (!player) return;

   const toStage = stageDimStateIsStage(event.to);
   const fromStage = stageDimStateIsStage(event.from);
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

 console.log('[StageDim] stage dimension state loaded');
