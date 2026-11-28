// priority: 89
// SPDX-License-Identifier: AGPL-3.0-or-later
// Audited IO atoms; schedules and transitions live in action_graphs.
global.cchatScriptModules.define({ id: 'reimu_daily', file: 'server_scripts/cchat/roles/reimu/cchat_reimu_daily_engine.js', state_version: 1 }, function (global, moduleState) {
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';

    var PRESET_WAVE_GOHEI = 'youkaishomecoming:shake_the_ceremonial_wand';
    var PRESET_DRINK_TEA = 'youkaishomecoming:drink_tea_leisure';

    var CHORE_START = 3500;
    var CHORE_END = 5500;
    var CHORE_ARRIVAL_RADIUS_SQ = 1.0;
    var REST_START = 14000;
    var REST_END = 22500;

    // Idle movement belongs to Reimu's native AI goal.  The old script-side
    // replacement removed that goal and left the NPC standing still when its
    // own fallback did not find a target.

    var DONATION_LOCATION_NAME = '博丽神社/赛钱箱';
    var BEDROOM_LOCATION_NAME = '博丽神社/卧室';
    var HOME_LOCATION_NAME = '博丽神社/归家点';
    // Installed Rhino 2001.2.3 exposes Math.PI as undefined. Compute the same
    // mathematical constant so polar sampling and door yaw stay finite.
    var PI = Math.acos(-1);

    var CHORE_BARKS = [
        '（挥动御币驱散门前落叶与浮尘）……呼，今天早上的神社也很安定呢。虽然赛钱箱依然空空如也就是了……',
        '趁着早上的好天气把门口打扫干净吧，说不定今天会有慷慨的参拜客上门呢。',
        '神社周围的结界看起来一切正常，今天应该又是一个无所事事的平静日子吧。'
    ];

    var REST_BARKS = [
        '（小口抿着温热的茶水，轻轻打了个哈欠）……好困。今天也平安结束了，喝完这口就吹灯歇息啦。',
        '（揉了揉眼睛，坐在床边）夜深了呢，幻想乡也安静下来了……明天也要打起精神才行。',
        '外面的妖怪们差不多也该消停了吧……哈啊，今天好累，准备睡了。'
    ];

    var SLEEPY_INTERACT_BARKS = [
        '（揉了揉发涩的眼睛，打了个哈欠）……哈啊……大半夜的到底有什么事啊？要是塞钱箱的事……等明天天亮再说吧，困死了……',
        '（抱着膝盖迷迷糊糊地抬起头）唔……别闹，明天还要早起打扫神社呢，快去睡觉啦……',
        '（把脸埋进袖子里，含糊不清地嘟囔）呼……有什么异变等天亮了再来找我……现在谁也别想让我出门……'
    ];

    var WAKEUP_BARKS = [
        '（揉了揉眼睛，伸了个大大的懒腰）呼啊……天亮了啊，新的一天又开始了。',
        '（拍了拍红白巫女服站起身）哈啊……睡得真香。今天也去看看塞钱箱有没有进账吧。'
    ];

    var ANGRY_WAKEUP_BARKS = [
        '（猛地惊醒，眼神核善）大半夜搞突然袭击……你是嫌最近幻想乡太和平了，想尝尝梦想封印的滋味吗？！',
        '（一把抄起御币，怒目而视）趁人睡觉的时候动手，胆子不小嘛！今天不好好教训你一下我就不是博丽巫女！'
    ];

    var routineState = moduleState.routineState || (moduleState.routineState = {});
    var currentServer = null;
    var lastInteractBarkTick = {};

    function log(msg) {
        console.info('[cchat-reimu-routine] ' + msg);
    }

    function getServer() {
        if (currentServer) return currentServer;
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function isReimu(entity) {
        if (!entity || !entity.isLiving()) return false;
        try {
            var runtime = global.cchatDirectorRuntime;
            return String(entity.type) === REIMU_ENTITY_ID && !!runtime
                && typeof runtime.hasCchatIdentity === 'function' && runtime.hasCchatIdentity(String(entity.uuid)) === true;
        } catch (e) {
            return false;
        }
    }

    function hasNearbyPlayer(entity, radius) {
        if (!entity || !entity.level) return false;
        var r = radius || 24.0;
        var rSq = r * r;
        try {
            var players = entity.level.players || [];
            for (var p of players) {
                if (entity.distanceToSqr(p) <= rSq) return true;
            }
        } catch (e) {}
        return false;
    }

    function broadcastSay(entity, message, label, force, speech) {
        if (!entity || !message) return;
        speech = Object.assign({ mode: 'BARK' }, speech || {});
        if (typeof global.reimuSay === 'function') {
            return global.reimuSay(entity, message, null, Object.assign({ label: label || '日常', force: !!force }, speech));
        }
        var entityId = String(entity.uuid);
        if (!force && typeof global !== 'undefined') {
            if (global.isNpcBusySafe && global.isNpcBusySafe(entityId)) return;
            if (global.isNpcSpeakingSafe && global.isNpcSpeakingSafe(entityId)) return;
        }
        // The shared wrapper validates the public API options and applies the
        // nearby/mid-range LOD. It also records OperationResult failures.
        try {
            if (typeof global !== 'undefined' && global.publishCchatFixedSpeech) {
                return global.publishCchatFixedSpeech(entity, message, label || '日常', 24.0, 96.0, 'DROP_IF_BUSY', Object.assign({ typewriter: true, typewriterSpeedMs: 40 }, speech));
            }
        } catch (error) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_DAILY_PRESENTATION', '日常喊话包装器异常 npc=' + String(entity.uuid), error);
            }
        }
        // Routine barks must not fall back to vanilla system messages when the bubble API is unavailable.
        return false;
    }

    function notifyActivity(entity, summary, eventKey) {
        try {
            if (typeof global !== 'undefined' && global.reimuActivity
                    && typeof global.reimuActivity.record === 'function') {
                global.reimuActivity.record(entity, summary, eventKey, 180000);
            }
        } catch (error) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_DAILY_REACTION', '活动反应提交异常 event=' + eventKey, error);
            }
        }
    }

    function playSound(entity, soundId, pitch) {
        try {
            if (entity && entity.level && typeof entity.level.playSound === 'function') {
                entity.level.playSound(null, entity.x, entity.y, entity.z, soundId, 'players', 1.0, pitch || 1.0);
                return true;
            }
        } catch (e) {}
        return false;
    }

    var YsmPresentation = null;
    try { YsmPresentation = Java.loadClass('rip.ysm.api.entity.EntityPresentationAPI'); } catch (missing) {}
    function applyYsmPreset(entity, presetId) {
        try {
            if (!YsmPresentation || !YsmPresentation.supports(entity)) return false;
            YsmPresentation.applyPreset(entity, presetId);
            return true;
        } catch (error) { log('applyYsmPreset failed: ' + error); }
        return false;
    }
    function stopYsmPreset(entity) {
        try { if (YsmPresentation && YsmPresentation.supports(entity)) YsmPresentation.stop(entity); }
        catch (error) { log('stopYsmPreset failed: ' + error); }
    }

    function sitDown(entity) {
        if (!entity) return false;
        try {
            if (entity.isPassenger()) return true;
        } catch (e) {}

        try {
            var seat = global.creatureChatSeat || global.cchatSeatBridge;
            if (seat) {
                // Navigation/recovery already selected the rest location.
                // Seating must not search again and move to another piece of
                // furniture (possibly on a different floor).
                if (typeof seat.sitOnGround === 'function' && seat.sitOnGround(entity)) {
                    return true;
                }
            }
        } catch (e) {
            log('sitDown via seat bridge failed: ' + e);
        }

        // 实体就地就座兜底（创建隐形坐垫 ArmorStand）
        try {
            if (entity.block) {
                var stand = entity.block.createEntity('minecraft:armor_stand');
                if (stand) {
                    // 原版 Entity.positionRider(): 乘客脚底 Y = 座鞍 Y + 盔甲架骑乘偏移(bbHeight 1.975 * 0.75 = 1.48125)
                    // （灵梦为 PathfinderMob，getMyRidingOffset() 取默认 0）。
                    // 座鞍下沉一个骑乘偏移，骑乘后脚底正好回到 entity.y 的地面高度，不再埋进地板方块。
                    stand.setPos(entity.x, entity.y - 1.6, entity.z);
                    stand.setInvisible(true);
                    stand.setNoGravity(true);
                    stand.setInvulnerable(true);
                    // 不使用 Small: true（Small 偏移仅 0.740625，会把乘客抬得过高/座鞍过浅导致碰撞推挤脱离）
                    // 使用标准尺寸（Small: false），骑乘偏移 1.48125 与 -1.48125 挪移刚好抵消，脚底与地面齐平
                    try {
                        if (typeof stand.setSmall === 'function') stand.setSmall(false);
                        else if (typeof stand.m_7169_ === 'function') stand.m_7169_(false);
                    } catch (e2) {}
                    try {
                        if (stand.nbt) {
                            stand.nbt.putBoolean('Small', false);
                            stand.nbt.putBoolean('Invisible', true);
                            stand.nbt.putBoolean('NoGravity', true);
                            stand.nbt.putBoolean('Invulnerable', true);
                        } else if (stand.mergeNbt) {
                            stand.mergeNbt('{Small:0b,Invisible:1b,NoGravity:1b,Invulnerable:1b}');
                        }
                    } catch (eNbt) {}
                    stand.tags.add('cchat_seat');
                    stand.tags.add('cchat_routine_seat');
                    stand.spawn();
                    entity.startRiding(stand, true);
                    try {
                        var w = entity.level || entity.world;
                        var t = w ? (typeof w.getGameTime === 'function' ? w.getGameTime() : (typeof w.getTime === 'function' ? w.getTime() : 0)) : 0;
                        entity.persistentData.putLong('cchat_seat_mount_time', t);
                    } catch (pe) {}
                    return true;
                }
            }
        } catch (e2) {
            log('sitDown fallback failed: ' + e2);
        }
        return false;
    }

    function ensureState(id, dayKey) {
        var s = routineState[id];
        if (!s) {
            s = { phase: 'idle', lastDay: dayKey || 0, choreDoneDay: -1, restDoneDay: -1 };
            var receipts = global.cchatSourceCompletions, rt = global.cchatDirectorRuntime;
            if (receipts && rt && typeof rt.worldId === 'function' && receipts.world_id === rt.worldId()) {
                var completed = receipts.days[id] || {};
                if (completed.source_daily_chore !== undefined) s.choreDoneDay = completed.source_daily_chore;
                if (completed.source_daily_rest !== undefined) s.restDoneDay = completed.source_daily_rest;
            }
            routineState[id] = s;
        }
        return s;
    }

    function standUp(entity) {
        if (!entity) return false;
        var bridgeResult = null;
        try {
            var seat = global.creatureChatSeat || global.cchatSeatBridge;
            if (seat && typeof seat.standUp === 'function') {
                bridgeResult = seat.standUp(entity);
                // The bridge result is advisory; the passenger relation is the
                // authoritative postcondition used by the routine cleanup.
                if (!entity.isPassenger()) return bridgeResult !== false;
            }
        } catch (e) {
            log('standUp via seat bridge failed: ' + e);
        }
        try {
            if (entity.isPassenger()) {
                var vehicle = entity.getVehicle ? entity.getVehicle() : entity.vehicle;
                entity.stopRiding();
                if (vehicle && vehicle.tags && vehicle.tags.contains('cchat_seat')) {
                    vehicle.discard();
                }
                return true;
            }
        } catch (e2) {}
        try { return !entity.isPassenger(); } catch (ignored) { return bridgeResult === true; }
    }

    function getStoredLocation(id, name) {
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.getLocation) {
                var loc = CreatureChatEvents.getLocation(id, name);
                if (loc && loc.length >= 3) return { x: loc[0], y: loc[1], z: loc[2] };
            }
        } catch (e) {}
        return null;
    }

    function isShrineMode(entity) {
        if (!isReimu(entity)) return false;
        try {
            return typeof global === 'undefined' || !global.reimuMode
                || typeof global.reimuMode.isShrineMode !== 'function'
                || !!global.reimuMode.isShrineMode(entity);
        } catch (ignored) {
            return true;
        }
    }

    function getTargetLocation(id, preferredName) {
        return getStoredLocation(id, preferredName) || getStoredLocation(id, HOME_LOCATION_NAME);
    }

    function centerBlockLocation(location) {
        if (!location) return null;
        return {
            x: Math.floor(Number(location.x)) + 0.5,
            y: Number(location.y),
            z: Math.floor(Number(location.z)) + 0.5
        };
    }

    function hasNearbyDonationBox(entity, location, radius) {
        if (!entity || !entity.level || !location) return false;
        try {
            var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
            var baseX = Math.floor(Number(location.x));
            var baseY = Math.floor(Number(location.y));
            var baseZ = Math.floor(Number(location.z));
            var r = Math.max(1, Math.floor(radius || 1));
            for (var dx = -r; dx <= r; dx++) {
                for (var dy = -r; dy <= r; dy++) {
                    for (var dz = -r; dz <= r; dz++) {
                        var block = entity.level.getBlock(new BlockPos(baseX + dx, baseY + dy, baseZ + dz));
                        if (block && String(block.id || '').indexOf('donation_box') !== -1) return true;
                    }
                }
            }
        } catch (ignored) {}
        return false;
    }

    function getDonationTarget(entity, id) {
        var donation = getStoredLocation(id, DONATION_LOCATION_NAME);
        // The location scanner may need one tick to migrate an old box-center
        // record.  Never send the mob toward that stale point in the meantime.
        if (donation && hasNearbyDonationBox(entity, donation)) return null;
        return donation ? centerBlockLocation(donation) : null;
    }

    function maintainNavigation(entity, target, speed) {
        if (!entity || !target || !entity.navigation) return false;
        try {
            return !!entity.navigation.moveTo(target.x, target.y, target.z, speed);
        } catch (error) {
            log('navigation refresh failed: ' + error);
            return false;
        }
    }

    function isExternallyOccupied(entity, state) {
        var id = String(entity.uuid);
        if (global.cchatStoryTaskLeases && global.cchatStoryTaskLeases[id]) return true;
        try {
            if (typeof entity.getTarget === 'function') {
                var enemy = entity.getTarget();
                if (enemy && enemy.isAlive()) return true;
            }
            if (entity.tags && (
                (entity.tags.contains('cchat_waiting') && (!state || state.phase !== 'resting')) ||
                entity.tags.contains('cchat_reimu_cooking') || entity.tags.contains('cchat_seating_nav') ||
                entity.tags.contains('cchat_reimu_adventure')
            )) return true;
            if (entity.persistentData && String(entity.persistentData.getString('cchat_reimu_outer_mode')) === 'ADVENTURE') return true;
            if (global.reimuFeedQuest && typeof global.reimuFeedQuest.isBusy === 'function' && global.reimuFeedQuest.isBusy(id)) return true;
            // Engine ownership is checked by admission.
            if (typeof CreatureChatEvents !== 'undefined') {
                if (typeof CreatureChatEvents.isNavigating === 'function' && CreatureChatEvents.isNavigating(id)) return true;
                if (typeof CreatureChatEvents.isScriptedConversationBusy === 'function' && CreatureChatEvents.isScriptedConversationBusy(id)) return true;
            }
            if (global.cchatHybridTalk && (typeof global.cchatHybridTalk.isBusy !== 'function' || global.cchatHybridTalk.isBusy(id))) return true;
            return false;
        } catch (ignored) {
            return true;
        }
    }

    function setRoutineMovementLock(entity, state, locked) {
        if (!entity || !entity.goalSelector || !state) return;
        if (!!state.routineMovementLocked === !!locked) return;
        try {
            var GoalFlag = Java.loadClass('net.minecraft.world.entity.ai.goal.Goal$Flag');
            var flag = GoalFlag.MOVE;
            var selector = entity.goalSelector;
            if (locked) {
                if (typeof selector.disableControlFlag === 'function') selector.disableControlFlag(flag);
                else if (typeof selector.disableControl === 'function') selector.disableControl(flag);
                else if (typeof selector.m_25355_ === 'function') selector.m_25355_(flag);
                else return;
            } else {
                if (typeof selector.enableControlFlag === 'function') selector.enableControlFlag(flag);
                else if (typeof selector.enableControl === 'function') selector.enableControl(flag);
                else if (typeof selector.m_25374_ === 'function') selector.m_25374_(flag);
                else return;
            }
            state.routineMovementLocked = !!locked;
            ensureState(String(entity.uuid)).routineMovementLocked = !!locked;
            log('Reimu ' + String(entity.uuid) + (locked
                ? ' temporarily disabled MOVE goals for routine navigation'
                : ' released routine MOVE control'));
        } catch (error) {
            log('MOVE goal lock failed: ' + error);
        }
    }

    function restoreRoutineMovementControl(entity) {
        if (!entity || !entity.goalSelector) return;
        try {
            var GoalFlag = Java.loadClass('net.minecraft.world.entity.ai.goal.Goal$Flag');
            var selector = entity.goalSelector;
            if (typeof selector.enableControlFlag === 'function') selector.enableControlFlag(GoalFlag.MOVE);
            else if (typeof selector.enableControl === 'function') selector.enableControl(GoalFlag.MOVE);
            else if (typeof selector.m_25374_ === 'function') selector.m_25374_(GoalFlag.MOVE);
        } catch (ignored) {}
    }

    function randomPick(arr, varName) {
        if (varName && typeof global !== 'undefined' && global.getReimuRoutineBarks) {
            arr = global.getReimuRoutineBarks(varName, arr);
        }
        if (!arr || arr.length === 0) return '';
        return arr[Math.floor(Math.random() * arr.length)];
    }

    function checkStuck(state, currentTick, entity) {
        if (!state.stuckCheckTick) {
            state.stuckCheckTick = currentTick;
            state.lastCheckX = entity.x;
            state.lastCheckZ = entity.z;
            state.stuckCount = 0;
            return false;
        }
        if (currentTick - state.stuckCheckTick >= 40) {
            var dx = entity.x - state.lastCheckX;
            var dz = entity.z - state.lastCheckZ;
            var distSq = dx * dx + dz * dz;
            state.lastCheckX = entity.x;
            state.lastCheckZ = entity.z;
            state.stuckCheckTick = currentTick;
            if (distSq < 0.04) {
                state.stuckCount = (state.stuckCount || 0) + 1;
                if (state.stuckCount >= 3) {
                    return true;
                }
            } else {
                state.stuckCount = 0;
            }
        }
        return false;
    }

    var aiConfiguredUuids = {};

    function configureReimuPathfindingAndGoals(entity) {
        if (!entity) return;
        var id = String(entity.uuid);
        if (aiConfiguredUuids[id]) return;

        // 1. 恢复 GoalSelector 锁
        restoreRoutineMovementControl(entity);

        // 2. 寻路权重偏好配置：阻断活板门窗户，允许木门通行
        try {
            var BlockPathTypes = Java.loadClass('net.minecraft.world.level.pathfinder.BlockPathTypes');
            if (BlockPathTypes) {
                // 活板门视作实体阻挡避开，防止误走窗户或卡在窗台
                entity.setPathfindingMalus(BlockPathTypes.TRAPDOOR, -1.0);
                // 门畅通允许通行
                entity.setPathfindingMalus(BlockPathTypes.DOOR_OPEN, 0.0);
                entity.setPathfindingMalus(BlockPathTypes.DOOR_WOOD_CLOSED, 0.0);
                entity.setPathfindingMalus(BlockPathTypes.WALKABLE_DOOR, 0.0);
            }
        } catch (e) {}

        if (entity.navigation) {
            try {
                entity.navigation.setCanOpenDoors(true);
            } catch (e) {}
            try {
                if (entity.navigation.nodeEvaluator) {
                    entity.navigation.nodeEvaluator.setCanOpenDoors(true);
                }
            } catch (e) {}
        }

        aiConfiguredUuids[id] = true;
        log('Reimu ' + id + ' AI pathfinding configured (doors enabled, trapdoors blocked)');
    }

    function tryOpenFrontDoor(entity) {
        if (!entity || !entity.level) return;
        var yawRad = -getEntityYaw(entity) * (PI / 180.0);
        var frontX = Math.floor(entity.x + Math.sin(yawRad) * 1.2);
        var frontY = Math.floor(entity.y);
        var frontZ = Math.floor(entity.z + Math.cos(yawRad) * 1.2);
        try {
            var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
            for (var dy = 0; dy <= 1; dy++) {
                var pos = new BlockPos(frontX, frontY + dy, frontZ);
                var block = entity.level.getBlock(pos);
                var bId = block ? String(block.id || '') : '';
                if (bId.indexOf('door') !== -1 && bId.indexOf('trapdoor') === -1) {
                    var state = entity.level.getBlockState(pos);
                    var BlockStateProperties = Java.loadClass('net.minecraft.world.level.block.state.properties.BlockStateProperties');
                    if (state.hasProperty(BlockStateProperties.OPEN) && !state.getValue(BlockStateProperties.OPEN)) {
                        entity.level.setBlock(pos, state.setValue(BlockStateProperties.OPEN, true), 3);
                        var SoundEvents = Java.loadClass('net.minecraft.sounds.SoundEvents');
                        if (SoundEvents && SoundEvents.WOODEN_DOOR_OPEN) {
                            entity.playSound(SoundEvents.WOODEN_DOOR_OPEN, 1.0, 1.0);
                        }
                    }
                }
            }
        } catch (e) {}
    }

    function strollStandIsClear(level, BlockPos, x, y, z) {
        var posBelow = new BlockPos(x, y - 1, z);
        var posFeet = new BlockPos(x, y, z);
        var posHead = new BlockPos(x, y + 1, z);
        if (level.hasChunkAt && !level.hasChunkAt(posFeet)) return false;
        var bBelow = level.getBlock(posBelow), bFeet = level.getBlock(posFeet), bHead = level.getBlock(posHead);
        var idBelow = bBelow ? String(bBelow.id || '') : '';
        var idFeet = bFeet ? String(bFeet.id || '') : '';
        var idHead = bHead ? String(bHead.id || '') : '';
        if (!idBelow || idBelow === 'minecraft:air' || idBelow.indexOf('water') !== -1 || idBelow.indexOf('lava') !== -1) return false;
        if (idBelow.indexOf('trapdoor') !== -1 || idBelow.indexOf('fence') !== -1 || idBelow.indexOf('wall') !== -1) return false;
        if (idFeet.indexOf('trapdoor') !== -1 || idHead.indexOf('trapdoor') !== -1) return false;
        // BlockContainerJS has no isSolid method in installed KubeJS. Use the
        // Minecraft collision/fluid shapes for support and body clearance.
        var below = level.getBlockState(posBelow), feet = level.getBlockState(posFeet), head = level.getBlockState(posHead);
        return !below.getCollisionShape(level, posBelow).isEmpty()
            && feet.getCollisionShape(level, posFeet).isEmpty() && head.getCollisionShape(level, posHead).isEmpty()
            && feet.getFluidState().isEmpty() && head.getFluidState().isEmpty();
    }

    function findSmartStrollTarget(entity, id, floorY, shrineX, shrineZ) {
        var level = entity.level;
        if (!level) throw new Error('STROLL_LEVEL_UNAVAILABLE');
        var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
        // Sampling around an actor outside the shrine cannot reach the allowed
        // disk. Return to the existing registered anchor before strolling.
        if (Math.hypot(entity.x - shrineX, entity.z - shrineZ) > 24.0) {
            var homeX = Math.floor(shrineX), homeZ = Math.floor(shrineZ);
            return strollStandIsClear(level, BlockPos, homeX, floorY, homeZ)
                ? { x: homeX + 0.5, y: floorY, z: homeZ + 0.5 } : null;
        }

        for (var attempt = 0; attempt < 12; attempt++) {
            var angle = Math.random() * 2 * PI;
            var dist = 5.0 + Math.random() * 11.0;
            var candX = Math.floor(entity.x + Math.cos(angle) * dist);
            var candZ = Math.floor(entity.z + Math.sin(angle) * dist);

            // 限制在神社中心 24 格范围内，避免走丢
            var dFromCenter = Math.hypot(candX - shrineX, candZ - shrineZ);
            if (dFromCenter > 24.0) continue;

            // 严格限制在神社地面高度 +-2 格内进行判定
            for (var candY = floorY + 2; candY >= floorY - 2; candY--) {
                if (!strollStandIsClear(level, BlockPos, candX, candY, candZ)) continue;
                var bBelow = level.getBlock(new BlockPos(candX, candY - 1, candZ));
                var idBelow = String(bBelow.id || '');

                // 避免房顶边缘的高台阶与楼梯。
                if (candY > floorY + 1 && (idBelow.indexOf('stairs') !== -1 || idBelow.indexOf('slab') !== -1)) continue;

                return { x: candX + 0.5, y: candY, z: candZ + 0.5 };
            }
        }
        return null;
    }

    function getEntityYaw(entity) {
        if (!entity) return 0;
        try {
            if (typeof entity.getYRot === 'function') return Number(entity.getYRot());
            if (typeof entity.getYaw === 'function') return Number(entity.getYaw());
            if (typeof entity.yRot !== 'undefined') return Number(entity.yRot);
        } catch (e) {}
        return 0;
    }

    function setEntityYaw(entity, yaw) {
        if (!entity) return;
        try {
            if (typeof entity.setYRot === 'function') entity.setYRot(yaw);
            if (typeof entity.setYHeadRot === 'function') entity.setYHeadRot(yaw);
            entity.yRot = yaw;
        } catch (e) {}
    }


    function activeRun(entity) {
        var rt = global.cchatDirectorRuntime;
        if (!rt) return null;
        return rt.list().find(function (r) { return r.actor_uuid === String(entity.uuid) && (r.status === 'running' || r.status === 'paused') && r.source_migration && /^source_daily_/.test(r.source_migration.id); }) || null;
    }
    function anchor(entity) {
        var id = String(entity.uuid);
        return getTargetLocation(id, DONATION_LOCATION_NAME) || getTargetLocation(id, BEDROOM_LOCATION_NAME)
            || getTargetLocation(id, '博丽神社/餐桌') || getTargetLocation(id, '博丽神社/厨房') || getTargetLocation(id, HOME_LOCATION_NAME);
    }
    function clock(entity) { return Number(entity.level.dayTime()); }
    function complete(entity, sourceId) {
        var rt = global.cchatDirectorRuntime, world = rt.worldId(), day = Math.floor(clock(entity) / 24000), id = String(entity.uuid);
        if (!global.cchatSourceCompletions || global.cchatSourceCompletions.world_id !== world) global.cchatSourceCompletions = { world_id: world, days: {} };
        var days = global.cchatSourceCompletions.days;
        days[id] = days[id] || {}; days[id][sourceId] = day;
        var s = ensureState(id);
        if (sourceId === 'source_daily_chore') s.choreDoneDay = day;
        if (sourceId === 'source_daily_rest') s.restDoneDay = day;
    }
    var adapter = {
        supports: isReimu,
        location: function (entity, name, fallback) {
            var point = name === DONATION_LOCATION_NAME ? getDonationTarget(entity, String(entity.uuid))
                : getStoredLocation(String(entity.uuid), name) || (fallback ? getStoredLocation(String(entity.uuid), fallback) : null);
            if (!point) return null;
            var location = { x: Number(point.x), y: Number(point.y), z: Number(point.z), dimension: String(entity.level.dimension) };
            if (name === BEDROOM_LOCATION_NAME) {
                // Stored furniture locations identify the block, not its top.
                // Resolve that same block's real surface for navigation and
                // teleport recovery; never change the registered location.
                var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
                var pos = new BlockPos(Math.floor(location.x), Math.floor(location.y), Math.floor(location.z));
                var shape = entity.level.getBlockState(pos).getCollisionShape(entity.level, pos);
                if (!shape.isEmpty()) {
                    var surfaceY = Math.floor(location.y) + Number(shape.bounds().maxY);
                    if (!isFinite(surfaceY)) throw new Error('REST_SURFACE_INVALID');
                    if (surfaceY > location.y) {
                        location.x = Math.floor(location.x) + 0.5;
                        location.y = surfaceY;
                        location.z = Math.floor(location.z) + 0.5;
                    }
                }
            }
            return location;
        },
        say: broadcastSay, fixed_speech_version: 1,
        queueSay: function(owner,entity,text,speech) {
            if(!global.publishCchatFixedSpeech||!global.publishCchatFixedSpeech.queue)throw new Error('SPEECH_LIFECYCLE_API_UNAVAILABLE');
            return global.publishCchatFixedSpeech.queue(owner,entity,text,'日常',24.0,96.0,Object.assign({mode:'BARK'},speech||{}));
        },
        sound: function (entity, id, pitch) { if (!playSound(entity, id, pitch)) throw new Error('SOUND_REJECTED'); },
        activity: function (entity, summary, key) { notifyActivity(entity, summary, key); },
        presentation: function (entity, a) {
            var receipt = { routineMovementLocked: false, seated: false };
            try {
                if (a.lock_movement) { setRoutineMovementLock(entity, receipt, true); if (!receipt.routineMovementLocked) throw new Error('MOVE_LOCK_REJECTED'); }
                if (a.posture === 'sit' && !entity.isPassenger()) { sitDown(entity); receipt.seated = entity.isPassenger(); }
                if (a.posture === 'stand' && entity.isPassenger() && (!standUp(entity) || entity.isPassenger())) throw new Error('STAND_REJECTED');
                return receipt;
            } catch (error) { adapter.releasePresentation(entity, receipt); throw error; }
        },
        maintainPresentation: function (entity, a, receipt, tick) {
            if (a.retry_sit_ticks && !entity.isPassenger() && !isExternallyOccupied(entity, { phase: 'resting' }) && (receipt.lastSitTick == null || tick - receipt.lastSitTick >= a.retry_sit_ticks)) {
                receipt.lastSitTick = tick; sitDown(entity); receipt.seated = entity.isPassenger();
            }
            if (a.yaw_interval_ticks && tick % a.yaw_interval_ticks === 0 && receipt.lastYawTick !== tick) {
                receipt.lastYawTick = tick; setEntityYaw(entity, (getEntityYaw(entity) + a.yaw_step) % 360);
            }
        },
        releasePresentation: function (entity, receipt) {
            var errors = [];
            if (receipt.seated && entity.isPassenger() && (!standUp(entity) || entity.isPassenger())) errors.push('STAND_REJECTED');
            if (receipt.routineMovementLocked) { setRoutineMovementLock(entity, receipt, false); if (receipt.routineMovementLocked) errors.push('MOVE_RELEASE_REJECTED'); }
            if (errors.length) throw new Error(errors.join(';'));
        },
        start: function (entity, a, context) {
            if (!isReimu(entity) && a.operation !== 'release_native') throw new Error('CCHAT_IDENTITY_REQUIRED');
            var tick = context.tick, state = { started: tick, routineMovementLocked: false, operation: a.operation };
            if (a.operation === 'navigate') {
                state.target = context.locations[a.location_id];
                if (!state.target) throw new Error('LOCATION_UNAVAILABLE');
                configureReimuPathfindingAndGoals(entity);
                if (a.lock_movement) { setRoutineMovementLock(entity, state, true); if (!state.routineMovementLocked) throw new Error('MOVE_LOCK_REJECTED'); }
                // Arrival takes precedence over a rejected refresh, as in the source.
                state.accepted = maintainNavigation(entity, state.target, a.speed);
            } else if (a.operation === 'teleport_location') {
                var destination = context.locations[a.location_id];
                if (!destination) throw new Error('LOCATION_UNAVAILABLE');
                if (destination.dimension && String(destination.dimension) !== String(entity.level.dimension)) throw new Error('LOCATION_DIMENSION_MISMATCH');
                state.target = centerBlockLocation(destination);
                if (!isFinite(state.target.x) || !isFinite(state.target.y) || !isFinite(state.target.z)) throw new Error('LOCATION_INVALID');
                if (entity.isPassenger() && (!standUp(entity) || entity.isPassenger())) throw new Error('STAND_REJECTED');
                if (entity.navigation) entity.navigation.stop();
                if (typeof entity.teleportTo === 'function') entity.teleportTo(state.target.x, state.target.y, state.target.z);
                else if (typeof entity.setPos === 'function') entity.setPos(state.target.x, state.target.y, state.target.z);
                else throw new Error('TELEPORT_UNAVAILABLE');
                var tx = Number(entity.x) - state.target.x, ty = Number(entity.y) - state.target.y, tz = Number(entity.z) - state.target.z;
                state.teleported = tx * tx + ty * ty + tz * tz <= 1e-6;
            } else if (a.operation === 'resolve_stroll' || a.operation === 'resolve_roof') {
                var point = anchor(entity), floorY = point ? Math.round(point.y) : Math.round(entity.y), x = point ? point.x : entity.x, z = point ? point.z : entity.z;
                var roof = entity.y > floorY + 3.2;
                state.location = a.operation === 'resolve_roof' ? (roof ? { x: x, y: floorY, z: z } : null) : findSmartStrollTarget(entity, String(entity.uuid), floorY, x, z);
                if (state.location) state.location.dimension = String(entity.level.dimension);
                state.roof = roof;
            } else if (a.operation === 'complete_day') complete(entity, a.source_id);
            else if (a.operation === 'release_native') {
                standUp(entity);
                if (entity.isPassenger()) throw new Error('STAND_REJECTED');
                stopYsmPreset(entity); restoreRoutineMovementControl(entity);
                if (entity.navigation) entity.navigation.stop();
                if (entity.tags) { entity.tags.remove('cchat_waiting'); entity.tags.remove('cchat_reimu_resting'); }
            } else if (a.operation === 'idle_look') {
                state.duration = a.duration_ticks + (a.random_ticks ? Math.floor(Math.random() * a.random_ticks) : 0);
            } else throw new Error('UNKNOWN_DAILY_OPERATION:' + a.operation);
            return state;
        },
        poll: function (entity, a, state, context) {
            if (!isReimu(entity)) return { done: true, success: false, reason: 'CCHAT_IDENTITY_REQUIRED' };
            var tick = context.tick;
            if (a.operation === 'resolve_stroll' || a.operation === 'resolve_roof') return { done: true, success: !!state.location, location: state.location, location_id: a.location_id,
                reason: state.location ? 'LOCATION_RESOLVED' : a.operation === 'resolve_roof' ? 'NOT_ON_ROOF' : 'NO_SAFE_STROLL_TARGET' };
            if (a.operation === 'idle_look') {
                if (tick % 60 === 0 && state.lastLookTick !== tick) {
                    state.lastLookTick = tick;
                    if (Math.random() < 0.3) setEntityYaw(entity, (getEntityYaw(entity) + (Math.random() * 60 - 30)) % 360);
                }
                return { done: tick - state.started >= state.duration, success: true };
            }
            if (a.operation === 'teleport_location') return { done: true, success: state.teleported === true,
                reason: state.teleported ? 'TELEPORTED_TO_LOCATION' : 'TELEPORT_NOT_ARRIVED' };
            if (a.operation !== 'navigate') return { done: true, success: true };
            if (state.lastPoll != null && tick - state.lastPoll < 20) return { done: false };
            state.lastPoll = tick;
            if (a.open_doors) tryOpenFrontDoor(entity);
            if (a.refresh_path !== false) state.accepted = maintainNavigation(entity, state.target, a.speed);
            var dx = entity.x - state.target.x, dz = entity.z - state.target.z;
            var arrived = dx * dx + dz * dz <= a.radius_sq && (a.max_vertical_distance == null || Math.abs(entity.y - state.target.y) <= a.max_vertical_distance);
            var stuck = checkStuck(state, tick, entity);
            return { done: arrived || !state.accepted || tick - state.started >= a.timeout_ticks || stuck, success: arrived,
                reason: arrived ? 'ARRIVED' : !state.accepted ? 'PATH_REJECTED' : stuck ? 'STUCK' : 'TIMEOUT' };
        },
        cleanup: function (entity, a, state) {
            if (a.operation !== 'navigate') return;
            if (entity.navigation) entity.navigation.stop();
            setRoutineMovementLock(entity, state, false);
            if (state.routineMovementLocked) throw new Error('MOVE_RELEASE_REJECTED');
        },
        available: function (entity) { return isShrineMode(entity) && !isExternallyOccupied(entity, { phase: entity.tags && entity.tags.contains('cchat_reimu_resting') ? 'resting' : 'idle' }); }
    };
    function cancelDaily(entity, reason) {
        var run = activeRun(entity);
        if (run) global.cchatDirectorRuntime.cancel(run.id, reason);
    }
    function status(entity) {
        var run = activeRun(entity), state = ensureState(String(entity.uuid)), phase = 'idle';
        if (run) {
            var stage = String(run.stage_key).split(':').pop();
            if (run.source_migration.id === 'source_daily_chore') phase = stage === 'SWEEP' ? 'sweeping' : 'traveling_chore';
            if (run.source_migration.id === 'source_daily_rest') phase = stage === 'REST' ? 'resting' : 'traveling_rest';
            if (run.source_migration.id === 'source_daily_stroll') phase = ['MOVE', 'DESCEND'].indexOf(stage) >= 0 ? 'strolling' : 'idle';
        }
        return { phase: phase, movementLocked: !!state.routineMovementLocked, choreDoneDay: state.choreDoneDay,
            restDoneDay: state.restDoneDay, target: run && run.locations ? run.locations.Destination || null : null,
            strollTarget: phase === 'strolling' && run.locations ? run.locations.Destination || null : null };
    }
    function trigger(entity, server, sourceId) {
        if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，神社日常暂时停用。' };
        var rest = sourceId === 'source_daily_rest';
        var destination = rest ? getTargetLocation(String(entity.uuid), BEDROOM_LOCATION_NAME) : getDonationTarget(entity, String(entity.uuid));
        if (!destination) return { success: false, message: rest ? '未找到卧室位置！' : '未找到赛钱箱位置！' };
        var controller = global.cchatReimuEngine;
        if (!controller || typeof controller.start !== 'function') return { success: false, message: '日常动作图尚未加载。' };
        cancelDaily(entity, 'MANUAL_RESTART');
        standUp(entity); stopYsmPreset(entity);
        if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') global.reimuFeed.stop(entity);
        if (entity.tags) entity.tags.remove('cchat_waiting');
        try {
            var result = controller.start(sourceId, entity, { manual: true, server: server, entry: rest ? 'LOCATION' : 'MANUAL_LOCATION' });
            if (!result || result.success === false) return result || { success: false, message: '日常动作图未受理。' };
            return { success: true, run_id: typeof result === 'string' ? result : result.runId, message: rest ? '已强制触发灵梦就寝休息！' : '已强制触发灵梦打扫日常！' };
        } catch (error) { return { success: false, message: String(error.message || error) }; }
    }
    var routine = {
        getRestWindow: function () {
            var controller = global.cchatReimuEngine, graph = controller && controller.graph && controller.graph('source_daily_rest');
            return graph && graph.schedule ? { start_tick: graph.schedule.start_tick, end_tick: graph.schedule.end_tick } : { start_tick: REST_START, end_tick: REST_END };
        },
        triggerSweep: function (entity, server) { return trigger(entity, server, 'source_daily_chore'); },
        triggerRest: function (entity, server) { return trigger(entity, server, 'source_daily_rest'); },
        resumeRestAfterDirector: function (entity, server) {
            try {
                if (!isReimu(entity) || !entity.isAlive() || !entity.level || !server || !isFinite(Number(server.tickCount))) return { success: false, message: '实体或存档不可用，暂不恢复就寝。' };
                var time = clock(entity), window = global.reimuRoutine.getRestWindow();
                if (!isFinite(time)) return { success: false, message: '无法确认游戏时间，暂不恢复就寝。' };
                time = ((time % 24000) + 24000) % 24000;
                if (time < window.start_tick || time >= window.end_tick) return { success: true, message: '当前非就寝时段，已交回日常作息。' };
                if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，神社日常暂时停用。' };
                if (typeof CreatureChatEvents === 'undefined' || typeof CreatureChatEvents.isNavigating !== 'function' || typeof CreatureChatEvents.isScriptedConversationBusy !== 'function') return { success: false, message: '无法确认外部任务占用，暂不恢复就寝。' };
                var state = status(entity);
                if (['traveling_rest', 'resting'].indexOf(state.phase) >= 0) return { success: true, message: '日常就寝已在运行，继续当前休息流程。' };
                if (isExternallyOccupied(entity, state) || (global.cchatDirectorRuntime && global.cchatDirectorRuntime.owns(String(entity.uuid)))) return { success: false, message: '灵梦正被其他行为占用，暂不恢复就寝。' };
            } catch (error) { return { success: false, message: '无法确认当前作息状态，暂不恢复就寝。' }; }
            return global.reimuRoutine.triggerRest(entity, server);
        },
        recoverOrphanedRest: function (entity, server) {
            try {
                if (!isReimu(entity) || !entity.isAlive() || !entity.level || !server || !isFinite(Number(server.tickCount))) return { success: false, recovered: false, message: '实体或存档不可用，暂不恢复孤立就寝。' };
                if (!entity.tags || !entity.tags.contains('cchat_reimu_resting')) return { success: true, recovered: false };
                if (activeRun(entity)) return { success: true, recovered: false, active: true };
                var time = ((clock(entity) % 24000) + 24000) % 24000, window = global.reimuRoutine.getRestWindow();
                if (!isShrineMode(entity)) return { success: false, recovered: false, message: '灵梦正在外出冒险，暂不清理就寝状态。' };
                if (typeof CreatureChatEvents === 'undefined' || typeof CreatureChatEvents.isNavigating !== 'function' || typeof CreatureChatEvents.isScriptedConversationBusy !== 'function') return { success: false, recovered: false, message: '无法确认外部任务占用，暂不清理就寝状态。' };
                // Treat the two legacy sleep tags as the candidate being
                // recovered; all other occupancy signals remain authoritative.
                var state = { phase: 'resting' };
                if ((entity.tags && entity.tags.contains('cchat_director_occupied')) || isExternallyOccupied(entity, state) || (global.cchatDirectorRuntime && global.cchatDirectorRuntime.owns(String(entity.uuid)))) return { success: false, recovered: false, message: '灵梦正被其他行为占用，暂不清理就寝状态。' };
                adapter.start(entity, { operation: 'release_native' }, { tick: Number(server.tickCount) });
                if (entity.isPassenger()) return { success: false, recovered: false, message: '就寝座位未能解除。' };
                if (time >= window.start_tick && time < window.end_tick) return global.reimuRoutine.triggerRest(entity, server);
                return { success: true, recovered: true };
            } catch (error) {
                return { success: false, recovered: false, message: '孤立就寝清理失败：' + String(error.message || error) };
            }
        },
        triggerStroll: function (entity, server) {
            if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，不会离开玩家自行闲逛。' };
            cancelDaily(entity, 'RETURN_NATIVE');
            if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') global.reimuFeed.stop(entity);
            adapter.start(entity, { operation: 'release_native' }, { tick: Number(server.tickCount) });
            ensureState(String(entity.uuid)).nextStrollTick = Number(server.tickCount) + 600;
            return { success: true, message: '已结束脚本日常动作，并将闲逛控制交回灵梦原生 AI。' };
        },
        getStatus: status,
        getAllStates: function () {
            var states = {};
            Object.keys(routineState).forEach(function (id) { var entity = global.cchatDirectorRuntime && global.cchatDirectorRuntime.find(id); states[id] = entity ? status(entity) : routineState[id]; });
            return states;
        },
        suspendForDirector: function (entity, requestingRunId) {
            var run = activeRun(entity);
            if (run && run.entered_tick != null && run.id !== requestingRunId) {
                global.cchatDirectorRuntime.cancel(run.id, 'DIRECTOR_PREEMPTED');
                var after=global.cchatDirectorRuntime.get(run.id);
                if (!after || after.cleanup_status !== 'confirmed') return {success:false,reason:'ROLE_CLEANUP_UNCONFIRMED:' + run.id};
            }
            return { success: true };
        },
        suspendForAdventure: function (entity) { cancelDaily(entity, 'ADVENTURE_PREEMPTED'); return { success: true, message: '已暂停灵梦的神社日常状态机。' }; },
        reset: function (entity) {
            cancelDaily(entity, 'RESET'); delete routineState[String(entity.uuid)];
            var receipts = global.cchatSourceCompletions;
            if (receipts && receipts.days) delete receipts.days[String(entity.uuid)];
            adapter.start(entity, { operation: 'release_native' }, { tick: 0 });
            return { success: true, message: '已重置灵梦日常状态机！' };
        }
    };
    adapter.recoverOrphanedRest = routine.recoverOrphanedRest;
    adapter.strollReady = function (entity, tick) { return Number(tick) >= Number(ensureState(String(entity.uuid)).nextStrollTick || 0); };
    adapter.mark = function (entity, sourceId) {
        var receipts = global.cchatSourceCompletions, rt = global.cchatDirectorRuntime;
        return !!(receipts && receipts.world_id === rt.worldId() && receipts.days[String(entity.uuid)] && receipts.days[String(entity.uuid)][sourceId] === Math.floor(clock(entity) / 24000));
    };
        function actor(context) { return context.entity(context.bindings.actor_uuid); }
        function atomContext(context, params) {
            var locations = {};
            if (params.location_id && (params.operation === 'navigate' || params.operation === 'teleport_location')) locations[params.location_id] = context.location(params.location_id);
            return { tick: context.now(), locations: locations };
        }
        function result(context, value) {
            if (value.location) context.rememberLocation(value.location_id, value.location);
            return { status: value.done ? (value.success ? 'success' : 'fallback') : 'running', reason: value.reason || '' };
        }
    var executor = {
            start: function (context, params, state) {
                state.receipt = adapter.start(actor(context), params, atomContext(context, params));
                return result(context, adapter.poll(actor(context), params, state.receipt, atomContext(context, params)));
            },
            tick: function (context, params, state) { return result(context, adapter.poll(actor(context), params, state.receipt, atomContext(context, params))); },
            cleanup: function (context, params, state) { if (state.receipt) adapter.cleanup(actor(context), params, state.receipt); }
        };
    return { globals: { cchatReimuDailyEngine: adapter, reimuRoutine: routine },
        source_adapters: { reimu_daily: adapter }, capabilities: [{ descriptor: global.CchatReimuDailyCapability, executor: executor }] };
});
