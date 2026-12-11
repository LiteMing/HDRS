// requires: creaturechat
;(function () {
    var buttonId = 'rest:relation_details'
    var textureRoot = 'rest:textures/gui/relations/'
    var version = String(Platform.getInfo('creaturechat').getVersion())
    var developmentBuild = /^1\.4\.0-dev\+(\d+)(?:\+|$)/.exec(version)
    var numericSlots = !developmentBuild || Number(developmentBuild[1]) >= 27
    var ringSlots = !developmentBuild || Number(developmentBuild[1]) >= 28

    function fill(value) {
        if (value <= 0) return 0
        if (value >= 100) return 4
        return Math.max(1, Math.min(3, Math.round(value / 25)))
    }

    // Situational values (body_contact_lucidity.js restLucidityDisplay): shown after the three relation slots only
    // while they apply, and gone again afterwards. They are not relation metrics and never enter the ledger.
    var UUID = null
    function situation(npcId, playerId) {
        var display = typeof global !== 'undefined' && global.restLucidityDisplay
        if (typeof display !== 'function') return null
        try {
            UUID = UUID || Java.loadClass('java.util.UUID')
            var player = Utils.server.getPlayerList().getPlayer(UUID.fromString(String(playerId)))
            var npc = player && player.level.getEntity(UUID.fromString(String(npcId)))
            return npc ? display(npc, player) : null
        } catch (error) { return null }
    }

    var display = CreatureChatEvents.registerRelationDisplayProvider('rest', 'relations', 0, function (npc, player) {
        var metrics = JSON.parse(String(CreatureChatEvents.getRelationMetricsJson(npc, player)))
        var affection = Number(metrics['rest:affection'] || 0)
        var trust = Number(metrics['rest:trust'] || 0)
        var mood = Number(metrics['rest:mood'] || 0)
        var face = mood > 0 ? 'relaxed' : mood < 0 ? 'wary' : 'neutral'
        var projection = {
            mode: 'CUSTOM_SLOTS',
            slots: [
                textureRoot + 'affection_' + (ringSlots ? 4 : fill(affection)) + '.png',
                textureRoot + 'trust_' + (ringSlots ? 4 : fill(trust)) + '.png',
                textureRoot + 'mood_' + face + '.png'
            ],
            tags: ['rest:friendship/' + CreatureChatEvents.getFriendshipLevel(npc, player)]
        }
        if (ringSlots) {
            projection.slotRings = [
                {progress:affection / 100, rgb:0xF58D9E},
                {progress:trust / 100, rgb:0x7DCAFC},
                {progress:mood < 0 ? -mood / 50 : mood / 100, rgb:mood < 0 ? 0xF68F70 : 0xF7D582}
            ]
        }
        if (numericSlots) projection.slotMetrics = ['rest:affection', 'rest:trust', 'rest:mood']
        var extra = situation(npc, player)
        if (extra) {
            if (extra.drunkLevel > 0) {
                projection.slots.push(textureRoot + 'drunk_' + Math.max(1, Math.min(5, extra.drunkLevel)) + '.png')
                if (ringSlots) projection.slotRings.push({progress:extra.drunkLevel / 5, rgb:0xE8A25A})
                if (numericSlots) projection.slotMetrics.push('')
            }
            projection.slots.push(textureRoot + 'lucid_' + extra.tier + '.png')
            if (ringSlots) projection.slotRings.push({progress:extra.value / 100, rgb:0xB39DDB})
            if (numericSlots) projection.slotMetrics.push('')
        }
        return JSON.stringify(projection)
    })
    if (!display.isSuccess()) throw Error(String(display.getMessage()))

    // The detail button opens a read-only client screen and cancels server dispatch.
    var button = CreatureChatEvents.registerCustomInteraction(buttonId, '查看关系', function () { return '' }, null)
    if (!button.isSuccess()) throw Error(String(button.getMessage()))
})()
