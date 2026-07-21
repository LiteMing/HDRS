ClientEvents.tick((event) => {
    const key = global.boosterKey; // 访问global
    const { player } = event;
    if (key.consumeClick()) {
      player.sendData("global.boosterKey.press");
      console.log(key.name);
    }
  });
  ClientEvents.tick((event) => {
    const key = global.spellcardKey; // 访问global
    const { player } = event;
    if (key.consumeClick()) {
      player.sendData("global.spellcardKey.press");
      console.log(key.name);
    }
  });
  ClientEvents.tick((event) => {
    const key = global.bombSpellcardKey; // 访问global
    const { player } = event;
    if (key.consumeClick()) {
      player.sendData("global.bombSpellcardKey.press");
      console.log(key.name);
    }
  });
