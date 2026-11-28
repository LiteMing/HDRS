// priority: 40
// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reimu atomic world operations for published action graphs
 *
 * - Shrine mode: Walks on ground, manages shrines, cooking, meals, tea, sleeping.
 * - Adventure mode: Explicitly opted in via interaction panel button ('一同外出冒险').
 *   Explicitly activates YH's companion Goal; YH owns flight movement and avoidance.
 * - Cross-dimension companion follow: seamlessly teleports along with the player
 *   into/out of stage dimensions (dynamicstage:stg_stage) or other dimensions.
 */
(function () {
    // Every policy branch is in the published graph. This adapter only samples
    // the world, applies one operation, or updates a graph-owned state field.
    function dispatchAdventure(event, entity, player, server) {
        if (!isReimu(entity)) return { success: false, reason: 'not_reimu', spirit: 0 };
        var engine = global.cchatEngineEvents;
        if (!engine || typeof engine.dispatch !== 'function') return { success: false, reason: 'adventure_graph_unavailable', spirit: getSpirit(entity) };
        return engine.dispatch('reimu_adventure_' + event, { entity: entity, player: player, server: server || getServer() });
    }
    function enterAdventure(entity, state, player) { return dispatchAdventure('start', entity, player, getServer()); }
    function handleSpiritExhaustion(entity, server) { return dispatchAdventure('exhausted', entity, null, server).success; }
    function operationContext(context) {
        var execution = context;
        context = execution.shared || execution;
        if (!context.entity || typeof context.entity === 'function') {
            context.entity = getEntityByUuid(getServer(), execution.bindings.actor_uuid);
            context.server = getServer();
        }
        context.state = ensureState(context.entity);
        context.server = context.server || getServer();
        context.nowTick = currentServerTick(context.server);
        return context;
    }
    function applyOperation(operation, context, p) {
        var c = operationContext(context), e = c.entity, s = c.state, player = c.player;
        if (!e || !isReimu(e)) return { status: 'fallback', reason: 'not_reimu' };
        var ok = true, reason = operation;
        if (operation === 'sample') {
            c.mode = readStoredMode(e); c.spirit = getSpirit(e); c.interval = spiritDrainInterval(e);
            c.drainChanged = s.spiritDrainInterval !== c.interval || s.nextSpiritDrainTick < 0;
            c.drainDue = c.nowTick >= s.nextSpiritDrainTick;
            c.missingTicks = s.noPlayerSince < 0 ? 0 : c.nowTick - s.noPlayerSince;
            c.returnDue = s.nextReturnAttempt < 0 || c.nowTick >= s.nextReturnAttempt;
            c.finitePosition = hasFinitePosition(e);
        } else if (operation === 'test') {
            var parts = p.field.split('.'), value = c;
            for (var i = 0; i < parts.length; i++) value = value == null ? undefined : value[parts[i]];
            var expected = p.text !== undefined ? p.text : p.number;
            if (p.operator === 'eq') ok = value === expected;
            else if (p.operator === 'gt') ok = value > expected;
            else if (p.operator === 'gte') ok = value >= expected;
            else if (p.operator === 'lt') ok = value < expected;
            else if (p.operator === 'truthy') ok = !!value;
            else throw new Error('Unsupported adventure comparison');
        } else if (operation === 'set') {
            if (!Object.prototype.hasOwnProperty.call(s, p.field)) throw new Error('Unknown adventure state field ' + p.field);
            s[p.field] = typeof s[p.field] === 'boolean' ? !!p.number : p.text !== undefined ? p.text : p.number;
        } else if (operation === 'increment') {
            if (!Object.prototype.hasOwnProperty.call(s, p.field)) throw new Error('Unknown adventure counter ' + p.field);
            s[p.field] = (Number(s[p.field]) || 0) + p.number;
        } else if (operation === 'eligibility') {
            c.result = adventureEligibility(e); ok = c.result.success; reason = c.result.reason;
        } else if (operation === 'activate') {
            // Recheck at the mutation boundary; no synthetic start acknowledgement.
            c.result = adventureEligibility(e); if (!c.result.success) return { status: 'fallback', reason: c.result.reason };
            startCompanionFlight(e, player, s);
            clearShrineActivities(e); enableFlight(e); setAdventureMovementLock(e, true);
            s.active = true; s.companionId = player ? entityId(player) : '';
            s.noPlayerSince = -1; s.nextReturnAttempt = -1; s.returnRequested = '';
            s.locomotion = 'FLIGHT'; s.walkCandidateTicks = 0; s.flightCandidateTicks = 0; s.walkLatchTicks = 0; s.stuckTicks = 0;
            s.spiritDrainInterval = spiritDrainInterval(e); s.nextSpiritDrainTick = c.nowTick + s.spiritDrainInterval;
            s.exhaustionHandled = false;
            writeStoredMode(e, ADVENTURE_MODE, player);
            try { e.tags.remove('cchat_reimu_spirit_hungry'); } catch (ignored) {}
            registerReimuEntity(e); suppressFollowPlayerGoal(e, s);
            ok = readStoredMode(e) === ADVENTURE_MODE;
            c.result = { success: ok, reason: ok ? 'started' : 'mode_write_failed', spirit: getSpirit(e) };
            if (!ok) leaveAdventure(e, s, c.server);
        } else if (operation === 'schedule_drain') {
            s.spiritDrainInterval = c.interval; s.nextSpiritDrainTick = c.nowTick + c.interval;
        } else if (operation === 'consume_spirit') {
            var api = spiritApi();
            var consumed = api && api.consumeSpirit ? api.consumeSpirit(e, p.number,
                dimensionId(e.level) === HIGH_PRESSURE_DIMENSION ? 'adventure_stage' : 'adventure') : null;
            ok = !!(consumed && consumed.success); c.spirit = getSpirit(e);
            reason = ok ? 'spirit_consumed' : 'spirit_consume_failed';
        } else if (operation === 'find_player') {
            c.player = nearestActivePlayer(c.server, e, s).player; ok = !!c.player;
        } else if (operation === 'bind_player') {
            s.companionId = entityId(player); s.noPlayerSince = -1;
            writeStoredMode(e, ADVENTURE_MODE, player);
            if (s.locomotion === 'FLIGHT') startCompanionFlight(e, player, s);
        } else if (operation === 'find_remote_player') {
            var id = s.companionId;
            c.player = id ? findOnlinePlayer(c.server, id) : null;
            ok = !!(c.player && (!c.player.isAlive || c.player.isAlive()) && dimensionId(c.player.level) !== dimensionId(e.level));
        } else if (operation === 'teleport_companion') {
            ok = teleportCompanion(player, e);
            if (ok) {
                c.entity = findReimu(c.server, entityId(e)) || e;
                registerReimuEntity(c.entity);
                if (c.rebindDimension) c.rebindDimension(dimensionId(c.entity.level));
            }
            reason = ok ? 'dimension_followed' : 'dimension_transfer_failed';
        } else if (operation === 'mark_missing') {
            releaseCompanionFlight(e, s);
            if (s.noPlayerSince < 0) s.noPlayerSince = c.nowTick;
            c.missingTicks = c.nowTick - s.noPlayerSince;
        } else if (operation === 'request_return') {
            releaseCompanionFlight(e, s);
            s.returnRequested = p.text;
        } else if (operation === 'schedule_return') {
            s.nextReturnAttempt = c.nowTick + p.number;
        } else if (operation === 'resolve_home') {
            c.home = readHome(e);
            ok = !!(c.home && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(c.home.dimension) && [c.home.x, c.home.y, c.home.z].every(Number.isFinite));
            reason = ok ? 'home_resolved' : 'home_unavailable';
        } else if (operation === 'teleport_home') {
            ok = !!c.home && teleportHome(e, c.home, c.server);
            if (ok) { c.entity = findReimu(c.server, entityId(e)) || e; registerReimuEntity(c.entity); }
            reason = ok ? 'home_arrived' : 'home_transfer_failed';
        } else if (operation === 'finish_return') {
            var oldCompanion = s.companionId || s.followBeneficiaryId || s.followDelegatorId || '';
            c.wasExhausted = s.returnRequested === 'exhausted';
            if (c.wasExhausted) closeCreatureChatTerms(c.server, entityId(e), s, ['UNPROTECT']);
            clearShrineActivities(e); leaveAdventure(e, s, c.server);
            if (s.returnRequested === 'missing') broadcastMessage(c.server, entityId(e), '附近已经没人了，我先回神社。要找我的话就来神社吧。', '返程', oldCompanion);
            s.returnRequested = '';
            c.result = { success: true, reason: 'returned' };
        } else if (operation === 'exhaustion_message') {
            if (!s.exhaustionHandled) broadcastMessage(c.server, entityId(e), '不行了……肚子彻底饿扁了，一点力气都没有了，我先回神社吃饭去了！', '灵力耗尽', s.companionId || s.followBeneficiaryId || s.followDelegatorId || '', true);
            s.exhaustionHandled = true;
            try { if (e.setTarget) e.setTarget(null); } catch (ignored) {}
        } else if (operation === 'recover_hunger') {
            c.afterComplete = c.afterComplete || [];
            c.afterComplete.push(function () { triggerHungerRecovery(e, c.server); });
        } else if (operation === 'cleanup') {
            leaveAdventure(e, s, c.server);
        } else if (operation === 'sample_locomotion') {
            c.combat = hasCombatTarget(e); c.distSq = playerDistanceSq(player, e);
            c.playerWalking = isPlayerWalkingGrounded(player);
            c.entityGrounded = hasSolidGroundBelow(e, 3.8); c.playerGrounded = c.playerWalking || hasSolidGroundBelow(player, 2.5);
            c.dy = Math.abs(safeCoord(e, 'y') - safeCoord(player, 'y'));
            c.grounded = c.entityGrounded && (c.playerGrounded || c.dy <= 2.5);
            c.shouldWalk = c.grounded && c.playerWalking && c.distSq <= 16 * 16;
            c.combatNeedsFlight = !hasSolidGroundBelow(e, 2.5) || !c.playerWalking || s.locomotion === 'FLIGHT';
            c.playerFlying = !!(player.abilities && player.abilities.flying) || !!(player.isFallFlying && player.isFallFlying());
            c.cliff = !hasSolidGroundBelow(e, 4);
            c.softFlight = c.distSq > 17 * 17 || !c.grounded || !c.playerWalking;
            c.flightReason = c.distSq > 17 * 17 ? 'SOFT_OUT_OF_RANGE' : (!c.grounded ? 'LOST_GROUND' : 'PLAYER_AIRBORNE');
            var ex = safeCoord(e, 'x'), ez = safeCoord(e, 'z'), dx = safeCoord(player, 'x') - ex, dz = safeCoord(player, 'z') - ez;
            c.dist2D = Math.sqrt(dx * dx + dz * dz);
            c.stuckSample = s.walkLatchTicks <= 0 && c.dist2D > 3.5 && (ex - s.lastStuckX) * (ex - s.lastStuckX) + (ez - s.lastStuckZ) * (ez - s.lastStuckZ) < 0.05 * 0.05;
            s.lastStuckX = ex; s.lastStuckZ = ez;
        } else if (operation === 'remember_flight_reason') {
            s.flightCandidateReason = c.flightReason;
        } else if (operation === 'flight') {
            transitionToFlight(e, player, s, p.text || c.flightReason, { ticks: s.flightCandidateTicks, dist: Math.sqrt(c.distSq).toFixed(1) });
        } else if (operation === 'walk') {
            transitionToWalk(e, player, s, 'STABLE_GROUND_DETECTED', { walkTicks: s.walkCandidateTicks, dist: Math.sqrt(c.distSq).toFixed(1) });
        } else if (operation === 'enable_flight') { enableFlight(e);
        } else if (operation === 'enable_walk') { enableWalk(e);
        } else if (operation === 'steer_walk') { tickGroundCompanion(e, player, s, c.nowTick);
        } else if (operation === 'steer_flight') { tickFlightCompanion(e, player, s, c.nowTick);
        } else if (operation === 'catchup') {
            try {
                var x = safeCoord(player, 'x') + 1.8, y = safeCoord(player, 'y') + 1.8, z = safeCoord(player, 'z') + 1.8;
                if (e.teleportTo) e.teleportTo(x, y, z); else e.setPos(x, y, z);
                ok = teleportArrived(e, e.level, dimensionId(e.level), x, y, z);
                if (!ok) reason = 'catchup_failed';
            } catch (error) { ok = false; reason = 'catchup_failed'; }
        } else if (operation === 'failure') {
            c.result = c.result && c.result.success === false ? c.result : { success: false, reason: c.failureReason || 'adventure_operation_failed', spirit: getSpirit(e) };
            ok = false; reason = c.result.reason;
        } else if (operation === 'result') {
            c.result = { success: p.number === 1, reason: p.text || reason, spirit: getSpirit(e) };
            ok = c.result.success; reason = c.result.reason;
        } else throw new Error('Unknown adventure operation ' + operation);
        if (!ok && operation !== 'test') c.failureReason = reason;
        return { status: ok ? 'success' : 'fallback', reason: reason };
    }
    global.cchatReimuAdventureEngine = {
        execute: function (operation, context, params) {
            try { return applyOperation(operation, context, params); }
            catch (error) {
                context = context.shared || context;
                if (operation === 'activate' && context.entity && context.state) {
                    try { leaveAdventure(context.entity, context.state, context.server || getServer()); } catch (cleanupError) {}
                }
                context.failureReason = String(error.message || error);
                context.result = { success: false, reason: context.failureReason };
                return { status: 'fallback', reason: context.failureReason.slice(0, 256) };
            }
        },
        dispatch: dispatchAdventure
    };
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    var HOME_TAG = 'cchat_structure_home';
    var MODE_KEY = 'cchat_reimu_outer_mode';
    var ADVENTURE_TAG = 'cchat_reimu_adventure';
    var SHRINE_MODE = 'SHRINE';
    var ADVENTURE_MODE = 'ADVENTURE';

    var ACTIVE_PLAYER_RADIUS = 64.0;
    var NO_PLAYER_GRACE_TICKS = 400;
    var RETURN_RETRY_TICKS = 200;
    var TELEPORT_CATCHUP_DISTANCE_SQ = 56.0 * 56.0;
    var MIN_ADVENTURE_SPIRIT = 15;
    var NORMAL_SPIRIT_DRAIN_TICKS = 400;
    var STAGE_SPIRIT_DRAIN_TICKS = 200;
    var HIGH_PRESSURE_DIMENSION = 'dynamicstage:stg_stage';

    var stateByReimu = {};
    var currentServer = null;
    ServerEvents.loaded(function (event) {
        currentServer = event.server;
    });

    function getServer() {
        if (currentServer) return currentServer;
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    var ComponentClass = null;
    try { ComponentClass = Java.loadClass('net.minecraft.network.chat.Component'); } catch (ignored) {}
    if (!ComponentClass && typeof Component !== 'undefined') ComponentClass = Component;
    var UUID = Java.loadClass('java.util.UUID');
    var Vec3Class = Java.loadClass('net.minecraft.world.phys.Vec3');
    var CompanionApi = null;
    try { CompanionApi = Java.loadClass('dev.xkmc.youkaishomecoming.compat.kubejs.YHCompanionApi'); } catch (ignored) {}
    var GoalFlagClass = null;
    try { GoalFlagClass = Java.loadClass('net.minecraft.world.entity.ai.goal.Goal$Flag'); } catch (ignored) {}
    var BlockPosClass = null;
    try { BlockPosClass = Java.loadClass('net.minecraft.core.BlockPos'); } catch (ignored) {}
    var MutableBlockPosClass = null;
    try { MutableBlockPosClass = Java.loadClass('net.minecraft.core.BlockPos$MutableBlockPos'); } catch (ignored) {}
    var sharedMutablePos = null;
    try {
        if (MutableBlockPosClass) sharedMutablePos = new MutableBlockPosClass();
    } catch (ignored) {}

    function setAdventureMovementLock(entity, locked) {
        if (!entity || !entity.goalSelector || !GoalFlagClass) return;
        try {
            var flag = GoalFlagClass.MOVE;
            var selector = entity.goalSelector;
            // 永远确保 MOVE flag 畅通，避免锁死 CChat 的 FollowPlayerGoal 与原版 MoveControl
            if (typeof selector.enableControlFlag === 'function') selector.enableControlFlag(flag);
            else if (typeof selector.enableControl === 'function') selector.enableControl(flag);
            else if (typeof selector.m_25374_ === 'function') selector.m_25374_(flag);
        } catch (ignored) {}
    }


    /**
     * 压制 CreatureChat 的地面寻路跟随 Goal (com.owlmaddie.goals.FollowPlayerGoal)
     * 当灵梦进入 3D 空中伴飞 (FLIGHT) 姿态时，CChat 的地面寻路 Goal 会抢占 MOVE/LOOK 控制标志并调用地面导航，
     * 从而干扰 3D 伴飞平滑飞行的力向量与位置。此处将其临时移除并保存。
     */
    function suppressFollowPlayerGoal(entity, state) {
        if (!entity || !entity.goalSelector) return;
        if (!state) state = ensureState(entity);
        try {
            var selector = entity.goalSelector;
            var goals = null;
            if (typeof selector.getAvailableGoals === 'function') goals = selector.getAvailableGoals();
            else if (typeof selector.m_148105_ === 'function') goals = selector.m_148105_();
            if (!goals) return;
            var toRemove = [];
            var iter = goals.iterator ? goals.iterator() : (goals[Symbol.iterator] ? goals[Symbol.iterator]() : null);
            if (!iter) return;
            while (iter.hasNext ? iter.hasNext() : true) {
                var wrapped = iter.next ? (iter.hasNext ? iter.next() : iter.next().value) : null;
                if (!wrapped) break;
                var g = typeof wrapped.getGoal === 'function' ? wrapped.getGoal()
                    : (typeof wrapped.m_26015_ === 'function' ? wrapped.m_26015_() : wrapped.goal);
                if (!g) continue;
                var gName = '';
                try {
                    gName = g.getClass ? String(g.getClass().getName() || '') : (g.name || '');
                } catch (eClass) {}
                if (gName.indexOf('FollowPlayerGoal') !== -1) {
                    if (typeof wrapped.stop === 'function') wrapped.stop();
                    else if (typeof wrapped.m_8041_ === 'function') wrapped.m_8041_();
                    toRemove.push(g);
                    state._suppressedFollowPlayerGoal = g;
                }
            }
            for (var r = 0; r < toRemove.length; r++) {
                var targetGoal = toRemove[r];
                if (typeof selector.removeGoal === 'function') {
                    selector.removeGoal(targetGoal);
                } else if (typeof selector.m_25363_ === 'function') {
                    selector.m_25363_(targetGoal);
                }
            }
        } catch (ignoredPurge) {}
    }

    /**
     * 恢复 CreatureChat 的地面寻路跟随 Goal (FollowPlayerGoal)
     * 当灵梦切换为地面步行跟随 (WALK) 或完全退出冒险飞行模式时恢复。
     */
    function restoreFollowPlayerGoal(entity, state) {
        if (!entity || !entity.goalSelector) return;
        if (!state) state = ensureState(entity);
        var savedGoal = state._suppressedFollowPlayerGoal;
        if (!savedGoal) return;
        try {
            var selector = entity.goalSelector;
            var goals = null;
            if (typeof selector.getAvailableGoals === 'function') goals = selector.getAvailableGoals();
            else if (typeof selector.m_148105_ === 'function') goals = selector.m_148105_();
            var alreadyHasGoal = false;
            if (goals) {
                var iter = goals.iterator ? goals.iterator() : (goals[Symbol.iterator] ? goals[Symbol.iterator]() : null);
                if (iter) {
                    while (iter.hasNext ? iter.hasNext() : true) {
                        var wrapped = iter.next ? (iter.hasNext ? iter.next() : iter.next().value) : null;
                        if (!wrapped) break;
                        var g = typeof wrapped.getGoal === 'function' ? wrapped.getGoal()
                            : (typeof wrapped.m_26015_ === 'function' ? wrapped.m_26015_() : wrapped.goal);
                        if (!g) continue;
                        var gName = '';
                        try {
                            gName = g.getClass ? String(g.getClass().getName() || '') : (g.name || '');
                        } catch (eClass) {}
                        if (gName.indexOf('FollowPlayerGoal') !== -1) {
                            alreadyHasGoal = true;
                            break;
                        }
                    }
                }
            }
            if (!alreadyHasGoal) {
                if (typeof selector.addGoal === 'function') {
                    selector.addGoal(3, savedGoal);
                } else if (typeof selector.m_25352_ === 'function') {
                    selector.m_25352_(3, savedGoal);
                }
            }
            state._suppressedFollowPlayerGoal = null;
        } catch (ignoredRestore) {}
    }

    function suppressGroundStrollGoals(entity, currentTick) {
        if (!entity || !entity.goalSelector) return;
        var state = ensureState(entity);
        if (typeof currentTick === 'number') {
            if (state._lastGoalSuppressTick && (currentTick - state._lastGoalSuppressTick < 20)) {
                return;
            }
            state._lastGoalSuppressTick = currentTick;
        }
        try {
            var selector = entity.goalSelector;
            var goals = null;
            if (typeof selector.getAvailableGoals === 'function') goals = selector.getAvailableGoals();
            else if (typeof selector.m_148105_ === 'function') goals = selector.m_148105_();
            if (!goals) return;
            var iter = goals.iterator();
            while (iter.hasNext()) {
                var wrapped = iter.next();
                var g = typeof wrapped.getGoal === 'function' ? wrapped.getGoal()
                    : (typeof wrapped.m_26015_ === 'function' ? wrapped.m_26015_() : wrapped.goal);
                if (!g) continue;
                var gName = String(g.getClass().getSimpleName() || '');
                if (gName.indexOf('RandomStroll') !== -1 || gName.indexOf('WaterAvoiding') !== -1) {
                    if (typeof wrapped.stop === 'function') wrapped.stop();
                    else if (typeof wrapped.m_8041_ === 'function') wrapped.m_8041_();
                }
            }
        } catch (ignored) {}
    }

    var KubeJSEventHelper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie && com.owlmaddie.events && com.owlmaddie.events.KubeJSEventHelper);

    function log(message) {
        console.info('[cchat-reimu-flight] ' + message);
    }

    function warn(message) {
        console.warn('[cchat-reimu-flight] ' + message);
    }

    function isAdventureMode(entity) {
        if (!isReimu(entity)) return false;
        return readStoredMode(entity) === ADVENTURE_MODE;
    }

    function isReimu(entity) {
        if (!entity) return false;
        try {
            var runtime = global.cchatDirectorRuntime;
            if (!runtime || typeof runtime.hasCchatIdentity !== 'function'
                || runtime.hasCchatIdentity(entityId(entity)) !== true) return false;
            var typeStr = String(entity.type || '');
            var living = typeof entity.isLiving === 'function' ? entity.isLiving() : true;
            return living && (typeStr === REIMU_ENTITY_ID || typeStr.indexOf('shrine_maiden') !== -1 || typeStr.indexOf('reimu') !== -1);
        } catch (ignored) {
            return false;
        }
    }

    function entityId(entity) {
        try { return String(entity.uuid); } catch (ignored) { return ''; }
    }

    function dimensionId(level) {
        try { return String(level.dimension); } catch (ignored) { return ''; }
    }

    function parseResourceLocation(dimInput) {
        if (!dimInput) return null;
        try {
            if (typeof dimInput.location === "function") return dimInput.location();
            if (dimInput.location && typeof dimInput.location === "object") return dimInput.location;
        } catch (e) {}
        try {
            if (typeof dimInput.dimension === "function") {
                var d = dimInput.dimension();
                if (d && typeof d.location === "function") return d.location();
                if (d) dimInput = d;
            } else if (dimInput.dimension) {
                dimInput = dimInput.dimension;
            }
        } catch (eDim) {}
        try {
            var str = String(dimInput);
            if (str === "[object Object]") {
                str = dimensionId(dimInput);
            }
            if (str.indexOf("/") !== -1) {
                str = str.substring(str.indexOf("/") + 1).replace("]", "").trim();
            }
            var ResourceLocation = Java.loadClass("net.minecraft.resources.ResourceLocation");
            if (str.indexOf(":") !== -1) {
                var parts = str.split(":");
                return new ResourceLocation(parts[0], parts[1]);
            }
            return new ResourceLocation(str);
        } catch (e2) {
            return null;
        }
    }

    function performDimensionTeleport(entity, targetLevel, targetDimLoc, destX, destY, destZ, yaw, pitch) {
        if (!entity || !targetDimLoc) return false;
        var pYaw = typeof yaw === 'number' && isFinite(yaw) ? yaw : 0.0;
        var pPitch = typeof pitch === 'number' && isFinite(pitch) ? pitch : 0.0;

        // 1. 尝试 KubeJS 封装的 entity.teleportTo(ResourceLocation, x, y, z, yaw, pitch)
        try {
            if (typeof entity.teleportTo === 'function') {
                entity.teleportTo(targetDimLoc, destX, destY, destZ, pYaw, pPitch);
                if (teleportArrived(entity, targetLevel, String(targetDimLoc), destX, destY, destZ)) return true;
            }
        } catch (eTeleport) {
            warn('entity.teleportTo cross-dimension failed: ' + eTeleport);
        }

        // 2. 尝试原版 TeleportCommand.performTeleport
        try {
            var TeleportCommand = Java.loadClass('net.minecraft.server.commands.TeleportCommand');
            var Collections = Java.loadClass('java.util.Collections');
            var src = entity.createCommandSourceStack ? entity.createCommandSourceStack() : null;
            if (src && targetLevel) {
                TeleportCommand.performTeleport(src, entity, targetLevel, destX, destY, destZ, Collections.emptySet(), pYaw, pPitch, null);
                return teleportArrived(entity, targetLevel, String(targetDimLoc), destX, destY, destZ);
            }
        } catch (ePerform) {
            warn('TeleportCommand.performTeleport failed: ' + ePerform);
        }

        return false;
    }

    function teleportArrived(entity, level, dimension, x, y, z) {
        var current = entity;
        try { if (level && level.getEntity) current = level.getEntity(UUID.fromString(entityId(entity))) || entity; } catch (ignored) {}
        return !!current && dimensionId(current.level) === dimension && hasFinitePosition(current)
            && Math.abs(safeCoord(current, 'x') - x) < 0.5
            && Math.abs(safeCoord(current, 'y') - y) < 0.5
            && Math.abs(safeCoord(current, 'z') - z) < 0.5;
    }

    function readHome(entity) {
        try {
            var root = entity.persistentData;
            if (!root || !root.contains(HOME_TAG)) return null;
            var tag = root.getCompound(HOME_TAG);
            var name = String(tag.getString('name'));
            if (!name || !tag.contains('dimension') || !tag.contains('x') || !tag.contains('y') || !tag.contains('z')) return null;
            return {
                name: name,
                dimension: String(tag.getString('dimension')),
                x: Number(tag.getInt('x')),
                y: Number(tag.getInt('y')),
                z: Number(tag.getInt('z')),
                hasBounds: !!tag.getBoolean('hasBounds'),
                minX: Number(tag.getInt('minX')),
                minY: Number(tag.getInt('minY')),
                minZ: Number(tag.getInt('minZ')),
                maxX: Number(tag.getInt('maxX')),
                maxY: Number(tag.getInt('maxY')),
                maxZ: Number(tag.getInt('maxZ'))
            };
        } catch (error) {
            warn('cannot read shrine home: ' + error);
            return null;
        }
    }

    function readStoredMode(entity) {
        try {
            var value = String(entity.persistentData.getString(MODE_KEY));
            return value === ADVENTURE_MODE ? ADVENTURE_MODE : SHRINE_MODE;
        } catch (ignored) {
            return SHRINE_MODE;
        }
    }

    function writeStoredMode(entity, mode, companionPlayer) {
        try { entity.persistentData.putString(MODE_KEY, mode); } catch (ignored) {}
        try {
            if (companionPlayer && typeof companionPlayer.getUuid === 'function') {
                var pUuid = companionPlayer.getUuid();
                var eUuid = typeof entity.getUuid === 'function' ? entity.getUuid() : entity.uuid;
                if (companionPlayer.persistentData && eUuid) {
                    companionPlayer.persistentData.putUUID('cchat_reimu_companion', eUuid);
                }
            } else if (mode !== ADVENTURE_MODE) {
            }
        } catch (ignoredUuid) {}
        try {
            if (!entity.tags) return;
            if (mode === ADVENTURE_MODE) {
                entity.tags.add(ADVENTURE_TAG);
            } else {
                entity.tags.remove(ADVENTURE_TAG);
            }
        } catch (ignored2) {}
    }

    function ensureState(entity) {
        var id = entityId(entity);
        var state = stateByReimu[id];
        if (!state) {
            state = {
                active: false,
                companionId: '',
                flightPlayerId: '',
                noPlayerSince: -1,
                nextReturnAttempt: -1,
                followKnown: false,
                followBeneficiaryId: '',
                followDelegatorId: '',
                lastNavTick: 0,
                locomotion: 'FLIGHT',
                walkCandidateTicks: 0,
                flightCandidateTicks: 0,
                walkLatchTicks: 0,
                stuckTicks: 0,
                lastStuckX: 0,
                lastStuckZ: 0,
                nextSpiritDrainTick: -1,
                spiritDrainInterval: 0,
                exhaustionHandled: false,
                returnRequested: '',
                inCombatTicks: 0,
                flightCandidateReason: ''
            };
            stateByReimu[id] = state;
        }
        return state;
    }

    function stopCreatureChatNavigation(id) {
        if (!id || typeof CreatureChatEvents === 'undefined') return;
        try {
            if (CreatureChatEvents.isNavigating && CreatureChatEvents.isNavigating(id)) {
                CreatureChatEvents.stopGoto(id);
            }
        } catch (error) {
            warn('cannot stop fixed navigation for ' + id + ': ' + error);
        }
    }

    function clearShrineActivities(entity) {
        var id = entityId(entity);
        stopCreatureChatNavigation(id);
        try {
            if (typeof global !== 'undefined' && global.reimuFeed && global.reimuFeed.stop) {
                global.reimuFeed.stop(entity);
            }
        } catch (error) {
            warn('cannot suspend feed state for ' + id + ': ' + error);
        }
        try {
            if (typeof global !== 'undefined' && global.reimuRoutine && global.reimuRoutine.suspendForAdventure) {
                global.reimuRoutine.suspendForAdventure(entity);
            }
        } catch (error2) {
            warn('cannot suspend routine state for ' + id + ': ' + error2);
        }
        try {
            if (entity.isPassenger && entity.isPassenger()) entity.stopRiding();
        } catch (ignored) {}
        try {
            if (entity.navigation) entity.navigation.stop();
        } catch (ignored2) {}
        try {
            if (entity.tags) {
                entity.tags.remove('cchat_waiting');
                entity.tags.remove('cchat_reimu_resting');
                entity.tags.remove('cchat_reimu_cooking');
                entity.tags.remove('cchat_seating_nav');
            }
        } catch (ignored3) {}
    }

    function companionFlightOwner(entity) {
        return 'cchat:reimu-adventure:' + entityId(entity);
    }

    function startCompanionFlight(entity, player, state) {
        if (!CompanionApi || Number(CompanionApi.getApiVersion()) < 2) throw new Error('YH_COMPANION_API_REQUIRES_JAR_UPDATE');
        var playerId = player ? entityId(player) : '';
        if (!playerId) throw new Error('COMPANION_PLAYER_UNAVAILABLE');
        if (state.flightPlayerId === playerId && CompanionApi.isActive(entity)) return;
        // Omitted settings use YH's server configuration, including automatic slots.
        if (!CompanionApi.activate(entity, companionFlightOwner(entity), UUID.fromString(playerId), '{}'))
            throw new Error('YH_COMPANION_CONFIG_ALREADY_OWNED');
        state.flightPlayerId = playerId;
        log('YH companion Goal activated for Reimu ' + entityId(entity));
    }

    function releaseCompanionFlight(entity, state) {
        if (CompanionApi && CompanionApi.deactivate(entity, companionFlightOwner(entity)))
            log('YH companion Goal released for Reimu ' + entityId(entity));
        state.flightPlayerId = '';
    }

    function enableFlight(entity) {
        try {
            if (typeof entity.setFlying === 'function') {
                entity.setFlying();
            }
        } catch (e) {}
        try {
            entity.setNoGravity(true);
        } catch (ignored) {}
    }

    function enableWalk(entity) {
        releaseCompanionFlight(entity, ensureState(entity));
        try {
            if (typeof entity.setWalking === 'function') {
                entity.setWalking();
            }
        } catch (e) {}
        try {
            entity.setNoGravity(false);
        } catch (ignored) {}
    }

    function disableFlight(entity) {
        releaseCompanionFlight(entity, ensureState(entity));
        setAdventureMovementLock(entity, false);
        try {
            if (typeof entity.setWalking === 'function') {
                entity.setWalking();
            }
        } catch (e) {}
        try {
            entity.setNoGravity(false);
        } catch (ignored) {}
    }

    function spiritApi() {
        if (typeof global === 'undefined') return null;
        if (global.reimuFeedQuest && typeof global.reimuFeedQuest.getSpirit === 'function') {
            return global.reimuFeedQuest;
        }
        if (global.reimuSpirit && typeof global.reimuSpirit.getValue === 'function') {
            return {
                getSpirit: global.reimuSpirit.getValue,
                consumeSpirit: global.reimuSpirit.consume
            };
        }
        return null;
    }

    function getSpirit(entity) {
        var api = spiritApi();
        if (!api || typeof api.getSpirit !== 'function') return -1;
        try { return Math.max(0, Number(api.getSpirit(entity)) || 0); } catch (ignored) { return -1; }
    }

    function currentServerTick(server) {
        if (!server) return 0;
        try { return Number(server.getTickCount ? server.getTickCount() : server.tickCount) || 0; } catch (ignored) { return 0; }
    }

    function spiritDrainInterval(entity) {
        return dimensionId(entity && entity.level) === HIGH_PRESSURE_DIMENSION
            ? STAGE_SPIRIT_DRAIN_TICKS : NORMAL_SPIRIT_DRAIN_TICKS;
    }

    function adventureEligibility(entity) {
        var spirit = getSpirit(entity);
        if (spirit < 0) return { success: false, reason: 'spirit_api_unavailable', spirit: 0 };
        if (spirit < MIN_ADVENTURE_SPIRIT) {
            return { success: false, reason: 'insufficient_spirit', spirit: spirit, required: MIN_ADVENTURE_SPIRIT };
        }
        return { success: true, reason: 'eligible', spirit: spirit, required: MIN_ADVENTURE_SPIRIT };
    }



    function playerList(server) {
        try { return server.getPlayerList().getPlayers(); } catch (ignored) {}
        try { return server.players; } catch (ignored2) {}
        return null;
    }

    function listSize(list) {
        if (!list) return 0;
        try { return typeof list.size === 'function' ? list.size() : list.length; } catch (ignored) { return 0; }
    }

    function listGet(list, index) {
        try { return typeof list.get === 'function' ? list.get(index) : list[index]; } catch (ignored) { return null; }
    }

    function isActivePlayer(player, entity) {
        if (!player || !entity || !player.level || dimensionId(player.level) !== dimensionId(entity.level)) return false;
        try { if (player.isSpectator && player.isSpectator()) return false; } catch (ignored) {}
        try { if (player.isAlive && !player.isAlive()) return false; } catch (ignored2) {}
        try { if (player.isRemoved && player.isRemoved()) return false; } catch (ignored3) {}
        return true;
    }

    function safeCoord(entity, axis) {
        if (!entity) return 0.0;
        try {
            var getter = axis === 'x' ? entity.getX
                : (axis === 'y' ? entity.getY : entity.getZ);
            if (typeof getter !== 'function') return null;
            var value = getter.call(entity);
            var number = parseFloat(value);
            return isFinite(number) && !isNaN(number) ? number : null;
        } catch (ignored) {}
        return null;
    }

    function safeYaw(entity) {
        if (!entity) return 0.0;
        try {
            var y = entity.getYRot();
            var num = parseFloat(y);
            return (isFinite(num) && !isNaN(num)) ? num : 0.0;
        } catch (ignored) {}
        return 0.0;
    }

    function safeVectorComponent(vector, axis) {
        if (!vector) return 0.0;
        try {
            var value = vector[axis];
            if (typeof value === 'function') value = value.call(vector);
            var number = parseFloat(value);
            return isFinite(number) && !isNaN(number) ? number : 0.0;
        } catch (ignored) {
            return 0.0;
        }
    }

    function playerDistanceSq(player, entity) {
        var dx = safeCoord(player, 'x') - safeCoord(entity, 'x');
        var dy = safeCoord(player, 'y') - safeCoord(entity, 'y');
        var dz = safeCoord(player, 'z') - safeCoord(entity, 'z');
        return dx * dx + dy * dy + dz * dz;
    }

    function hasFinitePosition(entity) {
        return safeCoord(entity, 'x') !== null
            && safeCoord(entity, 'y') !== null
            && safeCoord(entity, 'z') !== null;
    }

    function liveFollowOwners(entity) {
        try {
            var selector = entity.goalSelector;
            var goals = null;
            if (selector && typeof selector.getAvailableGoals === 'function') goals = selector.getAvailableGoals();
            else if (selector && typeof selector.m_148105_ === 'function') goals = selector.m_148105_();
            if (!goals) return null;
            var iterator = goals.iterator();
            while (iterator.hasNext()) {
                var wrapped = iterator.next();
                var goal = typeof wrapped.getGoal === 'function' ? wrapped.getGoal()
                    : (typeof wrapped.m_26015_ === 'function' ? wrapped.m_26015_() : wrapped.goal);
                if (!goal || String(goal.getClass().getName()) !== 'com.owlmaddie.goals.FollowPlayerGoal') continue;
                return {
                    beneficiaryId: typeof goal.getBeneficiaryId === 'function' ? String(goal.getBeneficiaryId()) : '',
                    delegatorId: typeof goal.getDelegatorId === 'function' ? String(goal.getDelegatorId()) : ''
                };
            }
        } catch (ignored) {}
        return null;
    }

    function nearestActivePlayer(server, entity, state) {
        var players = playerList(server);
        var count = listSize(players);
        var radiusSq = ACTIVE_PLAYER_RADIUS * ACTIVE_PLAYER_RADIUS;
        var followOwners = liveFollowOwners(entity);
        if (followOwners) {
            state.followKnown = true;
            state.followBeneficiaryId = followOwners.beneficiaryId;
            state.followDelegatorId = followOwners.delegatorId;
        } else {
            state.followKnown = false;
            state.followBeneficiaryId = '';
            state.followDelegatorId = '';
        }
        var preferredId = state.companionId || state.followBeneficiaryId || state.followDelegatorId;
        var preferred = null;
        var nearest = null;
        var nearestSq = radiusSq;
        var anyInDimension = false;
        for (var i = 0; i < count; i++) {
            var player = listGet(players, i);
            if (!isActivePlayer(player, entity)) continue;
            anyInDimension = true;
            var distanceSq = playerDistanceSq(player, entity);
            if (distanceSq > radiusSq) continue;
            var pId = entityId(player);
            if (preferredId && pId === preferredId) preferred = player;
            if (distanceSq <= nearestSq) {
                nearestSq = distanceSq;
                nearest = player;
            }
        }
        return { player: preferred || nearest, anyInDimension: anyInDimension };
    }

    function hasCombatTarget(entity) {
        try {
            var target = entity.getTarget ? entity.getTarget() : entity.target;
            return !!(target && (!target.isAlive || target.isAlive()));
        } catch (ignored) {
            return false;
        }
    }

    var NON_SOLID_PLANT_IDS = {
        'minecraft:grass': true,
        'minecraft:tall_grass': true,
        'minecraft:short_grass': true,
        'minecraft:fern': true,
        'minecraft:large_fern': true,
        'minecraft:dandelion': true,
        'minecraft:poppy': true,
        'minecraft:blue_orchid': true,
        'minecraft:allium': true,
        'minecraft:azure_bluet': true,
        'minecraft:red_tulip': true,
        'minecraft:orange_tulip': true,
        'minecraft:white_tulip': true,
        'minecraft:pink_tulip': true,
        'minecraft:oxeye_daisy': true,
        'minecraft:cornflower': true,
        'minecraft:lily_of_the_valley': true
    };

    function getBlockAt(level, x, y, z) {
        if (!level) return null;
        var bx = Math.floor(x);
        var by = Math.floor(y);
        var bz = Math.floor(z);
        if (sharedMutablePos) {
            try {
                sharedMutablePos.set(bx, by, bz);
                if (typeof level.getBlock === 'function') {
                    var bm = level.getBlock(sharedMutablePos);
                    if (bm) return bm;
                }
                if (typeof level.getBlockState === 'function') {
                    return level.getBlockState(sharedMutablePos);
                }
            } catch (eM) {}
        }
        if (BlockPosClass) {
            try {
                var pos = new BlockPosClass(bx, by, bz);
                if (typeof level.getBlock === 'function') {
                    var b = level.getBlock(pos);
                    if (b) return b;
                }
                if (typeof level.getBlockState === 'function') {
                    return level.getBlockState(pos);
                }
            } catch (eBlockPos) {}
        }
        try {
            if (typeof level.getBlock === 'function') {
                return level.getBlock(bx, by, bz);
            }
        } catch (eNum) {}
        return null;
    }

    function isSolidGroundBlock(level, x, y, z) {
        if (!level) return false;
        try {
            var block = getBlockAt(level, x, y, z);
            if (!block) return false;
            if (block.air === true || block.liquid === true) return false;
            if (typeof block.isAir === 'function' && block.isAir()) return false;
            if (typeof block.liquid === 'function' && block.liquid()) return false;
            if (typeof block.isAir === 'boolean' && block.isAir) return false;

            var id = "";
            if (block.id) {
                id = String(block.id);
            } else if (typeof block.getBlock === 'function') {
                var rawBlock = block.getBlock();
                if (rawBlock && typeof rawBlock.getDescriptionId === 'function') {
                    id = String(rawBlock.getDescriptionId());
                }
            }
            if (!id || id === "minecraft:air" || id === "minecraft:void_air" || id === "minecraft:cave_air") {
                return false;
            }
            if (NON_SOLID_PLANT_IDS[id]) return false;
            return true;
        } catch (e) {
            return false;
        }
    }

    /**
     * 连续向下扫描脚底实心支撑方块。
     * 从 ey - 0.08 开始逐格向下扫描，完美覆盖半砖(slab)、地毯、草径(dirt_path)与浮空过渡。
     */
    function hasSolidGroundBelow(entity, maxDepth) {
        if (!entity || !entity.level) return false;
        try {
            var onGround = false;
            if (typeof entity.onGround === "boolean") onGround = entity.onGround;
            else if (typeof entity.isOnGround === "boolean") onGround = entity.isOnGround;
            else if (typeof entity.onGround === "function") onGround = !!entity.onGround();
            else if (typeof entity.isOnGround === "function") onGround = !!entity.isOnGround();
            if (onGround) return true;
        } catch (ignoredOG) {}

        var ex = safeCoord(entity, "x");
        var ey = safeCoord(entity, "y");
        var ez = safeCoord(entity, "z");
        if (ex === null || ey === null || ez === null) return false;
        var depth = (typeof maxDepth === "number" && maxDepth > 0) ? maxDepth : 3.0;
        var startY = Math.floor(ey - 0.08);
        var endY = Math.floor(ey - 0.08 - depth);

        // 1. 中心垂直点扫描（若命中直接短路返回，无需采样边缘）
        for (var by = startY; by >= endY; by--) {
            if (isSolidGroundBlock(entity.level, ex, by, ez)) {
                return true;
            }
        }

        // 2. 边缘容差十字采样（针对边缘站立、半砖、楼梯衔接）
        var offsets = [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]];
        for (var i = 0; i < offsets.length; i++) {
            var ox = offsets[i][0];
            var oz = offsets[i][1];
            for (var by2 = startY; by2 >= endY; by2--) {
                if (isSolidGroundBlock(entity.level, ex + ox, by2, ez + oz)) {
                    return true;
                }
            }
        }
        return false;
    }

    function isPlayerWalkingGrounded(player) {
        if (!player || !player.level) return false;
        try {
            if (typeof player.isFallFlying === "function" && player.isFallFlying()) return false;
            if (typeof player.isSwimming === "function" && player.isSwimming()) return false;
            if (typeof player.isPassenger === "function" && player.isPassenger()) return false;
            if (player.abilities && player.abilities.flying) return false;

            var onGround = false;
            if (typeof player.onGround === "boolean") onGround = player.onGround;
            else if (typeof player.isOnGround === "boolean") onGround = player.isOnGround;
            else if (typeof player.onGround === "function") onGround = !!player.onGround();
            else if (typeof player.isOnGround === "function") onGround = !!player.isOnGround();

            // 宽容滤波：如果玩家在走动下坡、跳跃，只要离地不超过 2.5 格且垂直速度未超速，依然视为地面行走
            if (!onGround) {
                var vy = player.getDeltaMovement ? safeVectorComponent(player.getDeltaMovement(), "y") : 0;
                if (vy !== null && vy < 0.5 && hasSolidGroundBelow(player, 2.5)) {
                    onGround = true;
                }
            }
            return onGround;
        } catch (e) {
            return false;
        }
    }

    function lookAtPlayer(entity, player) {
        try {
            var toPlayerDx = safeCoord(player, 'x') - safeCoord(entity, 'x');
            var toPlayerDz = safeCoord(player, 'z') - safeCoord(entity, 'z');
            if (Math.abs(toPlayerDx) > 0.001 || Math.abs(toPlayerDz) > 0.001) {
                var lookYaw = -Math.atan2(toPlayerDx, toPlayerDz) * (180.0 / Math.PI);
                if (isFinite(lookYaw) && !isNaN(lookYaw)) {
                    entity.setYRot(lookYaw);
                    entity.setYHeadRot(lookYaw);
                    entity.setYBodyRot(lookYaw);
                }
            }
        } catch (ignored2) {}
    }

    /** YH alone owns flight navigation, velocity, avoidance and automatic slots. */
    function tickFlightCompanion(entity, player, state, currentTick) {
        if (hasCombatTarget(entity)) return;
        startCompanionFlight(entity, player, state);
        suppressGroundStrollGoals(entity, currentTick);
        suppressFollowPlayerGoal(entity, state);
    }

    /**
     * 智能地面步行跟随模式（Walking Companion Stance）
     * 当判定脚下 2 格有方块且玩家在近距离步行时进入，防止树林与建筑物遮挡空中视线。
     * 调用原生地面导航 moveTo 沿真实地面网格避让障碍。
     */
    function sendStanceActionBar(player, message) {
        if (!player) return;
        try {
            var comp = null;
            if (ComponentClass && typeof ComponentClass.literal === 'function') {
                comp = ComponentClass.literal(message);
            } else if (ComponentClass && typeof ComponentClass.nullToEmpty === 'function') {
                comp = ComponentClass.nullToEmpty(message);
            } else if (typeof Component !== 'undefined' && Component && Component.literal) {
                comp = Component.literal(message);
            } else if (typeof Text !== 'undefined' && Text && Text.of) {
                comp = Text.of(message);
            }
            if (comp && typeof player.displayClientMessage === 'function') {
                player.displayClientMessage(comp, true);
                return;
            }
            if (typeof player.sendSystemMessage === 'function') {
                if (comp) player.sendSystemMessage(comp);
                else player.sendSystemMessage(message);
            }
        } catch (ignored) {}
    }

    function recordLocomotionTransition(entity, player, fromState, toState, reason, details) {
        var detailsStr = '';
        try { detailsStr = JSON.stringify(details || {}); } catch (e) { detailsStr = String(details); }
        var logMsg = '[STANCE] 姿态切换: ' + fromState + ' -> ' + toState + ' | 原因: ' + reason + ' | 详情: ' + detailsStr;
        log(logMsg);

        var state = ensureState(entity);
        state.lastTransition = {
            from: fromState,
            to: toState,
            reason: reason,
            details: details || {},
            timestamp: Date.now(),
            tick: (getServer() && getServer().getTickCount) ? Number(getServer().getTickCount()) : 0
        };

        if (player) {
            // 状态机平稳切换，注释掉 actionbar 提示避免刷屏
            // var badge = toState === 'WALK' ? '\u00a7a[步行模式]' : '\u00a7b[飞行模式]';
            // var reasonBadge = '\u00a77(' + reason + ')';
            // sendStanceActionBar(player, '\u00a7d[灵梦伴飞] \u00a7f切换至 ' + badge + ' ' + reasonBadge);
        }
    }

    /**
     * 智能地面步行跟随模式（Walking Companion Stance）
     * 当判定脚下 2 格有方块且玩家在近距离步行时进入，防止树林与建筑物遮挡空中视线。
     * 调用原生地面导航 moveTo 沿真实地面网格避让障碍。
     */
    function transitionToWalk(entity, player, state, reason, details) {
        var prev = state.locomotion || "FLIGHT";
        state.locomotion = "WALK";
        state.walkLatchTicks = 40; // 启动 40 tick (2.0秒) 强保护姿态闭锁期
        state.walkCandidateTicks = 0;
        state.flightCandidateTicks = 0;
        state.flightCandidateReason = '';
        state.stuckTicks = 0;
        restoreFollowPlayerGoal(entity, state);
        disableFlight(entity);
        try {
            // 平滑向下的降落初速度，协助灵梦快速平稳着陆
            var curM = entity.getDeltaMovement ? entity.getDeltaMovement() : null;
            var mx = curM ? safeVectorComponent(curM, 'x') : 0;
            var mz = curM ? safeVectorComponent(curM, 'z') : 0;
            if (Vec3Class) {
                entity.setDeltaMovement(new Vec3Class(mx * 0.4, -0.28, mz * 0.4));
            } else if (typeof entity.setDeltaMovement === 'function') {
                entity.setDeltaMovement(mx * 0.4, -0.28, mz * 0.4);
            }
            entity.hasImpulse = true;
        } catch (eLand) {}
        recordLocomotionTransition(entity, player, prev, "WALK", reason || 'GROUND_APPROACH', details);
    }

    function transitionToFlight(entity, player, state, reason, details) {
        startCompanionFlight(entity, player, state);
        var prev = state.locomotion || "FLIGHT";
        state.locomotion = "FLIGHT";
        state.walkLatchTicks = 0;
        state.flightCandidateTicks = 0;
        state.flightCandidateReason = '';
        state.walkCandidateTicks = 0;
        state.stuckTicks = 0;
        suppressFollowPlayerGoal(entity, state);
        enableFlight(entity);
        recordLocomotionTransition(entity, player, prev, "FLIGHT", reason || 'AIRBORNE_REQUIRED', details);
    }

    var GROUND_FOLLOW_POLICY = { radius: 2.2, near_speed: 1.05, middle_speed: 1.25, far_speed: 1.4, middle_distance: 4.5, far_distance: 8.0 };
    function tickGroundCompanion(entity, player, state, currentTick) {
        try { entity.setNoGravity(false); } catch (e) {}
        suppressGroundStrollGoals(entity, currentTick);

        var px = safeCoord(player, "x");
        var py = safeCoord(player, "y");
        var pz = safeCoord(player, "z");
        var ex = safeCoord(entity, "x");
        var ey = safeCoord(entity, "y");
        var ez = safeCoord(entity, "z");
        if (px === null || py === null || pz === null || ex === null || ey === null || ez === null) return;

        var dx = px - ex;
        var dz = pz - ez;
        var dist2D = Math.sqrt(dx * dx + dz * dz);

        if (dist2D > GROUND_FOLLOW_POLICY.radius) {
            var speed = dist2D > GROUND_FOLLOW_POLICY.far_distance ? GROUND_FOLLOW_POLICY.far_speed
                : dist2D > GROUND_FOLLOW_POLICY.middle_distance ? GROUND_FOLLOW_POLICY.middle_speed : GROUND_FOLLOW_POLICY.near_speed;
            try {
                if (entity.navigation) {
                    entity.navigation.moveTo(px, py, pz, speed);
                }
            } catch (eNav) {}
        } else {
            try {
                if (entity.navigation && !entity.navigation.isDone()) entity.navigation.stop();
            } catch (eStop) {}
            lookAtPlayer(entity, player);
        }
    }

    /**
     * 伴飞姿态总调度（步飞双模智能切换与全链路诊断）
     */



    function teleportCompanion(player, entity) {
        if (!player || !entity || !isReimu(entity)) return false;
        try {
            var pLevel = player.level;
            var eLevel = entity.level;
            if (!pLevel || !eLevel) return false;
            var pDim = dimensionId(pLevel);
            var eDim = dimensionId(eLevel);
            if (pDim === eDim) return false;

            var px = safeCoord(player, 'x');
            var py = safeCoord(player, 'y');
            var pz = safeCoord(player, 'z');
            if (px === null || py === null || pz === null) return false;

            var server = player.getServer ? player.getServer() : Utils.server;
            if (!server) return false;

            var targetDimLoc = parseResourceLocation(pLevel);
            if (!targetDimLoc) {
                warn('cannot resolve target dimension ResourceLocation for ' + pDim);
                return false;
            }

            var destX = px + 1.2;
            var destY = py + 1.2;
            var destZ = pz + 1.2;
            var pYaw = safeYaw(player);

            var id = entityId(entity);
            releaseCompanionFlight(entity, ensureState(entity));
            var success = performDimensionTeleport(entity, pLevel, targetDimLoc, destX, destY, destZ, pYaw, 0.0);

            if (success) {
                var state = ensureState(entity);
                state.active = true;
                state.companionId = entityId(player);
                state.noPlayerSince = -1;
                state.nextReturnAttempt = -1;

                // 在目标世界激活飞行与伴飞朝向
                var newEntity = pLevel.getEntity(UUID.fromString(id));
                if (!newEntity) return false;
                transitionToFlight(newEntity, player, state, 'DIMENSION_FOLLOW', {});
                setAdventureMovementLock(newEntity, true);
                lookAtPlayer(newEntity, player);

                log('Cross-dimension follow successfully transferred Reimu ' + id + ' from ' + eDim + ' to ' + pDim);
                return true;
            }
            return false;
        } catch (eCross) {
            warn('crossDimensionFollow failed: ' + eCross);
            return false;
        }
    }

    /**
     * 响应玩家跨维度事件（PlayerChangedDimensionEvent），同步传送伴飞灵梦
     */
    function handlePlayerChangedDimension(player, fromKey, toKey) {
        if (!player) return false;
        try {
            var server = player.getServer ? player.getServer() : Utils.server;
            if (!server) return false;

            var pUuid = typeof player.getUuid === 'function' ? player.getUuid() : null;
            var pUuidStr = pUuid ? String(pUuid) : entityId(player);

            var reimuEntity = null;

            // 1. 优先通过 player.persistentData 查找伴飞灵梦
            try {
                if (player.persistentData && player.persistentData.contains('cchat_reimu_companion')) {
                    var reimuUuid = player.persistentData.getUUID('cchat_reimu_companion');
                    if (reimuUuid) {
                        var levels = server.getAllLevels ? server.getAllLevels() : [player.level];
                        for (var lvl of levels) {
                            var found = lvl.getEntity(reimuUuid);
                            if (found && isReimu(found) && isAdventureMode(found)) {
                                reimuEntity = found;
                                break;
                            }
                        }
                    }
                }
            } catch (eLookup1) {}

            // 2. 若未命中，遍历所有处于 ADVENTURE 模式的灵梦进行匹配
            if (!reimuEntity) {
                try {
                    var allLevels = server.getAllLevels ? server.getAllLevels() : [player.level];
                    for (var lvl2 of allLevels) {
                        var entities = lvl2.getEntities ? lvl2.getEntities() : [];
                        for (var e of entities) {
                            if (isReimu(e) && isAdventureMode(e)) {
                                var cId = null;
                                try {
                                } catch (eNbt) {}
                                var st = stateByReimu[entityId(e)];
                                if (cId === pUuidStr || (st && st.companionId === pUuidStr)) {
                                    reimuEntity = e;
                                    break;
                                }
                            }
                        }
                        if (reimuEntity) break;
                    }
                } catch (eLookup2) {}
            }

            if (reimuEntity) {
                log('Player ' + player.name.string + ' changed dimension; pulling companion Reimu ' + entityId(reimuEntity));
                return dispatchAdventure('dimension', reimuEntity, player, server).success;
            }
        } catch (eDim) {
            warn('handlePlayerChangedDimension error: ' + eDim);
        }
        return false;
    }

    function teleportHome(entity, home, server) {
        var x = home.x + 0.5;
        var y = home.y;
        var z = home.z + 0.5;
        try {
            if (dimensionId(entity.level) === home.dimension) {
                if (typeof entity.teleportTo === 'function') entity.teleportTo(x, y, z);
                else entity.setPos(x, y, z);
                return teleportArrived(entity, entity.level, home.dimension, x, y, z);
            }
            if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(home.dimension)) {
                warn('refusing invalid home dimension: ' + home.dimension);
                return false;
            }
            var homeDimLoc = parseResourceLocation(home.dimension);
            var targetLevel = null;
            try {
                var Registries = Java.loadClass('net.minecraft.core.registries.Registries');
                var ResourceKey = Java.loadClass('net.minecraft.resources.ResourceKey');
                var rKey = ResourceKey.create(Registries.DIMENSION, homeDimLoc);
                targetLevel = server.getLevel(rKey);
            } catch (eLvl) {}

            return performDimensionTeleport(entity, targetLevel, homeDimLoc, x, y, z, 0.0, 0.0);
        } catch (error) {
            warn('return teleport failed for ' + entityId(entity) + ': ' + error);
            return false;
        }
    }

    function broadcastMessage(server, id, message, label, companionId, force) {
        // If not forced and NPC is currently speaking/thinking in LLM or player is nearby for LLM, drop routine banter
        if (!force && typeof global !== 'undefined') {
            if (global.canLlmConductNow && global.canLlmConductNow(id)) return;
            if (global.isNpcSpeakingSafe && global.isNpcSpeakingSafe(id)) return;
        }
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.publishNpcMessage) {
                var options = {
                    audience: companionId ? 'PLAYERS' : 'NEARBY',
                    radius: 24.0,
                    label: label || '巫女',
                    queuePolicy: 'DROP_IF_BUSY',
                    typewriter: true,
                    typewriterSpeedMs: 40
                };
                if (companionId) {
                    options.recipients = [companionId];
                }
                CreatureChatEvents.publishNpcMessage(id, message, JSON.stringify(options));
                return;
            }
        } catch (error) {}
        // Optional routine speech has no system-chat fallback.
    }

    function closeCreatureChatTerms(server, id, state, actions) {
        if (!server) return;
        var candidates = [state.companionId, state.followBeneficiaryId, state.followDelegatorId];
        var live = liveFollowOwners(server.getAllLevels ? findReimu(server, id) : null);
        if (live) { candidates.push(live.beneficiaryId); candidates.push(live.delegatorId); }
        var saved = state._suppressedFollowPlayerGoal;
        if (saved) {
            if (saved.getBeneficiaryId) candidates.push(String(saved.getBeneficiaryId()));
            if (saved.getDelegatorId) candidates.push(String(saved.getDelegatorId()));
        }
        var players = playerList(server);
        var count = listSize(players);
        var visited = {};
        for (var c = 0; c < candidates.length; c++) {
            var actorId = candidates[c];
            if (!actorId || visited[actorId]) continue;
            visited[actorId] = true;
            for (var i = 0; i < count; i++) {
                var player = listGet(players, i);
                if (!player || entityId(player) !== actorId) continue;
                for (var a = 0; a < actions.length; a++) {
                    try {
                        var closed = false;
                        if (KubeJSEventHelper && typeof KubeJSEventHelper.executeBehavior === 'function') {
                            closed = !!KubeJSEventHelper.executeBehavior(player, id, actions[a], null);
                        } else if (typeof CreatureChatEvents !== 'undefined'
                                && typeof CreatureChatEvents.executeBehavior === 'function') {
                            closed = !!CreatureChatEvents.executeBehavior(player, id, actions[a]);
                        }
                        if (closed) log('closed ' + actions[a] + ' term for Reimu ' + id + ' before shrine handoff');
                    } catch (error) {
                        warn('cannot execute ' + actions[a] + ' for ' + id + ': ' + error);
                    }
                }
                break;
            }
        }
    }

    function cancelCreatureChatFollow(server, id, state) {
        closeCreatureChatTerms(server, id, state, ['UNFOLLOW']);
    }

    function findReimu(server, id) {
        if (!server || !id) return null;
        for (var level of server.getAllLevels()) { var entity = level.getEntity(UUID.fromString(id)); if (entity) return entity; }
        return null;
    }

    function discardAdventureFollow(entity, state) {
        // An exit must never restore a Follow removed by UNFOLLOW. Keep the
        // scope to this adventure's beneficiary/delegator, including offline owners.
        var saved = state._suppressedFollowPlayerGoal, candidates = [state.companionId, state.followBeneficiaryId, state.followDelegatorId];
        if (saved) {
            if (saved.getBeneficiaryId) candidates.push(String(saved.getBeneficiaryId()));
            if (saved.getDelegatorId) candidates.push(String(saved.getDelegatorId()));
        }
        var selector = entity.goalSelector, goals = selector.getAvailableGoals ? selector.getAvailableGoals() : selector.m_148105_(), remove = [];
        for (var wrapped of goals) {
            var goal = wrapped.getGoal ? wrapped.getGoal() : wrapped.m_26015_();
            if (String(goal.getClass().getName()) !== 'com.owlmaddie.goals.FollowPlayerGoal') continue;
            if (!candidates.some(function (id) { return id && goal.canBeCancelledBy && goal.canBeCancelledBy(UUID.fromString(id)); })) continue;
            if (wrapped.stop) wrapped.stop(); else wrapped.m_8041_();
            remove.push(goal);
        }
        remove.forEach(function (goal) { if (selector.removeGoal) selector.removeGoal(goal); else selector.m_25363_(goal); });
        state._suppressedFollowPlayerGoal = null;
        if (entity.navigation) entity.navigation.stop();
    }

    function companionActive(entity, server, state, mode) {
        if (mode !== ADVENTURE_MODE || !state.active || !state.companionId) return false;
        var player = findOnlinePlayer(server, state.companionId);
        if (!player || !player.isAlive() || String(player.level.dimension) !== String(entity.level.dimension)) return false;
        if (state.locomotion === 'WALK') return true; // Actual script-owned ground navigation.
        return !!(CompanionApi && state.flightPlayerId === state.companionId && CompanionApi.isRunning(entity));
    }



    function leaveAdventure(entity, state, server) {
        disableFlight(entity);
        var oldCompanionId = state.companionId;
        if (server && oldCompanionId) {
            try {
                var p = findOnlinePlayer(server, oldCompanionId);
                if (p && p.persistentData && p.persistentData.contains('cchat_reimu_companion')) {
                    p.persistentData.remove('cchat_reimu_companion');
                }
            } catch (eP) {}
        }
        writeStoredMode(entity, SHRINE_MODE);
        var id = entityId(entity);
        if (server) cancelCreatureChatFollow(server, id, state);
        discardAdventureFollow(entity, state);
        state.active = false;
        state.companionId = '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
        state.nextSpiritDrainTick = -1;
        state.spiritDrainInterval = 0;
        state.exhaustionHandled = false;
        log('Reimu ' + id + ' left ADVENTURE mode, returned on foot in SHRINE mode');
    }

    function triggerHungerRecovery(entity, server) {
        try { if (entity.tags) entity.tags.add('cchat_reimu_spirit_hungry'); } catch (ignored) {}
        try {
            if (typeof global !== 'undefined' && global.reimuActivity && global.reimuActivity.record) {
                global.reimuActivity.record(entity,
                    '外出同行时灵力耗尽，饿着肚子返回神社，正在厨房准备白米饭恢复最低限度的灵力。',
                    'adventure-spirit-exhausted', 180000);
            }
        } catch (ignoredActivity) {}
        try {
            if (typeof global !== 'undefined' && global.reimuFeed && typeof global.reimuFeed.triggerCooking === 'function') {
                global.reimuFeed.triggerCooking(entity, server);
            }
        } catch (error) {
            warn('cannot start hunger recovery cooking for ' + entityId(entity) + ': ' + error);
        }
    }





    function getEntityByUuid(server, uuidStr) {
        if (!server || !uuidStr) return null;
        try {
            var u = typeof uuidStr === 'string' ? UUID.fromString(uuidStr) : uuidStr;
            var levels = server.getAllLevels();
            for (var level of levels) {
                var e = level.getEntity(u);
                if (e) return e;
            }
        } catch (e) {}
        return null;
    }

    function findOnlinePlayer(server, uuidStr) {
        if (!server || !uuidStr) return null;
        try {
            var u = typeof uuidStr === 'string' ? UUID.fromString(uuidStr) : uuidStr;
            return server.getPlayerList().getPlayer(u);
        } catch (e) {}
        return null;
    }

    function getFriendshipLevelSafe(npcId, playerId) {
        try {
            if (KubeJSEventHelper && typeof KubeJSEventHelper.getFriendshipLevel === 'function') {
                return Number(KubeJSEventHelper.getFriendshipLevel(npcId, playerId)) || 0;
            }
        } catch (e) {}
        return 0;
    }

    // 注册 CreatureChat 互动面板自定义按钮
    if (KubeJSEventHelper && KubeJSEventHelper.registerCustomInteraction) {
        // 1. 一同外出冒险 按钮 (门槛: Friendship >= 2)
        KubeJSEventHelper.registerCustomInteraction(
            'cchat:reimu_adventure_start',
            '一同外出冒险',
            function (inputJson) {
                var input = JSON.parse(inputJson || '{}');
                var npcId = input.npcId;
                var playerId = input.playerId;
                var server = getServer();
                var reimu = getEntityByUuid(server, npcId);
                var player = findOnlinePlayer(server, playerId);
                if (!reimu) return '未找到博丽灵梦。';
                if (!player) return '未找到发起邀请的玩家。';
                if (getFriendshipLevelSafe(npcId, playerId) < 2) return '好感度不足，暂时不能邀请博丽灵梦同行。';

                var eligibility = adventureEligibility(reimu);
                if (!eligibility.success) {
                    broadcastMessage(server, npcId,
                        '（摸了摸肚子）唔……我现在肚子空空的，没力气出门冒险。先做点好吃的给我填饱肚子嘛~',
                        '灵力不足', playerId, true);
                    if (player) sendStanceActionBar(player, '§c灵力不足：当前 ' + eligibility.spirit + ' / ' + MIN_ADVENTURE_SPIRIT + '，无法开启冒险同行。');
                    return '';
                }
                var state = ensureState(reimu);
                var started = enterAdventure(reimu, state, player);
                if (!started.success) {
                    if (player) sendStanceActionBar(player, '§c同行状态初始化失败：' + started.reason);
                    return '';
                }
                broadcastMessage(server, npcId, '（御币一扬，身姿轻盈悬浮而起）好吧，既然你邀请了，那今天就陪你走一趟吧！在空中巡视视野可是好得多呢~', '一同冒险', playerId);
                try {
                    if (typeof global !== 'undefined' && global.reimuActivity && global.reimuActivity.record) {
                        global.reimuActivity.record(reimu, '答应了玩家一同外出冒险的邀请，目前正御空飞行跟随玩家探索。', 'adventure-start', 180000);
                    }
                } catch (e) {}
                if (player) sendStanceActionBar(player, '§7博丽灵梦已开启御空飞行跟随。');
                return '';
            },
            function (stateJson) {
                // 仅在博丽灵梦处于 SHRINE 模式时显示
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var entity = getEntityByUuid(getServer(), data.npcId);
                    if (entity) {
                        if (!isReimu(entity)) return 'false';
                        return JSON.stringify(readStoredMode(entity) !== ADVENTURE_MODE);
                    }
                    return 'true';
                } catch (e) {
                    return 'true';
                }
            },
            function (stateJson) {
                // 好感度门禁：Friendship >= 2
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var friendship = 0;
                    if (typeof data.friendship === 'number') friendship = data.friendship;
                    else if (data.npcId) friendship = getFriendshipLevelSafe(data.npcId, data.playerId);
                    var entity = data.npcId ? getEntityByUuid(getServer(), data.npcId) : null;
                    return JSON.stringify(friendship >= 2 && !!entity && getSpirit(entity) >= MIN_ADVENTURE_SPIRIT);
                } catch (e) {
                    return 'false';
                }
            },
            '邀请博丽灵梦离开神社一同外出探险（开启空中飞行伴随跟随）',
            '需要好感度达到 2 级，且灵力至少为 15 点'
        );

        // 2. 结束冒险/返回神社 按钮
        KubeJSEventHelper.registerCustomInteraction(
            'cchat:reimu_adventure_stop',
            '返回神社/结束冒险',
            function (inputJson) {
                var input = JSON.parse(inputJson || '{}');
                var npcId = input.npcId;
                var playerId = input.playerId;
                var server = getServer();
                var reimu = getEntityByUuid(server, npcId);
                if (!reimu) return '未找到博丽灵梦。';

                var player = findOnlinePlayer(server, playerId);
                var result = dispatchAdventure('stop', reimu, null, server);
                if (!result.success) {
                    if (player) sendStanceActionBar(player, '§c返程尚未完成：' + result.reason);
                    return '';
                }
                broadcastMessage(server, npcId, '（轻巧落地整了整巫女服）呼……今天就先到这里吧。我先回神社了，你要有事再来神社找我。', '结束冒险', playerId);
                if (player) sendStanceActionBar(player, '§7已结束冒险同行，博丽灵梦已降落并返回神社常态。');
                return '';
            },
            function (stateJson) {
                // 仅在处于 ADVENTURE 模式时显示
                try {
                    var data = JSON.parse(stateJson || '{}');
                    var entity = getEntityByUuid(getServer(), data.npcId);
                    if (entity) {
                        if (!isReimu(entity)) return 'false';
                        return JSON.stringify(readStoredMode(entity) === ADVENTURE_MODE);
                    }
                    return 'false';
                } catch (e) {
                    return 'false';
                }
            },
            function () {
                return 'true';
            },
            '结束外出冒险同行，让博丽灵梦返回神社',
            '点击即可结束探险同行'
        );
        log('Custom interaction buttons registered: reimu_adventure_start & reimu_adventure_stop');
    }

    // ---- 活跃灵梦实体轻量级索引与缓存池（杜绝每 tick 全服全量实体遍历） ----
    var activeReimuCache = [];
    var lastEntityScanTick = -9999;
    var ENTITY_SCAN_INTERVAL = 40; // 每 2 秒全量发现一次

    function updateActiveReimuCache(server) {
        var found = [];
        var levels = null;
        try {
            levels = server.getAllLevels ? server.getAllLevels() : null;
        } catch (ignored) {}
        if (!levels) return found;

        for (var lvl of levels) {
            var entities = null;
            try {
                entities = lvl.getEntities ? lvl.getEntities() : null;
            } catch (eLvl) {}
            if (!entities) continue;

            for (var entity of entities) {
                try {
                    if (isReimu(entity)) {
                        var living = typeof entity.isAlive === 'function' ? entity.isAlive() : true;
                        var removed = typeof entity.isRemoved === 'function' ? entity.isRemoved() : false;
                        if (living && !removed) {
                            found.push(entity);
                        }
                    }
                } catch (ignoredEntity) {}
            }
        }
        return found;
    }

    function registerReimuEntity(entity) {
        if (!entity || !isReimu(entity)) return;
        for (var i = 0; i < activeReimuCache.length; i++) {
            if (activeReimuCache[i] === entity) return;
            try {
                if (entity.getUuid && activeReimuCache[i].getUuid && entity.getUuid().equals(activeReimuCache[i].getUuid())) {
                    activeReimuCache[i] = entity;
                    return;
                }
            } catch (ignored) {}
        }
        activeReimuCache.push(entity);
    }

    if (typeof global !== 'undefined') {
        global.reimuMode = {
            isShrineMode: function (entity) {
                if (!isReimu(entity)) return false;
                return readStoredMode(entity) === SHRINE_MODE;
            },
            isAdventureMode: function (entity) {
                if (!isReimu(entity)) return false;
                return readStoredMode(entity) === ADVENTURE_MODE;
            },
            startAdventure: function (entity, player) {
                if (!isReimu(entity)) return { success: false, reason: 'not_reimu', spirit: 0 };
                var state = ensureState(entity);
                return enterAdventure(entity, state, player);
            },
            canStartAdventure: function (entity) {
                if (!isReimu(entity)) return { success: false, reason: 'not_reimu', spirit: 0 };
                return adventureEligibility(entity);
            },
            stopAdventure: function (entity, server) {
                if (!isReimu(entity)) return false;
                return dispatchAdventure('stop', entity, null, server || getServer()).success;
            },
            handleSpiritExhaustion: function (entity, server) {
                if (!isReimu(entity)) return false;
                return handleSpiritExhaustion(entity, server || getServer(), ensureState(entity));
            },
            crossDimensionFollow: function (player, entity) {
                return dispatchAdventure('dimension', entity, player, getServer()).success;
            },
            onPlayerChangeDimension: function (player, from, to) {
                return handlePlayerChangedDimension(player, from, to);
            },
            getStatus: function (entity, server) {
                if (!isReimu(entity)) return { mode: '', companionId: '', adventureActive: false, companionActive: false };
                var state = ensureState(entity);
                var mode = readStoredMode(entity);
                var currentTick = server ? Number(server.getTickCount ? server.getTickCount() : server.tickCount) : 0;
                var remaining = state.noPlayerSince < 0 ? -1
                    : Math.max(0, NO_PLAYER_GRACE_TICKS - (currentTick - state.noPlayerSince));
                return {
                    mode: mode,
                    companionId: state.companionId || '',
                    adventureActive: state.active === true,
                    companionActive: companionActive(entity, server || getServer(), state, mode),
                    flightStatus: CompanionApi ? String(CompanionApi.getStatus(entity)) : 'API_UNAVAILABLE',
                    groundPolicy: Object.assign({}, GROUND_FOLLOW_POLICY),
                    noPlayerReturnTicks: remaining,
                    isFlying: typeof entity.isFlying === 'function' ? entity.isFlying() : (state.locomotion !== 'WALK'),
                    locomotion: state.locomotion || 'FLIGHT',
                    returnRequested: state.returnRequested || '',
                    walkLatchTicks: state.walkLatchTicks || 0,
                    walkCandidateTicks: state.walkCandidateTicks || 0,
                    flightCandidateTicks: state.flightCandidateTicks || 0,
                    flightCandidateReason: state.flightCandidateReason || '',
                    lastTransition: state.lastTransition || null,
                    home: readHome(entity)
                };
            },
            reset: function (entity) {
                var id = entityId(entity);
                var state = ensureState(entity);
                leaveAdventure(entity, state, getServer());
                delete stateByReimu[id];
                writeStoredMode(entity, SHRINE_MODE);
                return { success: true, message: '已重置灵梦外层活动模式为 SHRINE 地面步行模式。' };
            }
        };
    }

    log('loaded; adventure action graph operations registered');
})();
