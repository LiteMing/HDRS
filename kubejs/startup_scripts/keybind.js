const $KeyMapping = Java.loadClass("net.minecraft.client.KeyMapping");
const $GLFWkey = Java.loadClass("org.lwjgl.glfw.GLFW");
const $KeyMappingRegistry = Java.loadClass(
  "dev.architectury.registry.client.keymappings.KeyMappingRegistry"
);
 
global.spellcardKey = new $KeyMapping(
  "key.kubejs.spellcard",
  $GLFWkey.GLFW_KEY_K,
  "key.keybinding.spellcard"
);
global.bombSpellcardKey = new $KeyMapping(
  "key.kubejs.bomb_spellcard",
  $GLFWkey.GLFW_KEY_J,
  "key.keybinding.spellcard"
);
global.boosterKey = new $KeyMapping(
  "key.kubejs.booster",
  $GLFWkey.GLFW_KEY_K,
  "key.keybinding.booster"
);

ClientEvents.init(() => {
  $KeyMappingRegistry.register(global.spellcardKey);
  $KeyMappingRegistry.register(global.bombSpellcardKey);
  $KeyMappingRegistry.register(global.boosterKey);
});
