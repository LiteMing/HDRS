// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 专项脚本：博丽灵梦日常作息与微行为表现 (Reimu Daily Routine & Presentation)
//
// 核心日程时间轴 (Minecraft 0..24000 tick)：
// 0 ~ 2000:   【早餐】（由 reimu_feed_quest.js 调度至 博丽神社/餐桌）
// 3500 ~ 5500: 【早晨洒扫/巡查】前往 博丽神社/赛钱箱，播放【摇晃御币】Preset 进行门庭除尘与净化
// 6000 ~ 8000: 【午餐】（由 reimu_feed_quest.js 调度至 博丽神社/餐桌）
// 8000 ~ 12000:【下午闲暇/茶歇】自由漫步、缘侧品茶 (tea_action)
// 12000 ~ 14000:【晚餐】（由 reimu_feed_quest.js 调度至 博丽神社/餐桌）
// 14000 ~ 22500:【夜间卧室休养/就寝】前往 博丽神社/卧室，在床铺旁席地就座并播放【品茶休养】Preset
// 22500 ~ 24000:【破晓苏醒】晨起伸懒腰，准备迎接新的一天
//
// 交互规则：
// 1. 就寝被打扰：右键交互触发困倦哈欠与推辞对话；
// 2. 就寝受击：惊醒起立，怒气反击；
// 3. 寻路脱困：位移停滞/拒绝/超时退出短动作，交回原生 AI。

