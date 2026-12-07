// requires: creaturechat
;(function () {
    var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS')
    if (KubeJS.getStartupScriptManager().firstLoad && Platform.isLoaded('youkaishomecoming')) {
        ForgeEvents.onEvent('dev.xkmc.youkaishomecoming.compat.stg.event.SpellCardEvent', function (event) {
            if (global.cchatWishesEvents) global.cchatWishesEvents.onSpellCard(event)
        })
    }

    if (!Platform.isClientEnvironment()) return
    var $KeyMapping = Java.loadClass('net.minecraft.client.KeyMapping')
    var $GLFW = Java.loadClass('org.lwjgl.glfw.GLFW')
    var $KeyMappingRegistry = Java.loadClass('dev.architectury.registry.client.keymappings.KeyMappingRegistry')

    global.cchatWishesKey = new $KeyMapping('key.cchat_wishes.open', $GLFW.GLFW_KEY_LEFT_BRACKET, 'key.categories.cchat_wishes')

    // Queue before Forge posts RegisterKeyMappingsEvent.
    $KeyMappingRegistry.register(global.cchatWishesKey)
})()
