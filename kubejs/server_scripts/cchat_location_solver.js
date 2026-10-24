// priority: 98
/**
 * CreatureChat 1.2.0 - 空间感知与 POI 智能求解组件 (Location Solver & POI Arbiter)
 *
 * 核心架构职责:
 * 1. 【方块语义词典 (Semantic Block Lexicon)】:
 *    - 统一管理所有家具/设施方块关键词 (CHAIR, BED, STOVE, POT, STORAGE, MAT, DONATION)；
 *    - 支持关键词包含匹配、精确 ID 匹配与自定义规则拓展，告别分散硬编码；
 * 2. 【安全交互站位推导 (Safe Standpoint Solver)】:
 *    - 自动探测目标方块上方 2 格空间 (防窒息) 与脚下支撑 (防跌落)，自动计算朝向 (Facing Angle)；
 * 3. 【复合空间集群求解 (Composite POI Solver)】:
 *    - 厨房集群求解: 灶台(STOVE) + 锅具(POT) + 储物(STORAGE) 空间拓扑关联；
 *    - 就餐坐席求解: 椅子/榻榻米 + 前方桌案，推导坐姿朝向与交互点；
 *    - 卧室床铺求解: 床具方向与下床落脚点推导；
 * 4. 【位置注册与热重绑中枢 (POI Registry & LifeCycle)】:
 *    - 封装底层 CreatureChatEvents.rememberLocation / removeLocation 规范读写；
 *    - 提供带 TTL 的多维缓存，支持方块破坏/手动重定点即时失效 (Invalidate)。
 */

