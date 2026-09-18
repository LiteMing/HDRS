 // =============================================================================
 // 客户端驱动刷新接收端：收到客户端维度变化完成请求后，调用 startup 导出的
 // global.stageDimForceSyncPlayer 重新推送经验/效果/飞行状态
 // =============================================================================

 NetworkEvents.dataReceived('global.dimRefresh.request', event => {
   var player = event.player;
   if (!player) return;

   // 延迟 2 tick 确保客户端已完全就绪
   Utils.server.scheduleInTicks(2, () => {
     try {
       if (typeof global.stageDimForceSyncPlayer === 'function') {
         global.stageDimForceSyncPlayer(player);
       } else {
         console.log('[DimSync] stageDimForceSyncPlayer not exported (startup not loaded)');
       }
     } catch (e) {
       console.log(`[DimSync] refresh error: ${e}`);
     }
   });
 });

 console.log('[DimSync] client-driven refresh receiver loaded');
