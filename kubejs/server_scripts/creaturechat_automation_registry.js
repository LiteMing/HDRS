// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Generic KubeJS bridge for CreatureChat 1.1.0 preset automation.
// Presets/triggers live in config data; scripts only register stable ids and
// submit structured event facts. No player prose is inspected here.

(function () {
    var CONFIG_PATH = 'config/cchat_automation_examples.json';
    var helper = null;
    var server = null;
    var installed = false;
    var eventsRegistered = false;
    var generation = String(Date.now());
    var diagnostics = { generation: generation, registered: [], skipped: [], failures: [] };

    try {
        if (typeof CreatureChatEvents !== 'undefined') helper = CreatureChatEvents;
    } catch (ignored) {}
    if (!helper) {
        try { helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (ignored2) {}
    }

    function text(value) { return value === null || value === undefined ? '' : String(value); }

    function boundedEventId(value) {
        var raw = text(value).replace(/[\r\n]/g, ' ').trim();
        if (raw.length <= 128) return raw;
        var hash = 0;
        for (var i = 0; i < raw.length; i++) {
            hash = (hash * 31 + raw.charCodeAt(i)) % 2147483647;
        }
        return raw.substring(0, 112) + ':' + Math.floor(hash).toString(36);
    }

    function resultOk(result) {
        try { return !!(result && result.isSuccess && result.isSuccess()); } catch (ignored) { return false; }
    }

    function resultMessage(result) {
        try { return result && result.getMessage ? text(result.getMessage()) : ''; } catch (ignored) { return ''; }
    }

    function readConfig() {
        try {
            var JsonIO = Java.loadClass('dev.latvian.mods.kubejs.util.JsonIO');
            var root = JsonIO.readJson(CONFIG_PATH);
            if (!root || !root.isJsonObject || !root.isJsonObject()) return { events: [], presets: [], triggers: [] };
            var parsed = JSON.parse(root.toString());
            return parsed && typeof parsed === 'object' ? parsed : { events: [], presets: [], triggers: [] };
        } catch (error) {
            diagnostics.failures.push('config: ' + text(error));
            return { events: [], presets: [], triggers: [] };
        }
    }

    function snapshot() {
        try {
            var raw = helper && helper.automationSnapshotJson ? helper.automationSnapshotJson() : '';
            var parsed = raw ? JSON.parse(text(raw)) : null;
            return parsed && typeof parsed === 'object' ? parsed : { presets: [], triggers: [], eventCodes: [] };
        } catch (error) {
            diagnostics.failures.push('snapshot: ' + text(error));
            return { presets: [], triggers: [], eventCodes: [] };
        }
    }

    function find(list, id) {
        if (!Array.isArray(list)) return null;
        for (var i = 0; i < list.length; i++) {
            if (list[i] && text(list[i].id) === text(id)) return list[i];
        }
        return null;
    }

    function registerEvents(config) {
        if (!helper || typeof helper.registerAutomationEventCode !== 'function') return;
        var events = Array.isArray(config.events) ? config.events : [];
        for (var i = 0; i < events.length; i++) {
            var entry = events[i] || {};
            var code = text(entry.code).trim();
            if (!code) continue;
            try {
                var result = helper.registerAutomationEventCode(code, text(entry.description));
                if (!resultOk(result) && !/already registered/i.test(resultMessage(result))) {
                    diagnostics.failures.push('event ' + code + ': ' + resultMessage(result));
                } else {
                    diagnostics.registered.push('event:' + code);
                }
            } catch (error) {
                diagnostics.failures.push('event ' + code + ': ' + text(error));
            }
        }
        eventsRegistered = true;
    }

    function installAssets(config) {
        if (!helper || typeof helper.saveAutomationPreset !== 'function'
                || typeof helper.saveAutomationTrigger !== 'function') return;
        var current = snapshot();
        var presets = Array.isArray(config.presets) ? config.presets : [];
        for (var i = 0; i < presets.length; i++) {
            var preset = presets[i];
            if (!preset || !text(preset.id)) continue;
            if (find(current.presets, preset.id)) {
                diagnostics.skipped.push('preset:' + preset.id);
                continue;
            }
            try {
                var presetResult = helper.saveAutomationPreset(JSON.stringify(preset), '');
                if (resultOk(presetResult)) diagnostics.registered.push('preset:' + preset.id);
                else diagnostics.failures.push('preset ' + preset.id + ': ' + resultMessage(presetResult));
            } catch (error) {
                diagnostics.failures.push('preset ' + preset.id + ': ' + text(error));
            }
        }
        current = snapshot();
        var triggers = Array.isArray(config.triggers) ? config.triggers : [];
        for (var j = 0; j < triggers.length; j++) {
            var trigger = triggers[j];
            if (!trigger || !text(trigger.id)) continue;
            if (find(current.triggers, trigger.id)) {
                diagnostics.skipped.push('trigger:' + trigger.id);
                continue;
            }
            try {
                var triggerResult = helper.saveAutomationTrigger(JSON.stringify(trigger), '');
                if (resultOk(triggerResult)) diagnostics.registered.push('trigger:' + trigger.id);
                else diagnostics.failures.push('trigger ' + trigger.id + ': ' + resultMessage(triggerResult));
            } catch (error2) {
                diagnostics.failures.push('trigger ' + trigger.id + ': ' + text(error2));
            }
        }
        installed = diagnostics.failures.length === 0;
    }

    function entityType(entity) {
        try {
            if (entity && entity.type !== undefined) return text(entity.type);
            var registries = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries');
            var key = registries.ENTITY_TYPE.getKey(entity.getType());
            return key ? text(key) : '';
        } catch (ignored) { return ''; }
    }

    function currentTick() {
        try {
            return Number(helper && helper.currentAutomationTick
                ? helper.currentAutomationTick() : 0);
        } catch (ignored) { return 0; }
    }

    function fire(event) {
        if (!helper || typeof helper.fireAutomationEvent !== 'function') return null;
        try { return helper.fireAutomationEvent(JSON.stringify(event)); }
        catch (error) {
            diagnostics.failures.push('fire: ' + text(error));
            return null;
        }
    }

    function emit(entity, eventCode, eventId, playerId, payload) {
        if (!entity || !eventCode || !eventId) return null;
        var tick = currentTick();
        return fire({
            eventId: boundedEventId(eventId),
            eventCode: text(eventCode),
            npcId: text(entity.uuid),
            npcTypeId: entityType(entity),
            npcTag: payload && payload.npcTag ? text(payload.npcTag) : '',
            playerId: text(playerId || ''),
            observedAtTick: tick,
            nowTick: tick
        });
    }

    function install(resetDiagnostics) {
        if (resetDiagnostics) {
            diagnostics = { generation: generation, registered: [], skipped: [], failures: [] };
        }
        var config = readConfig();
        if (!eventsRegistered) registerEvents(config);
        installAssets(config);
        if (diagnostics.failures.length) console.warn('[cchat-automation] ' + JSON.stringify(diagnostics));
        else console.info('[cchat-automation] registered ' + diagnostics.registered.length
            + ', skipped ' + diagnostics.skipped.length);
    }

    // Server-script reload happens while the save is already active, so the
    // registration path must run at evaluation time. The loaded callback is a
    // startup retry for contexts that were not ready during initial evaluation.
    install(false);

    if (typeof ServerEvents !== 'undefined' && typeof ServerEvents.loaded === 'function') {
        ServerEvents.loaded(function (event) {
            server = event.server;
            install(true);
        });
    }

    if (typeof global !== 'undefined') {
        global.cchatAutomation = {
            fire: fire,
            emit: emit,
            snapshot: snapshot,
            diagnostics: function () { return diagnostics; },
            isInstalled: function () { return installed; }
        };
    }
})();
