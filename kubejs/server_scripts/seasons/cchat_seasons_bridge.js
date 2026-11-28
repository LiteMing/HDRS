// priority: 20
// SPDX-License-Identifier: AGPL-3.0-or-later
// ============================================================================
// CreatureChat & Ecliptic-Seasons 幻想乡岁时记与四季节气桥接系统
//
// 【系统设计与交付交接说明】
// 1. 核心定位：
//    将外部四季节气模组 (Ecliptic-Seasons / 黄道四季) 的天时地利数据，
//    深度转译为东方 Project 原生季历（第百三十季、四季之月、二十四节气）。
// 2. 双重注入链路：
//    A. 感知夹具 (Perception Fixture: [cchat:seasons_environment]):
//       通过 KubeJSEventHelper.onPlayerSendMessage 监听玩家发言瞬时向 NPC
//       注入时令夹具；最终六条窗口可能将其挤出，emit 成功不等于入提示词。
//    B. 动态世界知识库 (Curated World Knowledge):
//       gensokyo_current_calendar 常驻提供当前主世界季历，绕开六条夹具窗口。
//       gensokyo_active_festival 仅在节期存在，节期结束清理。
//       在脚本/世界加载、对话发起或显式同步时读取原模组 API；不注册 tick 轮询。
//       若当日为节日，向全局注入该活动知识条目；节期结束后自动 delete 清理，
//       实现非节日不常驻、节期内动态生效；活动文案属于整合包设定。
// 3. 状态机接口：
//    global.cchatEnvironmentSources.seasons 提供独立、类型化的维度环境字段。
//    原实体状态接口仅保留兼容；新节点不再搜索附近实体来读取日历。
// ============================================================================

