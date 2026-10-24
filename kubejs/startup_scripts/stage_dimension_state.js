 // =============================================================================
 // 关卡维度状态：进入关卡维度 → 允许飞行 + 强制弹幕战斗；退出 → 关闭
 //
 // KubeJS 6 的 PlayerEvents 无维度变化事件，这里用 Forge 原生
 // PlayerChangedDimensionEvent（startup_scripts，改脚本需重启游戏）。
 // =============================================================================

 const StageDimensionStateStageDims = ['dynamicstage:stg_stage', 'stg_stage'];
 const StageDimensionStateFlightSavedKey = 'stg_stage_flight_saved';
 const StageDimensionStatePreviousMayflyKey = 'stg_stage_previous_mayfly';
 const StageDimensionStatePreviousFlyingKey = 'stg_stage_previous_flying';

 function stageDimStateIsStage(value) {
   if (!value) return false;
   const s = `${value}`;
   return s.indexOf('stg_stage') >= 0;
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

 function stageDimStateSaveFlight(player) {
   try {
     var data = player.persistentData;
     if (data.getBoolean(StageDimensionStateFlightSavedKey)) return;
     data.putBoolean(StageDimensionStatePreviousMayflyKey, !!player.abilities.mayfly);
     data.putBoolean(StageDimensionStatePreviousFlyingKey, !!player.abilities.flying);
     data.putBoolean(StageDimensionStateFlightSavedKey, true);
   } catch (e) {
     console.log(`[StageDim] save flight state error: ${e}`);
   }
 }

 function stageDimStateRestoreFlight(player) {
   try {
     var data = player.persistentData;
     if (!data.getBoolean(StageDimensionStateFlightSavedKey)) return;

     player.abilities.mayfly = data.getBoolean(StageDimensionStatePreviousMayflyKey);
     player.abilities.flying = data.getBoolean(StageDimensionStatePreviousFlyingKey);
     player.onUpdateAbilities();
     data.remove(StageDimensionStateFlightSavedKey);
     data.remove(StageDimensionStatePreviousMayflyKey);
     data.remove(StageDimensionStatePreviousFlyingKey);
   } catch (e) {
     console.log(`[StageDim] restore flight state error: ${e}`);
   }
 }

 function stageDimStateSetMarker(player, enabled) {
   try { player.persistentData.putBoolean('stg_active', enabled); } catch (ignored) {}
   try {
     if (enabled) {
       player.addTag('instage');
       player.addTag('stg_stage');
     } else {
       player.removeTag('instage');
       player.removeTag('instage1');
       player.removeTag('stg_stage');
     }
   } catch (ignored) {}
 }

 // 维度切换后客户端状态同步（对齐 DimensionalSyncFixes 模组方案）：
 //   - 事件回调内立即执行（不延迟，包会排队到客户端 respawn 完成后处理）
 //   - 经验：giveExperiencePoints(0)（内部无条件 sendExperienceLevels）
 //   - 效果：removeEffect + addEffect 成对重置（客户端必然重建效果）
 function stageDimStateForceSyncPlayer(player) {
   try { console.log(`[StageDim] force sync ${player.username}`); } catch (ignored) {}
   try {
     player.giveExperiencePoints(0);
   } catch (e) {
     console.log(`[StageDim] exp sync error: ${e}`);
   }
   try {
     // 快照后成对 remove+add（避免并发修改）
     var effectEntries = [];
     var effectsMap = player.getActiveEffectsMap();
     if (effectsMap) {
       var it = effectsMap.entrySet().iterator();
       while (it.hasNext()) {
         var entry = it.next();
         effectEntries.push([entry.getKey(), entry.getValue()]);
       }
     }
     for (var i = 0; i < effectEntries.length; i++) {
       try {
         player.removeEffect(effectEntries[i][0]);
         player.addEffect(effectEntries[i][1]);
       } catch (ignored) {}
     }
   } catch (e) {
     console.log(`[StageDim] effect sync error: ${e}`);
   }
   try {
     player.onUpdateAbilities();
   } catch (e) {}
 }

 // 导出给 server 脚本（客户端驱动刷新时调用）
 global.stageDimForceSyncPlayer = stageDimStateForceSyncPlayer;

 ForgeEvents.onEvent('net.minecraftforge.event.entity.player.PlayerEvent$PlayerChangedDimensionEvent', event => {
   let player = null;
   try { player = event.getEntity(); } catch (e) {}
   if (!player) return;

   let from = null;
   let to = null;
   try { from = event.getFrom(); } catch (e) {}
   try { to = event.getTo(); } catch (e) {}

   // 伴飞随从（博丽灵梦等）跨维度跟随传送
   try {
     if (typeof global !== 'undefined' && global.reimuMode && typeof global.reimuMode.onPlayerChangeDimension === 'function') {
       global.reimuMode.onPlayerChangeDimension(player, from, to);
     }
   } catch (eCompanion) {
     console.log(`[StageDim] companion dimension follow error: ${eCompanion}`);
   }

   const toStage = stageDimStateIsStage(to);
   const fromStage = stageDimStateIsStage(from);

   // 任何维度切换都立即同步客户端状态（effect/经验/飞行）——
   // 对齐 DimensionalSyncFixes 方案：立即执行，包排队到客户端 respawn 完成后处理
   if (toStage !== fromStage) {
     stageDimStateForceSyncPlayer(player);
   }

   if (toStage === fromStage) return;

   if (toStage) {
     stageDimStateSaveFlight(player);
     stageDimStateSetMarker(player, true);
     stageDimStateSetFlight(player, true);
     Utils.server.runCommandSilent(`yhstg combat ${player.username} true`);
     player.tell('§e已进入关卡：飞行已启用，弹幕战斗已开启。');
   } else {
     stageDimStateSetMarker(player, false);
     stageDimStateRestoreFlight(player);
     Utils.server.runCommandSilent(`yhstg combat ${player.username} false`);
     player.tell('§7已离开关卡：已恢复进入关卡前的飞行状态，弹幕战斗已关闭。');
   }
 });

 console.log('[StageDim] stage dimension state loaded (startup)');
