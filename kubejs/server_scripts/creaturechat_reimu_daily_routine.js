// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 专项脚本：博丽灵梦日常作息与微行为表现 (Reimu Daily Routine & Presentation)
//
// 核心日程时间轴 (Minecraft 0..24000 tick)：
// 0 ~ 2000:   【早餐】（由 reimu_feed_quest.js 调度至 博丽神社/餐桌）
// 3000 ~ 5000: 【早晨洒扫/巡查】前往 博丽神社/赛钱箱，播放【摇晃御币】Preset 进行门庭除尘与净化
// 6000 ~ 8000: 【午餐】（由 reimu_feed_quest.js 调度至 博丽神社/餐桌）
// 8000 ~ 12000:【下午闲暇/茶歇】自由漫步、缘侧品茶 (tea_action)
// 12000 ~ 14000:【晚餐】（由 reimu_feed_quest.js 调度至 博丽神社/餐桌）
// 14000 ~ 22000:【夜间卧室休养/就寝】前往 博丽神社/卧室，在床铺旁席地就座并播放【品茶休养】Preset
// 22000 ~ 24000:【破晓苏醒】晨起伸懒腰，准备迎接新的一天
//
// 交互规则：
// 1. 就寝被打扰：右键交互触发困倦哈欠与推辞对话；
// 2. 就寝受击：惊醒起立，怒气反击；
// 3. 寻路脱困：位移停滞检测（连续 6 秒无位移就地完成/切换）。

