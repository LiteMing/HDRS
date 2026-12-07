// requires: itemdrag
;(function () {
    var Drag = Java.loadClass('dev.liteming.itemdrag.client.DragClient')
    var Minecraft = Java.loadClass('net.minecraft.client.Minecraft')
    var items = (JsonIO.read('kubejs/config/body_morph_item_drag.json') || {}).items || []
    var channel = 'rest:body_part_item_use'
    var mc = Minecraft.getInstance()

    function coords(point) {
        return point ? [point.x(), point.y(), point.z()] : null
    }

    global.restBodyPartItemUse = function (event) {
        var item = String(event.getStack().id)
        if (!mc.player || items.indexOf(item) < 0) return false
        var hit = event.getSurface()
        mc.player.sendData(channel, {json: JSON.stringify({
            session: Number(event.getSession()), tick: Number(event.getTick()), slot: Number(event.getSlot()),
            item: item, target: String(hit.entityId()), model: String(hit.modelId()),
            material: String(hit.materialName() || ''), bone: String(hit.boneName() || ''), index: Number(hit.material()),
            rest: coords(hit.restPosition()), world: coords(hit.worldPosition())
        })})
        return true
    }

    NetworkEvents.dataReceived(channel, function (event) {
        var session = Number(event.data.getLong('session'))
        mc.execute(function () { Drag.finishSession(session) })
    })
})()
