// =============================================================================
// MobBattleMusic 时间轴打标调试 (客户端脚本)
// 客户端打标事件 (fireClient -> registerClient)
// 支持通配符 '*' 监听所有打标事件，并在玩家客户端聊天框提示
// =============================================================================

// AUI pages can replace shared console; retain the native KubeJS logger.
const MBM_ClientLog = (typeof console !== 'undefined' && console) ? console : {
  log: function () {},
  info: function () {},
  warn: function () {},
  error: function () {}
};
var MBM_MARKER_IDS = ['*'];

var MBM_Timeline = Java.loadClass('nonamecrackers2.mobbattlemusic.timeline.MobBattleMusicTimeline');
var MBM_Component = Java.loadClass('net.minecraft.network.chat.Component');
var MBM_ChatFormatting = Java.loadClass('net.minecraft.ChatFormatting');

for (let i = 0; i < MBM_MARKER_IDS.length; i++) {
  let id = String(MBM_MARKER_IDS[i]);
  try { MBM_Timeline.clearClient(id); } catch (e) {}
  MBM_Timeline.registerClient(id, function(player, combatTarget, playlist, musicUrl, markerId, timeMillis) {
    let mId = '???';
    let pl = '???';
    let url = '';
    let ms = 0;
    try { mId = String(markerId); } catch (e) {}
    try { pl = String(playlist); } catch (e) {}
    try { url = String(musicUrl); } catch (e) {}
    try { ms = Number(timeMillis); } catch (e) {}

    let extra = `marker=${mId}, playlist=${pl}, time=${ms}ms`;
    if (url) extra += `, url=${url}`;

    let line = MBM_Component.literal('[MBM 时间轴打标] ').withStyle(MBM_ChatFormatting.GOLD)
      .append(MBM_Component.literal(mId).withStyle(MBM_ChatFormatting.AQUA))
      .append(MBM_Component.literal(' 信息：').withStyle(MBM_ChatFormatting.WHITE))
      .append(MBM_Component.literal(extra).withStyle(MBM_ChatFormatting.GRAY));

    MBM_ClientLog.log(`[MBM-Client-Test] marker fired: ${mId} | ${extra}`);

    if (player) {
      try { player.displayClientMessage(line, false); } catch (e) {}
    }
  });
  MBM_ClientLog.log(`[MBM-Client-Test] listening client marker: ${id}`);
}

MBM_ClientLog.log('[MBM-Client-Test] client marker listener registered successfully');