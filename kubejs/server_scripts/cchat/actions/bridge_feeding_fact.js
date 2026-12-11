// requires: creaturechat
// Receives settled gestures from the server feeding script.
;(function () {
    var producer = 'bridge:apple_feeding'
    var authority = 'P1_LOCAL_ENHANCED'
    var windowTicks = 400
    var graceTicks = 40
    var relationshipThreshold = 3
    var withdrawalFactor = 2
    var itemUseFactor = 20
    var pairs = Object.create(null)
    var retired = false
    var registration = CreatureChatEvents.registerPerceptionProducer(producer, authority, 300000)
    if (!registration.isSuccess()) throw Error(producer + ' registration failed: ' + registration.getMessage())

    var actions = {
        ITEM_CONTACT: '用{food}碰到了你',
        ITEM_TAP: '用{food}快速敲了一下你的{region}',
        MASSAGE_ROLL: '用{food}在你的{region}缓缓滚压了一遍',
        SPONGE_CLEAN: '用{food}擦净了你身上的脏污',
        WOUND_BANDAGED: '为你包扎了{region}的伤口',
        WOUND_COOLED: '为你冷敷了{region}伤处',
        BLOOD_CLEANED: '擦拭了你{region}处的血污',
        WOUND_SALVED: '为你{region}的伤处涂了药膏',
        WOUND_MISCARE: '处理你{region}的伤时手法不太对，弄得有点疼',
        CLOTHES_MENDED: '用裁缝针线帮你缝补好了{region}',
        SEWING_PRICK: '在缝补{region}时不小心用针尖碰了一下你的皮肤',
        APPROACHED: '把{food}移到了你脸旁',
        LIP_CONTACT: '把{food}递到了你嘴边',
        PERIPHERAL_HOVER: '让{food}在你嘴旁停了一会儿',
        WITHDRAWN: '在你吃完前把{food}收了回去',
        PERIPHERAL_RUB: '让{food}贴着你嘴旁的脸部停留，然后移开了',
        DEEP_LINGER: '让{food}在你唇边停留了一会儿',
        CONTACT_ENDED: '结束了这次嘴边接触',
        COMPLETED: '喂你吃完了{food}'
    }

    function clearStreak(state) {
        state.withdrawals = 0
        state.lastWithdrawalTick = null
        state.pending = null
        state.relationshipSettled = false
        state.relationshipTicks = []
        state.withdrawalAttitude = ''
    }

    function withdrawalSummary(count) {
        return '这轮已递来食物 ' + count + ' 次，每次都在你吃完前收回'
    }

    function writeFact(state, event, kind, subject, description) {
        // One player-scoped timeline replaces itself. Keep action order and compress repeated labels.
        var history = state.history
        var text = subject + description
        if (!event.refreshPath && kind !== 'WITHDRAWN' && kind !== 'REPEATED_WITHDRAWAL') {
            if (history.length && history[history.length - 1].text === text) history[history.length - 1].count++
            else history.push({text: text, count: 1})
        }
        if (history.length > 4) history.shift()
        var summary = history.map(function (step) {
            return step.text + (step.count > 1 ? '（' + step.count + '次）' : '')
        }).join('；') + '。'
        while (summary.length > 256 && history.length > 1) {
            history.shift()
            summary = summary.substring(summary.indexOf('；') + 1)
        }
        if (state.withdrawals) {
            var streak = state.subject + withdrawalSummary(state.withdrawals)
            if (state.withdrawalAttitude) streak += '。' + state.withdrawalAttitude
            summary = streak + '。' + (history.length ? summary : '')
            summary = summary.slice(0,256)
        }
        var payload = {latest:kind, item:String(event.item), count:Number(event.count), gameTick:Number(event.gameTick)}
        if (state.withdrawals) payload.withdrawnCount = state.withdrawals
        else if (kind === 'COMPLETED' && event.withdrawnCount) payload.withdrawnCount = event.withdrawnCount
        if (kind === 'COMPLETED') payload.withdrew = !!event.withdrew
        if (event.region) payload.region = String(event.region)
        else if (event.trajectory) {
            payload.model = event.model
            payload.trajectory = event.trajectory
            payload.drag = String(event.drag)
            var first = event.trajectory[0], last = event.trajectory[event.trajectory.length-1]
            payload.pmx_from = first.pmx_path[0]
            payload.pmx_to = last.pmx_path[last.pmx_path.length-1]
        }
        if (kind === 'CLOTHES_MENDED') {
            payload.part = event.part
            payload.milestone = event.milestone
            payload.restoredAll = event.restoredAll === true
        }
        var result = CreatureChatEvents.emitPerceptionFixture(state.npc, JSON.stringify({
            fixtureId: producer + '/recent', producer: producer, observerNpcId: state.npc, playerId: state.player,
            subject: state.recognized ? {type:'entity',id:state.player} : {type:'region',id:'npc-local'}, observedAt: Date.now(), authority: authority,
            dimension: state.dimension, confidence: 1, summary: summary,
            payload: payload
        }))
        if (!result.isSuccess()) throw Error(producer + ' fact failed: ' + result.getMessage())
    }

    function record(actor,name,text,factor,floor) {
        if (!actor) return false
        return name ? actor.record('itemUse',text,factor,floor) : actor.recordAnonymous('itemUse',text,factor,floor)
    }

    function urgeScale(policy) {
        return policy && typeof policy.urgeScale === 'number' && isFinite(policy.urgeScale)
            ? Math.max(0,Math.min(1,policy.urgeScale)) : 1
    }

    function receive(event) {
        if (retired) return
        var outcome = String(event.outcome)
        if (!Object.prototype.hasOwnProperty.call(actions, outcome)) return
        var npc = String(event.npc), player = String(event.player)
        if (npc === player) return
        var key = npc + '/' + player, dimension = String(event.dimension)
        var tick = Number(Utils.server.tickCount), drag = String(event.drag)
        var state = pairs[key]
        if (!state || tick < state.last || tick - state.last > windowTicks || state.dimension !== dimension) {
            state = {npc: npc, player: player, dimension: dimension, history: [], receipts: [], drag: null}
            clearStreak(state)
            pairs[key] = state
        }
        if (state.lastWithdrawalTick != null && tick - state.lastWithdrawalTick > windowTicks) clearStreak(state)
        if (event.refreshPath) {
            if (state.drag === drag && (state.history.length || state.withdrawals)) writeFact(state, event, outcome, '', '')
            return
        }
        var receipt = String(event.receipt)
        if (state.receipts.indexOf(receipt) >= 0) return
        state.receipts.push(receipt)
        if (state.receipts.length > 32) state.receipts.shift()
        state.last = tick
        if (state.drag !== drag) {
            state.drag = drag
            state.ate = false
        }
        if (state.ate && (outcome === 'DEEP_LINGER' || outcome === 'WITHDRAWN')) return
        var actor = CreatureChatEvents.beginPlayerObservation(npc, player)
        var policy = global.cchatPmxTouchPolicy && global.cchatPmxTouchPolicy(npc,player)
        var visible = !global.cchatPmxTouchPolicy || (policy && policy.identifyPlayer)
        var name = (visible || event.deferredFrom) && actor ? String(actor.recognizedName() || '') : ''
        var book = global.restRelationship
        var target = name && book && book.findNpc(npc)
        var stats = target && book.read(target,player,Number(target.level.getTime()),true)
        if (stats && stats.recentReceipts.indexOf(receipt) >= 0) return
        var entry = {npc:npc,player:player,recognizedName:name,receipt:receipt,outcome:outcome,
            gameTick:Number(event.gameTick),item:String(event.item),consumed:event.consumed === true,
            region:event.region,stop:outcome === 'ITEM_TAP'}
        if (event.deferredFrom && !entry.recognizedName) entry.recognizedName = '有位玩家'
        // Care replayed when she comes round (lucidity defer) counts for less when she only half remembers it.
        if (typeof event.scale === 'number' && isFinite(event.scale)) entry.scale = Math.max(0, Math.min(1, event.scale))
        if (event.wishReported === true) entry.wishReported = true
        if (outcome === 'WOUND_MISCARE' && typeof event.penalty === 'number' && isFinite(event.penalty)) entry.penalty = event.penalty
        if (state.recognized !== !!name) clearStreak(state)
        var subject = state.subject = name || '有位玩家'
        if (state.recognized !== !!name) state.history = []
        state.recognized = !!name
        if (outcome === 'COMPLETED') {
            if (state.ate) return
            event.withdrawnCount = state.withdrawals
            entry.withdrew = event.withdrawnCount > 0
            event.withdrew = entry.withdrew
            entry.outcome = 'FEED_COMPLETED'
            clearStreak(state)
            state.ate = true
            record(actor,name,'喂你吃完了' + String(event.itemName || event.item) + '。', itemUseFactor, 0)
        } else if (outcome === 'WITHDRAWN') {
            state.lastWithdrawalTick = tick
            state.withdrawals++
            var wishTarget = target || (book && book.findNpc(npc))
            if (wishTarget && global.cchatWishes && typeof global.cchatWishes.reportAction === 'function')
                global.cchatWishes.reportAction(player, wishTarget, 'FEED_WITHDRAWAL', {count: state.withdrawals})
            // The ledger still needs three events within one window, plus its original grace.
            if (name && !state.relationshipSettled && !state.pending) {
                var history = state.relationshipTicks
                history.push(tick)
                if (history.length > relationshipThreshold) history.shift()
                if (history.length === relationshipThreshold && tick - history[0] <= windowTicks) {
                    entry.outcome = 'REPEATED_WITHDRAWAL'
                    entry.receptive = !!stats && book.receptive(stats)
                    state.pending = {due:tick+graceTicks,event:event,entry:entry}
                }
            }
        }
        var food = String(event.itemName || event.item)
        var description = actions[outcome]
        description = description.replace('{region}',String(event.region || '')).split('{food}').join(food)
        if (outcome === 'COMPLETED' && event.withdrawnCount)
            description += '，此前有 ' + event.withdrawnCount + ' 次投喂中断'
        if (outcome === 'ITEM_CONTACT' && event.trajectory) {
            var parts = event.trajectory.map(function (s) { return s.name || ('材质 ' + s.material) })
            description += '（' + parts.join(' → ') + '）'
        }
        if (actor && (outcome === 'ITEM_CONTACT' || outcome === 'ITEM_TAP' || outcome === 'MASSAGE_ROLL')) {
            if (global.restBeatenItemContact) global.restBeatenItemContact(npc,player,event.region)
            var factor = outcome === 'ITEM_TAP' ? 3 : outcome === 'MASSAGE_ROLL' ? 1.5 : .6
            factor *= urgeScale(policy)
            var sponge = outcome === 'ITEM_CONTACT' && (entry.item === 'minecraft:sponge' || entry.item === 'minecraft:wet_sponge')
            var window = sponge && global.restSpongeSpeechWindow && global.restSpongeSpeechWindow(npc,player)
            var recorded = record(actor,name,description + '。',factor,0)
            if (recorded && window && window.accepts()) window.recorded()
        }
        if (actor && !event.deferredFrom && (outcome === 'WOUND_BANDAGED' || outcome === 'WOUND_COOLED' ||
                outcome === 'BLOOD_CLEANED' || outcome === 'WOUND_SALVED' || outcome === 'WOUND_MISCARE'))
            record(actor,name,description + '。',.6,0)
        if (outcome === 'WITHDRAWN') state.lastWithdrawal = drag + '/' + tick
        var sameRelease = outcome === 'PERIPHERAL_RUB' && state.lastWithdrawal === drag + '/' + tick
        if (book && !sameRelease && outcome !== 'WITHDRAWN') {
            var response = book.settle(entry)
            if (response) description += '。' + response
        }
        if (!event.deferredFrom) writeFact(state, event, outcome, subject, description)
        if (outcome === 'WITHDRAWN') {
            var multiplier = withdrawalFactor * state.withdrawals * urgeScale(policy)
            record(actor,name,withdrawalSummary(state.withdrawals)+'。',multiplier,1)
        }
    }

    ServerEvents.tick(function (event) {
        if (retired) return
        var tick = Number(event.server.tickCount)
        if (tick % 5 !== 0) return
        Object.keys(pairs).forEach(function (key) {
            var state = pairs[key]
            if (tick < state.last || tick - state.last > windowTicks) { delete pairs[key]; return }
            if (state.lastWithdrawalTick != null && tick - state.lastWithdrawalTick > windowTicks) clearStreak(state)
            if (!state.pending || tick < state.pending.due) return
            var pending = state.pending
            state.pending = null
            state.relationshipSettled = true
            var book = global.restRelationship
            if (!book) return
            var npc = book.findNpc(state.npc)
            if (npc) pending.entry.gameTick = Number(npc.level.getTime())
            state.withdrawalAttitude = book.settle(pending.entry)
            if (state.withdrawalAttitude)
                writeFact(state,pending.event,'REPEATED_WITHDRAWAL',state.subject,'')
        })
    })
    global.bridgeFeedingFact = receive
    CreatureChatEvents.onScriptUnload(function () {
        retired = true
        if (global.bridgeFeedingFact === receive) global.bridgeFeedingFact = null
        pairs = Object.create(null)
    })
})()
