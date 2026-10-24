// priority: 100
// cchat_meter_engine.js - CreatureChat 通用自定义数值与计量引擎运行时
// 规范文档参见: custom_meter_spec.md

(function () {
    if (typeof global === 'undefined') return;

    var registeredMeters = {};

    function readPersistentJson(entity, key, fallbackValue) {
        if (!entity || !entity.persistentData) return fallbackValue;
        try {
            var raw = entity.persistentData.getString(key);
            if (!raw) return fallbackValue;
            var parsed = JSON.parse(raw);
            return parsed !== null && parsed !== undefined ? parsed : fallbackValue;
        } catch (ignored) {
            return fallbackValue;
        }
    }

    function writePersistentJson(entity, key, value) {
        if (!entity || !entity.persistentData) return;
        try {
            entity.persistentData.putString(key, JSON.stringify(value));
        } catch (e) {
            console.warn('[CChatMeterEngine] 写入持久化 JSON 失败 [' + key + ']: ' + e);
        }
    }

    var CChatMeterEngine = {
        /**
         * 注册自定义数值 Schema
         * @param {Object} schema 
         */
        registerMeter: function (schema) {
            if (!schema || !schema.id) {
                console.warn('[CChatMeterEngine] 注册数值失败: 缺失必要 id');
                return;
            }
            registeredMeters[schema.id] = {
                id: schema.id,
                name: schema.name || schema.id,
                storage_model: schema.storage_model || 'SLIDING_WINDOW',
                current_tag: schema.current_tag || ('cchat_' + schema.id),
                total_tag: schema.total_tag || ('cchat_' + schema.id + '_total'),
                best_tag: schema.best_tag || ('cchat_' + schema.id + '_best'),
                recent_records_tag: schema.recent_records_tag || ('cchat_' + schema.id + '_recent_records'),
                diversity_history_tag: schema.diversity_history_tag || ('cchat_' + schema.id + '_recent_inputs'),
                single_threshold: Number(schema.single_threshold || schema.single_meal_threshold || 100),
                recent_records_limit: Number(schema.recent_records_limit || schema.recent_meals_limit || 12),
                diversity_history_limit: Number(schema.diversity_history_limit || schema.recent_foods_limit || 32),
                max_capacity: Number(schema.max_capacity || 100),
                drain_rate: Number(schema.drain_rate || 0)
            };
            console.info('[CChatMeterEngine] 已注册通用自定义数值: [' + schema.id + '] (' + registeredMeters[schema.id].name + ')');
        },

        /**
         * 获取数值定义 Schema
         */
        getSchema: function (meterId) {
            return registeredMeters[meterId] || null;
        },

        /**
         * 读取指定实体的当前数值状态
         */
        getMeterStatus: function (entity, meterId) {
            var schema = registeredMeters[meterId];
            if (!schema) {
                // 未显式注册时，按通用默认 Tag 兜底读取
                schema = {
                    id: meterId,
                    current_tag: 'cchat_' + meterId,
                    total_tag: 'cchat_' + meterId + '_total',
                    best_tag: 'cchat_' + meterId + '_best',
                    recent_records_tag: 'cchat_' + meterId + '_recent_records',
                    single_threshold: 100
                };
            }

            var data = entity ? entity.persistentData : null;
            var currentValue = 0;
            var totalEarned = 0;
            var bestScore = 0;

            try {
                if (data && data.contains(schema.current_tag)) {
                    currentValue = Number(data.getInt(schema.current_tag));
                }
                if (data && data.contains(schema.total_tag)) {
                    totalEarned = Number(data.getLong(schema.total_tag));
                }
                if (data && data.contains(schema.best_tag)) {
                    bestScore = Number(data.getInt(schema.best_tag));
                }
            } catch (ignored) {}

            var recentRecords = readPersistentJson(entity, schema.recent_records_tag, []);

            return {
                meterId: meterId,
                currentValue: currentValue,
                totalEarned: totalEarned,
                bestScore: bestScore,
                recentRecords: Array.isArray(recentRecords) ? recentRecords : [],
                singleThreshold: schema.single_threshold
            };
        },

        /**
         * 提交一次事件打分（底层自动维护滑动窗口累加、去重记录与历史最高）
         * @param {Entity} entity
         * @param {string} meterId
         * @param {number} eventScore 本次事件纯分
         * @param {Object} metadata 额外元数据（如输入物品队列、事件类型等）
         * @returns {Object} 结算结果摘要
         */
        submitEventScore: function (entity, meterId, eventScore, metadata) {
            var schema = registeredMeters[meterId];
            if (!schema) {
                this.registerMeter({ id: meterId });
                schema = registeredMeters[meterId];
            }

            var score = Math.max(0, Math.round(Number(eventScore) || 0));
            var oldStatus = this.getMeterStatus(entity, meterId);

            // 1. 滑动窗口更新
            var recentRecords = oldStatus.recentRecords.slice(0);
            recentRecords.unshift(score);
            if (recentRecords.length > schema.recent_records_limit) {
                recentRecords.length = schema.recent_records_limit;
            }

            // 2. 重新累加滑动总分
            var currentPoolValue = 0;
            for (var i = 0; i < recentRecords.length; i++) {
                currentPoolValue += Number(recentRecords[i]) || 0;
            }

            // 3. 统计累积与最佳
            var totalEarned = oldStatus.totalEarned + score;
            var bestScore = Math.max(oldStatus.bestScore, score);
            var isHighScore = score >= schema.single_threshold;

            // 4. 持久化回写 NBT
            try {
                if (entity && entity.persistentData) {
                    entity.persistentData.putInt(schema.current_tag, currentPoolValue);
                    entity.persistentData.putLong(schema.total_tag, totalEarned);
                    entity.persistentData.putInt(schema.best_tag, bestScore);
                }
            } catch (err) {
                console.warn('[CChatMeterEngine] 持久化 NBT 写入失败: ' + err);
            }

            writePersistentJson(entity, schema.recent_records_tag, recentRecords);

            // 5. 如果提供了输入道具去重历史，一并更新
            if (metadata && metadata.itemIds && Array.isArray(metadata.itemIds)) {
                var oldFoods = readPersistentJson(entity, schema.diversity_history_tag, []);
                var newFoods = Array.isArray(oldFoods) ? oldFoods.slice(0) : [];
                for (var f = metadata.itemIds.length - 1; f >= 0; f--) {
                    newFoods.unshift(metadata.itemIds[f]);
                }
                if (newFoods.length > schema.diversity_history_limit) {
                    newFoods.length = schema.diversity_history_limit;
                }
                writePersistentJson(entity, schema.diversity_history_tag, newFoods);
            }

            return {
                meterId: meterId,
                eventScore: score,
                currentPoolValue: currentPoolValue,
                totalEarned: totalEarned,
                bestScore: bestScore,
                isHighScore: isHighScore,
                threshold: schema.single_threshold
            };
        },

        /**
         * 扣减数值（例如用于伴飞消耗或技能消耗）
         */
        consumeValue: function (entity, meterId, amount) {
            var schema = registeredMeters[meterId];
            if (!schema) return false;
            var status = this.getMeterStatus(entity, meterId);
            var nextVal = Math.max(0, status.currentValue - Math.round(Number(amount) || 0));
            try {
                if (entity && entity.persistentData) {
                    entity.persistentData.putInt(schema.current_tag, nextVal);
                }
                return true;
            } catch (e) {
                return false;
            }
        },

        /**
         * 简单 FSM 条件表达式求值器 (支持 meter_id >= 100 等语法)
         */
        evaluateCondition: function (entity, expr) {
            if (!expr || typeof expr !== 'string') return true;
            var trimmed = expr.trim();
            if (!trimmed) return true;

            // 尝试匹配 <meter_id> (>=|<=|>|<|==) <number>
            var match = trimmed.match(/^([a-zA-Z0-9_]+)\s*(>=|<=|>|<|==)\s*([0-9.]+)$/);
            if (match) {
                var meterId = match[1];
                var op = match[2];
                var targetNum = parseFloat(match[3]);
                var status = this.getMeterStatus(entity, meterId);
                var val = status.currentValue;

                if (op === '>=') return val >= targetNum;
                if (op === '<=') return val <= targetNum;
                if (op === '>') return val > targetNum;
                if (op === '<') return val < targetNum;
                if (op === '==') return val === targetNum;
            }
            return false;
        }
    };

    // 默认内置注册灵梦的灵力供奉池 (完全对应 reimu_feed_quest.js 实机常量)
    CChatMeterEngine.registerMeter({
        id: 'reimu_spirit',
        name: '灵力供奉池',
        storage_model: 'SLIDING_WINDOW',
        current_tag: 'cchat_reimu_spirit',
        total_tag: 'cchat_reimu_spirit_total',
        best_tag: 'cchat_reimu_spirit_best_meal',
        recent_records_tag: 'cchat_reimu_spirit_recent_meals',
        diversity_history_tag: 'cchat_reimu_spirit_recent_foods',
        single_threshold: 100,
        recent_records_limit: 12,
        diversity_history_limit: 32
    });

    global.CChatMeterEngine = CChatMeterEngine;
})();
