// Keep Viewpoint Radar aligned with the YH mouse plane and confirmed combat target.
(() => {
  let radarApi = null;
  let radarTarget = null;
  let yhStgClient = null;
  let apisReady = false;
  let lastLockVertical = null;

  function loadApis() {
    if (apisReady) return true;

    try {
      if (radarApi === null) {
        radarApi = Java.loadClass("com.liteming.viewpoint_radar.api.RadarAPI");
      }
      if (yhStgClient === null) {
        yhStgClient = Java.loadClass("dev.xkmc.youkaishomecoming.compat.stg.YHStgClient");
      }
    } catch (ignored) {
      return false;
    }

    try {
      radarTarget = Java.loadClass("com.liteming.viewpoint_radar.compat.LockOnCompat");
    } catch (ignored) {}
    apisReady = true;
    return true;
  }

  function getLockVertical() {
    return String(yhStgClient.getEffectiveMouseMovementMode()) === 'vertical';
  }

  function setRadarVertical(vertical) {
    radarApi.setRadarMode(vertical ? "vertical" : "top_down");
  }

  ClientEvents.tick(event => {
    if (Client.paused || !event.player || !loadApis()) return;

    let lockVertical;
    try {
      lockVertical = getLockVertical();
    } catch (ignored) {
      return;
    }

    try {
      if (lastLockVertical === null || lockVertical !== lastLockVertical) {
        setRadarVertical(lockVertical);
      }
    } catch (ignored) {
      return;
    }

    lastLockVertical = lockVertical;
    if (radarTarget !== null) {
      radarTarget.setExternalTarget(yhStgClient.getPlayerLockTarget());
    }
  });

  ClientEvents.loggedOut(() => {
    if (radarTarget !== null) radarTarget.setExternalTarget(null);
    lastLockVertical = null;
  });
})();
