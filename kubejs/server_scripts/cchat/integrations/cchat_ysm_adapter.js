// priority: 95
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional OYSM integration for any bound entity. Server-owned presets and
// request lifetimes are consumed through EntityPresentationAPI.
(function () {
    var leases = {}, journalKey = 'cchat_director_ysm_requests';
    var catalogCache = {}, catalogRevision = null;
    // Optional and file-local: loading must not depend on another pack script
    // declaring an API class in KubeJS's shared scope.
    var YsmPresentation = null;
    try { YsmPresentation = Java.loadClass('rip.ysm.api.entity.EntityPresentationAPI'); } catch (missing) {}
    var PresetRegistry = null;
    try { PresetRegistry = Java.loadClass('rip.ysm.api.ExternalPresetAPI'); } catch (missingRegistry) {}
    var UUID = Java.loadClass('java.util.UUID');
    function apiAvailable() {
        return !!YsmPresentation && typeof YsmPresentation.version === 'function'
            && Number(YsmPresentation.version()) === 1;
    }
    function capabilities() {
        return { available: !!YsmPresentation, owned_requests: apiAvailable(),
            max_duration_ticks: apiAvailable() ? Number(YsmPresentation.maxDuration()) : null };
    }
    function catalog(entity) {
        var result = { available: false, model_id: '', reason: '', presets: [], owned_requests: apiAvailable(),
            max_duration_ticks: apiAvailable() ? Number(YsmPresentation.maxDuration()) : null };
        if (!entity) { result.reason = 'entity_not_bound'; return result; }
        if (!YsmPresentation) { result.reason = 'ysm_api_missing'; return result; }
        if (!YsmPresentation.supports(entity)) { result.reason = 'target_has_no_ysm_support'; return result; }
        try {
            // Cache model-scoped definitions, never an entity's past model.
            // Older APIs without an identity/revision reader remain uncached.
            var cacheKey = null;
            if (typeof YsmPresentation.model === 'function' && PresetRegistry && typeof PresetRegistry.revision === 'function') {
                var revision = String(PresetRegistry.revision());
                if (catalogRevision !== revision) { catalogCache = {}; catalogRevision = revision; }
                cacheKey = JSON.stringify([String(YsmPresentation.model(entity)), result.max_duration_ticks, result.owned_requests]);
                if (Object.prototype.hasOwnProperty.call(catalogCache, cacheKey)) return catalogCache[cacheKey];
            }
            result = JSON.parse(String(YsmPresentation.catalogJson(entity)));
            result.presets = (result.presets || []).map(function (preset) {
                return Object.assign({ name: preset.id }, preset);
            });
            result.owned_requests = apiAvailable();
            if (!result.owned_requests) result.reason = 'owned_presentation_api_missing';
            if (cacheKey !== null) catalogCache[cacheKey] = result;
        } catch (error) { result.reason = 'catalog_read_failed'; result.error = String(error.message || error); }
        return result;
    }
    function readJournal(entity) {
        var value = String(entity.persistentData.getString(journalKey) || '');
        if (!value) return [];
        var tokens = JSON.parse(value);
        if (!Array.isArray(tokens) || tokens.length > 256 || tokens.some(function (token) { return !/^cchat:[a-f0-9-]{36}$/.test(token); }))
            throw new Error('INVALID_YSM_REQUEST_JOURNAL');
        return tokens;
    }
    function writeJournal(entity, tokens) {
        if (tokens.length) entity.persistentData.putString(journalKey, JSON.stringify(tokens));
        else entity.persistentData.remove(journalKey);
    }
    function release(entity, receipt) {
        if (!receipt || !receipt.owner) return;
        delete leases[receipt.owner];
        // Entity unload does not lose the journal. The next loaded-entity sweep
        // releases its orphaned token after the runner has relinquished it.
        if (!entity) return;
        if (!apiAvailable()) throw new Error('YSM_MOD_UPDATE_REQUIRED');
        YsmPresentation.releaseOwned(entity, receipt.owner);
        writeJournal(entity, readJournal(entity).filter(function (token) { return token !== receipt.owner; }));
    }
    function sweepEntity(entity) {
        if (!apiAvailable() || !YsmPresentation.supports(entity)) return;
        var tokens = readJournal(entity), keep = [];
        tokens.forEach(function (token) {
            if (leases[token] === String(entity.uuid)) keep.push(token);
            else YsmPresentation.releaseOwned(entity, token);
        });
        if (keep.length !== tokens.length) writeJournal(entity, keep);
    }
    function apply(entity, presetId, ticks) {
        var info = catalog(entity);
        if (!info.owned_requests) throw new Error('YSM_MOD_UPDATE_REQUIRED');
        if (!info.available) throw new Error('YSM_UNAVAILABLE:' + info.reason);
        var preset = info.presets.find(function (value) { return value.id === presetId; });
        if (!preset) throw new Error('YSM_PRESET_MISSING:' + presetId);
        var duration = ticks == null || ticks === '' ? -1 : ticks;
        if (!Number.isInteger(duration) || (ticks != null && ticks !== '' && duration < 0) || duration > info.max_duration_ticks)
            throw new Error('INVALID_YSM_DURATION:0..' + info.max_duration_ticks);
        sweepEntity(entity);
        var owner = 'cchat:' + String(UUID.randomUUID()), receipt = { owner: owner, model_id: info.model_id,
            preset_id: presetId, duration_ticks: duration === -1 ? preset.ticks : duration };
        var tokens = readJournal(entity); tokens.push(owner);
        // Journal first, so even a sync/persistence exception can be cleaned up.
        writeJournal(entity, tokens);
        leases[owner] = String(entity.uuid);
        try { YsmPresentation.applyPresetOwned(entity, presetId, duration, owner); }
        catch (error) {
            var message = String(error.message || error);
            try { release(entity, receipt); } catch (cleanupError) { message += '; RELEASE_FAILED:' + cleanupError; }
            throw new Error('YSM_APPLY_REJECTED:' + message);
        }
        return receipt;
    }
    function status(entity, receipt) {
        if (!receipt) return null;
        if (!entity || !apiAvailable()) return Object.assign({}, receipt, { available: false, active: false });
        return Object.assign({}, receipt, { available: true }, JSON.parse(String(YsmPresentation.ownedStatusJson(entity, receipt.owner))));
    }
    global.cchatYsmExternal = { catalog: catalog, capabilities: capabilities, apply: apply, release: release, status: status, sweepEntity: sweepEntity };
    ServerEvents.tick(function (event) {
        if (event.server.tickCount % 20 !== 0 || !apiAvailable()) return;
        for (var level of event.server.getAllLevels()) {
            for (var entity of level.getEntities()) {
                try { sweepEntity(entity); }
                catch (error) { console.warn('[cchat-ysm] request cleanup failed: ' + error); }
            }
        }
    });
})();
