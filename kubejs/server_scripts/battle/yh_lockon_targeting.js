// LockOn 的 EXTERNAL 筛选来源：直接复用 YH 无指定目标符卡的只读选敌规则。
// 不调用 shouldHurt / tryPlayerDanmakuHit，查询不会创建战斗会话或激怒实体。
(() => {
  var CHANNEL = 'yh_lockon_targeting:';
  var PERIOD = 5;
  var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity');
  var Graze = Java.loadClass('dev.xkmc.youkaishomecoming.content.capability.GrazeHelper');
  var Stg = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgApi');
  var users = Object.create(null);

  function scan(player, state) {
    var dimension = String(player.level.dimension);
    var inCombat = !!Stg.isInDanmakuSession(player);
    var targets = [];
    if (player.isAlive() && !player.isSpectator()) {
      var entities = player.level.getEntitiesOfClass(Living, player.getBoundingBox().inflate(state.range));
      for (var i = 0; i < entities.size(); i++) {
        var target = entities.get(i);
        if (player.distanceToSqr(target) <= state.range * state.range
            && Graze.isUntargetedPlayerSpellTarget(player, target)) targets.push(String(target.uuid));
      }
    }
    targets.sort();
    var key = dimension + '|' + inCombat + '|' + targets.join(',');
    if (key === state.lastKey) return;
    player.sendData(CHANNEL + 'snapshot', { json: JSON.stringify({
      token: state.token, dimension: dimension, targets: targets, inCombat: inCombat
    }) });
    state.lastKey = key;
  }

  NetworkEvents.dataReceived(CHANNEL + 'subscribe', event => {
    var data = JSON.parse(String(event.getData().getString('json')));
    var range = Number(data.range);
    if (!isFinite(range) || range <= 0 || typeof data.token !== 'string') return;
    var state = { token: data.token, range: Math.min(range, Number(Graze.SPELL_TARGET_RANGE)) };
    users[String(event.player.uuid)] = state;
    scan(event.player, state);
  });
  NetworkEvents.dataReceived(CHANNEL + 'unsubscribe', event => {
    var id = String(event.player.uuid);
    var data = JSON.parse(String(event.getData().getString('json')));
    if (users[id] && data.token === users[id].token) delete users[id];
  });

  PlayerEvents.tick(event => {
    var state = users[String(event.player.uuid)];
    if (state && Number(event.player.level.getGameTime()) % PERIOD === 0) scan(event.player, state);
  });
  PlayerEvents.loggedOut(event => { delete users[String(event.player.uuid)]; });
  // /reload 后让在线客户端重新订阅；不依赖永久心跳包恢复服务端状态。
  ServerEvents.loaded(event => {
    event.server.players.forEach(player => player.sendData(CHANNEL + 'refresh', {}));
  });
})();
