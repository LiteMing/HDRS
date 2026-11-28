// Client camera entry needs a synchronized view of the server-authoritative YH session.
(() => {
  var CHANNEL = 'yh_follow_camera:';
  var PERIOD = 5;
  var YHStgApi = null;
  var ticks = Object.create(null);
  var lastState = Object.create(null);

  try {
    YHStgApi = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgApi');
  } catch (error) {
    console.warn('[YH Follow Camera] YH session API unavailable; glide auto-entry remains active.');
  }

  function isInDanmakuSession(player) {
    if (!YHStgApi || !player) return false;
    try { return !!YHStgApi.isInDanmakuSession(player); }
    catch (ignored) { return false; }
  }

  function sync(player, force) {
    if (!player) return;
    var uuid = String(player.uuid);
    var active = isInDanmakuSession(player);
    if (!force && lastState[uuid] === active) return;
    lastState[uuid] = active;
    player.sendData(CHANNEL + 'session', {
      json: JSON.stringify({ uuid: uuid, active: active })
    });
  }

  NetworkEvents.dataReceived(CHANNEL + 'request', event => sync(event.player, true));
  PlayerEvents.tick(event => {
    var player = event.player;
    if (!player) return;
    var uuid = String(player.uuid);
    ticks[uuid] = (ticks[uuid] || 0) + 1;
    if (ticks[uuid] < PERIOD) return;
    ticks[uuid] = 0;
    sync(player, false);
  });
  PlayerEvents.loggedIn(event => sync(event.player, true));
  PlayerEvents.loggedOut(event => {
    var uuid = String(event.player.uuid);
    delete ticks[uuid];
    delete lastState[uuid];
  });
  ServerEvents.loaded(event => event.server.players.forEach(player => sync(player, true)));
})();
