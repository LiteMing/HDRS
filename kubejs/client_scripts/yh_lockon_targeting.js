// 全镜头通用的 LockOn 筛选适配；不启用锁定、不修改镜头/移动/符卡目标。
// 敌我关系由服务端 YH 判断，客户端只持有当前世界的 UUID 快照。
(() => {
  var CHANNEL = 'yh_lockon_targeting:';
  var Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
  var Targeting = Java.loadClass('tfar.lockon.LockOnTargeting');
  var Markers = Java.loadClass('tfar.lockon.TargetMarkers');
  var API = Java.loadClass('tfar.lockon.LockOnKubeJSIntegration');
  var Objects = Java.loadClass('java.util.Objects');
  var playerRef = null, levelRef = null, range = -1, token = '';
  var allowed = Object.create(null);
  var inCombat = false;

  function clear() {
    allowed = Object.create(null);
    inCombat = false;
    token = '';
    Targeting.clearExternalTargetFilter();
    Markers.clearExternalVisibility();
  }

  function subscribe(mc) {
    clear();
    token = String(Date.now()) + ':' + String(Math.random());
    Targeting.setExternalTargetFilter((player, target) => {
      return Objects.equals(player, playerRef) && Objects.equals(mc.level, levelRef)
        && !!allowed[String(target.uuid)];
    });
    Markers.setExternalVisibility(player => {
      return Objects.equals(player, playerRef) && Objects.equals(mc.level, levelRef) && inCombat;
    });
    mc.player.sendData(CHANNEL + 'subscribe', { json: JSON.stringify({ token: token, range: range }) });
  }

  // 重载时立即释放旧回调，避免旧闭包保留不再更新的敌我关系。
  clear();
  NetworkEvents.dataReceived(CHANNEL + 'snapshot', event => {
    var mc = Minecraft.getInstance();
    var data = JSON.parse(String(event.getData().getString('json')));
    if (!mc.player || mc.player !== playerRef || mc.level !== levelRef
        || data.token !== token || String(mc.level.dimension) !== data.dimension) return;
    var next = Object.create(null);
    data.targets.forEach(id => { next[String(id)] = true; });
    allowed = next;
    inCombat = data.inCombat === true;
  });
  NetworkEvents.dataReceived(CHANNEL + 'refresh', () => {
    var mc = Minecraft.getInstance();
    if (mc.player && mc.player === playerRef && mc.level === levelRef) subscribe(mc);
  });
  ClientEvents.tick(() => {
    var mc = Minecraft.getInstance();
    if (String(API.Config.getTargetFilterMode()) !== 'EXTERNAL') {
      if (token && mc.player && Objects.equals(mc.player, playerRef)) {
        mc.player.sendData(CHANNEL + 'unsubscribe', { json: JSON.stringify({ token: token }) });
      }
      if (token) clear();
      playerRef = null; levelRef = null; range = -1;
      return;
    }
    var nextRange = Number(API.Config.getLockOnRange());
    if (mc.player !== playerRef || mc.level !== levelRef || nextRange !== range
        || mc.player && !Targeting.hasExternalTargetFilter()) {
      clear();
      playerRef = mc.player; levelRef = mc.level; range = nextRange;
      if (playerRef && levelRef) subscribe(mc);
    }
  });
  ClientEvents.loggedOut(() => { clear(); playerRef = null; levelRef = null; range = -1; });
})();
