// Classiccam / LockOn glue. Only physical Z permits locking in this camera.
// Target choice lives here (or in a creator callback), never in the camera script.
// No yaw/pitch, projectile direction, XZ sector or height limit is imposed here.
// The current lock is forwarded to YH's server-validated spell aim interface.
// Native spell focus API release: YH HCDRS 0.36.4; restart after replacing YH.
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
  let inputConstants = null;
  let lockOn = null;
  let objects = null;
  let apisAttempted = false;
  function loadApis() {
    if (apisAttempted) return lockOn !== null;
    apisAttempted = true;
    try {
      minecraft = Java.loadClass('net.minecraft.client.Minecraft');
      inputConstants = Java.loadClass('com.mojang.blaze3d.platform.InputConstants');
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
      if (target !== null) session.target = target;
      syncSpellAimTarget(target);
    } else {
      delete session.target;
      syncSpellAimTarget(null);
    }
  }

  function unlockInCamera() {
    if (lockOn.isLockedOn()) lockOn.forceUnlock();
    delete session.target;
    syncSpellAimTarget(null);
  }

  function releaseSession() {
    syncSpellAimTarget(null);
    if (!lockOn) return;
    // Outside classiccam, only release the last lock adopted by this session.
    try {
      if (session.target && lockOn.isLockedOn()
          && objects.equals(session.target, lockOn.getLockedTarget())) {
        lockOn.forceUnlock();
      }
      delete session.target;
    } catch (error) {
      warnOnce('Could not release classic lock', error);
    }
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

  function firingAllowed(mc) {
    return !!(mc.player && mc.level && mc.player.isAlive() && !mc.player.isSpectator()
      && !Client.paused && !mc.isPaused() && mc.screen === null && mc.isWindowActive()
      && inputConstants.isKeyDown(mc.getWindow().getWindow(), 90));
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
        && typeof global.yhClassicCameraIsActive === 'function'
        && global.yhClassicCameraIsActive());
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

      if (!firingAllowed(mc)) {
        drainClicks(lockOn.LOCK_ON);
        drainClicks(lockOn.TAB);
        unlockInCamera();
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

  function tryTarget(target) {
    if (!guardInput()) return false;
    try {
      if (target === null) {
        unlockInCamera();
        return false;
      }
      if (lockOn.isLockedOn() && objects.equals(target, lockOn.getLockedTarget())) {
        rememberTarget();
        return true;
      }
      if (!lockOn.tryLockOnEntity(target)) return false;
      rememberTarget();
      return true;
    } catch (error) {
      warnOnce('Could not apply selected target', error);
      return false;
    }
  }

  global.yhClassicLockOnGuardInput = guardInput;
  global.yhClassicLockOnTryTarget = tryTarget;

  ClientEvents.tick(() => {
    if (!guardInput()) return;
    try {
      var mc = minecraft.getInstance();
      var current = lockOn.isLockedOn() ? lockOn.getLockedTarget() : null;
      var selected;
      // Creator contract: Entity = desired lock; null = unlock; undefined = keep.
      // A callback replaces the native selection entirely, including no-target.
      if (typeof global.yhClassicLockOnSelectTarget === 'function') {
        selected = global.yhClassicLockOnSelectTarget({
          minecraft: mc, player: mc.player, currentTarget: current
        });
      } else if (current === null) {
        selected = lockOn.findNearby(mc.player);
      }
      // Native default only acquires while unlocked; O/Tab remain usable under Z.
      if (typeof selected !== 'undefined') tryTarget(selected);
      rememberTarget();
    } catch (error) {
      warnOnce('Target selection failed; releasing classic lock', error);
      unlockInCamera();
    }
  });

  ClientEvents.loggedOut(() => {
    if (loadApis()) releaseSession();
  });
  try {
    if (aimConsole) aimConsole.info('[YH Classic LockOn] Script loaded (YH HCDRS 0.36.4; 2026-10-24 spell-aim-sync)');
  } catch (ignored) {}
})();
