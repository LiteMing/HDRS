// requires: mmdskin
// SPDX-License-Identifier: AGPL-3.0-or-later
;(function () {
    'use strict'

    // ApricityUI can replace the console with one lacking info/warn; a log line must never throw.
    function log(level, message) {
        try {
            var c = console
            if (c && typeof c[level] === 'function') c[level](message)
            else if (c && typeof c.log === 'function') c.log(message)
        } catch (ignored) {}
    }
    var Api = null
    try { Api = Java.loadClass('com.shiroha.mmdskin.api.ModelSemanticsApi') }
    catch (error) {
        log('warn', '[ModelSemantics] ModelSemanticsApi unavailable. Upgrade MmdSkin to 0.9.23 or newer.')
        return
    }
    var ArrayList = Java.loadClass('java.util.ArrayList')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    // In game: progress on the action bar, a batch's outcome and failures in chat.
    function show(text, actionBar) {
        try { if (Client.player) Client.player.displayClientMessage(Component.literal(String(text)), actionBar === true) } catch (ignored) {}
    }
    // Morph names of the loaded model (client only): the summary drops "other"-panel morphs, where garment
    // hide/stage morphs live, first when it is over its byte budget.
    var DigitalHuman = null
    try { DigitalHuman = Java.loadClass('com.shiroha.mmdskin.api.DigitalHumanApi') } catch (missing) {}
    var enabled = true
    var autoAnnotateOnLoad = false
    var pending = Object.create(null)
    var seen = Object.create(null)
    var batch = null
    var ticks = 0
    var channel = 'rest:model_semantics_'

    function morphNamesOf(entityId) {
        if (!DigitalHuman || !(entityId >= 0) || !Client.level) return null
        try {
            var entity = Client.level.getEntity(entityId)
            if (!entity) return null
            var names = DigitalHuman.getAvailableMorphNames(entity), out = [], bytes = 0
            for (var i = 0; names && i < names.length && out.length < 512; i++) {
                var name = String(names[i])
                if (!name || name.length > 80 || out.indexOf(name) >= 0) continue
                bytes += name.length * 3 + 3
                if (bytes > 6000) break
                out.push(name)
            }
            return out.length ? out : null
        } catch (error) { log('warn', '[ModelSemantics] Could not read morph names: ' + error); return null }
    }

    function send(summary, job) {
        if (!Client.player) return
        var request = {summary: summary, force: job.force === true, reason: job.reason}
        if (job.morphNames) request.morphNames = job.morphNames
        Client.player.sendData(channel + 'req', {json: JSON.stringify(request)})
    }

    function completeMorphNames(modelId, fallback) {
        if (typeof Api.getMorphNamesJson !== 'function') return fallback
        try {
            var names = JSON.parse(String(Api.getMorphNamesJson(modelId) || '[]')), out = [], bytes = 0
            if (!Array.isArray(names)) return fallback
            for (var i = 0; i < names.length && out.length < 512; i++) {
                var name = String(names[i] || '')
                if (!name || name.length > 80 || out.indexOf(name) >= 0) continue
                bytes += name.length * 3 + 3
                if (bytes > 6000) break
                out.push(name)
            }
            return out.length ? out : fallback
        } catch (error) { log('warn', '[ModelSemantics] Could not read complete PMX morph names: ' + error); return fallback }
    }

    function batchSkipReasons() {
        try {
            var config = JSON.parse(String(JsonIO.readString('kubejs/config/model_semantics_skips.json') || '{}'))
            return config && config.models && typeof config.models === 'object' ? config.models : {}
        } catch (error) { log('warn', '[ModelSemantics] Could not read model skip list: ' + error); return {} }
    }

    function queue(modelId, force, reason, entityId) {
        modelId = String(modelId || '')
        if (!modelId || pending[modelId] || !enabled) return false
        try {
            if (!Api.requestSummary(modelId)) return false
            pending[modelId] = {force: force === true, reason: reason, due: ticks, morphNames: morphNamesOf(entityId)}
            seen[modelId] = true
            return true
        } catch (error) { log('warn', '[ModelSemantics] Could not request model summary: ' + error); return false }
    }
    function nextBatch() {
        if (!batch || batch.current) return
        while (batch.index < batch.models.length) {
            var modelId = batch.models[batch.index++]
            if (!/^(?:@pmx_[0-9a-f]{64}|[^/\\]{1,128})$/i.test(modelId)) { batch.skipped++; continue }
            batch.current = modelId
            batch.deadline = ticks + 12000
            if (queue(modelId, batch.force, 'manual', -1)) {
                show('[模型语义] ' + batch.index + '/' + batch.models.length + ' 标注中：' + modelId, true)
                return
            }
            batch.current = null
            batch.skipped++
            batch.failures.push(modelId + '（读不到模型摘要）')
        }
        log('log', '[ModelSemantics] Batch complete: ' + batch.completed + ' annotated or cached, ' + batch.skipped + ' skipped')
        show('[模型语义] 批量标注完成：成功或已缓存 ' + batch.completed + ' 个，跳过或失败 ' + batch.skipped + ' 个' +
            (batch.props ? '（其中道具 PMX ' + batch.props + ' 个，不标注）' : '') +
            (batch.failures.length ? '。失败：' + batch.failures.slice(0, 6).join('；') + (batch.failures.length > 6 ? ' 等 ' + batch.failures.length + ' 个（见日志）' : '') : ''), false)
        if (batch.failures.length) log('warn', '[ModelSemantics] Batch failures: ' + batch.failures.join('; '))
        batch = null
    }

    NetworkEvents.dataReceived(channel + 'config', function (event) {
        enabled = event.data.getBoolean('enabled')
        autoAnnotateOnLoad = event.data.getBoolean('autoAnnotateOnLoad')
    })

    NetworkEvents.dataReceived(channel + 'pull', function (event) {
        var modelId = String(event.data.getString('modelId') || '')
        var force = event.data.getBoolean('force')
        var entityId = typeof event.data.getInt === 'function' && event.data.contains && event.data.contains('entityId')
            ? Number(event.data.getInt('entityId')) : -1
        queue(modelId, force, 'manual', entityId)
    })

    NetworkEvents.dataReceived(channel + 'batch', function (event) {
        if (!enabled) return
        var models = []
        try { models = JSON.parse(String(event.data.getString('models') || '[]')) } catch (invalid) {}
        if (!Array.isArray(models) || models.length > 256 || !models.every(function (id) { return typeof id === 'string' })) return
        var skip = batchSkipReasons(), selected = [], skipped = 0
        models.forEach(function (modelId) {
            if (Object.prototype.hasOwnProperty.call(skip, modelId)) skipped++
            else selected.push(modelId)
        })
        batch = {models: selected, index: 0, force: event.data.getBoolean('force'), current: null,
            deadline: 0, completed: 0, skipped: skipped, props: 0, hashes: Object.create(null), failures: []}
        show('[模型语义] 开始批量标注 ' + selected.length + ' 个模型' + (skipped ? '（跳过名单 ' + skipped + ' 个）' : '') +
            '，每个约需几十秒，进度显示在物品栏上方', false)
        nextBatch()
    })

    // The server could not annotate a model (no LLM, budget, timeout, invalid answer): the batch moves on.
    NetworkEvents.dataReceived(channel + 'fail', function (event) {
        var modelId = String(event.data.getString('modelId') || ''), reason = String(event.data.getString('reason') || '')
        log('warn', '[ModelSemantics] ' + modelId + ' not annotated: ' + reason)
        if (batch && batch.current === modelId) {
            batch.failures.push(modelId + '（' + reason + '）')
            batch.current = null
            batch.skipped++
            nextBatch()
        } else show('[模型语义] ' + modelId + ' 未能标注：' + reason, false)
    })

    NetworkEvents.dataReceived(channel + 'res', function (event) {
        var hash = String(event.data.getString('pmxSha256') || '')
        var modelId = String(event.data.getString('modelId') || '')
        var json = String(event.data.getString('json') || '')
        if (!/^[0-9a-f]{64}$/i.test(hash) || !modelId || !json) return
        try {
            if (!Api.saveJson(hash, modelId, json)) log('warn', '[ModelSemantics] MmdSkin rejected the annotation of ' + modelId)
        } catch (error) { log('error', '[ModelSemantics] Could not save model annotation: ' + error) }
        if (batch && batch.current === modelId) {
            batch.completed++
            batch.current = null
            nextBatch()
        } else show('[模型语义] 已标注 ' + modelId, false)
    })

    NetworkEvents.dataReceived(channel + 'clear', function (event) {
        var hash = String(event.data.getString('pmxSha256') || '')
        if (/^[0-9a-f]{64}$/i.test(hash)) {
            try { Api.clearCached(hash) } catch (error) { log('warn', '[ModelSemantics] Could not clear model annotation: ' + error) }
        }
    })

    ClientEvents.tick(function () {
        // A paused single-player game stops the server: the batch's deadline waits too.
        try { if (Client.isPaused && Client.isPaused()) return } catch (ignored) {}
        ticks++
        if (ticks % 5 === 0) Object.keys(pending).forEach(function (modelId) {
            var job = pending[modelId], result
            try { result = String(Api.pollSummary(modelId)) } catch (error) { result = 'ERROR:' + error }
            if (result.indexOf('ERROR:') === 0) {
                delete pending[modelId]
                log('warn', '[ModelSemantics] Summary failed for ' + modelId + ': ' + result)
                if (batch && batch.current === modelId) { batch.failures.push(modelId + '（摘要失败）'); batch.current = null; batch.skipped++; nextBatch() }
                else show('[模型语义] ' + modelId + ' 摘要失败：' + result.slice(6, 160), false)
                return
            }
            if (result && result.charAt(0) === '{') {
                delete pending[modelId]
                if (batch && batch.current === modelId) {
                    var digest = '', parsed = null
                    try { parsed = JSON.parse(result); digest = String(parsed.pmxSha256 || '') } catch (invalid) {}
                    // A prop (weapon, knife, broom, Fumo): no humanoid bones, nothing to annotate for damage or
                    // clothing. Skipped before it costs an LLM call.
                    var bones = parsed && parsed.humanoidBones
                    if (parsed && (!bones || typeof bones !== 'object' || !Object.keys(bones).length)) {
                        batch.props++
                        batch.current = null
                        batch.skipped++
                        nextBatch()
                        return
                    }
                    if (/^[0-9a-f]{64}$/i.test(digest)) {
                        job.force = job.force === true && !batch.hashes[digest]
                        batch.hashes[digest] = true
                    }
                }
                job.morphNames = completeMorphNames(modelId, job.morphNames)
                send(result, job)
            }
        })
        if (batch && batch.current && ticks >= batch.deadline) {
            delete pending[batch.current]
            log('warn', '[ModelSemantics] Batch timed out: ' + batch.current)
            batch.failures.push(batch.current + '（超时）')
            batch.current = null
            batch.skipped++
            nextBatch()
        }
        if (!enabled || !autoAnnotateOnLoad || ticks % 40 !== 0 || Object.keys(pending).length) return
        try {
            var models = new ArrayList(Api.listLoadedModelIds())
            for (var i = 0; i < models.size(); i++) {
                var modelId = String(models.get(i))
                if (seen[modelId] || Api.hasCached(modelId)) { seen[modelId] = true; continue }
                if (queue(modelId, false, 'auto', -1)) break
            }
        } catch (error) { log('warn', '[ModelSemantics] Could not scan loaded model ids: ' + error) }
    })
})()
