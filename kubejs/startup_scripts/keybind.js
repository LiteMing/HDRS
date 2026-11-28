const $KeyMapping = Java.loadClass("net.minecraft.client.KeyMapping");
const $GLFWkey = Java.loadClass("org.lwjgl.glfw.GLFW");
const $KeyMappingRegistry = Java.loadClass(
  "dev.architectury.registry.client.keymappings.KeyMappingRegistry"
);
 
global.boosterKey = new $KeyMapping(
  "key.kubejs.booster",
  $GLFWkey.GLFW_KEY_K,
  "key.keybinding.booster"
);

// Queue before Forge posts RegisterKeyMappingsEvent; ClientEvents.init runs too late.
$KeyMappingRegistry.register(global.boosterKey);
