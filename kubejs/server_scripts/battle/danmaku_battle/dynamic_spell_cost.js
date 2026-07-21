// Dynamic spell cast cost:
// - In STG combat: cost 5 bomb
// - Outside STG combat: cost 5 player levels
// Insufficient resources cancel the cast.

let DynamicSpellCostYHStgApi = null;
try {
  DynamicSpellCostYHStgApi = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgApi');
} catch (error) {
  console.log(`[YH STG] YHStgApi not available for dynamic spell cost: ${error}`);
}

const DYNAMIC_SPELL_BOMB_COST = 5;
const DYNAMIC_SPELL_XP_LEVEL_COST = 5;

YHSpellEvents.dynamicSpellCast(event => {
  const player = event.player;
  if (!player || player.isCreative()) return;
  // Keybind/bomb-slot casts pass consume=false and keep their own economy.
  if (!event.consume) return;

  const inCombat = DynamicSpellCostYHStgApi
    ? !!DynamicSpellCostYHStgApi.isInDanmakuSession(player)
    : false;

  if (inCombat) {
    if (!DynamicSpellCostYHStgApi) {
      player.tell('§c弹幕战资源接口不可用，无法释放符卡');
      event.cancel();
      return;
    }
    const bomb = DynamicSpellCostYHStgApi.getBomb(player);
    if (bomb < DYNAMIC_SPELL_BOMB_COST) {
      player.tell(`§cBOMB 不足（需要 ${DYNAMIC_SPELL_BOMB_COST}，当前 ${bomb.toFixed(1)}）`);
      event.cancel();
      return;
    }
    DynamicSpellCostYHStgApi.setBomb(player, bomb - DYNAMIC_SPELL_BOMB_COST);
    player.tell(`§6消耗 ${DYNAMIC_SPELL_BOMB_COST} BOMB 释放符卡`);
    return;
  }

  if (player.experienceLevel < DYNAMIC_SPELL_XP_LEVEL_COST) {
    player.tell(`§c经验等级不足（需要 ${DYNAMIC_SPELL_XP_LEVEL_COST} 级，当前 ${player.experienceLevel} 级）`);
    event.cancel();
    return;
  }
  player.setXpLevel(player.experienceLevel - DYNAMIC_SPELL_XP_LEVEL_COST);
  player.tell(`§e消耗 ${DYNAMIC_SPELL_XP_LEVEL_COST} 级经验释放符卡`);
});

YHSpellEvents.dynamicSpellSingleUse(event => {
  const player = event.player;
  if (!player) return;
  const id = event.spellId ? String(event.spellId) : 'unknown';
  player.tell(`§6一次性符卡已消耗：${id}`);
});
