// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Promise tasks. This file contains the language-neutral task controller and
// a Reimu adapter. The controller owns the durable, retryable work needed to
// keep a promise after the LLM turn; an adapter declares where an NPC works,
// which target kinds it supports, and which real processor can execute them.
//
// @cchat-script
// id: cchat:promise_task
// kind: task
// subtype: action
// entry: llm-action
// npc-scope: adapter-entity-type+exact-npc-uuid
// player-scope: exact-player-uuid
// reads: loaded-world, recipe-registry, npc-pool, player-inventory
// writes: task-ledger, navigation, processor-container, dropped-item
// billing: player-dialogue-or-none
// persistence: entity-persistentData (schema/versioned, no Entity handles)
// reload: rehydrate only after identity/dimension/player checks
// authority: P1_LOCAL_ENHANCED
//
// Integration contract copied into this pack from CreatureChat's scripting
// architecture: the NPC is an agent, an extension action is a typed proposal,
// a resolver is read-only, and the host re-validates every proposal before a
// world write. Natural language is never a router. A task owns its UUID,
// player/NPC scope, deadlines, idempotent completion and explicit terminal
// state. FTB Quests is only a display/progress adapter; this local ledger is
// the execution authority. Missing/invalid model output fails closed and is
// reported through a structured task fixture rather than inferred from a chat substring.

