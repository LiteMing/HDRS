// requires: mmdskin
// SPDX-License-Identifier: AGPL-3.0-or-later
;(function () {
    'use strict'

    var Api = null
    var warned = false
    try { Api = Java.loadClass('com.shiroha.mmdskin.api.ModelSemanticsApi') }
    catch (error) {
        if (!warned) { console.warn('[ModelSemantics] ModelSemanticsApi unavailable. Upgrade MmdSkin to 0.9.23 or newer.'); warned = true }
        return
    }
    var ArrayList = Java.loadClass('java.util.ArrayList')
    var enabled = true
    var autoAnnotateOnLoad = false
    var pending = Object.create(null)
    var seen = Object.create(null)
    var ticks = 0
    var channel = 'rest:model_semantics_'

    function send(summary, force, reason) {
        if (!Client.player) return
        Client.player.sendData(channel + 'req', {json: JSON.stringify({summary: summary, force: force === true, reason: reason})})
    }

    function queue(modelId, force, reason) {
        modelId = String(modelId || '')
        if (!modelId || pending[modelId] || !enabled) return false
        try {
            if (!Api.requestSummary(modelId)) return false
            pending[modelId] = {force: force === true, reason: reason, due: ticks}
            seen[modelId] = true
            return true
        } catch (error) { console.warn('[ModelSemantics] Could not request model summary: ' + error); return false }
    }

    NetworkEvents.dataReceived(channel + 'config', function (event) {
        enabled = event.data.getBoolean('enabled')
        autoAnnotateOnLoad = event.data.getBoolean('autoAnnotateOnLoad')
    })

    NetworkEvents.dataReceived(channel + 'pull', function (event) {
        var modelId = String(event.data.getString('modelId') || '')
        var force = event.data.getBoolean('force')
        queue(modelId, force, 'manual')
    })

    NetworkEvents.dataReceived(channel + 'res', function (event) {
        var hash = String(event.data.getString('pmxSha256') || '')
        var modelId = String(event.data.getString('modelId') || '')
        var json = String(event.data.getString('json') || '')
        if (!/^[0-9a-f]{64}$/i.test(hash) || !modelId || !json) return
        try { Api.saveJson(hash, modelId, json) }
        catch (error) { console.error('[ModelSemantics] Could not save model annotation: ' + error) }
    })

    NetworkEvents.dataReceived(channel + 'clear', function (event) {
        var hash = String(event.data.getString('pmxSha256') || '')
        if (/^[0-9a-f]{64}$/i.test(hash)) {
            try { Api.clearCached(hash) } catch (error) { console.warn('[ModelSemantics] Could not clear model annotation: ' + error) }
        }
    })

    ClientEvents.tick(function () {
        ticks++
        if (ticks % 5 === 0) Object.keys(pending).forEach(function (modelId) {
            var job = pending[modelId], result
            try { result = String(Api.pollSummary(modelId)) } catch (error) { result = 'ERROR:' + error }
            if (result.indexOf('ERROR:') === 0) { delete pending[modelId]; return }
            if (result && result.charAt(0) === '{') { delete pending[modelId]; send(result, job.force, job.reason) }
        })
        if (!enabled || !autoAnnotateOnLoad || ticks % 40 !== 0 || Object.keys(pending).length) return
        try {
            var models = new ArrayList(Api.listLoadedModelIds())
            for (var i = 0; i < models.size(); i++) {
                var modelId = String(models.get(i))
                if (seen[modelId] || Api.hasCached(modelId)) { seen[modelId] = true; continue }
                if (queue(modelId, false, 'auto')) break
            }
        } catch (error) { console.warn('[ModelSemantics] Could not scan loaded model ids: ' + error) }
    })
})()
