// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Modern CreatureChat Integration: Ecosystem Protection, Custom Interaction Button & 1-Turn Direct Seating

(function () {
    const ACTION_NAMESPACE = 'cchat';
    const KubeJSEventHelper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : com.owlmaddie.events.KubeJSEventHelper;
    const BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
    const UUID = Java.loadClass('java.util.UUID');
    const REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    const REIMU_PROTECT_SPIRIT_COST = 5;

    let currentServer = null;
    let lastReimuProtectChargeTick = {};

    ServerEvents.loaded(event => {
        currentServer = event.server;
    });

    function getServer() {
        if (currentServer) return currentServer;
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function getEntityByUuid(uuidStr) {
        let server = getServer();
        if (!server || !uuidStr) return null;
        try {
            let uuid = UUID.fromString(uuidStr);
            for (let level of server.getAllLevels()) {
                let entity = level.getEntity(uuid);
                if (entity) return entity;
            }
        } catch (e) {}
        return null;
    }

    function result(success, detail, perception) {
        return JSON.stringify({
            success: !!success,
            detail: (detail || '').substring(0, 256),
            perception: (perception || '').substring(0, 512)
        });
    }

    // 授权并注册感知夹具生产者（允许在第 1 轮 Prompt 注入环境座位选项）
    try {
        if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.registerPerceptionProducer) {
            CreatureChatEvents.registerPerceptionProducer('cchat:seat_scan', 'P1_LOCAL_ENHANCED', 60000);
        } else if (KubeJSEventHelper && KubeJSEventHelper.registerPerceptionProducer) {
            KubeJSEventHelper.registerPerceptionProducer('cchat:seat_scan', 'P1_LOCAL_ENHANCED', 60000);
        }
        console.info('[CreatureChat-Seat] 注册感知生产者 cchat:seat_scan 成功');
    } catch (e) {
        console.warn('[CreatureChat-Seat] 注册感知生产者失败: ' + e);
    }

    /**
     * 1. 互动面板自定义按钮注册：原地等待 (需要友谊等级 1)
     */
    KubeJSEventHelper.registerCustomInteraction(
        'cchat:stand_still',
        '原地等待',
        function (inputJson) {
            let data = JSON.parse(inputJson || '{}');
            let npcId = data.npcId;
            let entity = getEntityByUuid(npcId);
            if (!entity) return '未找到该实体。';
            if (!isCreatureChatNpc(entity)) return 'CCHAT_IDENTITY_REQUIRED';

            // The panel exposes a separate stand-up button while this state
            // is active. Keep this handler one-way so a stale/double click
            // cannot accidentally cancel a wait that the player just set.
            entity.tags.add('cchat_waiting');
            if (entity.navigation) entity.navigation.stop();
            return '好的，我就在原地等你，不乱跑。';
        },
        function (stateJson) {
            try {
                let state = JSON.parse(stateJson || '{}');
                let tags = state.entityTags || [];
                return JSON.stringify(tags.indexOf('cchat_waiting') < 0);
            } catch (e) {
                return 'false';
            }
        },
        function (stateJson) {
            // 友谊等级 >= 1 门禁
            try {
                let state = JSON.parse(stateJson || '{}');
                return JSON.stringify((state.friendship || 0) >= 1);
            } catch (e) {
                return 'false';
            }
        },
        '令 NPC 在原地等待',
        '需要友谊等级达到 1 级'
    );

    /**
     * 1b. 互动面板自定义按钮注册：快速起立（先起身再生成对白）
     */
    KubeJSEventHelper.registerCustomInteraction(
        'cchat:stand_up_btn',
        '站起身',
        function (inputJson) {
            let data = JSON.parse(inputJson || '{}');
            let npcId = data.npcId;
            let entity = getEntityByUuid(npcId);
            if (!entity) return '未找到该实体。';
            if (!isCreatureChatNpc(entity)) return 'CCHAT_IDENTITY_REQUIRED';

            // 1. 先快速在物理世界解除就座/乘骑
            makeStandUp(entity);

            // 2. 清除等待标签，恢复导航
            if (entity.tags) {
                if (entity.tags.contains('cchat_waiting')) entity.tags.remove('cchat_waiting');
                if (entity.tags.contains('cchat_seating_nav')) entity.tags.remove('cchat_seating_nav');
            }

            console.info('[CreatureChat-Seat] 玩家通过互动面板触发 NPC ' + npcId + ' 快速起立');
            // 3. 先起身，再生成气泡对话回复
            return '（拍了拍衣服站起身）好，我已经站起来了，我们走吧。';
        },
        function (stateJson) {
            try {
                let state = JSON.parse(stateJson || '{}');
                let tags = state.entityTags || [];
                return JSON.stringify(tags.indexOf('cchat_waiting') >= 0);
            } catch (e) {
                return 'false';
            }
        },
        function (stateJson) {
            return 'true'; // 随时可用
        },
        '令当前就座或等待的 NPC 快速起立并恢复行动',
        ''
    );

    /**
     * 2. 生态与玩家守护（受击事件驱动）：玩家、动物或村民受击时的反击决策
     * 友谊等级 >= 2：通过统一目标规则后请求 PROTECT，不直接写入攻击/复仇目标；
     * 友谊等级 <= 1：先触发说话再看是否保护（不立即物理反击，交给对话回路）。
     */
    function getFriendshipLevelSafe(entityId, playerId) {
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.getFriendshipLevel) {
                return CreatureChatEvents.getFriendshipLevel(entityId, playerId);
            }
            if (KubeJSEventHelper && KubeJSEventHelper.getFriendshipLevel) {
                return KubeJSEventHelper.getFriendshipLevel(entityId, playerId);
            }
        } catch (e) {}
        return 0;
    }

    function isCreatureChatNpc(mob) {
        if (!mob) return false;
        try {
            return !!mob.uuid && typeof KubeJSEventHelper.hasCharacterSheet === 'function'
                && KubeJSEventHelper.hasCharacterSheet(String(mob.uuid)) === true;
        } catch (e) {}
        return false;
    }

    function isReimu(mob) {
        if (!mob) return false;
        try { return String(mob.type) === REIMU_ENTITY_ID; } catch (e) { return false; }
    }

    function isProtecting(npcId) {
        try {
            if (KubeJSEventHelper && typeof KubeJSEventHelper.getBehaviorStateJson === 'function') {
                let state = JSON.parse(String(KubeJSEventHelper.getBehaviorStateJson(npcId)) || '{}');
                return !!(state.found && state.protecting);
            }
        } catch (e) {}
        return false;
    }

    function serverTick(server) {
        try { return Number(server.getTickCount ? server.getTickCount() : server.tickCount) || 0; } catch (e) { return 0; }
    }

    function beginReimuProtection(mob, server) {
        if (!isCreatureChatNpc(mob)) return { success: false, charged: false, reason: 'CCHAT_IDENTITY_REQUIRED' };
        if (!isReimu(mob)) return { success: true, charged: false, reason: 'not_reimu' };
        let npcId = String(mob.uuid);
        if (isProtecting(npcId)) return { success: true, charged: false, reason: 'already_protecting' };

        let tick = serverTick(server);
        let cached = lastReimuProtectChargeTick[npcId];
        if (cached && cached.tick === tick) {
            return cached.result;
        }
        let api = (typeof global !== 'undefined') ? global.reimuFeedQuest : null;
        if (!api || typeof api.consumeSpirit !== 'function') {
            return { success: false, charged: false, reason: 'spirit_api_unavailable' };
        }
        let spent = api.consumeSpirit(mob, REIMU_PROTECT_SPIRIT_COST, 'protect_activation');
        if (!spent || !spent.success) {
            console.info('[CreatureChat-Protect] 灵梦灵力不足，取消本次紧急护主 npc=' + npcId
                + ' spirit=' + (spent ? spent.before : '?'));
            return { success: false, charged: false, reason: 'insufficient_spirit', spirit: spent ? spent.before : 0 };
        }
        if (Number(spent.after) <= 0) {
            let exhaustedResult = { success: false, charged: true, reason: 'exhausted', spirit: 0 };
            lastReimuProtectChargeTick[npcId] = { tick: tick, result: exhaustedResult };
            try {
                if (global.reimuMode && typeof global.reimuMode.handleSpiritExhaustion === 'function') {
                    global.reimuMode.handleSpiritExhaustion(mob, server);
                }
            } catch (eExhausted) {
                console.warn('[CreatureChat-Protect] 灵梦灵力耗尽归家失败: ' + eExhausted);
            }
            return exhaustedResult;
        }
        lastReimuProtectChargeTick[npcId] = {
            tick: tick,
            result: { success: true, charged: false, reason: 'same_tick', spirit: Number(spent.after) }
        };
        return { success: true, charged: true, reason: 'charged', spirit: Number(spent.after) };
    }

    function refundReimuProtection(mob) {
        if (!isReimu(mob)) return false;
        delete lastReimuProtectChargeTick[String(mob.uuid)];
        let api = (typeof global !== 'undefined') ? global.reimuFeedQuest : null;
        if (!api || typeof api.addSpirit !== 'function') return false;
        let refunded = api.addSpirit(mob, REIMU_PROTECT_SPIRIT_COST, 'protect_activation_refund');
        return !!(refunded && refunded.success);
    }

    EntityEvents.hurt(event => {
        try {
            let victim = event.entity;
            let source = event.source;
            let attacker = null;

            if (source) {
                try {
                    if (typeof source.getEntity === 'function') attacker = source.getEntity();
                    else if (source.entity) attacker = source.entity;
                } catch (e) {}
                if (!attacker) {
                    try {
                        if (typeof source.getDirectEntity === 'function') attacker = source.getDirectEntity();
                        else if (source.directEntity) attacker = source.directEntity;
                    } catch (e) {}
                }
                if (!attacker && source.actual) attacker = source.actual;
            }

            if (!victim || !attacker || attacker === victim) return;
            try {
                if (typeof attacker.isPlayer === 'function' && attacker.isPlayer()) return;
                if (attacker.player || attacker.type === 'minecraft:player') return;
            } catch (e) {}

            let isPlayer = false;
            try {
                if (typeof victim.isPlayer === 'function') isPlayer = victim.isPlayer();
                else if (victim.player) isPlayer = true;
                else if (victim.type === 'minecraft:player') isPlayer = true;
            } catch (e) {}

            if (!isPlayer) return;

            let server = getServer();
            if (!server) return;

            let ActiveIndex = Java.loadClass('com.owlmaddie.tracker.ActiveChatEntityIndex');
            let BehaviorService = Java.loadClass('com.owlmaddie.service.CreatureChatBehaviorService');
            let ProtectionTargetPolicy = Java.loadClass('com.owlmaddie.behavior.ProtectionTargetPolicy');
            let ChatDataManager = Java.loadClass('com.owlmaddie.chat.ChatDataManager');
            let LlmBillingPlan = Java.loadClass('com.owlmaddie.llm.LlmBillingPlan');

            for (let level of server.getAllLevels()) {
                let npcs = ActiveIndex.getUrgeTrackedEntities(level);
                if (!npcs) continue;
                let isEmpty = false;
                try {
                    if (typeof npcs.isEmpty === 'function') isEmpty = npcs.isEmpty();
                    else if (typeof npcs.size === 'function') isEmpty = npcs.size() === 0;
                    else if (Array.isArray(npcs)) isEmpty = npcs.length === 0;
                } catch (e) {}
                if (isEmpty) continue;

                for (let mob of npcs) {
                    if (!mob || mob.isRemoved() || mob === attacker || mob === victim) continue;
                    if (!isCreatureChatNpc(mob)) continue;
                    let distSq = mob.distanceToSqr(victim);
                    if (distSq > 256.0) continue; // 16格范围内

                    let npcId = String(mob.uuid);
                    let playerId = String(victim.uuid);
                    let friendship = getFriendshipLevelSafe(npcId, playerId);

                    if (friendship >= 2) {
                        // Same policy as the native goal, before charging spirit or interrupting rest.
                        if (!ProtectionTargetPolicy.canProtectAgainst(mob, attacker)) continue;
                        let protection = beginReimuProtection(mob, server);
                        if (!protection.success) continue;
                        // 友谊 >= 2：先保护再说话！
                        // 1. 若在就座/骑乘，先解除就座站起
                        if (isEntityRiding(mob)) {
                            makeStandUp(mob);
                        }
                        if (mob.tags.contains('cchat_waiting')) {
                            mob.tags.remove('cchat_waiting');
                        }

                        // Target selection belongs to PROTECT; never fabricate an attack on the guard.
                        try {
                            let chatData = ChatDataManager.getServerInstance().getOrCreateChatData(npcId);
                            BehaviorService.executeBehavior('zh_cn', chatData, victim, mob, 'PROTECT', '', 'KJS', LlmBillingPlan.scriptSystem(1));
                        } catch (err) {
                            console.warn('[CreatureChat-Protect] 激活 PROTECT 异常: ' + err);
                        }

                        console.info('[CreatureChat-Protect] NPC ' + mob.type + ' 与玩家友谊等级为 ' + friendship + ' (>=2)，已请求 PROTECT，由行为系统判定目标');
                    } else {
                        // 友谊 <= 1：交由环境对话回路，先说话再看是否保护
                        console.info('[CreatureChat-Protect] NPC ' + mob.type + ' 与玩家友谊等级为 ' + friendship + ' (<=1)，不立即反击，交由对话观察回路');
                    }
                }
            }
        } catch (err) {
            console.error('[CreatureChat-Protect] Hurt 事件全局捕获异常: ' + err);
        }
    });

    if (typeof global !== 'undefined') {
        global.reimuProtection = {
            beginEmergency: function (entity, server) {
                return beginReimuProtection(entity, server || getServer());
            },
            refundEmergency: function (entity) {
                return refundReimuProtection(entity);
            }
        };
    }

    /**
     * 3. 纯脚本层环境方块语义搜索与单选池生成
     * 不调用任何未开放模组方法，纯粹通过原版 level.getBlock 提取周围方块 ID 语义
     */
    let seatOptionsByNpc = {}; // npcId -> { "A": {x, y, z, summary, blockId}, ... }

    function getDirectionZh(dx, dz) {
        let absX = Math.abs(dx || 0);
        let absZ = Math.abs(dz || 0);
        if (absX < 0.4 && absZ < 0.4) return '\u8EAB\u65C1'; // 身旁

        let angle = Math.atan2(dz || 0, dx || 0) * 180 / Math.PI;
        if (isNaN(angle)) {
            return (dx || 0) >= 0 ? '\u4E1C\u8FB9' : '\u897F\u8FB9';
        }

        if (angle >= -22.5 && angle < 22.5) return '\u4E1C\u8FB9'; // 东边
        if (angle >= 22.5 && angle < 67.5) return '\u4E1C\u5357'; // 东南
        if (angle >= 67.5 && angle < 112.5) return '\u5357\u8FB9'; // 南边
        if (angle >= 112.5 && angle < 157.5) return '\u897F\u5357'; // 西南
        if (angle >= 157.5 || angle < -157.5) return '\u897F\u8FB9'; // 西边
        if (angle >= -157.5 && angle < -112.5) return '\u897F\u5317'; // 西北
        if (angle >= -112.5 && angle < -67.5) return '\u5317\u8FB9'; // 北边
        if (angle >= -67.5 && angle < -22.5) return '\u4E1C\u5317'; // 东北
        return (dx || 0) >= 0 ? '\u4E1C\u8FB9' : '\u897F\u8FB9';
    }

    function simplifySeatName(name, id) {
        if (name && typeof name === 'string' && name.trim().length > 0 && !name.includes(':') && !name.includes('\uFFFD')) {
            return name.trim();
        }
        let cleanId = (id || '').replace(/^[^:]+:/, '');
        if (cleanId.includes('oak_dining_chair')) return '\u6A61\u6728\u9910\u6905'; // 橡木餐椅
        if (cleanId.includes('dining_chair')) return '\u9910\u6905'; // 餐椅
        if (cleanId.includes('chair')) return '\u6905\u5B50'; // 椅子
        if (cleanId.includes('bench')) return '\u957F\u51F3'; // 长凳
        if (cleanId.includes('stool')) return '\u77EE\u51F3'; // 矮凳
        if (cleanId.includes('sofa')) return '\u6C99\u53D1'; // 沙发
        if (cleanId.includes('cushion')) return '\u5750\u57AB'; // 坐垫
        if (cleanId.includes('tatami')) return '\u69BB\u69BB\u7C73'; // 榻榻米
        if (cleanId.includes('futon')) return '\u84B2\u56E2'; // 蒲团
        if (cleanId.includes('mat')) return '\u5750\u5E2D'; // 席垫
        if (cleanId.includes('stairs')) return '\u697C\u68AF\u5EA7\u6905'; // 楼梯座椅
        return cleanId || '\u5EA7\u4F4D'; // 座位
    }

    function getSeatKindAndPriority(block, id, level, pos) {
        // 优先级 1（最高）：chair 正规座椅
        if (id.includes('chair') || id.includes('seat') || id.includes('bench') || id.includes('stool') || id.includes('sofa') || id.includes('cushion')) {
            return { kind: 'chair', priority: 1 };
        }
        if (id.includes('canvas_rug')) return { kind: 'canvas_rug', priority: 2 };
        // 地毯类榻榻米席（farmersdelight:half_tatami_mat / full_tatami_mat）碰撞箱只有
        // Block.box(0,0,0,16,2,16) = 0.125 格高，按方块表面算座鞍会把乘客抬到浮空，故一律不当座位
        // （注意：普通 farmersdelight:tatami 是全高实心方块，必须继续当座位，不能误伤）。
        // 该判断必须早于下面的 tatami 判断：席子 ID 同时含 'tatami' 与 '_mat'。
        if (id.includes('_mat')) {
            return null;
        }
        // 优先级 3：榻榻米（TatamiBlock 无 shape 覆写，是完整实心方块，表面 ty+1.0）
        if (id.includes('tatami')) {
            return { kind: 'tatami', priority: 3 };
        }
        // 优先级 4（最低）：楼梯座椅（必须排除倒置楼梯与上方受阻方块）
        if (id.includes('stairs')) {
            try {
                if (block.properties && String(block.properties.half) === 'top') return null;
                let above = level.getBlock(pos.above());
                let aboveId = String(above && above.id || '');
                if (aboveId !== 'minecraft:air' && !aboveId.includes('air')) {
                    if (above.collisionShape && !above.collisionShape.isEmpty()) return null;
                }
                return { kind: 'stairs', priority: 4 };
            } catch (e) {
                return null;
            }
        }
        return null;
    }

    function searchSeatCandidates(entity, radius) {
        if (!entity) return [];
        let level = entity.level;
        let origin = entity.blockPosition();
        let r = Math.ceil(radius || 8);
        let results = [];

        for (let dx = -r; dx <= r; dx++) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dz = -r; dz <= r; dz++) {
                    let pos = origin.offset(dx, dy, dz);
                    let block = level.getBlock(pos);
                    if (block.id === 'minecraft:air') continue;

                    let id = block.id.toLowerCase();
                    let seatInfo = getSeatKindAndPriority(block, id, level, pos);
                    if (seatInfo) {
                        let targetX = pos.x + 0.5;
                        let targetZ = pos.z + 0.5;
                        let realDx = targetX - entity.x;
                        let realDy = pos.y - entity.y;
                        let realDz = targetZ - entity.z;
                        let realDistSq = realDx * realDx + realDy * realDy + realDz * realDz;

                        if (realDistSq <= r * r) {
                            let dist = Math.round(Math.sqrt(realDistSq) * 10) / 10;
                            let name = '';
                            try {
                                if (typeof block.name === 'string') {
                                    name = block.name;
                                } else if (block.name && typeof block.name.getString === 'function') {
                                    name = block.name.getString();
                                } else if (typeof block.getName === 'function') {
                                    let n = block.getName();
                                    name = typeof n.getString === 'function' ? n.getString() : String(n);
                                }
                            } catch (e) {}
                            let displayName = simplifySeatName(name, id);
                            let dir = getDirectionZh(realDx, realDz);
                            results.push({
                                x: pos.x,
                                y: pos.y,
                                z: pos.z,
                                blockId: id,
                                kind: seatInfo.kind,
                                priority: seatInfo.priority,
                                name: displayName,
                                dir: dir,
                                dx: realDx,
                                dy: realDy,
                                dz: realDz,
                                distance: dist,
                                distanceSquared: realDistSq,
                                summary: `${displayName} (${dir} ${dist}\u683C)`
                            });
                        }
                    }
                }
            }
        }
        // chair → canvas rug → tatami → stairs; same kind uses exact 3D distance.
        results.sort((a, b) => {
            if (a.priority !== b.priority) {
                return a.priority - b.priority;
            }
            return a.distanceSquared - b.distanceSquared;
        });
        return results;
    }

    function buildSeatOptions(npcId, radius) {
        let entity = getEntityByUuid(npcId);
        if (!entity) return [];
        let candidates = searchSeatCandidates(entity, radius || 8.0);
        if (candidates.length === 0) {
            seatOptionsByNpc[npcId] = {};
            return [];
        }
        let letters = ['A', 'B', 'C', 'D', 'E', 'F'];
        let options = {};
        let descList = [];
        let count = Math.min(letters.length, candidates.length);
        for (let i = 0; i < count; i++) {
            let ch = candidates[i];
            let letter = letters[i];
            options[letter] = ch;
            descList.push(`[${letter}] ${ch.summary}`);
        }
        seatOptionsByNpc[npcId] = options;
        return descList;
    }

    // 客观环境感知：玩家发起对话时，客观扫描身旁 10 格内的座位选项，0 关键词匹配
    KubeJSEventHelper.onPlayerSendMessage(event => {
        try {
            let npcId = event.entityId;
            let descList = buildSeatOptions(npcId, 10.0);
            console.info('[CreatureChat-Seat] 玩家发起对话，NPC ' + npcId + ' 周围座位候选: ' + (descList.length > 0 ? descList.join(', ') : '无'));

            let summaryText = '';
            if (descList.length > 0) {
                // 控制在最多 2 个最相近选项，保证绝不超 180 字符被底层 ContextBuilder 截断
                summaryText = '\u53EF\u7528\u5EA7\u4F4D: ' + descList.slice(0, 2).join('; ') + '\u3002\u82E5\u5165\u5EA7\u8BF7\u8C03\u7528 cchat:sit_down \u5E76\u6307\u5B9A\u9009\u9879\u5B57\u6BCD(\u5982"A")\uFF0C\u5C31\u5730\u5750\u4E0B\u6307\u5B9A"NONE"\u3002';
            } else {
                summaryText = '\u5468\u56F410\u683C\u5185\u672A\u89C1\u5408\u9002\u5EA7\u6905\u3002\u82E5\u9700\u5C31\u5730\u5750\u4E0B\u4F11\u606F\uFF0C\u8C03\u7528 cchat:sit_down \u5E76\u6307\u5B9A"NONE"\u3002';
            }

            let fixtureObj = {
                fixtureId: 'seat_options_' + npcId,
                producer: 'cchat:seat_scan',
                subject: { type: 'world', id: 'minecraft:chairs' },
                observerNpcId: npcId,
                playerId: '', // 空字符串表示世界共享可见
                observedAt: Date.now(),
                expiresAt: 0,
                dimension: 'minecraft:overworld',
                authority: 'P1_LOCAL_ENHANCED',
                confidence: 1.0,
                summary: summaryText
            };

            let emitRes = null;
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.emitPerceptionFixture) {
                emitRes = CreatureChatEvents.emitPerceptionFixture(npcId, JSON.stringify(fixtureObj));
            } else if (KubeJSEventHelper && KubeJSEventHelper.emitPerceptionFixture) {
                emitRes = KubeJSEventHelper.emitPerceptionFixture(npcId, JSON.stringify(fixtureObj));
            }
            if (emitRes) {
                console.info('[CreatureChat-Seat] 注入感知夹具结果: success=' + emitRes.isSuccess() + ' detail=' + emitRes.getMessage());
            }
        } catch (err) {
            console.warn('[CreatureChat-Seat] onPlayerSendMessage 处理异常: ' + err);
        }
    });

    /**
     * 4. 寻路到位与物理就座状态机
     */
    let pendingSeatByNpc = {}; // npcId -> targetSeat ({ x, y, z, summary, blockId })

    /**
     * 盔甲架坐鞍的骑乘偏移常量。
     * 原版 Entity.positionRider(): passenger.Y = vehicle.Y + vehicle.getPassengersRidingOffset() + passenger.getMyRidingOffset()
     * - getPassengersRidingOffset() = bbHeight * 0.75，标准尺寸盔甲架 bbHeight = 1.975 ⇒ 1.48125（Small 则为 0.740625）
     * - 灵梦 (youkaishomecoming:shrine_maiden，YoukaiEntity→PathfinderMob) 未重写 getMyRidingOffset()，取 Entity 默认 0
     * 所以乘客脚底 Y = 座鞍 Y + 1.48125。旧注释臆测的 1.75 偏移会让乘客陷进实体方块，
     * 就座与刚起身时场景扫描持续判定"身体处于实心方块中"。
     */
    const ARMOR_STAND_RIDE_OFFSET = 1.975 * 0.75; // 1.48125

    /**
     * 座位方块可站表面相对方块所在格 ty 的偏移量：
     * 普通榻榻米、餐椅/沙发/坐垫 ⇒ 1.0；canvas rug ⇒ 1/16；楼梯 ⇒ 0.5。
     * 地毯类榻榻米席（half_tatami_mat / full_tatami_mat，仅 0.125 高）不在表内——
     * getSeatKindAndPriority 已按 `_mat` 排除，它们会走原地下垫 sitOnGround。
     */
    const SEAT_SURFACE_OFFSETS = {
        chair: 1.0,
        canvas_rug: 1 / 16,
        tatami: 1.0,
        stairs: 0.5
    };

    function seatSurfaceOffset(kind) {
        if (kind && SEAT_SURFACE_OFFSETS[kind] !== undefined) return SEAT_SURFACE_OFFSETS[kind];
        return 1.0;
    }

    function isEntityRiding(entity) {
        if (!entity) return false;
        try {
            if (typeof entity.isPassenger === 'function') return entity.isPassenger();
            if (typeof entity.isPassenger === 'boolean') return entity.isPassenger;
            if (typeof entity.getVehicle === 'function') return entity.getVehicle() !== null;
            if (entity.vehicle) return true;
        } catch (e) {}
        return false;
    }

    function clearSeatAttempt(entity) {
        if (!entity) return;
        try {
            if (entity.tags) {
                if (entity.tags.contains('cchat_waiting')) entity.tags.remove('cchat_waiting');
                if (entity.tags.contains('cchat_seating_nav')) entity.tags.remove('cchat_seating_nav');
            }
            if (entity.navigation) entity.navigation.stop();
        } catch (e) {}
    }

    function setupSeatArmorStand(seat, x, y, z) {
        if (!seat) return;
        seat.setPos(x, y, z);
        seat.setInvisible(true);
        seat.setNoGravity(true);
        seat.setInvulnerable(true);
        try {
            if (typeof seat.setMarker === 'function') seat.setMarker(true);
            else if (typeof seat.m_7173_ === 'function') seat.m_7173_(true);
        } catch (e1) {}
        try {
            if (typeof seat.setSmall === 'function') seat.setSmall(true);
            else if (typeof seat.m_7169_ === 'function') seat.m_7169_(true);
        } catch (e2) {}
        try {
            if (seat.nbt) {
                seat.nbt.putBoolean('Marker', true);
                seat.nbt.putBoolean('Small', true);
                seat.nbt.putBoolean('Invisible', true);
                seat.nbt.putBoolean('NoGravity', true);
                seat.nbt.putBoolean('Invulnerable', true);
            } else if (seat.mergeNbt) {
                seat.mergeNbt('{Marker:1b,Small:1b,Invisible:1b,NoGravity:1b,Invulnerable:1b}');
            }
        } catch (eNbt) {}
    }

    function mountSeat(entity, seat, label) {
        if (!entity || !seat) return false;
        try {
            // KubeJS may expose spawn() as void. The passenger relation after
            // startRiding is the authoritative success signal.
            seat.spawn();
            try { if (entity.navigation) entity.navigation.stop(); } catch (navE) {}
            entity.startRiding(seat, true);
            if (isEntityRiding(entity)) {
                try {
                    let w = entity.level || entity.world;
                    let t = w ? (typeof w.getGameTime === 'function' ? w.getGameTime() : (typeof w.getTime === 'function' ? w.getTime() : 0)) : 0;
                    entity.persistentData.putLong('cchat_seat_mount_time', t);
                } catch (pe) {}
                return true;
            }
            try { if (seat.discard) seat.discard(); } catch (discardError) {}
            console.warn('[CreatureChat-Seat] ' + (label || 'seat') + ' mount rejected by entity');
            return false;
        } catch (e) {
            try { if (seat.discard) seat.discard(); } catch (discardError2) {}
            console.warn('[CreatureChat-Seat] ' + (label || 'seat') + ' mount failed: ' + e);
            return false;
        }
    }

    function sitOnGround(entity) {
        if (!isCreatureChatNpc(entity)) return false;
        if (!entity) return false;
        if (isEntityRiding(entity)) return true;
        try {
            let seat = entity.block.createEntity('minecraft:armor_stand');
            if (seat) {
                // 原地下垫：座鞍下沉一个标准盔甲架骑乘偏移(1.48125)，
                // 骑乘后脚底正好回到 entity.y 的地面高度，不再埋进地板方块。
                seat.setPos(entity.x, entity.y - ARMOR_STAND_RIDE_OFFSET, entity.z);
                seat.setInvisible(true);
                // 不使用 Small: true（Small 骑乘偏移仅 0.740625，会把座鞍顶面压进地板/抬高乘客）
                // 使用标准尺寸（Small: false），骑乘偏移 1.48125 与 -1.48125 挪移刚好抵消，脚底与地面齐平
                try {
                    if (typeof seat.setSmall === 'function') {
                        seat.setSmall(false);
                    } else if (seat.nbt) {
                        seat.nbt.putBoolean('Small', false);
                    } else if (seat.mergeNbt) {
                        seat.mergeNbt('{Small:0b}');
                    }
                } catch (ignoredSmall) {}
                seat.setNoGravity(true);
                seat.setInvulnerable(true);
                seat.tags.add('cchat_seat');
                if (mountSeat(entity, seat, 'ground seat')) {
                    if (entity.tags.contains('cchat_seating_nav')) entity.tags.remove('cchat_seating_nav');
                    entity.tags.add('cchat_waiting');
                    return true;
                }
            }
        } catch (e) {
            console.warn('[CreatureChat-Seat] sitOnGround 异常: ' + e);
        }
        clearSeatAttempt(entity);
        return false;
    }

    function actuallySitOn(entity, tx, ty, tz, surfaceOffset) {
        if (!isCreatureChatNpc(entity)) return false;
        if (!entity) return false;
        if (isEntityRiding(entity)) return true;
        try {
            if (entity.navigation) entity.navigation.stop();
            if (entity.tags.contains('cchat_seating_nav')) entity.tags.remove('cchat_seating_nav');
            entity.tags.add('cchat_waiting');

            let level = entity.level;
            let targetPos = new BlockPos(tx, ty, tz);
            let blockState = level.getBlockState(targetPos);

            // 尝试优先触发家具模组原生 sitDown 静态方法
            let sat = false;
            try {
                let blockClass = blockState.getBlock().getClass();
                for (let m of blockClass.getMethods()) {
                    if (m.getName() === 'sitDown' && m.getParameterCount() === 3) {
                        m.invoke(null, level, targetPos, entity);
                        sat = isEntityRiding(entity);
                        console.info('[CreatureChat-Seat] 成功调用家具 sitDown 原生入座');
                        break;
                    }
                }
            } catch (e) {}

            // 通用隐形座鞍兜底
            if (!sat && !isEntityRiding(entity)) {
                let seat = entity.block.createEntity('minecraft:armor_stand');
                if (seat) {
                    // 坐在座位方块顶面上：座鞍 Y = 座位表面高度 - 骑乘偏移(1.48125)，
                    // 骑乘后脚底正好落在座位方块的可站表面（榻榻米/餐椅为 ty+1.0，楼梯为 ty+0.5）。
                    // 旧代码固定 ty - 1.25（按臆测的 1.75 偏移 + 椅面 ty+0.5 推算），
                    // 在完整方块座面上会让乘客陷进方块约 0.77 格。
                    let seatSurface = ty + (typeof surfaceOffset === 'number' ? surfaceOffset : 1.0);
                    seat.setPos(tx + 0.5, seatSurface - ARMOR_STAND_RIDE_OFFSET, tz + 0.5);
                    seat.setInvisible(true);
                    try {
                        if (typeof seat.setSmall === 'function') {
                            seat.setSmall(false);
                        } else if (seat.nbt) {
                            seat.nbt.putBoolean('Small', false);
                        } else if (seat.mergeNbt) {
                            seat.mergeNbt('{Small:0b}');
                        }
                    } catch (ignoredSmall) {}
                    seat.setNoGravity(true);
                    seat.setInvulnerable(true);
                    seat.tags.add('cchat_seat');
                    sat = mountSeat(entity, seat, 'chair fallback');
                    if (sat) console.info('[CreatureChat-Seat] 生成隐形座鞍入座成功');
                }
            }
            if (sat) {
                entity.tags.add('cchat_waiting');
                return true;
            }
        } catch (e) {
            console.warn('[CreatureChat-Seat] actuallySitOn 异常: ' + e);
        }
        clearSeatAttempt(entity);
        return false;
    }

    // 监听高优先级寻路到达事件：到达后停止并就座
    try {
        KubeJSEventHelper.onArrival(event => {
            try {
                let npcId = event.entityId();
                let targetSeat = pendingSeatByNpc[npcId];
                if (!targetSeat) return;
                delete pendingSeatByNpc[npcId];

                let entity = getEntityByUuid(npcId);
                if (!entity) return;
                if (!isCreatureChatNpc(entity)) { clearSeatAttempt(entity); return; }

                console.info('[CreatureChat-Seat] NPC ' + npcId + ' 已寻路到位，入座: ' + targetSeat.summary);
                if (!actuallySitOn(entity, targetSeat.x, targetSeat.y, targetSeat.z, seatSurfaceOffset(targetSeat.kind))) {
                    console.warn('[CreatureChat-Seat] 到达座位但物理入座失败，已释放座位状态');
                }
            } catch (err) {
                console.warn('[CreatureChat-Seat] onArrival 处理异常: ' + err);
            }
        });

        KubeJSEventHelper.onNavigationFailed(event => {
            try {
                let npcId = event.entityId();
                if (pendingSeatByNpc[npcId]) {
                    console.warn('[CreatureChat-Seat] NPC ' + npcId + ' 寻路未到达，就地坐下兜底');
                    delete pendingSeatByNpc[npcId];
                    let entity = getEntityByUuid(npcId);
                    if (entity) {
                        if (!isCreatureChatNpc(entity)) { clearSeatAttempt(entity); return; }
                        if (entity.tags && entity.tags.contains('cchat_seating_nav')) entity.tags.remove('cchat_seating_nav');
                        if (!sitOnGround(entity)) {
                            clearSeatAttempt(entity);
                            console.warn('[CreatureChat-Seat] 寻路失败后的就地入座也失败');
                        }
                    }
                }
            } catch (err) {}
        });
    } catch (e) {
        console.warn('[CreatureChat-Seat] 注册 Navigation 事件监听异常: ' + e);
    }

    function seatDistanceSquared(entity, targetSeat) {
        return Math.pow(entity.x - (targetSeat.x + 0.5), 2)
            + Math.pow(entity.y - targetSeat.y, 2)
            + Math.pow(entity.z - (targetSeat.z + 0.5), 2);
    }

    function dispatchWalkAndSit(npcId, entity, targetSeat) {
        if (!targetSeat || !isCreatureChatNpc(entity)) return false;
        makeStandUp(entity);
        if (entity.tags) {
            if (entity.tags.contains('cchat_waiting')) entity.tags.remove('cchat_waiting');
            entity.tags.add('cchat_seating_nav');
        }
        let distSq = seatDistanceSquared(entity, targetSeat);
        // 如果就在椅子身边 1.2 格内，直接坐下
        if (distSq <= 1.44) {
            console.info('[CreatureChat-Seat] NPC 距目标椅子极近，直接坐下');
            if (!actuallySitOn(entity, targetSeat.x, targetSeat.y, targetSeat.z, seatSurfaceOffset(targetSeat.kind))) {
                clearSeatAttempt(entity);
            }
            return;
        }

        // 否则进入高优先级寻路状态机：寻路 -> 到位 -> 坐下
        pendingSeatByNpc[npcId] = targetSeat;
        console.info('[CreatureChat-Seat] 发起 gotoPosition 寻路到椅子: ' + targetSeat.summary);
        let navRes = KubeJSEventHelper.gotoPosition(
            npcId,
            targetSeat.x + 0.5,
            targetSeat.y,
            targetSeat.z + 0.5,
            1.0,  // speed
            1.2,  // arrivalRadius
            200   // timeoutTicks (10s)
        );
        if (navRes && !navRes.isSuccess()) {
            console.warn('[CreatureChat-Seat] gotoPosition 失败: ' + navRes.getMessage() + '，直接尝试移动');
            if (entity.navigation) {
                entity.navigation.moveTo(targetSeat.x + 0.5, targetSeat.y, targetSeat.z + 0.5, 1.0);
            }
        }
    }

    function makeStandUp(entity) {
        if (!entity) return false;
        // Cleanup remains callable after revocation and cancels pending seating.
        delete pendingSeatByNpc[String(entity.uuid)];
        if (entity.tags && entity.tags.contains('cchat_seating_nav')) entity.tags.remove('cchat_seating_nav');
        try {
            let vehicle = null;
            if (typeof entity.getVehicle === 'function') {
                vehicle = entity.getVehicle();
            } else if (entity.vehicle) {
                vehicle = entity.vehicle;
            }

            if (isEntityRiding(entity) || vehicle) {
                entity.stopRiding();
                if (vehicle) {
                    try {
                        if (vehicle.tags && vehicle.tags.contains('cchat_seat')) {
                            vehicle.discard();
                        } else if (String(vehicle.type).includes('seat') || String(vehicle.type).includes('chair') || String(vehicle.type).includes('armor_stand')) {
                            vehicle.discard();
                        }
                    } catch (ev) {}
                }
            }

            if (entity.tags && entity.tags.contains('cchat_waiting')) {
                entity.tags.remove('cchat_waiting');
            }

            // 微调位置脱离碰撞箱，恢复自由行动
            try {
                if (typeof entity.setPos === 'function') {
                    entity.setPos(entity.x, entity.y + 0.1, entity.z);
                }
                if (entity.navigation) {
                    entity.navigation.stop();
                }
            } catch (ep) {}

            console.info('[CreatureChat-Seat] NPC ' + entity.uuid + ' 已成功执行 makeStandUp 起身脱困');
            return !isEntityRiding(entity);
        } catch (e) {
            console.warn('[CreatureChat-Seat] makeStandUp 异常: ' + e);
            return false;
        }
    }

    // Scheduled meal scripts reuse the same seat implementation as the
    // cchat:sit_down action.  Keep this bridge tiny so the furniture rules and
    // armor-stand fallback continue to have one owner.
    if (typeof global !== 'undefined') {
        global.creatureChatSeat = global.creatureChatSeat || {};
        global.creatureChatSeat.sitAtCurrent = function (entity, radius, position) {
            if (!isCreatureChatNpc(entity) || isEntityRiding(entity)) return false;
            var candidates = searchSeatCandidates(entity, radius || 8.0);
            if (!candidates || candidates.length === 0) return false;
            // A meal already resolved and navigated to its dining target.
            // Keep that target rather than choosing a different floor on arrival.
            var target = position ? candidates.filter(function (seat) {
                return seat.x === Math.floor(position.x) && seat.y === Math.floor(position.y)
                    && seat.z === Math.floor(position.z);
            })[0] : candidates[0];
            if (!target || seatDistanceSquared(entity, target) > 1.44) return false;
            return actuallySitOn(entity, target.x, target.y, target.z, seatSurfaceOffset(target.kind));
        };
        global.creatureChatSeat.sitOnGround = function (entity) {
            if (!isCreatureChatNpc(entity)) return false;
            if (isEntityRiding(entity)) return true;
            return sitOnGround(entity);
        };
        global.creatureChatSeat.standUp = makeStandUp;
        global.creatureChatSeat.isSitting = isEntityRiding;
        global.cchatSeatBridge = global.creatureChatSeat;
        global.ensureStandUp = makeStandUp;
        console.info('[CreatureChat-Seat] 已导出定时用餐座位桥');
    }


    // 动态行为看门狗：当任何就座/骑乘中的NPC被赋予显式外部寻路、跟随或近距战斗攻击时，自动起身脱困
        ServerEvents.tick(event => {
        if (event.server.tickCount % 40 !== 0) return; // 宽松轮询：每 2 秒一次，避免高频干扰
        try {
            let ActiveIndex = Java.loadClass('com.owlmaddie.tracker.ActiveChatEntityIndex');
            let server = event.server;
            for (let level of server.getAllLevels()) {
                let npcs = ActiveIndex.getUrgeTrackedEntities(level);
                if (!npcs) continue;
                let isEmpty = false;
                try {
                    if (typeof npcs.isEmpty === 'function') isEmpty = npcs.isEmpty();
                    else if (typeof npcs.size === 'function') isEmpty = npcs.size() === 0;
                    else if (Array.isArray(npcs)) isEmpty = npcs.length === 0;
                } catch (e) {}
                if (isEmpty) continue;

                for (let mob of npcs) {
                    if (!mob || mob.isRemoved()) continue;
                    if (isEntityRiding(mob)) {
                        let vehicle = mob.getVehicle ? mob.getVehicle() : mob.vehicle;
                        let isCchatSeat = vehicle && (
                            (vehicle.tags && vehicle.tags.contains('cchat_seat')) ||
                            String(vehicle.type).includes('armor_stand')
                        );
                        if (!isCchatSeat) continue;

                        let mountTime = 0;
                        try {
                            mountTime = mob.persistentData.getLong('cchat_seat_mount_time');
                        } catch (eM) {}
                        let w = mob.level || mob.world;
                        let curTime = w ? (typeof w.getGameTime === 'function' ? w.getGameTime() : (typeof w.getTime === 'function' ? w.getTime() : 0)) : 0;
                        let inProtectionWindow = mountTime > 0 && (curTime - mountTime < 100);

                        // 刚入座 100 tick (5秒) 保护窗口，坚决不拔起，也不调用 navigation.stop()
                        if (inProtectionWindow) {
                            continue;
                        }

                        // 如果正在寻路入座中，不拔起
                        if (mob.tags && mob.tags.contains('cchat_seating_nav')) {
                            continue;
                        }

                        // 只有当明确收到来自 CreatureChat 系统的外部寻路指令时（如玩家点选了去哪里、或 LLM 发起 gotoPosition），才协助脱困
                        let isExplicitNav = false;
                        try {
                            if (KubeJSEventHelper && KubeJSEventHelper.isNavigating && KubeJSEventHelper.isNavigating(String(mob.uuid))) {
                                isExplicitNav = true;
                            } else if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.isNavigating && CreatureChatEvents.isNavigating(String(mob.uuid))) {
                                isExplicitNav = true;
                            }
                        } catch (eNav) {}

                        if (isExplicitNav) {
                            console.info('[CreatureChat-Seat] 骑乘实体被赋予外部寻路任务，协助自动起身脱困 uuid=' + mob.uuid);
                            makeStandUp(mob);
                        }
                        // 极其宽松：不检测 combat target（战斗受创由 LivingHurtEvent 专门处理），不调用 mob.navigation.stop()，让实体安心就座
                    }
                }
            }
        } catch (ignored) {}
    });

    /**
     * 5. 对话动作注册（不注册 Resolver，消除诱导小模型多步调查的机制）
     */
    const register = typeof CreatureChatEvents !== 'undefined'
        ? CreatureChatEvents.registerExtensionAction
        : KubeJSEventHelper.registerExtensionAction;

    register(
        ACTION_NAMESPACE,
        'sit_down',
        'STRING',
        'Walk to and sit down on a nearby chair or bench. When asked to sit down or take a seat, choose this action (argument "A", "B", or "NONE"). Always speak natural dialogue first.',
        context => {
            try {
                let entityId = context.entityId();
                let rawArg = '';
                try {
                    if (typeof context.stringArgument === 'function') {
                        rawArg = String(context.stringArgument() || '');
                    } else if (context.stringArgument) {
                        rawArg = String(context.stringArgument);
                    } else if (context.argument) {
                        rawArg = typeof context.argument === 'function' ? String(context.argument() || '') : String(context.argument);
                    }
                } catch (e) {
                    rawArg = '';
                }
                rawArg = rawArg.trim().toUpperCase();

                let entity = getEntityByUuid(entityId);
                if (!entity) return result(false, 'entity not found');
                if (!isCreatureChatNpc(entity)) return result(false, 'CCHAT_IDENTITY_REQUIRED');

                // 现场实时扫描周围 10 格内的可用椅子候选
                let candidates = searchSeatCandidates(entity, 10.0);
                let targetSeat = null;

                if (candidates.length > 0) {
                    let options = seatOptionsByNpc[entityId] || {};
                    let match = rawArg.match(/[A-F]/);
                    let choice = match ? match[0] : null;

                    if (choice && options[choice]) {
                        targetSeat = options[choice];
                    } else {
                        // 智能匹配：如果周围有东边的椅子（dx > 0），优先选中东边的椅子；否则选择最近的一把椅子
                        let eastSeat = candidates.find(c => c.dx > 0 && Math.abs(c.dx) >= Math.abs(c.dz));
                        if (!eastSeat) eastSeat = candidates.find(c => c.dx > 0);
                        targetSeat = eastSeat || candidates[0];
                    }
                }

                if (targetSeat) {
                    console.info('[CreatureChat-Seat] 现场扫描成功命中目标椅子: ' + targetSeat.summary + '，发起寻路入座状态机！');
                    dispatchWalkAndSit(entityId, entity, targetSeat);
                    return result(true, 'moving to seat', '走向并坐到 ' + targetSeat.summary);
                } else {
                    console.info('[CreatureChat-Seat] 周围未扫描到可用椅子方块，就地坐下休息');
                    var sat = sitOnGround(entity);
                    return result(sat, sat ? 'sat down in place' : 'seat mount rejected',
                        sat ? '在身旁就地坐下休息' : '就地座位未能落地，已恢复自由行动');
                }
            } catch (err) {
                console.error('[CreatureChat-Seat] sit_down 回调异常: ' + err);
                return result(false, 'script_error: ' + err);
            }
        }
    );

    register(
        ACTION_NAMESPACE,
        'stand_up',
        'NONE',
        'Stand up from sitting or resting position.',
        context => {
            let entityId = context.entityId();
            let entity = getEntityByUuid(entityId);
            if (entity) {
                if (!isCreatureChatNpc(entity)) return result(false, 'CCHAT_IDENTITY_REQUIRED');
                makeStandUp(entity);
                return result(true, 'stood up', '站起身准备自由行动');
            }
            return result(false, 'entity not found');
        }
    );

    register(
        ACTION_NAMESPACE,
        'stand_still',
        'NONE',
        'Stay in place and stop wandering around when told to wait or stay.',
        context => {
            let entityId = context.entityId();
            let entity = getEntityByUuid(entityId);
            if (entity) {
                if (!isCreatureChatNpc(entity)) return result(false, 'CCHAT_IDENTITY_REQUIRED');
                entity.tags.add('cchat_waiting');
                if (entity.navigation) entity.navigation.stop();
                return result(true, 'standing still', '在原地等待中');
            }
            return result(false, 'entity not found');
        }
    );
})();