(function (root) {
    // API 的首年为 1，映射为第百三十季 (129 + 1 = 130)。
    var BASE_ERA_OFFSET = 129;
    var PRODUCER_ID = 'cchat:seasons_environment';
    var CALENDAR_KNOWLEDGE_ID = 'gensokyo_current_calendar';
    var FESTIVAL_KNOWLEDGE_ID = 'gensokyo_active_festival';

    // ------------------------------------------------------------------------
    // 二十四节气与月份汉化映射字典
    // ------------------------------------------------------------------------
    var SOLAR_TERM_NAMES = {
        'BEGINNING_OF_SPRING': '立春', 'RAIN_WATER': '雨水', 'INSECTS_AWAKENING': '惊蛰',
        'SPRING_EQUINOX': '春分', 'FRESH_GREEN': '清明', 'GRAIN_RAIN': '谷雨',
        'BEGINNING_OF_SUMMER': '立夏', 'LESSER_FULLNESS': '小满', 'GRAIN_IN_EAR': '芒种',
        'SUMMER_SOLSTICE': '夏至', 'LESSER_HEAT': '小暑', 'GREATER_HEAT': '大暑',
        'BEGINNING_OF_AUTUMN': '立秋', 'END_OF_HEAT': '处暑', 'WHITE_DEW': '白露',
        'AUTUMNAL_EQUINOX': '秋分', 'COLD_DEW': '寒露', 'FIRST_FROST': '霜降',
        'BEGINNING_OF_WINTER': '立冬', 'LIGHT_SNOW': '小雪', 'HEAVY_SNOW': '大雪',
        'WINTER_SOLSTICE': '冬至', 'LESSER_COLD': '小寒', 'GREATER_COLD': '大寒'
    };

    var SEASON_MONTH_NAMES = {
        'SPRING': '春之月',
        'SUMMER': '夏之月',
        'AUTUMN': '秋之月',
        'WINTER': '冬之月'
    };

    var SUB_SEASON_NAMES = {
        'EARLY_SPRING': '孟春', 'MID_SPRING': '仲春', 'LATE_SPRING': '季春',
        'EARLY_SUMMER': '孟夏', 'MID_SUMMER': '仲夏', 'LATE_SUMMER': '季夏',
        'EARLY_AUTUMN': '孟秋', 'MID_AUTUMN': '仲秋', 'LATE_AUTUMN': '季秋',
        'EARLY_WINTER': '孟冬', 'MID_WINTER': '仲冬', 'LATE_WINTER': '季冬'
    };

    /**
     * 将数字转为东方幻想乡规范纪年（如 130 -> '百三十', 131 -> '百三十一'）
     * 对应东方原作格式：『第百三十季』
     */
    function toChineseNumber(num) {
        var digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
        if (num <= 0) return '零';
        if (num < 10) return digits[num];
        if (num < 20) return (num === 10 ? '十' : '十' + digits[num % 10]);
        if (num < 100) {
            var tens = Math.floor(num / 10), rem = num % 10;
            return digits[tens] + '十' + (rem > 0 ? digits[rem] : '');
        }
        if (num < 1000) {
            var hundreds = Math.floor(num / 100), rem100 = num % 100;
            var res = (hundreds === 1 ? '百' : digits[hundreds] + '百');
            if (rem100 === 0) return res;
            if (rem100 < 10) return res + '零' + digits[rem100];
            if (rem100 < 20) return res + '一十' + (rem100 % 10 > 0 ? digits[rem100 % 10] : '');
            var t = Math.floor(rem100 / 10), r = rem100 % 10;
            return res + digits[t] + '十' + (r > 0 ? digits[r] : '');
        }
        return String(num);
    }

    // ------------------------------------------------------------------------
    // 底层 Java 反射类安全载入（必须使用 Java.loadClass 避免 KubeJS 6 语法冲突）
    // ------------------------------------------------------------------------
    var KubeJSEventHelper = null;
    try {
        KubeJSEventHelper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
    } catch (e) {
        console.warn('[GensokyoCalendar] 无法加载 KubeJSEventHelper: ' + e);
    }

    var EclipticSeasonsApiClass = null;
    try {
        EclipticSeasonsApiClass = Java.loadClass('com.teamtea.eclipticseasons.api.EclipticSeasonsApi');
    } catch (e) {
        console.warn('[GensokyoCalendar] 无法加载 EclipticSeasonsApi: ' + e);
    }

    var WorldKnowledgeEditor = null;
    var WorldKnowledgeScope = null;
    try {
        WorldKnowledgeEditor = Java.loadClass('com.owlmaddie.knowledge.WorldKnowledgeEditor');
        WorldKnowledgeScope = Java.loadClass('com.owlmaddie.knowledge.WorldKnowledgeEditor$Scope');
    } catch (e) {
        console.warn('[GensokyoCalendar] 无法加载 WorldKnowledgeEditor: ' + e);
    }

    var Collections = null;
    var JavaArrayList = null;
    try {
        Collections = Java.loadClass('java.util.Collections');
        JavaArrayList = Java.loadClass('java.util.ArrayList');
    } catch (e) {}

    // 同类失败仅在原因变化时记录，避免每次对话/心跳刷屏。
    var lastWarnings = {};
    function warnOnce(operation, message) {
        message = String(message);
        if (lastWarnings[operation] === message) return;
        lastWarnings[operation] = message;
        console.warn('[GensokyoCalendar] ' + operation + ': ' + message);
    }

    function operationSucceeded(result, operation) {
        if (result && typeof result.isSuccess === 'function' && result.isSuccess()) {
            delete lastWarnings[operation];
            return true;
        }
        var message = result && typeof result.getMessage === 'function' ? result.getMessage() : '接口未返回成功回执';
        warnOnce(operation, message);
        return false;
    }

    /**
     * 获取 MinecraftServer 实例
     */
    function getServer() {
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    /**
     * 安全提取 Level/ServerLevel 对象
     * 兼容实体的 level 属性或方法、服务器的 overworld 方法或属性。
     */
    function resolveLevel(target, server) {
        try {
            if (target) {
                // 传入的已经是 Level 时直接保留，不能悄悄替换成主世界。
                if (target.minecraftLevel && target.minecraftLevel !== target) return target.minecraftLevel;
                if (target.dimension != null && (typeof target.getDayTime === 'function'
                    || typeof target.getGameTime === 'function' || typeof target.getBlockState === 'function')) return target;
                if (target.level) {
                    if (typeof target.level === 'function') return target.level();
                    return target.level;
                }
                if (typeof target.getLevel === 'function') return target.getLevel();
            }
            var s = server || getServer();
            if (s) {
                if (typeof s.overworld === 'function') return s.overworld();
                if (typeof s.getOverworld === 'function') return s.getOverworld();
                if (s.overworld) return s.overworld;
            }
        } catch (e) {
            console.error('[GensokyoCalendar] 解析 Level 异常: ' + e);
        }
        return null;
    }

    /**
     * KubeJS 的 LevelKJS#kjs$getDimension 会把 dimension 暴露为 ResourceLocation 属性；
     * 原生 Java Level 则保留 dimension() -> ResourceKey。两种宿主形状都要兼容。
     * 维度仅是夹具元数据，读取失败时不能丢弃已经成功取得的节气快照。
     */
    function getDimensionId(level) {
        try {
            var dimension = typeof level.dimension === 'function' ? level.dimension() : level.dimension;
            if (dimension == null && typeof level.getDimension === 'function') dimension = level.getDimension();
            if (dimension == null) return '';
            if (typeof dimension.location === 'function') return String(dimension.location());
            if (dimension.location != null) return String(dimension.location);
            return String(dimension);
        } catch (e) {
            warnOnce('读取日历维度', e);
            return '';
        }
    }

    /**
     * 获取 Ecliptic Seasons API 单例
     */
    var eclipticApi = null;
    function getEclipticApi() {
        if (eclipticApi) return eclipticApi;
        try {
            if (EclipticSeasonsApiClass && typeof EclipticSeasonsApiClass.getInstance === 'function') {
                eclipticApi = EclipticSeasonsApiClass.getInstance();
                return eclipticApi;
            }
        } catch (e) {
            console.warn('[GensokyoCalendar] 加载 EclipticSeasonsApi 实例失败: ' + e);
        }
        return null;
    }

    /**
     * 加载本地节日配置文件 (gensokyo_festivals.json)
     */
    var festivalCache = null;
    var festivalConfigValid = false;
    function validateFestivalsConfig(config) {
        if (!config || !Array.isArray(config.festivals)) throw new Error('festivals 必须是数组');
        var ids = Object.create(null);
        var terms = Object.keys(SOLAR_TERM_NAMES);
        var seasons = ['SPRING', 'SUMMER', 'AUTUMN', 'WINTER'];
        function validDay(day) {
            return typeof day === 'number' && isFinite(day) && Math.floor(day) === day && (day === -1 || day > 0);
        }
        for (var i = 0; i < config.festivals.length; i++) {
            var fest = config.festivals[i];
            if (!fest || typeof fest !== 'object' || Array.isArray(fest)) throw new Error('节日 #' + (i + 1) + ' 必须是对象');
            if (typeof fest.id !== 'string' || !/^[a-z0-9_.:-]+$/.test(fest.id) || Object.prototype.hasOwnProperty.call(ids, fest.id)) {
                throw new Error('节日 id 无效或重复: ' + fest.id);
            }
            ids[fest.id] = true;
            if (typeof fest.name !== 'string' || !fest.name.trim() || typeof fest.knowledge_statement !== 'string' || !fest.knowledge_statement.trim()) {
                throw new Error(fest.id + ': name 和 knowledge_statement 必须是非空字符串');
            }
            if (('【时令活动】' + fest.name + '：' + fest.knowledge_statement).length > 4000) throw new Error(fest.id + ': 世界知识文案超过 4000 字符');
            if (fest.term && terms.indexOf(fest.term) < 0) throw new Error(fest.id + ': 未知节气 ' + fest.term);
            if (fest.season && seasons.indexOf(fest.season) < 0) throw new Error(fest.id + ': 未知季节 ' + fest.season);
            if (fest.term && fest.season && seasons[Math.floor(terms.indexOf(fest.term) / 6)] !== fest.season) {
                throw new Error(fest.id + ': 季节与节气矛盾');
            }
            var day = fest.day_in_term;
            if (Array.isArray(day)) {
                if (!day.length || !day.every(validDay)) throw new Error(fest.id + ': 日期数组只允许正整数或 -1');
            } else if (day !== undefined && day !== null && day !== 0 && !validDay(day)) {
                throw new Error(fest.id + ': day_in_term 只允许 0、正整数、-1 或日期数组');
            }
        }
        return config;
    }

    function loadFestivalsConfig() {
        if (festivalCache !== null) return festivalCache;
        try {
            var path = 'kubejs/server_scripts/seasons/gensokyo_festivals.json';
            // java.io / java.nio 受 KubeJS 服务端类过滤限制，使用内置 JsonIO。
            if (typeof JsonIO === 'undefined' || typeof JsonIO.readString !== 'function') throw new Error('JsonIO.readString 不可用');
            var content = JsonIO.readString(path);
            festivalCache = validateFestivalsConfig(JSON.parse(String(content)));
            festivalConfigValid = true;
            console.info('[GensokyoCalendar] 成功载入节日配置表: 包含 ' + festivalCache.festivals.length + ' 个节日');
            return festivalCache;
        } catch (e) {
            console.error('[GensokyoCalendar] 读取节日配置文件失败: ' + e);
        }
        // 无效配置与明确的空表不同：不能据此删除已存在的节日知识。
        festivalConfigValid = false;
        festivalCache = { festivals: [] };
        return festivalCache;
    }

    /**
     * 判断某个节日是否在当前节气与日期内活跃
     * @param {Object} fest 节日定义对象
     * @param {string} termKey 节气英文枚举（如 WINTER_SOLSTICE）
     * @param {string} seasonKey 季节英文枚举（如 WINTER）
     * @param {number} dayInTerm 节气内天数 (1-based: 1..N)
     * @param {number} termDuration 节气总天数 (如 7)
     */
    function isFestivalActive(fest, termKey, seasonKey, dayInTerm, termDuration) {
        var matchTerm = !fest.term || fest.term === termKey;
        var matchSeason = !fest.season || fest.season === seasonKey;
        if (!matchTerm || !matchSeason) return false;

        // 规则 1: 未指定或为 0 -> 整个节气全程活跃
        if (fest.day_in_term === undefined || fest.day_in_term === null || fest.day_in_term === 0) {
            return true;
        }
        // 规则 2: 数组 -> 匹配数组中的任意天数 (如 [1, 2])
        if (Array.isArray(fest.day_in_term)) {
            for (var k = 0; k < fest.day_in_term.length; k++) {
                if (fest.day_in_term[k] === dayInTerm || (fest.day_in_term[k] === -1 && dayInTerm === termDuration)) return true;
            }
            return false;
        }
        // 规则 3: -1 -> 节气最后一天生效（如除夕大晦日）
        if (fest.day_in_term === -1) {
            return (dayInTerm === termDuration);
        }
        // 规则 4: 单一数字匹配
        return (fest.day_in_term === dayInTerm);
    }

    /**
     * 核心：提取幻想乡当前时令快照
     * 会自动读取 Ecliptic Seasons 的节气、季节、亚季、年数并映射为东方历
     */
    function getCalendarSnapshot(rawLevel, server) {
        var api = getEclipticApi();
        if (!api) return null;

        var level = resolveLevel(rawLevel, server);
        if (!level) return null;

        try {
            // 维度检查与回落保护：若当前维度未启用四季，回退到主世界
            if (!api.isSeasonEnabled(level)) {
                var srv = server || getServer();
                var overworld = srv ? resolveLevel(null, srv) : null;
                if (overworld && api.isSeasonEnabled(overworld)) {
                    level = overworld;
                } else {
                    return null;
                }
            }

            var solarTerm = api.getSolarTerm(level);
            var season = api.getSeason(level);
            var subSeason = api.getSubSeason(level);
            var solarYear = Number(api.getSolarYear(level));
            var termDuration = Number(api.getLastingDaysOfEachTerm(level));
            var dayInTerm = Number(api.getDayInTerm(level)) + 1; // 转为 1..N 天

            var termKey = String(solarTerm.name());
            var seasonKey = String(season.name());
            var subKey = subSeason ? String(subSeason.name()) : '';
            if (!Object.prototype.hasOwnProperty.call(SOLAR_TERM_NAMES, termKey) || !Object.prototype.hasOwnProperty.call(SEASON_MONTH_NAMES, seasonKey)
                || !isFinite(solarYear) || Math.floor(solarYear) !== solarYear || solarYear < 1
                || !isFinite(termDuration) || Math.floor(termDuration) !== termDuration || termDuration < 1
                || !isFinite(dayInTerm) || Math.floor(dayInTerm) !== dayInTerm || dayInTerm < 1 || dayInTerm > termDuration) return null;

            var eraYearNumber = BASE_ERA_OFFSET + solarYear;
            var eraString = '第' + toChineseNumber(eraYearNumber) + '季';
            var seasonMonth = SEASON_MONTH_NAMES[seasonKey] || '现世之月';
            var subName = SUB_SEASON_NAMES[subKey] || '';
            var termChinese = SOLAR_TERM_NAMES[termKey] || termKey;

            // 检查今日活跃节日
            var activeFestival = null;
            var config = loadFestivalsConfig();
            if (config && config.festivals) {
                for (var i = 0; i < config.festivals.length; i++) {
                    var fest = config.festivals[i];
                    if (isFestivalActive(fest, termKey, seasonKey, dayInTerm, termDuration)) {
                        activeFestival = fest;
                        break;
                    }
                }
            }

            return {
                era: eraString,
                eraYear: eraYearNumber,
                seasonMonth: seasonMonth,
                subSeason: subName,
                solarTerm: termChinese,
                termKey: termKey,
                seasonKey: seasonKey,
                subKey: subKey,
                solarYear: solarYear,
                dayInTerm: dayInTerm,
                termDuration: termDuration,
                activeFestival: activeFestival,
                festivalConfigValid: festivalConfigValid,
                dimension: getDimensionId(level)
            };
        } catch (e) {
            console.error('[GensokyoCalendar] 计算时令快照异常: ' + e);
            return null;
        }
    }

    /**
     * 格式化为注入 NPC 上下文的感知夹具文本
     */
    function formatPerceptionSummary(snap) {
        if (!snap) return '';
        var base = '【时令】' + snap.era + '·' + snap.seasonMonth
            + (snap.subSeason ? '（' + snap.subSeason + '）' : '')
            + '，' + snap.solarTerm + '第' + snap.dayInTerm + '/' + snap.termDuration + '天。';
        if (!snap.festivalConfigValid) {
            base += '节庆未知。';
        } else if (snap.activeFestival) {
            base += '今日节庆：' + snap.activeFestival.name + '。';
        } else {
            base += '今日无节庆。';
        }
        return base;
    }

    // ------------------------------------------------------------------------
    // 感知源注册 (registerPerceptionProducer)
    // ------------------------------------------------------------------------
    var producerRegistered = false;
    function ensureProducer() {
        if (producerRegistered) return true;
        try {
            var api = (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.registerPerceptionProducer)
                ? CreatureChatEvents
                : KubeJSEventHelper;
            if (api && api.registerPerceptionProducer) {
                var result = api.registerPerceptionProducer(PRODUCER_ID, 'P1_LOCAL_ENHANCED', 600000);
                if (!operationSucceeded(result, '注册感知源')) return false;
                producerRegistered = true;
                console.info('[GensokyoCalendar] 成功注册感知源: ' + PRODUCER_ID);
                return true;
            }
        } catch (e) {
            console.error('[GensokyoCalendar] 注册 PerceptionProducer 异常: ' + e);
        }
        return false;
    }

    // 脚本载入时立即注册一次
    ensureProducer();

    /**
     * 向目标 NPC 实体注入瞬时时令感知
     */
    var perceptionReceiptLogged = false;
    function syncNpcSeasonPerception(npcId, rawLevel, server) {
        if (!npcId) return false;
        var snap = getCalendarSnapshot(rawLevel, server);
        if (!snap) { warnOnce('注入时令感知', '无法取得有效日历快照 npc=' + npcId); return false; }

        if (!ensureProducer()) return false;
        var text = formatPerceptionSummary(snap);
        if (!text) return false;
        // 缓冲区上限为 256；完整活动文案另由 WORLD 知识提供。
        if (text.length > 256) text = text.substring(0, 255) + '…';

        try {
            var now = Date.now();
            var fixture = {
                fixtureId: 'gensokyo_season_env',
                producer: PRODUCER_ID,
                subject: { type: 'calendar', id: 'gensokyo:seasons' },
                observerNpcId: String(npcId),
                dimension: snap.dimension,
                authority: 'P1_LOCAL_ENHANCED',
                confidence: 1,
                summary: text,
                observedAt: now,
                expiresAt: now + 600000
            };
            var api = (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.emitPerceptionFixture)
                ? CreatureChatEvents
                : KubeJSEventHelper;
            if (api && api.emitPerceptionFixture) {
                if (!operationSucceeded(api.emitPerceptionFixture(String(npcId), JSON.stringify(fixture)), '注入时令感知')) return false;
                if (!perceptionReceiptLogged && JavaArrayList && KubeJSEventHelper
                    && typeof KubeJSEventHelper.listPerceptionFixturesForPlayer === 'function') {
                    var stored = new JavaArrayList(KubeJSEventHelper.listPerceptionFixturesForPlayer(String(npcId), ''));
                    var found = false;
                    for (var i = 0; i < stored.size(); i++) {
                        var item = stored.get(i);
                        if (String(item.producer()) === PRODUCER_ID && String(item.fixtureId()) === fixture.fixtureId) { found = true; break; }
                    }
                    if (!found) { warnOnce('回读时令感知', '发送成功但共享缓冲区未找到夹具 npc=' + npcId); return false; }
                    perceptionReceiptLogged = true;
                    console.info('[GensokyoCalendar] 时令夹具发送并回读成功 npc=' + npcId + '；最终提示词仍受六条夹具窗口限制');
                }
                return true;
            }
            warnOnce('注入时令感知', 'emitPerceptionFixture 接口不可用');
        } catch (e) {
            warnOnce('注入时令感知', e);
        }
        return false;
    }

    /**
     * 动态同步当前存档 WORLD 知识：日历常驻、节日按期插拔。
     * 每次写入后使用返回的新 revision，避免两条记录在同一心跳相互冲突。
     */
    var lastKnowledgeSignature = null;
    var lastKnowledgeServer = null;
    function reconcileKnowledgeEntry(server, payload, id, statement) {
        var entries = new JavaArrayList(payload.entries());
        var existing = null;
        for (var i = 0; i < entries.size(); i++) {
            var entry = entries.get(i);
            if (String(entry.id) === id) { existing = entry; break; }
        }
        var result;
        if (statement) {
            if (existing && String(existing.statement) === statement && String(existing.status) === 'approved') return payload;
            result = WorldKnowledgeEditor.upsert(server, WorldKnowledgeScope.WORLD, id, statement, Collections.emptyList(), String(payload.revision()));
        } else {
            if (!existing) return payload;
            result = WorldKnowledgeEditor.delete(server, WorldKnowledgeScope.WORLD, id, String(payload.revision()), true);
        }
        if (!operationSucceeded(result, '同步世界知识 ' + id)) return null;
        return result.getPayload();
    }

    function syncWorldKnowledgeFestival(server, snap, force) {
        if (!server || !snap || !WorldKnowledgeEditor || !WorldKnowledgeScope || !JavaArrayList || !Collections) return false;
        try {
            var targetFestival = snap.activeFestival;
            var statement = targetFestival ? '【时令活动】' + targetFestival.name + '：' + targetFestival.knowledge_statement : '';
            // CChat 普通 CHAT 的最终夹具窗口硬编码为 6；原生观察与座椅/交谈候选
            // 会挤掉共享日历，即使 emit 成功也不保证进入提示词。日历因此另走
            // WORLD 常驻知识入口，普通日也提供日期；不修改/抢占其他感知源。
            // 只给日历事实；完整节庆设定由独立活动条目提供，不重复塞入日历。
            var calendarStatement = formatPerceptionSummary(snap).substring(0, 4000);
            var signature = JSON.stringify([calendarStatement, snap.festivalConfigValid, statement]);
            // 只在日期/节庆/配置改变时读取持久化快照，避免定时复核文件。
            // force 用于编辑器手工修改/删除本脚本条目后的显式修复。
            if (!force && lastKnowledgeServer === server && lastKnowledgeSignature === signature) return snap.festivalConfigValid;
            var currentSnap = WorldKnowledgeEditor.snapshot(server, WorldKnowledgeScope.WORLD);
            if (!operationSucceeded(currentSnap, '读取节日世界知识')) return false;
            var payload = currentSnap.getPayload();
            if (!payload) return false;
            // Snapshot.entries 使用 List.copyOf；Rhino 不能反射访问 List12/ListN 的方法。
            // 在公开的 ArrayList 构造器内复制，之后只在公开实现上调用 size/get。
            payload = reconcileKnowledgeEntry(server, payload, CALENDAR_KNOWLEDGE_ID, calendarStatement);
            if (!payload) return false;
            // 无效配置不能解释成非节日，更不能删除持久化的节日条目。
            if (snap.festivalConfigValid && !reconcileKnowledgeEntry(server, payload, FESTIVAL_KNOWLEDGE_ID, statement)) return false;
            if (lastKnowledgeServer !== server || lastKnowledgeSignature !== signature) {
                console.info('[GensokyoCalendar] 当前季历 WORLD 知识同步成功: ' + snap.era + ' ' + snap.solarTerm + ' 第' + snap.dayInTerm + '天');
            }
            lastKnowledgeSignature = signature;
            lastKnowledgeServer = server;
            return snap.festivalConfigValid;
        } catch (e) {
            warnOnce('同步节日世界知识', e);
        }
        return false;
    }

    function syncCurrentWorldCalendar(server, force) {
        var s = server || getServer();
        if (!s) return false;
        var snap = getCalendarSnapshot(null, s);
        return snap ? syncWorldKnowledgeFestival(s, snap, force) : false;
    }

    // ------------------------------------------------------------------------
    // 监听玩家对话发起事件 (KubeJSEventHelper.onPlayerSendMessage)
    // ------------------------------------------------------------------------
    try {
        var onMsg = (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.onPlayerSendMessage)
            ? CreatureChatEvents.onPlayerSendMessage
            : (KubeJSEventHelper && KubeJSEventHelper.onPlayerSendMessage ? KubeJSEventHelper.onPlayerSendMessage : null);
        if (onMsg) {
            onMsg(function (event) {
                try {
                    var npcId = event.entityId || (typeof event.getEntityId === 'function' ? event.getEntityId() : null);
                    var player = event.player ? event.player : (typeof event.getPlayer === 'function' ? event.getPlayer() : null);
                    var entity = typeof event.getEntity === 'function' ? event.getEntity() : event.entity;
                    var level = resolveLevel(entity || player, null);
                    // 请求前按需读 API；仅当日历/配置变化时才同步 WORLD。
                    syncCurrentWorldCalendar(null, false);
                    if (npcId) {
                        syncNpcSeasonPerception(npcId, level, null);
                    } else warnOnce('玩家消息事件', '缺少目标 entityId');
                } catch (e) {
                    console.error('[GensokyoCalendar] onPlayerSendMessage 异常: ' + e);
                }
            });
            console.info('[GensokyoCalendar] 成功挂载 onPlayerSendMessage 监听器');
        }
    } catch (e) {
        console.warn('[GensokyoCalendar] 挂载 onPlayerSendMessage 失败: ' + e);
    }

    // ------------------------------------------------------------------------
    // 加载时初始化；无人对话时不读取日历、不复核知识文件。
    // ------------------------------------------------------------------------
    ServerEvents.loaded(function (event) {
        syncCurrentWorldCalendar(event.server, false);
    });
    // /reload 不重新触发 ServerEvents.loaded；已运行的世界在脚本载入时初始化。
    syncCurrentWorldCalendar(null, false);

    // ------------------------------------------------------------------------
    // 状态源接口：供 Web Editor / 外部 FSM 状态机读取
    // ------------------------------------------------------------------------
    root.cchatEnvironmentSources = root.cchatEnvironmentSources || {};
    root.cchatEnvironmentSources.seasons = {
        id: 'seasons', name: '幻想乡时令',
        description: '读取当前维度；未启用四季时沿用主世界日历。节庆按配置顺序取首个匹配项。',
        available: function () { return !!getEclipticApi(); },
        fields: function () {
            var config = loadFestivalsConfig();
            function options(names) { return Object.keys(names).map(function (key) { return { id: key, name: names[key] }; }); }
            return [
                { id: 'season', name: '季节', type: 'enum', options: options(SEASON_MONTH_NAMES) },
                { id: 'solar_term', name: '节气', type: 'enum', options: options(SOLAR_TERM_NAMES) },
                { id: 'sub_season', name: '亚季', type: 'enum', options: options(SUB_SEASON_NAMES) },
                { id: 'solar_year', name: '模组历年', type: 'number', integer: true, min: 1 },
                { id: 'era_year', name: '幻想乡季历年', type: 'number', integer: true, min: 1 },
                { id: 'day_in_term', name: '节气内第几天', type: 'number', integer: true, min: 1 },
                { id: 'term_duration', name: '每节气天数', type: 'number', integer: true, min: 1 },
                { id: 'is_festival', name: '节庆进行中', type: 'boolean', available: festivalConfigValid },
                { id: 'festival_id', name: '当前节庆', type: 'enum', available: festivalConfigValid,
                    options: [{ id: '', name: '无活动' }].concat(config.festivals.map(function (festival) { return { id: festival.id, name: festival.name }; })) }
            ];
        },
        read: function (level, server) {
            var requested = resolveLevel(level, server), snap = getCalendarSnapshot(requested, server);
            if (!snap) throw Error('ENVIRONMENT_SNAPSHOT_UNAVAILABLE:seasons');
            return { requested_dimension: getDimensionId(requested), dimension: snap.dimension,
                values: { season: snap.seasonKey, solar_term: snap.termKey, sub_season: snap.subKey || null,
                    solar_year: snap.solarYear, era_year: snap.eraYear, day_in_term: snap.dayInTerm, term_duration: snap.termDuration,
                    is_festival: snap.festivalConfigValid ? !!snap.activeFestival : null,
                    festival_id: snap.festivalConfigValid ? snap.activeFestival ? snap.activeFestival.id : '' : null } };
        }
    };
    root.cchatEntityStateSources = root.cchatEntityStateSources || {};
    root.cchatEntityStateSources.seasons = {
        id: 'seasons',
        name: '幻想乡时令',
        deprecated: '旧接口检测附近其他实体；新条件请选择环境字段比较，来源为幻想乡时令。',
        states: ['SPRING', 'SUMMER', 'AUTUMN', 'WINTER', 'FESTIVAL_ACTIVE', 'UNKNOWN'],
        available: function () { return !!getEclipticApi(); },
        supports: function () { return true; },
        read: function (entity, server) {
            var level = resolveLevel(entity, server);
            var snap = getCalendarSnapshot(level, server);
            if (!snap) return { state: 'UNKNOWN' };
            return {
                state: snap.activeFestival ? 'FESTIVAL_ACTIVE' : snap.seasonKey,
                era: snap.era,
                season_month: snap.seasonMonth,
                sub_season: snap.subSeason,
                solar_term: snap.solarTerm,
                day_in_term: snap.dayInTerm,
                is_festival: !!snap.activeFestival,
                festival_name: snap.activeFestival ? snap.activeFestival.name : ''
            };
        }
    };

    // ------------------------------------------------------------------------
    // 全局调试与控制台 API
    // ------------------------------------------------------------------------
    root.cchatGensokyoCalendar = {
        getSnapshot: function (level) { return getCalendarSnapshot(level, null); },
        reloadConfig: function () {
            festivalCache = null; festivalConfigValid = false; lastKnowledgeSignature = null;
            if (root.CchatEnvironmentSources) root.CchatEnvironmentSources.invalidate();
            return loadFestivalsConfig();
        },
        syncNpc: syncNpcSeasonPerception,
        syncKnowledge: syncCurrentWorldCalendar
    };

    console.info('[GensokyoCalendar] 幻想乡四季节气桥接系统已加载完毕 [calendar-environment-source-v6]');
})(typeof global !== 'undefined' ? global : globalThis);
