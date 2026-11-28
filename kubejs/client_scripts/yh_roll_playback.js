// Drive the same local player attitude sampled by DABR, OpenYSM and CMDCam.
(() => {
  var mc = Java.loadClass('net.minecraft.client.Minecraft').getInstance();
  var clock = Java.loadClass('net.minecraft.Util');
  var bus = Java.loadClass('net.minecraftforge.common.MinecraftForge').EVENT_BUS;
  var priority = Java.loadClass('net.minecraftforge.eventbus.api.EventPriority');
  var renderTick = Java.loadClass('net.minecraftforge.event.TickEvent$RenderTickEvent');
  var pose = false;
  var radians = Math.atan2(1, 1) / 45;
  function turn(p, pitch, roll) {
    if (pitch || roll) p['doABarrelRoll$changeElytraLook'](pitch / 0.15, 0, roll / 0.15);
  }
  function moveTo(angle) {
    var p = pose.player;
    if (!p['doABarrelRoll$isRolling']()) {
      // Ordinary elytra ticks clear roll when DABR controls are disabled.
      p['doABarrelRoll$setRoll'](pose.lastRoll);
      p['doABarrelRoll$setRolling'](true);
    }
    var delta = angle - pose.angle;
    if (pose.forward) {
      // Remove the previous bank before pitching about the aircraft's lateral axis.
      var bank = -pose.strafe * 45 * Math.sin(angle * radians);
      turn(p, 0, -pose.bank);
      turn(p, -pose.forward * delta, bank);
      pose.bank = bank;
    } else {
      turn(p, 0, -pose.strafe * delta);
    }
    pose.angle = angle;
    pose.lastRoll = Number(p['doABarrelRoll$getRoll']());
  }
  function stop(interrupted) {
    if (!pose) return;
    if (mc.player === pose.player && mc.level === pose.level) {
      if (interrupted && pose.angle) moveTo(0);
      if (!pose.wasRolling) {
        pose.player['doABarrelRoll$setRoll'](pose.initialRoll);
        pose.player['doABarrelRoll$setRolling'](false);
      }
    }
    pose = false;
  }
  var previous = global.yhRollPlayback;
  if (previous && previous.cancel) previous.cancel();
  global.yhRollPlayback = {
    start: function(player, id, strafe, forward) {
      stop(true);
      var roll = Number(player['doABarrelRoll$getRoll']());
      pose = {player:player, level:mc.level, start:Number(clock.getNanos()), angle:0, bank:0,
        wasRolling:player['doABarrelRoll$isRolling'](), initialRoll:roll, lastRoll:roll,
        strafe:strafe, forward:forward};
    },
    frame: function() {
      if (!pose) return;
      if (mc.player !== pose.player || mc.level !== pose.level || !pose.player.isFallFlying() || mc.isPaused()) {
        stop(true); return;
      }
      var t = Math.min(1, Math.max(0, (Number(clock.getNanos()) - pose.start) / 400000000));
      moveTo(360 * t*t*(3-2*t));
      if (t === 1) stop(false);
    },
    cancel: function() { stop(true); },
    // Earlier hot-loaded versions left these Forge listeners installed.
    camera: function() {}, model: function() {}
  };
  if (!global.yhRollAttitudeListenerInstalled) {
    bus.addListener(priority.HIGHEST, false, renderTick, event => {
      if (String(event.phase) === 'START') global.yhRollPlayback.frame();
    });
    global.yhRollAttitudeListenerInstalled = true;
  }
})();