(function () {
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    var DEFAULT_REIMU_MODEL = 'touhou/reimu2.0.5.ysm';

    var PRESET_WAVE_GOHEI = 'shake_the_ceremonial_wand';
    var PRESET_DRINK_TEA = 'drink_tea_leisure';

    var CHORE_START = 3000;
    var CHORE_END = 5000;
    var REST_START = 14000;
    var REST_END = 22000;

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

    function broadcastSay(entity, message) {
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.publishMessage) {
                CreatureChatEvents.publishMessage(String(entity.uuid), message);
                return;
            }
        } catch (e) {}
        try {
            var PublishHelper = Java.loadClass('com.owlmaddie.chat.EntityChatPublishHelper');
            if (PublishHelper) {
                PublishHelper.broadcastSpeech(entity, message);
                return;
            }
        } catch (e) {}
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
                    stand.setPos(entity.x, entity.y - 0.2, entity.z);
                    stand.setInvisible(true);
                    stand.setNoGravity(true);
                    stand.setInvulnerable(true);
                    stand.tags.add('cchat_seat');
                    stand.tags.add('cchat_routine_seat');
                    stand.spawn();
                    entity.startRiding(stand, true);
                    return true;
                }
            }
        } catch (e2) {
            log('sitDown fallback failed: ' + e2);
        }
        return false;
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

    function getTargetLocation(id, preferredName) {
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.getLocation) {
                var loc = CreatureChatEvents.getLocation(id, preferredName);
                if (loc && loc.length >= 3) return { x: loc[0], y: loc[1], z: loc[2] };
                var home = CreatureChatEvents.getLocation(id, HOME_LOCATION_NAME);
                if (home && home.length >= 3) return { x: home[0], y: home[1], z: home[2] };
            }
        } catch (e) {}
        return null;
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

    function configureReimuPathfindingAndGoals(entity) {
        if (!entity) return;
        var id = String(entity.uuid);
        if (aiConfiguredUuids[id]) return;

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

        // 彻底移除原版粗暴游荡 Goal (WaterAvoidingRandomStrollGoal / RandomStrollGoal)
        // 避免盲目上房顶或试图翻越活板门窗户
        try {
            var goalSelector = entity.goalSelector;
            if (goalSelector) {
                var WaterAvoidingRandomStrollGoal = Java.loadClass('net.minecraft.world.entity.ai.goal.WaterAvoidingRandomStrollGoal');
                var RandomStrollGoal = Java.loadClass('net.minecraft.world.entity.ai.goal.RandomStrollGoal');
                var goals = null;
                if (typeof goalSelector.getAvailableGoals === 'function') {
                    goals = goalSelector.getAvailableGoals();
                } else if (typeof goalSelector.m_148105_ === 'function') {
                    goals = goalSelector.m_148105_();
                }
                if (goals) {
                    var toRemove = [];
                    var iter = goals.iterator ? goals.iterator() : goals;
                    while (iter.hasNext && iter.hasNext()) {
                        var wrapped = iter.next();
                        var g = null;
                        if (typeof wrapped.getGoal === 'function') g = wrapped.getGoal();
                        else if (typeof wrapped.m_26015_ === 'function') g = wrapped.m_26015_();
                        else if (wrapped.goal) g = wrapped.goal;
                        if (!g) continue;
                        var isStroll = false;
                        if (WaterAvoidingRandomStrollGoal && g instanceof WaterAvoidingRandomStrollGoal) isStroll = true;
                        if (RandomStrollGoal && g instanceof RandomStrollGoal) isStroll = true;
                        var gName = String(g.getClass ? g.getClass().getName() : '');
                        if (gName.indexOf('RandomStroll') !== -1 || gName.indexOf('WaterAvoidingRandomStroll') !== -1) isStroll = true;
                        if (isStroll) toRemove.push(g);
                    }
                    for (var i = 0; i < toRemove.length; i++) {
                        if (typeof goalSelector.removeGoal === 'function') {
                            goalSelector.removeGoal(toRemove[i]);
                        } else if (typeof goalSelector.m_25363_ === 'function') {
                            goalSelector.m_25363_(toRemove[i]);
                        }
                    }
                    if (toRemove.length > 0) {
                        log('Reimu ' + id + ' removed ' + toRemove.length + ' vanilla stroll goals');
                    }
                }

                // 挂载 OpenDoorGoal 确保自主开门通过
                var OpenDoorGoal = Java.loadClass('net.minecraft.world.entity.ai.goal.OpenDoorGoal');
                if (OpenDoorGoal) {
                    if (typeof goalSelector.addGoal === 'function') {
                        goalSelector.addGoal(3, new OpenDoorGoal(entity, false));
                    } else if (typeof goalSelector.m_25352_ === 'function') {
                        goalSelector.m_25352_(3, new OpenDoorGoal(entity, false));
                    }
                }
            }
        } catch (e) {
            console.warn('[cchat-reimu-routine] goalSelector config error: ' + e);
        }

        aiConfiguredUuids[id] = true;
        log('Reimu ' + id + ' AI pathfinding configured (doors enabled, trapdoors blocked, smart stroll attached)');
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

    function tryOpenFrontDoor(entity) {
        if (!entity || !entity.level) return;
        var yawRad = -getEntityYaw(entity) * (Math.PI / 180.0);
        var frontX = Math.floor(entity.x + Math.sin(yawRad) * 1.2);
        var frontY = Math.floor(entity.y);
        var frontZ = Math.floor(entity.z + Math.cos(yawRad) * 1.2);
        var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
        for (var dy = 0; dy <= 1; dy++) {
            var pos = new BlockPos(frontX, frontY + dy, frontZ);
            try {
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
            } catch (e) {}
        }
    }

    function findSmartStrollTarget(entity, id, floorY, shrineX, shrineZ) {
        var level = entity.level;
        if (!level) return null;
        var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');

        for (var attempt = 0; attempt < 12; attempt++) {
            var angle = Math.random() * 2 * Math.PI;
            var dist = 5.0 + Math.random() * 11.0;
            var candX = Math.floor(entity.x + Math.cos(angle) * dist);
            var candZ = Math.floor(entity.z + Math.sin(angle) * dist);

            // 限制在神社中心 24 格范围内，避免走丢
            var dFromCenter = Math.hypot(candX - shrineX, candZ - shrineZ);
            if (dFromCenter > 24.0) continue;

            // 严格限制在神社地面高度 +-3 格内进行判定
            for (var candY = floorY + 2; candY >= floorY - 2; candY--) {
                try {
                    var posBelow = new BlockPos(candX, candY - 1, candZ);
                    var posFeet = new BlockPos(candX, candY, candZ);
                    var posHead = new BlockPos(candX, candY + 1, candZ);

                    var bBelow = level.getBlock(posBelow);
                    var bFeet = level.getBlock(posFeet);
                    var bHead = level.getBlock(posHead);

                    var idBelow = bBelow ? String(bBelow.id || '') : '';
                    var idFeet = bFeet ? String(bFeet.id || '') : '';
                    var idHead = bHead ? String(bHead.id || '') : '';

                    // 1. 脚下方块必须是坚实地面，不能是空气/液体/活板门/栅栏/墙
                    if (!idBelow || idBelow === 'minecraft:air' || idBelow.indexOf('water') !== -1 || idBelow.indexOf('lava') !== -1) continue;
                    if (idBelow.indexOf('trapdoor') !== -1 || idBelow.indexOf('fence') !== -1 || idBelow.indexOf('wall') !== -1) continue;

                    // 2. 身高位置不能是活板门（窗户）或硬阻挡实体方块
                    if (idFeet.indexOf('trapdoor') !== -1 || idHead.indexOf('trapdoor') !== -1) continue;
                    if (bFeet.isSolid && bFeet.isSolid()) continue;
                    if (bHead.isSolid && bHead.isSolid()) continue;

                    // 3. 避免房顶：如果高度高于地面 1 格以上，且头顶无遮挡同时脚下为台阶/楼梯（房顶边缘斜坡），跳过
                    if (candY > floorY + 1 && (idBelow.indexOf('stairs') !== -1 || idBelow.indexOf('slab') !== -1)) continue;

                    return { x: candX + 0.5, y: candY, z: candZ + 0.5 };
                } catch (e) {}
            }
        }
        return null;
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
                configureReimuPathfindingAndGoals(entity);
                var state = routineState[id];
                if (!state) {
                    state = { phase: 'idle', lastDay: dayKey, choreDoneDay: -1, restDoneDay: -1 };
                    routineState[id] = state;
                }

                // 跨天重置
                if (state.lastDay !== dayKey) {
                    state.lastDay = dayKey;
                }

                // 1. 清晨洒扫巡查 (3000 ~ 5000)
                if (localTime >= CHORE_START && localTime < CHORE_END) {
                    if (state.choreDoneDay !== dayKey && state.phase === 'idle') {
                        var target = getTargetLocation(id, DONATION_LOCATION_NAME);
                        if (target) {
                            state.phase = 'traveling_chore';
                            state.target = target;
                            state.travelDeadline = currentTick + 400; // 20秒超时
                            state.stuckCheckTick = 0;
                            state.stuckCount = 0;
                            if (entity.navigation) entity.navigation.moveTo(target.x, target.y, target.z, 1.0);
                            log('Reimu ' + id + ' heading to donation box for morning chore');
                        }
                    }
                }

                // 2. 清晨洒扫行进与执行
                if (state.phase === 'traveling_chore') {
                    var dx = entity.x - state.target.x;
                    var dz = entity.z - state.target.z;
                    var distSq = dx * dx + dz * dz;
                    var isStuck = checkStuck(state, currentTick, entity);

                    if (distSq <= 6.25 || currentTick >= state.travelDeadline || isStuck) {
                        if (entity.navigation) entity.navigation.stop();
                        state.phase = 'sweeping';
                        state.sweepEndTick = currentTick + 200; // 洒扫 10 秒
                        applyYsmPreset(entity, PRESET_WAVE_GOHEI);
                        broadcastSay(entity, randomPick(CHORE_BARKS));
                        playSound(entity, 'minecraft:item.bundle.drop_contents', 1.2);
                        log('Reimu ' + id + ' began morning sweeping chore');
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

                // 3. 夜间就寝养神 (14000 ~ 22000)
                if (localTime >= REST_START && localTime < REST_END) {
                    if (state.restDoneDay !== dayKey && state.phase === 'idle') {
                        var bedroom = getTargetLocation(id, BEDROOM_LOCATION_NAME);
                        if (bedroom) {
                            state.phase = 'traveling_rest';
                            state.target = bedroom;
                            state.travelDeadline = currentTick + 500;
                            state.stuckCheckTick = 0;
                            state.stuckCount = 0;
                            if (entity.navigation) entity.navigation.moveTo(bedroom.x, bedroom.y, bedroom.z, 1.0);
                            log('Reimu ' + id + ' heading to bedroom for night rest');
                        }
                    }
                }

                // 4. 夜间就寝行进与休养
                if (state.phase === 'traveling_rest') {
                    var bdx = entity.x - state.target.x;
                    var bdz = entity.z - state.target.z;
                    var bDistSq = bdx * bdx + bdz * bdz;
                    var bStuck = checkStuck(state, currentTick, entity);

                    if (bDistSq <= 6.25 || currentTick >= state.travelDeadline || bStuck) {
                        if (entity.navigation) entity.navigation.stop();
                        state.phase = 'resting';
                        sitDown(entity);
                        if (entity.tags) entity.tags.add('cchat_reimu_resting');
                        applyYsmPreset(entity, PRESET_DRINK_TEA);
                        broadcastSay(entity, randomPick(REST_BARKS));
                        playSound(entity, 'minecraft:entity.generic.drink', 0.9);
                        log('Reimu ' + id + ' settled down for night resting');
                    }
                } else if (state.phase === 'resting') {
                    // 确保夜间就寝持续处于就座状态
                    if (!entity.isPassenger()) {
                        sitDown(entity);
                    }
                    // 若天亮破晓，自然醒来
                    if (localTime >= REST_END || localTime < 1000) {
                        standUp(entity);
                        if (entity.tags) entity.tags.remove('cchat_reimu_resting');
                        stopYsmPreset(entity);
                        state.restDoneDay = dayKey;
                        state.phase = 'idle';
                        broadcastSay(entity, randomPick(WAKEUP_BARKS));
                        playSound(entity, 'minecraft:entity.player.breath', 1.0);
                        log('Reimu ' + id + ' woke up at dawn');
                    }
                }

                // 5. 增强闲逛（填充工作与休息以外的闲暇时光）
                // 仅在非扫地、非就寝、非进餐等待时执行
                var isOccupied = (entity.tags && (entity.tags.contains('cchat_waiting') || entity.tags.contains('cchat_reimu_resting') || entity.tags.contains('cchat_reimu_cooking')));
                if (!isOccupied && (state.phase === 'idle' || state.phase === 'strolling')) {
                    var anchor = getTargetLocation(id, DONATION_LOCATION_NAME) ||
                                 getTargetLocation(id, BEDROOM_LOCATION_NAME) ||
                                 getTargetLocation(id, '博丽神社/餐桌') ||
                                 getTargetLocation(id, '博丽神社/厨房') ||
                                 getTargetLocation(id, HOME_LOCATION_NAME);
                    var floorY = anchor ? Math.round(anchor.y) : Math.round(entity.y);
                    var shrineX = anchor ? anchor.x : entity.x;
                    var shrineZ = anchor ? anchor.z : entity.z;

                    // 房顶脱困保底：若灵梦意外位于神社地面 +3 格以上，立即引导返回地面
                    if (entity.y > floorY + 3.2) {
                        if (entity.navigation) entity.navigation.moveTo(shrineX, floorY, shrineZ, 1.0);
                        state.phase = 'strolling';
                        state.strollTarget = { x: shrineX, y: floorY, z: shrineZ };
                        state.strollDeadline = currentTick + 200;
                    } else if (state.phase === 'idle') {
                        if (!state.nextStrollTick) {
                            state.nextStrollTick = currentTick + 60;
                        }
                        if (currentTick >= state.nextStrollTick) {
                            var strollTarget = findSmartStrollTarget(entity, id, floorY, shrineX, shrineZ);
                            if (strollTarget) {
                                state.phase = 'strolling';
                                state.strollTarget = strollTarget;
                                state.strollDeadline = currentTick + 260; // 最多闲逛 13 秒
                                state.stuckCheckTick = currentTick;
                                state.stuckCount = 0;
                                if (entity.navigation) entity.navigation.moveTo(strollTarget.x, strollTarget.y, strollTarget.z, 0.75);
                            } else {
                                state.nextStrollTick = currentTick + 80;
                            }
                        } else if (currentTick % 60 === 0 && Math.random() < 0.3) {
                            // 站立间歇自然微调视角环视
                            setEntityYaw(entity, (getEntityYaw(entity) + (Math.random() * 60 - 30)) % 360.0);
                        }
                    } else if (state.phase === 'strolling') {
                        tryOpenFrontDoor(entity);
                        if (state.strollTarget) {
                            var sdx = entity.x - state.strollTarget.x;
                            var sdz = entity.z - state.strollTarget.z;
                            var sDistSq = sdx * sdx + sdz * sdz;
                            var sDy = Math.abs(entity.y - state.strollTarget.y);
                            var sStuck = checkStuck(state, currentTick, entity);

                            if ((sDistSq <= 2.5 && sDy <= 1.5) || currentTick >= state.strollDeadline || sStuck) {
                                if (entity.navigation) entity.navigation.stop();
                                state.phase = 'idle';
                                state.nextStrollTick = currentTick + 120 + Math.floor(Math.random() * 160); // 到达后停留 6~14 秒
                            }
                        }
                    }
                }
            }
        }
    });

    // 5. 交互规则：就寝期间右键搭话，困倦推辞
    ItemEvents.entityInteracted(function (event) {
        var target = event.target;
        if (!isReimu(target)) return;
        if (target.tags && target.tags.contains('cchat_reimu_resting')) {
            var id = String(target.uuid);
            var now = target.level.dayTime();
            if (!lastInteractBarkTick[id] || Math.abs(now - lastInteractBarkTick[id]) >= 100) {
                lastInteractBarkTick[id] = now;
                broadcastSay(target, randomPick(SLEEPY_INTERACT_BARKS));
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
            stopYsmPreset(victim);
            var id = String(victim.uuid);
            if (routineState[id]) {
                routineState[id].phase = 'idle';
            }
            broadcastSay(victim, randomPick(ANGRY_WAKEUP_BARKS));
            playSound(victim, 'minecraft:entity.lightning_bolt.thunder', 0.8);
            log('Reimu ' + id + ' was rudely awakened by damage!');
        }
    });

    log('loaded; Reimu daily routine registered.');
    if (typeof global !== 'undefined') {
        global.reimuRoutine = {
            triggerSweep: function (entity, server) {
                var id = entity.uuid.toString();
                var state = ensureState(id);
                var currentTick = server.tickCount;
                var donation = getTargetLocation(id, DONATION_LOCATION_NAME) || getTargetLocation(id, HOME_LOCATION_NAME);
                if (!donation) return { success: false, message: '未找到赛钱箱位置！' };
                state.phase = 'traveling_chore';
                state.target = donation;
                state.travelDeadline = currentTick + 500;
                state.stuckCheckTick = 0;
                state.stuckCount = 0;
                if (entity.navigation) entity.navigation.moveTo(donation.x, donation.y, donation.z, 1.0);
                return { success: true, message: '已强制触发灵梦打扫日常！' };
            },
            triggerRest: function (entity, server) {
                var id = entity.uuid.toString();
                var state = ensureState(id);
                var currentTick = server.tickCount;
                var bedroom = getTargetLocation(id, BEDROOM_LOCATION_NAME);
                if (!bedroom) return { success: false, message: '未找到寝室位置！' };
                state.phase = 'traveling_rest';
                state.target = bedroom;
                state.travelDeadline = currentTick + 500;
                state.stuckCheckTick = 0;
                state.stuckCount = 0;
                if (entity.navigation) entity.navigation.moveTo(bedroom.x, bedroom.y, bedroom.z, 1.0);
                return { success: true, message: '已强制触发灵梦就寝休息！' };
            },
            triggerStroll: function (entity, server) {
                var id = entity.uuid.toString();
                var state = ensureState(id);
                var currentTick = server.tickCount;
                var anchor = getTargetLocation(id, DONATION_LOCATION_NAME) || getTargetLocation(id, HOME_LOCATION_NAME);
                var floorY = anchor ? Math.round(anchor.y) : Math.round(entity.y);
                var shrineX = anchor ? anchor.x : entity.x;
                var shrineZ = anchor ? anchor.z : entity.z;
                var target = findSmartStrollTarget(entity, id, floorY, shrineX, shrineZ);
                if (!target) return { success: false, message: '未找到合适闲逛目标点！' };
                state.phase = 'strolling';
                state.strollTarget = target;
                state.strollDeadline = currentTick + 260;
                state.stuckCheckTick = currentTick;
                state.stuckCount = 0;
                if (entity.navigation) entity.navigation.moveTo(target.x, target.y, target.z, 0.75);
                return { success: true, message: '已强制触发灵梦智能闲逛到 (' + target.x + ', ' + target.y + ', ' + target.z + ')！' };
            },
            getStatus: function (entity) {
                var id = entity.uuid.toString();
                var state = reimuStates[id] || {};
                return {
                    phase: state.phase || 'idle',
                    choreDoneDay: state.choreDoneDay,
                    restDoneDay: state.restDoneDay,
                    target: state.target,
                    strollTarget: state.strollTarget
                };
            },
            reset: function (entity) {
                var id = entity.uuid.toString();
                delete reimuStates[id];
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
