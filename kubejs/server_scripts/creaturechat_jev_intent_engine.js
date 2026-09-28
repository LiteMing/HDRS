// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Universal Dynamic Jev Intent Engine & Orthogonal FSM Lifecycle
// 架构遵循 docs/ARCHITECTURE.md 北极星原则与 1.1.0 具身认知管线：
// 1. 彻底解耦业务硬编码：动态参数化模板，支持做饭、扫地、看书等任意状态机注册；
// 2. 主 LLM 零参数负担契约：主模型仅在需要动作时输出 %%action%%，由 Jev 结合台词终审派发具体动作；
// 3. 原生对齐 LLMCore ACTION_DECISION Purpose 路由。

(function () {
    'use strict';

    var helper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie ? com.owlmaddie.events.KubeJSEventHelper : null);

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
            var lvl = (player && player.level) ? player.level : (entity ? entity.level : null);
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
        debug: true
    };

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
            if (!entity) return;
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
        },

        // 原子操作 2：进入指定的全新动作
        enterAction: function (entity, player, actionId) {
            if (!entity || !actionId) return;
            log('Executing enterAction [' + actionId + '] on entity: ' + entity.uuid);

            var actionDef = globalActionRegistry[actionId];
            if (actionDef && typeof actionDef.onEnter === 'function') {
                try {
                    actionDef.onEnter(entity, player);
                } catch (e) {
                    console.warn('[cchatFSM] enterAction error for ' + actionId + ': ' + e);
                }
                return;
            }

            log('No handler found for action: ' + actionId);
        },

        // 正交状态转移执行器
        applyTransition: function (entity, player, plan) {
            if (!plan || !plan.need_transition) return;
            log('Applying Transition: exit_current=' + plan.exit_current + ', enter_action=' + plan.enter_action);

            if (plan.exit_current) {
                this.exitCurrentState(entity);
            }
            if (plan.enter_action) {
                this.enterAction(entity, player, plan.enter_action);
            }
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
                ParticleEmitter.emitCreatureParticle(entity.level, entity, Particles.GIFT_REQUEST_PARTICLE, 0.35, 4);
            }
        } catch (eG) {
            console.warn("[cchatFSM] beginGiftPresentation error: " + eG);
        }
    });

    cchatFSM.registerGlobalAction("SIT_DOWN", "在附近寻找椅子就座休息喝茶，或就地坐下", function (entity, player) {
        if (global.reimuTea && typeof global.reimuTea.sitDown === "function") {
            global.reimuTea.sitDown(entity, player);
        }
    });

    cchatFSM.registerGlobalAction("STAND_UP", "站起身恢复自由行动", function (entity, player) {
        try {
            if (global.reimuTea && typeof global.reimuTea.standUp === "function") {
                global.reimuTea.standUp(entity);
            }
        } catch (eStand) {
            console.warn("[cchatFSM] STAND_UP error: " + eStand);
        }
    });

    cchatFSM.registerGlobalAction("STAND_STILL", "原地停留驻留等待，停止四处走动", function (entity, player) {
        try {
            if (entity) {
                entity.tags.add("cchat_waiting");
                if (entity.navigation) entity.navigation.stop();
            }
        } catch (eWait) {
            console.warn("[cchatFSM] STAND_STILL error: " + eWait);
        }
    });

    cchatFSM.registerGlobalAction("FOLLOW", "跟随玩家一起探险", function (entity, player) {
        try {
            if (shouldTeleportCatchup(entity, player, 24.0)) {
                teleportEntityToPlayer(entity, player);
            }
            if (typeof global !== 'undefined' && global.reimuMode && typeof global.reimuMode.startAdventure === 'function') {
                global.reimuMode.startAdventure(entity, player);
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "FOLLOW", null);
            }
        } catch (eFol) {
            console.warn("[cchatFSM] FOLLOW action failed: " + eFol);
        }
    });

    cchatFSM.registerGlobalAction("UNFOLLOW", "停止跟随玩家，原地恢复自由行动或待命", function (entity, player) {
        try {
            if (typeof global !== 'undefined' && global.reimuMode && typeof global.reimuMode.stopAdventure === 'function') {
                global.reimuMode.stopAdventure(entity, entity.server);
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "UNFOLLOW", null);
            }
        } catch (eUnfol) {
            console.warn("[cchatFSM] UNFOLLOW action failed: " + eUnfol);
        }
    });

    cchatFSM.registerGlobalAction("PROTECT", "紧急赶往/传送至玩家身边保护并援救玩家，迎击敌对目标", function (entity, player) {
        var npcId = String(entity.uuid);
        try {
            if (shouldTeleportCatchup(entity, player, 16.0)) {
                teleportEntityToPlayer(entity, player);
            }
            if (player && entity.lookControl) {
                entity.lookControl.setLookAt(player, 30.0, 30.0);
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, npcId, "PROTECT", null);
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
                global.reimuMode.startAdventure(entity, player);
            }
        } catch (eProt) {
            console.warn("[cchatFSM] PROTECT action failed: " + eProt);
        }
    });

    cchatFSM.registerGlobalAction("UNPROTECT", "解除对玩家的保护警戒状态，停止战斗", function (entity, player) {
        try {
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "UNPROTECT", null);
            }
        } catch (eUnprot) {
            console.warn("[cchatFSM] UNPROTECT action failed: " + eUnprot);
        }
    });

    cchatFSM.registerGlobalAction("SPAR", "与玩家展开友好切磋比试", function (entity, player) {
        try {
            if (shouldTeleportCatchup(entity, player, 20.0)) {
                teleportEntityToPlayer(entity, player);
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "SPAR", null);
            }
        } catch (eSpar) {
            console.warn("[cchatFSM] SPAR action failed: " + eSpar);
        }
    });

    cchatFSM.registerGlobalAction("UNSPAR", "结束/认输切磋比试，收招停手", function (entity, player) {
        try {
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "UNSPAR", null);
            }
        } catch (eUnspar) {
            console.warn("[cchatFSM] UNSPAR action failed: " + eUnspar);
        }
    });

    cchatFSM.registerGlobalAction("FLEE", "惊恐避让/远离当前危险与玩家", function (entity, player) {
        try {
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "FLEE", null);
            }
        } catch (eFlee) {
            console.warn("[cchatFSM] FLEE action failed: " + eFlee);
        }
    });

    cchatFSM.registerGlobalAction("UNFLEE", "停止逃跑，恢复冷静", function (entity, player) {
        try {
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "UNFLEE", null);
            }
        } catch (eUnflee) {
            console.warn("[cchatFSM] UNFLEE action failed: " + eUnflee);
        }
    });

    cchatFSM.registerGlobalAction("STOW_ITEM", "把当前主手持有的物品收回背包，使手保持空手", function (entity, player) {
        try {
            if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.stowItem === "function") {
                var res = global.cchatBackpack.stowItem(entity);
                log("Direct stow executed: " + JSON.stringify(res));
                if (res && res.success) return;
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "cchat:stow_item", "");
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
                if (res && res.success) return;
            }
            var KubeJSEventHelperClass = Java.loadClass("com.owlmaddie.events.KubeJSEventHelper");
            if (KubeJSEventHelperClass && player) {
                KubeJSEventHelperClass.executeBehavior(player, String(entity.uuid), "cchat:hold_item", String(arg || "1"));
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
        var server = getServer();
        if (!server || typeof onResult !== "function") return;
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
                    try {
                        onResult(value == null ? null : String(value).trim(), meta || { requestId: requestId });
                    } catch (callbackError) {
                        console.error('[JevEngine] async callback failed requestId=' + requestId
                            + ': ' + String(callbackError));
                    }
                };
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
                return;
            }
        } catch (eCore) {
            log('[JEV-DATA] dispatch-exception purpose=' + JEV_CONFIG.purpose
                + ' details=' + String(eCore)
                + (eCore && eCore.stack ? ' stack=' + String(eCore.stack) : ''));
        }

        log('[JEV-DATA] dispatch-unavailable purpose=' + JEV_CONFIG.purpose
            + ' reason=runtime-missing-or-not-present');
        onResult(null);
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
                    count: count
                });
                visibleSlot++;
                if (items.length >= 8) break; // 最多展示前8种关键物品，保持选项高度紧凑
            }
        } catch (eB) {}
        return items;
    }

    function buildDiscreteActionMenu(entity, player, activeState) {
        var npcId = entity ? String(entity.uuid) : "";
        var playerId = player ? String(player.uuid) : "";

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
                        cchatFSM.applyTransition(ent, ply, { need_transition: true, exit_current: false, enter_action: "STOW_ITEM" });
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
                        log("Executing HOLD_ITEM: slot=" + it.slot + " poolIndex=" + it.poolIndex + " name=" + it.displayName);
                        if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.holdItem === "function") {
                            var holdRes = global.cchatBackpack.holdItem(ent, { poolIndex: it.poolIndex }, 1, ply);
                            log("HOLD_ITEM result: " + JSON.stringify(holdRes));
                        } else {
                            cchatFSM.applyTransition(ent, ply, { need_transition: true, exit_current: false, enter_action: "HOLD_ITEM" });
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
                            cchatFSM.applyTransition(ent, ply, plan);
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
                                        helper.executeBehavior(ply, String(ent.uuid), "GOTO_POSITION", ln);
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
        var globalCandidates = [
            { id: "PROTECT", desc: "紧急赶往/传送至玩家身边保护并援救玩家，迎击敌对目标" },
            { id: "UNPROTECT", desc: "解除对玩家的保护警戒状态，停止战斗" },
            { id: "FOLLOW", desc: "跟随玩家一起行动探险" },
            { id: "UNFOLLOW", desc: "停止跟随玩家，原地恢复自由行动或待命" },
            { id: "SPAR", desc: "与玩家展开友好切磋比试" },
            { id: "UNSPAR", desc: "结束/认输切磋比试，收招停手" },
            { id: "SIT_DOWN", desc: "在附近椅子就座休息或原地就座" },
            { id: "STAND_UP", desc: "站起身恢复自由行动" },
            { id: "STAND_STILL", desc: "原地驻留待命，停止闲逛走动" },
            { id: "REQUEST_GIFT", desc: "索要/接受玩家手中的礼物或食物" },
            { id: "FLEE", desc: "惊恐避让/远离当前危险与玩家" },
            { id: "UNFLEE", desc: "停止逃跑，恢复冷静" }
        ];

        for (var g = 0; g < globalCandidates.length; g++) {
            (function (gc) {
                var optNo = currIdx;
                optionMap[optNo] = {
                    id: optNo,
                    type: "action",
                    actionId: gc.id,
                    label: gc.desc,
                    apply: function (ent, ply) {
                        var shouldExit = (gc.id === "PROTECT" || gc.id === "FOLLOW" || gc.id === "SPAR" || gc.id === "FLEE" || gc.id === "STAND_UP" || gc.id === "SIT_DOWN");
                        cchatFSM.applyTransition(ent, ply, { need_transition: true, exit_current: shouldExit, enter_action: gc.id });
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
            + "- 主手状态：" + handDesc + "\n"
            + "- 背包概览：" + bpSummary + "\n";
        if (fixtureSummary) {
            prompt += "- 环境感知：" + fixtureSummary + "\n";
        }
        prompt += "\n请根据玩家的发言，从下列候选动作中做出单一选择：\n"
            + optionLines.join("\n") + "\n\n"
            + "严格要求：仅输出唯一匹配的数字编号（如 0、1、2...），禁止任何解释、标点或多余文字！";

        return {
            prompt: prompt,
            optionMap: optionMap
        };
    }

    // =========================================================================
    // 5. 快速快反射执行流 (Pre-Reflex Direct Execution & Zero Chat Pollution)
    // =========================================================================
    
    // =========================================================================
    // 5.5 深度调查与终审管线 (Jev1.5 -> DeepTurn Resolver -> Jev2 Execution)
    // =========================================================================
    function handleInvestigatePipeline(entity, player, message, activeState) {
        var npcId = String(entity.uuid);
        var playerId = String(player ? player.uuid : "");

        // -------------------------------------------------------------
        // Step A: Jev1.5 解析器意图选择 (Jev1.5 Resolver Selector)
        // -------------------------------------------------------------
        var availableResolvers = [
            { id: "cchat:self_inventory", name: "自身背包调查", desc: "只读盘点背包物品名、数量、附魔(如锋利5/保护4)与槽位" },
            { id: "cchat:vision", name: "视野感知调查", desc: "观察视线方向、近处可见实体与方块" }
        ];

        var resolverPrompt = "【Jev1.5 感知调查器选择】\n"
            + "玩家对话：\"" + message + "\"\n"
            + "为查明事实，必须调用一个只读感知解析器(Resolver)。请选择最匹配的选项：\n";
        for (var r = 0; r < availableResolvers.length; r++) {
            resolverPrompt += "[" + r + "] " + availableResolvers[r].name + " (" + availableResolvers[r].id + "): " + availableResolvers[r].desc + "\n";
        }
        resolverPrompt += "\n严格要求：仅输出数字序号(如 0 或 1)，禁止任何多余解释：";

        queryJevModelAsync(resolverPrompt, "玩家：\"" + message + "\"\n选择序号：", function (rawResolverChoice) {
        var selectedResolverIdx = 0;
        var rMatch = rawResolverChoice ? rawResolverChoice.match(/\d+/) : null;
        if (rMatch) {
            selectedResolverIdx = parseInt(rMatch[0], 10);
        }
        if (selectedResolverIdx < 0 || selectedResolverIdx >= availableResolvers.length) {
            selectedResolverIdx = 0;
        }

        var chosenResolver = availableResolvers[selectedResolverIdx];
        log("Jev1.5 Selected Resolver: " + chosenResolver.id + " (" + chosenResolver.name + ")");

        // -------------------------------------------------------------
        // Step B: 同步执行 DeepTurn Resolver 获取只读证据
        // -------------------------------------------------------------
        var evidenceSummary = "调查完成，未发现特殊信息。";
        var giftItems = [];
        try {
            if (helper && typeof helper.invokeResolver === "function") {
                var inputPayload = JSON.stringify({ context: { npcId: npcId } });
                var opRes = helper.invokeResolver(chosenResolver.id, playerId, inputPayload);
                if (opRes && opRes.isSuccess && opRes.isSuccess()) {
                    var rResult = opRes.getData();
                    if (rResult && rResult.isSuccess()) {
                        var jsonOut = rResult.output();
                        if (jsonOut && jsonOut.isJsonObject()) {
                            var jsonObj = jsonOut.getAsJsonObject();
                            if (jsonObj.has("itemSummary")) {
                                evidenceSummary = jsonObj.get("itemSummary").getAsString();
                            }
                            if (jsonObj.has("giftItems") && jsonObj.get("giftItems").isJsonArray()) {
                                var gArr = jsonObj.get("giftItems").getAsJsonArray();
                                for (var gi = 0; gi < gArr.size(); gi++) {
                                    var gItem = gArr.get(gi).getAsJsonObject();
                                    giftItems.push({
                                        slot: gItem.get("slot").getAsInt(),
                                        itemId: gItem.get("itemId").getAsString(),
                                        name: gItem.get("name").getAsString(),
                                        count: gItem.get("count").getAsInt(),
                                        enchantments: gItem.has("enchantments") ? gItem.get("enchantments").toString() : ""
                                    });
                                }
                            }
                        }
                    }
                }
            }
        } catch (eResolve) {
            console.warn("[JevEngine] DeepTurn resolver failed: " + eResolve);
        }

        log("DeepTurn Evidence gathered: " + evidenceSummary);

        // -------------------------------------------------------------
        // Step C: 构建 Jev2 终审决策离散菜单 (Jev2 Verification Menu)
        // -------------------------------------------------------------
        var jev2OptionMap = {};
        var jev2OptionLines = [];
        var j2Idx = 0;

        // [0] 口头答复 / 维持现状
        jev2OptionMap[j2Idx] = {
            id: j2Idx,
            type: "keep",
            label: "调查确认事实后维持现状，仅口头告知玩家（如未找到对应物品或无需掏出）",
            actionFact: "确认调查事实后无需物理掏出物品，仅口头回复"
        };
        jev2OptionLines.push("[" + j2Idx + "] 仅口头答复/无需掏出物品 (背包无匹配道具，或玩家仅询问是否存在)");
        j2Idx++;

        // 若是背包调查，根据实际盘点出的 items 构建精准拿出选项
        if (chosenResolver.id === "cchat:self_inventory" && giftItems.length > 0) {
            for (var k2 = 0; k2 < giftItems.length; k2++) {
                (function (itemInfo) {
                    var optNo = j2Idx;
                    var label = "从背包拿出 [" + itemInfo.slot + "] " + itemInfo.name;
                    if (itemInfo.enchantments) {
                        label += " " + itemInfo.enchantments;
                    }
                    jev2OptionMap[optNo] = {
                        id: optNo,
                        type: "action",
                        actionId: "HOLD_ITEM",
                        slot: itemInfo.slot,
                        label: label,
                        actionFact: "收回旧手持物并将 [" + itemInfo.name + "] 拿出展示到主手上",
                        apply: function (ent, ply) {
                            if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.holdItem === "function") {
                                global.cchatBackpack.holdItem(ent, itemInfo.slot, 1, ply);
                            } else {
                                cchatFSM.applyTransition(ent, ply, { need_transition: true, exit_current: false, enter_action: "HOLD_ITEM" });
                            }
                        }
                    };
                    jev2OptionLines.push("[" + optNo + "] " + label + " (若手上有其他东西会自动收回入包并换手)");
                    j2Idx++;
                })(giftItems[k2]);
            }
        }

        // 当前手持状态描述
        var currentHandDesc = "双手空空";
        try {
            if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.getMainHandItem === "function") {
                var hStack = global.cchatBackpack.getMainHandItem(entity);
                if (hStack && !hStack.isEmpty()) {
                    currentHandDesc = "手持「" + (hStack.getName().getString() || "道具") + "」";
                }
            }
        } catch (eH2) {}

        var jev2Prompt = "【Jev2 终审决策：基于感知证据执行动作】\n"
            + "玩家对话：\"" + message + "\"\n"
            + "当前NPC状态：" + currentHandDesc + "\n"
            + "只读证据[" + chosenResolver.name + "]：" + evidenceSummary + "\n\n"
            + "请根据玩家的意图和刚刚查证的实际事实，裁决下一步的具身行动：\n"
            + jev2OptionLines.join("\n") + "\n\n"
            + "严格要求：仅输出一个最匹配的数字序号(如 0, 1, 2...)，禁止任何额外文字：";

        queryJevModelAsync(jev2Prompt, "裁决序号：", function (rawJev2Decision) {
        var selectedJev2Num = 0;
        var j2Match = rawJev2Decision ? rawJev2Decision.match(/\d+/) : null;
        if (j2Match) {
            selectedJev2Num = parseInt(j2Match[0], 10);
        }

        if (!jev2OptionMap[selectedJev2Num]) {
            selectedJev2Num = 0;
        }

        var chosenJev2 = jev2OptionMap[selectedJev2Num];
        log("Jev2 Final Decision [" + selectedJev2Num + "]: " + chosenJev2.label);

        // -------------------------------------------------------------
        // Step D: 执行 Jev2 裁决动作 (如有)
        // -------------------------------------------------------------
        if (chosenJev2.apply) {
            try {
                chosenJev2.apply(entity, player);
            } catch (eApply2) {
                console.error("[JevEngine] Jev2 apply failed: " + eApply2);
            }
        }

        // -------------------------------------------------------------
        // Step E: 发射完整先验事实 Perception Fixture (交接给主 Chat)
        // -------------------------------------------------------------
        try {
            if (helper && typeof helper.emitPerceptionFixture === "function") {
                var comprehensiveFact = "[先验事实：你先查看了" + chosenResolver.name + "，核实证据事实：" + evidenceSummary + "；随后的身体行动：" + chosenJev2.actionFact + "。请完全据此真实情况自然回复玩家，不要幻觉。]";
                var comprehensiveFixture = {
                    fixtureId: "jev_fact_" + npcId,
                    producer: "cchat:jev_deepturn_pipeline",
                    subject: { type: "entity", id: npcId },
                    observerNpcId: npcId,
                    playerId: playerId,
                    observedAt: Date.now(),
                    expiresAt: Date.now() + 20000,
                    dimension: resolveEntityDimension(entity, player),
                    authority: "P1_LOCAL_ENHANCED",
                    confidence: 1.0,
                    summary: comprehensiveFact
                };
                helper.emitPerceptionFixture(npcId, JSON.stringify(comprehensiveFixture));
                log("Emitted Jev-DeepTurn-Chat Comprehensive Fixture for Chat Model.");
            }
        } catch (eFix) {
            console.warn("[JevEngine] emit comprehensive fixture error: " + eFix);
        }
        });
        });
    }

    function handlePreReflex(entity, player, message) {
        var npcId = String(entity.uuid);
        activePlayerTurns[npcId] = Date.now();
        var activeState = cchatFSM.getActiveState(entity);

        var menu = buildDiscreteActionMenu(entity, player, activeState);
        var prompt = menu.prompt;
        var optionMap = menu.optionMap;

        var t0 = Date.now();
        queryJevModelAsync(prompt, "玩家说：\"" + message + "\"\n选择序号：", function (rawDecision) {
            var elapsed = Date.now() - t0;
            log("Pre-Reflex (" + elapsed + "ms): \"" + message + "\" -> " + rawDecision);

            if (!rawDecision) return;

        // 解析模型输出的数字选项
            var selectedNum = -1;
            var numMatch = rawDecision.match(/\d+/);
            if (numMatch) {
                selectedNum = parseInt(numMatch[0], 10);
            } else {
            // 兼容性回退检查语义标识
            if (rawDecision.indexOf("keep") >= 0) selectedNum = 0;
            else if (rawDecision.indexOf("defer") >= 0) selectedNum = 1;
            }

            if (selectedNum < 0 || !optionMap[selectedNum]) {
                log("No valid option matched for \"" + rawDecision + "\", defaulting to keep [0].");
                return;
            }

            var chosenOption = optionMap[selectedNum];
            log("Chosen Option [" + selectedNum + "]: " + chosenOption.label);

        // [0] keep 或 [1] defer：未产生下意识反射动作，向感知层注入“第一时间未行动”的事实提醒，
        // 允许后续 Chat 对话模型在此基础上再次判断并自主选用 %%ACT%% 动作
            if (chosenOption.type === "keep" || chosenOption.type === "defer") {
            log("Decision: [" + chosenOption.type + "]. Delegating to native chat with fallback reminder.");
            try {
                if (helper && typeof helper.emitPerceptionFixture === "function") {
                    var fallbackFixture = {
                        fixtureId: "jev_fact_" + npcId,
                        producer: "cchat:jev_pipeline",
                        subject: { type: "entity", id: npcId },
                        observerNpcId: npcId,
                        playerId: String(player ? player.uuid : ""),
                        observedAt: Date.now(),
                        expiresAt: Date.now() + 15000,
                        dimension: resolveEntityDimension(entity, player),
                        authority: "P1_LOCAL_ENHANCED",
                        confidence: 1.0,
                        summary: "[先验事实：面对玩家的话，你第一时间并没有产生下意识的身体动作（保持待命/原地不动）。请据此与玩家进行自然的口头对话交流。]"
                    };
                    helper.emitPerceptionFixture(npcId, JSON.stringify(fallbackFixture));
                }
            } catch (eFk) {
                console.warn("[JevEngine] fallback fixture error: " + eFk);
            }
                return;
            }

        // [2] 深度调查分支 (Jev1.5 -> DeepTurn Resolver -> Jev2 终审)
            if (chosenOption.type === "investigate") {
            log("Decision: [investigate]. Entering Jev1.5 Resolver Selection and DeepTurn Grounding.");
            handleInvestigatePipeline(entity, player, message, activeState);
                return;
            }


        // 实体动作执行
            try {
            log("Applying chosenOption [" + selectedNum + "]: " + chosenOption.label);
            chosenOption.apply(entity, player);

            // 注入身体先动先验事实到 Perception Fixtures，让后续通用 Chat 台词自然承接物理结果
            if (helper && typeof helper.emitPerceptionFixture === "function") {
                var fixture = {
                    fixtureId: "jev_fact_" + npcId,
                    producer: "cchat:jev_pipeline",
                    subject: { type: "entity", id: npcId },
                    observerNpcId: npcId,
                    playerId: String(player ? player.uuid : ""),
                    observedAt: Date.now(),
                    expiresAt: Date.now() + 15000,
                    dimension: resolveEntityDimension(entity, player),
                    authority: "P1_LOCAL_ENHANCED",
                    confidence: 1.0,
                    summary: "[先验事实：听到玩家的话，你下意识做出了身体动作并转过身：" + chosenOption.label + "。该动作已在现实中自然发生，请完全根据该事实与玩家进行自然的口头对话回复。]"
                };
                var fRes = helper.emitPerceptionFixture(npcId, JSON.stringify(fixture));
                if (fRes) {
                    log("Emitted Pre-Reflex Fixture result: success=" + fRes.isSuccess() + " detail=" + fRes.getMessage());
                }
            }
            } catch (eApply) {
                console.error("[JevEngine] apply option [" + selectedNum + "] failed: " + eApply);
            }
        });
    }

    // =========================================================================
    
    // =========================================================================
    // 6. Jev3 后验对齐与动作反悔修正器 (Post-Dialogue Reconciler & Regret Loop)
    // -------------------------------------------------------------------------
    // 设计哲学：
    // 1. 主 Chat 模型零负担：100% 专注角色台词发挥，禁止输出任何 %% 格式指令，不分流注意力！
    // 2. Jev3 接收 Chat 模型的纯文本台词，在后台执行极速语义态度对齐分类（0ms~50ms）；
    // 3. 若检测到 NPC 台词表达了“反悔、拒绝、警惕、恶搞”，而此时手上有物理手持物，
    //    自动触发物理动作修正（如将拿出的物品收回背包 STOW_ITEM），实现生物般的具身生动感！
    // =========================================================================
    function handlePostDialogueReconciliation(entity, player, spokenMessage) {
        if (!entity || !spokenMessage) return;
        var npcId = String(entity.uuid);

        // 仅对玩家主动发起的交互产生 Jev3 裁决，忽略日常脚本/例行日程自发陈述 (TTL 20秒)
        var lastPlayerTurn = activePlayerTurns[npcId] || 0;
        if (Date.now() - lastPlayerTurn > 20000) {
            return;
        }
        delete activePlayerTurns[npcId];

        // 1. 检查 NPC 当前主手是否持有物品
        var hasHandItem = false;
        var handItemName = "";
        try {
            if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.getMainHandItem === "function") {
                var handStack = global.cchatBackpack.getMainHandItem(entity);
                if (handStack && !handStack.isEmpty()) {
                    handItemName = (handStack.getName && typeof handStack.getName().getString === "function")
                        ? handStack.getName().getString() : String(handStack);
                    hasHandItem = true;
                }
            }
        } catch (eHand) {}

        // 若当前双手空空，则不需要做收回反悔裁决
        if (!hasHandItem) return;

        // 2. 构造极简的语义对齐提示词 (Zero Chat Attention Tax)
        var jev3Prompt = "【Jev3 动作反悔与态度对齐裁决器】\n"
            + "NPC 当前手上拿着：【" + handItemName + "】。\n"
            + "NPC 刚刚对玩家说出了台词：\"" + spokenMessage + "\"\n\n"
            + "请根据台词所表达的情感与真实态度，裁决是否需要反悔收回手中的物品：\n"
            + "[0] 维持手持 (NPC 台词体现友善、赠予、乐意展示或正常交流)\n"
            + "[1] 反悔收回 (NPC 台词体现拒绝、警惕、舍不得、嘲讽、嫌弃或反悔不想给)\n\n"
            + "严格要求：仅输出数字 0 或 1，禁止任何额外文字：";

        queryJevModelAsync(jev3Prompt, "台词：\"" + spokenMessage + "\"\n裁决：", function (rawChoice) {
        var decision = 0;
        var m = rawChoice ? rawChoice.match(/\d+/) : null;
        if (m) {
            decision = parseInt(m[0], 10);
        }

        log("Jev3 Post-Speech Reconciler: Hand=[" + handItemName + "] Spoke=\"" + spokenMessage + "\" -> Decision [" + decision + "]");

        // 3. 执行动作修正
        if (decision === 1) {
            try {
                if (typeof global !== "undefined" && global.cchatBackpack && typeof global.cchatBackpack.stowItem === "function") {
                    global.cchatBackpack.stowItem(entity);
                    log("Jev3 Regret Executed: Stowed [" + handItemName + "] back to backpack based on speech sentiment.");
                } else {
                    cchatFSM.applyTransition(entity, player, { need_transition: true, exit_current: false, enter_action: "STOW_ITEM" });
                }
            } catch (eStow) {
                console.error("[JevEngine] Jev3 stow execution error: " + eStow);
            }
        }
        });
    }

    // =========================================================================
    if (helper) {
        if (typeof helper.onPlayerSendMessage === "function") {
            helper.onPlayerSendMessage(function (event) {
                if (!JEV_CONFIG.enabled) return;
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
        global.jevEngine = {
            config: JEV_CONFIG,
            handlePreReflex: handlePreReflex,
            handlePostDialogueReconciliation: handlePostDialogueReconciliation,
            buildDiscreteActionMenu: buildDiscreteActionMenu,
            buildPreReflexPrompt: buildDynamicPreReflexPrompt
        };
    }

    log("Universal Dynamic Jev Engine loaded successfully.");
})();
