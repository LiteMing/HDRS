// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reimu True 3D Companion Flight & Adventure State Machine
 *
 * - Shrine mode: Walks on ground, handles cleaning, cooking, meals, tea, sleeping.
 * - Adventure mode: Pure 3D aerial flight with smooth physics steering, floating beside
 *   the player, dynamic cruising speed, floating breath bobbing, and zero ground-stuck issues.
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

    var Component = null;
    try { Component = Java.loadClass('net.minecraft.network.chat.Component'); } catch (ignored) {}
    var UUID = Java.loadClass('java.util.UUID');
    var Vec3Class = Java.loadClass('net.minecraft.world.phys.Vec3');
    var KubeJSEventHelper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie && com.owlmaddie.events && com.owlmaddie.events.KubeJSEventHelper);

    function log(message) {
        console.info('[cchat-reimu-flight] ' + message);
    }

    function warn(message) {
        console.warn('[cchat-reimu-flight] ' + message);
    }

    function isReimu(entity) {
        if (!entity) return false;
        try {
            var typeStr = String(entity.type || '');
            return entity.isLiving() && (typeStr === REIMU_ENTITY_ID || typeStr.indexOf('shrine_maiden') !== -1 || typeStr.indexOf('reimu') !== -1);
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

    function disableFlight(entity) {
        try {
            if (typeof entity.setWalking === 'function') {
                entity.setWalking();
            }
        } catch (e) {}
        try {
            entity.setNoGravity(false);
            if (entity.setDeltaMovement) entity.setDeltaMovement(0, 0, 0);
        } catch (ignored) {}
    }

    function enterAdventure(entity, state, companionPlayer) {
        clearShrineActivities(entity);
        enableFlight(entity);
        state.active = true;
        state.companionId = companionPlayer ? entityId(companionPlayer) : '';
        state.noPlayerSince = -1;
        state.nextReturnAttempt = -1;
        writeStoredMode(entity, ADVENTURE_MODE);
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

    /**
     * True 3D Companion Flight Steering Engine
     * Runs smoothly every tick with vector physics interpolation & hovering breath bobbing.
     */
    function tickFlightCompanion(entity, player, state, tickCount) {
        if (hasCombatTarget(entity)) {
            setAdventureMovementLock(entity, state, false);
            enableFlight(entity);
            return;
        }
        setAdventureMovementLock(entity, state, true);
        enableFlight(entity);

        // Stop vanilla ground pathfinding so it does not pull Reimu downwards
        try { if (entity.navigation && !entity.navigation.isDone()) entity.navigation.stop(); } catch (ignored) {}

        var distSq = playerDistanceSq(player, entity);

        // 1. Extreme distance catch-up (e.g. elytra or warp)
        if (distSq > TELEPORT_CATCHUP_DISTANCE_SQ) {
            var catchX = Number(player.x) + 1.8;
            var catchY = Number(player.y) + 1.8;
            var catchZ = Number(player.z) + 1.8;
            try {
                if (typeof entity.teleportTo === 'function') entity.teleportTo(catchX, catchY, catchZ);
                else entity.setPos(catchX, catchY, catchZ);
                enableFlight(entity);
            } catch (ignored2) {}
            return;
        }

        // 2. Compute 3D target point in the air (rear flank: yaw + 135 deg, +1.7 blocks up)
        var pYaw = Number(player.yRot || 0);
        var offsetAngleRad = (pYaw + 135.0) * Math.PI / 180.0;
        var orbitDist = 2.4;
        var targetX = Number(player.x) + Math.sin(offsetAngleRad) * orbitDist;
        var targetY = Number(player.y) + 1.7;
        var targetZ = Number(player.z) - Math.cos(offsetAngleRad) * orbitDist;

        var curX = Number(entity.x);
        var curY = Number(entity.y);
        var curZ = Number(entity.z);

        var dx = targetX - curX;
        var dy = targetY - curY;
        var dz = targetZ - curZ;
        var dist3D = Math.sqrt(dx * dx + dy * dy + dz * dz);

        // 3. Vector velocity steering with momentum smoothing
        var curMotion = entity.getDeltaMovement ? entity.getDeltaMovement() : { x: 0, y: 0, z: 0 };
        var curVx = Number(curMotion.x || 0);
        var curVy = Number(curMotion.y || 0);
        var curVz = Number(curMotion.z || 0);

        var nextVx, nextVy, nextVz;

        if (dist3D > 0.45) {
            // Desired speed proportional to distance (cruising ~0.35 to sprint ~0.85)
            var targetSpeed = Math.min(0.9, Math.max(0.25, dist3D * 0.18));
            if (dist3D > 12.0) targetSpeed = 0.95;

            var desiredVx = (dx / dist3D) * targetSpeed;
            var desiredVy = (dy / dist3D) * targetSpeed;
            var desiredVz = (dz / dist3D) * targetSpeed;

            // Lerp velocity: 70% current momentum + 30% steering force
            nextVx = curVx * 0.70 + desiredVx * 0.30;
            nextVy = curVy * 0.70 + desiredVy * 0.30;
            nextVz = curVz * 0.70 + desiredVz * 0.30;

            // Face towards the flight direction
            var moveYaw = -Math.atan2(nextVx, nextVz) * (180.0 / Math.PI);
            entity.setYRot(moveYaw);
            entity.setYHeadRot(moveYaw);
            entity.setYBodyRot(moveYaw);
        } else {
            // Hovering idle: apply gentle sinusoidal breath bobbing
            var bobbingVy = Math.sin(tickCount * 0.15) * 0.025;
            nextVx = curVx * 0.60;
            nextVy = curVy * 0.60 + bobbingVy;
            nextVz = curVz * 0.60;

            // Face towards the player when hovering nearby
            var toPlayerDx = Number(player.x) - curX;
            var toPlayerDz = Number(player.z) - curZ;
            var lookYaw = -Math.atan2(toPlayerDx, toPlayerDz) * (180.0 / Math.PI);
            entity.setYRot(lookYaw);
            entity.setYHeadRot(lookYaw);
            entity.setYBodyRot(lookYaw);
        }

        try {
            if (typeof entity.setDeltaMovement === 'function') {
                if (Vec3Class) {
                    entity.setDeltaMovement(new Vec3Class(nextVx, nextVy, nextVz));
                } else {
                    entity.setDeltaMovement(nextVx, nextVy, nextVz);
                }
                entity.hasImpulse = true;
            }
        } catch (eMotion) {
            warn('apply 3D flight motion failed: ' + eMotion);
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

    function broadcastMessage(server, id, message, label, companionId) {
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.publishNpcMessage) {
                var options = {
                    audience: companionId ? 'PLAYERS' : 'NEARBY',
                    radius: 24.0,
                    label: label || '巫女'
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
        setAdventureMovementLock(entity, state, false);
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
        setAdventureMovementLock(entity, state, false);
        disableFlight(entity);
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
            for (var lvl of server.getAllLevels()) {
                var e = lvl.getEntity(u);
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
        // 1. 一同外出冒险 按钮 (门禁: Friendship >= 2)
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

    ServerEvents.tick(function (event) {
        var server = event.server;
        if (!server) return;
        var currentTick = Number(server.getTickCount ? server.getTickCount() : server.tickCount);

        for (var level of server.getAllLevels()) {
            var entities;
            try { entities = level.getEntities(); } catch (ignored) { continue; }
            for (var entity of entities) {
                if (!isReimu(entity)) continue;
                var mode = readStoredMode(entity);
                var state = ensureState(entity);

                // 若未通过按钮显式开启冒险，则严格保持 SHRINE 模式并关闭飞行
                if (mode !== ADVENTURE_MODE) {
                    if (state.active || state.movementLocked) {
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
                    // 每一 tick 进行高频三维物理飞行平滑伴飞插值
                    tickFlightCompanion(entity, player, state, currentTick);
                    continue;
                }

                // 附近暂无活跃玩家：悬浮等待并计时
                if (hasCombatTarget(entity)) {
                    setAdventureMovementLock(entity, state, false);
                    enableFlight(entity);
                } else {
                    setAdventureMovementLock(entity, state, true);
                    enableFlight(entity);
                    try {
                        if (typeof entity.setDeltaMovement === 'function') {
                            var curM = entity.getDeltaMovement ? entity.getDeltaMovement() : { x: 0, y: 0, z: 0 };
                            var bobVy = Math.sin(currentTick * 0.15) * 0.02;
                            if (Vec3Class) {
                                entity.setDeltaMovement(new Vec3Class(curM.x * 0.6, curM.y * 0.6 + bobVy, curM.z * 0.6));
                            } else {
                                entity.setDeltaMovement(curM.x * 0.6, curM.y * 0.6 + bobVy, curM.z * 0.6);
                            }
                            entity.hasImpulse = true;
                        }
                    } catch (ignored3) {}
                }
                if (!playerContext.anyInDimension) {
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
            getStatus: function (entity, server) {
                var state = ensureState(entity);
                var mode = readStoredMode(entity);
                var currentTick = server ? Number(server.getTickCount ? server.getTickCount() : server.tickCount) : 0;
                var remaining = state.noPlayerSince < 0 ? -1
                    : Math.max(0, NO_PLAYER_GRACE_TICKS - (currentTick - state.noPlayerSince));
                return {
                    mode: mode,
                    companionId: state.companionId || '',
                    movementLocked: !!state.movementLocked,
                    noPlayerReturnTicks: remaining,
                    isFlying: typeof entity.isFlying === 'function' ? entity.isFlying() : false,
                    home: readHome(entity)
                };
            },
            reset: function (entity) {
                var id = entityId(entity);
                var state = ensureState(entity);
                setAdventureMovementLock(entity, state, false);
                disableFlight(entity);
                delete stateByReimu[id];
                writeStoredMode(entity, SHRINE_MODE);
                return { success: true, message: '已重置灵梦外层活动模式为 SHRINE 地面步行模式。' };
            }
        };
    }

    log('loaded; True 3D Companion Flight Steering registered');
})();