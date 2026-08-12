ClientEvents.tick((event) => {
    const key = global.boosterKey; // 访问global
    const { player } = event;
    if (key.consumeClick()) {
      player.sendData("global.boosterKey.press");
      console.log(key.name);
    }
  });
