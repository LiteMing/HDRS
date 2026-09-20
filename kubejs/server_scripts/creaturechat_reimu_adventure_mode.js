// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reimu outer activity mode
 *
 * Shrine mode owns the daily routine, cooking and meal state machines.
 * Outside the registered shrine home, adventure mode suppresses idle MOVE
 * goals and keeps Reimu near an active player. If nobody remains nearby for a
 * short grace period, she returns to the shrine and announces it once.
 */
(function () {
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    var HOME_TAG = 'cchat_structure_home';
    var MODE_KEY = 'cchat_reimu_outer_mode';
    var ADVENTURE_TAG = 'cchat_reimu_adventure';
    var SHRINE_MODE = 'SHRINE';
    var ADVENTURE_MODE = 'ADVENTURE';

    var CHECK_INTERVAL_TICKS = 10;
    var ACTIVE_PLAYER_RADIUS = 64.0;
    var NO_PLAYER_GRACE_TICKS = 400;
    var RETURN_RETRY_TICKS = 200;
    var FOLLOW_SPEED = 1.1;
    var FOLLOW_START_DISTANCE = 5.0;
    var FOLLOW_STOP_DISTANCE = 3.0;
    var HOME_MARGIN = 8.0;
    var HOME_RADIUS = 24.0;

    var stateByReimu = {};
    var Component = null;
    try { Component = Java.loadClass('net.minecraft.network.chat.Component'); } catch (ignored) {}

    function log(message) {
        console.info('[cchat-reimu-mode] ' + message);
    }

    function warn(message) {
        console.warn('[cchat-reimu-mode] ' + message);
    }

    function isReimu(entity) {
        if (!entity) return false;
        try {
            return entity.isLiving() && String(entity.type) === REIMU_ENTITY_ID;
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

    function isAtShrine(entity, home) {
        if (!home || home.dimension !== dimensionId(entity.level)) return false;
        if (home.hasBounds) {
            return Number(entity.x) >= home.minX - HOME_MARGIN
                && Number(entity.x) <= home.maxX + HOME_MARGIN
                && Number(entity.y) >= home.minY - HOME_MARGIN
                && Number(entity.y) <= home.maxY + HOME_MARGIN
                && Number(entity.z) >= home.minZ - HOME_MARGIN
                && Number(entity.z) <= home.maxZ + HOME_MARGIN;
        }
        var dx = Number(entity.x) - (home.x + 0.5);
        var dy = Number(entity.y) - home.y;
        var dz = Number(entity.z) - (home.z + 0.5);
        return dx * dx + dy * dy + dz * dz <= HOME_RADIUS * HOME_RADIUS;
    }

    function readStoredMode(entity) {
        try {
            var value = String(entity.persistentData.getString(MODE_KEY));
            return value === ADVENTURE_MODE ? ADVENTURE_MODE : SHRINE_MODE;
        } catch (ignored) {
            return SHRINE_MODE;
        }
    }

    function writeStoredMode(entity, mode) {
        try { entity.persistentData.putString(MODE_KEY, mode); } catch (ignored) {}
        try {
            if (!entity.tags) return;
            if (mode === ADVENTURE_MODE) entity.tags.add(ADVENTURE_TAG);
            else entity.tags.remove(ADVENTURE_TAG);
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
                movementLocked: false,
                followKnown: false,
                followBeneficiaryId: '',
                followDelegatorId: ''
            };
            stateByReimu[id] = state;
        }
        return state;
    }

    function setAdventureMovementLock(entity, state, locked) {
        if (!entity || !entity.goalSelector || !state) return;
        if (state.movementLocked === !!locked) return;
        try {
            var GoalFlag = Java.loadClass('net.minecraft.world.entity.ai.goal.Goal$Flag');
            var selector = entity.goalSelector;
            if (locked) {
                if (typeof selector.disableControlFlag === 'function') selector.disableControlFlag(GoalFlag.MOVE);
                else if (typeof selector.disableControl === 'function') selector.disableControl(GoalFlag.MOVE);
                else if (typeof selector.m_25355_ === 'function') selector.m_25355_(GoalFlag.MOVE);
                else return;
            } else {
                if (typeof selector.enableControlFlag === 'function') selector.enableControlFlag(GoalFlag.MOVE);
                else if (typeof selector.enableControl === 'function') selector.enableControl(GoalFlag.MOVE);
                else if (typeof selector.m_25374_ === 'function') selector.m_25374_(GoalFlag.MOVE);
                else return;
            }
            state.movementLocked = !!locked;
        } catch (error) {
            warn('MOVE control switch failed for ' + entityId(entity) + ': ' + error);
        }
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

    function enterAdventure(entity, state) {
        clearShrineActivities(entity);
        state.active = true;
        state.companionId = '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
        writeStoredMode(entity, ADVENTURE_MODE);
        log('Reimu ' + entityId(entity) + ' entered ADVENTURE mode');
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

    function playerDistanceSq(player, entity) {
        var dx = Number(player.x) - Number(entity.x);
        var dy = Number(player.y) - Number(entity.y);
        var dz = Number(player.z) - Number(entity.z);
        return dx * dx + dy * dy + dz * dz;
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
        var preferredId = state.followBeneficiaryId || state.companionId;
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
            var playerId = entityId(player);
            if (preferredId && playerId === preferredId) preferred = player;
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

    function followPlayer(entity, player, state) {
        if (hasCombatTarget(entity)) {
            setAdventureMovementLock(entity, state, false);
            return;
        }
        setAdventureMovementLock(entity, state, true);
        var distanceSq = playerDistanceSq(player, entity);
        try {
            if (distanceSq > FOLLOW_START_DISTANCE * FOLLOW_START_DISTANCE) {
                entity.navigation.moveTo(player, FOLLOW_SPEED);
            } else if (distanceSq <= FOLLOW_STOP_DISTANCE * FOLLOW_STOP_DISTANCE) {
                entity.navigation.stop();
            }
        } catch (error) {
            warn('basic follow failed for ' + entityId(entity) + ': ' + error);
        }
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
            var command = 'execute in ' + home.dimension + ' run tp ' + entityId(entity)
                + ' ' + x + ' ' + y + ' ' + z;
            var result = 0;
            if (typeof server.runCommandSilent === 'function') {
                result = Number(server.runCommandSilent(command));
            } else {
                result = Number(server.getCommands().performPrefixedCommand(server.createCommandSourceStack(), command));
            }
            return result > 0;
        } catch (error) {
            warn('return teleport failed for ' + entityId(entity) + ': ' + error);
            return false;
        }
    }

    function broadcastReturn(server, id, companionId) {
        var message = '附近已经没人了，我先回神社。要找我的话就来神社吧。';
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.publishNpcMessage) {
                var options = {
                    audience: companionId ? 'PLAYERS' : 'NEARBY',
                    radius: 24.0,
                    label: '返程'
                };
                if (companionId) {
                    options.recipients = [companionId];
                }
                var result = CreatureChatEvents.publishNpcMessage(id, message, JSON.stringify(options));
                if (result && typeof result.isSuccess === 'function' && result.isSuccess()) return;
                if (result && typeof global !== 'undefined' && global.cchatLog && global.cchatLog.result) {
                    global.cchatLog.result('REIMU_ADVENTURE_PRESENTATION', result,
                        '返程广播失败 npc=' + id);
                }
            }
        } catch (error) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_ADVENTURE_PRESENTATION', '返程广播异常 npc=' + id, error);
            }
            warn('CreatureChat return broadcast failed: ' + error);
        }
        try {
            if (Component && companionId) {
                var targetPlayer = server.getPlayerList().getPlayer(UUID.fromString(companionId));
                if (targetPlayer) {
                    targetPlayer.sendSystemMessage(Component.literal('§d[博丽灵梦 - 返程] §f' + message));
                }
            }
        } catch (error2) {
            warn('vanilla return broadcast failed: ' + error2);
        }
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
        setAdventureMovementLock(entity, state, false);
        clearShrineActivities(entity);
        try { if (entity.setTarget) entity.setTarget(null); } catch (ignored) {}
        var id = entityId(entity);
        // Cross-dimension teleport may replace the entity object. Persist the
        // destination mode before the transfer so the copied NBT is correct.
        writeStoredMode(entity, SHRINE_MODE);
        if (!teleportHome(entity, home, server)) {
            writeStoredMode(entity, ADVENTURE_MODE);
            return;
        }
        var oldCompanionId = state.companionId || state.followBeneficiaryId || state.followDelegatorId || '';
        cancelCreatureChatFollow(server, id, state);
        state.active = false;
        state.companionId = '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
        broadcastReturn(server, id, oldCompanionId);
        try {
            if (typeof global !== 'undefined' && global.reimuActivity && global.reimuActivity.record) {
                global.reimuActivity.record(entity,
                    '灵梦结束冒险返回博丽神社，并提醒附近的人可以到神社找她。', 'adventure-return', 180000);
            }
        } catch (activityError) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_ADVENTURE_REACTION', '返程自然反应异常 npc=' + id, activityError);
            }
        }
        log('Reimu ' + id + ' returned to shrine after nearby players left');
    }

    function leaveAdventureAtShrine(entity, state) {
        if (state.active || readStoredMode(entity) === ADVENTURE_MODE
                || (entity.tags && entity.tags.contains(ADVENTURE_TAG))) {
            try { if (entity.navigation) entity.navigation.stop(); } catch (ignored) {}
            setAdventureMovementLock(entity, state, false);
            writeStoredMode(entity, SHRINE_MODE);
            log('Reimu ' + entityId(entity) + ' entered SHRINE mode');
        }
        state.active = false;
        state.companionId = '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
    }

    ServerEvents.tick(function (event) {
        var server = event.server;
        if (!server) return;
        var currentTick = Number(server.getTickCount ? server.getTickCount() : server.tickCount);
        if (currentTick % CHECK_INTERVAL_TICKS !== 0) return;

        for (var level of server.getAllLevels()) {
            var entities;
            try { entities = level.getEntities(); } catch (ignored) { continue; }
            for (var entity of entities) {
                if (!isReimu(entity)) continue;
                var home = readHome(entity);
                var state = ensureState(entity);
                if (!home) {
                    leaveAdventureAtShrine(entity, state);
                    continue;
                }
                if (isAtShrine(entity, home)) {
                    leaveAdventureAtShrine(entity, state);
                    continue;
                }
                if (!state.active) enterAdventure(entity, state);

                var playerContext = nearestActivePlayer(server, entity, state);
                var player = playerContext.player;
                if (player) {
                    var nextCompanionId = entityId(player);
                    if (state.companionId && state.companionId !== nextCompanionId) {
                        try { if (entity.navigation) entity.navigation.stop(); } catch (ignored2) {}
                    }
                    state.companionId = nextCompanionId;
                    state.noPlayerSince = -1;
                    followPlayer(entity, player, state);
                    continue;
                }

                if (hasCombatTarget(entity)) {
                    setAdventureMovementLock(entity, state, false);
                } else {
                    setAdventureMovementLock(entity, state, true);
                    try { if (entity.navigation) entity.navigation.stop(); } catch (ignored3) {}
                }
                if (!playerContext.anyInDimension) {
                    // Dimension changes and logouts can unload this chunk before
                    // a long grace period elapses, so hand off immediately.
                    state.noPlayerSince = currentTick - NO_PLAYER_GRACE_TICKS;
                } else if (state.noPlayerSince < 0) {
                    state.noPlayerSince = currentTick;
                }
                if (currentTick - state.noPlayerSince >= NO_PLAYER_GRACE_TICKS) {
                    returnToShrine(entity, home, server, state, currentTick);
                }
            }
        }
    });

    if (typeof global !== 'undefined') {
        global.reimuMode = {
            isShrineMode: function (entity) {
                if (!isReimu(entity)) return true;
                var home = readHome(entity);
                return !home || isAtShrine(entity, home);
            },
            isAdventureMode: function (entity) {
                if (!isReimu(entity)) return false;
                var home = readHome(entity);
                return !!home && !isAtShrine(entity, home);
            },
            getStatus: function (entity, server) {
                var state = ensureState(entity);
                var home = readHome(entity);
                var mode = home && !isAtShrine(entity, home) ? ADVENTURE_MODE : SHRINE_MODE;
                var currentTick = server ? Number(server.getTickCount ? server.getTickCount() : server.tickCount) : 0;
                var remaining = state.noPlayerSince < 0 ? -1
                    : Math.max(0, NO_PLAYER_GRACE_TICKS - (currentTick - state.noPlayerSince));
                return {
                    mode: mode,
                    companionId: state.companionId || '',
                    movementLocked: !!state.movementLocked,
                    noPlayerReturnTicks: remaining,
                    home: home
                };
            },
            reset: function (entity) {
                var id = entityId(entity);
                var state = ensureState(entity);
                setAdventureMovementLock(entity, state, false);
                delete stateByReimu[id];
                writeStoredMode(entity, SHRINE_MODE);
                return { success: true, message: '已重置灵梦外层活动模式；下一次检查会按位置重新判定。' };
            }
        };
    }

    log('loaded; shrine/adventure outer state machine registered');
})();