(function () {
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    var DEFAULT_REIMU_MODEL = 'touhou/reimu2.0.5.ysm';

    var PRESET_WAVE_GOHEI = 'shake_the_ceremonial_wand';
    var PRESET_DRINK_TEA = 'drink_tea_leisure';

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

    var routineState = {};
    var currentServer = null;
    var lastInteractBarkTick = {};

    ServerEvents.loaded(function (event) {
        currentServer = event.server;
    });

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
            return String(entity.type) === REIMU_ENTITY_ID;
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

    function broadcastSay(entity, message, label) {
        if (!entity || !message) return;
        // The shared wrapper validates the public API options and applies the
        // nearby/mid-range LOD. It also records OperationResult failures.
        try {
            if (typeof global !== 'undefined' && global.publishNpcMessageSafe) {
                global.publishNpcMessageSafe(entity, message, label || '日常', 24.0, 96.0);
                return;
            }
        } catch (error) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_DAILY_PRESENTATION', '日常喊话包装器异常 npc=' + String(entity.uuid), error);
            }
        }
        try {
            if (entity.level && typeof Component !== 'undefined') {
                var prefix = label ? ('§d[博丽灵梦 - ' + label + '] §f') : '§d[博丽灵梦] §f';
                var rSq = 96.0 * 96.0;
                for (var p of entity.level.players) {
                    if (entity.distanceToSqr(p) <= rSq) {
                        p.sendSystemMessage(Component.literal(prefix + message));
                    }
                }
            }
        } catch (e) {}
    }

    function notifyActivity(entity, summary, eventKey, payload) {
        try {
            if (typeof global !== 'undefined' && global.reimuActivity
                    && typeof global.reimuActivity.record === 'function') {
                global.reimuActivity.record(entity, summary, eventKey, 180000, payload || null);
            }
        } catch (error) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_DAILY_REACTION', '活动反应提交异常 event=' + eventKey, error);
            }
        }
    }

    function notifyRoutineRecovery(entity, phase, failureCode, expected, details) {
        try { restoreRoutineMovementControl(entity); } catch (ignored) {}
        notifyActivity(entity,
            '日常动作未能继续：' + String(failureCode || 'ROUTINE_STATE_FAILED')
                + '。旧状态已清理，后续动作交由当前对话回合选择。',
            'routine-recovery-' + String(failureCode || 'failed') + '-' + Date.now(), {
                domain: 'reimu_daily_routine',
                status: 'RECOVERABLE_FAILURE',
                previousStage: phase || 'unknown',
                failureCode: failureCode || 'ROUTINE_STATE_FAILED',
                expected: expected || 'routine preconditions remain valid',
                recovery: {
                    ownerCleared: true,
                    stateMachineClosed: true,
                    actionDecision: 'llm',
                    semanticRouting: 'structured_facts_only'
                },
                details: details || {}
            });
    }

    function playSound(entity, soundId, pitch) {
        try {
            if (entity && entity.level && typeof entity.level.playSound === 'function') {
                entity.level.playSound(null, entity.x, entity.y, entity.z, soundId, 'players', 1.0, pitch || 1.0);
            }
        } catch (e) {}
    }

    function applyYsmPreset(entity, presetId) {
        try {
            if (typeof YHModel === 'undefined' || !YHModel.supports(entity)) return;
            var model = '';
            if (typeof entity.currentYsmModel === 'function') {
                model = String(entity.currentYsmModel()).trim();
            }
            if (!model && typeof entity.getYsmModelOverride === 'function') {
                model = String(entity.getYsmModelOverride()).trim();
            }
            if (!model) model = DEFAULT_REIMU_MODEL;
            YHModel.applyPreset(entity, model, presetId);
        } catch (e) {
            log('applyYsmPreset failed: ' + e);
        }
    }

    function stopYsmPreset(entity) {
        try {
            if (typeof YHModel !== 'undefined' && YHModel.supports(entity)) {
                YHModel.stop(entity);
            }
        } catch (e) {}
    }

    function sitDown(entity) {
        if (!entity) return false;
        try {
            if (entity.isPassenger()) return true;
        } catch (e) {}

        try {
            var seat = global.creatureChatSeat || global.cchatSeatBridge;
            if (seat) {
                if (typeof seat.sitAtCurrent === 'function' && seat.sitAtCurrent(entity, 3.0)) {
                    return true;
                }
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
                    stand.setPos(entity.x, entity.y, entity.z);
                    stand.setInvisible(true);
                    // Match the shared seat bridge: a full-size stand raises
                    // a riding NPC about one block too high.
                    stand.setSmall(true);
                    stand.setNoGravity(true);
                    stand.setInvulnerable(true);
                    stand.tags.add('cchat_seat');
                    stand.tags.add('cchat_routine_seat');
                    stand.spawn();
                    entity.startRiding(stand, true);
                    if (entity.isPassenger && entity.isPassenger()) return true;
                    try { if (stand.discard) stand.discard(); } catch (discardError) {}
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
            routineState[id] = s;
        }
        return s;
    }

    function standUp(entity) {
        if (!entity) return false;
        try {
            var seat = global.creatureChatSeat || global.cchatSeatBridge;
            if (seat && typeof seat.standUp === 'function') {
                return seat.standUp(entity);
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
        return false;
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

    function isCreatureChatNavigating(id) {
        try {
            return typeof CreatureChatEvents !== 'undefined'
                && typeof CreatureChatEvents.isNavigating === 'function'
                && !!CreatureChatEvents.isNavigating(id);
        } catch (ignored) {
            return false;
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

    function randomPick(arr) {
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

    function initializeRoutineMovementControl(entity) {
        if (!entity) return;
        var id = String(entity.uuid);
        if (aiConfiguredUuids[id]) return;

        // /reload recreates this script's state, while GoalSelector keeps its
        // disabled-control flags.  Always clear a stale lock before taking
        // ownership of the entity again.
        restoreRoutineMovementControl(entity);


        aiConfiguredUuids[id] = true;
        log('Reimu ' + id + ' routine MOVE control initialized; ground navigation owned by YH');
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

    // 周期调度主循环（每 20 ticks = 1 秒）
    ServerEvents.tick(function (event) {
        var server = event.server;
        if (!server || server.tickCount % 20 !== 0) return;
        var currentTick = server.tickCount;

        for (var level of server.getAllLevels()) {
            var time = level.dayTime();
            var localTime = time % 24000;
            var dayKey = Math.floor(time / 24000);

            for (var entity of level.getEntities()) {
                if (!isReimu(entity)) continue;
                var id = String(entity.uuid);
                var state = routineState[id];
                if (!state) {
                    state = { phase: 'idle', lastDay: dayKey, choreDoneDay: -1, restDoneDay: -1 };
                    routineState[id] = state;
                }

                // 跨天重置
                if (state.lastDay !== dayKey) {
                    state.lastDay = dayKey;
                }

                // The outer mode owns movement away from the shrine. Daily
                // actions must not pull an adventuring Reimu back to a preset.
                if (!isShrineMode(entity)) continue;
                initializeRoutineMovementControl(entity);

                // 外部占用检测：只有当处于非日常就寝的外部动作（如吃饭做饭、外部坐下、探险跟随等）时才视为 isOccupied
                var isOccupied = (entity.tags && (
                    (entity.tags.contains('cchat_waiting') && state.phase !== 'resting') ||
                    entity.tags.contains('cchat_reimu_cooking') ||
                    entity.tags.contains('cchat_seating_nav')
                )) || (typeof global !== 'undefined' && global.reimuFeedQuest && typeof global.reimuFeedQuest.isBusy === 'function' && global.reimuFeedQuest.isBusy(id))
                    || (typeof global !== 'undefined' && ((global.cchatPromiseTasks && typeof global.cchatPromiseTasks.isBusy === 'function' && global.cchatPromiseTasks.isBusy(id))
                        || (global.reimuPromiseTasks && typeof global.reimuPromiseTasks.isBusy === 'function' && global.reimuPromiseTasks.isBusy(id))));
                isOccupied = !!isOccupied || isCreatureChatNavigating(id);

                var ownsDirectNavigation = !isOccupied && (
                    state.phase === 'traveling_chore' ||
                    state.phase === 'traveling_rest' ||
                    state.phase === 'sweeping' ||
                    state.phase === 'resting'
                );
                setRoutineMovementLock(entity, state, ownsDirectNavigation);

                if (isOccupied && (state.phase === 'traveling_chore'
                    || state.phase === 'traveling_rest' || state.phase === 'sweeping')) {
                    if (state.phase === 'sweeping') stopYsmPreset(entity);
                    var interruptedPhase = state.phase;
                    state.phase = 'idle';
                    state.target = null;
                    notifyRoutineRecovery(entity, interruptedPhase, 'ROUTINE_PREEMPTED',
                        'the daily routine remains the current owner', {
                            replacementOwner: 'external_action_or_navigation'
                        });
                    // The new owner may already have a path; neither refresh
                    // our old destination nor stop the shared navigation here.
                    continue;
                }

                // 1. 清晨洒扫巡查 (3500 ~ 5500)
                if (localTime >= CHORE_START && localTime < CHORE_END) {
                    if (state.choreDoneDay !== dayKey && state.phase === 'idle' && !isOccupied) {
                        var target = getDonationTarget(entity, id);
                        if (target) {
                            state.phase = 'traveling_chore';
                            state.target = target;
                            state.travelDeadline = currentTick + 400; // 20秒超时
                            state.stuckCheckTick = 0;
                            state.stuckCount = 0;
                            maintainNavigation(entity, target, 1.0);
                            log('Reimu ' + id + ' heading to donation box for morning chore');
                        }
                    }
                }

                // 2. 清晨洒扫行进与执行
                if (state.phase === 'traveling_chore') {
                    var chorePathAccepted = maintainNavigation(entity, state.target, 1.0);
                    var dx = entity.x - state.target.x;
                    var dz = entity.z - state.target.z;
                    var distSq = dx * dx + dz * dz;
                    var isStuck = checkStuck(state, currentTick, entity);

                    if (distSq <= CHORE_ARRIVAL_RADIUS_SQ) {
                        if (entity.navigation) entity.navigation.stop();
                        state.phase = 'sweeping';
                        state.sweepEndTick = currentTick + 200; // 洒扫 10 秒
                        applyYsmPreset(entity, PRESET_WAVE_GOHEI);
                        var firedChore = false;
                        try {
                            if (typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit) {
                                var res = global.cchatAutomation.emit(entity, 'reimu:daily.chore', 'reimu-chore-' + currentTick, null, null);
                                firedChore = res && res.isSuccess && res.isSuccess();
                            }
                        } catch (eChore) {}
                        if (!firedChore) broadcastSay(entity, randomPick(CHORE_BARKS));
                        notifyActivity(entity, '灵梦刚刚完成清晨洒扫，挥动御币清理了神社门前。', 'chore-start');
                        playSound(entity, 'minecraft:item.bundle.drop_contents', 1.2);
                        log('Reimu ' + id + ' began morning sweeping chore');
                    } else if (!chorePathAccepted || currentTick >= state.travelDeadline || isStuck) {
                        if (entity.navigation) entity.navigation.stop();
                        state.phase = 'idle';
                        state.choreDoneDay = dayKey;
                        notifyRoutineRecovery(entity, 'traveling_chore', 'CHORE_NAVIGATION_FAILED',
                            'navigation reaches the donation location before the deadline', {
                                target: state.target || null
                            });
                        log('Reimu ' + id + ' abandoned morning sweeping: safe stand-off was not reached');
                    }
                } else if (state.phase === 'sweeping') {
                    // 扫地微动作微调朝向
                    if (currentTick % 40 === 0) {
                        setEntityYaw(entity, (getEntityYaw(entity) + 25.0) % 360.0);
                    }
                    if (currentTick >= state.sweepEndTick) {
                        stopYsmPreset(entity);
                        state.choreDoneDay = dayKey;
                        state.phase = 'idle';
                        log('Reimu ' + id + ' finished morning sweeping chore');
                    }
                }

                // 3. 夜间就寝养神 (14000 ~ 22500)
                if (localTime >= REST_START && localTime < REST_END) {
                    if (state.restDoneDay !== dayKey && state.phase === 'idle' && !isOccupied) {
                        var bedroom = getTargetLocation(id, BEDROOM_LOCATION_NAME);
                        // 校验床铺有效性：若绑定的床方块已不存在（被拆毁），触发重新扫描绑定
                        if (bedroom && typeof global !== 'undefined' && global.reimuLocationHelper) {
                            var bx = Math.floor(bedroom.x);
                            var by = Math.floor(bedroom.y);
                            var bz = Math.floor(bedroom.z);
                            if (!global.reimuLocationHelper.isBedroomFurnitureAt(entity.level, bx, by, bz)) {
                                log('Reimu ' + id + ' bound bed at ' + bx + ',' + by + ',' + bz + ' is missing; re-scanning bedroom...');
                                bedroom = global.reimuLocationHelper.refreshBedroomLocation(entity);
                            }
                        } else if (!bedroom && typeof global !== 'undefined' && global.reimuLocationHelper) {
                            bedroom = global.reimuLocationHelper.refreshBedroomLocation(entity);
                        }

                        if (bedroom) {
                            state.phase = 'traveling_rest';
                            state.target = bedroom;
                            state.travelDeadline = currentTick + 500;
                            state.stuckCheckTick = 0;
                            state.stuckCount = 0;
                            maintainNavigation(entity, bedroom, 1.0);
                            log('Reimu ' + id + ' heading to bedroom for night rest');
                        }
                    }
                }

                // 4. 夜间就寝行进与休养
                if (state.phase === 'traveling_rest') {
                    var restPathAccepted = maintainNavigation(entity, state.target, 1.0);
                    var bdx = entity.x - state.target.x;
                    var bdz = entity.z - state.target.z;
                    var bDistSq = bdx * bdx + bdz * bdz;
                    var bStuck = checkStuck(state, currentTick, entity);

                    if (bDistSq <= 6.25) {
                        if (entity.navigation) entity.navigation.stop();
                        var seated = sitDown(entity);
                        if (!seated) {
                            if (entity.tags) {
                                entity.tags.remove('cchat_waiting');
                                entity.tags.remove('cchat_reimu_resting');
                            }
                            state.phase = 'idle';
                            state.restDoneDay = dayKey;
                            stopYsmPreset(entity);
                            notifyActivity(entity,
                                '夜间休息状态未能建立：预期坐下，但座位执行失败；旧的休息状态已清理。',
                                'rest-seat-failed', {
                                    state: 'traveling_rest',
                                    failureCode: 'SEAT_MOUNT_FAILED',
                                    expected: 'resting',
                                    observed: { passenger: false },
                                    recovery: { ownerCleared: true, actionDecision: 'llm' }
                                });
                            log('Reimu ' + id + ' could not establish a physical seat; rest state rolled back');
                            continue;
                        }
                        state.phase = 'resting';
                        if (entity.tags) {
                            entity.tags.add('cchat_waiting'); // 严谨 standstill：锁定原生 AI 闲逛与寻路
                            entity.tags.add('cchat_reimu_resting');
                        }
                        applyYsmPreset(entity, PRESET_DRINK_TEA);
                        var firedRest = false;
                        try {
                            if (typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit) {
                                var res = global.cchatAutomation.emit(entity, 'reimu:daily.rest', 'reimu-rest-' + currentTick, null, null);
                                firedRest = res && res.isSuccess && res.isSuccess();
                            }
                        } catch (eRest) {}
                        if (!firedRest) broadcastSay(entity, randomPick(REST_BARKS));
                        notifyActivity(entity, '灵梦刚刚在神社卧室坐下休息，端茶小憩后准备入睡。', 'rest-start');
                        playSound(entity, 'minecraft:entity.generic.drink', 0.9);
                        log('Reimu ' + id + ' settled down for night resting with standstill lock');
                    } else if (!restPathAccepted || currentTick >= state.travelDeadline || bStuck) {
                        if (entity.navigation) entity.navigation.stop();
                        state.phase = 'idle';
                        state.restDoneDay = dayKey;
                        notifyRoutineRecovery(entity, 'traveling_rest', 'REST_NAVIGATION_FAILED',
                            'navigation reaches the bedroom before the deadline', {
                                target: state.target || null
                            });
                        log('Reimu ' + id + ' abandoned night rest: bedroom was not reached');
                    }
                } else if (state.phase === 'resting') {
                    // 确保夜间就寝处于就座状态（若非骑乘且未处于其他忙碌状态，每10秒尝试一次入座，避免每秒扫描刷日志）
                    if (!entity.isPassenger() && !isOccupied) {
                        if (!state.lastSitTick || currentTick - state.lastSitTick >= 200) {
                            state.lastSitTick = currentTick;
                            if (!sitDown(entity)) {
                                if (entity.tags) {
                                    entity.tags.remove('cchat_waiting');
                                    entity.tags.remove('cchat_reimu_resting');
                                }
                                stopYsmPreset(entity);
                                state.phase = 'idle';
                                state.restDoneDay = dayKey;
                                notifyActivity(entity,
                                    '休息中的座位已失效：预期继续坐下，但当前没有可用的乘骑座位；休息状态已退出。',
                                    'rest-seat-lost', {
                                        state: 'resting',
                                        failureCode: 'SEAT_PRECONDITION_LOST',
                                        expected: 'passenger=true',
                                        observed: { passenger: false },
                                        recovery: { ownerCleared: true, actionDecision: 'llm' }
                                    });
                                log('Reimu ' + id + ' lost the physical rest seat; rest state exited');
                            }
                        }
                    }
                    // 若天亮破晓，自然醒来
                    if (localTime >= REST_END || localTime < 1000) {
                        standUp(entity);
                        if (entity.tags) {
                            entity.tags.remove('cchat_reimu_resting');
                            entity.tags.remove('cchat_waiting'); // 破晓解除 standstill
                        }
                        stopYsmPreset(entity); // 显式清除 0 周期动画
                        state.restDoneDay = dayKey;
                        state.phase = 'idle';
                        var firedWake = false;
                        try {
                            if (typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit) {
                                var res = global.cchatAutomation.emit(entity, 'reimu:daily.wake', 'reimu-wake-' + currentTick, null, null);
                                firedWake = res && res.isSuccess && res.isSuccess();
                            }
                        } catch (eWake) {}
                        if (!firedWake) broadcastSay(entity, randomPick(WAKEUP_BARKS));
                        notifyActivity(entity, '灵梦刚刚在破晓时分醒来，结束夜间休息。', 'wake-up');
                        playSound(entity, 'minecraft:entity.player.breath', 1.0);
                        log('Reimu ' + id + ' woke up at dawn');
                    }
                }

                // Reconcile after transitions too: an expired/rejected action
                // must release MOVE in this tick, not on a later callback.
                setRoutineMovementLock(entity, state, !isOccupied && (
                    state.phase === 'traveling_chore' ||
                    state.phase === 'traveling_rest' ||
                    state.phase === 'sweeping' ||
                    state.phase === 'resting'
                ));
            }
        }
    });

    // 5. 交互规则：就寝期间右键搭话，困倦推辞
    ItemEvents.entityInteracted(function (event) {
        var target = event.target;
        if (!isReimu(target)) return;
        // Empty-hand sneak interaction is the silent status query in feed_quest.
        if (event.player && event.player.isShiftKeyDown() && event.item && event.item.isEmpty()) return;
        if (target.tags && target.tags.contains('cchat_reimu_resting')) {
            var id = String(target.uuid);
            var now = target.level.dayTime();
            if (!lastInteractBarkTick[id] || Math.abs(now - lastInteractBarkTick[id]) >= 100) {
                lastInteractBarkTick[id] = now;
                var firedSleepy = false;
                try {
                    if (typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit) {
                        var res = global.cchatAutomation.emit(target, 'reimu:interact.sleepy', 'reimu-sleepy-' + now, event.player ? String(event.player.uuid) : null, null);
                        firedSleepy = res && res.isSuccess && res.isSuccess();
                    }
                } catch (eSleepy) {}
                if (!firedSleepy) broadcastSay(target, randomPick(SLEEPY_INTERACT_BARKS));
                notifyActivity(target, '玩家在深夜打扰了正在休息的灵梦，她困倦地回应并拒绝出门。', 'sleepy-interact');
                playSound(target, 'minecraft:entity.player.breath', 0.8);
            }
        }
    });

    // 6. 受击规则：就寝期间受击惊醒起立怒斥
    EntityEvents.hurt(function (event) {
        var victim = event.entity;
        if (!isReimu(victim)) return;
        if (victim.tags && victim.tags.contains('cchat_reimu_resting')) {
            standUp(victim);
            victim.tags.remove('cchat_reimu_resting');
            victim.tags.remove('cchat_waiting'); // 惊醒起立反击，释放 standstill
            stopYsmPreset(victim);
            var id = String(victim.uuid);
            if (routineState[id]) {
                routineState[id].phase = 'idle';
            }
            var firedHurt = false;
            try {
                if (typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit) {
                    var attackerId = event.source && event.source.actual ? String(event.source.actual.uuid) : null;
                    var res = global.cchatAutomation.emit(victim, 'reimu:interact.hurt', 'reimu-hurt-' + Date.now(), attackerId, null);
                    firedHurt = res && res.isSuccess && res.isSuccess();
                }
            } catch (eHurt) {}
            if (!firedHurt) broadcastSay(victim, randomPick(ANGRY_WAKEUP_BARKS));
            notifyActivity(victim, '灵梦夜间休息时受到攻击，惊醒后明显生气。', 'rest-interrupted');
            playSound(victim, 'minecraft:entity.lightning_bolt.thunder', 0.8);
            log('Reimu ' + id + ' was rudely awakened by damage!');
        }
    });

    log('loaded; Reimu daily routine registered.');
    if (typeof global !== 'undefined') {
        global.reimuRoutine = {
            triggerSweep: function (entity, server) {
                if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，神社日常暂时停用。' };
                var id = entity.uuid.toString();
                standUp(entity);
                stopYsmPreset(entity);
                if (typeof global !== 'undefined' && global.reimuFeed && global.reimuFeed.stop) {
                    global.reimuFeed.stop(entity);
                }
                if (entity.tags) entity.tags.remove('cchat_waiting');
                var state = ensureState(id);
                var currentTick = server.tickCount;
                var donation = getDonationTarget(entity, id);
                if (!donation) return { success: false, message: '未找到赛钱箱位置！' };
                if (!maintainNavigation(entity, donation, 1.0)) {
                    state.phase = 'idle';
                    state.target = null;
                    if (entity.navigation) entity.navigation.stop();
                    restoreRoutineMovementControl(entity);
                    state.routineMovementLocked = false;
                    return { success: false, message: '无法到达赛钱箱，已退出打扫并交回原生 AI。' };
                }
                state.phase = 'traveling_chore';
                state.target = donation;
                state.travelDeadline = currentTick + 500;
                state.stuckCheckTick = 0;
                state.stuckCount = 0;
                return { success: true, message: '已强制触发灵梦打扫日常！' };
            },
            triggerRest: function (entity, server) {
                if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，神社日常暂时停用。' };
                var id = entity.uuid.toString();
                standUp(entity);
                stopYsmPreset(entity);
                if (typeof global !== 'undefined' && global.reimuFeed && global.reimuFeed.stop) {
                    global.reimuFeed.stop(entity);
                }
                if (entity.tags) entity.tags.remove('cchat_waiting');
                var state = ensureState(id);
                var currentTick = server.tickCount;
                var bedroom = getTargetLocation(id, BEDROOM_LOCATION_NAME);
                if (!bedroom) return { success: false, message: '未找到卧室位置！' };
                if (!maintainNavigation(entity, bedroom, 1.0)) {
                    state.phase = 'idle';
                    state.target = null;
                    if (entity.navigation) entity.navigation.stop();
                    restoreRoutineMovementControl(entity);
                    state.routineMovementLocked = false;
                    return { success: false, message: '无法到达卧室，已退出就寝并交回原生 AI。' };
                }
                state.phase = 'traveling_rest';
                state.target = bedroom;
                state.travelDeadline = currentTick + 500;
                state.stuckCheckTick = 0;
                state.stuckCount = 0;
                return { success: true, message: '已强制触发灵梦就寝休息！' };
            },
            triggerStroll: function (entity, server) {
                if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，不会离开玩家自行闲逛。' };
                var id = entity.uuid.toString();
                standUp(entity);
                stopYsmPreset(entity);
                if (typeof global !== 'undefined' && global.reimuFeed && global.reimuFeed.stop) {
                    global.reimuFeed.stop(entity);
                }
                if (entity.tags) {
                    entity.tags.remove('cchat_waiting');
                    entity.tags.remove('cchat_reimu_resting');
                }
                var state = ensureState(id);
                // YH's original idle goal owns idle movement. Never create a
                // script-only strolling phase or claim a native goal has started.
                state.phase = 'idle';
                state.target = null;
                state.travelDeadline = 0;
                if (entity.navigation) entity.navigation.stop();
                restoreRoutineMovementControl(entity);
                state.routineMovementLocked = false;
                return { success: true, message: '已结束日常动作并释放移动控制，等待妖归原生 AI 调度闲逛。' };
            },
            getAllStates: function () {
                return routineState;
            },
            getStatus: function (entity) {
                var id = entity.uuid.toString();
                var state = routineState[id] || {};
                return {
                    phase: state.phase || 'idle',
                    movementLocked: !!state.routineMovementLocked,
                    choreDoneDay: state.choreDoneDay,
                    restDoneDay: state.restDoneDay,
                    target: state.target
                };
            },
            suspendForAdventure: function (entity) {
                var id = entity.uuid.toString();
                var state = ensureState(id);
                restoreRoutineMovementControl(entity);
                state.routineMovementLocked = false;
                state.phase = 'idle';
                state.target = null;
                state.travelDeadline = 0;
                if (entity.tags) entity.tags.remove('cchat_reimu_resting');
                standUp(entity);
                stopYsmPreset(entity);
                try { if (entity.navigation) entity.navigation.stop(); } catch (ignored) {}
                return { success: true, message: '已暂停灵梦的神社日常状态机。' };
            },
            reset: function (entity) {
                var id = entity.uuid.toString();
                restoreRoutineMovementControl(entity);
                delete routineState[id];
                if (entity.tags) {
                    entity.tags.remove('cchat_reimu_resting');
                }
                standUp(entity);
                stopYsmPreset(entity);
                return { success: true, message: '已重置灵梦日常状态机！' };
            }
        };
    }
})();
