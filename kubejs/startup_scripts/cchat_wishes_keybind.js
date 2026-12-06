// requires: creaturechat
;(function () {
    var $KeyMapping = Java.loadClass('net.minecraft.client.KeyMapping')
    var $GLFW = Java.loadClass('org.lwjgl.glfw.GLFW')
    var $KeyMappingRegistry = Java.loadClass('dev.architectury.registry.client.keymappings.KeyMappingRegistry')

    global.cchatWishesKey = new $KeyMapping('key.cchat_wishes.open', $GLFW.GLFW_KEY_LEFT_BRACKET, 'key.categories.cchat_wishes')

    // Queue before Forge posts RegisterKeyMappingsEvent.
    $KeyMappingRegistry.register(global.cchatWishesKey)
})()
