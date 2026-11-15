// Camera / spell-aim glue. LockOn 0.3.0 owns key input, selection and continuous locking.
// Reserve camera mouse controls and forward the current lock to YH only in classic mode.
(() => {
  let aimConsole = typeof console !== 'undefined' ? console : null;
  try {
    aimConsole = Java.loadClass('dev.latvian.mods.kubejs.script.ScriptType').CLIENT.console;
  } catch (ignored) {}
  const failures = {};
  function warnOnce(key, error) {
    if (failures[key]) return;
    failures[key] = true;
    try {
      if (aimConsole) aimConsole.warn('[YH Classic LockOn] ' + key + ': ' + error);
    } catch (ignored) {}
  }

  let minecraft = null;
  let lockOn = null;
  let objects = null;
  let apisAttempted = false;
  function loadApis() {
    if (apisAttempted) return lockOn !== null;
    apisAttempted = true;
    try {
      minecraft = Java.loadClass('net.minecraft.client.Minecraft');
      objects = Java.loadClass('java.util.Objects');
      var yhClassicLockOnHandler = Java.loadClass('tfar.lockon.LockOnHandler');
      // Check the optional integration before acquiring any temporary state.
      yhClassicLockOnHandler.getMouseMovementTempEnabled();
      lockOn = yhClassicLockOnHandler;
      return true;
    } catch (error) {
      warnOnce('LockOn unavailable; camera continues without integration', error);
      return false;
    }
  }

  // Survives client_scripts reload, including the original temporary preference.
  const SESSION_KEY = 'yhClassicLockOnSession';
  let session = global[SESSION_KEY];
  if (!session) {
    session = { mouseSuppressed: false };
    global[SESSION_KEY] = session;
  }

  let spellAimApi = null;
  let spellAimApiAttempted = false;
  function sameReference(a, b) {
    return a === b || objects !== null && objects.equals(a, b);
  }
  function syncSpellAimTarget(target) {
    // Independent camera use must not implicitly activate STG spell aiming.
    if (target !== null && !(typeof global.yhClassicCameraIsActive === 'function'
        && global.yhClassicCameraIsActive())) target = null;
    var mc = minecraft ? minecraft.getInstance() : null;
    var previous = session.spellAimTarget || null;
    if (sameReference(previous, target) && (target === null
        || mc && sameReference(session.spellAimPlayer, mc.player)
          && sameReference(session.spellAimLevel, mc.level))) return;
    try {
      if (!spellAimApiAttempted) {
        spellAimApiAttempted = true;
        var api = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgClient');
        if (typeof api.setSpellAimTarget !== 'function') throw new Error('setSpellAimTarget is unavailable');
        spellAimApi = api;
      }
      if (!spellAimApi) return;
      if (spellAimApi.setSpellAimTarget(target) || target === null) {
        session.spellAimTarget = target;
        session.spellAimPlayer = mc ? mc.player : null;
        session.spellAimLevel = mc ? mc.level : null;
      }
    } catch (error) {
      warnOnce('YH spell aim sync unavailable (YH HCDRS 0.36.4+; restart after updating); client lock remains usable', error);
    }
  }

  function rememberTarget() {
    if (lockOn.isLockedOn()) {
      var target = lockOn.getLockedTarget();
      syncSpellAimTarget(target);
    } else {
      syncSpellAimTarget(null);
    }
  }

  function releaseSession() {
    syncSpellAimTarget(null);
    if (!lockOn) return;
    if (session.mouseSuppressed) {
      try {
        lockOn.setMouseMovementTempEnabled(session.savedMouseEnabled);
        session.mouseSuppressed = false;
        delete session.savedMouseEnabled;
      } catch (error) {
        warnOnce('Could not restore mouse movement preference', error);
      }
    }
  }

  function drainClicks(mapping) {
    if (mapping) while (mapping.consumeClick()) {}
  }

  function inputAllowed(mc) {
    return !!(mc.player && mc.level && mc.player.isAlive() && !mc.player.isSpectator()
      && !Client.paused && !mc.isPaused() && mc.screen === null && mc.isWindowActive());
  }

  // Called before LockOn's START/END ticks and render START by the startup bridge.
  // ClientEvents.tick also calls it so reloading the client script is safe.
  function guardInput() {
    if (!loadApis()) {
      syncSpellAimTarget(null);
      return false;
    }
    try {
      var mc = minecraft.getInstance();
      var inCamera = !!(mc && mc.player && mc.level
        && (typeof global.yhFollowCameraIsActive === 'function'
          ? global.yhFollowCameraIsActive()
          : typeof global.yhClassicCameraIsActive === 'function' && global.yhClassicCameraIsActive()));
      if (!inCamera) {
        releaseSession();
        return false;
      }

      if (!session.mouseSuppressed) {
        session.savedMouseEnabled = String(lockOn.getMouseMovementTempEnabled()) === 'true';
        session.mouseSuppressed = true;
      }
      lockOn.setMouseMovementTempEnabled(false);
      // Consume T/direct-flight clicks before LockOn can re-enable mouse movement.
      // Do not change persisted Forge config or the player's key bindings.
      drainClicks(lockOn.TOGGLE_MOUSE_MOVEMENT);
      drainClicks(lockOn.TOGGLE_DIRECT_MOUSE_FLIGHT);

      if (!inputAllowed(mc)) {
        syncSpellAimTarget(null);
        return false;
      }
      rememberTarget();
      return true;
    } catch (error) {
      warnOnce('Input guard failed; releasing integration', error);
      releaseSession();
      return false;
    }
  }

  global.yhClassicLockOnGuardInput = guardInput;
  ClientEvents.tick(() => guardInput());

  ClientEvents.loggedOut(() => {
    if (loadApis()) releaseSession();
  });
  try {
    if (aimConsole) aimConsole.info('[YH Classic LockOn] Camera/spell-aim glue loaded; locking is native in LockOn 0.3.0');
  } catch (ignored) {}
})();
