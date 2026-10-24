// priority: 10
/**
 * CreatureChat Reimu Debug Command
 * Provides in-game developer commands to inspect, force trigger, and reset Reimu state machines.
 *
 * Usage:
 *   /cchat debug reimu <action> [uuid]
 *   /cchat debug reimu <uuid> <action>
 *
 * Supported Actions:
 *   - status:    Print full state report (feed CD, routine phase, task, tags, registered locations)
 *   - cook:      Force trigger kitchen cooking state machine
 *   - meal:      Eat existing backpack food without starting cooking
 *   - sweep:     Force trigger sweeping chore state machine
 *   - rest:      Force trigger night rest state machine
 *   - stroll:    End routine navigation and release MOVE to native YH AI
 *   - stop:      Stop current task and stand still
 *   - reset:     Clear all tasks, tags, and markers
 */

(function () {
    const ACTION_SUGGESTIONS = [
        'status',
        'motion',
        'adventure',
        'cook',
        'meal',
        'sweep',
        'rest',
        'stroll',
        'stop',
        'reset',
        'pray',
        'ema_prayer'
    ];

    const KNOWN_ACTIONS = {
        'status': true,
        'motion': true,
        'adventure': true,
        'cook': true,
        'meal': true,
        'sweep': true,
        'rest': true,
        'stroll': true,
        'stop': true,
        'reset': true,
        'pray': true,
        'ema_prayer': true
    };

    function tellConsole(source, message) {
        var Component = Java.loadClass('net.minecraft.network.chat.Component');
        source.sendSuccess(function () { return Component.literal(message); }, false);
    }

    // Buffer one complete command result; never infer report boundaries from
    // packet timing, and never retain a target UUID between players/commands.
    function executeDebug(ctx, arg1, arg2) {
        var source = ctx.getSource();
        var report = { lines: [], uuid: '', view: 'status', action: 'status' };
        var result = 0;
        try {
            result = runDebug(source, arg1, arg2, report);
        } catch (error) {
            report.lines.push('§c[ReimuDebug] 诊断失败: ' + error);
            console.error('[ReimuDebug] ' + error);
        }
        var player = source.getPlayer ? source.getPlayer() : null;
        if (player) {
            // 核心修复: 仅当是 status/motion 诊断时才打开 ldlib 面板；如果是动作调试 (cook/meal/sweep/rest 等) 绝不弹面板挡屏，直接在聊天栏播报并播放动作！
            var isDiagnosticOnly = (report.action === 'status' || report.action === 'motion');
            if (isDiagnosticOnly && global.cchatDiag && typeof global.cchatDiag.sendPanel === 'function') {
                global.cchatDiag.sendPanel(player, null,
                    report.view === 'motion' ? '灵梦移动诊断' : '灵梦状态与调试',
                    report.lines, report.uuid, report.view);
            } else {
                report.lines.forEach(function (line) { player.tell(line); });
            }
        } else {
            report.lines.forEach(function (line) { tellConsole(source, line); });
        }
        return result;
    }

    function getNearbyReimuUuids(source) {
        var list = [];
        try {
            var player = source.getPlayer ? source.getPlayer() : null;
            var level = player ? player.level : (source.getLevel ? source.getLevel() : null);
            if (!level) return list;
            var entities = level.getEntities();
            var size = (typeof entities.size === 'function') ? entities.size() : entities.length;
            for (var i = 0; i < size; i++) {
                var e = (typeof entities.get === 'function') ? entities.get(i) : entities[i];
                if (!e) continue;
                var typeStr = String(e.type || '');
                if (typeStr.indexOf('shrine_maiden') !== -1 || typeStr.indexOf('reimu') !== -1) {
                    list.push(e.uuid.toString());
                }
            }
        } catch (e) {}
        return list;
    }

    var globalCommandArgs = null;

    function readStringArg(ctx, name) {
        try {
            if (typeof Arguments !== 'undefined' && Arguments.STRING && typeof Arguments.STRING.getResult === 'function') {
                return String(Arguments.STRING.getResult(ctx, name));
            }
        } catch (e1) {}
        try {
            if (globalCommandArgs && globalCommandArgs.STRING && typeof globalCommandArgs.STRING.getResult === 'function') {
                return String(globalCommandArgs.STRING.getResult(ctx, name));
            }
        } catch (e2) {}
        try {
            var val = ctx.getArgument(name, Java.loadClass('java.lang.String'));
            if (val != null) return String(val);
        } catch (e3) {}
        return null;
    }

    function suggestActionsAndUuids(ctx, builder) {
        ACTION_SUGGESTIONS.forEach(function (a) {
            builder.suggest(a);
        });
        try {
            var uuids = getNearbyReimuUuids(ctx.getSource());
            uuids.forEach(function (u) {
                builder.suggest(u);
            });
        } catch (e) {}
        return builder.buildFuture();
    }

    function suggestArg2(ctx, builder) {
        var arg1 = '';
        try {
            arg1 = readStringArg(ctx, 'arg1');
            if (arg1) arg1 = String(arg1).trim().toLowerCase();
        } catch (e) {}

        if (arg1 && KNOWN_ACTIONS[arg1]) {
            // arg1 是动作，arg2 建议实体 UUID
            try {
                var uuids = getNearbyReimuUuids(ctx.getSource());
                uuids.forEach(function (u) {
                    builder.suggest(u);
                });
            } catch (e) {}
        } else {
            // arg1 是 UUID 或其它，arg2 建议可用动作列表
            ACTION_SUGGESTIONS.forEach(function (a) {
                builder.suggest(a);
            });
        }
        return builder.buildFuture();
    }

    function findTargetReimu(source, targetUuid) {
        var player = null;
        try { player = source.getPlayer ? source.getPlayer() : null; } catch (e) {}
        var level = player ? player.level : (source.getLevel ? source.getLevel() : null);
        if (!level) return null;

        // 1. An explicit UUID must resolve; never silently fall back to a different NPC.
        if (targetUuid) {
            try {
                var UUIDClass = Java.loadClass('java.util.UUID');
                var parsedUuid = UUIDClass.fromString(targetUuid);
                var found = level.getEntity(parsedUuid);
                if (found && String(found.type) === 'youkaishomecoming:shrine_maiden') return found;
            } catch (e) {}
            return null;
        }

        // 2. Find nearest shrine_maiden within 64 blocks of source
        var px = player ? player.x : (source.getPosition ? source.getPosition().x : 0);
        var py = player ? player.y : (source.getPosition ? source.getPosition().y : 0);
        var pz = player ? player.z : (source.getPosition ? source.getPosition().z : 0);

        var entities = null;
        try {
            entities = level.getEntities();
        } catch (e) {}
        if (!entities) return null;

        var nearest = null;
        var minDSq = 64.0 * 64.0;
        var size = (typeof entities.size === 'function') ? entities.size() : entities.length;

        for (var i = 0; i < size; i++) {
            var e = (typeof entities.get === 'function') ? entities.get(i) : entities[i];
            if (!e) continue;
            var typeStr = String(e.type || '');
            if (typeStr.indexOf('shrine_maiden') !== -1 || typeStr.indexOf('reimu') !== -1) {
                var dx = Number(e.x) - px;
                var dy = Number(e.y) - py;
                var dz = Number(e.z) - pz;
                var dSq = dx * dx + dy * dy + dz * dz;
                if (dSq < minDSq) {
                    minDSq = dSq;
                    nearest = e;
                }
            }
        }
        return nearest;
    }

    function motionReport(reimu) {
        function component(vector, axis) {
            try {
                var value = vector[axis];
                if (typeof value === 'function') value = value.call(vector);
                var number = parseFloat(value);
                return isFinite(number) && !isNaN(number) ? number : null;
            } catch (ignored) { return null; }
        }

        function nameOf(value) {
            try { return String(value.getClass().getSimpleName()); } catch (ignored) { return 'unknown'; }
        }

        var lines = [];
        var mode = global.reimuMode && global.reimuMode.getStatus
            ? global.reimuMode.getStatus(reimu, { tickCount: 0 }) : {};
        var motion = reimu.getDeltaMovement ? reimu.getDeltaMovement() : null;
        var vx = component(motion, 'x');
        var vy = component(motion, 'y');
        var vz = component(motion, 'z');
        var speed = vx === null || vy === null || vz === null
            ? null : Math.sqrt(vx * vx + vy * vy + vz * vz);
        var navigation = null;
        var controller = null;
        try { navigation = reimu.getNavigation ? reimu.getNavigation() : reimu.navigation; } catch (ignoredNav) {}
        try { controller = reimu.getMoveControl ? reimu.getMoveControl() : reimu.moveControl; } catch (ignoredControl) {}

        lines.push('§6========== [灵梦移动诊断] ==========');
        lines.push('§e模式: §f' + (mode.mode || 'unknown') + ' §7| companion=' + (mode.companionId || 'none'));
                var candInfo = 'candW=' + (mode.walkCandidateTicks || 0) + ', candF=' + (mode.flightCandidateTicks || 0);
        if (mode.flightCandidateReason) candInfo += ' [' + mode.flightCandidateReason + ']';
        lines.push('§e姿态模式: §f' + (mode.locomotion || 'FLIGHT') + ' §7(latch=' + (mode.walkLatchTicks || 0) + ', ' + candInfo + ') §7| isFlying=' + mode.isFlying + ' §7| noGravity=' + (reimu.isNoGravity ? reimu.isNoGravity() : 'unknown'));
        if (mode.lastTransition) {
            var lt = mode.lastTransition;
            var dtStr = lt.timestamp ? (((Date.now() - lt.timestamp) / 1000).toFixed(1) + 's前') : 'tick ' + lt.tick;
            lines.push('§e最近切换: §a' + lt.from + ' §7-> §b' + lt.to + ' §7| 原因: §f' + lt.reason + ' §7(' + dtStr + ') §8' + JSON.stringify(lt.details || {}));
        }        lines.push('§eNavigation: §f' + nameOf(navigation) + ' §7| done=' + (navigation && navigation.isDone ? navigation.isDone() : 'unknown'));
        lines.push('§eMoveControl: §f' + nameOf(controller) + ' §7| operation=' + (controller && controller.getOperation ? controller.getOperation() : 'unknown'));
        lines.push('§e速度向量: §b(' + vx + ', ' + vy + ', ' + vz + ') §7| 总速=' + speed);

        var selector = null;
        var goals = null;
        try {
            selector = reimu.goalSelector || (reimu.getGoalSelector ? reimu.getGoalSelector() : null);
            if (selector && selector.getAvailableGoals) goals = selector.getAvailableGoals();
            else if (selector && selector.m_148105_) goals = selector.m_148105_();
        } catch (ignored) {}
        var activeGoals = [];
        try {
            var iterator = goals.iterator();
            while (iterator.hasNext()) {
                var wrapped = iterator.next();
                var running = wrapped.isRunning ? wrapped.isRunning()
                    : (wrapped.m_8056_ ? wrapped.m_8056_() : false);
                if (!running) continue;
                var goal = wrapped.getGoal ? wrapped.getGoal()
                    : (wrapped.m_26015_ ? wrapped.m_26015_() : wrapped.goal);
                var goalName = nameOf(goal);
                var flags = [];
                try {
                    var flagIterator = goal.getFlags().iterator();
                    while (flagIterator.hasNext()) flags.push(String(flagIterator.next()));
                } catch (ignoredFlags) {}
                activeGoals.push(goalName + '[' + flags.join(',') + ']');
            }
        } catch (ignoredGoals) {}
        lines.push('§e运行中的 Goal: §f' + (activeGoals.length ? activeGoals.join('; ') : '无/读取失败'));

        var coords = [reimu.getX ? reimu.getX() : reimu.x,
            reimu.getY ? reimu.getY() : reimu.y,
            reimu.getZ ? reimu.getZ() : reimu.z];
        lines.push('§e坐标: §f' + coords.join(', '));
        lines.push('§7请站着不动运行一次，再持续走/飞 5 秒后再运行一次；比较坐标与速度向量。');
        lines.push('§6================================');
        return lines;
    }

    function runDebug(source, arg1, arg2, report) {
        function tell(unusedSource, message) { report.lines.push(String(message)); }
        var server = source.getServer ? source.getServer() : null;
        if (!server && source.server) server = source.server;

        var a1 = (arg1 ? String(arg1).trim() : '').toLowerCase();
        var a2 = (arg2 ? String(arg2).trim() : '').toLowerCase();

        var targetUuid = null;
        var action = 'status';

        if (a1 && KNOWN_ACTIONS[a1]) {
            action = a1;
            if (a2) targetUuid = a2;
        } else if (a1) {
            targetUuid = a1;
            if (a2 && !KNOWN_ACTIONS[a2]) {
                tell(source, '§c[ReimuDebug] 未知动作：' + a2 + '；可用动作：' + ACTION_SUGGESTIONS.join(', '));
                return 0;
            }
            if (a2) action = a2;
        }

        report.uuid = targetUuid || '';
        report.action = action;
        report.view = action === 'motion' ? 'motion' : 'status';
        var reimu = findTargetReimu(source, targetUuid);
        if (!reimu) {
            tell(source, '§c[ReimuDebug] 未在附近 64 格内找到博丽灵梦实体（youkaishomecoming:shrine_maiden）！');
            return 0;
        }

        var id = reimu.uuid.toString();
        report.uuid = id;

        switch (action) {
            case 'motion':
                try {
                    motionReport(reimu).forEach(function (line) { tell(source, line); });
                } catch (eMotion) {
                    tell(source, '§c[ReimuDebug] motion 诊断失败: ' + eMotion);
                }
                break;

            case 'adventure':
                try {
                    var player = source.getPlayer ? source.getPlayer() : null;
                    if (!player) {
                        tell(source, '§c[ReimuDebug] 必须由玩家执行 adventure 命令！');
                        return 0;
                    }
                    if (global.reimuMode) {
                        var isAdv = global.reimuMode.isAdventureMode(reimu);
                        if (isAdv) {
                            var stopped = global.reimuMode.stopAdventure(reimu, server);
                            tell(source, stopped ? '§a[ReimuDebug] 已让博丽灵梦退出外出冒险，返回神社常态！' : '§c[ReimuDebug] 返程尚未完成，请检查真实神社坐标与传送回执；引擎将继续重试。');
                        } else {
                            var started = global.reimuMode.startAdventure(reimu, player);
                            tell(source, started && started.success ? '§a[ReimuDebug] 已为玩家强制拉起博丽灵梦外出同行冒险（御空飞行跟随）！' : '§c[ReimuDebug] 同行启动失败：' + (started && started.reason || 'unknown'));
                        }
                    } else {
                        tell(source, '§c[ReimuDebug] reimuMode 尚未就绪！');
                    }
                } catch (eAdv) {
                    tell(source, '§c[ReimuDebug] adventure 触发异常: ' + eAdv);
                }
                break;
            case 'cook':
                try {
                    if (global.reimuFeed && global.reimuFeed.triggerCooking) {
                        var res = global.reimuFeed.triggerCooking(reimu, server);
                        tell(source, (res.success ? '§a' : '§c') + '[ReimuDebug] ' + (res.message || (res.success ? '指令执行成功' : '指令执行失败')));
                    } else {
                        tell(source, '§c[ReimuDebug] reimuFeed.triggerCooking 尚未就绪！');
                    }
                } catch (eCook) {
                    tell(source, '§c[ReimuDebug] cook 触发异常: ' + eCook);
                }
                break;

            case 'meal':
                try {
                    if (global.reimuFeed && global.reimuFeed.triggerMeal) {
                        var res = global.reimuFeed.triggerMeal(reimu, server);
                        tell(source, (res.success ? '§a' : '§c') + '[ReimuDebug] ' + (res.message || (res.success ? '指令执行成功' : '指令执行失败')));
                    } else {
                        tell(source, '§c[ReimuDebug] reimuFeed.triggerMeal 尚未就绪！');
                    }
                } catch (eMeal) {
                    tell(source, '§c[ReimuDebug] meal 触发异常: ' + eMeal);
                }
                break;

            case 'sweep':
                try {
                    if (global.reimuRoutine && global.reimuRoutine.triggerSweep) {
                        var res = global.reimuRoutine.triggerSweep(reimu, server);
                        tell(source, (res.success ? '§a' : '§c') + '[ReimuDebug] ' + (res.message || (res.success ? '指令执行成功' : '指令执行失败')));
                    } else {
                        tell(source, '§c[ReimuDebug] reimuRoutine.triggerSweep 尚未就绪！');
                    }
                } catch (eSweep) {
                    tell(source, '§c[ReimuDebug] sweep 触发异常: ' + eSweep);
                }
                break;

            case 'rest':
                try {
                    if (global.reimuRoutine && global.reimuRoutine.triggerRest) {
                        var res = global.reimuRoutine.triggerRest(reimu, server);
                        tell(source, (res.success ? '§a' : '§c') + '[ReimuDebug] ' + (res.message || (res.success ? '指令执行成功' : '指令执行失败')));
                    } else {
                        tell(source, '§c[ReimuDebug] reimuRoutine.triggerRest 尚未就绪！');
                    }
                } catch (eRest) {
                    tell(source, '§c[ReimuDebug] rest 触发异常: ' + eRest);
                }
                break;

            case 'stroll':
                try {
                    if (global.reimuRoutine && global.reimuRoutine.triggerStroll) {
                        var res = global.reimuRoutine.triggerStroll(reimu, server);
                        tell(source, (res.success ? '§a' : '§c') + '[ReimuDebug] ' + (res.message || (res.success ? '指令执行成功' : '指令执行失败')));
                    } else {
                        tell(source, '§c[ReimuDebug] reimuRoutine.triggerStroll 尚未就绪！');
                    }
                } catch (eStroll) {
                    tell(source, '§c[ReimuDebug] stroll 触发异常: ' + eStroll);
                }
                break;

            case 'pray':
            case 'ema_prayer':
                try {
                    // 1. 寻找绘马架 (竹悬挂告示牌 POI)
                    var targetLoc = null;
                    if (global.cchatLocation && global.cchatLocation.getLocation) {
                        targetLoc = global.cchatLocation.getLocation(reimu.uuid.toString(), '博丽神社/绘马挂架');
                    }
                    if (!targetLoc && global.cchatLocation && global.cchatLocation.solveDining) {
                        var found = global.cchatLocation.solveDining(reimu.level, { x: reimu.x, y: reimu.y, z: reimu.z }, 24);
                        if (found) targetLoc = found.standPos;
                    }

                    // 2. 实体位态控制: 停止当前移动并站定
                    if (reimu.navigation) reimu.navigation.stop();
                    if (reimu.tags) reimu.tags.add('cchat_waiting');

                    // 3. 播放 YSM 动画 Preset: shake_the_ceremonial_wand
                    if (typeof global !== 'undefined') {
                        if (global.cchatYsm && global.cchatYsm.applyPreset) {
                            global.cchatYsm.applyPreset(reimu, 'youkaishomecoming:shake_the_ceremonial_wand');
                        }
                    }

                    // 4. 定点叙事台词触发
                    if (global.cchatNarrative && global.cchatNarrative.triggerPoint) {
                        global.cchatNarrative.triggerPoint('POINT_EMA_PRAYER', reimu, null, {
                            fallbackKey: 'EMA_PRAYER_QUOTES',
                            summary: '在绘马挂架前轻轻摇动御币祈愿'
                        });
                    } else if (global.reimuSay) {
                        global.reimuSay(reimu, '愿幻想乡今日也平静安宁……（轻轻摇动御币）');
                    }

                    tell(source, '§a[ReimuDebug] ⚡ 成功触发【绘马祈愿 / 摇动御币】实机演练！');
                } catch (ePray) {
                    tell(source, '§c[ReimuDebug] pray 触发异常: ' + ePray);
                }
                break;

            case 'stop':
                try {
                    if (reimu.navigation) reimu.navigation.stop();
                    if (reimu.tags) reimu.tags.add('cchat_waiting');
                    tell(source, '§e[ReimuDebug] 已让灵梦原地站定 (Standstill)！');
                } catch (e) {
                    tell(source, '§c[ReimuDebug] 站定失败: ' + e);
                }
                break;

            case 'reset':
                if (global.reimuFeed && global.reimuFeed.reset) global.reimuFeed.reset(reimu);
                if (global.reimuRoutine && global.reimuRoutine.reset) global.reimuRoutine.reset(reimu);
                if (global.reimuMode && global.reimuMode.reset) global.reimuMode.reset(reimu);
                try {
                    if (reimu.tags) {
                        reimu.tags.remove('cchat_waiting');
                        reimu.tags.remove('cchat_reimu_cooking');
                        reimu.tags.remove('cchat_reimu_resting');
                    }
                } catch (e) {}
                tell(source, '§a[ReimuDebug] 灵梦状态机已全部重置！');
                break;

            case 'status':
            default:
                var feedStatus = (global.reimuFeed && global.reimuFeed.getStatus) ? global.reimuFeed.getStatus(reimu, server) : {};
                var routineStatus = (global.reimuRoutine && global.reimuRoutine.getStatus) ? global.reimuRoutine.getStatus(reimu) : {};
                var modeStatus = (global.reimuMode && global.reimuMode.getStatus) ? global.reimuMode.getStatus(reimu, server) : {};

                var posStr = Math.floor(reimu.x) + ', ' + Math.floor(reimu.y) + ', ' + Math.floor(reimu.z);
                var tagsStr = (reimu.tags) ? reimu.tags.toArray().join(', ') : '无';

                tell(source, '§6========== [博丽灵梦 状态机调试面板] ==========');
                tell(source, '§eUUID: §f' + id);
                tell(source, '§e当前坐标: §b' + posStr + ' §7(朝向: ' + Math.round(reimu.yRot || 0) + '°)');
                tell(source, '§e外层模式: §f' + (modeStatus.mode || 'SHRINE')
                    + ' §7| 跟随玩家: §f' + (modeStatus.companionId || '无')
                    + ' §7| 无人返程倒计时: §f' + (modeStatus.noPlayerReturnTicks >= 0 ? Math.ceil(modeStatus.noPlayerReturnTicks / 20) + '秒' : '未启动'));
                tell(source, '§e饱食CD: §f' + (feedStatus.feedCD || 0) + ' ticks §7| 本轮饭点标记: §f' + (feedStatus.marker || '无'));
                var spirit = feedStatus.spirit || {};
                tell(source, '§e灵力: §d' + (spirit.value || 0)
                    + ' §7| 最近一餐: §f' + (spirit.lastMealScore || 0)
                    + ' §7| 最佳一餐: §b' + (spirit.bestMealScore || 0)
                    + ' §7| 累计获得: §f' + (spirit.totalEarned || 0));
                if (spirit.lastMealScore > 0) {
                    tell(source, '§e最近供餐: §a' + ((spirit.lastCombinations || []).join('＋') || '普通用餐')
                        + ' §7| ' + ((spirit.lastCategoryLabels || []).join('、') || '其他')
                        + ' §7(高分餐阈值: ' + (spirit.highScoreThreshold || 100) + ')');
                }
                tell(source, '§e烹饪/进餐任务: §a' + (feedStatus.task ? JSON.stringify(feedStatus.task) : '空闲 (无任务)'));
                tell(source, '§e进食宿主绑定: §f' + (feedStatus.engine_bound ? '已绑定' : '未绑定') + ' §7| 运行: ' + (feedStatus.run_id || '无'));
                if (global.cchatReimuEngine && global.cchatReimuEngine.status) {
                    var engineStatus = global.cchatReimuEngine.status();
                    tell(source, '§e调度器: §f' + (engineStatus.loaded ? '已加载' : '未加载')
                        + ' §7| Generation ' + (engineStatus.generation == null ? '无' : engineStatus.generation)
                        + ' | ' + (engineStatus.paused ? '自动调度暂停' : '自动调度开启'));
                    ['source_meal', 'source_cooking'].forEach(function (key) {
                        var status = global.cchatReimuEngine.status(key, reimu), run = status.run;
                        if (!run) return;
                        tell(source, '§e最近进餐 FSM: §f' + run.id + ' §7| ' + run.stage_key + ' | ' + run.status + ' | ' + (run.reason || '运行中'));
                        if (run.last_failure && run.last_failure.reason !== 'fallback')
                            tell(source, '§c最近失败节点: §f' + run.last_failure.stage + ' §7| ' + run.last_failure.reason);
                    });
                }
                tell(source, '§e日常行为阶段: §d' + (routineStatus.phase || 'idle') + ' §7(打扫完成日: ' + (routineStatus.choreDoneDay || '无') + ', 就寝完成日: ' + (routineStatus.restDoneDay || '无') + ')');
                tell(source, '§e日常 MOVE 请求（脚本记录）: §f' + (routineStatus.movementLocked ? '禁用 MOVE' : '未申请'));
                if (global.cchatDirectorRuntime && global.cchatDirectorRuntime.actorState) {
                    var director = global.cchatDirectorRuntime, actorState = director.actorState(id);
                    tell(source, '§e引擎身体占用: §f' + (actorState.body_owner || actorState.body_owner_record || '无') + ' §7| ' + (actorState.conflict || '可用'));
                    director.monitorRuns().filter(function (run) { return actorState.active_run_ids.indexOf(run.id) >= 0; }).forEach(function (run) {
                        tell(source, '§e活跃 FSM: §f' + run.id + ' §7| ' + run.asset_id + ' | ' + run.stage_key + ' | ' + run.status);
                    });
                    if (actorState.story_owner) tell(source, '§e剧情任务模式: §f' + actorState.story_owner);
                }
                tell(source, '§e活跃标签 (Tags): §7[' + tagsStr + ']');
                if (feedStatus.kitchen) {
                    tell(source, '§e厨房位置: §2' + feedStatus.kitchen.x + ', ' + feedStatus.kitchen.y + ', ' + feedStatus.kitchen.z + ' §7(锅: ' + Math.floor(feedStatus.kitchen.potPos.x) + ',' + Math.floor(feedStatus.kitchen.potPos.y) + ',' + Math.floor(feedStatus.kitchen.potPos.z) + ')');
                } else {
                    tell(source, '§e厨房位置: §c未检测到');
                }
                if (feedStatus.dining) {
                    tell(source, '§e餐桌位置: §2' + feedStatus.dining.x + ', ' + feedStatus.dining.y + ', ' + feedStatus.dining.z);
                } else {
                    tell(source, '§e餐桌位置: §c未检测到');
                }
                tell(source, '§6================================================');
                break;
        }

        return 1;
    }

    function buildBranch(commands, args, event, rootNode) {
        // 纯参数化命令树：/cmd [arg1] [arg2]，避免 literal action 指令树造成的歧义与报错
        rootNode.then(
            commands.argument('arg1', args.STRING.create(event))
                .suggests(function (ctx, builder) {
                    return suggestActionsAndUuids(ctx, builder);
                })
                .executes(function (ctx) {
                    return executeDebug(ctx, readStringArg(ctx, 'arg1'), null);
                })
                .then(
                    commands.argument('arg2', args.STRING.create(event))
                        .suggests(function (ctx, builder) {
                            return suggestArg2(ctx, builder);
                        })
                        .executes(function (ctx) {
                            return executeDebug(ctx, readStringArg(ctx, 'arg1'), readStringArg(ctx, 'arg2'));
                        })
                )
        );
    }

    ServerEvents.commandRegistry(function (event) {
        var commands = event.getCommands();
        var args = event.getArguments();
        globalCommandArgs = args;

        // /cchat debug reimu ...
        var reimuNode = commands.literal('reimu')
            .executes(function (ctx) {
                return executeDebug(ctx, null, null);
            });
        buildBranch(commands, args, event, reimuNode);

        event.register(
            commands.literal('reimumotion')
                .executes(function (ctx) { return executeDebug(ctx, 'motion', null); })
                .then(commands.argument('uuid', args.STRING.create(event))
                    .executes(function (ctx) {
                        return executeDebug(ctx, 'motion', readStringArg(ctx, 'uuid'));
                    }))
        );

        event.register(
            commands.literal('cchat')
                .then(commands.literal('debug')
                    .then(reimuNode)
                )
        );

    });

    function openDebug(player, action, uuid) {
        return executeDebug({ getSource: function () { return player.createCommandSourceStack(); } }, action, uuid);
    }

    global.reimuDebug = {
        openReport: function (player, view, uuid) {
            return openDebug(player, view === 'motion' ? 'motion' : 'status', uuid);
        }
    };

    if (typeof NetworkEvents !== 'undefined' && NetworkEvents.dataReceived) {
        NetworkEvents.dataReceived('cchat:reimu_debug_action', function (event) {
            var data = event.getData();
            var action = String(data.getString('action'));
            var uuid = String(data.getString('uuid'));
            if (!event.player || !uuid || ACTION_SUGGESTIONS.indexOf(action) < 0) return;
            openDebug(event.player, action, uuid);
        });
    }

    function syncCommandsToPlayers(server) {
        try {
            if (!server) return;
            var playerList = server.getPlayerList ? server.getPlayerList() : null;
            if (playerList) {
                var players = playerList.getPlayers ? playerList.getPlayers() : [];
                var size = (typeof players.size === 'function') ? players.size() : players.length;
                for (var i = 0; i < size; i++) {
                    var p = (typeof players.get === 'function') ? players.get(i) : players[i];
                    if (p && server.getCommands && server.getCommands().sendCommands) {
                        server.getCommands().sendCommands(p);
                    }
                }
            }
        } catch (e) {}
    }

    var syncedClientCommands = false;
    ServerEvents.tick(function (event) {
        if (!syncedClientCommands) {
            syncedClientCommands = true;
            syncCommandsToPlayers(event.server);
        }
    });
})();
