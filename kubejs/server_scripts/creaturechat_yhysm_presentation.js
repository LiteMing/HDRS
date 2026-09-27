// SPDX-License-Identifier: CC-BY-NC-SA-4.0
// CreatureChat -> Youkai Homecoming -> YHModel integration.
//
// Ordinary dialogue exposes one parameterized presentation action. A
// model-scoped persona fragment lists only the current NPC model's preset ids;
// the diagnostic catalog remains hidden from the model prompt.
//
// This deliberately uses YHModel's shared profile API instead of reading raw
// .ysm files.  Raw YSM files are client assets and are not a server-authority
// source for a multiplayer action.
(function () {
    var ACTION_NAMESPACE = 'yhysm';
    var APPLY_ACTION_ID = 'apply_presentation';
    var RESOLVER_NAMESPACE = 'yhysm';
    var MAX_PRESETS_IN_FACT = 32;
    var MAX_DESCRIPTION_CHARS = 96;
    // The installed CChat build accepts at most 256 UTF-16 code units per
    // persona fragment. Split complete preset lists across fragments instead
    // of truncating them.
    var MAX_FRAGMENT_TEXT_CHARS = 250;
    // Resolver bounds are UTF-8 bytes in CreatureChat, not JavaScript code
    // units.  Keep a little headroom for the registry adapter's JSON framing.
    var MAX_RESULT_BYTES = 7600;
    var PROFILE_REFRESH_TICKS = 100;
    var currentServer = null;
    var profileRefreshPending = true;
    var modelFragments = {};
    var nextModelFragmentId = 1;
    var registrationWarnings = {};
    var lastRefreshTick = -PROFILE_REFRESH_TICKS;
    var UUIDClass = Java.loadClass('java.util.UUID');

    function log(message) {
        console.info('[cchat-yhysm] ' + message);
    }

    function warn(message) {
        console.warn('[cchat-yhysm] ' + message);
    }

    function asText(value) {
        return value === null || value === undefined ? '' : '' + value;
    }

    function result(success, detail, perception) {
        var value = {
            success: !!success,
            detail: asText(detail).substring(0, 256)
        };
        if (perception !== undefined && perception !== null) {
            value.perception = asText(perception).substring(0, 512);
        }
        return JSON.stringify(value);
    }

    function serverFor(target) {
        if (currentServer !== null) return currentServer;
        try {
            if (target !== null && target !== undefined && typeof target.getServer === 'function') {
                return target.getServer();
            }
        } catch (ignored) {
        }
        return null;
    }

    function findEntity(entityId) {
        var server = serverFor(null);
        if (server === null || entityId === null || entityId === undefined) return null;
        var raw = asText(entityId).trim();
        if (raw === '') return null;
        var uuid;
        try {
            uuid = UUIDClass.fromString(raw);
        } catch (ignoredUuid) {
            return null;
        }
        try {
            var levels = server.getAllLevels();
            var iterator = levels.iterator();
            while (iterator.hasNext()) {
                var level = iterator.next();
                var entity = level.getEntity(uuid);
                if (entity !== null && entity !== undefined) return entity;
            }
        } catch (error) {
            warn('entity lookup failed: ' + error);
        }
        return null;
    }

    function findEntityForAction(context) {
        return findEntity(context === null || context === undefined ? '' : context.entityId());
    }

    function supportsYsm(target) {
        try {
            return target !== null && target !== undefined
                && typeof YHModel !== 'undefined' && YHModel.supports(target);
        } catch (ignored) {
            return false;
        }
    }

    function currentModelId(target) {
        if (!supportsYsm(target)) return '';
        try {
            if (typeof target.currentYsmModel === 'function') {
                var current = asText(target.currentYsmModel()).trim();
                if (current !== '') return current;
            }
        } catch (ignoredCurrent) {
        }
        // A temporary override is still a useful model scope when the shared
        // binding has not been written yet.
        try {
            if (typeof target.getYsmModelOverride === 'function') {
                return asText(target.getYsmModelOverride()).trim();
            }
        } catch (ignoredOverride) {
        }
        return '';
    }

    function compactDescription(value) {
        var text = asText(value).replace(/[\r\n]+/g, ' ').trim();
        return text.substring(0, MAX_DESCRIPTION_CHARS);
    }

    function errorSummary(error) {
        try {
            if (error !== null && error !== undefined && typeof error.getClass === 'function') {
                var type = asText(error.getClass().getName());
                var message = typeof error.getMessage === 'function' ? asText(error.getMessage()) : asText(error);
                return (type + (message === '' ? '' : ': ' + message)).substring(0, 512);
            }
        } catch (ignored) {
        }
        return asText(error).substring(0, 512);
    }

    function threadName() {
        try {
            var thread = Java.loadClass('java.lang.Thread').currentThread();
            return asText(thread.getName());
        } catch (ignored) {
            return '';
        }
    }

    function utf8Length(value) {
        var text = asText(value);
        var bytes = 0;
        for (var i = 0; i < text.length; i++) {
            var code = text.charCodeAt(i);
            if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
                var low = text.charCodeAt(i + 1);
                if (low >= 0xDC00 && low <= 0xDFFF) {
                    bytes += 4;
                    i++;
                    continue;
                }
            }
            bytes += code <= 0x7F ? 1 : (code <= 0x7FF ? 2 : 3);
        }
        return bytes;
    }

    function readCatalog(entityId) {
        var target = findEntity(entityId);
        if (!supportsYsm(target)) {
            return { available: false, reason: 'target_has_no_yh_ysm_support', target: target };
        }
        var modelId = currentModelId(target);
        if (modelId === '') {
            return { available: false, reason: 'target_has_no_current_ysm_model', target: target };
        }
        var profile;
        try {
            profile = JSON.parse(asText(YHModel.profileJson(target, modelId)));
        } catch (error) {
            var profileFailure = errorSummary(error);
            warn('catalog profileJson failed entity=' + entityId + ' model=' + modelId
                + ' thread=' + threadName() + ' error=' + profileFailure);
            profile = null;
        }
        if (profile === null) {
            return {
                available: false,
                reason: 'profile_read_failed',
                stage: 'profile_json',
                modelId: modelId,
                target: target
            };
        }
        try {
            var profilePresets = profile.presets || {};
            if (typeof profilePresets !== 'object' || Array.isArray(profilePresets)) {
                throw new Error('profile.presets must be an object');
            }
            var ids = [];
            for (var profileId in profilePresets) {
                if (Object.prototype.hasOwnProperty.call(profilePresets, profileId)) ids.push(asText(profileId));
            }
            var presets = [];
            for (var i = 0; i < ids.length; i++) {
                var id = ids[i];
                var raw = profilePresets[id] || {};
                var parameters = raw.parameters || {};
                var parameterNames = [];
                for (var parameterName in parameters) {
                    if (Object.prototype.hasOwnProperty.call(parameters, parameterName)) {
                        parameterNames.push(asText(parameterName));
                    }
                }
                presets.push({
                    id: id,
                    description: compactDescription(raw.description),
                    clip: asText(raw.clip),
                    ticks: Number(raw.ticks || 0),
                    parameterNames: parameterNames.slice(0, 16)
                });
            }
            return {
                available: true,
                modelId: modelId,
                presets: presets,
                target: target
            };
        } catch (error) {
            var shapeDetail = errorSummary(error);
            warn('catalog profile shaping failed entity=' + entityId + ' model=' + modelId
                + ' thread=' + threadName() + ' error=' + shapeDetail);
            return {
                available: false,
                reason: 'profile_read_failed',
                stage: 'profile_shape',
                modelId: modelId,
                errorDetail: shapeDetail,
                target: target
            };
        }
    }

    function catalogFact(entityId) {
        var catalog = readCatalog(entityId);
        var fact = {
            available: !!catalog.available,
            modelId: catalog.modelId || '',
            presets: (catalog.presets || []).slice(0, MAX_PRESETS_IN_FACT),
            totalPresets: (catalog.presets || []).length,
            truncated: (catalog.presets || []).length > MAX_PRESETS_IN_FACT,
            instructions: 'Use exact saved preset ids from the current NPC YHSM persona list or this catalog. '
                + 'Ordinary expressions use offered actions directly; no investigation is required.'
        };
        if (!catalog.available) {
            fact.reason = catalog.reason || 'unavailable';
            if (catalog.stage) fact.stage = catalog.stage;
        }
        var encoded = JSON.stringify(fact);
        // Resolver output is bounded by UTF-8 bytes in CChat.  Keep the first
        // entries and progressively remove verbose fields; never substring a
        // JSON document, which would turn a valid resolver result into invalid
        // JSON for a model with long/non-ASCII preset names.
        while (utf8Length(encoded) > MAX_RESULT_BYTES && fact.presets.length > 0) {
            fact.presets.pop();
            fact.truncated = true;
            encoded = JSON.stringify(fact);
        }
        if (utf8Length(encoded) > MAX_RESULT_BYTES) {
            fact.instructions = '';
            fact.modelId = asText(fact.modelId).substring(0, 256);
            encoded = JSON.stringify(fact);
        }
        return encoded;
    }

    function hasPreset(catalog, preset) {
        var entries = catalog.presets || [];
        for (var i = 0; i < entries.length; i++) {
            if (entries[i].id === preset) return true;
        }
        return false;
    }

        function ensureStandUp(entity) {
        if (!entity) return;
        try {
            if (typeof global !== "undefined") {
                if (typeof global.ensureStandUp === "function") {
                    global.ensureStandUp(entity);
                    return;
                }
                if (global.creatureChatSeat && typeof global.creatureChatSeat.standUp === "function") {
                    global.creatureChatSeat.standUp(entity);
                    return;
                }
            }
            var isPassenger = (typeof entity.isPassenger === "function" ? entity.isPassenger() : !!entity.isPassenger);
            var vehicle = (typeof entity.getVehicle === "function" ? entity.getVehicle() : entity.vehicle);
            if (isPassenger || vehicle) {
                if (typeof entity.stopRiding === "function") entity.stopRiding();
                if (vehicle && typeof vehicle.discard === "function") {
                    var vType = String(vehicle.type || "");
                    var hasSeatTag = vehicle.tags && typeof vehicle.tags.contains === "function" && vehicle.tags.contains("cchat_seat");
                    if (hasSeatTag || vType.indexOf("seat") >= 0 || vType.indexOf("chair") >= 0 || vType.indexOf("armor_stand") >= 0) {
                        vehicle.discard();
                    }
                }
            }
            if (entity.tags && typeof entity.tags.contains === "function") {
                if (entity.tags.contains("cchat_waiting")) entity.tags.remove("cchat_waiting");
                if (entity.tags.contains("cchat_seating_nav")) entity.tags.remove("cchat_seating_nav");
            }
        } catch (e) {}
    }

function applyPresetAction(context) {
        var presetId = asText(context.stringArgument()).trim();
        var target = findEntityForAction(context);
        var catalog = readCatalog(asText(context.entityId()));
        if (!catalog.available || !hasPreset(catalog, presetId)) {
            return result(false, 'preset_unavailable',
                "The preset is not available for the NPC's current model.");
        }
        try {
            var isSitting = false;
            try {
                if (typeof target.isPassenger === 'function') isSitting = target.isPassenger();
                else if (target.isPassenger) isSitting = !!target.isPassenger;
                else if (target.vehicle) isSitting = true;
            } catch (eSit) {}
            if (target && !RESTRICTED_STATE_MACHINE_PRESETS[presetId] && !isSitting) {
                ensureStandUp(target);
            }
            // The profile supplies the saved duration. Re-read and validate
            // the profile, model and entity at dispatch.
            YHModel.applyPreset(target, catalog.modelId, presetId);
            return result(true, 'ysm_presentation_applied',
                'Applied YSM preset ' + presetId + ' on model ' + catalog.modelId + '.');
        } catch (error) {
            return result(false, 'ysm_presentation_rejected', asText(error));
        }
    }

    function profileForTarget(target, modelId) {
        try {
            var parsed = JSON.parse(asText(YHModel.profileJson(target, modelId)));
            return parsed && parsed.presets && typeof parsed.presets === 'object'
                && !Array.isArray(parsed.presets) ? parsed : null;
        } catch (error) {
            warn('presentation profile read failed model=' + modelId + ' error=' + errorSummary(error));
            return null;
        }
    }

    // 严谨动作门控：仅对当前实际存在且由物理状态机独占的特定 preset 进行精确屏蔽，避免模糊匹配误伤
    var RESTRICTED_STATE_MACHINE_PRESETS = {
        sit: true,
        sleep: true,
        tea: true,
        drink_tea: true,
        drink_tea_leisure: true,
        eat: true,
        food: true
    };

    function presetIds(profile) {
        var ids = [];
        var presets = profile === null || profile === undefined ? null : profile.presets;
        if (presets === null || presets === undefined) return ids;
        for (var id in presets) {
            if (Object.prototype.hasOwnProperty.call(presets, id)) {
                var strId = asText(id);
                // 仅精确排除目前实际存在的 sit 与 sleep，不搞宽泛模糊匹配，避免创作者自定义命名的动作被误伤
                if (!RESTRICTED_STATE_MACHINE_PRESETS[strId]) {
                    ids.push(strId);
                }
            }
        }
        return ids;
    }

        function presentationProtocol(ids) {
        var preferred = ids[0];
        for (var i = 0; i < ids.length; i++) {
            if (ids[i] === 'default') {
                preferred = ids[i];
                break;
            }
        }
        return 'YHSM（情绪动作）：每次回复必须先输出自然对白，并在末尾追加一个 preset（入座/就座等具体动作请优先调用 cchat:sit_down）。格式范例：\n好呀，这就来。\n%%ACT%%\n'
            + '{"actions":[{"id":"yhysm:apply_presentation","argument":'
            + JSON.stringify(preferred) + '}]}'
            + '\n严禁只输出ACT而缺失对白。物品展示/赠礼确认不调用。';
    }

    function presetListFragments(ids) {
        var prefix = '本 NPC 可选 YHSM preset（argument 只能取以下 ID）：';
        var fragments = [];
        var current = [];
        for (var i = 0; i < ids.length; i++) {
            var candidate = current.concat([ids[i]]);
            var candidateText = prefix + JSON.stringify(candidate);
            if (current.length > 0 && candidateText.length > MAX_FRAGMENT_TEXT_CHARS) {
                fragments.push(prefix + JSON.stringify(current));
                current = [ids[i]];
            } else {
                current = candidate;
            }
        }
        if (current.length > 0) fragments.push(prefix + JSON.stringify(current));
        return fragments;
    }

    function fragmentEntry(modelId) {
        var key = '$' + modelId;
        var entry = modelFragments[key];
        if (entry !== undefined && entry !== null) return entry;
        entry = {
            id: 'presentation_model_' + nextModelFragmentId++,
            signatures: []
        };
        modelFragments[key] = entry;
        return entry;
    }

    function registrationFailure(registration) {
        try {
            return 'code=' + asText(registration.getCode())
                + ' message=' + asText(registration.getMessage());
        } catch (error) {
            return errorSummary(error);
        }
    }

    function registerFragmentForTarget(target, seenModels) {
        if (!supportsYsm(target)) return;
        var modelId = currentModelId(target);
        if (modelId === '') return;
        var modelKey = '$' + modelId;
        if (seenModels && seenModels[modelKey]) return;
        var profile = profileForTarget(target, modelId);
        if (profile === null) return;
        if (seenModels) seenModels[modelKey] = true;
        var ids = presetIds(profile);
        var entry = fragmentEntry(modelId);
        var capturedModelId = modelId;
        // 【源头解耦治理】：停止向通用 Chat Persona 注入动作格式协议与 %%ACT%% 规范
        // 彻底根除大模型在对话中误触发 YHSM 动作与未知 Action 告警。
        // YHSM 动作能力转为仅向 JEV 具身状态机与全局动作开放。
        var texts = [];
        var pieceCount = Math.max(texts.length, entry.signatures.length);
        var allSucceeded = true;
        for (var piece = 0; piece < pieceCount; piece++) {
            var enabled = piece < texts.length;
            var text = enabled ? texts[piece] : 'YHSM preset unavailable.';
            var signature = (enabled ? 'on:' : 'off:') + text;
            if (entry.signatures[piece] === signature) continue;
            var fragmentId = entry.id + '_' + piece;
            var registration = CreatureChatEvents.registerPersonaFragment(
                ACTION_NAMESPACE,
                fragmentId,
                text,
                enabled
                    ? function (context) {
                        return currentModelId(findEntity(context.npcId())) === capturedModelId;
                    }
                    : function () { return false; }
            );
            if (registration.isSuccess()) {
                entry.signatures[piece] = signature;
                delete registrationWarnings[fragmentId];
                continue;
            }
            allSucceeded = false;
            var failure = registrationFailure(registration);
            if (registrationWarnings[fragmentId] !== failure) {
                registrationWarnings[fragmentId] = failure;
                warn('model preset context registration failed: model=' + modelId
                    + ' piece=' + piece + ' chars=' + text.length + ' ' + failure);
            }
        }
        if (allSucceeded) {
            entry.signatures.length = texts.length;
            // log('model preset context registered: model=' + modelId + ' presets=' + ids.length
            //     + ' fragments=' + texts.length);
        }
    }

    function visitServerEntities(server, callback) {
        if (server === null || server === undefined) return -1;
        try {
            // KubeJS exposes this as its public cross-level entity list. It is
            // already used by the other enabled scripts in this pack and
            // avoids Rhino calling methods on package-private collection
            // implementations returned by ServerLevel#getAllEntities().
            var entities = server.getEntities();
            for (var i = 0; i < entities.size(); i++) {
                callback(entities.get(i));
            }
            return entities.size();
        } catch (error) {
            warn('presentation entity scan failed: ' + errorSummary(error));
            return -1;
        }
    }

    function refreshModelFragments(server) {
        if (server === null || server === undefined) return;
        var firstRefresh = profileRefreshPending;
        var seenModels = {};
        lastRefreshTick = Number(server.getTickCount());
        var visited = visitServerEntities(server, function (target) {
            registerFragmentForTarget(target, seenModels);
        });
        if (visited < 0) return;
        profileRefreshPending = false;
        if (firstRefresh) {
            // log('model preset contexts refreshed: models=' + Object.keys(seenModels).length
            //     + ' entities=' + visited);
        }
    }

    if (typeof CreatureChatEvents === 'undefined') {
        warn('CreatureChatEvents is unavailable; YSM presentation actions were not registered');
        return;
    }

    var presentationAction = CreatureChatEvents.registerExtensionAction(
        ACTION_NAMESPACE,
        APPLY_ACTION_ID,
        'STRING',
        '',
        applyPresetAction
    );
    if (presentationAction.isSuccess()) {
        // log('presentation action registered: ' + ACTION_NAMESPACE + ':' + APPLY_ACTION_ID);
    } else {
        warn('presentation action registration failed: ' + registrationFailure(presentationAction));
    }

    ServerEvents.loaded(function (event) {
        currentServer = event.server;
        refreshModelFragments(currentServer);
        // log('server context ready');
    });
    // /kubejs reload re-evaluates this file without recreating the Minecraft
    // server, so loaded() is not guaranteed to run again.  A tiny tick hook
    // refreshes the context before the next chat turn and remains bounded.
    ServerEvents.tick(function (event) {
        currentServer = event.server;
        var tick = Number(event.server.getTickCount());
        if (tick < lastRefreshTick || tick - lastRefreshTick >= PROFILE_REFRESH_TICKS) {
            refreshModelFragments(event.server);
        }
    });
    ServerEvents.unloaded(function () {
        currentServer = null;
        profileRefreshPending = true;
        lastRefreshTick = -PROFILE_REFRESH_TICKS;
        modelFragments = {};
        nextModelFragmentId = 1;
        registrationWarnings = {};
    });

    // CChat fires this synchronously before taking the ordinary private-chat
    // persona/action snapshots. Discover a just-saved preset in this request,
    // without a resolver call, LLM request or wait for the periodic scan.
    CreatureChatEvents.onPlayerSendMessage(function (event) {
        try {
            var player = event.getPlayer();
            if (player !== null && player !== undefined) currentServer = player.getServer();
            registerFragmentForTarget(findEntity(event.getEntityId()));
        } catch (error) {
            warn('chat preset context refresh failed: ' + errorSummary(error));
        }
    });

    if (typeof EntityEvents !== 'undefined') {
        EntityEvents.spawned(function (event) {
            registerFragmentForTarget(event.entity);
        });
    }

    var resolver = CreatureChatEvents.registerResolver(
        RESOLVER_NAMESPACE,
        'presentation_catalog',
        '{"type":"object"}',
        '{"type":"object","properties":{"modelId":{"type":"string"},"presets":{"type":"array"}}}',
        'TRIVIAL',
        1000,
        4096,
        MAX_RESULT_BYTES,
        1,
        function (inputJson) {
            var input = JSON.parse(asText(inputJson));
            var context = input.context || {};
            // CreatureChat injects context.npcId from the active turn.  The
            // model cannot forge this identity through resolver constraints.
            return catalogFact(asText(context.npcId));
        },
        '',
        'yhysm:presentation_catalog',
        'HIDDEN',
        null
    );
    // log('presentation resolver registered: ' + resolver.isSuccess());

    if (typeof global !== "undefined") {
        global.cchatYhsm = {
            readCatalog: readCatalog,
            catalogFact: catalogFact,
            hasPreset: hasPreset,
            presetIds: function (target) {
                var modelId = currentModelId(target);
                if (!modelId) return [];
                var profile = profileForTarget(target, modelId);
                return presetIds(profile);
            },
            applyPreset: function (entity, presetId) {
                if (!entity) return false;
                var catalog = readCatalog(String(entity.uuid));
                if (!catalog.available || !hasPreset(catalog, presetId)) return false;
                try {
                    YHModel.applyPreset(entity, catalog.modelId, presetId);
                    return true;
                } catch (e) {
                    warn("global.cchatYhsm.applyPreset failed: " + e);
                    return false;
                }
            }
        };
    }
})();

