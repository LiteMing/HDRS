// =============================================================================
// MBM 音乐 marker -> 服务端反馈
//
// MobBattleMusicTimeline.fireServer 会先发布 MusicTimelineMarkerEvent，再调用
// 按 marker ID 注册的监听器。订阅 Forge 事件可以覆盖所有 marker ID，不需要维护
// marker 白名单。
//
// 注意：客户端 local 播放列表的 marker 只调用 fireClient；只有 MBM 服务端
// CUE 时间线调用 fireServer 时，才能触发这里的服务端反馈。
// =============================================================================

var MBM_FIREWORK_SUMMON_COMMAND =
  'summon firework_rocket ~ ~ ~ {' +
  'Life:0,LifeTime:20,' +
  'FireworksItem:{id:"minecraft:firework_rocket",Count:1b,tag:{' +
  'Fireworks:{Flight:0b,Explosions:[' +
  '{Type:1b,Colors:[I;16711680,16753920],FadeColors:[I;16777215],Flicker:1b,Trail:1b}' +
  ']}' +
  '}}' +
  '}';

ForgeEvents.onEvent('nonamecrackers2.mobbattlemusic.timeline.MusicTimelineMarkerEvent', event => {
  var player = null;
  var markerId = '???';

  try { player = event.getPlayer(); } catch (e) {}
  try { markerId = String(event.getMarkerId()); } catch (e) {}

  // 没有关联玩家的服务端 cue 没有“玩家脚下”，因此不召唤到任意位置。
  if (!player) return;

  try {
    // 由服务器命令源执行 summon，避免普通玩家权限不足；execute 仍锚定在玩家脚下。
    Utils.server.runCommandSilent(
      `execute as ${player.username} at @s run ${MBM_FIREWORK_SUMMON_COMMAND}`
    );
    console.log(`[MBM-Feedback] marker ${markerId} -> firework at ${player.username}`);
  } catch (e) {
    console.error(`[MBM-Feedback] failed for marker ${markerId}: ${e}`);
  }
});

console.log('[MBM-Feedback] listening to all server-side MBM timeline markers');
