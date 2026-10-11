// AUI pages can replace shared console; retain the native KubeJS logger.
const boosterClientLog = (typeof console !== 'undefined' ? console : null);
ClientEvents.tick((event) => {
    const key = global.boosterKey; // 访问global
    const { player } = event;
    if (key && typeof key.consumeClick === 'function' && key.consumeClick()) {
      player.sendData("global.boosterKey.press");
      if (boosterClientLog && boosterClientLog.log) boosterClientLog.log(key.name);
    }
});