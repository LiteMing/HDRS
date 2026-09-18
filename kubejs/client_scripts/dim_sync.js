 // =============================================================================
 // 维度切换客户端状态刷新（客户端驱动版）
 // 客户端检测到维度变化完成后，请求服务端重新推送经验/效果/飞行状态。
 // 比服务端猜延迟时间更可靠：客户端 tick 正常 = 加载完成，此时推送一定被接受。
 // =============================================================================

 var DimSyncLastDimension = null;
 var DimSyncPendingTicks = 0;

 ClientEvents.tick(event => {
   if (!event.player) return;

   var current = `${event.player.level.dimension}`;
   if (DimSyncLastDimension === null) {
     DimSyncLastDimension = current;
     return;
   }

   if (current !== DimSyncLastDimension) {
     // 维度变化：等 10 tick（客户端加载完成）后请求服务端推送
     DimSyncLastDimension = current;
     DimSyncPendingTicks = 10;
     return;
   }

   if (DimSyncPendingTicks > 0) {
     DimSyncPendingTicks--;
     if (DimSyncPendingTicks === 0) {
       try {
         event.player.sendData('global.dimRefresh.request');
       } catch (e) {}
     }
   }
 });
