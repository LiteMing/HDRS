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
    // Morph names of the loaded model (client only): the summary drops "other"-panel morphs, where garment
    // hide/stage morphs live, first when it is over its byte budget.
    var DigitalHuman = null
    try { DigitalHuman = Java.loadClass('com.shiroha.mmdskin.api.DigitalHumanApi') } catch (missing) {}
    var enabled = true
    var autoAnnotateOnLoad = false
    var pending = Object.create(null)
    var seen = Object.create(null)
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

    NetworkEvents.dataReceived(channel + 'res', function (event) {
        var hash = String(event.data.getString('pmxSha256') || '')
        var modelId = String(event.data.getString('modelId') || '')
        var json = String(event.data.getString('json') || '')
        if (!/^[0-9a-f]{64}$/i.test(hash) || !modelId || !json) return
        try {
            if (!Api.saveJson(hash, modelId, json)) log('warn', '[ModelSemantics] MmdSkin rejected the annotation of ' + modelId)
        } catch (error) { log('error', '[ModelSemantics] Could not save model annotation: ' + error) }
    })

    NetworkEvents.dataReceived(channel + 'clear', function (event) {
        var hash = String(event.data.getString('pmxSha256') || '')
        if (/^[0-9a-f]{64}$/i.test(hash)) {
            try { Api.clearCached(hash) } catch (error) { log('warn', '[ModelSemantics] Could not clear model annotation: ' + error) }
        }
    })

    ClientEvents.tick(function () {
        ticks++
        if (ticks % 5 === 0) Object.keys(pending).forEach(function (modelId) {
            var job = pending[modelId], result
            try { result = String(Api.pollSummary(modelId)) } catch (error) { result = 'ERROR:' + error }
            if (result.indexOf('ERROR:') === 0) { delete pending[modelId]; log('warn', '[ModelSemantics] Summary failed for ' + modelId + ': ' + result); return }
            if (result && result.charAt(0) === '{') { delete pending[modelId]; send(result, job) }
        })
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
