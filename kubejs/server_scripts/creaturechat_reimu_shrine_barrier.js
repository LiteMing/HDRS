// priority: 80
/**
 * creaturechat_reimu_shrine_barrier.js
 * 
 * 博丽神社破魔圣域结界 (Hakurei Shrine Sanctuary Barrier)
 * 
 * 功能机制：
 * 1. 刷怪抑制 (Spawn Prevention)：
 *    在博丽神社范围（以赛钱箱/灵梦家为中心半径 32 格，或神社结构边界 + 8 格外延）内，
 *    彻底拦截并取消敌对怪物（僵尸、骷髅、苦力怕、蜘蛛、女巫、掠夺者等）的自然生成。
 * 
 * 2. 仿苦力怕避猫驱赶与结界排斥 (Cat-and-Creeper Style Avoidance & Repel)：
 *    对在神社外围森林生成后游荡靠近神社的敌对怪物：
 *    - 28格感应区：清除其针对灵梦或室内目标的仇恨，赋予其远离神社核心的逃跑寻路（以 1.25x 移速向外侧撤离）。
 *    - 16格核心圣域（近门/走廊/榻榻米）：结界施加强效向外弹开冲量与破魔微粒，杜绝怪物破门或闯入灵梦休息室。
 */

(function () {
    'use strict';

    var BARRIER_TAG = 'cchat_shrine_barrier';
    var DONATION_LOCATION_NAME = '博丽神社/赛钱箱';
    var HOME_LOCATION_NAME = '博丽神社/灵梦小憩';
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';

    var SANCTUARY_SPAWN_RADIUS = 32.0;
    var SANCTUARY_FLEE_RADIUS = 28.0;
    var SANCTUARY_PUSH_RADIUS = 16.0;
    var SANCTUARY_DAMAGE_INTERVAL_TICKS = 40; // 每 2 秒 (40 tick) 结算一次
    var SANCTUARY_DAMAGE_AMOUNT = 4.0;         // 每次造成 4 点 (2颗心) 类似潮涌核心的破魔伤害

    // 内存中的结界核心注册表：key -> { dimension, x, y, z, bounds, lastSeenTick }
    var activeBarriers = {};

    /**
     * 类似潮涌核心的伤害结算，施加破魔/魔法伤害
     */
    function applyConduitBarrierDamage(entity, amount) {
        if (!entity || !entity.isAlive()) return;
        try {
            if (typeof entity.attack === 'function') {
                entity.attack(amount);
                return;
            }
        } catch (e1) {}

        try {
            var dmgSrc = null;
            if (entity.damageSources) {
                dmgSrc = entity.damageSources().magic();
            } else if (entity.level && entity.level.damageSources) {
                dmgSrc = entity.level.damageSources().magic();
            }
            if (dmgSrc && typeof entity.hurt === 'function') {
                entity.hurt(dmgSrc, amount);
                return;
            }
        } catch (e2) {}

        try {
            var hp = entity.health !== undefined ? entity.health : (entity.getHealth ? entity.getHealth() : 0);
            if (hp > 0) {
                var newHp = Math.max(0, hp - amount);
                if (entity.setHealth) entity.setHealth(newHp);
                else entity.health = newHp;
                entity.hurtMarked = true;
            }
        } catch (e3) {}
    }

    function log(msg) {
        console.info('[ShrineBarrier] ' + msg);
    }

    /**
     * 判断实体是否为敌对怪物（普通怪物、袭击者、未驯服且带攻击性的敌对生物）
     * 严格排除：玩家、博丽灵梦、女仆、友好东方角色、已驯服宠物
     */
    function isHostileMonster(entity) {
        if (!entity || !entity.isAlive()) return false;
        if (entity.isPlayer && entity.isPlayer()) return false;

        var typeStr = '';
        try {
            typeStr = String(entity.type ? (entity.type.id || entity.type) : '');
        } catch (e) {}

        // 排除灵梦及各类东方/女仆NPC与友好生物
        if (typeStr.indexOf('shrine_maiden') !== -1 ||
            typeStr.indexOf('touhou') !== -1 ||
            typeStr.indexOf('youkaishomecoming:reimu') !== -1) {
            return false;
        }

        // 排除已驯服宠物
        try {
            if (entity.isTame && entity.isTame()) return false;
        } catch (eTame) {}

        // 1. 判断是否为敌对怪物分类
        var isMonster = false;
        if (entity.monster === true) {
            isMonster = true;
        } else if (entity.type && String(entity.type.category).toLowerCase() === 'monster') {
            isMonster = true;
        } else {
            try {
                var EnemyClass = Java.loadClass('net.minecraft.world.entity.monster.Enemy');
                if (EnemyClass && EnemyClass.isInstance(entity)) isMonster = true;
            } catch (eEnemy) {}
        }

        // 2. Raiders (掠夺者、卫道士、女巫等袭击者)
        if (!isMonster) {
            try {
                var RaidersTag = Java.loadClass('net.minecraft.tags.EntityTypeTags').RAIDERS;
                if (RaidersTag && entity.getType && entity.getType().is && entity.getType().is(RaidersTag)) {
                    isMonster = true;
                }
            } catch (eRaid) {}
        }

        // 3. 特殊生物：中立生物若未激怒，不视为入侵怪物（如末影人）
        if (typeStr.indexOf('enderman') !== -1 || typeStr.indexOf('iron_golem') !== -1) {
            var isAngry = false;
            try {
                if (typeof entity.isAngry === 'function') isAngry = entity.isAngry();
                else if (entity.getTarget && entity.getTarget() != null) isAngry = true;
            } catch (eAng) {}
            if (!isAngry) return false;
        }

        return isMonster;
    }

    /**
     * 判断坐标点是否处于指定的结界保护区内
     */
    function isInsideBarrier(barrier, x, y, z, customRadius) {
        if (!barrier) return false;
        
        // 优先使用结构精准包围盒（如果有）
        if (barrier.bounds && barrier.bounds.hasBounds) {
            var pad = 8.0;
            if (x >= barrier.bounds.minX - pad && x <= barrier.bounds.maxX + pad &&
                z >= barrier.bounds.minZ - pad && z <= barrier.bounds.maxZ + pad &&
                y >= barrier.bounds.minY - 4.0 && y <= barrier.bounds.maxY + 12.0) {
                return true;
            }
        }

        // 圆柱形距离判定
        var r = customRadius || barrier.radius || SANCTUARY_SPAWN_RADIUS;
        var dx = x - barrier.x;
        var dz = z - barrier.z;
        if (dx * dx + dz * dz <= r * r) {
            // 高度范围限制在中心点上下 24 格内
            if (Math.abs(y - barrier.y) <= 24.0) {
                return true;
            }
        }
        return false;
    }

    /**
     * 判断指定维度与坐标是否落在任何一个已注册的神社结界内
     */
    function isPositionProtected(dimension, x, y, z, customRadius) {
        var dimStr = String(dimension || '');
        for (var key in activeBarriers) {
            var b = activeBarriers[key];
            if (!b) continue;
            if (b.dimension === dimStr && isInsideBarrier(b, x, y, z, customRadius)) {
                return b;
            }
        }
        return null;
    }

    /**
     * 注册或刷新一个神社结界锚点
     */
    function registerBarrier(dimension, x, y, z, bounds, source) {
        var dimStr = String(dimension || 'minecraft:overworld');
        var key = dimStr + '|' + Math.floor(x / 16) + '|' + Math.floor(z / 16);
        activeBarriers[key] = {
            dimension: dimStr,
            x: Number(x),
            y: Number(y),
            z: Number(z),
            bounds: bounds || null,
            radius: SANCTUARY_SPAWN_RADIUS,
            source: source || 'dynamic',
            lastSeenTime: Date.now()
        };
    }

    /**
     * 1. 刷怪生成拦截 (EntityEvents.spawned)
     * 在博丽神社圣域范围内，从源头上阻止敌对怪物的生成
     */
    EntityEvents.spawned(function (event) {
        try {
            var entity = event.entity;
            if (!entity) return;
            var level = event.level || entity.level;
            if (!level) return;

            // 仅对敌对怪物进行拦截
            if (!isHostileMonster(entity)) return;

            var dim = String(level.dimension ? (level.dimension.location ? level.dimension.location() : level.dimension) : '');
            var barrier = isPositionProtected(dim, entity.x, entity.y, entity.z, SANCTUARY_SPAWN_RADIUS);

            if (barrier) {
                // 位于博丽神社圣域，取消生成并安全丢弃
                event.cancel();
                try {
                    if (typeof entity.discard === 'function') entity.discard();
                } catch (eDisc) {}
            }
        } catch (err) {
            // 容错不崩溃
        }
    });

    /**
     * 2. 周期巡检与驱逐逻辑 (ServerEvents.tick)
     * 每 10 tick (0.5秒) 运行一次：
     * A. 扫描并同步当前世界中的灵梦位置与神社塞钱箱，动态维持结界核心。
     * B. 对从结界外走入感应区 (28格) 的怪物执行仿猫避苦力怕逃跑 AI 与核心圣域 (16格) 物理排斥。
     */
    ServerEvents.tick(function (event) {
        if (event.server.tickCount % 10 !== 0) return;

        var server = event.server;

        try {
            var ActiveIndex = Java.loadClass('com.owlmaddie.tracker.ActiveChatEntityIndex');
            for (var level of server.getAllLevels()) {
                var dim = String(level.dimension ? (level.dimension.location ? level.dimension.location() : level.dimension) : '');

                // A. 同步灵梦 Shrine 锚点
                var npcs = ActiveIndex.getUrgeTrackedEntities(level);
                if (npcs) {
                    for (var npc of npcs) {
                        if (!npc || npc.isRemoved()) continue;
                        var typeStr = String(npc.type ? (npc.type.id || npc.type) : '');
                        if (typeStr.indexOf('shrine_maiden') === -1) continue;

                        // 检查灵梦是否拥有神社主结构绑定
                        var home = null;
                        try {
                            var homeStr = npc.persistentData ? npc.persistentData.getString('cchat_home_structure') : '';
                            if (homeStr) home = JSON.parse(homeStr);
                        } catch (eH) {}

                        if (home && home.hasBounds) {
                            registerBarrier(dim, home.x, home.y, home.z, home, 'reimu_home_structure');
                        } else {
                            // 检查赛钱箱位置
                            var donationLoc = null;
                            try {
                                if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.getLocation) {
                                    var loc = CreatureChatEvents.getLocation(String(npc.uuid), DONATION_LOCATION_NAME);
                                    if (loc && loc.length >= 3) donationLoc = { x: loc[0], y: loc[1], z: loc[2] };
                                }
                            } catch (eD) {}

                            if (donationLoc) {
                                registerBarrier(dim, donationLoc.x, donationLoc.y, donationLoc.z, null, 'donation_box');
                            } else {
                                // 灵梦自身位置（处于 SHRINE 模式时）
                                var isShrine = true;
                                if (typeof global !== 'undefined' && global.reimuMode && typeof global.reimuMode.isShrineMode === 'function') {
                                    isShrine = global.reimuMode.isShrineMode(npc);
                                }
                                if (isShrine) {
                                    registerBarrier(dim, npc.x, npc.y, npc.z, null, 'reimu_shrine_mode');
                                }
                            }
                        }
                    }
                }

                // B. 针对该维度所有激活的结界，扫描周围侵入的怪物并实施驱逐
                for (var bKey in activeBarriers) {
                    var barrier = activeBarriers[bKey];
                    if (!barrier || barrier.dimension !== dim) continue;

                    // 扫描 28 格范围内的实体
                    var AABB = Java.loadClass('net.minecraft.world.phys.AABB');
                    var r = SANCTUARY_FLEE_RADIUS;
                    var box = new AABB(
                        barrier.x - r, barrier.y - 12.0, barrier.z - r,
                        barrier.x + r, barrier.y + 16.0, barrier.z + r
                    );

                    var candidates = level.getEntitiesWithin(box);
                    if (!candidates) continue;

                    for (var entity of candidates) {
                        if (!entity || !entity.isAlive() || !isHostileMonster(entity)) continue;

                        var dx = entity.x - barrier.x;
                        var dz = entity.z - barrier.z;
                        var dist = Math.hypot(dx, dz);
                        if (dist <= 0.001) {
                            dx = 1.0;
                            dz = 0.0;
                            dist = 1.0;
                        }

                        // 朝外方向归一化向量
                        var nx = dx / dist;
                        var nz = dz / dist;

                        // 1. 仇恨清除：若怪物正把灵梦或室内目标视为目标，清除其仇恨
                        try {
                            var tgt = entity.getTarget ? entity.getTarget() : entity.target;
                            if (tgt) {
                                var tType = String(tgt.type ? (tgt.type.id || tgt.type) : '');
                                if (tgt.isPlayer && tgt.isPlayer()) {
                                    // 若目标玩家也在结界内，强行剥离仇恨
                                    if (isInsideBarrier(barrier, tgt.x, tgt.y, tgt.z, SANCTUARY_SPAWN_RADIUS)) {
                                        if (entity.setTarget) entity.setTarget(null);
                                    }
                                } else if (tType.indexOf('shrine_maiden') !== -1 || isInsideBarrier(barrier, tgt.x, tgt.y, tgt.z, SANCTUARY_SPAWN_RADIUS)) {
                                    if (entity.setTarget) entity.setTarget(null);
                                }
                            }
                        } catch (eTgt) {}

                        // 2. 仿苦力怕避猫机制：寻路朝结界外逃离 (Flee)
                        try {
                            if (entity.navigation) {
                                var fleeDist = 14.0;
                                var targetX = entity.x + nx * fleeDist;
                                var targetZ = entity.z + nz * fleeDist;
                                entity.navigation.moveTo(targetX, entity.y, targetZ, 1.25);
                            }
                        } catch (eNav) {}

                        // 3. 核心圣域斥力反弹 (Pushback) - 靠近 16 格门廊与内室时
                        if (dist < SANCTUARY_PUSH_RADIUS) {
                            try {
                                var pushPower = 0.40 + (SANCTUARY_PUSH_RADIUS - dist) * 0.015;
                                entity.setDeltaMovement(nx * pushPower, 0.12, nz * pushPower);
                                entity.hurtMarked = true;

                                // 施放破魔排斥粒子
                                try {
                                    server.runCommandSilent(
                                        'particle wax_off ' +
                                        entity.x.toFixed(2) + ' ' + (entity.y + 0.8).toFixed(2) + ' ' + entity.z.toFixed(2) +
                                        ' 0.25 0.3 0.25 0.02 5'
                                    );
                                } catch (ePart) {}
                            } catch (ePush) {}
                        }

                        // 4. 类似潮涌核心对溺尸的缓慢破魔扣血 (Conduit-like gradual purification damage)
                        // 每 40 tick (2 秒) 对侵入结界范围内的敌对生物造成 4 点魔法破魔伤害
                        if (event.server.tickCount % SANCTUARY_DAMAGE_INTERVAL_TICKS === 0) {
                            applyConduitBarrierDamage(entity, SANCTUARY_DAMAGE_AMOUNT);
                            try {
                                server.runCommandSilent(
                                    'particle enchant ' +
                                    entity.x.toFixed(2) + ' ' + (entity.y + 1.0).toFixed(2) + ' ' + entity.z.toFixed(2) +
                                    ' 0.3 0.4 0.3 0.08 6'
                                );
                            } catch (eDmgPart) {}
                        }
                    }
                }
            }
        } catch (eMain) {}
    });

    // 导出结界接口供其它脚本与调试调用
    if (typeof global !== 'undefined') {
        global.shrineBarrier = {
            isProtected: function (dim, x, y, z, customRadius) {
                return !!isPositionProtected(dim, x, y, z, customRadius);
            },
            register: registerBarrier,
            getBarriers: function () {
                return activeBarriers;
            },
            isHostile: isHostileMonster
        };
    }

    log('博丽神社圣域结界系统已加载（已激活：刷怪拦截 + 仿避猫驱逐与圣域斥力）。');
})();
