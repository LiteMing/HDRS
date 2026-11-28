// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Bounded asynchronous Jev decisions & orthogonal FSM lifecycle
// 架构遵循 docs/ARCHITECTURE.md 北极星原则与 1.1.0 具身认知管线：
// 1. 彻底解耦业务硬编码：动态参数化模板，支持做饭、扫地、看书等任意状态机注册；
// 2. 主 LLM 零参数负担契约：主模型仅在需要动作时输出 %%action%%，由 Jev 结合台词终审派发具体动作；
// 3. 原生对齐 LLMCore ACTION_DECISION Purpose 路由。

(function () {
    'use strict';

    var helper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie ? com.owlmaddie.events.KubeJSEventHelper : null);

    function hasCchatIdentity(entityId) {
        try {
            return !!entityId && !!helper && typeof helper.hasCharacterSheet === 'function'
                && helper.hasCharacterSheet(String(entityId)) === true;
        } catch (error) { return false; }
    }

    function log(msg) {
        if (typeof JEV_CONFIG !== 'undefined' && JEV_CONFIG.debug) {
            console.info('[JevEngine] ' + msg);
        }
    }

    function getServer() {
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function getEntityByUuid(uuidStr) {
        var server = getServer();
        if (!server || !uuidStr) return null;
        try {
            var UUID = Java.loadClass('java.util.UUID');
            var uuid = UUID.fromString(uuidStr);
            for (var level of server.getAllLevels()) {
                var entity = level.getEntity(uuid);
                if (entity) return entity;
            }
        } catch (e) {}
        return null;
    }

    function getPlayerByUuid(uuidStr) {
        var server = getServer();
        if (!server || !uuidStr) return null;
        try {
            var UUID = Java.loadClass('java.util.UUID');
            var uuid = UUID.fromString(uuidStr);
            return server.getPlayerList().getPlayer(uuid);
        } catch (e) {}
        return null;
    }

    function inactiveBehaviorState() {
        return {
            found: false,
            following: false,
            protecting: false,
            sparring: false,
            fleeing: false,
            navigating: false,
            leading: false,
            error: ''
        };
    }

    function getRuntimeBehaviorState(entity) {
        var state = inactiveBehaviorState();
        if (!entity || !helper || typeof helper.getBehaviorStateJson !== 'function') return state;
        try {
            var parsed = JSON.parse(String(helper.getBehaviorStateJson(String(entity.uuid))) || '{}');
            state.found = !!parsed.found;
            state.following = !!parsed.following;
            state.protecting = !!parsed.protecting;
            state.sparring = !!parsed.sparring;
            state.fleeing = !!parsed.fleeing;
            state.navigating = !!parsed.navigating;
            state.leading = !!parsed.leading;
            state.error = String(parsed.error || '');
        } catch (e) {
            state.error = 'SCRIPT_PARSE_FAILED';
        }
        return state;
    }

    function isReimuEntity(entity) {
        try { return !!entity && String(entity.type) === 'youkaishomecoming:shrine_maiden'; } catch (e) { return false; }
    }

    function getReimuSpirit(entity) {
        if (!isReimuEntity(entity) || typeof global === 'undefined') return null;
        try {
            if (global.reimuFeedQuest && typeof global.reimuFeedQuest.getSpiritStatus === 'function') {
                return global.reimuFeedQuest.getSpiritStatus(entity);
            }
            if (global.reimuSpirit && typeof global.reimuSpirit.getStatus === 'function') {
                return global.reimuSpirit.getStatus(entity);
            }
        } catch (e) {}
        return null;
    }

    function actionSucceeded(result) {
        return result === true || !!(result && result.success === true);
    }

    function actionFailureDetail(result) {
        if (!result || typeof result !== 'object') return '动作执行接口拒绝了请求';
        return String(result.detail || result.message || result.reason || '动作执行接口拒绝了请求');
    }

    function isRuntimeActionAllowed(actionId, runtimeState, spiritStatus, entity) {
        if (actionId === 'FOLLOW') {
            return !runtimeState.following && (!isReimuEntity(entity)
                || !!spiritStatus && Number(spiritStatus.value) >= 15);
        }
        if (actionId === 'UNFOLLOW') return runtimeState.following;
        if (actionId === 'PROTECT') {
            return !runtimeState.protecting && (!isReimuEntity(entity)
                || !!spiritStatus && Number(spiritStatus.value) >= 5);
        }
        if (actionId === 'UNPROTECT') return runtimeState.protecting;
        if (actionId === 'SPAR') return !runtimeState.sparring;
        if (actionId === 'UNSPAR') return runtimeState.sparring;
        if (actionId === 'FLEE') return !runtimeState.fleeing;
        if (actionId === 'UNFLEE') return runtimeState.fleeing;
        return true;
    }

    function shouldTeleportCatchup(entity, player, thresholdDist) {
        if (!entity || !player) return false;
        if (!entity.level || !player.level) return false;
        if (entity.level !== player.level) return true;
        try {
            var dx = entity.x - player.x;
            var dy = entity.y - player.y;
            var dz = entity.z - player.z;
            return (dx * dx + dy * dy + dz * dz) > (thresholdDist * thresholdDist);
        } catch (e) {
            return false;
        }
    }


    function resolveEntityDimension(entity, player) {
        try {
            var lvl = entity ? entity.level : (player ? player.level : null);
            if (lvl && lvl.dimension) {
                return (lvl.dimension.location ? String(lvl.dimension.location()) : String(lvl.dimension));
            }
        } catch (e) {}
        return "minecraft:overworld";
    }

    function teleportEntityToPlayer(entity, player) {
        if (!entity || !player) return false;
        try {
            var pLevel = player.level;
            var pX = player.x;
            var pY = player.y;
            var pZ = player.z;
            var pYaw = (typeof player.yaw === 'number') ? player.yaw : 0.0;

            // 站在玩家身后 1.5 格
            var yawRad = (pYaw + 180) * Math.PI / 180;
            var destX = pX + Math.sin(yawRad) * 1.5;
            var destY = pY;
            var destZ = pZ - Math.cos(yawRad) * 1.5;

            var server = getServer();
            if (entity.level !== pLevel) {
                // 跨维度传送
                var dimLoc = pLevel.dimension;
                var dimStr = (dimLoc && dimLoc.location) ? String(dimLoc.location()) : String(dimLoc);
                if (typeof entity.teleportTo === 'function') {
                    try {
                        entity.teleportTo(dimLoc, destX, destY, destZ, pYaw, 0.0);
                    } catch (e1) {
                        if (server) {
                            server.runCommandSilent("execute in " + dimStr + " run tp " + entity.uuid + " " + destX.toFixed(2) + " " + destY.toFixed(2) + " " + destZ.toFixed(2));
                        }
                    }
                } else if (server) {
                    server.runCommandSilent("execute in " + dimStr + " run tp " + entity.uuid + " " + destX.toFixed(2) + " " + destY.toFixed(2) + " " + destZ.toFixed(2));
                }
            } else {
                // 同维度传送
                if (typeof entity.teleportTo === 'function') {
                    entity.teleportTo(destX, destY, destZ);
                } else {
                    entity.setPos(destX, destY, destZ);
                }
            }

            // 破空符咒/传送粒子与音效
            try {
                pLevel.spawnParticles('minecraft:portal', true, destX, destY + 1.0, destZ, 25, 0.4, 0.8, 0.4, 0.08);
                pLevel.playSound(null, destX, destY, destZ, 'minecraft:entity.enderman.teleport', 'neutral', 1.0, 1.2);
            } catch (eFx) {}
            return true;
        } catch (eTele) {
            console.warn('[JevEngine] teleportEntityToPlayer failed: ' + eTele);
            return false;
        }
    }


    // =========================================================================
    // 1. 全局配置
    // =========================================================================
        // Register Jev Perception Producer
    try {
        if (helper && typeof helper.registerPerceptionProducer === 'function') {
            helper.registerPerceptionProducer('cchat:jev_pipeline', 'P1_LOCAL_ENHANCED', 60000);
            helper.registerPerceptionProducer('cchat:jev_deepturn_pipeline', 'P1_LOCAL_ENHANCED', 60000);
            log('Registered Perception Producers: cchat:jev_pipeline, cchat:jev_deepturn_pipeline');
        }
    } catch (eReg) {
        console.warn('[JevEngine] Failed to register perception producers: ' + eReg);
    }

        // 追踪最近由玩家主动发起的交互时间戳 (npcId -> timestamp)
    var activePlayerTurns = {};

    var JEV_CONFIG = {
        enabled: true, // 是否启用 Jev 外挂
        purpose: 'ACTION_DECISION', // 首选 LLMCore Purpose 路由
        timeoutMs: 8000,
        actionLeaseMs: 5000, // Entire turn, including investigation/reconciliation
        maxActionDistance: 32,
        debug: true
    };

    // One wall-clock lease covers every network stage; fixtures have a separate TTL.
    var pendingDialogues = {};
    var turnSequence = 0;
    if (global.jevEngine && typeof global.jevEngine.cancelAll === 'function') global.jevEngine.cancelAll('reload');

    function parseOption(raw, options) {
        var text = raw == null ? '' : String(raw).trim();
        if (!/^(0|[1-9][0-9]*)$/.test(text)) return null;
        var index = Number(text);
        return Object.prototype.hasOwnProperty.call(options, index) ? options[index] : null;
    }

    function handIdentity(entity) {
        try {
            var stack = global.cchatBackpack && global.cchatBackpack.getMainHandItem(entity);
            if (!stack || stack.isEmpty()) return '';
            // SNBT includes item id, count and components/NBT, unlike display name.
            if (typeof stack.save === 'function') {
                var CompoundTag = Java.loadClass('net.minecraft.nbt.CompoundTag');
                return String(stack.save(new CompoundTag()));
            }
            return String(stack) + ':' + String(stack.getName().getString());
        } catch (e) { return null; }
    }

    function bodyBusy(entity, storyOwner) {
        var id = String(entity.uuid);
        try {
            return !!(entity.tags && entity.tags.contains('cchat_director_occupied'))
                || !!(entity.persistentData && String(entity.persistentData.getString('cchat_director_body_owner')).trim())
                || !!(global.cchatDirectorRuntime && global.cchatDirectorRuntime.owns(id))
                || !!(global.cchatStoryTaskLeases && global.cchatStoryTaskLeases[id]
                    && global.cchatStoryTaskLeases[id] !== storyOwner);
        } catch (e) { return true; }
    }

    var WAIT_OWNER_KEY = 'cchat_jev_wait_owner';
    function ownsWaiting(entity) {
        return !!(entity.persistentData && String(entity.persistentData.getString(WAIT_OWNER_KEY)) === 'STAND_STILL');
    }
    function foreignWaitingState(entity) {
        return ['cchat_seating_nav', 'cchat_promise_task', 'cchat_reimu_resting', 'cchat_reimu_cooking', 'cchat_reimu_sitting']
            .some(function (tag) { return entity.tags && entity.tags.contains(tag); });
    }
    function releaseOwnedWaiting(entity) {
        if (!ownsWaiting(entity)) return { success: true, released_wait: false };
        if (foreignWaitingState(entity)) return { success: false, reason: 'waiting_owner_conflict' };
        if (entity.tags) entity.tags.remove('cchat_waiting');
        if (entity.tags && entity.tags.contains('cchat_waiting'))
            return { success: false, reason: 'waiting_cleanup_unconfirmed' };
        entity.persistentData.remove(WAIT_OWNER_KEY);
        if (ownsWaiting(entity))
            return { success: false, reason: 'waiting_cleanup_unconfirmed' };
        return { success: true, released_wait: true };
    }

    function contextSignature(entity) {
        var active = cchatFSM.getActiveState(entity);
        return JSON.stringify({ state: active ? active.tag : '', behavior: getRuntimeBehaviorState(entity),
            hand: handIdentity(entity), inventory: getBackpackItemsSummary(String(entity.uuid)) });
    }

    function cancelTurn(turn, reason) {
        if (!turn || turn.cancelled) return;
        turn.cancelled = reason || 'cancelled';
        turn.revision++;
        if (turn.request && turn.request.cancel) turn.request.cancel(turn.cancelled);
    }

    function turnValid(turn) {
        if (!turn || turn.cancelled || !JEV_CONFIG.enabled || activePlayerTurns[turn.npcId] !== turn
                || Date.now() >= turn.expiresAt) return false;
        if (!hasCchatIdentity(turn.npcId)) return false;
        var entity = turn.entity, player = turn.player;
        try {
            if (!entity || !player || (typeof entity.isAlive === 'function' && !entity.isAlive())
                    || (typeof entity.isRemoved === 'function' && entity.isRemoved())
                    || (typeof player.isAlive === 'function' && !player.isAlive())
                    || (typeof player.isRemoved === 'function' && player.isRemoved())) return false;
            if (resolveEntityDimension(entity) !== turn.dimension || resolveEntityDimension(player) !== turn.dimension) return false;
            var dx = Number(entity.x) - Number(player.x), dy = Number(entity.y) - Number(player.y), dz = Number(entity.z) - Number(player.z);
            return Number.isFinite(dx + dy + dz) && dx * dx + dy * dy + dz * dz <= JEV_CONFIG.maxActionDistance * JEV_CONFIG.maxActionDistance && !bodyBusy(entity);
        } catch (e) { return false; }
    }

    function requestTurn(turn, system, user, callback) {
        var revision = turn.revision;
        if (!turnValid(turn)) { cancelTurn(turn, 'context_expired'); return; }
        turn.request = queryJevModelAsync(system, user, function (raw, meta) {
            if (turn.revision !== revision || !turnValid(turn)) return;
            callback(raw, meta);
        });
    }

    function emitTurnFact(turn, summary, producer) {
        if (!turnValid(turn) || !helper || typeof helper.emitPerceptionFixture !== 'function') return;
        helper.emitPerceptionFixture(turn.npcId, JSON.stringify({
            fixtureId: 'jev_fact_' + turn.npcId, producer: producer || 'cchat:jev_pipeline',
            subject: { type: 'entity', id: turn.npcId }, observerNpcId: turn.npcId, playerId: turn.playerId,
            observedAt: Date.now(), expiresAt: Date.now() + 15000, dimension: turn.dimension,
            authority: 'P1_LOCAL_ENHANCED', confidence: 1.0, summary: summary
        }));
    }

    function executeTurnOption(turn, option, signature) {
        if (!option || !turnValid(turn)) return;
        if (contextSignature(turn.entity) !== signature) { cancelTurn(turn, 'state_changed'); return; }
        if (option.type === 'keep' || option.type === 'defer') {
            turn.deferred = true;
            emitTurnFact(turn, '[先验事实：面对玩家的话，你第一时间并没有产生下意识的身体动作（保持待命/原地不动）。本轮仅进行口头交流。]');
            return;
        }
        var result;
        try { result = option.apply(turn.entity, turn.player); }
        catch (e) { result = { success: false, reason: 'handler_exception', detail: String(e) }; }
        var ok = actionSucceeded(result);
        turn.applied = ok ? option.actionId || option.transitionKey : null;
        if (ok && option.actionId === 'HOLD_ITEM') turn.heldItem = handIdentity(turn.entity);
        emitTurnFact(turn, ok ? '[动作执行事实：' + option.label + '。该动作已成功执行。]'
            : '[动作执行失败：' + option.label + '；原因：' + actionFailureDetail(result) + '。]');
    }

    function decideTurn(turn) {
        if (!turnValid(turn)) return;
        var active = cchatFSM.getActiveState(turn.entity);
        var menu = buildDiscreteActionMenu(turn.entity, turn.player, active);
        var signature = contextSignature(turn.entity);
        var user = '玩家说：' + JSON.stringify(turn.message);
        if (turn.spoken) user += '\nNPC本轮已经说出：' + JSON.stringify(turn.spoken) + '\n只选择与这段实际台词一致的动作；拒绝或没有同意时保持原样。';
        requestTurn(turn, menu.prompt, user + '\n选择序号：', function (raw) {
            var option = parseOption(raw, menu.optionMap);
            if (!option) return;
            if (option.type === 'investigate') handleInvestigatePipeline(turn, active);
            else executeTurnOption(turn, option, signature);
        });
    }

    function cancelAll(reason) {
        Object.keys(activePlayerTurns).forEach(function (id) { cancelTurn(activePlayerTurns[id], reason); });
        var queries = (typeof global !== 'undefined' && global.__cchatJevPendingQueries) || {};
        Object.keys(queries).forEach(function (id) { queries[id].cancel(reason || 'cancelled'); });
        activePlayerTurns = {}; pendingDialogues = {};
    }

    // The request id is also the correlation key shown by llmcore's console.
    // Date.now() alone can collide when two NPCs answer during the same tick,
    // so keep a small process-local sequence suffix as well.
    var jevRequestSequence = 0;

    // =========================================================================
    // 2. 动态状态机与动作注册中心 (Dynamic State & Action Registry)
    // =========================================================================
    var stateRegistry = {};        // stateTag -> { name, desc, transitions, onExit }
    var globalActionRegistry = {}; // actionId -> { desc, onEnter }

    var cchatFSM = {
        // 注册长周期活跃状态（如做饭、打扫、看书、巡逻）
        registerActiveState: function (stateDef) {
            if (!stateDef || !stateDef.tag) return;
            stateRegistry[stateDef.tag] = stateDef;
            log('Registered Active State: [' + stateDef.tag + '] (' + stateDef.name + ')');
        },

        // 注册全局动作（如求礼投喂、就座、跟随、施法等）
        registerGlobalAction: function (actionId, desc, onEnterFn) {
            globalActionRegistry[actionId] = {
                id: actionId,
                desc: desc,
                onEnter: onEnterFn
            };
            log('Registered Global Action: [' + actionId + '] - ' + desc);
        },

        // 获取实体当前处于活跃状态的状态定义（若有多个，取第一个匹配）
        getActiveState: function (entity) {
            if (!entity || !entity.tags) return null;
            for (var tag in stateRegistry) {
                if (entity.tags.contains(tag)) {
                    return stateRegistry[tag];
                }
            }
            return null;
        },

        // 原子操作 1：退出实体当前所有活跃底层状态
        exitCurrentState: function (entity) {
            if (!entity || bodyBusy(entity)) return false;
            if (!releaseOwnedWaiting(entity).success) return false;
            log('Executing exitCurrentState on entity: ' + entity.uuid);
            for (var tag in stateRegistry) {
                if (entity.tags && entity.tags.contains(tag)) {
                    try {
                        if (typeof stateRegistry[tag].onExit === 'function') {
                            stateRegistry[tag].onExit(entity);
                        }
                    } catch (e) {
                        console.warn('[cchatFSM] Exit hook error for tag ' + tag + ': ' + e);
                    }
                }
            }
            if (entity.navigation) {
                entity.navigation.stop();
            }
            return true;
        },

        // Story clearing calls the producer rather than deleting shared tags.
        cancelOwnedActions: function (entity, reason, storyOwner) {
            if (!entity || bodyBusy(entity, storyOwner)) return { success: false, reason: 'body_owned' };
            var id = String(entity.uuid);
            cancelTurn(activePlayerTurns[id], reason || 'STORY_TASK_CLEAR');
            delete activePlayerTurns[id]; delete pendingDialogues[id];
            return releaseOwnedWaiting(entity);
        },

        // 原子操作 2：进入指定的全新动作
        enterAction: function (entity, player, actionId, exitCurrent) {
            if (!entity || !actionId) return { success: false, reason: 'invalid_action_target' };
            if (!hasCchatIdentity(entity.uuid)) return { success: false, reason: 'CCHAT_IDENTITY_REQUIRED' };
            if (bodyBusy(entity)) return { success: false, reason: 'body_owned' };
            var actionDef = globalActionRegistry[actionId];
            if (!actionDef || typeof actionDef.onEnter !== 'function') return { success: false, reason: 'handler_missing' };
            if (global.cchatPreconditionReconciler && typeof global.cchatPreconditionReconciler.reconcile === 'function') {
                var precondition = global.cchatPreconditionReconciler.reconcile(String(entity.uuid), String(actionId).toLowerCase(), {
                    owner: 'jev:' + String(entity.uuid), run_id: 'jev:' + String(entity.uuid),
                    handoff: 'jev',
                    allow_preempt: ['FOLLOW', 'PROTECT', 'SPAR', 'FLEE'].indexOf(String(actionId).toUpperCase()) >= 0,
                    reason: 'jev_enter_action'
                });
                if (!precondition || precondition.success !== true) return precondition || { success: false, reason: 'PRECONDITION_REJECTED' };
            }
            if (exitCurrent) {
                if (!this.exitCurrentState(entity) || bodyBusy(entity)) return { success: false, reason: 'body_owned' };
                if (!hasCchatIdentity(entity.uuid)) return { success: false, reason: 'CCHAT_IDENTITY_REQUIRED' };
            }
            log('Executing enterAction [' + actionId + '] on entity: ' + entity.uuid);
            try {
                var result = actionDef.onEnter(entity, player);
                return result === undefined ? { success: false, reason: 'missing_execution_receipt' } : result;
            } catch (e) {
                console.warn('[cchatFSM] enterAction error for ' + actionId + ': ' + e);
                return { success: false, reason: 'handler_exception', detail: String(e) };
            }
        },

        // 正交状态转移执行器
        applyTransition: function (entity, player, plan) {
            if (!plan || !plan.need_transition) return { success: true, reason: 'no_transition' };
            log('Applying Transition: exit_current=' + plan.exit_current + ', enter_action=' + plan.enter_action);
            if (plan.enter_action) {
                return this.enterAction(entity, player, plan.enter_action, plan.exit_current);
            }
            if (plan.exit_current && !this.exitCurrentState(entity)) return { success: false, reason: 'body_owned' };
            return { success: true };
        }
    };

    // 默认内置注册：灵梦博丽厨房做饭状态
    cchatFSM.registerActiveState({
        tag: 'cchat_reimu_cooking',
        name: '厨房烹饪料理',
        desc: '灵梦正在厨房炉灶旁炒菜或煮饭',
        transitions: {
            'exit:PROTECT': '察觉玩家遇险呼救，丢下炊具瞬移前往救人迎敌',
            'exit:FOLLOW': '先别做饭了，跟玩家一起出去探险',
            'exit:REQUEST_GIFT': '停止做饭并索要/接受正常食物（如便当/烤肉/苹果/寿司）',
            'exit:SIT_DOWN': '停止做饭并入座休息喝茶',
            'exit:none': '纯停止做饭立正待命，如"先别忙了"、"站住"'
        },
        onExit: function (entity) {
            if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                global.reimuFeed.stop(entity);
            }
        }
    });

    // 默认内置注册：灵梦就座喝茶状态
    cchatFSM.registerActiveState({
        tag: 'cchat_reimu_sitting',
        name: '正殿就座休息',
        desc: '灵梦正坐在椅子或垫子上喝茶休息',
        transitions: {
            'exit:PROTECT': '听到求救警戒，立刻从椅子站起拔出御币支援迎敌',
            'exit:FOLLOW': '站起身来跟随玩家出门冒险',
            'exit:REQUEST_GIFT': '接受玩家送上的茶点或食物',
            'exit:none': '站起身来立正待命'
        },
        onExit: function (entity) {
            if (entity.isPassenger()) {
                entity.stopRiding();
            }
        }
    });

    // 默认内置注册：全局通用动作处理
    cchatFSM.registerGlobalAction("REQUEST_GIFT", "向玩家索要/接受礼物与食物", function (entity, player) {
        var npcId = String(entity.uuid);
        if (player && entity.lookControl) {
            entity.lookControl.setLookAt(player, 30.0, 30.0);
        }
        try {
            var ChatDataManager = Java.loadClass("com.owlmaddie.chat.ChatDataManager");
            var chatData = ChatDataManager.getServerInstance().getOrCreateChatData(npcId);
            if (chatData && player) {
                var pName = player.name ? (typeof player.name.getString === "function" ? player.name.getString() : String(player.name)) : "Player";
                chatData.beginGiftPresentation(String(player.uuid), pName, "", entity.level.server.tickCount);

                var Particles = Java.loadClass("com.owlmaddie.particle.Particles");
                var ParticleEmitter = Java.loadClass("com.owlmaddie.particle.ParticleEmitter");
                try { ParticleEmitter.emitCreatureParticle(entity.level, entity, Particles.GIFT_REQUEST_PARTICLE, 0.35, 4); } catch (particleError) {}
                return { success: true };
            }
        } catch (eG) {
            console.warn("[cchatFSM] beginGiftPresentation error: " + eG);
            return { success: false, reason: "gift_presentation_failed" };
        }
    });

    cchatFSM.registerGlobalAction("SIT_DOWN", "在附近寻找椅子就座休息喝茶，或就地坐下", function (entity, player) {
        var seat = global.creatureChatSeat || global.cchatSeatBridge;
        if (!seat || typeof seat.requestSit !== 'function') return { success: false, reason: 'sit_api_unavailable' };
        return seat.requestSit(entity, player);
    });
    cchatFSM.registerGlobalAction("STAND_UP", "站起身恢复自由行动", function (entity) {
        var released = releaseOwnedWaiting(entity);
        if (!released.success) return released;
        if (released.released_wait && !(typeof entity.isPassenger === 'function' && entity.isPassenger())) return released;
        var seat = global.creatureChatSeat || global.cchatSeatBridge;
        if (!seat || typeof seat.standUp !== 'function') return { success: false, reason: 'not_sitting_or_api_unavailable' };
        var stood = seat.standUp(entity);
        return stood === true && !entity.isPassenger() ? { success: true, reason: 'stood_up' } : { success: false, reason: 'STAND_UP_UNCONFIRMED' };
    });
    cchatFSM.registerGlobalAction("STAND_STILL", "原地停留驻留等待，停止四处走动", function (entity) {
        // Never adopt an old/shared waiting tag whose producer is unknown.
        if (foreignWaitingState(entity) || (entity.tags.contains('cchat_waiting') && !ownsWaiting(entity)))
            return { success: false, reason: 'waiting_owned_elsewhere' };
        if (!entity.persistentData) return { success: false, reason: 'waiting_owner_unavailable' };
        if (entity.navigation) entity.navigation.stop();
        entity.persistentData.putString(WAIT_OWNER_KEY, 'STAND_STILL');
        entity.tags.add('cchat_waiting');
        return { success: true };
    });

    cchatFSM.registerGlobalAction("FOLLOW", "跟随玩家一起探险", function (entity, player) {
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function') {
                return { success: false, reason: 'missing_player_or_api' };
            }
            if (isReimuEntity(entity)) {
                if (!global.reimuMode || typeof global.reimuMode.canStartAdventure !== 'function') {
                    return { success: false, reason: 'adventure_api_unavailable' };
                }
                var eligibility = global.reimuMode.canStartAdventure(entity);
                if (!eligibility || !eligibility.success) return eligibility || { success: false, reason: 'adventure_rejected' };
            }
            if (!helper.executeBehavior(player, String(entity.uuid), "FOLLOW", null)) {
                return { success: false, reason: 'follow_rejected' };
            }
            if (isReimuEntity(entity)) {
                var started = global.reimuMode.startAdventure(entity, player);
                if (!started || !started.success) {
                    helper.executeBehavior(player, String(entity.uuid), "UNFOLLOW", null);
                    return started || { success: false, reason: 'adventure_start_failed' };
                }
            }
            if (shouldTeleportCatchup(entity, player, 24.0)) {
                teleportEntityToPlayer(entity, player);
            }
            return { success: true };
        } catch (eFol) {
            console.warn("[cchatFSM] FOLLOW action failed: " + eFol);
            return { success: false, reason: 'follow_exception', detail: String(eFol) };
        }
    });

    cchatFSM.registerGlobalAction("UNFOLLOW", "停止跟随玩家，原地恢复自由行动或待命", function (entity, player) {
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function'
                    || !helper.executeBehavior(player, String(entity.uuid), "UNFOLLOW", null)) {
                return { success: false, reason: 'unfollow_rejected' };
            }
            if (typeof global !== 'undefined' && global.reimuMode && typeof global.reimuMode.stopAdventure === 'function') {
                if (isReimuEntity(entity) && !global.reimuMode.stopAdventure(entity, getServer())) {
                    return { success: false, reason: 'adventure_return_pending', native_unfollow: true };
                }
            }
            return { success: true };
        } catch (eUnfol) {
            console.warn("[cchatFSM] UNFOLLOW action failed: " + eUnfol);
            return { success: false, reason: 'unfollow_exception', detail: String(eUnfol) };
        }
    });

    cchatFSM.registerGlobalAction("PROTECT", "紧急赶往/传送至玩家身边保护并援救玩家，迎击敌对目标", function (entity, player) {
        var npcId = String(entity.uuid);
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function') {
                return { success: false, reason: 'missing_player_or_api' };
            }
            var protection = { success: true, charged: false };
            if (isReimuEntity(entity)) {
                if (!global.reimuProtection || typeof global.reimuProtection.beginEmergency !== 'function') {
                    return { success: false, reason: 'protection_api_unavailable' };
                }
                protection = global.reimuProtection.beginEmergency(entity, getServer());
                if (!protection || !protection.success) return protection || { success: false, reason: 'protect_spirit_rejected' };
            }
            if (!helper.executeBehavior(player, npcId, "PROTECT", null)) {
                if (protection.charged && global.reimuProtection
                        && typeof global.reimuProtection.refundEmergency === 'function') {
                    global.reimuProtection.refundEmergency(entity);
                }
                return { success: false, reason: 'protect_rejected' };
            }
            if (shouldTeleportCatchup(entity, player, 16.0)) {
                teleportEntityToPlayer(entity, player);
            }
            if (player && entity.lookControl) {
                entity.lookControl.setLookAt(player, 30.0, 30.0);
            }
            // 若玩家最近受到生物攻击，立即锁定仇恨反击
            try {
                var recentAttacker = null;
                if (typeof player.getLastAttacker === 'function') recentAttacker = player.getLastAttacker();
                if (!recentAttacker && typeof player.getLastHurtByMob === 'function') recentAttacker = player.getLastHurtByMob();
                if (!recentAttacker) recentAttacker = player.lastHurtByMob || player.lastAttacker;
                if (recentAttacker && recentAttacker.isAlive() && recentAttacker !== entity) {
                    if (typeof entity.setTarget === 'function') {
                        entity.setTarget(recentAttacker);
                    }
                }
            } catch (eTgt) {}
            // 若是灵梦，进入伴随战斗模式
            if (typeof global !== 'undefined' && global.reimuMode && typeof global.reimuMode.startAdventure === 'function') {
                var canAdventure = typeof global.reimuMode.canStartAdventure === 'function'
                    ? global.reimuMode.canStartAdventure(entity) : null;
                if (canAdventure && canAdventure.success) {
                    var adventureStarted = global.reimuMode.startAdventure(entity, player);
                    if (!adventureStarted || !adventureStarted.success) {
                        helper.executeBehavior(player, npcId, "UNPROTECT", null);
                        if (protection.charged && global.reimuProtection && typeof global.reimuProtection.refundEmergency === 'function') {
                            global.reimuProtection.refundEmergency(entity);
                        }
                        return adventureStarted || { success: false, reason: 'adventure_start_failed' };
                    }
                }
            }
            return { success: true };
        } catch (eProt) {
            console.warn("[cchatFSM] PROTECT action failed: " + eProt);
            return { success: false, reason: 'protect_exception', detail: String(eProt) };
        }
    });

    cchatFSM.registerGlobalAction("UNPROTECT", "解除对玩家的保护警戒状态，停止战斗", function (entity, player) {
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function') return { success: false, reason: 'missing_player_or_api' };
            var stopped = !!helper.executeBehavior(player, String(entity.uuid), "UNPROTECT", null);
            if (stopped && entity && typeof entity.setTarget === 'function') entity.setTarget(null);
            return { success: stopped, reason: stopped ? 'stopped' : 'unprotect_rejected' };
        } catch (eUnprot) {
            console.warn("[cchatFSM] UNPROTECT action failed: " + eUnprot);
            return { success: false, reason: 'unprotect_exception', detail: String(eUnprot) };
        }
    });

    cchatFSM.registerGlobalAction("SPAR", "与玩家展开友好切磋比试", function (entity, player) {
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function'
                    || !helper.executeBehavior(player, String(entity.uuid), "SPAR", null)) {
                return { success: false, reason: 'spar_rejected' };
            }
            if (shouldTeleportCatchup(entity, player, 20.0)) {
                teleportEntityToPlayer(entity, player);
            }
            return { success: true };
        } catch (eSpar) {
            console.warn("[cchatFSM] SPAR action failed: " + eSpar);
            return { success: false, reason: 'spar_exception', detail: String(eSpar) };
        }
    });

    cchatFSM.registerGlobalAction("UNSPAR", "结束/认输切磋比试，收招停手", function (entity, player) {
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function') return { success: false, reason: 'missing_player_or_api' };
            var stopped = !!helper.executeBehavior(player, String(entity.uuid), "UNSPAR", null);
            return { success: stopped, reason: stopped ? 'stopped' : 'unspar_rejected' };
        } catch (eUnspar) {
            console.warn("[cchatFSM] UNSPAR action failed: " + eUnspar);
            return { success: false, reason: 'unspar_exception', detail: String(eUnspar) };
        }
    });

    cchatFSM.registerGlobalAction("FLEE", "惊恐避让/远离当前危险与玩家", function (entity, player) {
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function') return { success: false, reason: 'missing_player_or_api' };
            var started = !!helper.executeBehavior(player, String(entity.uuid), "FLEE", null);
            return { success: started, reason: started ? 'started' : 'flee_rejected' };
        } catch (eFlee) {
            console.warn("[cchatFSM] FLEE action failed: " + eFlee);
            return { success: false, reason: 'flee_exception', detail: String(eFlee) };
        }
    });

    cchatFSM.registerGlobalAction("UNFLEE", "停止逃跑，恢复冷静", function (entity, player) {
        try {
            if (!player || !helper || typeof helper.executeBehavior !== 'function') return { success: false, reason: 'missing_player_or_api' };
            var stopped = !!helper.executeBehavior(player, String(entity.uuid), "UNFLEE", null);
            return { success: stopped, reason: stopped ? 'stopped' : 'unflee_rejected' };
        } catch (eUnflee) {
            console.warn("[cchatFSM] UNFLEE action failed: " + eUnflee);
            return { success: false, reason: 'unflee_exception', detail: String(eUnflee) };
        }
    });

    cchatFSM.registerGlobalAction("STOW_ITEM", "把当前主手持有的物品收回背包，使手保持空手", function (entity, player) {
        try {
            if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.stowItem === "function") {
                var res = global.cchatBackpack.stowItem(entity);
                log("Direct stow executed: " + JSON.stringify(res));
                return res || { success: false, reason: "missing_execution_receipt" };
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                return { success: !!KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "cchat:stow_item", "") };
            }
        } catch (eStow) {
            console.warn("[cchatFSM] STOW_ITEM action failed: " + eStow);
        }
    });

    cchatFSM.registerGlobalAction("HOLD_ITEM", "从背包拿出指定物品拿在手上展示", function (entity, player, arg) {
        try {
            if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.holdItem === "function") {
                var res = global.cchatBackpack.holdItem(entity, arg || 1, 1, player);
                log("Direct hold executed: " + JSON.stringify(res));
                return res || { success: false, reason: "missing_execution_receipt" };
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                return { success: !!KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "cchat:hold_item", String(arg || "1")) };
            }
        } catch (eHold) {
            console.warn("[cchatFSM] HOLD_ITEM action failed: " + eHold);
        }
    });

    // =========================================================================
    // 3. Jev 模型通信路由。
    //
    // 这个事件运行在 Minecraft 服务端线程。绝不能在这里同步等待 Future：
    // 即使 HTTP 本身是异步的，等待 completion 仍会冻结整个 tick 循环。
    // 请求完成后由服务端 tick 轮询并继续执行动作管线。
    // =========================================================================
    function queryJevModelAsync(systemPrompt, userPrompt, onResult) {
        var pendingQueries = (typeof global !== 'undefined')
            ? (global.__cchatJevPendingQueries = global.__cchatJevPendingQueries || {}) : {};
        var server = getServer();
        if (typeof onResult !== "function") return;
        if (!server) { onResult(null, { status: "runtime-unavailable" }); return; }
        // 优先路径 A：通过 LLMCore SharedLlmRuntime 发起带 ACTION_DECISION Purpose 的路由请求
        try {
            var SharedLlmRuntime = Java.loadClass('vibe.liteming.llmcore.SharedLlmRuntime');
            var optOrchestrator = SharedLlmRuntime.current();
            if (optOrchestrator && optOrchestrator.isPresent()) {
                var orchestrator = optOrchestrator.get();
                var LlmRequest = Java.loadClass('vibe.liteming.llmcore.LlmRequest');
                var LlmRequestContext = Java.loadClass('vibe.liteming.llmcore.LlmRequestContext');
                var LlmMessage = Java.loadClass('vibe.liteming.llmcore.LlmMessage');
                var LlmTextPart = Java.loadClass('vibe.liteming.llmcore.LlmMessage$TextPart');
                var LlmBillingContext = Java.loadClass('vibe.liteming.llmcore.LlmBillingContext');
                var LlmBillingPrincipalKind = Java.loadClass('vibe.liteming.llmcore.LlmBillingContext$PrincipalKind');
                var ArrayList = Java.loadClass('java.util.ArrayList');

                var messages = new ArrayList();
                // LlmMessage has String and List overloads. Rhino considers a
                // JavaScript string compatible with both, so construct the List
                // overload explicitly with a TextPart. Calling the constructor
                // with two strings is ambiguous even after String(...).
                var systemParts = new ArrayList();
                systemParts.add(new LlmTextPart(String(systemPrompt)));
                var userParts = new ArrayList();
                userParts.add(new LlmTextPart(String(userPrompt)));
                // Use Rhino's explicit Java constructor signature: normal
                // overload resolution still treats ArrayList as convertible to
                // String once it contains a TextPart.
                var messageCtor = '(java.lang.String,java.util.List)';
                messages.add(new LlmMessage[messageCtor]("system", systemParts));
                messages.add(new LlmMessage[messageCtor]("user", userParts));

                // 构造带 ACTION_DECISION Purpose 的上下文
                jevRequestSequence = (jevRequestSequence + 1) % 1000000;
                var requestId = 'jev_' + Date.now() + '_' + jevRequestSequence;
                var reqContext = new LlmRequestContext(
                    requestId,
                    JEV_CONFIG.purpose,
                    '',
                    '',
                    'JevDecisionEngine',
                    '',
                    '',
                    false
                );

                var req = LlmRequest.routed(messages, reqContext);
                // LlmCore 1.6 rejects legacy/unspecified billing contexts before
                // route execution. JEV is a KubeJS-owned auxiliary decision, so
                // give it the same explicit SCRIPT_SYSTEM identity used by the
                // native KubeJS bridge, with a budget derived from this route.
                var billingKind = LlmBillingPrincipalKind.SCRIPT_SYSTEM;
                var routeBudget = orchestrator.estimateMaximumRouteBudget(req, billingKind, '');
                var maxCalls = Math.max(1, Number(routeBudget.maxCalls()));
                var maxTokens = Math.max(1, Number(routeBudget.maxTokens()));
                var billingContext = LlmBillingContext.system(billingKind, requestId, maxCalls, maxTokens);
                req = req.withBillingContext(billingContext);
                log('[JEV-DATA] dispatch requestId=' + requestId
                    + ' purpose=' + JEV_CONFIG.purpose
                    + ' route=<purpose-resolution>'
                    + ' billing=SCRIPT_SYSTEM'
                    + ' maxCalls=' + maxCalls
                    + ' maxTokens=' + maxTokens
                    + ' systemChars=' + String(systemPrompt).length
                    + ' userChars=' + String(userPrompt).length);
                var future = orchestrator.send(req);
                var startedAt = Date.now();
                var futureType = '<unknown>';
                try {
                    if (future && future.getClass) futureType = String(future.getClass().getName());
                    else if (future) futureType = String(future);
                } catch (futureTypeError) {
                    futureType = '<future-class-error:' + String(futureTypeError) + '>';
                }
                var futureDoneAtDispatch = false;
                try { futureDoneAtDispatch = !!future.isDone(); } catch (doneError) {}
                log('[JEV-DATA] future-created requestId=' + requestId
                    + ' type=' + futureType
                    + ' isDone=' + futureDoneAtDispatch);
                var finished = false;
                var finish = function (value, meta) {
                    if (finished) return;
                    finished = true;
                    delete pendingQueries[requestId];
                    try {
                        onResult(value == null ? null : String(value).trim(), meta || { requestId: requestId });
                    } catch (callbackError) {
                        console.error('[JevEngine] async callback failed requestId=' + requestId
                            + ': ' + String(callbackError));
                    }
                };
                var handle = { cancel: function (reason) {
                    if (finished) return;
                    try { future.cancel(true); } catch (e) {}
                    finish(null, { requestId: requestId, status: reason || 'cancelled' });
                } };
                pendingQueries[requestId] = handle;
                var safeFutureFlag = function (methodName) {
                    try {
                        if (future && typeof future[methodName] === 'function') return !!future[methodName]();
                    } catch (flagError) {
                        log('[JEV-DATA] future-' + methodName + '-error requestId=' + requestId
                            + ' error=' + String(flagError));
                    }
                    return false;
                };
                var throwableDetails = function (error) {
                    var details = String(error);
                    try {
                        if (error && error.getClass) details += ' class=' + String(error.getClass().getName());
                    } catch (classError) {}
                    try {
                        if (error && error.getMessage) details += ' message=' + String(error.getMessage());
                    } catch (messageError) {}
                    try {
                        if (error && error.getCause && error.getCause()) {
                            details += ' cause=' + String(error.getCause());
                        }
                    } catch (causeError) {}
                    try {
                        if (error && error.getStackTrace) details += ' stack=' + String(error.getStackTrace());
                    } catch (stackError) {}
                    return details;
                };
                var responseField = function (response, methodName, fallback) {
                    try {
                        if (response && typeof response[methodName] === 'function') return response[methodName]();
                    } catch (fieldError) {
                        log('[JEV-DATA] response-field-error requestId=' + requestId
                            + ' field=' + methodName + ' error=' + throwableDetails(fieldError));
                    }
                    return fallback;
                };
                var responseSummary = function (response) {
                    var ok = !!responseField(response, 'success', false);
                    var errorText = String(responseField(response, 'error', '') || '');
                    var provider = String(responseField(response, 'provider', '') || '');
                    var model = String(responseField(response, 'model', '') || '');
                    var denyCode = String(responseField(response, 'denyCode', '') || '');
                    var finishReason = String(responseField(response, 'finishReason', '') || '');
                    var latencyMs = String(responseField(response, 'latencyMs', '') || '');
                    var promptTokens = String(responseField(response, 'promptTokens', '') || '');
                    var completionTokens = String(responseField(response, 'completionTokens', '') || '');
                    var attempts = responseField(response, 'attempts', null);
                    var attemptCount = 0;
                    var attemptText = '';
                    try {
                        if (attempts) {
                            attemptCount = Number(attempts.size());
                            var maxAttempts = Math.min(attemptCount, 8);
                            var attemptLines = [];
                            for (var ai = 0; ai < maxAttempts; ai++) {
                                var attempt = attempts.get(ai);
                                var aProvider = String(responseField(attempt, 'provider', '') || '');
                                var aModel = String(responseField(attempt, 'model', '') || '');
                                var aOk = !!responseField(attempt, 'success', false);
                                var aError = String(responseField(attempt, 'error', '') || '');
                                var aFinish = String(responseField(attempt, 'finishReason', '') || '');
                                attemptLines.push('#' + ai + ':' + aProvider + '/' + aModel
                                    + ' success=' + aOk + ' finish=' + aFinish + ' error=' + aError);
                            }
                            attemptText = attemptLines.join(' | ');
                            if (attemptCount > maxAttempts) attemptText += ' | ...+' + (attemptCount - maxAttempts);
                        }
                    } catch (attemptError) {
                        attemptText = '<attempt-read-error:' + throwableDetails(attemptError) + '>';
                    }
                    var category = ok ? 'success' : (denyCode && denyCode !== 'NONE'
                        ? 'policy-or-budget-rejection'
                        : (attemptCount > 0 ? 'provider-or-route-execution-failure' : 'route-resolution-or-preflight-failure'));
                    return {
                        ok: ok,
                        content: String(responseField(response, 'content', '') || ''),
                        category: category,
                        error: errorText,
                        provider: provider,
                        model: model,
                        denyCode: denyCode,
                        finishReason: finishReason,
                        latencyMs: latencyMs,
                        promptTokens: promptTokens,
                        completionTokens: completionTokens,
                        attemptCount: attemptCount,
                        attemptText: attemptText
                    };
                };
                var lastPollReport = 0;
                var pollCount = 0;
                var poll = function () {
                    if (finished) return;
                    if (JEV_CONFIG.enabled === false) { handle.cancel('disabled'); return; }
                    pollCount++;
                    try {
                        var isDone = safeFutureFlag('isDone');
                        var isCancelled = safeFutureFlag('isCancelled');
                        var isExceptional = safeFutureFlag('isCompletedExceptionally');
                        if (!isDone) {
                            if (pollCount === 1 || pollCount - lastPollReport >= 20) {
                                lastPollReport = pollCount;
                                log('[JEV-DATA] future-pending requestId=' + requestId
                                    + ' poll=' + pollCount
                                    + ' elapsedMs=' + (Date.now() - startedAt)
                                    + ' isCancelled=' + isCancelled
                                    + ' isExceptional=' + isExceptional);
                            }
                            if (Date.now() - startedAt >= JEV_CONFIG.timeoutMs) {
                                var cancelResult = false;
                                try { cancelResult = !!future.cancel(true); } catch (cancelError) {
                                    log('[JEV-DATA] future-cancel-error requestId=' + requestId
                                        + ' error=' + throwableDetails(cancelError));
                                }
                                log('[JEV-DATA] timeout requestId=' + requestId
                                    + ' elapsedMs=' + (Date.now() - startedAt)
                                    + ' cancelReturned=' + cancelResult
                                    + ' isDoneAfterCancel=' + safeFutureFlag('isDone')
                                    + ' isCancelledAfterCancel=' + safeFutureFlag('isCancelled'));
                                finish(null, { requestId: requestId, status: 'timeout' });
                            } else {
                                server.scheduleInTicks(1, poll);
                            }
                            return;
                        }
                        log('[JEV-DATA] future-complete requestId=' + requestId
                            + ' poll=' + pollCount
                            + ' elapsedMs=' + (Date.now() - startedAt)
                            + ' isCancelled=' + isCancelled
                            + ' isExceptional=' + isExceptional);
                        if (isCancelled) {
                            log('[JEV-DATA] result-cancelled requestId=' + requestId);
                            finish(null, { requestId: requestId, status: 'cancelled' });
                            return;
                        }
                        // Read only a completed result on the server tick thread.
                        var response = future.getNow(null);
                        if (!response) {
                            log('[JEV-DATA] completed-null-response requestId=' + requestId
                                + ' isExceptional=' + isExceptional
                                + ' elapsedMs=' + (Date.now() - startedAt));
                            finish(null, { requestId: requestId, status: 'null-response' });
                            return;
                        }
                        var summary = responseSummary(response);
                        log('[JEV-DATA] response requestId=' + requestId
                            + ' category=' + summary.category
                            + ' success=' + summary.ok
                            + ' provider=' + summary.provider
                            + ' model=' + summary.model
                            + ' denyCode=' + summary.denyCode
                            + ' finishReason=' + summary.finishReason
                            + ' attempts=' + summary.attemptCount
                            + ' latencyMs=' + summary.latencyMs
                            + ' promptTokens=' + summary.promptTokens
                            + ' completionTokens=' + summary.completionTokens
                            + ' error=' + summary.error
                            + (summary.attemptText ? ' attemptDetails=' + summary.attemptText : ''));
                        if (summary.ok) {
                            var out = summary.content.trim();
                            log('[JEV-DATA] success-content requestId=' + requestId
                                + ' chars=' + out.length + ' preview=' + out.substring(0, 240));
                            finish(out, { requestId: requestId, status: 'success', response: summary });
                        } else {
                            finish(null, { requestId: requestId, status: 'response-failure', response: summary });
                        }
                    } catch (pollError) {
                        log('[JEV-DATA] poll-exception requestId=' + requestId
                            + ' poll=' + pollCount
                            + ' elapsedMs=' + (Date.now() - startedAt)
                            + ' details=' + throwableDetails(pollError));
                        finish(null, { requestId: requestId, status: 'exception', error: String(pollError) });
                    }
                };
                server.scheduleInTicks(1, poll);
                return handle;
            }
        } catch (eCore) {
            log('[JEV-DATA] dispatch-exception purpose=' + JEV_CONFIG.purpose
                + ' details=' + String(eCore)
                + (eCore && eCore.stack ? ' stack=' + String(eCore.stack) : ''));
        }

        log('[JEV-DATA] dispatch-unavailable purpose=' + JEV_CONFIG.purpose
            + ' reason=runtime-missing-or-not-present');
        onResult(null, { status: "runtime-unavailable" });
    }

    // =========================================================================
    // 4. 通用动态 Prompt 构建器 (Dynamic Prompt Builder)
    // =========================================================================
    function getPerceptionFixturesSummary(npcId, playerId) {
        if (!helper || typeof helper.listPerceptionFixturesForPlayer !== "function") return "";
        try {
            var fixtures = helper.listPerceptionFixturesForPlayer(npcId, playerId || "");
            if (!fixtures || fixtures.isEmpty()) return "";
            var lines = [];
            var count = Math.min(fixtures.size(), 6);
            for (var i = 0; i < count; i++) {
                var fix = fixtures.get(i);
                var summary = String(fix.summary() || "").replace(/\r?\n/g, " ");
                lines.push("- [" + fix.producer() + "] " + summary);
            }
            return lines.join("\n");
        } catch (e) {
            return "";
        }
    }

