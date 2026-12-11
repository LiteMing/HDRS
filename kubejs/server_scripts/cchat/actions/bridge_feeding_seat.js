// requires: mmdskin
// Manual F8 seating uses the pack's public seating actions.
;(function () {
    var presentation = Java.loadClass('com.shiroha.mmdskin.api.DigitalHumanApi')
    var owner = 'rest:feeding_seat', posed = Object.create(null)
    function release(npc) {
        presentation.releaseOwned(npc, owner)
        delete posed[String(npc.uuid)]
    }
    function toggle(npc) {
        var seat = global.creatureChatSeat
        if (!seat) return false
        if (seat.observe(npc) === 'seated') {
            if (!seat.standUp(npc)) return false
            release(npc)
            return true
        }
        if (npc.isPassenger() || !(seat.sitAtCurrent(npc,3,null) || seat.sitOnGround(npc))) return false
        if (presentation.playGestureOwned(npc, 'ride', 1, true, .18, 0, owner))
            posed[String(npc.uuid)] = npc
        return true
    }
    global.bridgeFeedingSeat = toggle
    ServerEvents.tick(function () {
        Object.keys(posed).forEach(function (id) {
            var npc = posed[id]
            if (npc.isRemoved() || !npc.isPassenger()) release(npc)
        })
    })
    CreatureChatEvents.onScriptUnload(function () {
        if (global.bridgeFeedingSeat === toggle) global.bridgeFeedingSeat = null
        Object.keys(posed).forEach(function (id) { release(posed[id]) })
    })
})()
