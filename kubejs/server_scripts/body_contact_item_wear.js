;(function () {
    var Transitions = Java.loadClass('com.shiroha.mmdskin.api.BodyMorphTransitionApi')
    var Point = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi$Point')
    var Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3')
    var UUID = Java.loadClass('java.util.UUID')
    var channel = 'rest:body_part_item_use'
    var clicks = Object.create(null)

    function validPoint(p) {
        return Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)
    }

    NetworkEvents.dataReceived(channel, function (event) {
        var raw = String(event.data.getString('json'))
        if (raw.length > 2048) return
        var click, target
        try {
            click = JSON.parse(raw)
            if (!click || typeof click.target !== 'string' || click.target.length !== 36) return
            target = UUID.fromString(click.target)
        } catch (invalid) { return }
        var player = event.player
        if (!player || !Number.isSafeInteger(click.session) || click.session <= 0
                || !Number.isSafeInteger(click.tick) || click.tick < 0
                || !Number.isInteger(click.slot) || click.slot < 0 || click.slot > 8
                || !Number.isInteger(click.index) || click.index < 0
                || typeof click.model !== 'string' || click.model.length > 240
                || typeof click.material !== 'string' || click.material.length > 128
                || typeof click.bone !== 'string' || click.bone.length > 128
                || click.item !== String(player.mainHandItem.id)
                || !validPoint(click.world) || click.rest != null && !validPoint(click.rest)) return

        var key = String(player.uuid)
        var previous = clicks[key]
        if (previous && (click.session < previous.session
                || click.session === previous.session && click.tick <= previous.tick)) return
        clicks[key] = {session: click.session, tick: click.tick}

        var rest = click.rest ? new Point(click.rest[0], click.rest[1], click.rest[2]) : null
        var world = new Vec3(click.world[0], click.world[1], click.world[2])
        var runUse = function () {
            return Transitions.useItem(player, target, click.model, click.slot, click.material, click.bone,
                click.index, rest, world)
        }
        var applied = typeof global.restWithClothingWearPermission === 'function'
            ? global.restWithClothingWearPermission(key, click.target, runUse)
            : runUse()
        if (applied) {
            event.player.sendData(channel, {session: click.session})
        }
    })

    PlayerEvents.loggedOut(function (event) { delete clicks[String(event.player.uuid)] })
})()
