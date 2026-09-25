// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reimu 3D Companion Flight & Adventure Navigation System
 *
 * - Shrine mode: Walks on ground, manages shrines, cooking, meals, tea, sleeping.
 * - Adventure mode: Explicitly opted in via interaction panel button ('一同外出冒险').
 *   Activates full 3D aerial flight: combines FlyingMoveControl, FlyingPathNavigation,
 *   and 3D physical steering to float and fly gracefully alongside the player.
 * - Cross-dimension companion follow: seamlessly teleports along with the player
 *   into/out of stage dimensions (dynamicstage:stg_stage) or other dimensions.
 */
(function () {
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
     * 压制跟随飞行 Goal (YoukaiFlyCompanionGoal)
     * 【关键规则】：仅在进入走路状态机 (WALK) 时候压制，飞行状态下绝不压制！
     */
    function suppressCompanionFlightGoal(entity, state) {
        if (!entity || !entity.goalSelector) return;
        if (!state) state = ensureState(entity);
        try {
            if (entity.tags) {
                if (typeof entity.tags.remove === 'function') entity.tags.remove('cchat_flight_companion');
                else if (typeof entity.tags.delete === 'function') entity.tags.delete('cchat_flight_companion');
            }
        } catch (eTag) {}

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
                    gName = g.getClass ? String(g.getClass().getSimpleName() || '') : (g.name || '');
                } catch (eClass) {}
                if (gName.indexOf('YoukaiFlyCompanionGoal') !== -1 || gName.indexOf('FlyCompanion') !== -1) {
                    if (typeof wrapped.stop === 'function') wrapped.stop();
                    else if (typeof wrapped.m_8041_ === 'function') wrapped.m_8041_();
                    toRemove.push(g);
                    state._suppressedFlyGoal = g;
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
     * 恢复跟随飞行 Goal (YoukaiFlyCompanionGoal)
     * 在离开走路状态机切回飞行 (FLIGHT)、或完全退出伴飞模式时调用，使跟随飞行完整生效
     */
    function restoreCompanionFlightGoal(entity, state) {
        if (!entity) return;
        if (!state) state = ensureState(entity);
        try {
            if (entity.tags) {
                var hasCompTag = typeof entity.tags.contains === 'function' ? entity.tags.contains('cchat_flight_companion') : entity.tags.has('cchat_flight_companion');
                if (!hasCompTag && typeof entity.tags.add === 'function') {
                    entity.tags.add('cchat_flight_companion');
                }
            }
        } catch (eTag) {}

        if (!entity.goalSelector) return;
        try {
            var selector = entity.goalSelector;
            var savedGoal = state._suppressedFlyGoal;
            var goals = null;
            if (typeof selector.getAvailableGoals === 'function') goals = selector.getAvailableGoals();
            else if (typeof selector.m_148105_ === 'function') goals = selector.m_148105_();

            var alreadyHasFlyGoal = false;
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
                            gName = g.getClass ? String(g.getClass().getSimpleName() || '') : (g.name || '');
                        } catch (eClass) {}
                        if (gName.indexOf('YoukaiFlyCompanionGoal') !== -1 || gName.indexOf('FlyCompanion') !== -1) {
                            alreadyHasFlyGoal = true;
                            break;
                        }
                    }
                }
            }

            if (!alreadyHasFlyGoal) {
                var targetGoalToAdd = savedGoal;
                if (!targetGoalToAdd) {
                    try {
                        var FlyGoalCls = Java.loadClass('dev.xkmc.youkaishomecoming.content.entity.goal.YoukaiFlyCompanionGoal');
                        if (FlyGoalCls) targetGoalToAdd = new FlyGoalCls(entity);
                    } catch (eCls) {}
                }
                if (targetGoalToAdd) {
                    if (typeof selector.addGoal === 'function') {
                        selector.addGoal(5, targetGoalToAdd);
                    } else if (typeof selector.m_25352_ === 'function') {
                        selector.m_25352_(5, targetGoalToAdd);
                    }
                }
            }
            state._suppressedFlyGoal = null;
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
                return true;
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
                return true;
            }
        } catch (ePerform) {
            warn('TeleportCommand.performTeleport failed: ' + ePerform);
        }

        return false;
    }

    function readHome(entity) {
        try {
            var root = entity.persistentData;
            if (!root || !root.contains(HOME_TAG)) return null;
            var tag = root.getCompound(HOME_TAG);
            var name = String(tag.getString('name'));
            if (!name) return null;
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
                entity.persistentData.putUUID('cchat_companion_player', pUuid);
                var eUuid = typeof entity.getUuid === 'function' ? entity.getUuid() : entity.uuid;
                if (companionPlayer.persistentData && eUuid) {
                    companionPlayer.persistentData.putUUID('cchat_reimu_companion', eUuid);
                }
            } else if (mode !== ADVENTURE_MODE) {
                entity.persistentData.remove('cchat_companion_player');
            }
        } catch (ignoredUuid) {}
        try {
            if (!entity.tags) return;
            if (mode === ADVENTURE_MODE) {
                entity.tags.add(ADVENTURE_TAG);
                entity.tags.add('cchat_flight_companion');
            } else {
                entity.tags.remove(ADVENTURE_TAG);
                entity.tags.remove('cchat_flight_companion');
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
                lastStuckZ: 0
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

    function enterAdventure(entity, state, companionPlayer) {
        clearShrineActivities(entity);
        enableFlight(entity);
        setAdventureMovementLock(entity, true);
        state.active = true;
        state.companionId = companionPlayer ? entityId(companionPlayer) : '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
        state.locomotion = 'FLIGHT';
        state.walkCandidateTicks = 0;
        state.flightCandidateTicks = 0;
        state.walkLatchTicks = 0;
        state.stuckTicks = 0;
        writeStoredMode(entity, ADVENTURE_MODE, companionPlayer);
        registerReimuEntity(entity);
        log('Reimu ' + entityId(entity) + ' entered ADVENTURE mode (3D flight activated, companion=' + state.companionId + ')');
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

    function finiteOrZero(value) {
        var number = parseFloat(value);
        return isFinite(number) && !isNaN(number) ? number : 0.0;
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

    function detectObstacleAhead(entity, dirX, dirZ, checkDist) {
        if (!entity || !entity.level) return false;
        var ex = safeCoord(entity, "x");
        var ey = safeCoord(entity, "y");
        var ez = safeCoord(entity, "z");
        if (ex === null || ey === null || ez === null) return false;
        var len = Math.sqrt(dirX * dirX + dirZ * dirZ);
        if (len < 0.001) return false;
        var dist = checkDist || 1.6;
        var fx = ex + (dirX / len) * dist;
        var fz = ez + (dirZ / len) * dist;
        return isSolidGroundBlock(entity.level, fx, ey + 0.6, fz)
            || isSolidGroundBlock(entity.level, fx, ey + 1.4, fz);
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

    /**
     * True 3D Companion Flight Follow Engine
     * Positions Reimu hovering ~1.7 blocks above player at rear-flank (yaw + 135 deg).
     * Applies FlyingMoveControl + 3D momentum propulsion smoothly.
     */
    function tickFlightCompanion(entity, player, state, currentTick) {
        if (hasCombatTarget(entity)) {
            enableFlight(entity);
            return;
        }
        enableFlight(entity);
        try {
            if (typeof player.getUuid === 'function') {
                if (!entity.persistentData.contains('cchat_companion_player')) {
                    entity.persistentData.putUUID('cchat_companion_player', player.getUuid());
                }
                if (!player.persistentData.contains('cchat_reimu_companion')) {
                    player.persistentData.putUUID('cchat_reimu_companion', entity.getUuid());
                }
            }
            if (entity.tags) {
                var hasCompTag = typeof entity.tags.contains === 'function' ? entity.tags.contains('cchat_flight_companion') : entity.tags.has('cchat_flight_companion');
                if (!hasCompTag && typeof entity.tags.add === 'function') {
                    entity.tags.add('cchat_flight_companion');
                }
            }
        } catch (eTag) {}

        var distSq = playerDistanceSq(player, entity);

        // 1. Teleport catch-up for extreme distances (e.g. elytra or warp)
        var px = safeCoord(player, 'x');
        var py = safeCoord(player, 'y');
        var pz = safeCoord(player, 'z');
        var curX = safeCoord(entity, 'x');
        var curY = safeCoord(entity, 'y');
        var curZ = safeCoord(entity, 'z');

        if (px === null || py === null || pz === null || curX === null || curY === null || curZ === null) return;

        if (distSq > TELEPORT_CATCHUP_DISTANCE_SQ) {
            var catchX = px + 1.8;
            var catchY = py + 1.8;
            var catchZ = pz + 1.8;
            try {
                if (typeof entity.teleportTo === 'function') entity.teleportTo(catchX, catchY, catchZ);
                else entity.setPos(catchX, catchY, catchZ);
                enableFlight(entity);
            } catch (ignored2) {}
            return;
        }

        // 2. Calculate 3D target point hovering at player's rear-flank
        var pYaw = safeYaw(player);
        var offsetAngleRad = (pYaw + 135.0) * Math.PI / 180.0;
        var orbitDist = 2.4;
        var targetX = px + Math.sin(offsetAngleRad) * orbitDist;
        var targetY = py + 1.7;
        var targetZ = pz - Math.cos(offsetAngleRad) * orbitDist;

        var dx = targetX - curX;
        var dy = targetY - curY;
        var dz = targetZ - curZ;
        var dist3D = Math.sqrt(dx * dx + dy * dy + dz * dz);

        // 3. 仅精准压制水面与地面闲逛 Goal（节流压制，绝不锁死整个 MOVE flag）
        suppressGroundStrollGoals(entity, currentTick);

        // 持续喂给 FlyingMoveControl 与 Navigation
        var speedModifier = dist3D > 10.0 ? 1.5 : (dist3D > 5.0 ? 1.25 : 1.0);
        try {
            var ctrl = entity.getMoveControl ? entity.getMoveControl() : entity.moveControl;
            if (ctrl && typeof ctrl.setWantedPosition === 'function') {
                ctrl.setWantedPosition(targetX, targetY, targetZ, speedModifier);
            }
        } catch (eCtrl) {}

        try {
            if (dist3D > 0.75 && entity.navigation) {
                entity.navigation.moveTo(targetX, targetY, targetZ, speedModifier);
            }
        } catch (eNav) {}

        // Keep direct velocity as a limited assist so navigation can still steer around obstacles.
        var curMotion = entity.getDeltaMovement ? entity.getDeltaMovement() : { x: 0, y: 0, z: 0 };
        var curVx = safeVectorComponent(curMotion, 'x');
        var curVy = safeVectorComponent(curMotion, 'y');
        var curVz = safeVectorComponent(curMotion, 'z');

        var nextVx, nextVy, nextVz;
        if (dist3D > 1.2) {
            // 距离较远时：赋予强劲推力，最高 0.85 追赶速度（比玩家跑跳更快），且以想要的速度为主导
            var targetSpeed = Math.min(0.85, Math.max(0.32, dist3D * 0.18));
            var desiredVx = (dx / dist3D) * targetSpeed;
            var desiredVy = (dy / dist3D) * targetSpeed;
            var desiredVz = (dz / dist3D) * targetSpeed;

            // 前方方块软避障：探测树冠或低矮屋檐，增加垂直爬升推力越过障碍
            if (detectObstacleAhead(entity, desiredVx, desiredVz, 1.8)) {
                desiredVy = Math.max(desiredVy + 0.35, 0.40);
            }

            // 70% 期望速度 + 30% 惯性保留，防止原地打滑
            nextVx = curVx * 0.30 + desiredVx * 0.70;
            nextVy = curVy * 0.30 + desiredVy * 0.70;
            nextVz = curVz * 0.30 + desiredVz * 0.70;

            var nextSpeed = Math.sqrt(nextVx * nextVx + nextVy * nextVy + nextVz * nextVz);
            if (nextSpeed > targetSpeed) {
                nextVx *= targetSpeed / nextSpeed;
                nextVy *= targetSpeed / nextSpeed;
                nextVz *= targetSpeed / nextSpeed;
            }

            // 飞行朝向玩家移动方向或自己飞行方向
            var moveYaw = -Math.atan2(nextVx, nextVz) * (180.0 / Math.PI);
            if (isFinite(moveYaw) && !isNaN(moveYaw)) {
                entity.setYRot(moveYaw);
                entity.setYHeadRot(moveYaw);
                entity.setYBodyRot(moveYaw);
            }
        } else {
            // 已经到达目标悬停点身边（1.2格以内）：自然悬停呼吸
            var bobbingVy = Math.sin(currentTick * 0.15) * 0.02;
            nextVx = curVx * 0.40;
            nextVy = curVy * 0.40 + bobbingVy;
            nextVz = curVz * 0.40;
            lookAtPlayer(entity, player);
        }

        try {
            nextVx = finiteOrZero(nextVx);
            nextVy = finiteOrZero(nextVy);
            nextVz = finiteOrZero(nextVz);
            if (Vec3Class) {
                entity.setDeltaMovement(new Vec3Class(nextVx, nextVy, nextVz));
            } else if (typeof entity.setDeltaMovement === 'function') {
                entity.setDeltaMovement(nextVx, nextVy, nextVz);
            }
            entity.hasImpulse = true;
        } catch (eMotion) {
            console.error('[cchat-reimu-flight] setDeltaMovement failed: ' + eMotion);
        }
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
        suppressCompanionFlightGoal(entity, state);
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
        var prev = state.locomotion || "FLIGHT";
        state.locomotion = "FLIGHT";
        state.walkLatchTicks = 0;
        state.flightCandidateTicks = 0;
        state.flightCandidateReason = '';
        state.walkCandidateTicks = 0;
        state.stuckTicks = 0;
        restoreCompanionFlightGoal(entity, state);
        enableFlight(entity);
        recordLocomotionTransition(entity, player, prev, "FLIGHT", reason || 'AIRBORNE_REQUIRED', details);
    }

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

        // 卡阻看门狗 (Stuck Watchdog)：
        // 仅在姿态保护期已过且与玩家距离较远 (> 3.5格) 且连续 40 tick (2秒) 无法移动时触发起飞越障
        if (state.walkLatchTicks <= 0 && dist2D > 3.5) {
            if (typeof state.lastStuckX === "number") {
                var movedSq = (ex - state.lastStuckX) * (ex - state.lastStuckX) + (ez - state.lastStuckZ) * (ez - state.lastStuckZ);
                if (movedSq < 0.05 * 0.05) {
                    state.stuckTicks = (state.stuckTicks || 0) + 1;
                    if (state.stuckTicks > 40) {
                        transitionToFlight(entity, player, state, "STUCK_WATCHDOG", { stuckTicks: state.stuckTicks, dist2D: dist2D.toFixed(1) });
                        return;
                    }
                } else {
                    state.stuckTicks = 0;
                }
            }
        } else {
            state.stuckTicks = 0;
        }
        state.lastStuckX = ex;
        state.lastStuckZ = ez;

        if (dist2D > 2.2) {
            var speed = dist2D > 8.0 ? 1.4 : (dist2D > 4.5 ? 1.25 : 1.05);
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
    function tickCompanionLocomotion(entity, player, state, currentTick) {
        if (hasCombatTarget(entity)) {
            state.inCombatTicks = (state.inCombatTicks || 0) + 1;
            var entityGrounded = hasSolidGroundBelow(entity, 2.5);
            var playerWalking = isPlayerWalkingGrounded(player);
            if (!entityGrounded || !playerWalking || state.locomotion === "FLIGHT") {
                if (state.locomotion !== "FLIGHT") {
                    transitionToFlight(entity, player, state, "COMBAT_ENGAGED", { target: String(entity.getTarget ? entity.getTarget() : '') });
                } else {
                    enableFlight(entity);
                }
            } else {
                enableWalk(entity);
            }
            return;
        } else if (state.inCombatTicks && state.inCombatTicks > 0) {
            state.inCombatTicks = 0;
            // 刚脱离战斗，YH 的 YoukaiAttackGoal.stop() 刚刚执行过 setWalking()
            // 若灵梦处于飞行姿态或脚下悬空，立即恢复飞行，防止落差下坠
            if (state.locomotion === "FLIGHT" || !hasSolidGroundBelow(entity, 2.5)) {
                enableFlight(entity);
            }
        }

        var distSq = playerDistanceSq(player, entity);

        // 1. 远距离瞬移追赶
        if (distSq > TELEPORT_CATCHUP_DISTANCE_SQ) {
            var px = safeCoord(player, "x");
            var py = safeCoord(player, "y");
            var pz = safeCoord(player, "z");
            if (px !== null && py !== null && pz !== null) {
                var catchX = px + 1.8;
                var catchY = py + 1.8;
                var catchZ = pz + 1.8;
                try {
                    if (typeof entity.teleportTo === "function") entity.teleportTo(catchX, catchY, catchZ);
                    else entity.setPos(catchX, catchY, catchZ);
                    transitionToFlight(entity, player, state, "TELEPORT_CATCHUP", { dist: Math.sqrt(distSq).toFixed(1) });
                } catch (ignored) {}
            }
            return;
        }

        var ex = safeCoord(entity, "x");
        var ey = safeCoord(entity, "y");
        var ez = safeCoord(entity, "z");
        var py = safeCoord(player, "y");

        // 2. 地面支撑与玩家状态判定（避免对走地玩家重复进行向下射线检测）
        var playerWalking = isPlayerWalkingGrounded(player);
        var inWalkRange = distSq <= 16.0 * 16.0;

        var playerGrounded = playerWalking || hasSolidGroundBelow(player, 2.5);
        var entityGrounded = hasSolidGroundBelow(entity, 3.8);
        var dyPlayer = (ey !== null && py !== null) ? Math.abs(ey - py) : 0;
        var grounded = entityGrounded && (playerGrounded || dyPlayer <= 2.5);

        var shouldWalk = grounded && playerWalking && inWalkRange;

        if (!state.locomotion) state.locomotion = "FLIGHT";

        if (state.locomotion === "WALK") {
            // 姿态闭锁期倒计时：每次刚切入 WALK 获得 40 tick (2.0秒) 强保护窗口
            if (typeof state.walkLatchTicks === "number" && state.walkLatchTicks > 0) {
                state.walkLatchTicks--;
            }

            var playerExplicitlyFlying = false;
            try {
                if (player.abilities && player.abilities.flying) playerExplicitlyFlying = true;
                if (typeof player.isFallFlying === "function" && player.isFallFlying()) playerExplicitlyFlying = true;
            } catch (eFlying) {}

            var severeOutOfRange = distSq > 24.0 * 24.0;
            var cliffDrop = !hasSolidGroundBelow(entity, 4.0); // 真正的深渊/悬崖（下方 4 格无方块）
            var softOutOfRange = distSq > 17.0 * 17.0;
            var lostGround = !grounded;
            var playerAirborne = !playerWalking;

            // 1) 明确事件瞬发起飞：玩家主动飞行、远距离脱离、或踩空悬崖/深渊
            if (playerExplicitlyFlying) {
                transitionToFlight(entity, player, state, "PLAYER_EXPLICIT_FLYING", {
                    abilitiesFlying: !!(player.abilities && player.abilities.flying),
                    isFallFlying: typeof player.isFallFlying === 'function' ? !!player.isFallFlying() : false
                });
            } else if (severeOutOfRange) {
                transitionToFlight(entity, player, state, "SEVERE_OUT_OF_RANGE", { dist: Math.sqrt(distSq).toFixed(1) });
            } else if (cliffDrop) {
                transitionToFlight(entity, player, state, "CLIFF_DROP", { depth: 4.0, ey: ey });
            }
            // 2) 地形起伏与离开地面：姿态闭锁期结束后，需连续 12 tick (0.6s) 确认才起飞
            else if (state.walkLatchTicks <= 0 && (softOutOfRange || lostGround || playerAirborne)) {
                var candidateReason = softOutOfRange ? 'SOFT_OUT_OF_RANGE'
                    : (lostGround ? 'LOST_GROUND' : 'PLAYER_AIRBORNE');
                state.flightCandidateTicks = (state.flightCandidateTicks || 0) + 1;
                state.flightCandidateReason = candidateReason;
                if (state.flightCandidateTicks >= 12) {
                    transitionToFlight(entity, player, state, candidateReason, {
                        ticks: state.flightCandidateTicks,
                        entityGrounded: entityGrounded,
                        playerGrounded: playerGrounded,
                        dy: dyPlayer.toFixed(1),
                        dist: Math.sqrt(distSq).toFixed(1)
                    });
                }
            } else {
                state.flightCandidateTicks = 0;
                state.flightCandidateReason = '';
            }
        } else {
            // 飞行中：平滑降落防抖判定（连续 6 tick 稳定满足才降落步行）
            if (shouldWalk) {
                state.walkCandidateTicks = (state.walkCandidateTicks || 0) + 1;
                if (state.walkCandidateTicks >= 6) {
                    transitionToWalk(entity, player, state, "STABLE_GROUND_DETECTED", {
                        walkTicks: state.walkCandidateTicks,
                        entityGrounded: entityGrounded,
                        playerGrounded: playerGrounded,
                        dy: dyPlayer.toFixed(1),
                        dist: Math.sqrt(distSq).toFixed(1)
                    });
                }
            } else {
                state.walkCandidateTicks = 0;
            }
        }

        // 3. 执行当前姿态
        if (state.locomotion === "WALK") {
            tickGroundCompanion(entity, player, state, currentTick);
        } else {
            tickFlightCompanion(entity, player, state, currentTick);
        }
    }


    function crossDimensionFollow(player, entity) {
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
            var success = performDimensionTeleport(entity, pLevel, targetDimLoc, destX, destY, destZ, pYaw, 0.0);

            if (success) {
                var state = ensureState(entity);
                state.active = true;
                state.companionId = entityId(player);
                state.noPlayerSince = -1;
                state.nextReturnAttempt = -1;

                // 在目标世界激活飞行与伴飞朝向
                try {
                    var newEntity = pLevel.getEntity(UUID.fromString(id));
                    if (newEntity) {
                        enableFlight(newEntity);
                        setAdventureMovementLock(newEntity, true);
                        lookAtPlayer(newEntity, player);
                    }
                } catch (eNew) {}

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
                                    if (e.persistentData.contains('cchat_companion_player')) {
                                        cId = String(e.persistentData.getUUID('cchat_companion_player'));
                                    }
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
                return crossDimensionFollow(player, reimuEntity);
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
                return true;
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
                    queuePolicy: force ? 'FORCE' : 'DROP_IF_BUSY',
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
        try {
            if (Component && companionId && server) {
                var targetPlayer = server.getPlayerList().getPlayer(UUID.fromString(companionId));
                if (targetPlayer) {
                    targetPlayer.sendSystemMessage(Component.literal('§d[博丽灵梦 - ' + (label || '巫女') + '] §f' + message));
                }
            }
        } catch (error2) {}
    }

    function cancelCreatureChatFollow(server, id, state) {
        if (!state.followKnown || typeof CreatureChatEvents === 'undefined'
                || typeof CreatureChatEvents.executeBehavior !== 'function') return;
        var candidates = [state.followBeneficiaryId, state.followDelegatorId];
        var players = playerList(server);
        var count = listSize(players);
        for (var c = 0; c < candidates.length; c++) {
            var actorId = candidates[c];
            if (!actorId) continue;
            for (var i = 0; i < count; i++) {
                var player = listGet(players, i);
                if (!player || entityId(player) !== actorId) continue;
                try {
                    if (CreatureChatEvents.executeBehavior(player, id, 'UNFOLLOW')) {
                        log('closed FOLLOW term for Reimu ' + id + ' before shrine handoff');
                        return;
                    }
                } catch (error) {
                    warn('cannot close FOLLOW term for ' + id + ': ' + error);
                }
            }
        }
    }

    function returnToShrine(entity, home, server, state, currentTick) {
        if (state.nextReturnAttempt > currentTick) return;
        state.nextReturnAttempt = currentTick + RETURN_RETRY_TICKS;
        restoreCompanionFlightGoal(entity, state);
        disableFlight(entity);
        clearShrineActivities(entity);
        try { if (entity.setTarget) entity.setTarget(null); } catch (ignored) {}
        var id = entityId(entity);
        writeStoredMode(entity, SHRINE_MODE);
        if (home && !teleportHome(entity, home, server)) {
            writeStoredMode(entity, ADVENTURE_MODE);
            return;
        }
        var oldCompanionId = state.companionId || state.followBeneficiaryId || state.followDelegatorId || '';
        cancelCreatureChatFollow(server, id, state);
        state.active = false;
        state.companionId = '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
        broadcastMessage(server, id, '附近已经没人了，我先回神社。要找我的话就来神社吧。', '返程', oldCompanionId);
        log('Reimu ' + id + ' returned to shrine on foot after nearby players left');
    }

    function leaveAdventure(entity, state, server) {
        restoreCompanionFlightGoal(entity, state);
        disableFlight(entity);
        var oldCompanionId = state.companionId;
        if (!oldCompanionId && entity.persistentData && entity.persistentData.contains('cchat_companion_player')) {
            try { oldCompanionId = String(entity.persistentData.getUUID('cchat_companion_player')); } catch (e) {}
        }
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
        state.active = false;
        state.companionId = '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
        log('Reimu ' + id + ' left ADVENTURE mode, returned on foot in SHRINE mode');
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

    function getFriendshipLevelSafe(npcId) {
        try {
            var ChatDataManager = Java.loadClass('com.owlmaddie.chat.ChatDataManager');
            if (ChatDataManager && ChatDataManager.getServerInstance()) {
                var chatData = ChatDataManager.getServerInstance().getOrCreateChatData(npcId);
                if (chatData) {
                    return Number(chatData.friendship || 0);
                }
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

                var state = ensureState(reimu);
                enterAdventure(reimu, state, player);
                broadcastMessage(server, npcId, '（御币一扬，身姿轻盈悬浮而起）好吧，既然你邀请了，那今天就陪你走一趟吧！在空中巡视视野可是好得多呢~', '一同冒险', playerId);
                try {
                    if (typeof global !== 'undefined' && global.reimuActivity && global.reimuActivity.record) {
                        global.reimuActivity.record(reimu, '答应了玩家一同外出冒险的邀请，目前正御空飞行跟随玩家探索。', 'adventure-start', 180000);
                    }
                } catch (e) {}
                return '博丽灵梦已开启御空飞行跟随！';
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
                    else if (data.npcId) friendship = getFriendshipLevelSafe(data.npcId);
                    return JSON.stringify(friendship >= 2);
                } catch (e) {
                    return 'false';
                }
            },
            '邀请博丽灵梦离开神社一同外出探险（开启空中飞行伴随跟随）',
            '需要与博丽灵梦的好感度达到 2 级 (Friendship >= 2)'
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

                var state = ensureState(reimu);
                var home = readHome(reimu);
                broadcastMessage(server, npcId, '（轻巧落地整了整巫女服）呼……今天就先到这里吧。我先回神社了，你要有事再来神社找我。', '结束冒险', playerId);
                if (home) {
                    returnToShrine(reimu, home, server, state, 0);
                } else {
                    leaveAdventure(reimu, state, server);
                }
                return '已结束冒险同行，博丽灵梦已降落并返回神社常态。';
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

    ServerEvents.tick(function (event) {
        var server = event.server;
        if (!server) return;
        currentServer = server;
        var currentTick = Number(server.getTickCount ? server.getTickCount() : server.tickCount);

        // 周期性全量刷新缓存池（每 40 tick 一次，或当缓存为空时）
        if (currentTick - lastEntityScanTick >= ENTITY_SCAN_INTERVAL || activeReimuCache.length === 0) {
            lastEntityScanTick = currentTick;
            activeReimuCache = updateActiveReimuCache(server);
        }

        if (activeReimuCache.length === 0) return;

        for (var i = activeReimuCache.length - 1; i >= 0; i--) {
            var entity = activeReimuCache[i];
            try {
                var living = typeof entity.isAlive === 'function' ? entity.isAlive() : true;
                var removed = typeof entity.isRemoved === 'function' ? entity.isRemoved() : false;
                if (!living || removed) {
                    activeReimuCache.splice(i, 1);
                    continue;
                }

                var mode = readStoredMode(entity);
                var state = ensureState(entity);

                if (!hasFinitePosition(entity)) continue;

                if (mode !== ADVENTURE_MODE) {
                    if (state.active) {
                        leaveAdventure(entity, state, server);
                    }
                    continue;
                }

                state.active = true;
                var home = readHome(entity);
                var playerContext = nearestActivePlayer(server, entity, state);
                var player = playerContext.player;
                if (player) {
                    var nextCompanionId = entityId(player);
                    state.companionId = nextCompanionId;
                    state.noPlayerSince = -1;
                    try {
                        if (typeof player.getUuid === 'function') {
                            if (!entity.persistentData.contains('cchat_companion_player')) {
                                entity.persistentData.putUUID('cchat_companion_player', player.getUuid());
                            }
                            if (!player.persistentData.contains('cchat_reimu_companion')) {
                                player.persistentData.putUUID('cchat_reimu_companion', entity.getUuid());
                            }
                        }
                    } catch(eP) {}
                    tickCompanionLocomotion(entity, player, state, currentTick);
                    continue;
                }

                // 附近暂无同维度活跃玩家：优先检查绑定的伴飞玩家是否在其他维度（跨维度伴飞兜底）
                var compId = state.companionId;
                if (!compId && entity.persistentData && entity.persistentData.contains('cchat_companion_player')) {
                    try { compId = String(entity.persistentData.getUUID('cchat_companion_player')); } catch(eCId) {}
                }
                if (compId) {
                    var compPlayer = findOnlinePlayer(server, compId);
                    if (compPlayer && (!compPlayer.isAlive || compPlayer.isAlive())) {
                        var pDim = dimensionId(compPlayer.level);
                        var eDim = dimensionId(entity.level);
                        if (pDim && eDim && pDim !== eDim) {
                            // 伴飞玩家跨维度，立刻跟随跨维度传送
                            if (crossDimensionFollow(compPlayer, entity)) {
                                continue;
                            }
                        }
                    }
                }

                // 无伴飞玩家时回退至神社逻辑
                var noPlayerDuration = state.noPlayerSince < 0 ? 0 : (currentTick - state.noPlayerSince);
                if (state.noPlayerSince < 0) {
                    state.noPlayerSince = currentTick;
                }
                if (noPlayerDuration > NO_PLAYER_GRACE_TICKS) {
                    if (state.nextReturnAttempt < 0 || currentTick >= state.nextReturnAttempt) {
                        state.nextReturnAttempt = currentTick + RETURN_RETRY_TICKS;
                        var returned = returnHome(entity, home, server);
                        if (returned) {
                            leaveAdventure(entity, state, server);
                        }
                    }
                }
            } catch (entityError) {
                warn('adventure tick for reimu failed: ' + entityError);
            }
        }
    });

    if (typeof global !== 'undefined') {
        global.reimuMode = {
            isShrineMode: function (entity) {
                if (!isReimu(entity)) return true;
                return readStoredMode(entity) === SHRINE_MODE;
            },
            isAdventureMode: function (entity) {
                if (!isReimu(entity)) return false;
                return readStoredMode(entity) === ADVENTURE_MODE;
            },
            startAdventure: function (entity, player) {
                if (!isReimu(entity)) return false;
                var state = ensureState(entity);
                enterAdventure(entity, state, player);
                return true;
            },
            stopAdventure: function (entity, server) {
                if (!isReimu(entity)) return false;
                var state = ensureState(entity);
                var home = readHome(entity);
                if (home) returnToShrine(entity, home, server, state, 0);
                else leaveAdventure(entity, state, server);
                return true;
            },
            crossDimensionFollow: function (player, entity) {
                return crossDimensionFollow(player, entity);
            },
            onPlayerChangeDimension: function (player, from, to) {
                return handlePlayerChangedDimension(player, from, to);
            },
            getStatus: function (entity, server) {
                var state = ensureState(entity);
                var mode = readStoredMode(entity);
                var currentTick = server ? Number(server.getTickCount ? server.getTickCount() : server.tickCount) : 0;
                var remaining = state.noPlayerSince < 0 ? -1
                    : Math.max(0, NO_PLAYER_GRACE_TICKS - (currentTick - state.noPlayerSince));
                return {
                    mode: mode,
                    companionId: state.companionId || '',
                    noPlayerReturnTicks: remaining,
                    isFlying: typeof entity.isFlying === 'function' ? entity.isFlying() : (state.locomotion !== 'WALK'),
                    locomotion: state.locomotion || 'FLIGHT',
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
                disableFlight(entity);
                delete stateByReimu[id];
                writeStoredMode(entity, SHRINE_MODE);
                return { success: true, message: '已重置灵梦外层活动模式为 SHRINE 地面步行模式。' };
            }
        };
    }

    log('loaded; True 3D Companion Flight Navigation registered');
})();