(function () {
    var PROMISE_PRODUCER_ID = 'cchat:promise_task';
    var REIMU_PRODUCER_ALIAS = 'cchat:reimu_promise';
    var TASK_KEY = 'cchat_promise_task';
    var RESULT_KEY = 'cchat_promise_task_result';
    var PROMISE_TAG = 'cchat_promise_task';
    var SEARCH_RADIUS = 6;
    var TRAVEL_TIMEOUT = 800;
    var MATERIAL_TIMEOUT = 20 * 60 * 10;
    var PROCESS_TIMEOUT = 20 * 60;
    var DELIVERY_TIMEOUT = 20 * 60 * 5;
    var COMMIT_DISTANCE_SQ = 24.0 * 24.0;

    var UUID = Java.loadClass('java.util.UUID');
    var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    var ForgeRegistries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries');
    var ItemStackClass = Java.loadClass('net.minecraft.world.item.ItemStack');
    var InteractionHand = Java.loadClass('net.minecraft.world.InteractionHand');
    var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
    var GiftPoolManager = null;
    var FTBQuestsAPI = null;
    var ServerQuestFile = null;
    var QuestClass = null;
    var ItemTaskClass = null;
    var CheckmarkTaskClass = null;
    var TaskTypes = null;
    var Tristate = null;
    var currentServer = null;
    // Adapter data is deliberately opaque to the language model. A location
    // key is a server-side remembered-position key, while worksiteRole and
    // processor ids are protocol values. Adding another NPC means adding an
    // adapter entry (or loading one from a pack-owned registry), never adding
    // a new chat phrase or target-item branch to this controller.
    var PROMISE_ADAPTERS = [{
        id: 'youkaishomecoming:reimu_cooking',
        entityTypeId: 'youkaishomecoming:shrine_maiden',
        worksiteRole: 'food_preparation',
        locationKey: '博丽神社/厨房',
        targetKinds: ['item'],
        processors: [{
            id: 'farmersdelight:cooking_pot',
            classHints: ['cookingpotrecipe'],
            typeHints: ['cooking', 'pot'],
            setup: setupPot,
            harvest: harvestPot
        }]
    }];

    try { GiftPoolManager = Java.loadClass('com.owlmaddie.items.GiftPoolManager'); } catch (e) {}
    try { FTBQuestsAPI = Java.loadClass('dev.ftb.mods.ftbquests.api.FTBQuestsAPI'); } catch (e) {}
    try { ServerQuestFile = Java.loadClass('dev.ftb.mods.ftbquests.quest.ServerQuestFile'); } catch (e) {}
    try { QuestClass = Java.loadClass('dev.ftb.mods.ftbquests.quest.Quest'); } catch (e) {}
    try { ItemTaskClass = Java.loadClass('dev.ftb.mods.ftbquests.quest.task.ItemTask'); } catch (e) {}
    try { CheckmarkTaskClass = Java.loadClass('dev.ftb.mods.ftbquests.quest.task.CheckmarkTask'); } catch (e) {}
    try { TaskTypes = Java.loadClass('dev.ftb.mods.ftbquests.quest.task.TaskTypes'); } catch (e) {}
    try { Tristate = Java.loadClass('dev.ftb.mods.ftblibrary.config.Tristate'); } catch (e) {}

    var activeTasks = {};
    var terminalResults = {};
    var proposalEvents = {};
    var verifiedTargetSets = {};
    var SCRIPT_GENERATION = String(Date.now());
    var TARGET_SET_TTL = 2 * 60 * 1000;

    function text(value) {
        return value === null || value === undefined ? '' : String(value);
    }

    function idOf(entity) {
        if (!entity) return '';
        try { return String(entity.uuid); } catch (e) {}
        try { return String(entity.getUUID()); } catch (e2) {}
        return '';
    }

    function serverOf() {
        if (currentServer) return currentServer;
        try { if (typeof Utils !== 'undefined' && Utils.server) return Utils.server; } catch (e) {}
        return null;
    }

    function currentTick() {
        var server = serverOf();
        try { return server ? Number(server.getTickCount()) : 0; } catch (e) {}
        return 0;
    }

    function entityById(id) {
        var server = serverOf();
        if (!server || !id) return null;
        try {
            var uuid = UUID.fromString(id);
            for (var level of server.getAllLevels()) {
                var entity = level.getEntity(uuid);
                if (entity) return entity;
            }
        } catch (e) {}
        return null;
    }

    function playerById(id) {
        var server = serverOf();
        if (!server || !id) return null;
        try {
            var uuid = UUID.fromString(id);
            var list = server.getPlayerList ? server.getPlayerList() : null;
            if (list && list.getPlayer) {
                var player = list.getPlayer(uuid);
                if (player) return player;
            }
        } catch (e) {}
        return null;
    }

    function entityTypeId(entity) {
        if (!entity) return '';
        try {
            var key = ForgeRegistries.ENTITY_TYPES.getKey(entity.getType());
            return key ? text(key.toString()) : '';
        } catch (e) {}
        return text(entity.type);
    }

    function adapterFor(entity) {
        var typeId = entityTypeId(entity);
        for (var adapter of PROMISE_ADAPTERS) {
            if (adapter.entityTypeId === typeId) return adapter;
        }
        return null;
    }

    function adapterSupportsTarget(adapter, kind) {
        if (!adapter) return false;
        var kinds = adapter.targetKinds || ['item'];
        var normalized = String(kind || 'item').toLowerCase();
        return kinds.indexOf(normalized) !== -1 && (normalized === 'item' || !!targetHandlerFor(adapter, normalized));
    }

    function targetHandlerFor(adapter, kind) {
        if (!adapter || !adapter.targetHandlers) return null;
        return adapter.targetHandlers[String(kind || '').toLowerCase()] || null;
    }

    function processorDescriptors(adapter) {
        if (!adapter || !adapter.processors) return [];
        return adapter.processors;
    }

    function processorDescriptor(adapter, id) {
        for (var descriptor of processorDescriptors(adapter)) {
            if (descriptor && descriptor.id === id) return descriptor;
        }
        return null;
    }

    function validAdapter(adapter) {
        if (!adapter || !text(adapter.id) || !text(adapter.entityTypeId)
                || !text(adapter.worksiteRole) || !text(adapter.locationKey)) return false;
        if (!adapter.targetKinds || !adapter.targetKinds.length) return false;
        if (!adapter.processors) adapter.processors = [];
        var hasItemKind = false;
        for (var kind of adapter.targetKinds) {
            if (!text(kind)) return false;
            if (String(kind).toLowerCase() === 'item') hasItemKind = true;
            else if (!targetHandlerFor(adapter, kind)) return false;
        }
        if (hasItemKind && !adapter.processors.length) return false;
        for (var descriptor of adapter.processors) {
            if (!descriptor || !text(descriptor.id)
                    || typeof descriptor.setup !== 'function' || typeof descriptor.harvest !== 'function') return false;
        }
        return true;
    }

    function registerPromiseAdapter(adapter) {
        if (!validAdapter(adapter)) return { success: false, code: 'INVALID_ADAPTER' };
        for (var i = 0; i < PROMISE_ADAPTERS.length; i++) {
            if (PROMISE_ADAPTERS[i].id === adapter.id) {
                PROMISE_ADAPTERS[i] = adapter;
                return { success: true, replaced: true, id: adapter.id };
            }
        }
        PROMISE_ADAPTERS.push(adapter);
        return { success: true, replaced: false, id: adapter.id };
    }

    function isPromiseEntity(entity) {
        return !!adapterFor(entity);
    }

    // Compatibility name retained for the existing Reimu daily routine. New
    // task code must use isPromiseEntity so the engine stays adapter-neutral.
    function isReimu(entity) {
        return isPromiseEntity(entity);
    }

    function itemId(stack) {
        if (!stack) return '';
        try { if (stack.isEmpty()) return ''; } catch (e) {}
        try {
            var key = ForgeRegistries.ITEMS.getKey(stack.getItem());
            return key ? text(key.toString()) : '';
        } catch (e2) {}
        try { return text(stack.id); } catch (e3) {}
        return '';
    }

    function stackCount(stack) {
        if (!stack) return 0;
        try { return Math.max(0, Number(stack.getCount())); } catch (e) {}
        try { return Math.max(0, Number(stack.count || 0)); } catch (e2) {}
        return 0;
    }

    function emptyStack() {
        try { return ItemStackClass.EMPTY; } catch (e) {}
        return null;
    }

    function copyOne(stack) {
        if (!stack || stackCount(stack) <= 0) return null;
        try {
            var copy = stack.copy();
            copy.setCount(1);
            return copy;
        } catch (e) {}
        return stack;
    }

    function hand(entity) {
        try { return entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
        try { return entity.getMainHandItem(); } catch (e2) {}
        return null;
    }

    function setHand(entity, stack) {
        try { entity.setItemInHand(InteractionHand.MAIN_HAND, stack || emptyStack()); return true; } catch (e) {}
        try { entity.mainHandItem = stack || emptyStack(); return true; } catch (e2) {}
        return false;
    }

    function readTask(entity) {
        var id = idOf(entity);
        if (activeTasks[id]) return activeTasks[id];
        try {
            if (entity.persistentData && entity.persistentData.contains(TASK_KEY)) {
                var raw = text(entity.persistentData.getString(TASK_KEY));
                if (raw) {
                    var value = JSON.parse(raw);
                    if (value && value.stage === 'going_kitchen') value.stage = 'going_worksite';
                    if (value && !value.worksite && value.kitchen) value.worksite = value.kitchen;
                    if (value && !value.worksiteDimension && value.kitchenDimension) value.worksiteDimension = value.kitchenDimension;
                    // Version 4 renamed the food-specific stage to the
                    // processor-neutral `processing`. Keep old saves
                    // resumable without exposing the old name in the
                    // protocol sent to the model.
                    if (value && value.stage === 'cooking') value.stage = 'processing';
                    if (value && value.scriptGeneration !== SCRIPT_GENERATION) {
                        value.scriptGeneration = SCRIPT_GENERATION;
                        value.navigationId = '';
                        if (value.stage === 'going_worksite' || value.stage === 'going_player') {
                            value.travelDeadline = currentTick() + TRAVEL_TIMEOUT;
                        }
                        writeTask(entity, value);
                    }
                    activeTasks[id] = value;
                    return value;
                }
            }
        } catch (e) {
            console.warn('[PromiseTask] task load failed: ' + e);
        }
        return null;
    }

    function readTerminalResult(entity) {
        var id = idOf(entity);
        if (!id) return null;
        if (terminalResults[id]) return terminalResults[id];
        try {
            if (entity && entity.persistentData && entity.persistentData.contains(RESULT_KEY)) {
                var raw = text(entity.persistentData.getString(RESULT_KEY));
                if (raw) {
                    terminalResults[id] = JSON.parse(raw);
                    return terminalResults[id];
                }
            }
        } catch (e) {
            console.warn('[PromiseTask] terminal result load failed: ' + e);
        }
        return null;
    }

    function forgetTerminalResult(entity) {
        var id = idOf(entity);
        if (id) delete terminalResults[id];
        try { if (entity && entity.persistentData) entity.persistentData.remove(RESULT_KEY); } catch (e) {}
    }

    function writeTask(entity, state) {
        var id = idOf(entity);
        if (!id || !state) return;
        activeTasks[id] = state;
        try {
            if (entity.persistentData) entity.persistentData.putString(TASK_KEY, JSON.stringify(state));
        } catch (e) {
            console.warn('[PromiseTask] task save failed: ' + e);
        }
        syncTaskFixture(entity, state);
    }

    function taskStatus(state) {
        if (!state) return 'IDLE';
        if (state.stage === 'waiting_materials') return 'WAITING_PLAYER';
        if (state.stage === 'processing' || state.stage === 'cooking' || state.stage === 'going_worksite' || state.stage === 'going_player'
                || state.stage === 'reward_pending') {
            return 'WAITING_NPC';
        }
        if (state.stage === 'completed') return 'SUCCEEDED';
        if (state.stage === 'failed') return 'FAILED';
        return 'ACTIVE';
    }

    // Keep runtime projections language-neutral. CChat's normal reaction
    // path turns these facts into role- and player-language-specific speech.
    function taskFacts(state) {
        if (!state) return { status: 'IDLE' };
        return {
            status: taskStatus(state),
            stage: state.stage || 'unknown',
            taskId: state.taskId || '',
            targetKind: state.target && state.target.kind || 'item',
            targetKey: state.target && state.target.key || '',
            targetItemId: state.target && state.target.kind === 'item' ? state.target.key || '' : '',
            quantity: state.target && state.target.quantity || 1,
            producedCount: Number(state.producedCount || 0),
            remainingQuantity: Number(state.remainingQuantity || state.target && state.target.quantity || 1),
            fulfillment: state.target && state.target.fulfillment || 'obtain_or_craft',
            adapterId: state.adapterId || '',
            worksiteRole: state.worksiteRole || 'recipe_processor',
            processorId: state.recipe && state.recipe.processor || '',
            required: (state.required || []).map(function (item) {
                return { itemId: item.itemId || '', count: Number(item.count || 0) };
            }).slice(0, 32)
        };
    }

    function taskSummary(state) {
        var facts = taskFacts(state);
        return 'promise_task status=' + facts.status + ' stage=' + facts.stage
            + ' target=' + facts.targetKind + ':' + facts.targetKey;
    }

    function syncTaskFixture(entity, state) {
        var id = idOf(entity);
        if (!id || !state) return;
        var api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (e) {}
        if (!api) {
            try { api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e2) {}
        }
        if (!api || !api.emitPerceptionFixture) return;
        var fixture = {
            fixtureId: 'promise_' + id,
            producer: PROMISE_PRODUCER_ID,
            subject: { type: 'promise_task', id: state.taskId || state.target && state.target.key || 'unknown' },
            observerNpcId: id,
            playerId: state.playerId || '',
            observedAt: Date.now(),
            expiresAt: Date.now() + 600000,
            dimension: dimensionId(entity.level),
            authority: 'P1_LOCAL_ENHANCED',
            confidence: 1.0,
            summary: taskSummary(state),
            payload: taskFacts(state),
            causalRoot: state.completionKey || ''
        };
        try { api.emitPerceptionFixture(id, JSON.stringify(fixture)); } catch (e3) {}
    }

    function clearTask(entity, state) {
        if (!entity) return;
        var id = idOf(entity);
        if (state) {
            var completed = {};
            for (var key in state) completed[key] = state[key];
            completed.stage = state.stage === 'failed' ? 'failed' : 'completed';
            completed.status = completed.stage === 'failed' ? 'FAILED' : 'SUCCEEDED';
            completed.terminalAt = Date.now();
            terminalResults[id] = completed;
            try {
                if (entity.persistentData) entity.persistentData.putString(RESULT_KEY, JSON.stringify(completed));
            } catch (e0) {
                console.warn('[PromiseTask] terminal result save failed: ' + e0);
            }
            syncTaskFixture(entity, completed);
        }
        if (state && state.taskId) {
            var prefix = state.taskId + ':';
            for (var announcedKey in announcedTaskEvents) {
                if (announcedKey.indexOf(prefix) === 0) delete announcedTaskEvents[announcedKey];
            }
        }
        delete activeTasks[id];
        try { if (entity.persistentData) entity.persistentData.remove(TASK_KEY); } catch (e) {}
        try { if (entity.tags) entity.tags.remove(PROMISE_TAG); } catch (e2) {}
    }

    var announcedTaskEvents = {};

    function emitProposalRejection(entity, player, source, causalRoot, code) {
        if (!entity || !player || source !== 'llm_action') return;
        var root = text(causalRoot || '');
        var eventKey = idOf(entity) + ':' + idOf(player) + ':' + root + ':' + text(code || 'INVALID_PROPOSAL');
        if (proposalEvents[eventKey] && proposalEvents[eventKey] > Date.now() - 180000) return;
        var api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (e) {}
        if (!api) {
            try { api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e2) {}
        }
        if (!api || !api.emitPerceptionFixture) return;
        var fixtureId = 'promise_proposal_' + idOf(entity) + '_' + Date.now();
        var fixture = {
            fixtureId: fixtureId,
            producer: PROMISE_PRODUCER_ID,
            subject: { type: 'promise_task_proposal', id: eventKey },
            observerNpcId: idOf(entity),
            playerId: idOf(player),
            observedAt: Date.now(),
            expiresAt: Date.now() + 180000,
            dimension: dimensionId(entity.level),
            authority: 'P1_LOCAL_ENHANCED',
            confidence: 1.0,
            summary: 'promise_task proposal=REJECTED',
            payload: { status: 'REJECTED', failureCode: text(code || 'INVALID_PROPOSAL').substring(0, 64) },
            causalRoot: root
        };
        try {
            var emitted = api.emitPerceptionFixture(idOf(entity), JSON.stringify(fixture));
            if (emitted && emitted.isSuccess && !emitted.isSuccess()) return;
            proposalEvents[eventKey] = Date.now();
            if (api.requestNpcReactionFromFixture) {
                api.requestNpcReactionFromFixture(idOf(entity), idOf(player), fixtureId,
                    (root || ('promise-proposal:' + idOf(entity) + ':' + idOf(player))) + ':REJECTED');
            }
        } catch (e3) {
            console.warn('[PromiseTask] proposal rejection fixture failed: ' + e3);
        }
    }

    function rejectProposal(entity, player, source, causalRoot, code, detail) {
        emitProposalRejection(entity, player, source, causalRoot, code);
        return { success: false, detail: detail || text(code || 'INVALID_PROPOSAL') };
    }

    function emitTaskEvent(entity, state, eventCode, details) {
        if (!entity || !state || !state.taskId || !eventCode) return false;
        var eventKey = details && details.eventKey ? String(details.eventKey) : String(eventCode);
        var key = state.taskId + ':' + eventKey;
        if ((state.emittedEvents && state.emittedEvents[eventKey]) || announcedTaskEvents[key]) return true;
        var api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (e) {}
        if (!api) {
            try { api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e2) {}
        }
        if (!api || !api.emitPerceptionFixture) return false;
        var facts = taskFacts(state);
        facts.event = String(eventCode).substring(0, 64);
        facts.details = details || {};
        var fixtureId = 'promise_event_' + state.taskId + '_' + String(eventKey).replace(/[^A-Za-z0-9_.-]/g, '_');
        var fixture = {
            fixtureId: fixtureId,
            producer: PROMISE_PRODUCER_ID,
            subject: { type: 'promise_task_event', id: key },
            observerNpcId: idOf(entity),
            playerId: state.playerId || '',
            observedAt: Date.now(),
            expiresAt: Date.now() + 180000,
            dimension: dimensionId(entity.level),
            authority: 'P1_LOCAL_ENHANCED',
            confidence: 1.0,
            summary: 'promise_task event=' + facts.event + ' target=' + facts.targetKind + ':' + facts.targetKey,
            payload: facts,
            causalRoot: state.completionKey || ''
        };
        try {
            var emitted = api.emitPerceptionFixture(idOf(entity), JSON.stringify(fixture));
            if (emitted && emitted.isSuccess && !emitted.isSuccess()) return false;
        } catch (e3) {
            console.warn('[PromiseTask] task fixture emit failed: ' + e3);
            return false;
        }
        announcedTaskEvents[key] = Date.now();
        if (!state.emittedEvents) state.emittedEvents = {};
        state.emittedEvents[eventKey] = Date.now();
        writeTask(entity, state);
        try {
            if (api.requestNpcReactionFromFixture) {
                var reaction = api.requestNpcReactionFromFixture(
                    idOf(entity), state.playerId || '', fixtureId,
                    (state.completionKey || ('promise:' + state.taskId)) + ':' + facts.event);
                if (reaction && reaction.isSuccess && !reaction.isSuccess()) {
                    console.warn('[PromiseTask] task reaction rejected: ' + reaction);
                }
            }
        } catch (e4) {
            console.warn('[PromiseTask] task reaction request failed: ' + e4);
        }
        return true;
    }

    function worksite(entity) {
        var adapter = adapterFor(entity);
        if (!adapter) return null;
        var api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (e) {}
        if (!api) {
            try { api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e2) {}
        }
        if (!api || !api.getLocation) return null;
        try {
            var p = api.getLocation(idOf(entity), adapter.locationKey);
            if (!p || p.length < 3) return null;
            var center = { x: Number(p[0]), y: Number(p[1]), z: Number(p[2]) };
            var pot = null;
            try {
                if (entity.persistentData && entity.persistentData.contains('cchat_kitchen_pot_x')) {
                    pot = {
                        x: entity.persistentData.getInt('cchat_kitchen_pot_x'),
                        y: entity.persistentData.getInt('cchat_kitchen_pot_y'),
                        z: entity.persistentData.getInt('cchat_kitchen_pot_z')
                    };
                }
            } catch (ignored) {}
            return {
                x: center.x,
                y: center.y,
                z: center.z,
                role: adapter.worksiteRole || 'recipe_processor',
                locationKey: adapter.locationKey || '',
                pot: pot || center
            };
        } catch (e3) {}
        return null;
    }

    function distanceSq(a, b) {
        if (!a || !b) return Infinity;
        var dx = Number(a.x) - Number(b.x);
        var dy = Number(a.y) - Number(b.y);
        var dz = Number(a.z) - Number(b.z);
        return dx * dx + dy * dy + dz * dz;
    }

    function dimensionId(level) {
        if (!level) return '';
        try { return text(level.dimension && level.dimension.location ? level.dimension.location() : level.dimension); } catch (e) {}
        try { return text(level.getDimension()); } catch (e2) {}
        return '';
    }

    function sameDimension(a, b) {
        if (!a || !b) return false;
        return dimensionId(a.level || a) === dimensionId(b.level || b);
    }

    function eventValue(event, key) {
        if (!event) return '';
        try {
            var value = event[key];
            return text(typeof value === 'function' ? value.call(event) : value);
        } catch (e) {}
        return '';
    }

    function contextValue(context, key) {
        if (!context) return '';
        try {
            var value = context[key];
            return text(typeof value === 'function' ? value.call(context) : value);
        } catch (e) {}
        return '';
    }

    function goto(entity, position, timeout, state) {
        if (!position) return false;
        var helper = null;
        try { if (typeof CreatureChatEvents !== 'undefined') helper = CreatureChatEvents; } catch (e) {}
        if (!helper) {
            try { helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e2) {}
        }
        try {
            if (helper && helper.gotoPosition) {
                var result = helper.gotoPosition(idOf(entity), position.x + 0.5, position.y,
                    position.z + 0.5, 1.0, 1.5, timeout || TRAVEL_TIMEOUT);
                if (state && result && result.isSuccess && result.isSuccess()) {
                    try {
                        var navigationId = result.getPayload ? result.getPayload() : result.payload;
                        if (navigationId) state.navigationId = text(navigationId);
                    } catch (ignoredNavigation) {}
                }
                return !result || !result.isSuccess || result.isSuccess();
            }
        } catch (e3) {
            console.warn('[PromiseTask] navigation start failed: ' + e3);
        }
        try {
            if (entity.navigation) return !!entity.navigation.moveTo(position.x + 0.5, position.y, position.z + 0.5, 1.0);
        } catch (e4) {}
        return false;
    }

    function navigating(entity) {
        var helper = null;
        try { if (typeof CreatureChatEvents !== 'undefined') helper = CreatureChatEvents; } catch (e) {}
        if (!helper) {
            try { helper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e2) {}
        }
        try { return !!(helper && helper.isNavigating && helper.isNavigating(idOf(entity))); } catch (e3) {}
        return false;
    }

    function stop(entity) {
        try { if (entity.navigation) entity.navigation.stop(); } catch (e) {}
        try { if (entity.tags) entity.tags.remove('cchat_waiting'); } catch (e2) {}
    }

    function targetSetFor(token, entity, player, causalRoot) {
        var entry = verifiedTargetSets[text(token)];
        if (!entry) return null;
        if (entry.generation !== SCRIPT_GENERATION || entry.expiresAt < Date.now()) {
            delete verifiedTargetSets[text(token)];
            return null;
        }
        if (entry.npcId !== idOf(entity) || entry.playerId !== idOf(player)) return null;
        // The resolver and commit action must belong to the same model turn.
        // Do not silently accept a token when one side lost its causal root;
        // that would let a stale proposal cross request boundaries.
        if (entry.causalRoot !== text(causalRoot || '')) return null;
        return entry;
    }

    function issueTargetSet(entity, player, candidates, causalRoot) {
        var ids = [];
        var entries = [];
        var seenKeys = {};
        for (var candidate of candidates || []) {
            var descriptor = candidate && typeof candidate === 'object' ? candidate : { kind: 'item', itemId: candidate };
            var kind = text(descriptor.kind || 'item').trim().toLowerCase();
            var id = text(descriptor.key || descriptor.itemId || descriptor.targetItemId).trim().toLowerCase();
            var compoundKey = kind + ':' + id;
            if (!id || seenKeys[compoundKey] || (kind === 'item' && !itemFor(id))) continue;
            if (!adapterSupportsTarget(adapterFor(entity), kind)) continue;
            seenKeys[compoundKey] = true;
            ids.push(id);
            entries.push({
                kind: kind,
                key: id,
                itemId: kind === 'item' ? id : '',
                label: text(descriptor.label || (kind === 'item' ? itemDisplayName(id) : id)).substring(0, 64),
                source: text(descriptor.source || 'catalog'),
                fulfillment: descriptor.fulfillment || ['obtain_or_craft']
            });
            if (entries.length >= 64) break;
        }
        if (!entries.length) return null;
        var token = UUID.randomUUID().toString();
        var labels = {};
        for (var candidate of candidates || []) {
            var descriptor = candidate && typeof candidate === 'object' ? candidate : { kind: 'item', itemId: candidate };
            var kind = text(descriptor.kind || 'item').trim().toLowerCase();
            var id = text(descriptor.key || descriptor.itemId || descriptor.targetItemId).trim().toLowerCase();
            if (ids.indexOf(id) !== -1 && descriptor && descriptor.label) labels[kind + ':' + id] = text(descriptor.label).substring(0, 64);
        }
        verifiedTargetSets[token] = {
            generation: SCRIPT_GENERATION,
            npcId: idOf(entity),
            playerId: idOf(player),
            causalRoot: text(causalRoot || ''),
            itemIds: ids,
            entries: entries,
            labels: labels,
            expiresAt: Date.now() + TARGET_SET_TTL
        };
        return token;
    }

    function targetItemId(parsed) {
        if (!parsed || typeof parsed !== 'object') return '';
        var target = parsed.target;
        if (target && typeof target === 'object') parsed = target;
        return text(parsed.itemId || parsed.targetItemId || parsed.outputItemId || parsed.item).trim().toLowerCase();
    }

    function targetKey(parsed) {
        if (!parsed || typeof parsed !== 'object') return '';
        var target = parsed.target;
        if (target && typeof target === 'object') parsed = target;
        return text(parsed.key || parsed.itemId || parsed.targetItemId || parsed.outputItemId || parsed.item).trim().toLowerCase();
    }

    function normalizeTarget(raw, entity, player, causalRoot) {
        var parsed = null;
        try { parsed = JSON.parse(text(raw || '{}')); } catch (ignored) { return null; }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        var token = text(parsed.candidateToken || parsed.verifiedTargetSet || parsed.targetSet).trim();
        var set = targetSetFor(token, entity, player, causalRoot);
        if (!set) return null;
        var nested = parsed.target && typeof parsed.target === 'object' ? parsed.target : parsed;
        var kind = text(parsed.kind || nested.kind || 'item').trim().toLowerCase();
        var key = targetKey(parsed);
        if (!key) return null;
        var candidate = null;
        for (var entry of set.entries || []) {
            if (entry.kind === kind && entry.key === key) { candidate = entry; break; }
        }
        // Older resolver snapshots only carried itemIds. They remain valid for
        // item targets during the migration window, but no other target kind
        // can be guessed from an old token.
        if (!candidate && kind === 'item' && set.itemIds.indexOf(key) !== -1) {
            candidate = { kind: 'item', key: key, itemId: key, label: set.labels['item:' + key] || key };
        }
        if (!candidate || !adapterSupportsTarget(adapterFor(entity), kind)) return null;
        var rawQuantity = parsed.quantity !== undefined ? parsed.quantity
            : (parsed.count !== undefined ? parsed.count : (nested.quantity !== undefined ? nested.quantity : 1));
        var quantity = Number(rawQuantity);
        if (!isFinite(quantity) || quantity < 1 || quantity > 16 || Math.floor(quantity) !== quantity) return null;
        var fulfillment = text(parsed.fulfillment || nested.fulfillment || 'obtain_or_craft').trim().toLowerCase();
        if (['obtain', 'craft', 'obtain_or_craft'].indexOf(fulfillment) === -1) return null;
        if (candidate.fulfillment && candidate.fulfillment.length
                && candidate.fulfillment.indexOf(fulfillment) === -1) return null;
        if (kind !== 'item' && !targetHandlerFor(adapterFor(entity), kind)) return null;
        var label = text(set.labels && set.labels[kind + ':' + key] || candidate.label || parsed.label || nested.label || key).trim();
        if (!label) label = key;
        return {
            key: key,
            kind: kind,
            label: label.substring(0, 64),
            candidates: [key],
            quantity: quantity,
            fulfillment: fulfillment,
            candidateToken: token
        };
    }

    function itemFor(id) {
        try { return ForgeRegistries.ITEMS.getValue(new ResourceLocation(id)); } catch (e) {}
        return null;
    }

    function outputId(recipe, server) {
        var stack = null;
        try { stack = recipe.getResultItem(server.registryAccess()); } catch (e) {}
        try { if (!stack || stack.isEmpty()) stack = recipe.getResultItem(); } catch (e2) {}
        return { id: itemId(stack), stack: stack };
    }

    // Workstations are adapters. The promise engine only advertises recipes
    // for a processor declared by the current adapter; an item with an
    // unrelated recipe type remains retrievable from storage but is never
    // “crafted” by pretending that every recipe is executable here.
    function recipeProcessor(recipe, adapter) {
        if (!recipe) return '';
        var className = '';
        var typeKey = '';
        try { className = text(recipe.getClass && recipe.getClass().getName()).toLowerCase(); } catch (e) {}
        try {
            var type = recipe.getType ? recipe.getType() : null;
            typeKey = type && type.toString ? text(type.toString()).toLowerCase() : '';
        } catch (e2) {}
        for (var descriptor of processorDescriptors(adapter)) {
            var classHints = descriptor.classHints || [];
            var typeHints = descriptor.typeHints || [];
            var classMatch = false;
            var typeMatch = false;
            for (var classHint of classHints) if (className.indexOf(String(classHint).toLowerCase()) !== -1) classMatch = true;
            for (var typeHint of typeHints) if (typeKey.indexOf(String(typeHint).toLowerCase()) !== -1) typeMatch = true;
            if (classMatch || typeMatch) return descriptor.id;
        }
        return '';
    }

    function processorForRecipe(recipe, adapter) {
        var id = recipeProcessor(recipe, adapter);
        return id ? processorDescriptor(adapter, id) : null;
    }

    function supportedProcessorIds(adapter) {
        var ids = [];
        for (var descriptor of processorDescriptors(adapter)) {
            if (descriptor && descriptor.id && ids.indexOf(descriptor.id) === -1) ids.push(descriptor.id);
        }
        return ids;
    }

    function collectionValues(collection) {
        var result = [];
        if (!collection) return result;
        try {
            if (typeof collection.values === 'function') {
                for (var value of collection.values()) result.push(value);
                return result;
            }
        } catch (e) {}
        try {
            var size = typeof collection.size === 'function' ? collection.size() : collection.length;
            for (var i = 0; i < size; i++) result.push(typeof collection.get === 'function' ? collection.get(i) : collection[i]);
        } catch (e2) {}
        return result;
    }

    function appendRecipeValues(value, result, depth) {
        if (!value || result.length >= 4096 || depth > 5) return;
        var recipe = recipeValue(value);
        if (recipe && recipe.getIngredients) {
            result.push(value);
            return;
        }
        try {
            if (typeof value.values === 'function') {
                for (var nested of collectionValues(value.values())) appendRecipeValues(nested, result, depth + 1);
                return;
            }
        } catch (e) {}
        try {
            if (typeof value.iterator === 'function') {
                var iterator = value.iterator();
                while (iterator.hasNext() && result.length < 4096) appendRecipeValues(iterator.next(), result, depth + 1);
            }
        } catch (e2) {}
    }

    function recipeList(server) {
        var manager = null;
        try { manager = server.getRecipeManager ? server.getRecipeManager() : server.recipeManager; } catch (e) {}
        if (!manager) return [];
        var result = [];
        try { appendRecipeValues(manager.getRecipes(), result, 0); } catch (e2) {}
        if (result.length) return result;
        try { appendRecipeValues(manager.recipes, result, 0); } catch (e3) {}
        return result;
    }

    function itemDisplayName(id) {
        var item = itemFor(id);
        if (!item) return id;
        try {
            var stack = new ItemStackClass(item, 1);
            if (stack.getHoverName) return text(stack.getHoverName().getString());
        } catch (e) {}
        return id;
    }

    function recipeOutputCatalog(server, adapter) {
        var result = [];
        var seen = {};
        for (var holder of recipeList(server)) {
            var recipe = recipeValue(holder);
            if (!recipe || !recipe.getIngredients) continue;
            var processor = recipeProcessor(recipe, adapter);
            if (!processor) continue;
            var out = outputId(recipe, server);
            if (!out.id || seen[out.id]) continue;
            seen[out.id] = true;
            result.push({ kind: 'item', key: out.id, itemId: out.id, label: itemDisplayName(out.id), source: 'recipe', processor: processor,
                fulfillment: ['craft', 'obtain_or_craft'] });
            if (result.length >= 64) break;
        }
        result.sort(function (a, b) { return a.itemId < b.itemId ? -1 : (a.itemId > b.itemId ? 1 : 0); });
        return result;
    }

    function poolItemCatalog(entity) {
        var result = [];
        var seen = {};
        for (var entry of poolValues(poolFor(entity))) {
            var id = recordItemId(entry.record);
            if (!id || seen[id] || !itemFor(id)) continue;
            seen[id] = true;
            result.push({ kind: 'item', key: id, itemId: id, label: itemDisplayName(id), source: 'npc_storage',
                fulfillment: ['obtain', 'obtain_or_craft'] });
            if (result.length >= 64) break;
        }
        return result;
    }

    function storageItemCatalog(level, center) {
        var result = [];
        var seen = {};
        if (!level || !center) return result;
        for (var x = Math.floor(center.x) - SEARCH_RADIUS; x <= Math.floor(center.x) + SEARCH_RADIUS; x++) {
            for (var y = Math.floor(center.y) - 3; y <= Math.floor(center.y) + 3; y++) {
                for (var z = Math.floor(center.z) - SEARCH_RADIUS; z <= Math.floor(center.z) + SEARCH_RADIUS; z++) {
                    var be = null;
                    try { be = level.getBlockEntity(new BlockPos(x, y, z)); } catch (e) {}
                    var inventory = blockInventory(be);
                    if (!inventory) continue;
                    var size = inventorySize(inventory);
                    for (var i = 0; i < size; i++) {
                        var id = itemId(inventoryStack(inventory, i));
                        if (!id || seen[id] || !itemFor(id)) continue;
                        seen[id] = true;
                        result.push({ kind: 'item', key: id, itemId: id, label: itemDisplayName(id), source: 'worksite_storage',
                            fulfillment: ['obtain', 'obtain_or_craft'] });
                        if (result.length >= 64) return result;
                    }
                }
            }
        }
        return result;
    }

    function mergeTargetCatalog(entity, player) {
        var all = [];
        var seen = {};
        var adapter = adapterFor(entity);
        var worksiteLocation = worksite(entity);
        var sources = poolItemCatalog(entity)
            .concat(storageItemCatalog(entity.level, worksiteLocation))
            .concat(recipeOutputCatalog(serverOf(), adapter));
        for (var kind of (adapter && adapter.targetKinds || [])) {
            if (String(kind).toLowerCase() === 'item') continue;
            var handler = targetHandlerFor(adapter, kind);
            if (!handler || typeof handler.catalog !== 'function') continue;
            try {
                var extra = handler.catalog(entity, player, worksiteLocation);
                if (extra && typeof extra.length === 'number') {
                    for (var extraIndex = 0; extraIndex < extra.length && extraIndex < 64; extraIndex++) {
                        sources.push(extra[extraIndex]);
                    }
                }
            } catch (e) {
                console.warn('[PromiseTask] target catalog handler failed: ' + e);
            }
        }
        var inv = player ? playerInventory(player) : null;
        if (inv) {
            var size = inventorySize(inv);
            for (var i = 0; i < size; i++) {
                var id = itemId(inventoryStack(inv, i));
                if (id && !seen[id] && itemFor(id)) sources.push({ kind: 'item', key: id, itemId: id,
                    label: itemDisplayName(id), source: 'player_inventory', fulfillment: ['obtain', 'obtain_or_craft'] });
            }
        }
        for (var candidate of sources) {
            if (!candidate) continue;
            var candidateKey = text(candidate.key || candidate.itemId).trim().toLowerCase();
            var candidateKind = text(candidate.kind || 'item').trim().toLowerCase();
            if (!candidateKey || seen[candidateKind + ':' + candidateKey]) continue;
            seen[candidateKind + ':' + candidateKey] = true;
            all.push(candidate);
            if (all.length >= 64) break;
        }
        all.sort(function (a, b) {
            var aKey = (a.kind || 'item') + ':' + (a.key || a.itemId || '');
            var bKey = (b.kind || 'item') + ':' + (b.key || b.itemId || '');
            return aKey < bKey ? -1 : (aKey > bKey ? 1 : 0);
        });
        return all;
    }

    function recipeValue(holder) {
        try { return holder.value(); } catch (e) {}
        try { return holder.value; } catch (e2) {}
        return holder;
    }

    function ingredientAlternatives(ingredient) {
        var stacks = [];
        try { stacks = collectionValues(ingredient.getItems()); } catch (e) {}
        var ids = [];
        for (var stack of stacks) {
            var id = itemId(stack);
            if (id && ids.indexOf(id) === -1) ids.push(id);
        }
        return ids;
    }

    function discoverRecipe(server, target, adapter) {
        var recipes = recipeList(server);
        for (var holder of recipes) {
            var recipe = recipeValue(holder);
            if (!recipe || !recipe.getIngredients) continue;
            var processor = recipeProcessor(recipe, adapter);
            if (!processor) continue;
            var out = outputId(recipe, server);
            if (!out.id || target.candidates.indexOf(out.id) === -1) continue;
            var ingredients = [];
            var containerItemId = '';
            try {
                var container = recipe.getContainerItem();
                containerItemId = itemId(container);
            } catch (e0) {}
            if (!containerItemId) {
                try { containerItemId = itemId(recipe.getOutputContainer()); } catch (e1) {}
            }
            if (!containerItemId) {
                try { containerItemId = itemId(recipe.getContainer()); } catch (e2) {}
            }
            try {
                for (var ingredient of collectionValues(recipe.getIngredients())) {
                    var alternatives = ingredientAlternatives(ingredient);
                    if (alternatives.length) ingredients.push({
                        alternatives: alternatives,
                        count: 1,
                        container: !!(containerItemId && alternatives.indexOf(containerItemId) !== -1)
                    });
                }
            } catch (e) {}
            if (!ingredients.length) continue;
            var hasContainer = false;
            for (var ingredientEntry of ingredients) {
                if (ingredientEntry.container) { hasContainer = true; break; }
            }
            if (containerItemId && !hasContainer) ingredients.push({ alternatives: [containerItemId], count: 1, container: true });
            return { id: out.id, processor: processor, ingredients: ingredients, containerItemId: containerItemId };
        }
        return null;
    }

    function recordItemId(record) {
        try { return text(record.itemId); } catch (e) {}
        return '';
    }

    function poolFor(entity) {
        if (!GiftPoolManager) return null;
        try { return GiftPoolManager.getInstance().getOrCreatePool(idOf(entity)); } catch (e) {}
        return null;
    }

    function poolValues(pool) {
        var values = [];
        if (!pool) return values;
        try {
            var size = typeof pool.size === 'function' ? pool.size() : pool.length;
            for (var i = 0; i < size; i++) values.push({ index: i, record: typeof pool.get === 'function' ? pool.get(i) : pool[i] });
        } catch (e) {}
        return values;
    }

    function countPool(entity, wanted) {
        var total = 0;
        for (var entry of poolValues(poolFor(entity))) {
            if (entry.record && recordItemId(entry.record) === wanted) total += Number(entry.record.count || 1);
        }
        return total;
    }

    function takePool(entity, wanted, amount) {
        var pool = poolFor(entity);
        if (!pool || !GiftPoolManager) return null;
        var need = amount;
        var result = null;
        for (var entry of poolValues(pool)) {
            var record = entry.record;
            if (!record || recordItemId(record) !== wanted) continue;
            var count = Math.min(need, Number(record.count || 1));
            try {
                var chosen = record;
                if (count < Number(record.count || 1)) {
                    record.count = Number(record.count || 1) - count;
                    chosen = new (Java.loadClass('com.owlmaddie.items.GiftRecord'))(
                        wanted, count, record.displayName || wanted, record.snbt || '', record.sourcePlayer || 'self_promise', Date.now());
                } else if (typeof pool.remove === 'function') {
                    chosen = pool.remove(entry.index);
                } else {
                    continue;
                }
                result = GiftPoolManager.giftRecordToStack(chosen);
                if (result && !result.isEmpty()) {
                    result.setCount(count);
                    try { GiftPoolManager.getInstance().save(serverOf()); } catch (ignored) {}
                    return result;
                }
            } catch (e) {}
            need -= count;
            if (need <= 0) break;
        }
        return result;
    }

    function inventorySize(inventory) {
        try { return Number(inventory.getContainerSize()); } catch (e) {}
        try { return Number(inventory.getSlots()); } catch (e2) {}
        try { return Number(inventory.size); } catch (e3) {}
        return 0;
    }

    function inventoryStack(inventory, index) {
        try { return inventory.getItem(index); } catch (e) {}
        try { return inventory.getStackInSlot(index); } catch (e2) {}
        return null;
    }

    function decrementInventory(inventory, index, amount) {
        try {
            var extracted = inventory.removeItem(index, amount);
            if (extracted && !extracted.isEmpty()) return extracted;
        } catch (e) {}
        try {
            var extracted = inventory.extractItem(index, amount, false);
            if (extracted && !extracted.isEmpty()) return extracted;
        } catch (e2) {}
        var stack = inventoryStack(inventory, index);
        if (!stack || stackCount(stack) < amount) return null;
        var result = copyOne(stack);
        try { result.setCount(amount); } catch (e3) {}
        var left = stackCount(stack) - amount;
        try {
            if (left <= 0) inventory.setItem(index, emptyStack());
            else { stack.setCount(left); inventory.setItem(index, stack); }
            return result;
        } catch (e4) {}
        try {
            if (left <= 0) inventory.setStackInSlot(index, emptyStack());
            else { stack.setCount(left); inventory.setStackInSlot(index, stack); }
            return result;
        } catch (e5) {}
        return null;
    }

    function countInventory(inventory, wanted) {
        var total = 0;
        var size = inventorySize(inventory);
        for (var i = 0; i < size; i++) {
            var stack = inventoryStack(inventory, i);
            if (stack && itemId(stack) === wanted) total += stackCount(stack);
        }
        return total;
    }

    function playerInventory(player) {
        try { return player.getInventory(); } catch (e) {}
        try { return player.inventory; } catch (e2) {}
        return null;
    }

    function blockInventory(blockEntity) {
        if (!blockEntity) return null;
        try { if (blockEntity.getInventory) return blockEntity.getInventory(); } catch (e) {}
        if (inventorySize(blockEntity) > 0) return blockEntity;
        return null;
    }

    function scanStorage(level, center, wanted, extract, amount) {
        if (!level || !center) return null;
        var requested = Math.max(1, Number(amount || 1));
        for (var x = Math.floor(center.x) - SEARCH_RADIUS; x <= Math.floor(center.x) + SEARCH_RADIUS; x++) {
            for (var y = Math.floor(center.y) - 3; y <= Math.floor(center.y) + 3; y++) {
                for (var z = Math.floor(center.z) - SEARCH_RADIUS; z <= Math.floor(center.z) + SEARCH_RADIUS; z++) {
                    var be = null;
                    try { be = level.getBlockEntity(new BlockPos(x, y, z)); } catch (e) {}
                    var inventory = blockInventory(be);
                    if (!inventory) continue;
                    if (countInventory(inventory, wanted) <= 0) continue;
                    if (!extract) return { x: x, y: y, z: z, inventory: inventory };
                    var size = inventorySize(inventory);
                    for (var i = 0; i < size; i++) {
                        var stack = inventoryStack(inventory, i);
                        if (stack && itemId(stack) === wanted && stackCount(stack) > 0) {
                            var extracted = decrementInventory(inventory, i, Math.min(requested, stackCount(stack)));
                            if (extracted) return { stack: extracted, x: x, y: y, z: z };
                        }
                    }
                }
            }
        }
        return null;
    }

    function storageCount(level, center, wanted) {
        if (!level || !center) return 0;
        var total = 0;
        for (var x = Math.floor(center.x) - SEARCH_RADIUS; x <= Math.floor(center.x) + SEARCH_RADIUS; x++) {
            for (var y = Math.floor(center.y) - 3; y <= Math.floor(center.y) + 3; y++) {
                for (var z = Math.floor(center.z) - SEARCH_RADIUS; z <= Math.floor(center.z) + SEARCH_RADIUS; z++) {
                    var be = null;
                    try { be = level.getBlockEntity(new BlockPos(x, y, z)); } catch (e) {}
                    var inventory = blockInventory(be);
                    if (inventory) total += countInventory(inventory, wanted);
                }
            }
        }
        return total;
    }

    function availableCount(entity, player, center, wanted) {
        var total = countPool(entity, wanted);
        var inv = player ? playerInventory(player) : null;
        if (inv && sameDimension(entity, player) && distanceSq(player, entity) <= 36.0) total += countInventory(inv, wanted);
        total += storageCount(entity.level, center, wanted);
        return total;
    }

    function chooseIngredients(entity, player, state) {
        var selected = [];
        for (var ingredient of state.recipe.ingredients) {
            var chosen = '';
            var best = -1;
            for (var candidate of ingredient.alternatives) {
                var count = availableCount(entity, player, state.worksite, candidate);
                if (count > best) { best = count; chosen = candidate; }
            }
            if (chosen) selected.push({ itemId: chosen, count: ingredient.count || 1, container: !!ingredient.container });
        }
        return selected;
    }

    function missingIngredients(entity, player, state) {
        var selected = chooseIngredients(entity, player, state);
        var missing = [];
        for (var item of selected) {
            var have = availableCount(entity, player, state.worksite, item.itemId);
            if (have < item.count) missing.push({ itemId: item.itemId, count: item.count - have });
        }
        return { selected: selected, missing: missing };
    }

    function takeIngredient(entity, player, state, item) {
        var stack = takePool(entity, item.itemId, item.count);
        if (stack) return stack;
        var storage = scanStorage(entity.level, state.worksite, item.itemId, true, item.count);
        if (storage && storage.stack) return storage.stack;
        if (player && distanceSq(player, entity) <= 36.0) {
            var inv = playerInventory(player);
            if (inv) return decrementInventory(inv, findInventorySlot(inv, item.itemId), item.count);
        }
        return null;
    }

    function findInventorySlot(inventory, wanted) {
        var size = inventorySize(inventory);
        for (var i = 0; i < size; i++) {
            var stack = inventoryStack(inventory, i);
            if (stack && itemId(stack) === wanted && stackCount(stack) > 0) return i;
        }
        return -1;
    }

    function ftbTask(server, player, state) {
        if (!FTBQuestsAPI || !ItemTaskClass || !QuestClass || !player) return false;
        try {
            var file = FTBQuestsAPI.api().getQuestFile(true);
            var chapters = file.getAllChapters();
            if (!chapters || chapters.size() <= 0) return false;
            var chapter = chapters.get(0);
            var quest = new QuestClass(file.newID(), chapter);
            quest.setRawTitle(state.target.label);
            chapter.addQuest(quest);
            for (var req of state.required) {
                var item = itemFor(req.itemId);
                if (!item) continue;
                var stack = new ItemStackClass(item, Math.max(1, req.count));
                var task = new ItemTaskClass(file.newID(), quest);
                task.setStackAndCount(stack, Math.max(1, req.count));
                if (Tristate && Tristate.FALSE && task.setConsumeItems) task.setConsumeItems(Tristate.FALSE);
                quest.addTask(task);
                if (!state.ftbTaskIds) state.ftbTaskIds = [];
                state.ftbTaskIds.push(Number(task.id));
                if (!state.ftbItemTaskIds) state.ftbItemTaskIds = [];
                state.ftbItemTaskIds.push(Number(task.id));
            }
            if (CheckmarkTaskClass) {
                var handoff = new CheckmarkTaskClass(file.newID(), quest);
                quest.addTask(handoff);
                if (!state.ftbTaskIds) state.ftbTaskIds = [];
                state.ftbTaskIds.push(Number(handoff.id));
            }
            file.refreshIDMap();
            file.markDirty();
            try { if (file.refreshGui) file.refreshGui(); } catch (ignoredGui) {}
            var data = file.getOrCreateTeamData(player);
            var now = new (Java.loadClass('java.util.Date'))();
            data.setStarted(quest.id, now);
            for (var task of quest.getTasksAsList()) data.setStarted(task.id, now);
            data.markDirty();
            state.ftbQuestId = Number(quest.id);
            console.info('[PromiseTask] FTB quest created quest=' + state.ftbQuestId);
            return true;
        } catch (e) {
            console.warn('[PromiseTask] FTB bridge unavailable; local task remains authoritative: ' + e);
            return false;
        }
    }

    function completeFtb(server, player, state, entity) {
        if (!FTBQuestsAPI || !state || !player || !state.ftbTaskIds || state.ftbCompleted) return;
        try {
            var file = FTBQuestsAPI.api().getQuestFile(true);
            var data = file.getOrCreateTeamData(player);
            for (var id of state.ftbTaskIds) {
                var task = file.getTask(Number(id));
                if (task) data.markTaskCompleted(task);
            }
            data.markDirty();
            state.ftbCompleted = true;
            if (entity) writeTask(entity, state);
        } catch (e) { console.warn('[PromiseTask] FTB task completion sync failed: ' + e); }
    }

    function completeFtbMaterials(server, player, state, entity) {
        if (!FTBQuestsAPI || !state || !player || !state.ftbItemTaskIds || state.ftbMaterialsCompleted) return;
        try {
            var file = FTBQuestsAPI.api().getQuestFile(true);
            var data = file.getOrCreateTeamData(player);
            for (var id of state.ftbItemTaskIds) {
                var task = file.getTask(Number(id));
                if (task) data.markTaskCompleted(task);
            }
            data.markDirty();
            state.ftbMaterialsCompleted = true;
            if (entity) writeTask(entity, state);
        } catch (e) { console.warn('[PromiseTask] FTB material task completion sync failed: ' + e); }
    }

    function holdResult(entity, stack) {
        if (!stack || stack.isEmpty()) return false;
        var current = hand(entity);
        if (current && !current.isEmpty()) {
            var stored = false;
            try {
                if (GiftPoolManager) {
                    var pool = poolFor(entity);
                    var record = GiftPoolManager.stackToGiftRecord(current, 'self_promise');
                    if (record && pool && pool.add) { pool.add(record); stored = true; }
                }
            } catch (e) {}
            if (!stored) return false;
        }
        return setHand(entity, stack);
    }

    function harvestPot(level, pot, wantedId, wantedCount) {
        if (!level || !pot) return null;
        var be = null;
        try { be = level.getBlockEntity(new BlockPos(Math.floor(pot.x), Math.floor(pot.y), Math.floor(pot.z))); } catch (e) {}
        var inventory = blockInventory(be);
        if (!inventory) return null;
        for (var slot of [8, 6]) {
            var stack = inventoryStack(inventory, slot);
            if (stack && !stack.isEmpty() && stackCount(stack) > 0
                && (!wantedId || itemId(stack) === wantedId)) {
                var extracted = decrementInventory(inventory, slot,
                    Math.min(stackCount(stack), Math.max(1, Number(wantedCount || 1))));
                if (extracted) return extracted;
            }
        }
        return null;
    }

    function setupProcessor(entity, state, stacks, containerStack) {
        var adapter = adapterFor(entity);
        var descriptor = processorDescriptor(adapter, state.recipe && state.recipe.processor);
        if (!descriptor || typeof descriptor.setup !== 'function') return false;
        return !!descriptor.setup(entity, state, stacks, containerStack);
    }

    function harvestProcessor(entity, state, wantedCount) {
        var adapter = adapterFor(entity);
        var descriptor = processorDescriptor(adapter, state.recipe && state.recipe.processor);
        if (!descriptor || typeof descriptor.harvest !== 'function') return null;
        return descriptor.harvest(entity.level, state.worksite && state.worksite.pot || state.worksite,
            state.recipe.id, wantedCount, entity, state);
    }

    function setupPot(entity, state, stacks, containerStack) {
        if (!state.recipe || !processorDescriptor(adapterFor(entity), state.recipe.processor)) return false;
        var pot = state.worksite.pot;
        var be = null;
        try { be = entity.level.getBlockEntity(new BlockPos(Math.floor(pot.x), Math.floor(pot.y), Math.floor(pot.z))); } catch (e) {}
        var inventory = blockInventory(be);
        if (!inventory) return false;
        try {
            var below = new BlockPos(Math.floor(pot.x), Math.floor(pot.y) - 1, Math.floor(pot.z));
            var blockState = entity.level.getBlockState(below);
            var props = Java.loadClass('net.minecraft.world.level.block.state.properties.BlockStateProperties');
            if (props && blockState.hasProperty(props.LIT) && !blockState.getValue(props.LIT)) {
                entity.level.setBlock(below, blockState.setValue(props.LIT, true), 3);
            }
        } catch (ignored) {}
        for (var i = 0; i < stacks.length; i++) {
            try { inventory.setStackInSlot(i, stacks[i]); } catch (e2) {
                try { inventory.setItem(i, stacks[i]); } catch (e3) { return false; }
            }
        }
        try {
            if (containerStack) {
                try { inventory.setStackInSlot(7, containerStack); } catch (e4) { inventory.setItem(7, containerStack); }
            }
            if (be.setChanged) be.setChanged();
        } catch (e5) {}
        return true;
    }

    function restoreMaterials(entity, collected) {
        if (!GiftPoolManager || !collected || !collected.length) return;
        for (var entry of collected) {
            var stack = entry && entry.stack;
            if (!stack || stack.isEmpty()) continue;
            try {
                GiftPoolManager.getInstance().addGiftRaw(
                    idOf(entity), itemId(stack), stackCount(stack), '', 'promise_material');
            } catch (e) {}
        }
        try { GiftPoolManager.getInstance().save(serverOf()); } catch (ignored) {}
    }

    function storeProduced(entity, stack) {
        if (!entity || !stack || stack.isEmpty() || !GiftPoolManager) return false;
        try {
            var count = stackCount(stack);
            if (count <= 0) return false;
            GiftPoolManager.getInstance().addGiftRaw(
                idOf(entity), itemId(stack), count, '', 'promise_output');
            GiftPoolManager.getInstance().save(serverOf());
            return true;
        } catch (e) {
            console.warn('[PromiseTask] produced item storage failed: ' + e);
            return false;
        }
    }

    function beginProcessing(entity, state, player, currentTick) {
        var plan = missingIngredients(entity, player, state);
        if (plan.missing.length) return false;
        var stacks = [];
        var containerStack = null;
        var collected = [];
        for (var item of plan.selected) {
            var stack = takeIngredient(entity, player, state, item);
            if (!stack) {
                restoreMaterials(entity, collected);
                return false;
            }
            collected.push({ item: item, stack: stack });
            if (item.container) containerStack = stack;
            else stacks.push(stack);
        }
        stop(entity);
        try { if (entity.tags) { entity.tags.add(PROMISE_TAG); entity.tags.add('cchat_waiting'); } } catch (e) {}
        if (!setupProcessor(entity, state, stacks, containerStack)) {
            restoreMaterials(entity, collected);
            fail(entity, state, 'WORKSTATION_UNAVAILABLE');
            return false;
        }
        state.stage = 'processing';
        state.processDeadline = currentTick + PROCESS_TIMEOUT;
        // Read-only compatibility for older saved/debug snapshots.
        state.cookDeadline = state.processDeadline;
        state.deadline = currentTick + PROCESS_TIMEOUT + DELIVERY_TIMEOUT;
        state.nextProbe = currentTick;
        writeTask(entity, state);
        completeFtbMaterials(serverOf(), player, state, entity);
        emitTaskEvent(entity, state, 'PROCESSING_STARTED', {
            workstation: state.worksiteRole || 'recipe_processor',
            processor: state.recipe.processor || ''
        });
        return true;
    }

    // Compatibility alias for integrations written against the first Reimu
    // adapter. It is intentionally private; the persisted stage is generic.
    function beginCooking(entity, state, player, currentTick) {
        return beginProcessing(entity, state, player, currentTick);
    }

    function dropTowards(entity, stack, player) {
        if (!stack || stack.isEmpty()) return false;
        var dropped = null;
        try { if (entity.spawnAtLocation) dropped = entity.spawnAtLocation(stack, 0.3); } catch (e) {}
        if (!dropped) {
            try {
                dropped = entity.level.createEntity('minecraft:item');
                dropped.setPos(entity.x, entity.y + 1.2, entity.z);
                dropped.item = stack;
                dropped.spawn();
            } catch (e2) {}
        }
        if (!dropped) return false;
        setHand(entity, emptyStack());
        try {
            var dx = player.x - entity.x;
            var dz = player.z - entity.z;
            var d = Math.sqrt(dx * dx + dz * dz) || 1;
            dropped.setDeltaMovement(dx / d * 0.35, 0.2, dz / d * 0.35);
            if (dropped.setPickUpDelay) dropped.setPickUpDelay(10);
        } catch (e3) {}
        return true;
    }

    function fail(entity, state, reasonCode) {
        stop(entity);
        if (state) {
            state.stage = 'failed';
            state.failureCode = reasonCode || 'TASK_FAILED';
            emitTaskEvent(entity, state, 'FAILED', { reasonCode: reasonCode || 'TASK_FAILED' });
        }
        clearTask(entity, state);
    }

    function complete(entity, state, player) {
        stop(entity);
        if (state.rewardStage === 'delivered') {
            clearTask(entity, state);
            return;
        }
        state.rewardStage = 'pending';
        writeTask(entity, state);
        completeFtb(serverOf(), player, state, entity);
        state.rewardStage = 'delivered';
        writeTask(entity, state);
        emitTaskEvent(entity, state, 'DELIVERED', { completionKey: state.completionKey || '' });
        clearTask(entity, state);
    }

    function takeExistingTarget(entity, state) {
        var quantity = Math.max(1, Number(state.target && state.target.quantity || 1));
        for (var candidate of state.target.candidates || []) {
            var remaining = quantity;
            var parts = [];
            while (remaining > 0) {
                var part = takePool(entity, candidate, remaining);
                if (!part) {
                    var found = scanStorage(entity.level, state.worksite, candidate, true, remaining);
                    part = found && found.stack;
                }
                if (!part || stackCount(part) <= 0) break;
                parts.push(part);
                remaining -= stackCount(part);
            }
            if (remaining <= 0 && parts.length) {
                var result = copyOne(parts[0]);
                try { result.setCount(quantity); } catch (e) {}
                return result;
            }
            restoreMaterials(entity, parts.map(function (stack) { return { stack: stack }; }));
        }
        return null;
    }

    function startTask(entity, player, rawTarget, source, causalRoot) {
        var adapter = adapterFor(entity);
        if (!adapter || !player) return rejectProposal(entity, player, source, causalRoot, 'INVALID_SCOPE', 'invalid target');
        if (!sameDimension(entity, player)) return rejectProposal(entity, player, source, causalRoot,
            'PLAYER_DIMENSION_CHANGED', 'player is in another dimension');
        if (distanceSq(entity, player) > COMMIT_DISTANCE_SQ) return rejectProposal(entity, player, source, causalRoot,
            'PLAYER_OUT_OF_RANGE', 'player is out of range');
        var target = normalizeTarget(rawTarget, entity, player, causalRoot);
        if (!target) return rejectProposal(entity, player, source, causalRoot,
            'TARGET_NOT_VERIFIED', 'target must be a current verified candidate');
        var existing = readTask(entity);
        if (existing && existing.target && existing.playerId === idOf(player) && existing.target.key === target.key) {
            return { success: true, detail: 'promise already active' };
        }
        if (existing) return rejectProposal(entity, player, source, causalRoot,
            'TASK_ALREADY_ACTIVE', 'npc already owns another promise task');
        var tick = currentTick();
        var state = {
            version: 4,
            taskId: UUID.randomUUID().toString(),
            completionKey: 'promise:' + idOf(entity) + ':' + idOf(player) + ':' + target.key + ':' + Date.now(),
            scriptGeneration: SCRIPT_GENERATION,
            stage: 'going_worksite',
            createdAt: Date.now(),
            npcId: idOf(entity),
            playerId: idOf(player),
            target: { key: target.key, kind: target.kind, label: target.label, candidates: target.candidates,
                quantity: target.quantity, fulfillment: target.fulfillment },
            producedCount: 0,
            remainingQuantity: target.quantity,
            adapterId: adapter.id || '',
            worksiteRole: adapter.worksiteRole || 'recipe_processor',
            source: source || 'action',
            worksite: null,
            worksiteDimension: dimensionId(entity.level),
            recipe: null,
            required: [],
            ftbTaskIds: [],
            ftbItemTaskIds: [],
            ftbMaterialsCompleted: false,
            ftbCompleted: false,
            emittedEvents: {},
            deadline: tick + DELIVERY_TIMEOUT,
            travelDeadline: tick + TRAVEL_TIMEOUT
        };
        forgetTerminalResult(entity);
        var location = worksite(entity);
        if (!location) {
            fail(entity, state, 'WORKSITE_UNAVAILABLE');
            return { success: false, detail: 'worksite not found' };
        }
        state.worksite = location;
        writeTask(entity, state);
        delete verifiedTargetSets[target.candidateToken];
        try { if (entity.tags) entity.tags.add(PROMISE_TAG); } catch (e) {}
        emitTaskEvent(entity, state, 'ACCEPTED', { source: source || 'action' });
        var distance = distanceSq(entity, location);
        if (distance <= 6.25) arriveWorksite(entity, state, tick);
        else if (!goto(entity, location, TRAVEL_TIMEOUT, state)) fail(entity, state, 'NAVIGATION_TO_WORKSITE_FAILED');
        else writeTask(entity, state);
        return { success: true, detail: 'promise accepted' };
    }

    function arriveWorksite(entity, state, currentTick) {
        if (!state || state.stage !== 'going_worksite') return;
        stop(entity);
        if (state.target && state.target.kind !== 'item') {
            var targetHandler = targetHandlerFor(adapterFor(entity), state.target.kind);
            if (!targetHandler || typeof targetHandler.start !== 'function') {
                fail(entity, state, 'TARGET_KIND_HANDLER_UNAVAILABLE');
                return;
            }
            state.stage = 'handler';
            state.deadline = currentTick + DELIVERY_TIMEOUT;
            writeTask(entity, state);
            try {
                var started = targetHandler.start(entity, state, playerById(state.playerId), currentTick, {
                    emit: emitTaskEvent,
                    fail: fail,
                    complete: complete,
                    goto: goto,
                    stop: stop
                });
                if (started === false) fail(entity, state, 'TARGET_HANDLER_START_FAILED');
                else if (activeTasks[idOf(entity)] !== state) return;
                else if (started && started.failed) fail(entity, state, started.failureCode || 'TARGET_HANDLER_START_FAILED');
                else if (started && started.completed) complete(entity, state, playerById(state.playerId));
                else if (started && started.stage) {
                    state.stage = text(started.stage).substring(0, 64);
                    writeTask(entity, state);
                }
            } catch (handlerError) {
                console.warn('[PromiseTask] target handler start failed: ' + handlerError);
                fail(entity, state, 'TARGET_HANDLER_EXCEPTION');
            }
            return;
        }
        var existing = state.target.fulfillment === 'craft' ? null : takeExistingTarget(entity, state);
        if (existing) {
            if (!holdResult(entity, existing)) { fail(entity, state, 'TARGET_HOLD_FAILED'); return; }
            state.stage = 'going_player';
            state.deliveryDeadline = currentTick + DELIVERY_TIMEOUT;
            state.travelDeadline = currentTick + TRAVEL_TIMEOUT;
            state.deadline = state.deliveryDeadline;
            writeTask(entity, state);
            emitTaskEvent(entity, state, 'EXISTING_TARGET_FOUND', { source: 'worksite_storage' });
            navigatePlayer(entity, state, currentTick);
            return;
        }
        state.recipe = discoverRecipe(serverOf(), state.target, adapterFor(entity));
        if (state.target.fulfillment === 'obtain') {
            fail(entity, state, 'TARGET_NOT_AVAILABLE');
            return;
        }
        if (!state.recipe) { fail(entity, state, 'RECIPE_UNAVAILABLE'); return; }
        var player = playerById(state.playerId);
        var plan = missingIngredients(entity, player, state);
        state.required = plan.selected.map(item => ({ itemId: item.itemId, count: item.count }));
        state.stage = 'waiting_materials';
        state.materialDeadline = currentTick + MATERIAL_TIMEOUT;
        writeTask(entity, state);
        if (plan.missing.length) {
            ftbTask(serverOf(), player, state);
            writeTask(entity, state);
            emitTaskEvent(entity, state, 'MATERIALS_REQUIRED', {
                missing: plan.missing.map(function (item) {
                    return { itemId: item.itemId, count: item.count };
                }).slice(0, 32)
            });
        } else {
            beginProcessing(entity, state, player, currentTick);
        }
    }

    function navigatePlayer(entity, state, currentTick) {
        var player = playerById(state.playerId);
        if (!player) return;
        if (distanceSq(entity, player) <= 9.0) return;
        if (goto(entity, player, TRAVEL_TIMEOUT, state)) {
            state.travelDeadline = currentTick + TRAVEL_TIMEOUT;
            writeTask(entity, state);
        }
    }

    function tickTask(entity, state, server, tick) {
        if (!state.target || !state.playerId || !state.worksite) {
            fail(entity, state, 'INVALID_TASK_STATE');
            return;
        }
        var player = playerById(state.playerId);
        if (state.worksiteDimension && state.worksiteDimension !== dimensionId(entity.level)) {
            fail(entity, state, 'WORKSITE_DIMENSION_CHANGED');
            return;
        }
        if (state.target.kind !== 'item' && state.stage !== 'going_worksite') {
            var targetHandler = targetHandlerFor(adapterFor(entity), state.target.kind);
            if (!targetHandler || typeof targetHandler.tick !== 'function') {
                fail(entity, state, 'TARGET_KIND_HANDLER_UNAVAILABLE');
                return;
            }
            try {
                var progress = targetHandler.tick(entity, state, player, server, tick, {
                    emit: emitTaskEvent,
                    fail: fail,
                    complete: complete,
                    goto: goto,
                    stop: stop
                });
                if (progress && progress.failed) fail(entity, state, progress.failureCode || 'TARGET_HANDLER_FAILED');
                else if (progress && progress.completed) complete(entity, state, player);
                else if (activeTasks[idOf(entity)] !== state) return;
                else if (progress && progress.stage && progress.stage !== state.stage) {
                    state.stage = text(progress.stage).substring(0, 64);
                    writeTask(entity, state);
                }
            } catch (handlerTickError) {
                console.warn('[PromiseTask] target handler tick failed: ' + handlerTickError);
                fail(entity, state, 'TARGET_HANDLER_EXCEPTION');
            }
            return;
        }
        if (state.stage === 'going_worksite') {
            if (distanceSq(entity, state.worksite) <= 6.25) { arriveWorksite(entity, state, tick); return; }
            if (!navigating(entity) && (!state.travelDeadline || tick >= state.travelDeadline)) { fail(entity, state, 'NAVIGATION_TO_WORKSITE_FAILED'); return; }
        } else if (state.stage === 'waiting_materials') {
            if (!state.materialDeadline || tick >= state.materialDeadline) { fail(entity, state, 'MATERIAL_TIMEOUT'); return; }
            var plan = missingIngredients(entity, player, state);
            if (!plan.missing.length) beginProcessing(entity, state, player, tick);
        } else if (state.stage === 'processing' || state.stage === 'cooking') {
            var wantedCount = Math.max(1, Number(state.remainingQuantity || state.target && state.target.quantity || 1));
            var result = harvestProcessor(entity, state, wantedCount);
            if (result) {
                stop(entity);
                if (!storeProduced(entity, result)) {
                    restoreMaterials(entity, [{ stack: result }]);
                    fail(entity, state, 'OUTPUT_STORAGE_FAILED');
                    return;
                }
                var produced = stackCount(result);
                state.producedCount = Number(state.producedCount || 0) + produced;
                state.remainingQuantity = Math.max(0, Number(state.remainingQuantity || state.target.quantity || 1) - produced);
                if (state.remainingQuantity > 0) {
                    state.stage = 'waiting_materials';
                    state.materialDeadline = tick + MATERIAL_TIMEOUT;
                    writeTask(entity, state);
                    emitTaskEvent(entity, state, 'BATCH_READY', { produced: produced, remaining: state.remainingQuantity,
                        eventKey: 'BATCH_READY_' + state.producedCount });
                    var nextPlayer = playerById(state.playerId);
                    var nextPlan = missingIngredients(entity, nextPlayer, state);
                    if (!nextPlan.missing.length) beginProcessing(entity, state, nextPlayer, tick);
                    else emitTaskEvent(entity, state, 'MATERIALS_REQUIRED', {
                        missing: nextPlan.missing,
                        eventKey: 'MATERIALS_REQUIRED_BATCH_' + state.producedCount
                    });
                    return;
                }
                var deliveredStack = takePool(entity, state.target.key, Math.max(1, Number(state.target.quantity || 1)));
                if (!deliveredStack || !holdResult(entity, deliveredStack)) {
                    if (deliveredStack) restoreMaterials(entity, [{ stack: deliveredStack }]);
                    fail(entity, state, 'OUTPUT_HOLD_FAILED');
                    return;
                }
                state.stage = 'going_player';
                state.deliveryDeadline = tick + DELIVERY_TIMEOUT;
                state.deadline = state.deliveryDeadline;
                writeTask(entity, state);
                emitTaskEvent(entity, state, 'OUTPUT_READY', { source: 'recipe_processor', quantity: state.target.quantity });
                navigatePlayer(entity, state, tick);
                return;
            }
                if (tick >= (state.processDeadline || state.cookDeadline)) { fail(entity, state, 'PROCESSING_TIMEOUT'); return; }
        } else if (state.stage === 'reward_pending') {
            complete(entity, state, player);
        } else if (state.stage === 'going_player') {
            if (!player) {
                if (tick >= state.deliveryDeadline) { fail(entity, state, 'PLAYER_OFFLINE'); }
                return;
            }
            if (!sameDimension(entity, player)) { fail(entity, state, 'PLAYER_DIMENSION_CHANGED'); return; }
            if (distanceSq(entity, player) <= 9.0) {
                if (state.rewardStage === 'drop_committed' || state.rewardStage === 'pending') {
                    complete(entity, state, player);
                    return;
                }
                var result = hand(entity);
                if (!result || result.isEmpty()) { fail(entity, state, 'OUTPUT_MISSING'); return; }
                if (dropTowards(entity, result, player)) {
                    state.stage = 'reward_pending';
                    state.rewardStage = 'drop_committed';
                    writeTask(entity, state);
                    complete(entity, state, player);
                }
                else if (tick >= state.deliveryDeadline) fail(entity, state, 'DELIVERY_FAILED');
                return;
            }
            if (!navigating(entity) && tick >= state.travelDeadline) {
                if (!goto(entity, player, TRAVEL_TIMEOUT, state)) { fail(entity, state, 'NAVIGATION_TO_PLAYER_FAILED'); return; }
                state.travelDeadline = tick + TRAVEL_TIMEOUT;
                writeTask(entity, state);
            }
            if (tick >= state.deliveryDeadline) fail(entity, state, 'DELIVERY_TIMEOUT');
        }
    }

    function registerCchatHooks() {
        var api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (e) {}
        if (!api) {
            try { api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e2) {}
        }
        try {
            if (api && api.registerPerceptionProducer) {
                api.registerPerceptionProducer(PROMISE_PRODUCER_ID, 'P1_LOCAL_ENHANCED', 600000);
                // Compatibility alias for worlds that already have the
                // Reimu-specific producer in their saved diagnostics.
                api.registerPerceptionProducer(REIMU_PRODUCER_ALIAS, 'P1_LOCAL_ENHANCED', 600000);
            }
        } catch (e3) {}
        try {
            if (api && api.onArrival) api.onArrival(function (event) {
                var entity = entityById(eventValue(event, 'entityId'));
                var state = entity ? readTask(entity) : null;
                var eventNavigationId = eventValue(event, 'navigationId');
                if (entity && state && state.navigationId && eventNavigationId && state.navigationId !== eventNavigationId) return;
                if (entity && state && state.stage === 'going_worksite') {
                    state.navigationId = '';
                    writeTask(entity, state);
                    arriveWorksite(entity, state, currentTick());
                }
            });
            if (api && api.onNavigationFailed) api.onNavigationFailed(function (event) {
                var entity = entityById(eventValue(event, 'entityId'));
                var state = entity ? readTask(entity) : null;
                var eventNavigationId = eventValue(event, 'navigationId');
                if (entity && state && state.navigationId && eventNavigationId && state.navigationId !== eventNavigationId) return;
                if (entity && state && (state.stage === 'going_worksite' || state.stage === 'going_player')) {
                    state.navigationId = '';
                    state.travelDeadline = 0;
                    writeTask(entity, state);
                }
            });
        } catch (e4) {}
    }

    function registerAction() {
        var api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (e) {}
        if (!api || !api.registerExtensionAction) return;
        var result = api.registerExtensionAction(
            'cchat', 'commit_task', 'STRING',
            'Accept a concrete promise only after agreeing in dialogue. Argument must be JSON: {"candidateToken":"...","target":{"kind":"item","key":"namespace:item"},"quantity":1,"fulfillment":"obtain_or_craft"}. The candidateToken must come from a promise target catalog in this turn; do not infer a target from plain text. Use this only when you truly agree to fulfil the selected protocol target for this exact player. kind, key and fulfillment are protocol values; do not translate them.',
            function (context) {
                try {
                    var entity = entityById(text(context.entityId()));
                    var player = playerById(text(typeof context.playerId === 'function' ? context.playerId() : context.playerId));
                    var arg = typeof context.stringArgument === 'function' ? context.stringArgument() : context.argument;
                    var causalRoot = contextValue(context, 'causalRootRequestId')
                        || contextValue(context, 'causalRoot')
                        || contextValue(context, 'requestId');
                    var outcome = startTask(entity, player, arg, 'llm_action', causalRoot);
                    return JSON.stringify({ success: !!outcome.success, detail: outcome.detail || '' });
                } catch (e) {
                    return JSON.stringify({ success: false, detail: text(e).substring(0, 128) });
                }
            }
        );
        if (result && result.isSuccess && !result.isSuccess()) console.warn('[PromiseTask] commit_task registration failed');
    }

    function targetCatalogHandler(inputJson) {
        try {
            var input = JSON.parse(text(inputJson || '{}'));
            var context = input.context || {};
            var entity = entityById(text(context.npcId));
            var player = playerById(text(context.playerId));
            if (!isPromiseEntity(entity) || !player) {
                return JSON.stringify({ success: false, code: 'INVALID_SCOPE', candidates: [] });
            }
            var catalog = mergeTargetCatalog(entity, player);
            var requested = input.itemIds || input.candidateItemIds || input.targetKeys;
            if (requested && typeof requested.length === 'number') {
                var allowed = {};
                for (var id of requested) allowed[text(id).trim().toLowerCase()] = true;
                catalog = catalog.filter(function (candidate) {
                    var key = text(candidate.key || candidate.itemId).trim().toLowerCase();
                    return !!allowed[key] || !!allowed[(candidate.kind || 'item') + ':' + key];
                });
            }
            var requestedKind = text(input.targetKind || input.kind || 'item').trim().toLowerCase();
            catalog = catalog.filter(function (candidate) { return (candidate.kind || 'item') === requestedKind; });
            var causalRoot = text(context.causalRootRequestId || context.causalRoot || input.causalRoot || '');
            var token = issueTargetSet(entity, player, catalog, causalRoot);
            if (!token) return JSON.stringify({ success: false, code: 'NO_VERIFIED_TARGETS', candidates: [] });
            return JSON.stringify({
                success: true,
                candidateToken: token,
                expiresAt: verifiedTargetSets[token].expiresAt,
                candidates: catalog
            });
        } catch (e) { return JSON.stringify({ success: false, code: 'INVALID_QUERY', candidates: [] }); }
    }


    function queryRecipeHandler(inputJson) {
        try {
            var input = JSON.parse(text(inputJson || '{}'));
            var context = input.context || {};
            var entity = entityById(text(context.npcId));
            var player = playerById(text(context.playerId));
            var query = text(input.query || input.name || input.itemId || input.item || '').trim().toLowerCase();

            if (!query) {
                return JSON.stringify({ success: false, code: 'EMPTY_QUERY', message: 'Query cannot be empty', matches: [] });
            }

            var server = serverOf();
            if (!server) {
                return JSON.stringify({ success: false, code: 'SERVER_UNAVAILABLE', matches: [] });
            }

            var adapter = isPromiseEntity(entity) ? adapterFor(entity) : null;
            var recipes = recipeList(server);
            var matches = [];
            var seen = {};

            for (var holder of recipes) {
                var recipe = recipeValue(holder);
                if (!recipe || !recipe.getIngredients) continue;

                var out = outputId(recipe, server);
                if (!out.id) continue;

                var outDisplayName = itemDisplayName(out.id).toLowerCase();
                var outKey = text(out.id).toLowerCase();

                // 模糊/部分命中判定 (Partial Match / Substring / Word Match)
                var hit = outKey.indexOf(query) !== -1 || outDisplayName.indexOf(query) !== -1;
                if (!hit) {
                    var queryParts = query.split(/\s+/);
                    if (queryParts.length > 1) {
                        var allParts = true;
                        for (var i = 0; i < queryParts.length; i++) {
                            var part = queryParts[i];
                            if (part && outKey.indexOf(part) === -1 && outDisplayName.indexOf(part) === -1) {
                                allParts = false;
                                break;
                            }
                        }
                        if (allParts) hit = true;
                    }
                }

                if (!hit) continue;

                var recipeDedupKey = out.id + ':' + (recipe.getType ? recipe.getType().toString() : '');
                if (seen[recipeDedupKey]) continue;
                seen[recipeDedupKey] = true;

                var processor = adapter ? recipeProcessor(recipe, adapter) : '';
                var ingredients = [];
                var containerItemId = '';
                try {
                    var container = recipe.getContainerItem();
                    containerItemId = itemId(container);
                } catch (e0) {}
                if (!containerItemId) {
                    try { containerItemId = itemId(recipe.getOutputContainer()); } catch (e1) {}
                }
                if (!containerItemId) {
                    try { containerItemId = itemId(recipe.getContainer()); } catch (e2) {}
                }

                try {
                    var ingList = collectionValues(recipe.getIngredients());
                    for (var j = 0; j < ingList.length; j++) {
                        var ingredient = ingList[j];
                        var alternatives = ingredientAlternatives(ingredient);
                        if (alternatives.length) {
                            var altDisplay = [];
                            for (var k = 0; k < alternatives.length && k < 3; k++) {
                                var altId = alternatives[k];
                                altDisplay.push(itemDisplayName(altId) + ' (' + altId + ')');
                            }
                            ingredients.push({
                                count: 1,
                                alternatives: alternatives,
                                summary: altDisplay.join(' / '),
                                isContainer: Boolean(containerItemId && alternatives.indexOf(containerItemId) !== -1)
                            });
                        }
                    }
                } catch (eIng) {}

                matches.push({
                    target: { kind: 'item', key: out.id },
                    label: itemDisplayName(out.id),
                    itemId: out.id,
                    recipeType: recipe.getType ? text(recipe.getType().toString()) : 'crafting',
                    executableHere: Boolean(processor),
                    processor: processor,
                    requiredMaterials: ingredients
                });

                if (matches.length >= 10) break;
            }

            var token = '';
            if (matches.length > 0 && isPromiseEntity(entity) && player) {
                var candidateList = [];
                for (var m = 0; m < matches.length; m++) {
                    var matchItem = matches[m];
                    candidateList.push({
                        kind: 'item',
                        key: matchItem.itemId,
                        itemId: matchItem.itemId,
                        label: matchItem.label,
                        source: 'query_recipe',
                        processor: matchItem.processor,
                        fulfillment: ['craft', 'obtain_or_craft']
                    });
                }
                var causalRoot = text(context.causalRootRequestId || context.causalRoot || input.causalRoot || '');
                token = issueTargetSet(entity, player, candidateList, causalRoot);
            }

            return JSON.stringify({
                success: true,
                query: query,
                candidateToken: token,
                matchCount: matches.length,
                matches: matches
            });
        } catch (e) {
            return JSON.stringify({ success: false, code: 'QUERY_ERROR', error: text(e), matches: [] });
        }
    }

    function registerResolver() {
        var api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (e) {}
        if (!api || !api.registerResolver) return;
        try {
            api.registerResolver('cchat', 'promise_task', '{"type":"object"}',
                '{"type":"object"}', 'TRIVIAL', 1000, 4096, 4096, 1,
                function (inputJson) {
                    try {
                        var input = JSON.parse(text(inputJson || '{}'));
                        var entity = entityById(text(input.context && input.context.npcId));
                        var state = readTask(entity);
                        if (!state) {
                            var terminal = readTerminalResult(entity);
                            return terminal ? JSON.stringify({ stage: terminal.stage || 'completed', status: terminal.status || 'SUCCEEDED',
                                taskId: terminal.taskId || '', completionKey: terminal.completionKey || '', terminalAt: terminal.terminalAt || 0 })
                                : JSON.stringify({ stage: 'idle', status: 'IDLE' });
                        }
                        return JSON.stringify({
                            stage: state.stage || 'unknown',
                            playerId: state.playerId || '',
                            target: state.target ? {
                                kind: state.target.kind || 'item',
                                key: state.target.key || '',
                                itemId: state.target.kind === 'item' ? state.target.key || '' : '',
                                label: state.target.label || '',
                                quantity: state.target.quantity || 1,
                                fulfillment: state.target.fulfillment || 'obtain_or_craft'
                            } : null,
                            producedCount: Number(state.producedCount || 0),
                            remainingQuantity: Number(state.remainingQuantity || 0),
                            required: state.required || [],
                            summary: taskSummary(state)
                        });
                    } catch (e) { return JSON.stringify({ success: false, code: 'INVALID_QUERY' }); }
                }, '', 'cchat:promise_task', 'HIDDEN', null);
        } catch (e) { console.warn('[PromiseTask] promise_task resolver registration failed: ' + e); }
        try {
            api.registerResolver('cchat', 'promise_target_catalog',
                '{"type":"object"}', '{"type":"object"}', 'NORMAL', 2000, 4096, 8192, 1,
                targetCatalogHandler,
                'Read a bounded protocol target catalog, then choose one verified kind/key for commit_task.',
                'cchat:promise_target_catalog', 'FIRST_ROUND_INDEX', null);
            api.registerResolver('cchat', 'craft_target_catalog',
                '{"type":"object"}', '{"type":"object"}', 'NORMAL', 2000, 4096, 8192, 1,
                targetCatalogHandler,
                'Read a bounded protocol target catalog, then choose one verified kind/key for commit_task.',
                'cchat:craft_target_catalog', 'FIRST_ROUND_INDEX', null);
        } catch (e2) { console.warn('[PromiseTask] craft_target_catalog resolver registration failed: ' + e2); }
        try {
            api.registerResolver("cchat", "query_recipe",
                "{\"type\":\"object\"}", "{\"type\":\"object\"}", "NORMAL", 2000, 4096, 8192, 1,
                queryRecipeHandler,
                "Search recipes and item ingredients by name or ID. Returns ingredient breakdown, required workstation, and a candidateToken if eligible for commit_task.",
                "cchat:query_recipe", "ON_DEMAND", null);
        } catch (e3) { console.warn("[PromiseTask] query_recipe resolver registration failed: " + e3); }
    }

    ServerEvents.loaded(function (event) {
        currentServer = event.server;
        registerCchatHooks();
        registerAction();
        registerResolver();
    });

    ServerEvents.unloaded(function () {
        currentServer = null;
        for (var id in activeTasks) delete activeTasks[id];
        for (var resultId in terminalResults) delete terminalResults[resultId];
        for (var proposalKey in proposalEvents) delete proposalEvents[proposalKey];
        for (var token in verifiedTargetSets) delete verifiedTargetSets[token];
    });

    ServerEvents.tick(function (event) {
        currentServer = event.server;
        var tick = Number(event.server.getTickCount());
        if (tick % 20 !== 0) return;
        for (var token in verifiedTargetSets) {
            if (!verifiedTargetSets[token] || verifiedTargetSets[token].expiresAt < Date.now()) delete verifiedTargetSets[token];
        }
        for (var proposalKey in proposalEvents) {
            if (!proposalEvents[proposalKey] || proposalEvents[proposalKey] < Date.now() - 180000) delete proposalEvents[proposalKey];
        }
        for (var level of event.server.getAllLevels()) {
            var entities = null;
            try { entities = level.getAllEntities ? level.getAllEntities() : level.getEntities(); } catch (e) { continue; }
            for (var entity of entities) {
                if (!isPromiseEntity(entity)) continue;
                var state = readTask(entity);
                if (!state) continue;
                try { if (entity.tags) entity.tags.add(PROMISE_TAG); } catch (e2) {}
                if (state.deadline && tick >= state.deadline
                        && state.stage !== 'waiting_materials' && state.stage !== 'reward_pending') {
                    fail(entity, state, 'TASK_TIMEOUT');
                    continue;
                }
                try { tickTask(entity, state, event.server, tick); }
                catch (error) { console.error('[PromiseTask] FSM exception: ' + error); fail(entity, state, 'FSM_EXCEPTION'); }
            }
        }
    });

    if (typeof global !== 'undefined') {
        var promiseTaskApi = {
            isBusy: function (entityId) { return !!activeTasks[entityId] || !!readTask(entityById(entityId)); },
            start: startTask,
            get: function (entityId) { return readTask(entityById(entityId)); },
            getLastResult: function (entityId) { return readTerminalResult(entityById(entityId)); },
            registerAdapter: registerPromiseAdapter,
            listAdapters: function () {
                return PROMISE_ADAPTERS.map(function (adapter) {
                    return { id: adapter.id, entityTypeId: adapter.entityTypeId,
                        worksiteRole: adapter.worksiteRole, targetKinds: (adapter.targetKinds || []).slice(0),
                        processors: supportedProcessorIds(adapter) };
                });
            }
        };
        global.cchatPromiseTasks = promiseTaskApi;
        // Existing Reimu routine consumes this alias while the task contract
        // remains available to other role adapters under the generic name.
        global.reimuPromiseTasks = promiseTaskApi;
    }
})();
