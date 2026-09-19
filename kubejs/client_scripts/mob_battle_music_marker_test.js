// =============================================================================
// MobBattleMusic 时间轴打标调试 (客户端脚本)
// 客户端打标事件 (fireClient -> registerClient)
// 支持通配符 '*' 监听所有打标事件，并在玩家客户端聊天框提示
// =============================================================================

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
    try { ms = timeMillis; } catch (e) {}

    let extra = `歌单=${pl}, url=${url}, 时间=${(ms / 1000.0).toFixed(1)}s`;
    try {
      if (combatTarget) {
        let targetName = combatTarget.getDisplayName().getString();
        extra += `, 目标=${targetName}`;
      }
    } catch (e) {}

    let line = MBM_Component.empty()
      .append(MBM_Component.literal('[MBM-客户端打标] ').withStyle(MBM_ChatFormatting.AQUA))
      .append(MBM_Component.literal('已触发 ').withStyle(MBM_ChatFormatting.WHITE))
      .append(MBM_Component.literal(mId).withStyle(MBM_ChatFormatting.GOLD))
      .append(MBM_Component.literal(' 信息：').withStyle(MBM_ChatFormatting.WHITE))
      .append(MBM_Component.literal(extra).withStyle(MBM_ChatFormatting.GRAY));

    console.log(`[MBM-Client-Test] marker fired: ${mId} | ${extra}`);

    if (player) {
      try { player.displayClientMessage(line, false); } catch (e) {}
    }
  });
  console.log(`[MBM-Client-Test] listening client marker: ${id}`);
}

console.log('[MBM-Client-Test] client marker listener registered successfully');
