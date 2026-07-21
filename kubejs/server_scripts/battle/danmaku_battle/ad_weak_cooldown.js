let GrazeCapability = null;

try {
  GrazeCapability = Java.loadClass('dev.xkmc.youkaishomecoming.content.capability.GrazeCapability');
} catch (error) {
  console.log(`[AD/YH] GrazeCapability unavailable: ${error}`);
}

const AD_SHOTS = [
  'arcadiandream:amulet_shot',
  'arcadiandream:bubble_shot',
  'arcadiandream:circle_shot',
  'arcadiandream:kunai_shot',
  'arcadiandream:pellet_shot',
  'arcadiandream:star_shot'
];

ItemEvents.rightClicked(event => {
  const { player, item } = event;
  if (!GrazeCapability) return;
  if (!AD_SHOTS.includes(item.id)) return;

  const cap = GrazeCapability.HOLDER.get(player);
  if (!cap || !cap.isWeak()) return;

  player.addItemCooldown(item, 20);
  event.cancel();
});
