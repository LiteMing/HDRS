// requires: creaturechat
;(function () {
    var UUID = Java.loadClass('java.util.UUID')
    var producer = 'rest:relationship_impression'
    var uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

    function affectionText(value, friendship) {
        if (friendship < 0) return '心存反感'
        if (value >= 60) return '很有好感，觉得和对方颇为亲近'
        if (value >= 30) return '挺有好感'
        if (value >= 10) return '略有好感'
        return '没什么特别的好感'
    }

    function trustText(value) {
        if (value >= 40) return '也非常信任对方'
        if (value >= 20) return '也比较信任对方'
        if (value >= 5) return '也有几分基本信任'
        return '目前还谈不上信任对方'
    }

    function moodText(value) {
        if (value <= -25) return '你们此刻的气氛很僵，你心里还有气'
        if (value <= -8) return '你们此刻的气氛有些冷淡'
        if (value >= 40) return '你们此刻的气氛格外愉快'
        if (value >= 15) return '你们此刻的气氛很融洽'
        return ''
    }

    function observe(raw) {
        var request = JSON.parse(String(raw))
        // CChat can leave its diagnostic turn ID empty when tracing is off.
        if (!request || request.publicAudience !== false ||
                !uuid.test(request.playerId) || !uuid.test(request.npcId)) return null
        var book = global.restRelationship, bodyState = global.bodyContactState
        if (!book || typeof bodyState !== 'function') return null
        var server = Utils.server
        var player = server && server.getPlayerList().getPlayer(UUID.fromString(request.playerId))
        var npc = player && player.level.getEntity(UUID.fromString(request.npcId))
        if (!npc || player.isInvisible() || player.isSpectator()) return null
        var state = bodyState(npc,player)
        if (!state || state.sleeping !== false || state.hypnotized !== false || state.visibility !== 'seen') return null
        var actor = CreatureChatEvents.beginPlayerObservation(request.npcId,request.playerId)
        var name = actor && String(actor.recognizedName() || '').trim()
        if (!name) return null

        var stats = book.read(npc,request.playerId,Number(npc.level.getTime()),false)
        var friendship = Number(CreatureChatEvents.getFriendshipLevel(request.npcId,request.playerId))
        var mood = moodText(stats.mood)
        var summary = '你对'+name+affectionText(stats.affection,friendship)+'，'+trustText(stats.trust)
        if (mood) summary += '，'+mood
        return JSON.stringify({summary:summary+'。'})
    }

    // The current request carries the result. The private buffer copy needs only a short lifetime.
    var registered = CreatureChatEvents.registerPerceptionProducer(producer,'P2_PRIVATE_WORLD_STATE',50)
    if (!registered.isSuccess()) throw Error(producer+' registration failed: '+registered.getMessage())
    var observer = CreatureChatEvents.registerPerceptionObserver(producer,observe)
    if (!observer.isSuccess()) throw Error(producer+' observer failed: '+observer.getMessage())
})()
