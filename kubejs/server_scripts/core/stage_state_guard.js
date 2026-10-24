 // =============================================================================
 // 关卡状态兜底（server_scripts，/reload 生效）
 // 覆盖：登录时已在关卡维度（中途退出重进）、tp/命令等非常规进入路径
 //  - 登录：补飞行 + yhstg combat
 //  - 定期（每 5 秒）校验关卡维度内玩家的飞行状态，缺失则补
 // =============================================================================

 const StageStateGuardDims = ['dynamicstage:stg_stage', 'stg_stage'];
 const StageStateGuardInterval = 100;

 function stageStateGuardIsStage(value) {
   if (!value) return false;
   const s = `${value}`;
   return s.indexOf('stg_stage') >= 0;
 }

 function stageStateGuardApply(player, enabled) {
   let wasActive = false;
   try { wasActive = player.persistentData.getBoolean('stg_active'); } catch (ignored) {}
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
   if (enabled) {
     try {
       player.abilities.mayfly = true;
       player.abilities.flying = true;
       player.onUpdateAbilities();
     } catch (e) {
       console.log(`[StageGuard] set flight error: ${e}`);
     }
     Utils.server.runCommandSilent(`yhstg combat ${player.username} true`);
   } else {
     // 仅当玩家确实处于关卡活跃状态离开时才关闭 combat，避免常态下错误剥夺玩家 combat 状态
     if (wasActive || player.tags.contains('instage')) {
       Utils.server.runCommandSilent(`yhstg combat ${player.username} false`);
     }
   }
 }

 // 登录补状态（覆盖中途退出重进）
 PlayerEvents.loggedIn(event => {
   const player = event.player;
   if (!player) return;
   if (stageStateGuardIsStage(player.level.dimension)) {
     stageStateGuardApply(player, true);
     player.tell('§e已恢复关卡状态：飞行与弹幕战斗已启用。');
   } else {
     let wasActive = false;
     try { wasActive = player.persistentData.getBoolean('stg_active'); } catch (ignored) {}
     if (wasActive || player.tags.contains('instage')) {
       stageStateGuardApply(player, false);
     }
   }
 });

 PlayerEvents.respawned(event => {
   const player = event.player;
   if (!player || !stageStateGuardIsStage(player.level.dimension)) return;
   stageStateGuardApply(player, true);
 });

 // 定期兜底（覆盖 tp/重生/命令等任何路径）
 ServerEvents.tick(event => {
   if (event.server.getTickCount() % StageStateGuardInterval !== 0) return;
   for (const p of event.server.players) {
     if (!stageStateGuardIsStage(p.level.dimension)) continue;
     let flying = false;
     try { flying = !!p.abilities.mayfly; } catch (e) {}
     if (!flying) stageStateGuardApply(p, true);
   }
 });

 console.log('[StageGuard] stage state guard loaded');
