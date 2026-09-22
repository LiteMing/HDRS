// SPDX-License-Identifier: MIT
// CreatureChat & NPC State Machine Diagnostics - Server Data Provider
// Exports read-only FSM facts to client UI (LDLib) and debug command.

(function () {
    function collectDiagnostics(server) {
        var list = [];
        var currentTick = server ? server.tickCount : 0;

        // 1. 灵梦用餐与下厨状态机 (Reimu Feed / Cook)
        if (typeof global !== 'undefined' && global.reimuFeed && typeof global.reimuFeed.getTasks === 'function') {
            try {
                var feedTasks = global.reimuFeed.getTasks() || {};
                for (var uuid in feedTasks) {
                    var s = feedTasks[uuid];
                    if (!s) continue;
                    var isCooking = !!(s.phase && s.phase.indexOf('cook') !== -1);
                    var domain = isCooking ? '烹饪下厨 (Cooking)' : '进餐品尝 (Dining)';
                    
                    var targetStr = '无';
                    if (s.targetPos) {
                        targetStr = Math.floor(s.targetPos.x) + ',' + Math.floor(s.targetPos.y) + ',' + Math.floor(s.targetPos.z);
                    } else if (s.diningSpot) {
                        targetStr = Math.floor(s.diningSpot.x) + ',' + Math.floor(s.diningSpot.y) + ',' + Math.floor(s.diningSpot.z);
                    }

                    var heldDesc = '空手';
                    if (s.pending && s.pending.itemId) {
                        heldDesc = s.pending.itemId.replace(/^.+:/, '');
                    } else if (s.lastFoodEaten) {
                        heldDesc = s.lastFoodEaten.replace(/^.+:/, '');
                    }

                    var lastErr = 'NONE';
                    if (s.fallback) lastErr = 'SEAT_FALLBACK_ACTIVE';
                    if (s.lastError) lastErr = String(s.lastError);

                    var tickLeft = 0;
                    if (s.nextActionTick && s.nextActionTick > currentTick) {
                        tickLeft = s.nextActionTick - currentTick;
                    }

                    list.push({
                        id: 'feed_' + uuid,
                        domain: domain,
                        name: '博丽灵梦',
                        uuid: String(uuid),
                        phase: s.phase || 'idle',
                        label: s.label || (isCooking ? '下厨' : '进食'),
                        held: heldDesc,
                        target: targetStr,
                        seated: !!s.seated,
                        fallback: !!s.fallback,
                        stuck: !!(s.handBlockedSinceTick && currentTick - s.handBlockedSinceTick > 100),
                        error: lastErr,
                        tickLeft: tickLeft
                    });
                }
            } catch (e1) {
                console.warn('[CChatDiag] Error collecting feed tasks: ' + e1);
            }
        }

        // 2. 灵梦日常作息状态机 (Daily Routine)
        if (typeof global !== 'undefined' && global.reimuRoutine && typeof global.reimuRoutine.getAllStates === 'function') {
            try {
                var routineStates = global.reimuRoutine.getAllStates() || {};
                for (var rUuid in routineStates) {
                    var r = routineStates[rUuid];
                    if (!r) continue;

                    var rTargetStr = '无';
                    if (r.target) {
                        rTargetStr = Math.floor(r.target.x) + ',' + Math.floor(r.target.y) + ',' + Math.floor(r.target.z);
                    }

                    var rTickLeft = 0;
                    if (r.travelDeadline && r.travelDeadline > currentTick) {
                        rTickLeft = r.travelDeadline - currentTick;
                    }

                    list.push({
                        id: 'routine_' + rUuid,
                        domain: '日常作息 (Routine)',
                        name: '博丽灵梦',
                        uuid: String(rUuid),
                        phase: r.phase || 'idle',
                        label: r.phase === 'resting' ? '就寝' : (r.phase === 'traveling_rest' ? '前往卧室' : (r.phase === 'traveling_chore' ? '前往赛钱箱' : (r.phase === 'sweeping' ? '打扫' : '闲逛'))),
                        held: r.phase === 'sweeping' ? '扫帚' : '无',
                        target: rTargetStr,
                        seated: r.phase === 'resting',
                        fallback: false,
                        stuck: (r.stuckCount || 0) > 2,
                        error: r.lastError || 'NONE',
                        tickLeft: rTickLeft
                    });
                }
            } catch (e2) {
                console.warn('[CChatDiag] Error collecting routine tasks: ' + e2);
            }
        }

        return {
            serverTick: currentTick,
            tasks: list
        };
    }

    // 注册指令 /cchat status 与 /cchat diag
    if (typeof ServerEvents !== 'undefined' && ServerEvents.commandRegistry) {
        ServerEvents.commandRegistry(function (event) {
            var Commands = event.commands;
            event.register(Commands.literal('cchat')
                .then(Commands.literal('status')
                    .executes(function (ctx) {
                        var player = null;
                        try { player = ctx.source.player; } catch (e) {}
                        var server = Utils.server;
                        var diag = collectDiagnostics(server);

                        if (player) {
                            player.sendData('cchat:fsm_diag_data', { json: JSON.stringify(diag) });
                            player.tell(Component.green('[CChat] ').append(Component.white('已唤出状态机监测看板（监测到 ' + diag.tasks.length + ' 个状态机）。')));
                        } else {
                            console.info('[CChatDiag] Server Tick ' + diag.serverTick + ' | Active Tasks: ' + diag.tasks.length);
                            diag.tasks.forEach(function (t) {
                                console.info('  - [' + t.domain + '] ' + t.name + ' phase=' + t.phase + ' target=' + t.target + ' err=' + t.error);
                            });
                        }
                        return 1;
                    })
                )
                .then(Commands.literal('diag')
                    .executes(function (ctx) {
                        var player = null;
                        try { player = ctx.source.player; } catch (e) {}
                        var server = Utils.server;
                        var diag = collectDiagnostics(server);
                        if (player) {
                            player.sendData('cchat:fsm_diag_data', { json: JSON.stringify(diag) });
                        }
                        return 1;
                    })
                )
            );
        });
    }

    // 客户端主动拉取诊断数据包
    if (typeof NetworkEvents !== 'undefined' && NetworkEvents.dataReceived) {
        NetworkEvents.dataReceived('cchat:request_fsm_diag', function (event) {
            if (!event || !event.player) return;
            var server = Utils.server;
            var diag = collectDiagnostics(server);
            event.player.sendData('cchat:fsm_diag_data', { json: JSON.stringify(diag) });
        });
    }

    // 导出全局采集函数便于其他脚本直接读取
    if (typeof global !== 'undefined') {
        global.collectFsmDiagnostics = collectDiagnostics;
    }
})();