// =========================================================================
    // 4. 背包物品感知与离散序号选项组装器 (Discrete Menu Builder)
    // =========================================================================
    function getBackpackItemsSummary(npcId) {
        var items = [];
        try {
            var GiftPoolManager = Java.loadClass("com.owlmaddie.items.GiftPoolManager");
            var manager = GiftPoolManager.getInstance();
            var pool = manager.getOrCreatePool(npcId);
            if (!pool) return items;
            var size = (typeof pool.size === "function") ? pool.size() : (pool.length || 0);
            var seen = {};
            var visibleSlot = 1;
            for (var i = 0; i < size; i++) {
                var rec = (typeof pool.get === "function") ? pool.get(i) : pool[i];
                if (!rec) continue;
                var rawId = rec.itemId ? String(rec.itemId) : "unknown";
                var dName = rec.displayName ? String(rec.displayName) : rawId;
                var count = rec.count || 1;
                var enchantDesc = "";
                try {
                    var stack = GiftPoolManager.giftRecordToStack(rec);
                    if (stack && !stack.isEmpty()) {
                        var ItemStackCompat = Java.loadClass('com.owlmaddie.items.ItemStackCompat');
                        var enchList = ItemStackCompat.getEnchantments(stack);
                        if (enchList && !enchList.isEmpty()) {
                            var enchParts = [];
                            for (var ei = 0; ei < enchList.size(); ei++) {
                                enchParts.push(String(enchList.get(ei)));
                            }
                            enchantDesc = " [" + enchParts.join(", ") + "]";
                        }
                    }
                } catch (eEnch) {}

                var itemKey = rawId + enchantDesc;
                if (seen[itemKey]) continue;
                seen[itemKey] = true;

                items.push({
                    slot: visibleSlot,
                    poolIndex: i,
                    itemId: rawId,
                    displayName: dName + enchantDesc,
                    count: count,
                    identity: rawId + ":" + String(rec.snbt || "") + ":" + String(count) + ":" + String(rec.lastModifiedAt || "")
                });
                visibleSlot++;
                if (items.length >= 8) break; // 最多展示前8种关键物品，保持选项高度紧凑
            }
        } catch (eB) {}
        return items;
    }

    function buildDiscreteActionMenu(entity, player, activeState) {
        if (!entity || !hasCchatIdentity(entity.uuid))
            return { prompt: '', optionMap: {}, reason: 'CCHAT_IDENTITY_REQUIRED' };
        var npcId = entity ? String(entity.uuid) : "";
        var playerId = player ? String(player.uuid) : "";
        var runtimeState = getRuntimeBehaviorState(entity);
        var spiritStatus = getReimuSpirit(entity);

        // 1. 物理手持物感知
        var handDesc = "【双手空闲】";
        var hasHandItem = false;
        var handItemName = "";
        try {
            if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.getMainHandItem === "function") {
                var handStack = global.cchatBackpack.getMainHandItem(entity);
                if (handStack && !handStack.isEmpty()) {
                    handItemName = (handStack.getName && typeof handStack.getName().getString === "function")
                        ? handStack.getName().getString() : String(handStack);
                    handDesc = "正拿着【" + handItemName + "】";
                    hasHandItem = true;
                }
            }
        } catch (eH) {}

        // 2. 背包物品感知
        var bpItems = getBackpackItemsSummary(npcId);
        var bpSummary = "空";
        if (bpItems.length > 0) {
            var bpDescList = [];
            for (var bi = 0; bi < bpItems.length; bi++) {
                bpDescList.push(bpItems[bi].displayName + "x" + bpItems[bi].count);
            }
            bpSummary = bpDescList.join(", ");
        }

        // 3. 环境与空间感知
        var fixtureSummary = getPerceptionFixturesSummary(npcId, playerId);

        // 4. 构建确定性映射字典与离散序号候选表
        var optionMap = {};
        var optionLines = [];
        var offeredActions = {};
        var currIdx = 0;

        // [0] 保持当前状态 (keep)
        optionMap[currIdx] = {
            id: currIdx,
            type: "keep",
            label: "无需动作 / 保持原样 / 普通闲聊",
            apply: function () {
                log("Option [0]: Keep current state (0 action overhead).");
            }
        };
        optionLines.push("[" + currIdx + "] 无需身体动作 / 普通闲聊或继续当前行为");
        currIdx++;

        // [1] 延迟/争议 (defer)
        optionMap[currIdx] = {
            id: currIdx,
            type: "defer",
            label: "暂不确定 / 调侃争议 / 需NPC台词先表态",
            apply: function () {
                log("Option [1]: Defer decision to dialogue.");
            }
        };
        optionLines.push("[" + currIdx + "] 意图不明确/调侃恶搞/需NPC先在对话中表态");
        currIdx++;

        // [2] 深度调查/核实证据 (investigate)
        optionMap[currIdx] = {
            id: currIdx,
            type: "investigate",
            label: "深度调查 / 查看背包物品细节与附魔 / 探查环境事实",
            apply: function () {
                log("Option [" + currIdx + "]: DeepTurn investigation selected.");
            }
        };
        optionLines.push("[" + currIdx + "] 深度调查/核实事实/查验背包物品与环境证据 (触发DeepTurn感知解析)");
        currIdx++;


        // 若主手有物品 -> 提供收回背包选项
        if (hasHandItem) {
            (function (hName) {
                var optNo = currIdx;
                optionMap[optNo] = {
                    id: optNo,
                    type: "action",
                    actionId: "STOW_ITEM",
                    label: "收起主手持有的【" + hName + "】回背包",
                    apply: function (ent, ply) {
                        return cchatFSM.applyTransition(ent, ply, { need_transition: true, exit_current: false, enter_action: "STOW_ITEM" });
                    }
                };
                optionLines.push("[" + optNo + "] 把手上拿的【" + hName + "】收回背包，空出手来");
                currIdx++;
            })(handItemName);
        }

        // 背包物品 -> 逐项生成拿出选项
        for (var k = 0; k < bpItems.length; k++) {
            (function (it) {
                var optNo = currIdx;
                optionMap[optNo] = {
                    id: optNo,
                    type: "action",
                    actionId: "HOLD_ITEM",
                    arg: it.slot,
                    poolIndex: it.poolIndex,
                    label: "从背包拿出【" + it.displayName + "】拿在手上展示",
                    apply: function (ent, ply) {
                        var current = getBackpackItemsSummary(String(ent.uuid)).filter(function (entry) { return entry.poolIndex === it.poolIndex; })[0];
                        if (!current || current.identity !== it.identity) return { success: false, reason: 'inventory_changed' };
                        log("Executing HOLD_ITEM: slot=" + it.slot + " poolIndex=" + it.poolIndex + " name=" + it.displayName);
                        if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.holdItem === "function") {
                            var holdRes = global.cchatBackpack.holdItem(ent, { poolIndex: it.poolIndex }, 1, ply);
                            log("HOLD_ITEM result: " + JSON.stringify(holdRes));
                            return holdRes;
                        } else {
                            return { success: false, reason: 'backpack_api_unavailable' };
                        }
                    }
                };
                optionLines.push("[" + optNo + "] 从背包拿出【" + it.displayName + "】拿在手上");
                currIdx++;
            })(bpItems[k]);
        }

        // 状态机专属转移（若处于活动状态中）
        if (activeState && activeState.transitions) {
            for (var trKey in activeState.transitions) {
                var transitionAction = '';
                if (trKey.indexOf("exit:") >= 0) transitionAction = trKey.replace("exit:", "").trim();
                else if (trKey.indexOf("enter:") >= 0) transitionAction = trKey.replace("enter:", "").trim();
                if (transitionAction && transitionAction !== 'none'
                        && (!isRuntimeActionAllowed(transitionAction, runtimeState, spiritStatus, entity)
                            || offeredActions[transitionAction])) continue;
                if (transitionAction && transitionAction !== 'none') offeredActions[transitionAction] = true;
                (function (tk, tDesc) {
                    var optNo = currIdx;
                    optionMap[optNo] = {
                        id: optNo,
                        type: "transition",
                        transitionKey: tk,
                        label: tDesc,
                        apply: function (ent, ply) {
                            var plan = { need_transition: true, exit_current: false, enter_action: null };
                            if (tk.indexOf("exit:") >= 0) {
                                plan.exit_current = true;
                                var sAct = tk.replace("exit:", "").trim();
                                if (sAct && sAct !== "none") plan.enter_action = sAct;
                            } else if (tk.indexOf("enter:") >= 0) {
                                plan.enter_action = tk.replace("enter:", "").trim();
                            }
                            return cchatFSM.applyTransition(ent, ply, plan);
                        }
                    };
                    optionLines.push("[" + optNo + "] " + tDesc);
                    currIdx++;
                })(trKey, activeState.transitions[trKey]);
            }
        }

        // 动态地点记忆候选项 (Remembered Locations)
        try {
            var ChatDataManagerClass = Java.loadClass("com.owlmaddie.chat.ChatDataManager");
            var LocationServiceClass = Java.loadClass("com.owlmaddie.service.CreatureChatLocationService");
            var cData = ChatDataManagerClass.getServerInstance().getOrCreateChatData(npcId);
            if (cData && LocationServiceClass) {
                var locList = LocationServiceClass.listLocationNames(cData);
                if (locList && !locList.isEmpty()) {
                    for (var li = 0; li < locList.size(); li++) {
                        var locName = String(locList.get(li));
                        (function (ln) {
                            var optNo = currIdx;
                            optionMap[optNo] = {
                                id: optNo,
                                type: "action",
                                actionId: "GOTO_POSITION",
                                arg: ln,
                                label: "自主寻路前往已命名的地点【" + ln + "】",
                                apply: function (ent, ply) {
                                    if (helper && ply) {
                                        return { success: !!helper.executeBehavior(ply, String(ent.uuid), "GOTO_POSITION", ln) };
                                    }
                                }
                            };
                            optionLines.push("[" + optNo + "] 前往已记忆地点【" + ln + "】");
                            currIdx++;
                        })(locName);
                    }
                }
            }
        } catch (eLoc) {}

        // 全局通用动作候选项
        var globalCandidates = [];
        globalCandidates.push(runtimeState.protecting
            ? { id: "UNPROTECT", desc: "解除对玩家的保护警戒状态，停止战斗" }
            : { id: "PROTECT", desc: "紧急赶往/传送至玩家身边保护并援救玩家，迎击敌对目标" });
        globalCandidates.push(runtimeState.following
            ? { id: "UNFOLLOW", desc: "停止跟随玩家，原地恢复自由行动或待命" }
            : { id: "FOLLOW", desc: "跟随玩家一起行动探险" });
        globalCandidates.push(runtimeState.sparring
            ? { id: "UNSPAR", desc: "结束/认输切磋比试，收招停手" }
            : { id: "SPAR", desc: "与玩家展开友好切磋比试" });
        globalCandidates.push(
            { id: "SIT_DOWN", desc: "在附近椅子就座休息或原地就座" },
            { id: "STAND_UP", desc: "站起身恢复自由行动" },
            { id: "STAND_STILL", desc: "原地驻留待命，停止闲逛走动" },
            { id: "REQUEST_GIFT", desc: "索要/接受玩家手中的礼物或食物" });
        globalCandidates.push(runtimeState.fleeing
            ? { id: "UNFLEE", desc: "停止逃跑，恢复冷静" }
            : { id: "FLEE", desc: "惊恐避让/远离当前危险与玩家" });

        Object.keys(globalActionRegistry).forEach(function (id) {
            if (id === 'HOLD_ITEM' || id === 'STOW_ITEM' || globalCandidates.some(function (a) { return a.id === id; })) return;
            globalCandidates.push({ id: id, desc: globalActionRegistry[id].desc });
        });
        for (var g = 0; g < globalCandidates.length; g++) {
            if (offeredActions[globalCandidates[g].id]
                    || !isRuntimeActionAllowed(globalCandidates[g].id, runtimeState, spiritStatus, entity)) continue;
            offeredActions[globalCandidates[g].id] = true;
            (function (gc) {
                var optNo = currIdx;
                optionMap[optNo] = {
                    id: optNo,
                    type: "action",
                    actionId: gc.id,
                    label: gc.desc,
                    apply: function (ent, ply) {
                        var shouldExit = (gc.id === "PROTECT" || gc.id === "FOLLOW" || gc.id === "SPAR" || gc.id === "FLEE" || gc.id === "STAND_UP" || gc.id === "SIT_DOWN");
                        return cchatFSM.applyTransition(ent, ply, { need_transition: true, exit_current: shouldExit, enter_action: gc.id });
                    }
                };
                optionLines.push("[" + optNo + "] " + gc.desc);
                currIdx++;
            })(globalCandidates[g]);
        }

        // 组装最终提示词
        var stateTitle = activeState ? ("【" + activeState.name + "】(" + activeState.desc + ")") : "【空闲/待命】";
        var prompt = "你是NPC具身状态机原子决策器（Jev快反射）。NPC当前处于" + stateTitle + "。\n"
            + "【NPC当前真实物理状况与感知】：\n"
            + "- 权威动作状态：FOLLOW=" + (runtimeState.following ? "进行中" : "未进行")
            + "，PROTECT=" + (runtimeState.protecting ? "进行中" : "未进行")
            + "，SPAR=" + (runtimeState.sparring ? "进行中" : "未进行")
            + "，FLEE=" + (runtimeState.fleeing ? "进行中" : "未进行") + "\n"
            + "- 主手状态：" + handDesc + "\n"
            + "- 背包概览：" + bpSummary + "\n";
        if (spiritStatus) {
            prompt += "- 灵梦灵力：" + spiritStatus.value + " / " + (spiritStatus.max || 100)
                + "（同行至少15，护主启动消耗5）\n";
        }
        if (fixtureSummary) {
            prompt += "- 环境感知：" + fixtureSummary + "\n";
        }
        prompt += "\n请根据玩家的发言，从下列候选动作中做出单一选择：\n"
            + optionLines.join("\n") + "\n\n"
            + "严格要求：仅输出唯一匹配的数字编号（如 0、1、2...），禁止任何解释、标点或多余文字！";

        return {
            prompt: prompt,
            optionMap: optionMap,
            runtimeState: runtimeState
        };
    }

    // =========================================================================
    // 5. 快速快反射执行流 (Pre-Reflex Direct Execution & Zero Chat Pollution)
    // =========================================================================

    // =========================================================================
    // 5.5 深度调查与终审管线 (Jev1.5 -> DeepTurn Resolver -> Jev2 Execution)
    // =========================================================================
    function handleInvestigatePipeline(turn, activeState) {
        var resolvers = ['cchat:self_inventory', 'cchat:vision'];
        requestTurn(turn, '选择只读调查器：[0]自身背包；[1]视野。仅输出编号。', turn.message, function (raw) {
            var resolver = parseOption(raw, resolvers);
            if (!resolver || !helper || typeof helper.invokeResolver !== 'function') return;
            var evidence;
            try {
                var result = helper.invokeResolver(resolver, turn.playerId, JSON.stringify({ context: { npcId: turn.npcId } }));
                if (!result || !result.isSuccess() || !result.getData() || !result.getData().isSuccess()) return;
                evidence = String(result.getData().output());
            } catch (e) { log('Resolver failed: ' + e); return; }
            if (!turnValid(turn)) return;
            // Rebuild against live inventory. Never apply resolver slot numbers captured before a network wait.
            var menu = buildDiscreteActionMenu(turn.entity, turn.player, cchatFSM.getActiveState(turn.entity));
            var signature = contextSignature(turn.entity);
            requestTurn(turn, menu.prompt, '玩家：' + JSON.stringify(turn.message)
                + '\n只读证据：' + evidence + (turn.spoken ? '\n已说台词：' + JSON.stringify(turn.spoken) + '。动作必须与台词一致。' : ''), function (decision) {
                var option = parseOption(decision, menu.optionMap);
                if (!option || option.type === 'investigate') return;
                executeTurnOption(turn, option, signature);
            });
        });
    }

    function handlePreReflex(entity, player, message) {
        if (!entity || !player || !JEV_CONFIG.enabled) return;
        if (!hasCchatIdentity(entity.uuid)) return;
        var npcId = String(entity.uuid), now = Date.now();
        cancelTurn(activePlayerTurns[npcId], 'superseded');
        var turn = { id: ++turnSequence, npcId: npcId, playerId: String(player.uuid), entity: entity, player: player,
            message: String(message), dimension: resolveEntityDimension(entity), revision: 0,
            expiresAt: now + JEV_CONFIG.actionLeaseMs, dialogueExpiresAt: now + 20000 };
        activePlayerTurns[npcId] = turn;
        var dialogues = (pendingDialogues[npcId] || []).filter(function (t) { return !t.received && !t.cancelled && now < t.dialogueExpiresAt; });
        dialogues.push(turn); pendingDialogues[npcId] = dialogues;
        var server = getServer();
        if (server && typeof server.scheduleInTicks === 'function') {
            var prune = function () {
                if (activePlayerTurns[npcId] === turn && !turnValid(turn)) cancelTurn(turn, 'context_expired');
                if (Date.now() >= turn.dialogueExpiresAt) {
                    if (activePlayerTurns[npcId] === turn) delete activePlayerTurns[npcId];
                    pendingDialogues[npcId] = (pendingDialogues[npcId] || []).filter(function (t) { return Date.now() < t.dialogueExpiresAt && !t.received; });
                    if (!pendingDialogues[npcId].length) delete pendingDialogues[npcId];
                } else server.scheduleInTicks(20, prune);
            };
            server.scheduleInTicks(20, prune);
        }
        decideTurn(turn);
        return turn;
    }

    function handlePostDialogueReconciliation(entity, player, spokenMessage) {
        if (!entity || !player || !spokenMessage) return;
        var npcId = String(entity.uuid), now = Date.now();
        var pending = (pendingDialogues[npcId] || []).filter(function (t) { return !t.received && !t.cancelled && now < t.dialogueExpiresAt; });
        // CChat events expose no turn id. Concurrent dialogue is ambiguous, even across players.
        // Consume one receipt but suppress every overlapping turn instead of guessing reply order.
        if (pending.length !== 1 || pending[0].playerId !== String(player.uuid)) {
            pending.forEach(function (t) { cancelTurn(t, 'ambiguous_dialogue'); });
            var index = pending.findIndex(function (t) { return t.playerId === String(player.uuid); });
            if (index >= 0) pending[index].received = true;
            pendingDialogues[npcId] = pending;
            return;
        }
        var turn = pending[0]; turn.received = true;
        if (!turnValid(turn)) return;
        turn.spoken = String(spokenMessage);
        turn.revision++;
        if (turn.request && turn.request.cancel) turn.request.cancel('dialogue_updated');
        if (!turn.applied) { decideTurn(turn); return; }
        // Regret is limited to the item successfully equipped by this very turn.
        if (turn.applied !== 'HOLD_ITEM' || !turn.heldItem || handIdentity(entity) !== turn.heldItem) return;
        var signature = contextSignature(entity);
        requestTurn(turn, '根据NPC实际台词决定是否收回本轮刚拿出的物品。仅输出 [0]保持 或 [1]收回。',
            '台词：' + JSON.stringify(turn.spoken), function (raw) {
                if (parseOption(raw, { 0: 'keep', 1: 'stow' }) !== 'stow') return;
                if (handIdentity(entity) !== turn.heldItem || contextSignature(entity) !== signature) return;
                executeTurnOption(turn, { type: 'action', actionId: 'STOW_ITEM', label: '根据台词收回本轮拿出的物品',
                    apply: function () { return cchatFSM.enterAction(entity, player, 'STOW_ITEM'); } }, signature);
            });
    }

    // Editor/runtime adapter: this exposes a bounded decision receipt without
    // granting the graph an arbitrary body mutation API. The caller owns the
    // actor; Jev only returns the model text for a success/fallback branch.
    function evaluateDecision(actorUuid, observerUuid, prompt, timeoutTicks, onDone) {
        var entity = getEntityByUuid(String(actorUuid || ''));
        var player = getPlayerByUuid(String(observerUuid || ''));
        if (!entity || !player || typeof onDone !== 'function' || !JEV_CONFIG.enabled) return false;
        if (!hasCchatIdentity(actorUuid)) return false;
        var started = Date.now(), limit = Math.max(1, Number(timeoutTicks || 200)) * 50;
        queryJevModelAsync('你是受限的 JEV 决策器。只根据给定提示返回一个决定，不执行实体动作。',
            String(prompt || ''), function (raw, meta) {
                if (!hasCchatIdentity(actorUuid)) { onDone({ status: 'fallback', reason: 'CCHAT_IDENTITY_REQUIRED' }); return; }
                if (Date.now() - started > limit) { onDone({ status: 'fallback', reason: 'JEV_DECISION_TIMEOUT' }); return; }
                if (!raw || !String(raw).trim()) { onDone({ status: 'fallback', reason: (meta && meta.status) || 'EMPTY_DECISION' }); return; }
                onDone({ status: 'success', reason: 'JEV_DECISION_RECEIVED', decision: String(raw).trim() });
            });
        return true;
    }


    // =========================================================================
    if (helper) {
        if (typeof helper.onPlayerSendMessage === "function") {
            helper.onPlayerSendMessage(function (event) {
                if (!JEV_CONFIG.enabled) return;
                if (typeof event.isAutoGenerated === "function" && event.isAutoGenerated()) return;
                var rawMessage = String(event.getMessage ? event.getMessage() : (event.message || "")).trim();
                var entity = event.getEntity ? event.getEntity() : null;
                var entityId = String(event.getEntityId ? event.getEntityId() : (event.entityId || ""));
                if (!entity && entityId) {
                    entity = getEntityByUuid(entityId);
                }
                var player = event.getPlayer ? event.getPlayer() : getPlayerByUuid(String(event.playerId || ""));
                if (rawMessage && entity) {
                    handlePreReflex(entity, player, rawMessage);
                }
            });
        }

        // 挂接 Jev3 后验对齐与反悔修正监听 (监听 NPC 说话完毕事件)
        if (typeof helper.onPlayerReceiveMessage === "function") {
            helper.onPlayerReceiveMessage(function (event) {
                if (!JEV_CONFIG.enabled) return;
                try {
                    var spokenMessage = String(event.getMessage ? event.getMessage() : (event.message || "")).trim();
                    var entity = event.getEntity ? event.getEntity() : null;
                    if (!entity) {
                        var entityId = String(event.getEntityId ? event.getEntityId() : (event.entityId || ""));
                        entity = getEntityByUuid(entityId);
                    }
                    var player = event.getPlayer ? event.getPlayer() : null;
                    if (spokenMessage && entity) {
                        handlePostDialogueReconciliation(entity, player, spokenMessage);
                    }
                } catch (eRecv) {
                    console.warn("[JevEngine] onPlayerReceiveMessage reconciliation error: " + eRecv);
                }
            });
        }
    }

    function buildDynamicPreReflexPrompt(activeState, entity, player) {
        var menu = buildDiscreteActionMenu(entity, player, activeState);
        return menu.prompt;
    }

    if (typeof global !== "undefined") {
        global.cchatFSM = cchatFSM;
        global.cchatActorControl.register('jev_wait', {
            supports: function(entity) { return !!entity && ownsWaiting(entity); },
            admission: function() { return {reason:'BODY_BUSY'}; },
            inspect: function() { return {state:'waiting'}; }
        });
        global.jevEngine = {
            config: JEV_CONFIG,
            cancelAll: cancelAll,
            evaluateDecision: evaluateDecision,
            handlePreReflex: handlePreReflex,
            handlePostDialogueReconciliation: handlePostDialogueReconciliation,
            buildDiscreteActionMenu: buildDiscreteActionMenu,
            buildPreReflexPrompt: buildDynamicPreReflexPrompt
        };
    }

    log("Universal Dynamic Jev Engine loaded successfully.");
})();
