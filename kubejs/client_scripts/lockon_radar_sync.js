// Sync LockOn flight-control mode with Viewpoint Radar display mode.
// Client-only and intentionally quiet: missing mods should not block startup.
(() => {
  let radarApi = null;
  let lockOnHandler = null;
  let apisReady = false;
  let lastLockVertical = null;

  function loadApis() {
    if (apisReady) return true;

    try {
      if (radarApi === null) {
        radarApi = Java.loadClass("com.liteming.viewpoint_radar.api.RadarAPI");
      }
      if (lockOnHandler === null) {
        lockOnHandler = Java.loadClass("tfar.lockon.LockOnHandler");
      }
    } catch (ignored) {
      return false;
    }

    apisReady = true;
    return true;
  }

  function getLockVertical() {
    return !!lockOnHandler.getFlyingVerticalMode();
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
  });
})();
