// requires: itemdrag
// Forge event registrations live for the client process; the reloadable script owns the handler.
;(function () {
    var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS')
    if (!Platform.isClientEnvironment() || !KubeJS.getStartupScriptManager().firstLoad) return
    function dispatch(method, event) {
        var tool = global.restFeedingClient
        if (!tool || tool.failed) return
        try {
            if (tool[method](event) === true) event.setCanceled(true)
        } catch (error) {
            tool.fail(method, error)
        }
    }
    ForgeEvents.onEvent('net.minecraftforge.client.event.ScreenEvent$MouseButtonPressed$Pre', e => dispatch('press', e))
    ForgeEvents.onEvent('dev.liteming.itemdrag.api.ItemDragGuideEvent', e => dispatch('guide', e))
    ForgeEvents.onEvent('dev.liteming.itemdrag.api.ItemDragEvent', e => dispatch('contact', e))
    ForgeEvents.onEvent('dev.liteming.itemdrag.api.ItemDragSurfaceUseEvent', e => dispatch('use', e))
    ForgeEvents.onEvent('net.minecraftforge.client.event.ScreenEvent$Render$Post', e => dispatch('draw', e))
    ForgeEvents.onEvent('net.minecraftforge.client.event.RenderLevelStageEvent', e => dispatch('world', e))
})()
