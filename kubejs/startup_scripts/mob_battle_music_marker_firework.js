// =============================================================================
// MBM 示例：marker -> 服务端发射烟花
//
// MobBattleMusicTimeline.fireServer 会先发送 MusicTimelineMarkerEvent，后调用
// 按 marker ID 注册的回调。这里监听 Forge 事件，对任意 marker ID 都生效。
// =============================================================================

var MBM_FIREWORK_SUMMON_COMMAND =
  'summon firework_rocket ~ ~1.5 ~ {' +
  'Life:0,LifeTime:0,' +
  'FireworksItem:{id:"minecraft:firework_rocket",Count:1b,tag:{' +
  'Fireworks:{Flight:0b,Explosions:[' +
  '{Type:1b,Colors:[I;16711680,16753920,65535],FadeColors:[I;16777215],Flicker:1b,Trail:1b}' +
  ']}' +
  '}}' +
  '}';

ForgeEvents.onEvent('nonamecrackers2.mobbattlemusic.timeline.MusicTimelineMarkerEvent', event => {
  var player = null;
  var markerId = '???';

  try { player = event.getPlayer(); } catch (e) {}
  try { markerId = String(event.getMarkerId()); } catch (e) {}

  if (!player) return;

  try {
    let name = player.username || (player.getGameProfile ? player.getGameProfile().getName() : player.getName().getString());
    let res = Utils.server.runCommandSilent(
      `execute as ${name} at @s run ${MBM_FIREWORK_SUMMON_COMMAND}`
    );
    console.log(`[MBM-Feedback] marker ${markerId} -> firework at ${name} (result: ${res})`);
  } catch (e) {
    console.error(`[MBM-Feedback] failed for marker ${markerId}: ${e}`);
  }
});

console.log('[MBM-Feedback] listening to all server-side MBM timeline markers');
