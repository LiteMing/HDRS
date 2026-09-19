// =============================================================================
// MobBattleMusic 时间轴打标调试 (服务端脚本)
// 服务端打标事件 (fireServer -> registerServer)
// 支持通配符 '*' 监听所有打标事件，并在服务端发送聊天栏广播
// =============================================================================

var MBM_MARKER_IDS = ['*'];

var MBM_Timeline = Java.loadClass('nonamecrackers2.mobbattlemusic.timeline.MobBattleMusicTimeline');
var MBM_Component = Java.loadClass('net.minecraft.network.chat.Component');
var MBM_ChatFormatting = Java.loadClass('net.minecraft.ChatFormatting');

for (let i = 0; i < MBM_MARKER_IDS.length; i++) {
  let id = String(MBM_MARKER_IDS[i]);
  try { MBM_Timeline.clearServer(id); } catch (e) {}
  MBM_Timeline.registerServer(id, function(player, combatTarget, playlist, musicUrl, markerId, timeMillis) {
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
      .append(MBM_Component.literal('[MBM-服务端打标] ').withStyle(MBM_ChatFormatting.LIGHT_PURPLE))
      .append(MBM_Component.literal('已触发 ').withStyle(MBM_ChatFormatting.WHITE))
      .append(MBM_Component.literal(mId).withStyle(MBM_ChatFormatting.GOLD))
      .append(MBM_Component.literal(' 信息：').withStyle(MBM_ChatFormatting.WHITE))
      .append(MBM_Component.literal(extra).withStyle(MBM_ChatFormatting.GRAY));

    console.log(`[MBM-Server-Test] marker fired: ${mId} | ${extra}`);

    let recipients = [];
    if (player) {
      recipients.push(player);
    } else {
      try {
        let hooks = Java.loadClass('net.minecraftforge.server.ServerLifecycleHooks');
        recipients = hooks.getCurrentServer().getPlayerList().getPlayers();
      } catch (e) {
        return;
      }
    }
    for (let p of recipients) {
      try { p.sendSystemMessage(line); } catch (e) {}
    }
  });
  console.log(`[MBM-Server-Test] listening server marker: ${id}`);
}

console.log('[MBM-Server-Test] server marker listener registered successfully');