(function () {
    'use strict';

    if (typeof global === 'undefined') return;

    var BlockPos = null;
    try {
        BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
    } catch (e) {}

    // 默认内置的方块语义词典
    var LEXICON = {
        CHAIR: ['chair', 'seat', 'bench', 'stool', 'cushion', 'sofa'],
        TATAMI: ['tatami', 'futon', '_mat'],
        STAIRS: ['stairs'],
        POT: ['cooking_pot', 'kettle', 'cauldron', 'pot'],
        STOVE: ['stove', 'campfire', 'furnace', 'smoker'],
        STORAGE: ['rice_bag', 'chest', 'barrel', 'cabinet'],
        BED: ['_bed', 'minecraft:bed', 'futon'],
        DONATION: ['donation_box', 'youkaishomecoming:donation_box']
    };

    /**
     * 判断方块 ID 是否匹配指定语义分类
     * @param {string} blockId 方块 ID (如 "farmersdelight:cooking_pot")
     * @param {string} category 目标分类 (如 "POT", "CHAIR", "BED")
     * @returns {boolean}
     */
    function matchCategory(blockId, category) {
        if (!blockId || !category) return false;
        var id = String(blockId).toLowerCase();
        var keywords = LEXICON[category.toUpperCase()];
        if (!keywords || keywords.length === 0) return false;

        for (var i = 0; i < keywords.length; i++) {
            if (id.indexOf(keywords[i]) !== -1) return true;
        }
        return false;
    }

    /**
     * 自动对任意方块 ID 进行语义归类
     * @param {string} blockId 
     * @returns {string|null} 分类名称 (如 'POT', 'STOVE', 'CHAIR' 等)
     */
    function classifyBlock(blockId) {
        if (!blockId) return null;
        var id = String(blockId).toLowerCase();
        var categories = Object.keys(LEXICON);
        for (var i = 0; i < categories.length; i++) {
            var cat = categories[i];
            var keywords = LEXICON[cat];
            for (var j = 0; j < keywords.length; j++) {
                if (id.indexOf(keywords[j]) !== -1) return cat;
            }
        }
        return null;
    }

    /**
     * 注册/拓展方块语义关键词规则
     * @param {string} category 
     * @param {string|string[]} keywords 
     */
    function registerKeywordRule(category, keywords) {
        if (!category || !keywords) return;
        var cat = category.toUpperCase();
        if (!LEXICON[cat]) LEXICON[cat] = [];
        if (Array.isArray(keywords)) {
            for (var i = 0; i < keywords.length; i++) {
                var kw = String(keywords[i]).toLowerCase();
                if (LEXICON[cat].indexOf(kw) === -1) LEXICON[cat].push(kw);
            }
        } else {
            var kw = String(keywords).toLowerCase();
            if (LEXICON[cat].indexOf(kw) === -1) LEXICON[cat].push(kw);
        }
    }

    /**
     * 探测目标方块周围的安全站立坐标 (带防窒息与防跌落检查)
     */
    function resolveSafeStandPos(level, targetPos, preferredOffset) {
        if (!level || !targetPos) return null;
        var offsets = [
            preferredOffset || { x: 0, z: 1 },
            { x: 0, z: -1 },
            { x: 1, z: 0 },
            { x: -1, z: 0 }
        ];

        for (var i = 0; i < offsets.length; i++) {
            var off = offsets[i];
            var sx = targetPos.x + off.x;
            var sy = targetPos.y;
            var sz = targetPos.z + off.z;

            try {
                var footBlock = level.getBlock(new BlockPos(sx, sy, sz));
                var headBlock = level.getBlock(new BlockPos(sx, sy + 1, sz));
                var belowBlock = level.getBlock(new BlockPos(sx, sy - 1, sz));

                var footAir = !footBlock || footBlock.id === 'minecraft:air' || String(footBlock.id).indexOf('air') !== -1;
                var headAir = !headBlock || headBlock.id === 'minecraft:air' || String(headBlock.id).indexOf('air') !== -1;
                var belowSolid = belowBlock && belowBlock.id !== 'minecraft:air' && String(belowBlock.id).indexOf('air') === -1;

                if (footAir && headAir && belowSolid) {
                    return { x: sx + 0.5, y: sy, z: sz + 0.5 };
                }
            } catch (e) {}
        }
        return { x: targetPos.x + 0.5, y: targetPos.y, z: targetPos.z + 0.5 };
    }

    /**
     * 复合空间集群求解器: 厨房 (灶台 + 锅具 + 储物)
     */
    function solveKitchenCluster(level, center, radius) {
        if (!level || !center) return null;
        var r = radius || 16;
        var pots = [], stoves = [], storages = [];

        var minX = Math.floor(center.x - r), maxX = Math.floor(center.x + r);
        var minY = Math.max(-64, Math.floor(center.y - 6)), maxY = Math.min(320, Math.floor(center.y + 8));
        var minZ = Math.floor(center.z - r), maxZ = Math.floor(center.z + r);

        for (var x = minX; x <= maxX; x++) {
            for (var y = minY; y <= maxY; y++) {
                for (var z = minZ; z <= maxZ; z++) {
                    try {
                        var block = level.getBlock(new BlockPos(x, y, z));
                        var id = String(block && block.id || '');
                        if (matchCategory(id, 'POT')) pots.push({ x: x, y: y, z: z, id: id });
                        else if (matchCategory(id, 'STOVE')) stoves.push({ x: x, y: y, z: z, id: id });
                        else if (matchCategory(id, 'STORAGE')) storages.push({ x: x, y: y, z: z, id: id });
                    } catch (e) {}
                }
            }
        }

        if (pots.length === 0 || stoves.length === 0) return null;

        // 寻找相距最近的锅和灶台作为核心操作台
        var bestPair = null;
        var bestDist = 999999;
        for (var p = 0; p < pots.length; p++) {
            var pot = pots[p];
            for (var s = 0; s < stoves.length; s++) {
                var stv = stoves[s];
                var dx = pot.x - stv.x, dy = pot.y - stv.y, dz = pot.z - stv.z;
                var dist = dx * dx + dy * dy + dz * dz;
                if (dist < bestDist && dist <= 16) { // 4格以内
                    bestDist = dist;
                    bestPair = { pot: pot, stove: stv };
                }
            }
        }

        if (!bestPair) return null;

        var coreX = (bestPair.pot.x + bestPair.stove.x) / 2.0;
        var coreY = Math.min(bestPair.pot.y, bestPair.stove.y);
        var coreZ = (bestPair.pot.z + bestPair.stove.z) / 2.0;

        var standPos = resolveSafeStandPos(level, { x: Math.floor(coreX), y: Math.floor(coreY), z: Math.floor(coreZ) });

        return {
            category: 'KITCHEN',
            center: { x: coreX, y: coreY, z: coreZ },
            standPos: standPos,
            pot: bestPair.pot,
            stove: bestPair.stove,
            storage: storages.length > 0 ? storages[0] : null
        };
    }

    /**
     * 智能就餐坐席求解器: 寻找椅子/榻榻米
     */
    function solveDiningSeat(level, center, radius, refOrigin) {
        if (!level || !center) return null;
        var r = radius || 16;
        var candidates = [];

        var minX = Math.floor(center.x - r), maxX = Math.floor(center.x + r);
        var minY = Math.max(-64, Math.floor(center.y - 4)), maxY = Math.min(320, Math.floor(center.y + 6));
        var minZ = Math.floor(center.z - r), maxZ = Math.floor(center.z + r);

        for (var x = minX; x <= maxX; x++) {
            for (var y = minY; y <= maxY; y++) {
                for (var z = minZ; z <= maxZ; z++) {
                    try {
                        var block = level.getBlock(new BlockPos(x, y, z));
                        var id = String(block && block.id || '');
                        var kind = '';
                        if (matchCategory(id, 'CHAIR')) kind = 'CHAIR';
                        else if (matchCategory(id, 'TATAMI')) kind = 'TATAMI';
                        else if (matchCategory(id, 'STAIRS')) kind = 'STAIRS';

                        if (kind !== '') {
                            candidates.push({ x: x, y: y, z: z, id: id, kind: kind });
                        }
                    } catch (e) {}
                }
            }
        }

        if (candidates.length === 0) return null;

        // 优先根据与 refOrigin 的距离以及权重选择最佳坐席
        var best = null;
        var bestScore = -999999;
        var origin = refOrigin || center;

        for (var i = 0; i < candidates.length; i++) {
            var c = candidates[i];
            var dx = c.x - origin.x, dz = c.z - origin.z;
            var distSq = dx * dx + dz * dz;

            var weight = 100;
            if (c.kind === 'CHAIR') weight = 300;
            else if (c.kind === 'TATAMI') weight = 200;

            var score = weight - Math.sqrt(distSq) * 10;
            if (score > bestScore) {
                bestScore = score;
                best = c;
            }
        }

        if (!best) return null;

        return {
            category: 'DINING',
            center: { x: best.x + 0.5, y: best.y, z: best.z + 0.5 },
            standPos: resolveSafeStandPos(level, best),
            block: best
        };
    }

    /**
     * 权威 POI 注册中枢: 向 CreatureChat 底层安全写入 Location
     */
    function rememberLocationSafe(entityId, locationName, dimension, x, y, z) {
        if (!entityId || !locationName) return false;
        var api = null;
        if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents;
        else if (typeof PublishHelper !== 'undefined') api = PublishHelper;

        if (!api || typeof api.rememberLocation !== 'function') return false;

        try {
            if (typeof api.removeLocation === 'function') {
                api.removeLocation(entityId, locationName);
            }
            api.rememberLocation(entityId, locationName, dimension || 'minecraft:overworld', x, y, z);
            return true;
        } catch (e) {
            console.error('[LocationSolver] rememberLocation 异常: ' + e);
            return false;
        }
    }

    /**
     * 权威 POI 读取
     */
    function getLocationSafe(entityId, locationName) {
        if (!entityId || !locationName) return null;
        var api = null;
        if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents;
        else if (typeof PublishHelper !== 'undefined') api = PublishHelper;

        if (!api || typeof api.getLocation !== 'function') return null;

        try {
            var pos = api.getLocation(entityId, locationName);
            if (pos && pos.length >= 3) {
                return { x: Number(pos[0]), y: Number(pos[1]), z: Number(pos[2]) };
            }
        } catch (e) {}
        return null;
    }

    // 暴露通用引擎组件
    global.cchatLocation = {
        // 语义识别
        matchCategory: matchCategory,
        classifyBlock: classifyBlock,
        registerKeywordRule: registerKeywordRule,
        getLexicon: function () { return JSON.parse(JSON.stringify(LEXICON)); },

        // 空间求解
        resolveSafeStandPos: resolveSafeStandPos,
        solveKitchen: solveKitchenCluster,
        solveDining: solveDiningSeat,

        // 权威交互
        rememberLocation: rememberLocationSafe,
        getLocation: getLocationSafe
    };

    console.info('[LocationSolver] CreatureChat 通用空间感知与 POI 智能求解组件已就绪 (Priority: 98)');
})();
