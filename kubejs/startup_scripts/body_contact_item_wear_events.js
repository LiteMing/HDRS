// requires: itemdrag
;(function () {
    var KubeJS = Java.loadClass('dev.latvian.mods.kubejs.KubeJS')
    if (!Platform.isClientEnvironment() || !KubeJS.getStartupScriptManager().firstLoad) return
    ForgeEvents.onEvent('dev.liteming.itemdrag.api.ItemDragSurfaceUseEvent', function (event) {
        if (global.restBodyPartItemUse && global.restBodyPartItemUse(event)) event.setCanceled(true)
    })
})()
