// requires: creaturechat
;(function () {
    var UUID = Java.loadClass('java.util.UUID')
    // Project old saves without mutating NBT inside a promotion evaluator.
    global.restLegacyRelationshipMood = function (old) {
        var mood = Number(old.mood) || 0
        if (old.guard != null || old.openness != null)
            mood -= (old.guard == null ? 50 : Number(old.guard)) - 50
        return mood
    }
    function register(id,label,qualifies) {
        var result = CreatureChatEvents.registerPromotionAlternative('rest',id,label,function (context) {
            var ok = qualifies(global.restRelationship,String(context.npcId()),
                String(context.playerId()),Number(context.targetLevel()))
            return JSON.stringify({current:ok ? 1 : 0,required:1,satisfied:ok})
        })
        if (!result.isSuccess()) throw Error(String(result.getMessage()))
    }
    register('interaction_care','互动照料',function (book,npcId,player,level) {
        if (!CreatureChatEvents.hasPlayerExtension(npcId,player,'rest:feeding_state')) {
            var npc = book.findNpc(npcId)
            if (npc) return book.eligible(book.read(npc,player,Number(npc.level.getTime()),false),level)
        }
        var affection = CreatureChatEvents.getRelationMetric(npcId,player,'rest:affection')
        var trust = CreatureChatEvents.getRelationMetric(npcId,player,'rest:trust')
        if (affection == null || trust == null) return false
        affection = Number(affection)
        trust = Number(trust)
        return isFinite(affection) && isFinite(trust) && book.eligible({affection:affection,trust:trust},level)
    })
    register('reimu_meal','灵梦餐食',function (book,npcId,player,level) {
        var npc = book.findNpc(npcId)
        return !!npc && !!global.reimuMealLevel && global.reimuMealLevel(npc,player) >= level
    })
    global.restInteractionPromotion = function (npc,id,stats) {
        var npcId = String(npc.uuid), previous = Number(CreatureChatEvents.getFriendshipLevel(npcId,id))
        var target = Math.max(1,previous+1)
        if (target > 3 || !global.restRelationship.eligible(stats,target)) return
        var player = Utils.server.getPlayerList().getPlayer(UUID.fromString(id))
        if (player) CreatureChatEvents.applyFriendshipPolicy(player,npcId,target)
    }
    CreatureChatEvents.onFriendshipChanged(function (event) {
        if (String(event.getAuthority()) === 'ADMIN_OVERRIDE')
            global.restRelationship.administrative(String(event.getEntityId()),String(event.getPlayerId()),
                Number(event.getCurrent()),Number(event.getPrevious()))
    })
})()
