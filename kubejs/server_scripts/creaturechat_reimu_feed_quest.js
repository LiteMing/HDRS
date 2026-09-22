// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 专项脚本：灵梦定时用餐与投喂统计 (Reimu Feed Quest)
// 联动：Youkai's Homecoming (妖归)「满足的灵梦」隐藏成就 (youkaishomecoming:main/feed_reimu)
// 与 CreatureChat 礼物背包系统 (GiftPoolManager) 与对话广播。
//
// 核心逻辑：
// 1. 统计检测：空手潜行右键或点击互动面板「投喂进度」按钮，查看作息、灵力与投喂进度；
// 2. 定时用餐：早、中、晚读取“博丽神社/餐桌”地点，去餐桌就座后连续吃最多 5 份；
//    找不到饭桌或无法就座时，原地就座并连续吃最多 3 份；
//    每一份都按“取出、等待 10 秒、完成食用”循环，不会瞬间连续吃完；
// 3. 食物挑选：接受可食用且不带妖归 flesh_food 标签的食物，优先凑定食/茶点，兼顾赠送者图鉴；
// 4. 进食与结算：正常消耗手持物、播放吃东西音效；在线玩家即时结算，离线玩家记录增量并在下次登录时补发。

(function () {
    const UUID = Java.loadClass('java.util.UUID');
    const ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    const InteractionHand = Java.loadClass('net.minecraft.world.InteractionHand');
    const UseAnim = Java.loadClass('net.minecraft.world.item.UseAnim');
    const ItemStack = Java.loadClass('net.minecraft.world.item.ItemStack');
    const TagKey = Java.loadClass('net.minecraft.tags.TagKey');
    const Registries = Java.loadClass('net.minecraft.core.registries.Registries');
    const ForgeRegistries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries');
    const LevelResource = Java.loadClass('net.minecraft.world.level.storage.LevelResource');
    const JsonObject = Java.loadClass('com.google.gson.JsonObject');
    const JsonArray = Java.loadClass('com.google.gson.JsonArray');
    const JsonIO = Java.loadClass('dev.latvian.mods.kubejs.util.JsonIO');
    let ComponentClass = null;
    try { ComponentClass = Java.loadClass('net.minecraft.network.chat.Component'); } catch (e) {
        try { ComponentClass = Java.loadClass('net.minecraft.text.Text'); } catch (e2) {}
    }

    let GiftPoolManager = null;
    let YHCriteriaTriggers = null;
    let YHEffects = null;
    let ReimuEntityClass = null;
    let ReimuReflectionClass = null;
    let GiftRecordClass = null;

    try {
        GiftPoolManager = Java.loadClass('com.owlmaddie.items.GiftPoolManager');
    } catch (e) {
        console.warn('[ReimuFeed] GiftPoolManager 类加载失败: ' + e);
    }

    try {
        GiftRecordClass = Java.loadClass('com.owlmaddie.items.GiftRecord');
    } catch (e) {}

    try {
        YHCriteriaTriggers = Java.loadClass('dev.xkmc.youkaishomecoming.init.registrate.YHCriteriaTriggers');
    } catch (e) {
        console.warn('[ReimuFeed] YHCriteriaTriggers 类加载失败: ' + e);
    }

    try {
        YHEffects = Java.loadClass('dev.xkmc.youkaishomecoming.init.registrate.YHEffects');
    } catch (e) {}

    try {
        ReimuEntityClass = Java.loadClass('dev.xkmc.youkaishomecoming.content.entity.reimu.ReimuEntity');
        try { ReimuReflectionClass = ReimuEntityClass.__javaObject__; } catch (e1) {}
    } catch (e) {}

    const ADV_LOCATION = new ResourceLocation('youkaishomecoming', 'main/feed_reimu');
    const FLESH_FOOD_TAG = TagKey.create(Registries.ITEM, new ResourceLocation('youkaishomecoming', 'flesh_food'));
    const REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    const DINING_LOCATION_NAME = '博丽神社/餐桌';

    // Rhino cannot call java.lang.Class#isInstance on a Java.loadClass result.
    // Use Forge's entity-type registry instead; this also follows the actual
    // YH registration name (shrine_maiden), rather than the Java class name.
    function isReimuEntity(entity) {
        if (!entity) return false;
        try {
            let key = ForgeRegistries.ENTITY_TYPES.getKey(entity.getType());
            if (key && String(key.toString()) === REIMU_ENTITY_ID) return true;
        } catch (e) {
        }
        try {
            return ReimuReflectionClass && String(entity.getClass().getName())
                === String(ReimuReflectionClass.getName());
        } catch (e) {
            return false;
        }
    }

    function entityUuidString(entity) {
        if (!entity) return null;
        try {
            if (entity.uuid !== undefined && entity.uuid !== null) {
                return String(entity.uuid);
            }
        } catch (e) {}
        try {
            return entity.getUUID().toString();
        } catch (e) {}
        return null;
    }

    // 缓存 ReimuEntity.feedCD 反射字段
    let feedCdField = null;
    function getFeedCD(reimu) {
        try {
            if (global.reimuFeedBridge) {
                let bridged = global.reimuFeedBridge.getFeedCD(reimu);
                if (bridged >= 0) return bridged;
            }
        } catch (e) {}
        try {
            if (!feedCdField && ReimuEntityClass) {
                if (ReimuReflectionClass) {
                    feedCdField = ReimuReflectionClass.getDeclaredField('feedCD');
                    feedCdField.setAccessible(true);
                }
            }
            if (feedCdField) {
                return feedCdField.getInt(reimu);
            }
        } catch (e) {
            console.error('[ReimuFeed] getFeedCD 反射失败: ' + e);
        }
        return -1;
    }

    function setFeedCD(reimu, cd) {
        try {
            if (global.reimuFeedBridge) {
                global.reimuFeedBridge.setFeedCD(reimu, cd);
                return;
            }
        } catch (e) {}
        try {
            if (!feedCdField && ReimuEntityClass) {
                if (ReimuReflectionClass) {
                    feedCdField = ReimuReflectionClass.getDeclaredField('feedCD');
                    feedCdField.setAccessible(true);
                }
            }
            if (feedCdField) {
                feedCdField.setInt(reimu, Math.max(0, cd));
            }
        } catch (e) {
            console.error('[ReimuFeed] setFeedCD 反射失败: ' + e);
        }
    }

    // 吃掉台词模板（零 token 消耗）
    const EATING_QUOTES = [
        '（啊呜啊呜……咀嚼）哈~ 多谢 {player} 送来的【{food}】，味道真不错呢，神社要是每天都有这么好吃的点心就好了~',
        '呼……吃饱了吃饱了！【{food}】果然名不虚传，多谢款待啦，{player}！',
        '（咽下）嗯~ 这个【{food}】手艺真棒！{player}，下次如果还有的话记得再带点来呗？',
        '多谢 {player} 送的【{food}】！神社的赛钱箱要是也能像肚子一样塞满就好了……',
        '（满足地擦了擦嘴角）唔呼呼~ 肚子里暖洋洋的！{player}，你送的【{food}】太合我胃口啦！',
        '（腮帮子鼓鼓地嚼着，眼睛微微一亮）……唔！意外地相当合胃口嘛！虽然很想说“区区【{food}】可收买不了博丽巫女”……不过既然是 {player} 特意供奉的，今天就勉强多夸你两句好了~',
        '（满足地擦了擦嘴角，托着下巴斜睨过来）呼啊……整个人都暖和起来了。好吃是挺好吃啦，不过下次要是能直接折算成等额的香火钱塞进赛钱箱，博丽神明的保佑说不定还会更灵验哦，{player}？'
    ];

    // 定时用餐每一份都遵循“拿出 -> 捧着等待 -> 完成食用”的节奏。
    // 服务端每秒推进一次状态，因此 200 ticks 正好是现实中的 10 秒。
    const MEAL_WAITING_QUOTES = [
        '（吹了吹刚出锅的热气，满脸期待）呼呼……好烫！不过闻着真香，趁热吃最美味了~',
        '（捧着热腾腾的【{food}】闻了闻，咽了咽口水）好诱人的香味……那我就不客气地开动啦！',
        '（仔细端详着手中的【{food}】）热气腾腾的，光是看着就让人食指大动呢~ 先小口尝尝看！',
        '（轻轻吹凉一点，心满意足地捧着）呼……肚子早就抗议半天了，终于能吃上热乎饭菜啦。',
        '（双手合十轻声念叨）我开动了——（深吸一口香气）唔，趁热吃才对得起这么香的饭菜！',
        '（双手捧着热气腾腾的【{food}】轻吹，喉咙轻轻咽了咽）好诱人的香气……这可是好不容易才等到的饭点，博丽的神明在上了，我可要毫无保留地开动了！',
        '（轻轻扇动着刚出锅的香气，双眼放光）唔……这个闻起来比想象的还要诱人得多啊。稍微等稍微等，凉一点点就立刻把它消灭掉！'
    ];

    const FINISH_SELF_COOKED_QUOTES = [
        '（满足地揉了揉肚子，放下碗筷）呼……多谢款待！自己下厨煮的米饭虽然简单，但填饱肚子的感觉真踏实~',
        '（长舒一口气，脸上露出惬意的微笑）哈啊~ 吃得饱饱的，肚子总算不叫了。稍微休息一下就去干活吧！',
        '（心满意足地擦了擦嘴）呼……果然热腾腾的米饭才是最棒的。有力气了，今天也得好好打起精神呢~',
        '（心满意足地捧着空饭碗，长舒一口气）呼……自己下厨煮的白米饭虽然朴素，但能把肚子结结实实填饱的感觉真好。有力气了，今天也得稍微打起点精神呢。'
    ];

    const FINISH_MEAL_SINGLE_QUOTES = [
        '（满足地揉了揉肚子，放下碗筷）呼……多谢款待！{meal}吃得饱饱的，下午总算有精神了~',
        '（擦了擦嘴角，惬意地叹了口气）哈啊~ 真是美味，肚子饱了心情也变好了，多谢款待啦！',
        '（拍了拍圆滚滚的肚子）呼~ 肚子被填满的感觉太幸福了，下午神社会有好事发生也说不定呢。',
        '（把碗筷整整齐齐码在一旁，惬意地伸了个懒腰）哈啊……果然肚子吃饱了，看什么都顺眼多了。多谢款待！今天剩下的时间也得好好珍惜呢。'
    ];

    const FINISH_MEAL_MULTI_QUOTES = [
        '（心满意足地揉着肚子）哈啊~ 一口气吃了这么多好吃的，整个人都活过来了！多谢款待啦~',
        '（满足地放下碗筷）呼……很久没吃得这么丰盛饱足了，多谢款待！感觉灵力都充沛了不少呢~',
        '（放下空碗，整个人软绵绵地靠在坐垫上）哈啊……有主食有配菜居然还有热汤！这简直是神仙过的日子吧？要是每天在神社都能吃上这种定食，就算天天扫落叶我也认了……'
    ];
    const FOOD_TASTE_WAIT_TICKS = 200;
    const SPIRIT_RECENT_FOOD_LIMIT = 32;
    const SPIRIT_RECENT_MEAL_LIMIT = 12;
    const SPIRIT_HIGH_SCORE_THRESHOLD = 100;
    const TEISHOKU_BONUS = 30; // 主食＋菜肴＋汤物
    const TEA_SET_BONUS = 8; // 茶饮＋点心
    const SPIRIT_KEY = 'cchat_reimu_spirit';
    const SPIRIT_TOTAL_KEY = 'cchat_reimu_spirit_total';
    const SPIRIT_BEST_KEY = 'cchat_reimu_spirit_best_meal';
    const SPIRIT_LAST_SCORE_KEY = 'cchat_reimu_spirit_last_score';
    const SPIRIT_RECENT_FOODS_KEY = 'cchat_reimu_spirit_recent_foods';
    const SPIRIT_RECENT_MEALS_KEY = 'cchat_reimu_spirit_recent_meals';
    const SELF_COOKED_QUOTE =
        '（啊呜啊呜……咀嚼）哈~ 自己亲手煮的白米饭就是香！果然劳动之后的饭菜最美味啦~';
    const KITCHEN_LOCATION_NAME = '博丽神社/厨房';
    const MEAL_RECOVERY_KEY = 'cchat_reimu_meal_recovery';
    const MEAL_RECOVERY_ACTIONS = [
        'reimu:meal.retry',
        'reimu:meal.continue_standing',
        'reimu:meal.cancel'
    ];
    const STOLEN_ACCUSATION_QUOTES = [
        '喂！{player}！你这家伙……是不是偷吃我家大米了？！锅里的米怎么一下子不见了？！',
        '（双手叉腰气鼓鼓地瞪着{player}）神社本来存粮就不多，你连锅里没煮熟的生米都不放过吗？！',
        '{player}！刚才就你在厨房附近晃悠，是不是你把我下锅的大米顺走了？！快从实招来！',
        '（御币“啪”地指向 {player}，秀眉倒竖）等等！站住！刚才就见你在灶台旁边鬼鬼祟祟的……锅里的米呢？！连博丽神社那点可怜的口粮你都顺，信不信我直接把你当异变源头就地退治掉啊？！'
    ];
    const KITCHEN_BROKEN_QUOTES = [
        '（挠了挠头，看着空荡荡的锅台）咦……怎么回事？锅里的米怎么没了，难道是灶台或者锅炉出了问题？唉……今天真是诸事不顺。',
        '（看着灭掉的灶头和空锅叹气）怎么锅炉出了问题……神社的灶台也年久失修了吗？今天连一碗热米饭都吃不上了……'
    ];
    const GENERIC_FOOD_QUOTE =
        '（嚼嚼嚼）呼……虽然不是幻想乡的特产点心，但普通的【{food}】也很顶饱呢，多谢款待啦！';


    // 当饭点到来但礼物池中无任何食物时的饥饿感叹（空腹兜底）
        // 进餐/做饭期间异常反馈台词池
    const SEAT_STOLEN_QUOTES = [
        '（被猛地掀下座位，踉跄了几步）喂！{player}！没长眼睛吗？！博丽巫女正坐在这里吃饭呢，你居然敢硬挤抢座位？！信不信我直接把你塞进赛钱箱里退治啊！',
        '（双手叉腰怒目而视）……连正在吃饭的巫女的椅子都抢，你这家伙是饿鬼附身了吗？！快给我起来！',
        '（差点摔一跤，满脸黑线）把吃饭的巫女掀下凳子自己坐上去……{player}，你最近是嫌日子过得太和平了想吃一发梦想封印吗？！'
    ];

    const CHAIR_BROKEN_QUOTES = [
        '哎哟！——（身子一歪差点坐空摔在地上）痛痛痛……谁这么缺德趁我吃饭把椅子给拆了？！恶作剧也得有个限度吧！',
        '（揉了揉后腰，气鼓鼓地瞪着空地）……把吃饭的凳子拆掉是几个意思啊？！神社已经穷到连家具都留不住了吗？！',
        '（差点摔了个结实，拍了拍红白巫女服上的灰尘）喂！椅子好端端的怎么突然蒸发了？！存心想看我摔跤是不是！'
    ];

    const MEAL_HURT_QUOTES = [
        '（猛地放下碗筷，御币瞬间在手）好大的胆子！不知道在饭点打扰博丽巫女进餐是要遭天谴的吗？！梦想封印预备——！',
        '到底是谁啊！连我安安心心吃顿饭都要来偷袭……我看你是不想在幻想乡混了！',
        '（护住食物退后半步，眼神核善）趁别人吃饭的时候动手，你这家伙是妖怪派来的刺客吗？！'
    ];

    const TABLE_BROKEN_QUOTES = [
        '等等！——（端着碗愣在原地）桌子呢？！好端端一张餐桌怎么在你手里瞬间被拆了？！连博丽神社的桌子你都偷？！',
        '喂！当着我的面把餐桌拆了是几个意思？！存心不让我安生吃饭是不是？！'
    ];

    const MEAL_SATISFIED_COMBO_QUOTES = [
        '（双手合十，满足地呼了一口气）呼……主食、配菜还有热汤都尝遍了，多谢款待！今天这顿定食搭配得刚刚好，大满足~',
        '（优雅地擦了擦嘴角，露出灿烂的微笑）哈啊……点心搭配热茶，连主食都有了！今天的美食搭配简直完美，感觉灵力都充沛了不少呢~'
    ];

const HUNGRY_EMPTY_QUOTES = [
        '（肚子咕噜噜叫了一声）……神社的仓库和塞钱箱都空空的，{meal}只能饿肚子了吗……',
        '到{meal}时间了呢，可是神社里一点存粮都没有……好饿啊。',
        '（揉了揉干瘪的肚子）唔……今天又是没有{meal}可吃的一天，要是有人来供奉点吃的就好了……',
        '（肚子发出毫无威严的咕噜声，整个人趴在缘侧木板上）……啊——要饿扁了。博丽的神明啊，天上难道就不能掉几个甜馒头下来吗？哪怕来个妖怪让我退治领点赏钱也好啊……'
    ];

    const UDUMBARA_QUOTE =
        '（双眼放光）这、这是带有优昙华香气的【{food}】？！太棒了……感觉浑身充满了奇妙的力量！{player}，你真是太不可思议了！';

    const MILESTONE_COMPLETE_QUOTE =
        '（大满足）哇啊啊！{player}，你居然把幻想乡所有好吃的点心美食都给我尝遍了？！太感动了……这顶大蝴蝶结就送给你作为谢礼吧！';

    // 内存中的进食倒计时任务表: reimuUuid -> task
    let reimuFeedTasks = {};
    // cchat:hold_item 交给投喂脚本的手持元数据。礼物记录从背包移除后，
    // ItemStack 本身不携带 sourcePlayer，因此必须在这里保留赠送者身份。
    let manualFeedHints = {};
    let currentServer = null;
    let pendingFeedCredits = {};
    let pendingFeedCreditsLoaded = false;

    function pendingFeedFile(server) {
        if (!server) return null;
        // Return a string path so JsonIO performs its normal KubeJS path
        // conversion. Calling WindowsPath.resolve from Rhino is ambiguous
        // because both resolve(Path) and resolve(String) are visible.
        return server.getWorldPath(LevelResource.ROOT).toString()
            + '/reimu_feed_pending.json';
    }

    function loadPendingFeedCredits(server) {
        pendingFeedCredits = {};
        pendingFeedCreditsLoaded = true;
        let file = null;
        try {
            file = pendingFeedFile(server);
            let root = JsonIO.readJson(file);
            if (!root || !root.isJsonObject()) return;

            let it = root.getAsJsonObject().entrySet().iterator();
            while (it.hasNext()) {
                let pair = it.next();
                let playerId = String(pair.getKey());
                let array = pair.getValue();
                if (!array || !array.isJsonArray()) continue;
                let entries = [];
                let entryIt = array.getAsJsonArray().iterator();
                while (entryIt.hasNext()) {
                    let node = entryIt.next();
                    if (!node || !node.isJsonObject()) continue;
                    let obj = node.getAsJsonObject();
                    if (!obj.has('itemId')) continue;
                    entries.push({
                        itemId: obj.get('itemId').getAsString(),
                        count: obj.has('count') ? Math.max(1, obj.get('count').getAsInt()) : 1,
                        displayName: obj.has('displayName') ? obj.get('displayName').getAsString() : '',
                        snbt: obj.has('snbt') ? obj.get('snbt').getAsString() : '',
                        hasUdumbara: obj.has('hasUdumbara') && obj.get('hasUdumbara').getAsBoolean(),
                        createdAt: obj.has('createdAt') ? obj.get('createdAt').getAsLong() : Date.now()
                    });
                }
                if (entries.length > 0) pendingFeedCredits[playerId] = entries;
            }
            console.info('[ReimuFeed] 已加载离线投喂增量记录: ' + Object.keys(pendingFeedCredits).length + ' 位玩家');
        } catch (e) {
            console.warn('[ReimuFeed] 读取离线投喂增量失败: ' + e);
        }
    }

    function savePendingFeedCredits(server) {
        try {
            let file = pendingFeedFile(server);
            if (!file) return;
            let root = new JsonObject();
            for (let playerId in pendingFeedCredits) {
                let entries = pendingFeedCredits[playerId];
                if (!entries || entries.length === 0) continue;
                let array = new JsonArray();
                for (let entry of entries) {
                    let obj = new JsonObject();
                    obj.addProperty('itemId', entry.itemId);
                    obj.addProperty('count', Math.max(1, entry.count || 1));
                    obj.addProperty('displayName', entry.displayName || '');
                    obj.addProperty('snbt', entry.snbt || '');
                    obj.addProperty('hasUdumbara', !!entry.hasUdumbara);
                    obj.addProperty('createdAt', entry.createdAt || Date.now());
                    array.add(obj);
                }
                if (array.size() > 0) root.add(playerId, array);
            }
            JsonIO.write(file, root);
        } catch (e) {
            console.warn('[ReimuFeed] 保存离线投喂增量失败: ' + e);
        }
    }

    function ensurePendingFeedCredits(server) {
        if (!pendingFeedCreditsLoaded || currentServer !== server) {
            loadPendingFeedCredits(server);
        }
    }

    ServerEvents.loaded(event => {
        currentServer = event.server;
        loadPendingFeedCredits(event.server);
    });

    ServerEvents.unloaded(event => {
        let unloadServer = event && event.server ? event.server : currentServer;
        savePendingFeedCredits(unloadServer);
        currentServer = null;
        pendingFeedCreditsLoaded = false;
    });

    function getServer() {
        if (currentServer) return currentServer;
        try {
            if (typeof Utils !== 'undefined' && Utils.getServer) {
                let server = Utils.getServer();
                if (server) return server;
            }
        } catch (e) {}
        try {
            if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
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

    function stackItemId(stack) {
        if (!stack || stack.isEmpty()) return null;
        try {
            let key = ForgeRegistries.ITEMS.getKey(stack.getItem());
            return key ? String(key.toString()) : null;
        } catch (e) {
            return null;
        }
    }

    function sourcePlayerOf(record) {
        if (!record) return null;
        let source = record.sourcePlayer || record.givenByPlayerUuid || null;
        if (source === null || source === undefined) return null;
        source = String(source).trim();
        return source ? source : null;
    }

    function oneFoodStack(stack) {
        if (!stack || stack.isEmpty()) return null;
        let one = stack;
        try { one = stack.copy(); } catch (e) {}
        try { one.setCount(1); } catch (e) {}
        return one;
    }

    function randomChoice(arr) {
        return arr[Math.floor(Math.random() * arr.length)];
    }

    function findOnlinePlayer(server, sourcePlayer) {
        if (!server || !sourcePlayer) return null;
        try {
            let uuid = UUID.fromString(sourcePlayer);
            let p = server.getPlayerList().getPlayer(uuid);
            if (p) return p;
        } catch (e) {}
        return server.getPlayerList().getPlayerByName(sourcePlayer);
    }

    function canonicalPlayerUuid(sourcePlayer) {
        if (sourcePlayer === null || sourcePlayer === undefined) return null;
        try {
            return UUID.fromString(String(sourcePlayer)).toString();
        } catch (e) {
            return null;
        }
    }

    // GiftPool records created by the CreatureChat backpack GUI use values
    // such as "ui" or "self_hand" in sourcePlayer. Those values describe the
    // route the item took through the UI, not a player UUID. They must not make
    // an otherwise valid food disappear from the meal selector.
    function resolveGiver(server, sourcePlayer) {
        let raw = sourcePlayerOf({ sourcePlayer: sourcePlayer });
        if (!raw) return { raw: null, uuid: null, player: null };

        let player = findOnlinePlayer(server, raw);
        let uuid = canonicalPlayerUuid(raw);
        if (player) {
            let onlineUuid = entityUuidString(player);
            if (onlineUuid) uuid = canonicalPlayerUuid(onlineUuid) || onlineUuid;
        }
        return { raw: raw, uuid: uuid, player: player };
    }

    function displayGiverName(server, resolved) {
        if (!resolved) return '背包';
        if (resolved.player) return playerDisplayName(server, resolved.uuid || resolved.raw, resolved.player);
        if (!resolved.uuid) return '背包';
        return playerDisplayName(server, resolved.uuid, null);
    }

    function playerDisplayName(server, sourcePlayer, onlinePlayer) {
        if (onlinePlayer) {
            try { return onlinePlayer.getGameProfile().getName(); } catch (e) {}
        }
        try {
            let uuid = UUID.fromString(String(sourcePlayer));
            let cached = server.getProfileCache().get(uuid);
            if (cached && cached.isPresent && cached.isPresent()) return cached.get().getName();
        } catch (e) {}
        return String(sourcePlayer);
    }

    function queuePendingFeedCredit(server, task, hasUdumbara) {
        if (!server || !task || !task.giverUuid) return;
        ensurePendingFeedCredits(server);
        let playerId = canonicalPlayerUuid(task.giverUuid);
        if (!playerId) return;

        let entries = pendingFeedCredits[playerId] || [];
        let entry = null;
        for (let candidate of entries) {
            if (candidate.itemId === task.itemId) {
                entry = candidate;
                break;
            }
        }
        if (!entry) {
            entry = {
                itemId: task.itemId,
                count: 0,
                displayName: task.displayName || '',
                snbt: task.snbt || '',
                hasUdumbara: false,
                createdAt: Date.now()
            };
            entries.push(entry);
        }
        entry.count = Math.max(0, entry.count || 0) + 1;
        entry.hasUdumbara = !!entry.hasUdumbara || !!hasUdumbara;
        pendingFeedCredits[playerId] = entries;
        savePendingFeedCredits(server);
        console.info('[ReimuFeed] 玩家离线，记录投喂增量 player=' + playerId
            + ' item=' + task.itemId + ' count=' + entry.count);
    }

    function stackFromPendingCredit(playerId, entry) {
        let stack = ItemStack.EMPTY;
        try {
            if (GiftRecordClass && GiftPoolManager) {
                let record = new GiftRecordClass(
                    entry.itemId, 1, entry.displayName || '', entry.snbt || '',
                    playerId, entry.createdAt || Date.now());
                stack = GiftPoolManager.giftRecordToStack(record);
            }
        } catch (e) {}
        if (!stack || stack.isEmpty()) {
            try {
                let item = ForgeRegistries.ITEMS.getValue(new ResourceLocation(entry.itemId));
                if (item) stack = new ItemStack(item, 1);
            } catch (e) {}
        }
        if (!stack || stack.isEmpty()) return null;
        stack.setCount(1);
        return stack;
    }

    function flushPendingFeedCredits(player) {
        if (!player || !YHCriteriaTriggers) return;
        let server = player.getServer();
        if (!server) return;
        ensurePendingFeedCredits(server);
        let playerId = entityUuidString(player);
        if (!playerId) return;
        let entries = pendingFeedCredits[playerId];
        if (!entries || entries.length === 0) return;

        let appliedCount = 0;
        let appliedKinds = 0;
        let remaining = [];
        for (let entry of entries) {
            let stack = stackFromPendingCredit(playerId, entry);
            if (!stack) {
                remaining.push(entry);
                continue;
            }
            try {
                YHCriteriaTriggers.FEED_REIMU.trigger(player, stack);
                if (entry.hasUdumbara && YHCriteriaTriggers.REIMU_HAPPY) {
                    try {
                        YHCriteriaTriggers.REIMU_HAPPY.trigger(player);
                    } catch (happyErr) {
                        console.warn('[ReimuFeed] 登录补发优昙华成就失败 item=' + entry.itemId + ': ' + happyErr);
                    }
                }
                appliedCount += Math.max(1, entry.count || 1);
                appliedKinds++;
            } catch (e) {
                remaining.push(entry);
                console.warn('[ReimuFeed] 登录补发成就失败 item=' + entry.itemId + ': ' + e);
            }
        }

        if (remaining.length > 0) pendingFeedCredits[playerId] = remaining;
        else delete pendingFeedCredits[playerId];
        savePendingFeedCredits(server);

        if (appliedKinds > 0 && ComponentClass) {
            player.sendSystemMessage(ComponentClass.literal(
                '§d[灵梦投喂] §f已补记离线期间的 §e' + appliedCount
                + ' §f份投喂增量（§e' + appliedKinds + '§f 种食物）。'
            ));
        }
    }

    PlayerEvents.loggedIn(event => {
        try {
            flushPendingFeedCredits(event.player);
        } catch (e) {
            console.warn('[ReimuFeed] 登录补发离线投喂异常: ' + e);
        }
    });

    function getAdvancement(server) {
        if (!server) return null;
        try {
            return server.getAdvancements().getAdvancement(ADV_LOCATION);
        } catch (e) {
            return null;
        }
    }

    // 获取玩家在 feed_reimu 成就中的详细进度
    function getPlayerFeedProgress(server, player) {
        let adv = getAdvancement(server);
        if (!adv || !player) return null;
        let prog = player.getAdvancements().getOrStartProgress(adv);
        let completed = [];
        let remaining = [];

        let compIt = prog.getCompletedCriteria().iterator();
        while (compIt.hasNext()) completed.push(compIt.next());

        let remIt = prog.getRemainingCriteria().iterator();
        while (remIt.hasNext()) remaining.push(remIt.next());

        let total = completed.length + remaining.length;
        if (total === 0 && adv.getCriteria()) {
            total = adv.getCriteria().size();
        }

        return {
            advancement: adv,
            progress: prog,
            completed: completed,
            remaining: remaining,
            completedCount: completed.length,
            totalCount: total,
            percent: Math.round(prog.getPercent() * 100),
            isDone: prog.isDone()
        };
    }

    // 扣减灵梦礼物背包中的 1 个食物
    function consumeOneFoodFromPool(reimuUuid, slotIndex, server) {
        if (!GiftPoolManager) return false;
        try {
            let pool = GiftPoolManager.getInstance().getOrCreatePool(reimuUuid);
            if (!pool || slotIndex < 0 || slotIndex >= pool.size()) return false;

            let rec = pool.get(slotIndex);
            if (rec) {
                if (rec.count > 1) {
                    rec.count--;
                    rec.lastModifiedAt = Date.now();
                } else {
                    pool.remove(slotIndex);
                }
                GiftPoolManager.getInstance().save(server);
                return true;
            }
        } catch (e) {
            console.error('[ReimuFeed] 扣减礼物库存失败: ' + e);
        }
        return false;
    }

    // 挑选最佳投喂食物。新类别与本餐未吃过的食物获得最高偏好，
    // 同时保留幻想乡食物、在线赠送者和未完成投喂图鉴的加分。
    function selectBestFoodFromPool(reimuUuid, reimu, server, mealState) {
        if (!GiftPoolManager) return null;
        let pool = GiftPoolManager.getInstance().getPoolSnapshot(reimuUuid);
        if (!pool || pool.isEmpty()) return null;

        let bestCandidate = null;
        let bestPreference = -999999;

        for (let i = 0; i < pool.size(); i++) {
            let rec = pool.get(i);
            if (!rec || !rec.itemId) continue;

            let isYhFood = rec.itemId.startsWith('youkaishomecoming:');

            // Do not require sourcePlayer to be a UUID before inspecting the
            // stack. GiftPoolInventory writes "ui" for records edited through
            // the backpack screen; that marker is not a reason to discard a
            // valid YH food item.
            let resolvedGiver = resolveGiver(server, rec.sourcePlayer);
            let giverUuid = resolvedGiver.uuid;
            let giver = resolvedGiver.player;

            let stack = ItemStack.EMPTY;
            try {
                stack = GiftPoolManager.giftRecordToStack(rec);
            } catch (e) {}
            if (!stack || stack.isEmpty()) {
                let item = ForgeRegistries.ITEMS.getValue(new ResourceLocation(rec.itemId));
                if (!item) continue;
                stack = new ItemStack(item, 1);
            }
            stack.setCount(1);

            // 必须可食用且非腐肉
            if (!stack.isEdible() || isFleshFood(stack)) continue;

            let playerProg = giver ? getPlayerFeedProgress(server, giver) : null;
            let isUncompleted = !!(playerProg && playerProg.remaining.indexOf(rec.itemId) !== -1);

            let candidate = {
                slotIndex: i,
                record: rec,
                itemStack: stack,
                itemId: rec.itemId,
                isYhFood: isYhFood,
                displayName: rec.displayName || stack.getHoverName().getString(),
                giverPlayer: giver,
                giverUuid: giverUuid,
                giverName: displayGiverName(server, resolvedGiver),
                online: !!giver,
                isUncompleted: isUncompleted
            };
            candidate.foodProfile = describeFood(stack, reimu);
            let preference = mealFoodPreference(reimu, mealState, candidate);
            if (!bestCandidate || preference > bestPreference) {
                bestCandidate = candidate;
                bestPreference = preference;
            }
        }

        return bestCandidate;
    }

    function isEligibleFeedFood(server, stack, itemId) {
        if (!server || !stack || stack.isEmpty()) return false;
        try {
            if (!stack.isEdible() || isFleshFood(stack)) return false;
        } catch (e) {
            return false;
        }
        return true;
    }

    function isFleshFood(stack) {
        try {
            let holder = stack.getItemHolder();
            return !!(holder && holder.containsTag(FLESH_FOOD_TAG));
        } catch (e) {
            try {
                let item = stack.getItem();
                if (item && item.is) return !!item.is(FLESH_FOOD_TAG);
            } catch (fallbackErr) {
                console.warn('[ReimuFeed] 检查肉类食物标签失败: ' + fallbackErr);
            }
            return false;
        }
    }

    function beginFeedPreparation(reimu, hint, currentTick) {
        if (!reimu || !hint || !hint.itemId) return false;
        if (!isShrineMode(reimu)) return false;
        let reimuUuid = entityUuidString(reimu);
        if (!reimuUuid || reimuFeedTasks[reimuUuid]) return false;

        let hand = null;
        try { hand = reimu.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
        if (!hand || hand.isEmpty() || stackItemId(hand) !== hint.itemId) return false;

        let taskStack = oneFoodStack(hand);
        if (!taskStack) return false;
        reimuFeedTasks[reimuUuid] = {
            preparing: true,
            reimuUuid: reimuUuid,
            label: '加餐',
            itemStack: taskStack,
            itemId: hint.itemId,
            snbt: hint.snbt || '',
            displayName: hint.displayName || hint.itemId,
            giverUuid: hint.giverUuid,
            giverName: hint.giverName,
            eatenCount: 0,
            foodNames: [],
            mealItems: [],
            mealCategoryMap: {},
            spiritSettled: false,
            pending: null,
            finishTick: currentTick + FOOD_TASTE_WAIT_TICKS
        };
        delete manualFeedHints[reimuUuid];

        mealSpeech(reimu, randomChoice(MEAL_WAITING_QUOTES).replace('{food}', hint.displayName || hint.itemId), '品尝', 'reimu:meal.start');
        console.info('[ReimuFeed] 手持食物已登记，等待定时用餐 reimu=' + reimuUuid
            + ' item=' + hint.itemId + ' giver=' + hint.giverUuid);
        return true;
    }

    function queueManualHeldFood(reimu, stack, record) {
        if (!reimu || !isReimuEntity(reimu)) return false;
        if (!isShrineMode(reimu)) return false;
        let server = getServer();
        if (!server) {
            try { server = reimu.getServer(); } catch (e) {}
        }
        let reimuUuid = entityUuidString(reimu);
        let itemId = (record && record.itemId) || stackItemId(stack);
        if (!reimuUuid) return false;

        if (!isEligibleFeedFood(server, stack, itemId)) {
            delete manualFeedHints[reimuUuid];
            return false;
        }

        let resolvedGiver = resolveGiver(server, sourcePlayerOf(record));
        let sourcePlayer = resolvedGiver.uuid;

        // Any explicit hold_item handoff supersedes a previous pending task;
        // the item id can be the same while the donor is different.
        if (reimuFeedTasks[reimuUuid]) {
            let previous = reimuFeedTasks[reimuUuid];
            if (previous.pending) {
                restoreMealItem(server, reimuUuid, previous.pending);
                previous.pending = null;
            }
            delete reimuFeedTasks[reimuUuid];
        }

        let hint = {
            itemId: itemId,
            snbt: (record && record.snbt) || '',
            displayName: (record && record.displayName) || stack.getHoverName().getString(),
            giverUuid: sourcePlayer,
            giverName: displayGiverName(server, resolvedGiver)
        };
        manualFeedHints[reimuUuid] = hint;

        let cd = getFeedCD(reimu);
        if (cd >= 0 && cd <= 200) {
            return beginFeedPreparation(reimu, hint, server.getTickCount());
        }

        console.info('[ReimuFeed] 手持食物等待定时用餐 item=' + itemId
            + ' feedCD=' + cd);
        return true;
    }

    function finishManualHeldFood(entity, state, server, currentTick) {
        let hand = null;
        try { hand = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
        if (!hand || hand.isEmpty() || stackItemId(hand) !== state.itemId) {
            delete reimuFeedTasks[state.reimuUuid];
            stopAndStand(entity);
            publishMealRecovery(entity, state, 'HAND_PRECONDITION_LOST',
                'main hand contains the promised food ' + state.itemId,
                { expectedItemId: state.itemId, phase: 'preparing' });
            console.info('[ReimuFeed] 手持食物已被收起，取消品尝 item=' + state.itemId);
            return;
        }

        let selected = {
            record: { snbt: state.snbt || '' },
            itemStack: oneFoodStack(hand),
            itemId: state.itemId,
            isYhFood: state.itemId && state.itemId.startsWith('youkaishomecoming:'),
            displayName: state.displayName || state.itemId,
            giverUuid: state.giverUuid,
            giverName: state.giverName || '背包'
        };
        if (!selected.itemStack) {
            delete reimuFeedTasks[state.reimuUuid];
            stopAndStand(entity);
            publishMealRecovery(entity, state, 'HAND_STACK_UNAVAILABLE',
                'a readable food stack in the main hand', {});
            return;
        }

        if (!consumeMealItem(entity, state, server, selected, currentTick)) {
            delete reimuFeedTasks[state.reimuUuid];
            stopAndStand(entity);
            publishMealRecovery(entity, state, 'HAND_ITEM_CHANGED',
                'the same food item to remain in the main hand',
                { expectedItemId: state.itemId });
            return;
        }
        settleSpiritMeal(entity, state, server, 'manual');
        let speech = '';
        if (state.isSelfCooked || (selected.record && (selected.record.sourcePlayer === '自己做的' || selected.record.sourcePlayer === '博丽灵梦'))) {
            speech = SELF_COOKED_QUOTE;
        } else if (!selected.isYhFood) {
            speech = GENERIC_FOOD_QUOTE;
        } else if (state.milestone) {
            speech = MILESTONE_COMPLETE_QUOTE;
        } else if (state.udumbara) {
            speech = UDUMBARA_QUOTE;
        } else {
            speech = randomChoice(EATING_QUOTES);
        }
        mealSpeech(entity, speech
            .replace('{player}', selected.giverName)
            .replace('{food}', selected.displayName), '品尝', 'reimu:meal.taste');
        delete reimuFeedTasks[state.reimuUuid];
    }

    // 气泡与公屏播报
    let PublishHelper = null;
    try { PublishHelper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e) {}

    function hasNearbyPlayer(entity, radius) {
        if (!entity || !entity.level) return false;
        let r = radius || 24.0;
        let rSq = r * r;
        try {
            let players = entity.level.players || [];
            for (let p of players) {
                if (entity.distanceToSqr(p) <= rSq) return true;
            }
        } catch (e) {}
        return false;
    }

    function broadcastReimuSpeech(reimu, message, label) {
        try {
            let entityId = entityUuidString(reimu);
            if (!entityId) return;
            if (typeof global !== 'undefined' && global.publishNpcMessageSafe) {
                global.publishNpcMessageSafe(reimu, message, label || '品尝', 24.0, 96.0);
                return;
            }
        } catch (e) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_FEED_PRESENTATION', '进食喊话包装器异常 npc=' + entityUuidString(reimu), e);
            } else {
                console.error('[ReimuFeed] 灵梦发言播报异常: ' + e);
            }
        }
    }

    var MEAL_WINDOWS = [
        { id: 'breakfast', label: '早饭', start: 1000, end: 3500 },
        { id: 'lunch', label: '午饭', start: 6000, end: 9000 },
        { id: 'dinner', label: '晚饭', start: 11500, end: 13800 }
    ];
    var MEAL_ITEM_LIMIT = 5;
    var FALLBACK_ITEM_LIMIT = 3;
    var MEAL_ITEM_INTERVAL = 30;
    var MEAL_TRAVEL_TIMEOUT = 800; // 40 秒进食寻路超时（以 gotoPosition 失败回调为准）
    var COOKING_TRAVEL_TIMEOUT = 800; // 40 秒做饭寻路超时（以 gotoPosition 失败回调为准）
    // 每个饭点都是短状态机：主手被外部交互占用时不能无限重试，
    // 整个餐次也不能把日常作息永久锁住。
    var MEAL_HAND_WAIT_TIMEOUT = 200; // 10 秒等待主手清空
    var MEAL_TOTAL_TIMEOUT = 2400; // 120 秒餐次总上限
    var MEAL_SEAT_TIMEOUT = 120; // 6 秒入座兜底上限

    function isNpcNavigating(id) {
        if (!id) return false;
        try {
            if (typeof CreatureChatEvents !== 'undefined' && typeof CreatureChatEvents.isNavigating === 'function') {
                return !!CreatureChatEvents.isNavigating(id);
            }
        } catch (e1) {}
        try {
            if (PublishHelper && typeof PublishHelper.isNavigating === 'function') {
                return !!PublishHelper.isNavigating(id);
            }
        } catch (e2) {}
        return false;
    }

    function entityIsRiding(entity) {
        try {
            if (typeof entity.isPassenger === 'function') return entity.isPassenger();
            if (entity.isPassenger !== undefined) return !!entity.isPassenger;
            return entity.vehicle !== null && entity.vehicle !== undefined;
        } catch (ignored) {
            return false;
        }
    }

    function levelDimensionId(level) {
        try {
            if (typeof level.getDimension === 'function') return String(level.getDimension());
            return String(level.dimension);
        } catch (ignored) {
            return '';
        }
    }

    function currentMealWindow(level) {
        let dayTime = -1;
        try { dayTime = Number(level.getDayTime()); } catch (ignored) {}
        if (dayTime < 0) return null;
        let local = dayTime % 24000;
        for (let i = 0; i < MEAL_WINDOWS.length; i++) {
            let window = MEAL_WINDOWS[i];
            if (local >= window.start && local < window.end) {
                return { window: window, day: Math.floor(dayTime / 24000), key: Math.floor(dayTime / 24000) + ':' + window.id };
            }
        }
        return null;
    }

    function nextMealInfo(level) {
        let dayTime = -1;
        try { dayTime = Number(level.getDayTime()); } catch (ignored) {}
        if (dayTime < 0) return null;

        let local = ((dayTime % 24000) + 24000) % 24000;
        let dayOffset = 0;
        let next = null;
        for (let i = 0; i < MEAL_WINDOWS.length; i++) {
            if (MEAL_WINDOWS[i].start > local) {
                next = MEAL_WINDOWS[i];
                break;
            }
        }
        if (!next) {
            next = MEAL_WINDOWS[0];
            dayOffset = 1;
        }

        let target = dayOffset * 24000 + next.start;
        let elapsed = local;
        let ticksUntil = target - elapsed;
        if (ticksUntil <= 0) ticksUntil += 24000;
        return {
            label: next.label,
            clock: next.start,
            ticksUntil: ticksUntil,
            dayOffset: dayOffset
        };
    }

    function formatMealClock(ticks) {
        let normalized = ((Number(ticks) % 24000) + 24000) % 24000;
        let totalMinutes = Math.floor((normalized / 24000) * 24 * 60);
        let hour = (6 + Math.floor(totalMinutes / 60)) % 24;
        let minute = totalMinutes % 60;
        let clockStr = (hour < 10 ? '0' : '') + hour + ':' + (minute < 10 ? '0' : '') + minute;
        return normalized + ' tick (' + clockStr + ')';
    }

    function formatMealCountdown(ticks) {
        let seconds = Math.max(1, Math.ceil(Number(ticks) / 20));
        if (seconds < 60) return seconds + '秒';
        let minutes = Math.floor(seconds / 60);
        let remainder = seconds % 60;
        return minutes + '分' + (remainder < 10 ? '0' : '') + remainder + '秒';
    }

    function readDiningLocation(entity) {
        let id = entityUuidString(entity);
        if (!id) return null;
        let api = null;
        try {
            if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents;
        } catch (ignored) {}
        if (!api) api = PublishHelper;
        if (!api || !api.getLocation) return null;
        try {
            let dimension = String(api.getLocationDimension(id, DINING_LOCATION_NAME));
            if (dimension !== levelDimensionId(entity.level)) return null;
            let position = api.getLocation(id, DINING_LOCATION_NAME);
            if (!position || position.length < 3) return null;
            return { x: Number(position[0]), y: Number(position[1]), z: Number(position[2]) };
        } catch (e) {
            console.warn('[ReimuFeed] 读取饭桌地点失败: ' + e);
            return null;
        }
    }

    function seatBridge() {
        try {
            if (typeof global !== 'undefined' && global.creatureChatSeat) return global.creatureChatSeat;
        } catch (ignored) {}
        return null;
    }

    function stopAndStand(entity) {
        // 显式清除 0 生命周期动画，解除坐姿/持物动作
        try {
            let YHModel = Java.loadClass('dev.xkmc.youkaishomecoming.content.entity.reimu.model.YHModel');
            if (YHModel && YHModel.supports && YHModel.supports(entity)) {
                YHModel.stop(entity);
            }
        } catch (e) {}
        let helper = seatBridge();
        try {
            if (helper && helper.standUp) {
                helper.standUp(entity);
            }
        } catch (e) {}
        try {
            if (entity.tags && entity.tags.contains('cchat_waiting')) entity.tags.remove('cchat_waiting');
            if (entity.navigation) entity.navigation.stop();
        } catch (ignored) {}
    }

    function sitAtMealLocation(entity) {
        let helper = seatBridge();
        if (!helper) return false;
        try {
            return !!(helper.sitAtCurrent && helper.sitAtCurrent(entity, 8.0));
        } catch (e) {
            console.warn('[ReimuFeed] 饭桌座位脚本调用失败: ' + e);
            return false;
        }
    }

    function sitFallback(entity) {
        if (!entity) return false;
        try {
            if (entity.isPassenger()) return true;
        } catch (e) {}

        let helper = seatBridge();
        try {
            if (helper && typeof helper.sitAtCurrent === 'function' && helper.sitAtCurrent(entity, 3.0)) {
                return true;
            }
            if (helper && typeof helper.sitOnGround === 'function' && helper.sitOnGround(entity)) {
                return true;
            }
        } catch (e) {}

        // 就地入座 ArmorStand 兜底
        try {
            if (entity.block) {
                var stand = entity.block.createEntity('minecraft:armor_stand');
                if (stand) {
                    stand.setPos(entity.x, entity.y, entity.z);
                    stand.setInvisible(true);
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
        } catch (e2) {}

        // 终极站立用餐保底：即便没有座位，也锁定原地站立完成进食，绝不交给 LLM 报错崩溃
        try {
            if (entity.tags) entity.tags.add('cchat_waiting');
            if (entity.navigation) entity.navigation.stop();
            return true;
        } catch (ignored) {}
        return false;
    }

    function mealSpeech(entity, text, label, eventCode) {
        var fired = false;
        if (eventCode && typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit && entity) {
            try {
                var res = global.cchatAutomation.emit(entity, eventCode, 'reimu-meal-' + eventCode + '-' + Date.now(), null, null);
                fired = res && res.isSuccess && res.isSuccess();
            } catch (ignored) {}
        }
        if (!fired && text) {
            broadcastReimuSpeech(entity, text, label || '品尝');
        }
    }

    function setMealMarker(entity, key) {
        try {
            if (entity.persistentData) entity.persistentData.putString('cchat_reimu_last_meal', key);
        } catch (ignored) {}
    }

    function getMealMarker(entity) {
        try {
            if (entity.persistentData && entity.persistentData.contains('cchat_reimu_last_meal')) {
                return String(entity.persistentData.getString('cchat_reimu_last_meal'));
            }
        } catch (ignored) {}
        return '';
    }

    function startMealEating(entity, state, currentTick) {
        state.phase = 'eating';
        state.nextActionTick = currentTick;
        state.seated = true;
        state.seatDeadline = 0;
        state.handBlockedSinceTick = 0;
        state.phaseDeadline = 0;
        console.info('[ReimuFeed] ' + state.label + '已就座，开始进食 reimu=' + state.reimuUuid
            + ' limit=' + state.maxItems);
    }

    function startStandingMeal(entity, state, currentTick) {
        if (!entity || !state) return;
        // The standing recovery action must bypass the seat bridge entirely.
        // A failed seat is a recoverable activity failure; retrying the same
        // bridge here would immediately reproduce SEAT_FALLBACK_FAILED.
        stopAndStand(entity);
        state.standingFallback = true;
        state.fallback = true;
        state.seated = false;
        state.phase = 'eating';
        state.nextActionTick = currentTick;
        state.seatDeadline = 0;
        state.phaseDeadline = 0;
        state.travelDeadline = 0;
        try {
            if (entity.tags) entity.tags.add('cchat_waiting');
            if (entity.navigation) entity.navigation.stop();
        } catch (ignored) {}
        setActivityPerception(state.reimuUuid,
            '座位不可用，已按选择改为站立用餐；当前会继续检查手持食物和餐次进度。',
            120000, 'meal-standing-recovery-' + state.reimuUuid + '-' + currentTick, {
                domain: 'reimu_meal',
                status: 'STANDING_RECOVERY_ACTIVE',
                previousStage: 'fallback_seating',
                currentStage: 'eating',
                failureCode: 'SEAT_FALLBACK_FAILED',
                recovery: { ownerCleared: false, actionDecision: 'llm', mode: 'standing' },
                observed: { passenger: entityIsRiding(entity), hand: currentHandFact(entity) }
            });
        console.info('[ReimuFeed] ' + state.label + '切换为站立用餐恢复: reimu=' + state.reimuUuid);
    }

    function useFallbackMeal(entity, state, currentTick, reason) {
        if (state.phase === 'fallback_seating') return;
        state.fallback = true;
        state.maxItems = FALLBACK_ITEM_LIMIT;
        state.phase = 'fallback_seating';
        state.fallbackAttempts = 1;
        state.nextActionTick = currentTick + 10;
        state.seatDeadline = currentTick + MEAL_SEAT_TIMEOUT;
        state.phaseDeadline = 0;
        state.travelDeadline = 0;
        var fallbackSat = sitFallback(entity);
        if (!fallbackSat) {
            // A failed seat fallback is a recoverable state-machine failure.
            // Close the worker and publish a structured recovery fixture; a
            // later player turn can choose retry, standing continuation, or
            // cancellation through the registered actions.
            abortMealToStroll(entity, state, getServer(), 'SEAT_FALLBACK_FAILED', {
                fallback: 'ground_seat',
                availableTransitions: MEAL_RECOVERY_ACTIONS.slice()
            });
            return;
        }
        setActivityPerception(state.reimuUuid,
            '餐桌路径未能完成，状态机改为就地用餐候选；是否继续、换成其他活动或结束由当前对话动作决定。',
            120000, 'meal-fallback-seat-' + state.reimuUuid + '-' + currentTick, {
                domain: 'reimu_meal',
                status: 'FALLBACK_ACTIVE',
                previousStage: 'traveling',
                currentStage: 'fallback_seating',
                failureCode: reason || 'DINING_NAVIGATION_FAILED',
                recovery: { ownerCleared: false, actionDecision: 'llm' },
                observed: { passenger: entityIsRiding(entity), hand: currentHandFact(entity) }
            });
        console.info('[ReimuFeed] ' + state.label + '改为原地用餐: ' + reason);
        if (entityIsRiding(entity)) startMealEating(entity, state, currentTick + 10);
    }

    function finishMeal(entity, state) {
        let count = state.eatenCount || 0;
        clearMealRecovery(entity);
        if (count > 0) settleSpiritMeal(entity, state, getServer(), 'meal');
        if (count > 0) {
            let quote = '';
            if (state.satisfiedByCombo) {
                quote = randomChoice(MEAL_SATISFIED_COMBO_QUOTES);
                setActivityPerception(state.reimuUuid, '刚刚在餐桌优雅享用了一顿美味丰盛的定食组合，大满足，肚子里暖洋洋的，精神非常饱满。', 180000);
            } else if (state.isSelfCooked) {
                quote = randomChoice(FINISH_SELF_COOKED_QUOTES);
                setActivityPerception(state.reimuUuid, '刚刚在厨房自己下厨煮了白米饭并吃饱了，踏实又惬意，心情很舒畅。', 180000);
            } else if (count > 1) {
                quote = randomChoice(FINISH_MEAL_MULTI_QUOTES);
                setActivityPerception(state.reimuUuid, '刚刚在餐桌连吃了 ' + count + ' 份美食，吃得饱饱的，心情很好。', 180000);
            } else {
                quote = randomChoice(FINISH_MEAL_SINGLE_QUOTES);
                setActivityPerception(state.reimuUuid, '刚刚吃完了一份点心或主食，垫了垫肚子，心情安稳。', 180000);
            }
            mealSpeech(entity, quote.replace('{meal}', state.label || '这顿饭'), '满足', 'reimu:meal.finish');
        } else {
            // The structured recovery fixture below is the single natural
            // reaction entry point for an empty meal.
        }
        stopAndStand(entity);
        delete reimuFeedTasks[state.reimuUuid];
        if (count <= 0) {
            try {
                if (typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit) {
                    global.cchatAutomation.emit(entity, 'reimu:meal.hungry', 'reimu-hungry-' + Date.now(), null, null);
                }
            } catch (ignored) {}
            publishMealRecovery(entity, state, 'MEAL_EMPTY_AT_SEAT',
                'an eligible food item remains available after sitting', {
                    seat: state.seatPos || state.targetPos || null,
                    hand: currentHandFact(entity)
                });
        }
        console.info('[ReimuFeed] ' + state.label + '结束 reimu=' + state.reimuUuid + ' eaten=' + count);
    }

    // 任何短状态机异常都必须释放座位/等待标签，并把灵梦交还给最基础的闲逛。
    // 这里不清空玩家后来放进主手的物品；只有仍是本脚本拿出的那份食物时才清掉，
    // 避免把外部交互的物品误删。
    // 近期活动感知沉淀器（Activity Perception Bridge）
    // 维护灵梦短期状态与活动感知，供 CChat LLM 在第一轮对话 Prompt 中自动获取
    let recentActivityPerceptions = {}; // uuid -> { text, timestamp, expiresAt }
    let activityReactionIssued = {}; // uuid -> timestamp, prevents duplicate queue submissions
    let activityAutomationIssued = {}; // npc+event -> timestamp, prevents duplicate preset fires

    try {
        let producerResult = null;
        if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.registerPerceptionProducer) {
            producerResult = CreatureChatEvents.registerPerceptionProducer('cchat:reimu_activity', 'P1_LOCAL_ENHANCED', 180000);
        } else if (PublishHelper && PublishHelper.registerPerceptionProducer) {
            producerResult = PublishHelper.registerPerceptionProducer('cchat:reimu_activity', 'P1_LOCAL_ENHANCED', 180000);
        }
        if (producerResult && producerResult.isSuccess && !producerResult.isSuccess()
                && typeof global !== 'undefined' && global.cchatLog && global.cchatLog.result) {
            global.cchatLog.result('REIMU_ACTIVITY_PRODUCER', producerResult,
                'registerPerceptionProducer cchat:reimu_activity');
        }
    } catch (e) {
        if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
            global.cchatLog.error('REIMU_ACTIVITY_PRODUCER',
                '注册感知生产者 cchat:reimu_activity 异常', e);
        } else {
            console.warn('[ReimuFeed] 注册感知生产者 cchat:reimu_activity 失败: ' + e);
        }
    }

    function setActivityPerception(npcId, summaryText, ttlMs, eventKey, payload) {
        if (!npcId || !summaryText) return;
        let now = Date.now();
        let ttl = ttlMs || 120000; // 默认 2 分钟
        recentActivityPerceptions[npcId] = {
            text: summaryText.substring(0, 256),
            timestamp: now,
            expiresAt: now + ttl,
            eventKey: eventKey || ('activity-' + now),
            payload: payload || null
        };
        // Emit immediately and request one natural reaction. A later player
        // chat still refreshes the same fixture without spending another turn.
        syncActivityPerceptionFixture(npcId, true);
    }

    function syncActivityPerceptionFixture(npcId, requestReaction) {
        if (!npcId || !recentActivityPerceptions[npcId]) return false;
        let perc = recentActivityPerceptions[npcId];
        if (Date.now() > perc.expiresAt) {
            delete recentActivityPerceptions[npcId];
            return false;
        }
        let fixtureObj = {
            fixtureId: 'activity_' + npcId,
            producer: 'cchat:reimu_activity',
            subject: { type: 'activity', id: 'reimu_routine' },
            observerNpcId: npcId,
            playerId: '',
            observedAt: perc.timestamp,
            expiresAt: perc.expiresAt,
            dimension: 'minecraft:overworld',
            authority: 'P1_LOCAL_ENHANCED',
            confidence: 1.0,
            summary: perc.text,
            payload: perc.payload || {}
        };
        let emitted = null;
        try {
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.emitPerceptionFixture) {
                emitted = CreatureChatEvents.emitPerceptionFixture(npcId, JSON.stringify(fixtureObj));
            } else if (PublishHelper && PublishHelper.emitPerceptionFixture) {
                emitted = PublishHelper.emitPerceptionFixture(npcId, JSON.stringify(fixtureObj));
            }
        } catch (e) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_ACTIVITY_FIXTURE', '注入活动感知夹具异常 npc=' + npcId, e);
            }
            return false;
        }
        if (emitted && emitted.isSuccess && !emitted.isSuccess()) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.result) {
                global.cchatLog.result('REIMU_ACTIVITY_FIXTURE', emitted, 'emitPerceptionFixture npc=' + npcId);
            }
            return false;
        }
        if (!requestReaction || activityReactionIssued[npcId] === perc.eventKey) return true;
        activityReactionIssued[npcId] = perc.eventKey;
        try {
            // playerId stays blank intentionally: this is a public world-event
            // reaction. CreatureChat chooses the nearest audible player only
            // as the audience/value gate; billing remains SCRIPT_SYSTEM and
            // is never split or attributed to that player.
            let reaction = null;
            if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.requestNpcReactionFromFixture) {
                reaction = CreatureChatEvents.requestNpcReactionFromFixture(npcId, '', fixtureObj.fixtureId,
                    'reimu-activity-' + perc.eventKey);
            } else if (PublishHelper && PublishHelper.requestNpcReactionFromFixture) {
                reaction = PublishHelper.requestNpcReactionFromFixture(npcId, '', fixtureObj.fixtureId,
                    'reimu-activity-' + perc.eventKey);
            }
            if (reaction && reaction.isSuccess && reaction.isSuccess()) return true;
            if (reaction && typeof global !== 'undefined' && global.cchatLog && global.cchatLog.result) {
                global.cchatLog.result('REIMU_ACTIVITY_REACTION', reaction,
                    'requestNpcReactionFromFixture npc=' + npcId + ' fixture=' + fixtureObj.fixtureId);
            }
        } catch (reactionError) {
            if (typeof global !== 'undefined' && global.cchatLog && global.cchatLog.error) {
                global.cchatLog.error('REIMU_ACTIVITY_REACTION',
                    '自然反应请求异常 npc=' + npcId + ' fixture=' + fixtureObj.fixtureId, reactionError);
            }
        }
        return true;
    }

    if (typeof global !== 'undefined') {
        global.reimuActivity = {
            record: function (entity, summary, eventKey, ttlMs, payload) {
                let npcId = typeof entity === 'string' ? entity : entityUuidString(entity);
                if (!npcId || !summary) return false;
                let stableEventKey = eventKey || ('activity-' + Date.now());
                let automationKey = npcId + ':' + stableEventKey;
                if (!activityAutomationIssued[automationKey]
                        && typeof global !== 'undefined' && global.cchatAutomation
                        && typeof global.cchatAutomation.emit === 'function'
                        && typeof entity !== 'string') {
                    let receipt = global.cchatAutomation.emit(entity, 'cchat:reimu.activity',
                        'reimu-automation-' + automationKey, '', payload || null);
                    activityAutomationIssued[automationKey] = Date.now();
                    if (receipt && receipt.isSuccess && !receipt.isSuccess()
                            && global.cchatLog && global.cchatLog.result) {
                        global.cchatLog.result('REIMU_ACTIVITY_AUTOMATION', receipt,
                            'fireAutomationEvent npc=' + npcId + ' event=' + stableEventKey);
                    }
                }
                setActivityPerception(npcId, summary, ttlMs || 180000, stableEventKey, payload || null);
                return true;
            },
            sync: function (npcId) { return syncActivityPerceptionFixture(npcId, false); }
        };
    }

    // 玩家发起对话时，同步最新活动感知夹具
    try {
        let listenerHook = (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.onPlayerSendMessage)
            ? CreatureChatEvents.onPlayerSendMessage
            : (PublishHelper && PublishHelper.onPlayerSendMessage ? PublishHelper.onPlayerSendMessage : null);
        if (listenerHook) {
            listenerHook(function(event) {
                try {
                    let npcId = event.entityId;
                    syncActivityPerceptionFixture(npcId);
                } catch (e) {}
            });
        }
    } catch (e) {}

    function currentHandFact(entity) {
        let hand = null;
        try { hand = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (ignored) {}
        let empty = !hand;
        try { empty = empty || hand.isEmpty(); } catch (ignored2) {}
        if (empty) return { empty: true, itemId: '', displayName: '', count: 0 };
        let itemId = stackItemId(hand) || '';
        let displayName = itemId;
        try { if (hand.getHoverName) displayName = hand.getHoverName().getString(); } catch (ignored3) {}
        let count = 1;
        try { count = hand.getCount ? Number(hand.getCount()) : Number(hand.count || 1); } catch (ignored4) {}
        return { empty: false, itemId: itemId, displayName: displayName, count: count };
    }

    // A failed short action is a world fact, not a canned NPC line. Clear the
    // owning state first, then send one normal CChat reaction with the current
    // facts. The LLM still receives its regular action catalog and chooses
    // whether to retry, switch activity, or stop.
    function publishMealRecovery(entity, state, reasonCode, expected, details) {
        if (!entity) return;
        let id = state && state.reimuUuid ? state.reimuUuid : entityUuidString(entity);
        let stage = state && state.phase ? state.phase : (state && state.preparing ? 'preparing' : 'unknown');
        storeMealRecoveryPending(entity, state, reasonCode, stage);
        let payload = {
            domain: 'reimu_meal',
            status: 'RECOVERABLE_FAILURE',
            failureCode: String(reasonCode || 'MEAL_STATE_FAILED').substring(0, 64),
            previousStage: String(stage).substring(0, 64),
            expected: expected || 'meal action to remain valid',
            observed: { hand: currentHandFact(entity), passenger: entityIsRiding(entity) },
            recovery: {
                ownerCleared: true,
                stateMachineClosed: true,
                actionDecision: 'llm',
                actionAvailability: 'next_player_turn',
                semanticRouting: 'structured_facts_only',
                availableTransitions: MEAL_RECOVERY_ACTIONS.slice()
            },
            details: details || {}
        };
        let eventKey = 'meal-recovery-' + id + '-' + String(reasonCode || 'failed') + '-' + Date.now();
        setActivityPerception(id,
            '餐次动作未能继续：' + String(reasonCode || '状态失效')
                + '。原状态已清理，当前手持与座位事实已重新感知。',
            180000, eventKey, payload);
    }

    function storeMealRecoveryPending(entity, state, reasonCode, stage) {
        let server = getServer();
        writePersistentJson(entity, MEAL_RECOVERY_KEY, {
            version: 1,
            status: 'PENDING',
            reasonCode: String(reasonCode || 'MEAL_STATE_FAILED').substring(0, 64),
            previousStage: String(stage || (state && state.phase) || 'unknown').substring(0, 64),
            label: state && state.label ? String(state.label).substring(0, 96) : '恢复餐次',
            createdAtTick: server && server.getTickCount ? Number(server.getTickCount()) : 0,
            availableTransitions: MEAL_RECOVERY_ACTIONS.slice()
        });
    }

    function clearMealRecovery(entity) {
        try {
            if (entity && entity.persistentData && entity.persistentData.remove) {
                entity.persistentData.remove(MEAL_RECOVERY_KEY);
                return;
            }
        } catch (ignored) {}
        writePersistentJson(entity, MEAL_RECOVERY_KEY, {});
    }

    function findMealEntity(entityId, server) {
        if (!entityId || !server) return null;
        try {
            let uuid = UUID.fromString(String(entityId));
            for (let level of server.getAllLevels()) {
                let entity = level.getEntity(uuid);
                if (entity) return entity;
            }
        } catch (ignored) {}
        return null;
    }

    function mealActionResult(success, detail, perception) {
        return JSON.stringify({
            success: !!success,
            detail: String(detail || '').substring(0, 256),
            perception: String(perception || '').substring(0, 512)
        });
    }

    function registerMealRecoveryActions() {
        let api = null;
        try { if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents; } catch (ignored) {}
        if (!api) {
            try { api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (ignored2) {}
        }
        if (!api || !api.registerExtensionAction) return;

        function contextEntity(context) {
            let id = '';
            try {
                id = String(typeof context.entityId === 'function'
                    ? context.entityId() : context.entityId || '');
            } catch (ignored) {}
            return findMealEntity(id, getServer());
        }

        function pendingFor(entity) {
            let value = readPersistentJson(entity, MEAL_RECOVERY_KEY, null);
            return value && value.status === 'PENDING' ? value : null;
        }

        let registrations = [
            ['retry',
                'Retry the Reimu meal after a structured recoverable meal failure. Use only when the activity fixture lists reimu:meal.retry as an available transition.',
                function (context) {
                    let entity = contextEntity(context);
                    let server = getServer();
                    let pending = pendingFor(entity);
                    if (!entity || !server || !pending) return mealActionResult(false, 'meal recovery is not pending');
                    let id = entityUuidString(entity);
                    let active = reimuFeedTasks[id];
                    if (active && !active.standingFallback) return mealActionResult(false, 'meal state is already active');
                    if (active && global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                        global.reimuFeed.stop(entity);
                    }
                    clearMealRecovery(entity);
                    let tick = Number(server.getTickCount());
                    beginMeal(entity, server,
                        { window: { label: pending.label || '恢复餐次' }, key: 'recovery:' + tick }, tick);
                    return mealActionResult(true, 'meal recovery started', '已按当前食物和座位事实重新开始餐次。');
                }],
            ['continue_standing',
                'Continue the Reimu meal as a standing meal after a structured seat failure. Use only when reimu:meal.continue_standing is listed as an available transition.',
                function (context) {
                    let entity = contextEntity(context);
                    let server = getServer();
                    let pending = pendingFor(entity);
                    if (!entity || !server || !pending) return mealActionResult(false, 'meal recovery is not pending');
                    let id = entityUuidString(entity);
                    let active = reimuFeedTasks[id];
                    if (active && active.standingFallback) {
                        clearMealRecovery(entity);
                        return mealActionResult(true, 'standing meal is already active', '当前已退出坐姿，继续站立用餐。');
                    }
                    if (active) return mealActionResult(false, 'meal state is already active');
                    clearMealRecovery(entity);
                    let tick = Number(server.getTickCount());
                    beginMeal(entity, server,
                        { window: { label: pending.label || '站立恢复餐次' }, key: 'recovery-standing:' + tick }, tick, false, true);
                    let state = reimuFeedTasks[id];
                    if (state && state.meal && state.standingFallback) {
                        return mealActionResult(true, 'standing meal recovery started', '已退出坐姿，继续站立用餐。');
                    }
                    return mealActionResult(false, 'a meal state could not be started');
                }],
            ['cancel',
                'Cancel the pending Reimu meal recovery and return the NPC to ordinary wandering. Use only when reimu:meal.cancel is listed as an available transition.',
                function (context) {
                    let entity = contextEntity(context);
                    let pending = pendingFor(entity);
                    if (!entity || !pending) return mealActionResult(false, 'meal recovery is not pending');
                    let id = entityUuidString(entity);
                    try {
                        if (global.reimuFeed && typeof global.reimuFeed.stop === 'function') {
                            global.reimuFeed.stop(entity);
                        } else {
                            delete reimuFeedTasks[id];
                            stopAndStand(entity);
                        }
                    } catch (ignored) {
                        delete reimuFeedTasks[id];
                        stopAndStand(entity);
                    }
                    clearMealRecovery(entity);
                    return mealActionResult(true, 'meal recovery cancelled', '餐次已结束，恢复为普通活动。');
                }]
        ];
        for (let entry of registrations) {
            try {
                let result = api.registerExtensionAction(
                    'reimu', 'meal.' + entry[0], 'NONE', entry[1], entry[2]);
                if (result && result.isSuccess && !result.isSuccess()) {
                    console.warn('[ReimuFeed] 注册餐次恢复动作失败: reimu:meal.' + entry[0]);
                }
            } catch (error) {
                console.warn('[ReimuFeed] 注册餐次恢复动作异常: reimu:meal.' + entry[0] + ' ' + error);
            }
        }
    }

    // 进餐阶段异常（抢座、拆凳子、餐桌被拆等）检测与反馈
    function checkDisturbanceDuringMeal(entity, state, server, currentTick) {
        if (!state || !state.meal || !state.seated) return false;
        // 仅在就座后的 holding 或 eating 阶段检测
        if (state.phase !== 'holding' && state.phase !== 'eating') return false;

        let level = entity.level;
        if (!level) return false;

        // 1. 检查灵梦是否突然脱离了坐姿（!entityIsRiding）
        if (!entityIsRiding(entity)) {
            let seatPos = state.seatPos || (state.targetPos ? { x: state.targetPos.x, y: state.targetPos.y, z: state.targetPos.z } : null);
            let BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
            let isChairBlockPresent = false;
            if (seatPos) {
                try {
                    let b = level.getBlock(new BlockPos(seatPos.x, seatPos.y, seatPos.z));
                    let bId = b ? String(b.id || '') : '';
                    if (bId.indexOf('chair') !== -1 || bId.indexOf('seat') !== -1 || bId.indexOf('bench') !== -1) {
                        isChairBlockPresent = true;
                    }
                } catch (e) {}
            }

            // 检查周围 2 格内是否有玩家坐在载具上（抢座）
            let thievingPlayer = null;
            try {
                let players = level.players ? level.players : [];
                for (let p of players) {
                    if (entityIsRiding(p)) {
                        let dist = Math.hypot(p.x - entity.x, p.z - entity.z);
                        if (dist < 2.5) {
                            thievingPlayer = p;
                            break;
                        }
                    }
                }
            } catch (pErr) {}

            if (thievingPlayer) {
                let pName = (thievingPlayer.getName) ? thievingPlayer.getName().getString() : '你';
                let pUuid = thievingPlayer.uuid ? String(thievingPlayer.uuid) : null;
                var firedSeat = false;
                try {
                    if (typeof global !== 'undefined' && global.cchatAutomation && global.cchatAutomation.emit) {
                        var res = global.cchatAutomation.emit(entity, 'reimu:meal.seat_stolen', 'reimu-seat-stolen-' + Date.now(), pUuid, null);
                        firedSeat = res && res.isSuccess && res.isSuccess();
                    }
                } catch (eSeat) {}
                if (!firedSeat) {
                    broadcastReimuSpeech(entity, randomChoice(SEAT_STOLEN_QUOTES).replace('{player}', pName), '愤怒');
                }
                abortMealToStroll(entity, state, server, 'SEAT_STOLEN', {
                    player: pName,
                    seatState: 'occupied_by_other_player'
                });
                return true;
            }

            if (!isChairBlockPresent) {
                abortMealToStroll(entity, state, server, 'SEAT_BLOCK_REMOVED', {
                    seatState: 'seat_block_missing'
                });
                return true;
            }
        }

        return false;
    }

    function abortMealToStroll(entity, state, server, reason, details) {
        if (!state) return;
        let pending = state.pending;
        if (pending) {
            let held = null;
            try { held = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
            if (held && !held.isEmpty() && stackItemId(held) === pending.itemId) {
                try { entity.setItemInHand(InteractionHand.MAIN_HAND, ItemStack.EMPTY); } catch (e2) {}
            }
            restoreMealItem(server, state.reimuUuid, pending);
            state.pending = null;
        }

        if ((state.eatenCount || 0) > 0) settleSpiritMeal(entity, state, server, 'aborted');
        stopAndStand(entity);
        try {
            if (entity.tags) {
                entity.tags.remove('cchat_waiting');
                entity.tags.remove('cchat_reimu_cooking');
            }
        } catch (ignored) {}
        delete reimuFeedTasks[state.reimuUuid];

        let resumed = false;
        try {
            let routine = (typeof global !== 'undefined') ? global.reimuRoutine : null;
            if (routine && typeof routine.triggerStroll === 'function') {
                let result = routine.triggerStroll(entity, server);
                resumed = !!(result && result.success);
            }
        } catch (e3) {
            console.warn('[ReimuFeed] 用餐异常后触发闲逛失败: ' + e3);
        }
        if (!resumed) {
            try { if (entity.navigation) entity.navigation.stop(); } catch (ignoredNav) {}
        }
        publishMealRecovery(entity, state, reason || 'MEAL_ABORTED',
            (details && details.expected) || 'the current meal preconditions remain valid', details || {});
        console.warn('[ReimuFeed] ' + state.label + '用餐状态机退出并回退闲逛: ' + reason);
    }

    function foodProperties(stack, entity) {
        try { return stack.getItem().getFoodProperties(stack, entity); } catch (e) {}
        try { return stack.getFoodProperties(entity); } catch (e2) {}
        return null;
    }

    function readPersistentJson(entity, key, fallback) {
        try {
            if (entity && entity.persistentData && entity.persistentData.contains(key)) {
                let raw = String(entity.persistentData.getString(key));
                if (raw) return JSON.parse(raw);
            }
        } catch (ignored) {}
        return fallback;
    }

    function writePersistentJson(entity, key, value) {
        try {
            if (entity && entity.persistentData) {
                entity.persistentData.putString(key, JSON.stringify(value));
            }
        } catch (e) {
            console.warn('[ReimuSpirit] 持久化 ' + key + ' 失败: ' + e);
        }
    }

    function describeFood(stack, entity) {
        try {
            if (typeof global !== 'undefined' && global.reimuFoodCatalog
                && typeof global.reimuFoodCatalog.describe === 'function') {
                let catalogFood = global.reimuFoodCatalog.describe(stack, entity);
                if (catalogFood) return catalogFood;
            }
        } catch (ignoredCatalog) {}

        let props = foodProperties(stack, entity);
        let nutrition = props ? Number(props.getNutrition()) : 0;
        let saturation = props ? Number(props.getSaturationModifier()) : 0;
        return {
            itemId: stackItemId(stack),
            displayName: stack && !stack.isEmpty() ? String(stack.getHoverName().getString()) : '',
            nutrition: nutrition,
            saturation: saturation,
            complexity: Math.max(0.1, (nutrition / 5.0) * (saturation / 0.6)),
            categories: ['uncategorized']
        };
    }

    function comboCategories(profile) {
        let categories = profile && profile.categories ? profile.categories : [];
        let allowed = ['staple', 'dish', 'soup', 'drink', 'snack'];
        // 食物只占一个角色；其他类仍计算食物质量和新鲜感，不提供组合加分。
        return categories.length === 1 && allowed.indexOf(categories[0]) !== -1
            ? [categories[0]] : [];
    }

    function mealCombination(categoryMap) {
        let names = [];
        let bonus = 0;
        if (categoryMap.staple && categoryMap.dish && categoryMap.soup) {
            names.push('定食');
            bonus += TEISHOKU_BONUS;
        }
        if (categoryMap.drink && categoryMap.snack) {
            names.push('茶点');
            bonus += TEA_SET_BONUS;
        }
        return { names: names, bonus: bonus };
    }

    // 进餐饱足度与搭配完成度动态判定：
    // 1. 少于 3 个食物绝不提前结束（除非池子无食物）
    // 2. 达到 5 个食物强制结束一餐
    // 3. 在 3~5 个食物之间，若满足【定食（主食+菜肴+汤物）】或【茶食（茶饮+点心+主食或菜肴）】，则优雅饱足结餐
    function isMealSatisfied(state) {
        if (!state) return true;
        let count = state.eatenCount || 0;
        if (count < 3) return false;
        if (count >= (state.maxItems || 5)) return true;

        let cat = state.mealCategoryMap || {};
        let hasTeishoku = !!(cat.staple && cat.dish && cat.soup);
        let hasTeaMeal = !!(cat.drink && cat.snack && (cat.staple || cat.dish));
        if (hasTeishoku || hasTeaMeal) {
            state.satisfiedByCombo = hasTeishoku ? 'teishoku' : 'tea_meal';
            return true;
        }
        return false;
    }

    // 检查灵梦当前礼物池/手上是否有足够支撑一顿丰盛正餐的储备：
    // 若食物不足 3 份或缺少主食（且存在可用厨房），应优先前往厨房做饭补足
    function hasAdequateMealStock(reimuUuid, entity, server) {
        let handFoodCount = 0;
        try {
            let held = entity.getItemInHand(InteractionHand.MAIN_HAND);
            if (held && !held.isEmpty() && held.isEdible() && !isFleshFood(held)) {
                handFoodCount = held.getCount();
            }
        } catch (e) {}

        let poolCount = 0;
        let hasStaple = false;
        let hasDishOrSoup = false;
        if (GiftPoolManager) {
            let pool = GiftPoolManager.getInstance().getPoolSnapshot(reimuUuid);
            if (pool) {
                for (let i = 0; i < pool.size(); i++) {
                    let rec = pool.get(i);
                    if (!rec || !rec.itemId) continue;
                    let stack = ItemStack.EMPTY;
                    try { stack = GiftPoolManager.giftRecordToStack(rec); } catch (e) {}
                    if (!stack || stack.isEmpty()) {
                        let item = ForgeRegistries.ITEMS.getValue(new ResourceLocation(rec.itemId));
                        if (item) stack = new ItemStack(item, 1);
                    }
                    if (stack && !stack.isEmpty() && stack.isEdible() && !isFleshFood(stack)) {
                        poolCount += (rec.count || 1);
                        let profile = describeFood(stack, entity);
                        let groups = comboCategories(profile);
                        for (let g = 0; g < groups.length; g++) {
                            if (groups[g] === 'staple') hasStaple = true;
                            if (groups[g] === 'dish' || groups[g] === 'soup') hasDishOrSoup = true;
                        }
                    }
                }
            }
        }
        let total = handFoodCount + poolCount;
        // 若总食物 >= 3 份且包含主食，或者总食物 >= 4 份，视为储备充足
        if (total >= 4 || (total >= 3 && hasStaple)) return true;
        return false;
    }

    function foodBaseScore(profile) {
        if (!profile) return 1;
        return Math.max(1, Number(profile.complexity || 0.1) * 10.0);
    }

    function recentFoodIds(entity) {
        let history = readPersistentJson(entity, SPIRIT_RECENT_FOODS_KEY, []);
        return Array.isArray(history) ? history : [];
    }

    function recentRepeatFactor(entity, itemId, mealState) {
        let factor = 1.0;
        let history = recentFoodIds(entity);
        let recentIndex = history.indexOf(itemId);
        if (recentIndex >= 0) {
            factor *= 0.35 + 0.65 * Math.min(1.0, (recentIndex + 1) / SPIRIT_RECENT_FOOD_LIMIT);
        }

        let sameMealCount = 0;
        let items = mealState && mealState.mealItems ? mealState.mealItems : [];
        for (let i = 0; i < items.length; i++) {
            if (items[i].itemId === itemId) sameMealCount++;
        }
        if (sameMealCount > 0) factor *= Math.pow(0.55, sameMealCount);
        return Math.max(0.12, factor);
    }

    function mealFoodPreference(entity, mealState, candidate) {
        let profile = candidate.foodProfile || describeFood(candidate.itemStack, entity);
        let categories = comboCategories(profile);
        let seen = mealState && mealState.mealCategoryMap ? mealState.mealCategoryMap : {};
        let newCategoryCount = 0;
        for (let i = 0; i < categories.length; i++) {
            if (!seen[categories[i]]) newCategoryCount++;
        }

        let alreadyInMeal = false;
        let mealItems = mealState && mealState.mealItems ? mealState.mealItems : [];
        for (let j = 0; j < mealItems.length; j++) {
            if (mealItems[j].itemId === candidate.itemId) {
                alreadyInMeal = true;
                break;
            }
        }

        let preference = newCategoryCount * 100;
        let role = categories.length === 1 ? categories[0] : '';
        if (role && !seen[role]) {
            // 正常饭点先补齐定食；缺主菜等食物时仍可从现有库存中选茶点或便饭。
            if (role === 'staple' || role === 'dish' || role === 'soup') preference += 160;
            else if ((role === 'drink' && seen.snack) || (role === 'snack' && seen.drink)) preference += 80;
        }
        if (!alreadyInMeal) preference += 35;
        preference += recentRepeatFactor(entity, candidate.itemId, mealState) * 25;
        preference += Math.min(40, foodBaseScore(profile));
        if (candidate.isYhFood) preference += 25;
        if (candidate.online) preference += 15;
        if (candidate.isUncompleted) preference += 20;
        return preference;
    }

    function recordSpiritFood(entity, state, selected, properties) {
        if (!state.mealItems) state.mealItems = [];
        if (!state.mealCategoryMap) state.mealCategoryMap = {};
        let profile = selected.foodProfile || describeFood(selected.itemStack, entity);
        if (properties && (!profile || profile.nutrition === undefined)) {
            profile = describeFood(selected.itemStack, entity);
        }
        let categories = profile && profile.categories ? profile.categories.slice(0) : ['uncategorized'];
        let groups = comboCategories(profile);
        let repeatFactor = recentRepeatFactor(entity, selected.itemId, state);
        let baseScore = foodBaseScore(profile);
        let adjustedScore = baseScore * repeatFactor;
        let item = {
            itemId: selected.itemId,
            displayName: selected.displayName || selected.itemId,
            categories: categories,
            comboCategories: groups,
            baseScore: baseScore,
            repeatFactor: repeatFactor,
            adjustedScore: adjustedScore
        };
        state.mealItems.push(item);
        for (let i = 0; i < groups.length; i++) state.mealCategoryMap[groups[i]] = true;
        return item;
    }

    function spiritCategoryLabels(categories) {
        let labels = [];
        for (let i = 0; i < categories.length; i++) {
            let label = categories[i];
            try {
                if (global.reimuFoodCatalog && global.reimuFoodCatalog.getCategoryLabel) {
                    label = global.reimuFoodCatalog.getCategoryLabel(categories[i]);
                }
            } catch (ignored) {}
            labels.push(String(label));
        }
        return labels;
    }

    function readSpiritStatus(entity) {
        let data = entity ? entity.persistentData : null;
        let recentMeals = readPersistentJson(entity, SPIRIT_RECENT_MEALS_KEY, []);
        let recentFoods = recentFoodIds(entity);
        let lastItems = readPersistentJson(entity, 'cchat_reimu_spirit_last_items', []);
        let lastCategories = readPersistentJson(entity, 'cchat_reimu_spirit_last_categories', []);
        let lastCombinations = readPersistentJson(entity, 'cchat_reimu_spirit_last_combinations', []);
        let value = 0;
        let total = 0;
        let best = 0;
        let lastScore = 0;
        try {
            value = data && data.contains(SPIRIT_KEY) ? data.getInt(SPIRIT_KEY) : 0;
            total = data && data.contains(SPIRIT_TOTAL_KEY) ? Number(data.getLong(SPIRIT_TOTAL_KEY)) : 0;
            best = data && data.contains(SPIRIT_BEST_KEY) ? data.getInt(SPIRIT_BEST_KEY) : 0;
            lastScore = data && data.contains(SPIRIT_LAST_SCORE_KEY) ? data.getInt(SPIRIT_LAST_SCORE_KEY) : 0;
        } catch (ignored) {}
        return {
            value: value,
            totalEarned: total,
            bestMealScore: best,
            lastMealScore: lastScore,
            recentMeals: Array.isArray(recentMeals) ? recentMeals : [],
            recentFoods: recentFoods,
            lastItems: Array.isArray(lastItems) ? lastItems : [],
            lastCategories: Array.isArray(lastCategories) ? lastCategories : [],
            lastCategoryLabels: Array.isArray(lastCategories) ? spiritCategoryLabels(lastCategories) : [],
            lastCombinations: Array.isArray(lastCombinations) ? lastCombinations : [],
            highScoreThreshold: SPIRIT_HIGH_SCORE_THRESHOLD
        };
    }

    function settleSpiritMeal(entity, state, server, reason) {
        if (!entity || !state || state.spiritSettled) return state ? state.spiritSummary : null;
        let items = state.mealItems || [];
        if (items.length === 0) return null;
        state.spiritSettled = true;

        let adjustedTotal = 0;
        let distinctItems = {};
        let categoryMap = {};
        let itemIds = [];
        let itemNames = [];
        for (let i = 0; i < items.length; i++) {
            let item = items[i];
            adjustedTotal += Number(item.adjustedScore || 0);
            distinctItems[item.itemId] = true;
            itemIds.push(item.itemId);
            itemNames.push(item.displayName);
            let groups = item.comboCategories || [];
            for (let j = 0; j < groups.length; j++) categoryMap[groups[j]] = true;
        }

        let distinctCount = Object.keys(distinctItems).length;
        let categories = Object.keys(categoryMap);
        let diversityBonus = Math.max(0, distinctCount - 1) * 4;
        // 每套组合每餐只结算一次；不同菜肴或重复点心不会叠出额外套餐。
        let combination = mealCombination(categoryMap);
        let combinationBonus = combination.bonus;
        let mealScore = Math.max(1, Math.round(adjustedTotal + diversityBonus + combinationBonus));

        let oldStatus = readSpiritStatus(entity);
        let recentMeals = oldStatus.recentMeals.slice(0);
        recentMeals.unshift(mealScore);
        if (recentMeals.length > SPIRIT_RECENT_MEAL_LIMIT) recentMeals.length = SPIRIT_RECENT_MEAL_LIMIT;
        let currentSpirit = 0;
        for (let m = 0; m < recentMeals.length; m++) currentSpirit += Number(recentMeals[m]) || 0;

        let recentFoods = oldStatus.recentFoods.slice(0);
        for (let f = items.length - 1; f >= 0; f--) recentFoods.unshift(items[f].itemId);
        if (recentFoods.length > SPIRIT_RECENT_FOOD_LIMIT) recentFoods.length = SPIRIT_RECENT_FOOD_LIMIT;

        let totalEarned = oldStatus.totalEarned + mealScore;
        let bestScore = Math.max(oldStatus.bestMealScore, mealScore);
        try {
            entity.persistentData.putInt(SPIRIT_KEY, currentSpirit);
            entity.persistentData.putLong(SPIRIT_TOTAL_KEY, totalEarned);
            entity.persistentData.putInt(SPIRIT_BEST_KEY, bestScore);
            entity.persistentData.putInt(SPIRIT_LAST_SCORE_KEY, mealScore);
            entity.persistentData.putString('cchat_reimu_spirit_last_meal', state.label || '加餐');
        } catch (e) {
            console.warn('[ReimuSpirit] 写入灵力数值失败: ' + e);
        }
        writePersistentJson(entity, SPIRIT_RECENT_MEALS_KEY, recentMeals);
        writePersistentJson(entity, SPIRIT_RECENT_FOODS_KEY, recentFoods);
        writePersistentJson(entity, 'cchat_reimu_spirit_last_items', itemIds);
        writePersistentJson(entity, 'cchat_reimu_spirit_last_categories', categories);
        writePersistentJson(entity, 'cchat_reimu_spirit_last_combinations', combination.names);

        let summary = {
            reimuUuid: entityUuidString(entity),
            label: state.label || '加餐',
            reason: reason || 'meal',
            score: mealScore,
            spirit: currentSpirit,
            totalEarned: totalEarned,
            bestMealScore: bestScore,
            highScore: mealScore >= SPIRIT_HIGH_SCORE_THRESHOLD,
            threshold: SPIRIT_HIGH_SCORE_THRESHOLD,
            itemIds: itemIds,
            itemNames: itemNames,
            categories: categories,
            categoryLabels: spiritCategoryLabels(categories),
            distinctItems: distinctCount,
            diversityBonus: diversityBonus,
            combinationBonus: combinationBonus,
            combinations: combination.names
        };
        state.spiritSummary = summary;

        if (summary.highScore) {
            try {
                if (typeof global !== 'undefined' && global.reimuSpirit
                    && typeof global.reimuSpirit.onHighScoreMeal === 'function') {
                    global.reimuSpirit.onHighScoreMeal(entity, summary, server || getServer());
                }
            } catch (hookError) {
                console.warn('[ReimuSpirit] 高分餐 hook 执行失败: ' + hookError);
            }
        }
        console.info('[ReimuSpirit] ' + summary.label + '结算 score=' + mealScore
            + ' spirit=' + currentSpirit + ' categories=' + categories.join(',')
            + ' combinations=' + combination.names.join(',') + ' bonus=' + combinationBonus);
        return summary;
    }

    function restoreMealItem(server, reimuUuid, selected) {
        if (!server || !selected || !selected.itemId || !GiftPoolManager || selected.fromHand) return false;
        try {
            let pool = GiftPoolManager.getInstance().getOrCreatePool(reimuUuid);
            if (!pool || pool.size() >= GiftPoolManager.MAX_POOL_SIZE) return false;
            let restored = null;
            if (GiftRecordClass) {
                restored = new GiftRecordClass(
                    selected.itemId, 1, selected.displayName || selected.itemId,
                    (selected.record && selected.record.snbt) || '',
                    selected.giverUuid || 'ui', Date.now());
            } else {
                restored = selected.record;
                if (restored) restored.count = 1;
            }
            if (!restored) return false;
            pool.add(restored);
            GiftPoolManager.getInstance().save(server);
            return true;
        } catch (e) {
            console.warn('[ReimuFeed] 归还等待中的食物失败 item=' + selected.itemId + ': ' + e);
            return false;
        }
    }

    function startNextMealItem(entity, state, server, currentTick, selected) {
        let held = null;
        try { held = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}

        // 优先检查并食用主手已有的食物
        if (held && !held.isEmpty()) {
            if (held.isEdible() && !isFleshFood(held)) {
                let hItemId = stackItemId(held);
                let hDisplayName = (held.getHoverName) ? held.getHoverName().getString() : hItemId;
                let isYh = hItemId.startsWith('youkaishomecoming:');
                let handCandidate = {
                    slotIndex: -1, // -1 表示来自主手现有物品
                    fromHand: true,
                    record: { itemId: hItemId, sourcePlayer: '博丽灵梦', snbt: '' },
                    itemStack: held,
                    itemId: hItemId,
                    isYhFood: isYh,
                    displayName: hDisplayName,
                    giverPlayer: null,
                    giverUuid: 'reimu',
                    giverName: '博丽灵梦',
                    online: false,
                    isUncompleted: false
                };
                handCandidate.foodProfile = describeFood(held, entity);

                state.handBlockedSinceTick = 0;
                state.phaseDeadline = 0;
                state.pending = handCandidate;
                state.phase = 'holding';
                state.finishTick = currentTick + FOOD_TASTE_WAIT_TICKS;
                state.nextActionTick = state.finishTick;
                mealSpeech(entity, randomChoice(MEAL_WAITING_QUOTES).replace('{food}', hDisplayName), '品尝', 'reimu:meal.start');
                console.info('[ReimuFeed] ' + state.label + '优先品尝手上现有食物 reimu=' + state.reimuUuid
                    + ' item=' + hItemId + ' finishTick=' + state.finishTick);
                return true;
            } else {
                // 主手拿的不是食物（比如御币或方块），等待清空
                if (!state.handBlockedSinceTick) state.handBlockedSinceTick = currentTick;
                state.phaseDeadline = state.handBlockedSinceTick + MEAL_HAND_WAIT_TIMEOUT;
                state.nextActionTick = currentTick + 20;
                return false;
            }
        }

        selected = selected || selectBestFoodFromPool(state.reimuUuid, entity, server, state);
        if (!selected) return false;

        state.handBlockedSinceTick = 0;
        state.phaseDeadline = 0;

        if (!consumeOneFoodFromPool(state.reimuUuid, selected.slotIndex, server)) {
            if (!state.handBlockedSinceTick) state.handBlockedSinceTick = currentTick;
            state.phaseDeadline = state.handBlockedSinceTick + MEAL_HAND_WAIT_TIMEOUT;
            state.nextActionTick = currentTick + 20;
            return false;
        }

        let heldStack = oneFoodStack(selected.itemStack);
        if (!heldStack) {
            restoreMealItem(server, state.reimuUuid, selected);
            if (!state.handBlockedSinceTick) state.handBlockedSinceTick = currentTick;
            state.phaseDeadline = state.handBlockedSinceTick + MEAL_HAND_WAIT_TIMEOUT;
            state.nextActionTick = currentTick + 20;
            return false;
        }

        try {
            entity.setItemInHand(InteractionHand.MAIN_HAND, heldStack);
        } catch (e) {
            restoreMealItem(server, state.reimuUuid, selected);
            if (!state.handBlockedSinceTick) state.handBlockedSinceTick = currentTick;
            state.phaseDeadline = state.handBlockedSinceTick + MEAL_HAND_WAIT_TIMEOUT;
            state.nextActionTick = currentTick + 20;
            console.warn('[ReimuFeed] 将食物放入主手失败 item=' + selected.itemId + ': ' + e);
            return false;
        }

        state.pending = selected;
        state.pending.itemStack = heldStack;
        state.phase = 'holding';
        state.finishTick = currentTick + FOOD_TASTE_WAIT_TICKS;
        state.nextActionTick = state.finishTick;
        mealSpeech(entity, randomChoice(MEAL_WAITING_QUOTES)
            .replace('{food}', selected.displayName));
        console.info('[ReimuFeed] ' + state.label + '取出食物，等待10秒 reimu=' + state.reimuUuid
            + ' item=' + selected.itemId + ' finishTick=' + state.finishTick);
        return true;
    }

    function creditMealFood(server, entity, selected, foodProps) {
        let wasMilestone = false;
        let hasUdumbara = false;
        if (!selected.isYhFood) {
            let isSelfCooked = (selected.record && (selected.record.sourcePlayer === '自己做的' || selected.record.sourcePlayer === '博丽灵梦'));
            return {
                wasMilestone: false,
                hasUdumbara: false,
                creditedOnline: true,
                isGenericFood: true,
                isSelfCooked: isSelfCooked
            };
        }
        if (foodProps && YHEffects) {
            try {
                let effects = foodProps.getEffects();
                for (let pair of effects) {
                    if (pair.getFirst().getEffect() === YHEffects.UDUMBARA.get()) {
                        hasUdumbara = true;
                        break;
                    }
                }
            } catch (ignored) {}
        }

        let giver = findOnlinePlayer(server, selected.giverUuid);
        let creditedOnline = false;
        if (giver && YHCriteriaTriggers) {
            try {
                let beforeProg = getPlayerFeedProgress(server, giver);
                YHCriteriaTriggers.FEED_REIMU.trigger(giver, selected.itemStack);
                creditedOnline = true;
                let afterProg = getPlayerFeedProgress(server, giver);
                if (afterProg && beforeProg && afterProg.completedCount > beforeProg.completedCount) {
                    let entityLevel = entity.level;
                    if (entityLevel && entityLevel.broadcastEntityEvent) entityLevel.broadcastEntityEvent(entity, 7);
                }
                wasMilestone = !!(afterProg && afterProg.isDone && (!beforeProg || !beforeProg.isDone));
                if (hasUdumbara && YHCriteriaTriggers.REIMU_HAPPY) YHCriteriaTriggers.REIMU_HAPPY.trigger(giver);
            } catch (creditErr) {
                console.warn('[ReimuFeed] 在线成就结算失败，将记录离线增量: ' + creditErr);
            }
        }
        if (!creditedOnline) {
            queuePendingFeedCredit(server, {
                giverUuid: selected.giverUuid,
                itemId: selected.itemId,
                displayName: selected.displayName,
                snbt: selected.record.snbt || ''
            }, hasUdumbara);
        }
        return { wasMilestone: wasMilestone, hasUdumbara: hasUdumbara, creditedOnline: creditedOnline };
    }

    function consumeMealItem(entity, state, server, selected, currentTick) {
        let stack = selected.itemStack;
        let held = null;
        try { held = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
        if (!held || held.isEmpty() || stackItemId(held) !== selected.itemId) {
            console.warn('[ReimuFeed] 等待结束时主手食物已不存在 item=' + selected.itemId);
            return false;
        }

        try {
            let sound = stack.getUseAnimation() === UseAnim.DRINK
                ? stack.getDrinkingSound() : stack.getEatingSound();
            entity.playSound(sound, 1.0, 1.0);
        } catch (ignored) {}

        try {
            let count = held.getCount();
            if (count > 1) {
                held.setCount(count - 1);
                entity.setItemInHand(InteractionHand.MAIN_HAND, held);
            } else {
                entity.setItemInHand(InteractionHand.MAIN_HAND, ItemStack.EMPTY);
            }
        } catch (ignoredHand) {}

        let props = foodProperties(stack, entity);
        let nutrition = props ? props.getNutrition() : 0;
        let oldCd = getFeedCD(entity);
        if (oldCd >= 0) setFeedCD(entity, oldCd + nutrition * 100);
        let credit = creditMealFood(server, entity, selected, props);
        state.eatenCount++;
        state.foodNames.push(selected.displayName);
        recordSpiritFood(entity, state, selected, props);
        state.pending = null;
        state.phase = 'eating';
        state.nextActionTick = currentTick + MEAL_ITEM_INTERVAL;
        console.info('[ReimuFeed] 进食完成 reimu=' + state.reimuUuid
            + ' item=' + selected.itemId + ' giver=' + selected.giverUuid
            + ' credited=' + credit.creditedOnline + ' count=' + state.eatenCount
            + ' feedCD=' + getFeedCD(entity));
        if (credit.wasMilestone) state.milestone = true;
        if (credit.hasUdumbara) state.udumbara = true;
        if (credit.isSelfCooked) state.isSelfCooked = true;
        return true;
    }

    function readKitchenLocation(entity) {
        let id = entityUuidString(entity);
        if (!id) return null;
        let api = null;
        try {
            if (typeof CreatureChatEvents !== 'undefined') api = CreatureChatEvents;
        } catch (ignored) {}
        if (!api) api = PublishHelper;
        if (!api || !api.getLocation) return null;
        try {
            let position = api.getLocation(id, KITCHEN_LOCATION_NAME);
            if (!position || position.length < 3) return null;
            let center = { x: Number(position[0]), y: Number(position[1]), z: Number(position[2]) };

            let pot = null;
            if (entity.persistentData && entity.persistentData.contains('cchat_kitchen_pot_x')) {
                pot = {
                    x: entity.persistentData.getInt('cchat_kitchen_pot_x'),
                    y: entity.persistentData.getInt('cchat_kitchen_pot_y'),
                    z: entity.persistentData.getInt('cchat_kitchen_pot_z')
                };
            }
            if (!pot && entity.level) {
                pot = scanNearBlock(entity.level, center, 'farmersdelight:cooking_pot', 4);
            }
            return {
                x: center.x,
                y: center.y,
                z: center.z,
                potPos: pot || center
            };
        } catch (ignored) {
            return null;
        }
    }

    function scanNearBlock(level, center, blockId, radius) {
        if (!level || !center) return null;
        let BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
        let r = radius || 4;
        for (let x = center.x - r; x <= center.x + r; x++) {
            for (let y = center.y - 2; y <= center.y + 2; y++) {
                for (let z = center.z - r; z <= center.z + r; z++) {
                    try {
                        let block = level.getBlock(new BlockPos(x, y, z));
                        if (block && String(block.id || '') === blockId) {
                            return { x: x, y: y, z: z };
                        }
                    } catch (e) {}
                }
            }
        }
        return null;
    }

    function setupCookingPot(level, potPos) {
        if (!level || !potPos) return false;
        let BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
        let px = Math.floor(potPos.x);
        let py = Math.floor(potPos.y);
        let pz = Math.floor(potPos.z);
        let pos = new BlockPos(px, py, pz);
        let be = level.getBlockEntity(pos);
        if (!be) return false;

        // 1. 确保下方炉灶点燃
        try {
            let belowPos = pos.below();
            let belowState = level.getBlockState(belowPos);
            let BlockStateProperties = Java.loadClass('net.minecraft.world.level.block.state.properties.BlockStateProperties');
            if (BlockStateProperties && belowState.hasProperty(BlockStateProperties.LIT)) {
                if (!belowState.getValue(BlockStateProperties.LIT)) {
                    level.setBlock(belowPos, belowState.setValue(BlockStateProperties.LIT, true), 3);
                }
            }
        } catch (e) {
            console.warn('[ReimuFeed] 炉灶点火异常: ' + e);
        }

        // 2. 向烹饪锅放入大米 (slot 0) 和木碗 (slot 7)
        try {
            let inv = null;
            if (typeof be.getInventory === 'function') inv = be.getInventory();
            if (inv) {
                let curRice = inv.getStackInSlot(0);
                if (!curRice || curRice.isEmpty()) {
                    let riceItem = ForgeRegistries.ITEMS.getValue(new ResourceLocation('farmersdelight:rice'));
                    if (riceItem) inv.setStackInSlot(0, new ItemStack(riceItem, 1));
                }
                let curBowl = inv.getStackInSlot(7);
                if (!curBowl || curBowl.isEmpty()) {
                    let bowlItem = ForgeRegistries.ITEMS.getValue(new ResourceLocation('minecraft:bowl'));
                    if (bowlItem) inv.setStackInSlot(7, new ItemStack(bowlItem, 1));
                }
                be.setChanged();
                level.sendBlockUpdated(pos, level.getBlockState(pos), level.getBlockState(pos), 3);
                return true;
            }
        } catch (e) {
            console.warn('[ReimuFeed] 烹饪锅投料异常: ' + e);
        }
        return false;
    }

    function checkAndHarvestCookingPot(level, potPos) {
        if (!level || !potPos) return null;
        let BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
        let pos = new BlockPos(Math.floor(potPos.x), Math.floor(potPos.y), Math.floor(potPos.z));
        let be = level.getBlockEntity(pos);
        if (!be) return null;

        try {
            let inv = null;
            if (typeof be.getInventory === 'function') inv = be.getInventory();
            if (inv) {
                // 1. 检查 Slot 8 (OUTPUT_SLOT，已完成盛装的产物槽)
                let outStack = inv.getStackInSlot(8);
                if (outStack && !outStack.isEmpty()) {
                    let extracted = inv.extractItem(8, 64, false);
                    if (!extracted || extracted.isEmpty()) {
                        extracted = outStack.copy();
                        inv.setStackInSlot(8, ItemStack.EMPTY);
                    }
                    be.setChanged();
                    level.sendBlockUpdated(pos, level.getBlockState(pos), level.getBlockState(pos), 3);
                    return extracted;
                }

                // 2. 检查 Slot 6 (MEAL_DISPLAY_SLOT，农夫乐事煮好的食物展示/暂存槽)
                // 农夫乐事白米饭(cooked_rice)等配方在烹饪完毕后停留在 Slot 6 等待盛饭
                let mealStack = inv.getStackInSlot(6);
                if (mealStack && !mealStack.isEmpty()) {
                    let extracted = mealStack.copy();
                    inv.setStackInSlot(6, ItemStack.EMPTY);

                    // 盛出米饭时，消耗 Slot 7 中的 1 个容器/碗 (若存在)
                    let bowlStack = inv.getStackInSlot(7);
                    if (bowlStack && !bowlStack.isEmpty()) {
                        let bowlCount = bowlStack.getCount();
                        if (bowlCount <= 1) {
                            inv.setStackInSlot(7, ItemStack.EMPTY);
                        } else {
                            bowlStack.setCount(bowlCount - 1);
                            inv.setStackInSlot(7, bowlStack);
                        }
                    }

                    be.setChanged();
                    level.sendBlockUpdated(pos, level.getBlockState(pos), level.getBlockState(pos), 3);
                    return extracted;
                }
            }
        } catch (e) {
            console.warn('[ReimuFeed] 烹饪锅收获检测异常: ' + e);
        }
        return null;
    }

    function startCookingMeal(entity, server, window, kitchen, currentTick) {
        let id = entityUuidString(entity);
        let pot = kitchen.potPos || kitchen;
        let state = {
            cooking: true,
            reimuUuid: id,
            window: window,
            label: window.window.label,
            phase: 'traveling_kitchen',
            kitchen: kitchen,
            potPos: pot,
            travelDeadline: currentTick + COOKING_TRAVEL_TIMEOUT,
            stuckCheckTick: currentTick,
            lastCheckX: Number(entity.x),
            lastCheckY: Number(entity.y),
            lastCheckZ: Number(entity.z),
            stuckCount: 0,
            cookStartTick: 0,
            nextSimmerSoundTick: 0,
            maxCookWaitTick: 0
        };
        reimuFeedTasks[id] = state;

        mealSpeech(entity, '（揉了揉干瘪的肚子）神社仓库和塞钱箱又是空的……没办法，我先去厨房煮点米饭填饱肚子吧！', '准备做饭', 'reimu:cook.start');

        try {
            if (entity.tags) entity.tags.add('cchat_reimu_cooking');
        } catch (e) {}

        let targetX = pot.x + 0.5;
        let targetY = pot.y;
        let targetZ = pot.z + 0.5;
        let nav = false;
        try {
            if (PublishHelper && PublishHelper.gotoPosition) {
                nav = PublishHelper.gotoPosition(id, targetX, targetY, targetZ, 1.0, 1.5, COOKING_TRAVEL_TIMEOUT);
            }
        } catch (e1) {
            try {
                nav = PublishHelper.gotoPosition(id, targetX, targetY, targetZ);
            } catch (e2) {
                console.warn('[ReimuFeed] gotoPosition error: ' + e2);
            }
        }
        try {
            if (!nav && entity.navigation) {
                entity.navigation.moveTo(targetX, targetY, targetZ, 1.0);
            }
        } catch (e2) {}
        console.info('[ReimuFeed] 灵梦前往厨房烹饪 reimu=' + id + ' pot=' + targetX + ',' + targetY + ',' + targetZ);
    }

    function findNearestPlayer(level, entity, radius) {
        if (!entity) return null;
        let r = radius || 8.0;
        let minDSq = r * r;
        let nearest = null;

        try {
            let players = null;
            if (level && level.players) players = level.players;
            else if (entity.level && entity.level.players) players = entity.level.players;
            else if (entity.server && entity.server.players) players = entity.server.players;

            if (players) {
                let size = (typeof players.size === 'function') ? players.size() : players.length;
                for (let i = 0; i < size; i++) {
                    let p = (typeof players.get === 'function') ? players.get(i) : players[i];
                    if (!p) continue;
                    let dx = Number(p.x) - Number(entity.x);
                    let dy = Number(p.y) - Number(entity.y);
                    let dz = Number(p.z) - Number(entity.z);
                    let dSq = dx * dx + dy * dy + dz * dz;
                    if (dSq <= minDSq) {
                        minDSq = dSq;
                        nearest = p;
                    }
                }
            }
        } catch (e) {
            try {
                let srv = entity.server || (entity.getServer ? entity.getServer() : null);
                if (srv && srv.getPlayerList) {
                    let pList = srv.getPlayerList().getPlayers();
                    let size = pList.size();
                    for (let i = 0; i < size; i++) {
                        let p = pList.get(i);
                        if (p && p.level === entity.level) {
                            let dx = Number(p.x) - Number(entity.x);
                            let dy = Number(p.y) - Number(entity.y);
                            let dz = Number(p.z) - Number(entity.z);
                            let dSq = dx * dx + dy * dy + dz * dz;
                            if (dSq <= minDSq) {
                                minDSq = dSq;
                                nearest = p;
                            }
                        }
                    }
                }
            } catch (e2) {}
        }
        return nearest;
    }

    function checkCookingPotCompromised(level, potPos, state, currentTick) {
        if (!level || !potPos || !state) return false;
        if (!state.potSetupDone || currentTick - (state.cookStartTick || 0) < 40) {
            return false;
        }

        let BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
        let pos = new BlockPos(potPos.x, potPos.y, potPos.z);

        let block = null;
        try {
            block = level.getBlock(pos);
            let bId = block ? String(block.id || '') : '';
            if (bId !== 'farmersdelight:cooking_pot' && bId.indexOf('cooking_pot') === -1) {
                return true;
            }
        } catch (e) {
            return true;
        }

        let be = level.getBlockEntity(pos);
        if (!be) return true;

        try {
            let inv = null;
            if (typeof be.getInventory === 'function') inv = be.getInventory();
            if (inv) {
                let slot0 = inv.getStackInSlot(0);
                let slot6 = inv.getStackInSlot(6);
                let slot7 = inv.getStackInSlot(7);
                let slot8 = inv.getStackInSlot(8);

                let hasRice = slot0 && !slot0.isEmpty();
                let hasMeal = slot6 && !slot6.isEmpty();
                let hasOutput = slot8 && !slot8.isEmpty();
                let hasBowl = slot7 && !slot7.isEmpty();

                if (!hasOutput && !hasMeal && !hasRice) {
                    return true;
                }
                if (!hasOutput && !hasMeal && !hasBowl) {
                    return true;
                }
            }
        } catch (e) {
            return true;
        }

        return false;
    }

    function handleCookingCompromised(entity, state, server, currentTick) {
        let id = state.reimuUuid;
        try {
            if (entity.tags) {
                entity.tags.remove('cchat_waiting');
                entity.tags.remove('cchat_reimu_cooking');
            }
        } catch (e) {}

        delete reimuFeedTasks[id];
        publishMealRecovery(entity, state, 'COOKING_PRECONDITION_LOST',
            'the cooking workstation and required materials remain available', {
                pot: state.potPos || null,
                currentStage: state.phase,
                playerNearby: !!findNearestPlayer(entity.level, entity, 8.0)
            });
        console.warn('[ReimuFeed] 灵梦做饭结构或材料受损，已退出烹饪状态机');
    }


    function arriveAtCookingPot(entity, state, currentTick) {
        if (!entity || !state || state.phase !== 'traveling_kitchen') return;
        let pot = state.potPos;
        try {
            if (entity.navigation) entity.navigation.stop();
            if (entity.tags) entity.tags.add('cchat_waiting');
        } catch (e) {}
        state.phase = 'cooking_standstill';
        state.cookStartTick = currentTick;
        state.nextSimmerSoundTick = currentTick;
        state.maxCookWaitTick = currentTick + 300;

        try {
            let fdx = (pot.x + 0.5) - entity.x;
            let fdz = (pot.z + 0.5) - entity.z;
            let targetYaw = Math.atan2(-fdx, fdz) * (180 / Math.PI);
            entity.setYRot(targetYaw);
            entity.setYHeadRot(targetYaw);
        } catch (e) {}

        setupCookingPot(entity.level, pot);
        state.potSetupDone = true;

        setActivityPerception(state.reimuUuid, '刚刚前往厨房系上围裙、生火下锅煮饭。', 120000);
        mealSpeech(entity, '系上围裙，下锅加水，开始生火做饭！', '高兴', 'reimu:cook.start');
        try {
            if (SoundEvents && SoundEvents.FLINTANDSTEEL_USE) {
                entity.playSound(SoundEvents.FLINTANDSTEEL_USE, 0.8, 1.0);
            }
        } catch (e) {}
    }

    function abortCookingTraveling(entity, state, reason) {
        if (!state) return;
        let id = state.reimuUuid;
        console.warn('[ReimuFeed] 无法到达厨房锅炉: ' + reason + '，放弃做饭');
        try {
            if (entity && entity.tags) {
                entity.tags.remove('cchat_reimu_cooking');
                entity.tags.remove('cchat_waiting');
            }
            if (entity && entity.navigation) entity.navigation.stop();
        } catch (e) {}
        delete reimuFeedTasks[id];
        publishMealRecovery(entity, state, 'COOKING_NAVIGATION_FAILED',
            'navigation to the cooking workstation remains active', { reason: reason || '' });
    }

    function tickCookingTask(entity, state, server, currentTick) {
        let id = state.reimuUuid;
        let pot = state.potPos;

        if (state.phase === 'traveling_kitchen') {
            let dx = Number(entity.x) - (pot.x + 0.5);
            let dz = Number(entity.z) - (pot.z + 0.5);
            let distSq = dx * dx + dz * dz;

            let isStuck = false;
            if (currentTick - (state.stuckCheckTick || currentTick) >= 40) {
                let curX = Number(entity.x);
                let curZ = Number(entity.z);
                let moved = Math.hypot(curX - (state.lastCheckX || curX), curZ - (state.lastCheckZ || curZ));
                if (moved < 0.2) {
                    state.stuckCount = (state.stuckCount || 0) + 1;
                    if (state.stuckCount >= 3) isStuck = true;
                } else {
                    state.stuckCount = 0;
                }
                state.lastCheckX = curX;
                state.lastCheckZ = curZ;
                state.stuckCheckTick = currentTick;
            }

            // 真正走到锅炉旁（距离 <= 2.2格），或超时但已经在近处（<= 2.6格）
            let arrived = distSq <= 5.0 || ((currentTick >= state.travelDeadline || state.stuckCount >= 6) && distSq <= 7.0);

            if (arrived) {
                arriveAtCookingPot(entity, state, currentTick);
                return;
            }

            // 只要底层 gotoPosition 仍在导航寻路中，状态机绝不抢先判定超时失败
            if (isNpcNavigating(id)) {
                return;
            }

            // 导航已结束但未进入到达判定范围：只有当底层寻路已停止且真正超过硬超时时，才作为最后兜底失败退出
            if (currentTick >= state.travelDeadline && distSq > 7.0) {
                abortCookingTraveling(entity, state, '厨房锅炉寻路超时且导航已停止');
                return;
            }
        } else if (state.phase === 'cooking_standstill') {
            try {
                if (entity.tags && !entity.tags.contains('cchat_waiting')) {
                    entity.tags.add('cchat_waiting');
                }
                if (entity.navigation) entity.navigation.stop();
                let dm = entity.getDeltaMovement ? entity.getDeltaMovement() : null;
                if (dm) {
                    let dmx = (typeof dm.x === 'function') ? dm.x() : Number(dm.x || 0);
                    let dmy = (typeof dm.y === 'function') ? dm.y() : Number(dm.y || 0);
                    let dmz = (typeof dm.z === 'function') ? dm.z() : Number(dm.z || 0);
                    if (Math.abs(dmx) > 0.01 || Math.abs(dmz) > 0.01) {
                        entity.setDeltaMovement(0, dmy, 0);
                    }
                }
                if (entity.lookControl) {
                    entity.lookControl.setLookAt(pot.x + 0.5, pot.y + 0.5, pot.z + 0.5, 30.0, 30.0);
                }
            } catch (e) {}

            if (currentTick >= state.nextSimmerSoundTick) {
                state.nextSimmerSoundTick = currentTick + 40;
                try {
                    if (SoundEvents && SoundEvents.BUBBLE_COLUMN_UPWARDS_INSIDE) {
                        entity.playSound(SoundEvents.BUBBLE_COLUMN_UPWARDS_INSIDE, 0.6, 1.2);
                    }
                } catch (e) {}
            }

            // 判定状态机是否受损（材料被偷或结构方块受损）
            if (checkCookingPotCompromised(entity.level, pot, state, currentTick)) {
                handleCookingCompromised(entity, state, server, currentTick);
                return;
            }

            let harvested = checkAndHarvestCookingPot(entity.level, pot);
            if (harvested) {
                finishCookingTask(entity, state, server, harvested, currentTick);
                return;
            }

            if (currentTick >= state.maxCookWaitTick) {
                console.warn('[ReimuFeed] 烹饪等待超时，执行出锅');
                finishCookingTask(entity, state, server, null, currentTick);
            }
        }
    }

    function finishCookingTask(entity, state, server, harvested, currentTick) {
        let id = state.reimuUuid;
        try {
            if (entity.tags) {
                entity.tags.remove('cchat_waiting');
                entity.tags.remove('cchat_reimu_cooking');
            }
        } catch (e) {}

        let count = harvested ? harvested.getCount() : 1;
        let itemId = harvested ? stackItemId(harvested) : 'farmersdelight:cooked_rice';
        let displayName = (harvested && harvested.getHoverName) ? harvested.getHoverName().getString() : '米饭';

        if (GiftPoolManager && server) {
            try {
                let mgr = GiftPoolManager.getInstance();
                let ok = mgr.addGiftRaw(id, itemId, count, '', '自己做的');
                mgr.save(server);
                let pool = mgr.getOrCreatePool(id);
                console.info('[ReimuFeed] 烹饪完成收获: ' + itemId + ' x' + count + '，已入包(ok=' + ok + ', 背包总量=' + (pool ? pool.size() : 0) + ')');
            } catch (e) {
                console.error('[ReimuFeed] 存入背包失败: ' + e);
            }
        }

        mealSpeech(entity, '好香啊，出锅啦~ 热腾腾的' + displayName + '！', '高兴', 'reimu:cook.done');
        try {
            if (SoundEvents && SoundEvents.ITEM_PICKUP) {
                entity.playSound(SoundEvents.ITEM_PICKUP, 0.8, 1.0);
            }
        } catch (e) {}

        let savedWindow = state.window;
        delete reimuFeedTasks[id];

        // 烹饪完成，物品已入包，无缝转入进餐状态机，去餐桌就餐！
        beginMeal(entity, server, savedWindow, currentTick + 10, true);
    }

    function beginMeal(entity, server, window, currentTick, fromCooking, forceStanding) {
        if (!isShrineMode(entity)) return;
        let id = entityUuidString(entity);
        if (reimuFeedTasks[id]) return;

        // 1. 先判断是否需要先去厨房烹饪 (Cook -> Meal)
        if (!fromCooking && !forceStanding && !hasAdequateMealStock(id, entity, server)) {
            let kitchen = readKitchenLocation(entity);
            if (kitchen) {
                console.info('[ReimuFeed] 食物储备尚未满足丰盛搭配，前往厨房做饭补足');
                startCookingMeal(entity, server, window, kitchen, currentTick);
                return;
            }
        }

        // 2. 正式进入就餐阶段，锁定当前饭点窗口
        setMealMarker(entity, window.key);

        let selected = selectBestFoodFromPool(id, entity, server);
        if (!selected) {
            // 检查主手是否有可食用食物作为最后保底
            let held = null;
            try { held = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
            let hasHandFood = (held && !held.isEmpty() && held.isEdible() && !isFleshFood(held));

            if (!hasHandFood) {
                if (fromCooking) {
                    console.info('[ReimuFeed] 烹饪后未从背包检索到有效食物，停止做饭循环');
                    delete reimuFeedTasks[id];
                    stopAndStand(entity);
                    publishMealRecovery(entity, {
                        reimuUuid: id,
                        phase: 'cooking_complete'
                    }, 'COOKING_OUTPUT_UNAVAILABLE',
                        'a cooked output is available in the NPC inventory', {
                            window: window.key,
                            hand: currentHandFact(entity)
                        });
                    return;
                }
                let kitchen = readKitchenLocation(entity);
                if (kitchen) {
                    startCookingMeal(entity, server, window, kitchen, currentTick);
                    return;
                }
                delete reimuFeedTasks[id];
                publishMealRecovery(entity, {
                    reimuUuid: id,
                    phase: 'meal_selection'
                }, 'NO_ELIGIBLE_FOOD',
                    'an eligible food item exists in hand or storage', {
                        mealWindow: window.window.label,
                        kitchen: !!readKitchenLocation(entity),
                        hand: currentHandFact(entity)
                    });
                try {
                    if (entity.level && SoundEvents && SoundEvents.PLAYER_BURP) {
                        entity.playSound(SoundEvents.PLAYER_BURP, 0.4, 0.5);
                    }
                } catch (ignoredSound) {}
                return;
            }
        }

        let state = {
            meal: true, reimuUuid: id, label: window.window.label, key: window.key,
            phase: 'traveling', fallback: false, maxItems: MEAL_ITEM_LIMIT,
            eatenCount: 0, foodNames: [], mealItems: [], mealCategoryMap: {},
            spiritSettled: false, nextActionTick: currentTick,
            travelDeadline: currentTick + MEAL_TRAVEL_TIMEOUT,
            pending: null, seated: false, milestone: false, udumbara: false,
            deadline: currentTick + MEAL_TOTAL_TIMEOUT,
            seatDeadline: 0, handBlockedSinceTick: 0, phaseDeadline: 0,
            lastCheckX: Number(entity.x),
            lastCheckY: Number(entity.y),
            lastCheckZ: Number(entity.z),
            stuckCheckTick: currentTick,
            stuckCount: 0
        };
        reimuFeedTasks[id] = state;

        if (forceStanding) {
            startStandingMeal(entity, state, currentTick);
            return;
        }

        let dining = readDiningLocation(entity);
        if (!dining) {
            useFallbackMeal(entity, state, currentTick, '饭桌地点不存在');
            return;
        }

        let dx = entity.x - (dining.x + 0.5);
        let dy = entity.y - dining.y;
        let dz = entity.z - (dining.z + 0.5);
        let distanceSq = dx * dx + dy * dy + dz * dz;
        if (distanceSq > 10000.0) {
            useFallbackMeal(entity, state, currentTick, '距离饭桌超过100格');
            return;
        }
        if (distanceSq <= 2.25) {
            if (sitAtMealLocation(entity)) startMealEating(entity, state, currentTick);
            else useFallbackMeal(entity, state, currentTick, '饭桌附近没有可用座位');
            return;
        }

        let nav = null;
        try {
            if (PublishHelper && PublishHelper.gotoPosition) {
                nav = PublishHelper.gotoPosition(id, dining.x + 0.5, dining.y, dining.z + 0.5,
                    1.0, 1.2, MEAL_TRAVEL_TIMEOUT);
            }
        } catch (e) {
            console.warn('[ReimuFeed] 前往饭桌失败: ' + e);
        }
        if (!nav || (nav.isSuccess && !nav.isSuccess())) {
            useFallbackMeal(entity, state, currentTick, '无法发起饭桌寻路');
            return;
        }
        console.info('[ReimuFeed] ' + window.window.label + '前往饭桌: ' + dining.x + ',' + dining.y + ',' + dining.z);
    }

    function handleMealArrival(entity, currentTick) {
        if (!isShrineMode(entity)) return;
        let id = entityUuidString(entity);
        let state = reimuFeedTasks[id];
        if (!state) return;
        if (state.cooking && state.phase === 'traveling_kitchen') {
            arriveAtCookingPot(entity, state, currentTick);
            return;
        }
        if (!state.meal || state.phase !== 'traveling') return;
        if (sitAtMealLocation(entity)) startMealEating(entity, state, currentTick);
        else useFallbackMeal(entity, state, currentTick, '到达饭桌但没有成功就座');
    }

    try {
        if (PublishHelper && PublishHelper.onArrival) {
            PublishHelper.onArrival(event => {
                try {
                    let id = typeof event.entityId === 'function' ? event.entityId() : String(event.entityId || '');
                    let server = getServer();
                    let entity = null;
                    if (server && id) {
                        let uuid = UUID.fromString(id);
                        for (let level of server.getAllLevels()) {
                            entity = level.getEntity(uuid);
                            if (entity) break;
                        }
                    }
                    if (entity && isReimuEntity(entity)) handleMealArrival(entity, server.getTickCount());
                } catch (e) { console.warn('[ReimuFeed] 导航到达回调失败: ' + e); }
            });
        }
        if (PublishHelper && PublishHelper.onNavigationFailed) {
            PublishHelper.onNavigationFailed(event => {
                try {
                    let id = typeof event.entityId === 'function' ? event.entityId() : String(event.entityId || '');
                    let server = getServer();
                    let entity = null;
                    if (server && id) {
                        let uuid = UUID.fromString(id);
                        for (let level of server.getAllLevels()) {
                            entity = level.getEntity(uuid);
                            if (entity) break;
                        }
                    }
                    if (entity && isReimuEntity(entity)) {
                        let state = reimuFeedTasks[id];
                        if (state && state.cooking && state.phase === 'traveling_kitchen') {
                            abortCookingTraveling(entity, state, '底层 gotoPosition 寻路失败或超时: ' + (event.result || 'TIMEOUT'));
                        } else if (state && state.meal && state.phase === 'traveling') {
                            useFallbackMeal(entity, state, server.getTickCount(), '底层 gotoPosition 饭桌寻路失败: ' + (event.result || 'TIMEOUT'));
                        }
                    }
                } catch (e) { console.warn('[ReimuFeed] 导航失败回调异常: ' + e); }
            });
        }
    } catch (e) {
        console.warn('[ReimuFeed] 导航回调注册失败: ' + e);
    }

    // 定时扫描服务端 Tick。只在每秒边界推进状态，避免每 tick 触发礼物池和导航读取。
    ServerEvents.tick(event => {
        try {
            let server = event.server;
            let currentTick = server.getTickCount();
            if (currentTick % 20 !== 0) return;

        for (let level of server.getAllLevels()) {
            let entities;
            try { entities = level.getAllEntities ? level.getAllEntities() : []; } catch (ignored) { continue; }
            for (let entity of entities) {
                if (!isReimuEntity(entity)) continue;
                let id = entityUuidString(entity);
                if (!id) continue;
                let state = reimuFeedTasks[id];
                if (!isShrineMode(entity)) {
                    if (state) abortMealToStroll(entity, state, server, '切换冒险模式，停止神社用餐');
                    continue;
                }

                // cchat:hold_item removes the selected record from the pool
                // immediately. Keep polling its cooldown so GUI-held food is
                // still tasted even when it came from a record whose
                // sourcePlayer is the non-UUID marker "ui".
                if (!state && manualFeedHints[id]) {
                    let cd = getFeedCD(entity);
                    if (cd >= 0 && cd <= 200) {
                        beginFeedPreparation(entity, manualFeedHints[id], currentTick);
                        state = reimuFeedTasks[id] || null;
                    }
                }

                if (state && state.preparing) {
                    if (currentTick >= state.finishTick) {
                        finishManualHeldFood(entity, state, server, currentTick);
                    }
                    continue;
                }

                if (state && !state.meal && !state.cooking) {
                    delete reimuFeedTasks[id];
                    state = null;
                }

                if (state && state.cooking) {
                    tickCookingTask(entity, state, server, currentTick);
                } else if (state && state.meal) {
                    if (state.deadline && currentTick >= state.deadline) {
                        abortMealToStroll(entity, state, server, '餐次总超时');
                        continue;
                    }
                    if (state.phase === 'traveling') {
                        // 只要底层 gotoPosition 仍在导航寻路中，状态机绝不擅自超时 fallback
                        if (isNpcNavigating(id)) {
                            // 依然更新位移基准，但不提前打断底层寻路
                            state.lastCheckX = Number(entity.x);
                            state.lastCheckY = Number(entity.y);
                            state.lastCheckZ = Number(entity.z);
                            state.stuckCheckTick = currentTick;
                        } else if (currentTick >= state.travelDeadline) {
                            // 导航已经结束/停止且已过硬兜底时限才触发降级
                            useFallbackMeal(entity, state, currentTick, '饭桌到达超时且导航已结束');
                        } else if (currentTick - (state.stuckCheckTick || currentTick) >= 60) {
                            // 仅当底层未在导航时检测卡滞，连续 9 秒无明显位移才快速脱困
                            let curX = Number(entity.x);
                            let curZ = Number(entity.z);
                            let moved = Math.hypot(curX - (state.lastCheckX || curX), curZ - (state.lastCheckZ || curZ));
                            if (moved < 0.2) {
                                state.stuckCount = (state.stuckCount || 0) + 1;
                                if (state.stuckCount >= 3) {
                                    useFallbackMeal(entity, state, currentTick, '寻路卡滞快速脱困');
                                }
                            } else {
                                state.stuckCount = 0;
                            }
                            state.lastCheckX = curX;
                            state.lastCheckY = Number(entity.y);
                            state.lastCheckZ = curZ;
                            state.stuckCheckTick = currentTick;
                        }
                    }
                    if ((state.phase === 'fallback_seating') && currentTick >= state.nextActionTick) {
                        if (state.seatDeadline && currentTick >= state.seatDeadline) {
                            abortMealToStroll(entity, state, server, '原地入座超时');
                            continue;
                        }
                        if (entityIsRiding(entity)) startMealEating(entity, state, currentTick);
                        else {
                            // 座位桥不可用时仍锁住导航，避免灵梦边走边吃；本次餐次继续按脚本文本完成。
                            try {
                                if (entity.tags) entity.tags.add('cchat_waiting');
                                if (entity.navigation) entity.navigation.stop();
                            } catch (ignored) {}
                            startMealEating(entity, state, currentTick);
                        }
                    }
                    if (state.phase === 'holding' || state.phase === 'eating') {
                        checkDisturbanceDuringMeal(entity, state, server, currentTick);
                    }
                    if (state.phase === 'holding') {
                        if (currentTick >= state.finishTick && state.pending) {
                            let completed = consumeMealItem(entity, state, server, state.pending, currentTick);
                            if (!completed) {
                                // The held item was removed during the ten
                                // second wait. Restore the reserved record,
                                // release the seat and return to basic stroll.
                                abortMealToStroll(entity, state, server, '等待进食期间主手物品被替换');
                            } else if (isMealSatisfied(state)) {
                                finishMeal(entity, state);
                            }
                        }
                        continue;
                    }

                    if (state.phase === 'eating' && currentTick >= state.nextActionTick) {
                        if (state.handBlockedSinceTick && state.phaseDeadline
                            && currentTick >= state.phaseDeadline) {
                            abortMealToStroll(entity, state, server, '主手已有物品，等待清空超时');
                            continue;
                        }
                        if (isMealSatisfied(state)) {
                            finishMeal(entity, state);
                        } else {
                            let selected = selectBestFoodFromPool(id, entity, server, state);
                            if (!selected) {
                                finishMeal(entity, state);
                            } else {
                                startNextMealItem(entity, state, server, currentTick, selected);
                            }
                        }
                    }
                    continue;
                }

                let window = currentMealWindow(level);
                if (!window) continue;
                let marker = getMealMarker(entity);
                // 若当前饭点已处理过，或正处于进食/烹饪中，跳过
                if (marker === window.key || reimuFeedTasks[id]) continue;
                beginMeal(entity, server, window, currentTick);
            }
        }
        } catch (tickErr) {
            console.error('[ReimuFeed] ServerEvents.tick 异常: ' + tickErr);
        }
    });

    // 文本进度条渲染辅助函数
    function renderBar(current, max, length, activeColor, emptyColor) {
        let len = length || 10;
        let actColor = activeColor || '§a';
        let empColor = emptyColor || '§8';
        let pct = max > 0 ? Math.min(1.0, Math.max(0.0, current / max)) : 0.0;
        let filled = Math.round(pct * len);
        let empty = len - filled;
        return actColor + '■'.repeat(filled) + empColor + '■'.repeat(empty);
    }

    // 状态统计显示生成器（包含可视化文本进度条）
    function getRoutineOverview(server, reimu) {
        let id = entityUuidString(reimu);
        let level = reimu.level;
        let localTime = 0;
        try {
            localTime = Number(level.dayTime() % 24000);
        } catch (e) {
            try { localTime = Number(level.getDayTime() % 24000); } catch (e2) {}
        }

        let routine = (typeof global !== 'undefined' && global.reimuRoutine && typeof global.reimuRoutine.getStatus === 'function')
            ? global.reimuRoutine.getStatus(reimu) : null;
        let routinePhase = routine ? routine.phase : 'idle';

        let feedTask = reimuFeedTasks[id];
        let mealMarker = getMealMarker(reimu);
        let hasFood = !!selectBestFoodFromPool(id, reimu, server);

        // 1. 当前行为状态 (Current State)
        let currentDesc = '§a闲暇漫步 §7(巡视神社周围)';
        if (feedTask) {
            if (feedTask.cooking) {
                currentDesc = '§6厨房烹饪中 §7(正在锅炉前焖煮米饭)';
            } else if (feedTask.phase === 'traveling') {
                currentDesc = '§e前往餐桌 §7(准备享用 ' + (feedTask.label || '便饭') + ')';
            } else if (feedTask.phase === 'fallback_seating') {
                currentDesc = '§6就地入座 §7(饭桌不可用，正在准备进食)';
            } else if (feedTask.phase === 'eating') {
                currentDesc = feedTask.handBlockedSinceTick
                    ? '§c等待取餐 §7(主手已有物品，等待清空)'
                    : '§6准备取餐 §7(等待下一份食物)';
            } else if (feedTask.phase === 'holding') {
                let remain = 10;
                try { remain = Math.max(1, Math.ceil((feedTask.finishTick - server.getTickCount()) / 20)); } catch (e) {}
                let itemName = feedTask.pending ? (feedTask.pending.displayName || '食物') : '美餐';
                currentDesc = '§6就餐品尝中 §7(正在品尝【' + itemName + '】，剩余约 ' + remain + ' 秒)';
            }
        } else if (entityIsRiding(reimu)) {
            if (routinePhase === 'resting') {
                currentDesc = '§d夜间就寝中 §7(在卧室床榻/坐席安睡休整)';
            } else {
                currentDesc = '§b品茶小憩中 §7(端坐于席间静享安闲)';
            }
        } else if (routinePhase === 'traveling_chore') {
            currentDesc = '§e前往正门 §7(准备进行清晨洒扫)';
        } else if (routinePhase === 'choring') {
            currentDesc = '§e清晨洒扫中 §7(挥舞御币驱散神社浮尘)';
        } else if (routinePhase === 'traveling_rest') {
            currentDesc = '§d回房就寝中 §7(正前往卧室准备安歇)';
        } else if (routinePhase === 'resting') {
            currentDesc = '§d夜间就寝中 §7(在卧室休息养神)';
        } else if (routinePhase === 'strolling') {
            if (routine && routine.strollTarget) {
                currentDesc = '§a闲暇漫步 §7(正漫步巡视至 [' + Math.floor(routine.strollTarget.x) + ',' + Math.floor(routine.strollTarget.z) + '])';
            } else {
                currentDesc = '§a闲暇漫步 §7(巡视神社周围)';
            }
        } else {
            currentDesc = '§b空闲休整 §7(在神社原地歇息，随时准备应对异变)';
        }

        // 2. 预期下一个状态 (Next Expected State)
        let nextDesc = '';
        let nextClock = '';
        let ticksUntil = 0;
        let detailNote = '';

        function calcCountdown(targetTick) {
            return (targetTick - localTime + 24000) % 24000;
        }

        if (localTime < 1000) {
            ticksUntil = calcCountdown(1000);
            nextDesc = '早饭';
            nextClock = formatMealClock(1000);
            detailNote = hasFood ? '背包已有备选食物，将前往餐桌就餐' : '背包暂无食物，将前往厨房煮饭';
        } else if (localTime < 3500) {
            if (mealMarker && mealMarker.indexOf('breakfast') !== -1) {
                ticksUntil = calcCountdown(3500);
                nextDesc = '清晨洒扫';
                nextClock = formatMealClock(3500);
                detailNote = '将前往赛钱箱挥舞御币驱尘除秽';
            } else {
                nextDesc = '早饭就餐';
                nextClock = '当前正在进行';
                ticksUntil = 0;
                detailNote = hasFood ? '背包有食物，将前往餐桌就餐' : '背包无食物，将前往厨房做饭';
            }
        } else if (localTime < 5500) {
            if (routine && routine.choreDoneDay) {
                ticksUntil = calcCountdown(6000);
                nextDesc = '正午午餐';
                nextClock = formatMealClock(6000);
                detailNote = hasFood ? '背包已有备选食物，将前往餐桌就餐' : '背包暂无食物，将前往厨房做饭';
            } else {
                nextDesc = '清晨洒扫';
                nextClock = '当前正在进行';
                ticksUntil = 0;
                detailNote = '巡视打扫神社正门与赛钱箱';
            }
        } else if (localTime < 6000) {
            ticksUntil = calcCountdown(6000);
            nextDesc = '正午午餐';
            nextClock = formatMealClock(6000);
            detailNote = hasFood ? '背包已有备选食物，将前往餐桌就餐' : '背包暂无食物，将前往厨房做饭';
        } else if (localTime < 9000) {
            if (mealMarker && mealMarker.indexOf('lunch') !== -1) {
                ticksUntil = calcCountdown(11500);
                nextDesc = '傍晚晚餐';
                nextClock = formatMealClock(11500);
                detailNote = hasFood ? '背包已有备选食物，将前往餐桌就餐' : '背包暂无食物，将前往厨房做饭';
            } else {
                nextDesc = '午餐就餐';
                nextClock = '当前正在进行';
                ticksUntil = 0;
                detailNote = hasFood ? '背包有食物，将前往餐桌就餐' : '背包无食物，将前往厨房做饭';
            }
        } else if (localTime < 11500) {
            ticksUntil = calcCountdown(11500);
            nextDesc = '傍晚晚餐';
            nextClock = formatMealClock(11500);
            detailNote = hasFood ? '背包已有备选食物，将前往餐桌就餐' : '背包暂无食物，将前往厨房做饭';
        } else if (localTime < 13800) {
            if (mealMarker && mealMarker.indexOf('dinner') !== -1) {
                ticksUntil = calcCountdown(14000);
                nextDesc = '夜间就寝';
                nextClock = formatMealClock(14000);
                detailNote = '回房安歇就寝，吹灯休息';
            } else {
                nextDesc = '晚餐就餐';
                nextClock = '当前正在进行';
                ticksUntil = 0;
                detailNote = hasFood ? '背包有食物，将前往餐桌就餐' : '背包无食物，将前往厨房做饭';
            }
        } else if (localTime < 14000) {
            ticksUntil = calcCountdown(14000);
            nextDesc = '夜间就寝';
            nextClock = formatMealClock(14000);
            detailNote = '回房安歇就寝，吹灯休息';
        } else if (localTime < 22500) {
            ticksUntil = calcCountdown(22500);
            nextDesc = '清晨破晓/自然醒';
            nextClock = formatMealClock(22500);
            detailNote = '天亮破晓自然醒来，伸懒腰开始新的一天';
        } else {
            ticksUntil = calcCountdown(1000);
            nextDesc = '早饭';
            nextClock = formatMealClock(1000);
            detailNote = hasFood ? '背包已有备选食物，将前往餐桌就餐' : '背包暂无食物，将前往厨房做饭';
        }

        let timeStr = ticksUntil > 0 ? (' §7(时间 §e' + nextClock + '§7 / 约 §e' + formatMealCountdown(ticksUntil) + ' §7后)') : ' §a[进行中]';
        return {
            current: currentDesc,
            next: '§f' + nextDesc + timeStr,
            detailNote: detailNote
        };
    }

    // 状态统计显示生成器（包含作息行为、预期下个状态、可视化文本进度条）
    function buildStatusMessage(server, player, reimu) {
        let reimuUuid = entityUuidString(reimu);
        let cd = getFeedCD(reimu);
        let spirit = readSpiritStatus(reimu);
        let prog = getPlayerFeedProgress(server, player);
        let overview = getRoutineOverview(server, reimu);

        let lines = [];
        lines.push('§d§l=== 【博丽灵梦】作息与行为状态 ===');
        lines.push('§e【当前行为】 ' + overview.current);
        lines.push('§b【预期下个状态】 ' + overview.next);
        if (overview.detailNote) {
            lines.push('  §7-> ' + overview.detailNote);
        }

        if (cd < 0) {
            lines.push('§c【饱食状态】 无法读取灵梦的消化状态，请重启游戏后再试。');
        } else if (cd <= 0) {
            let bar = renderBar(0, 10, 10, '§a', '§8');
            lines.push('§a【饱食状态】 [' + bar + '§a] 空腹 (0s) - 随时可以投喂！');
        } else {
            let remainSec = Math.ceil(cd / 20);
            let bar = renderBar(cd, 1200, 10, '§6', '§8');
            lines.push('§e【饱食消化】 [' + bar + '§e] 剩余约 §6' + remainSec + ' §e秒 (正在消化中)');
        }
        lines.push('§d【灵梦灵力】 §f' + spirit.value + ' §7(最近一餐 §e' + spirit.lastMealScore
            + ' §7/最佳 §e' + spirit.bestMealScore + ' §7/累计 §e' + spirit.totalEarned + '§7)');
        if (spirit.lastMealScore > 0) {
            lines.push('§a【最近供餐】 ' + (spirit.lastCombinations.join('＋') || '普通用餐')
                + ' §7(' + (spirit.lastCategoryLabels.join('、') || '其他') + ')');
        }

        let nextMeal = nextMealInfo(reimu.level);
        if (nextMeal) {
            lines.push('§b【下一次饭点】 §e' + nextMeal.label + ' §b（时间 §e'
                + formatMealClock(nextMeal.clock) + '§b），约 §e'
                + formatMealCountdown(nextMeal.ticksUntil) + ' §b后');
        }
        if (prog) {
            let bar = renderBar(prog.completedCount, prog.totalCount, 12, '§b', '§8');
            lines.push('§b【成就进度】 [' + bar + '§b] §e' + prog.completedCount + ' §b/ §e' + prog.totalCount + ' §b种 (' + prog.percent + '%)');
            if (prog.isDone) {
                lines.push('§6  ★ 恭喜！你已达成「满足的灵梦」隐藏成就！');
            } else {
                lines.push('§7  还需收集品尝 §c' + (prog.totalCount - prog.completedCount) + ' §7种新美食');
            }
        }

        if (GiftPoolManager) {
            let pool = GiftPoolManager.getInstance().getPoolSnapshot(reimuUuid);
            let playerYhCount = 0;
            let uncompletedInPool = 0;
            let pUuid = entityUuidString(player);

            if (pool) {
                for (let rec of pool) {
                    let source = rec && sourcePlayerOf(rec);
                    let sourceUuid = canonicalPlayerUuid(source);
                    // GUI-edited records may carry sourcePlayer="ui". They
                    // still belong to the visible backpack and must be shown
                    // in the reserve count instead of disappearing from the
                    // status panel.
                    let belongsToPlayer = source === 'ui' || source === pUuid || sourceUuid === pUuid;
                    if (rec && rec.itemId && rec.itemId.startsWith('youkaishomecoming:')
                        && belongsToPlayer) {
                        playerYhCount += rec.count;
                        if (prog && prog.remaining.indexOf(rec.itemId) !== -1) {
                            uncompletedInPool += rec.count;
                        }
                    }
                }
            }
            let poolBar = renderBar(uncompletedInPool, Math.max(1, playerYhCount), 10, '§d', '§8');
            lines.push('§3【礼物储备】 [' + poolBar + '§3] 共 §e' + playerYhCount + ' §3份 (其中 §a' + uncompletedInPool + ' §3份尚未品尝)');
        }

        return lines.join('\n');
    }

    // Server-scoped listener is replaced by /reload, alongside the formatter.
    // Querying status is silent and must not trigger the NPC's normal interaction.
    ItemEvents.entityInteracted(function (event) {
        let player = event.player;
        let target = event.target;
        if (!player || !isReimuEntity(target)) return;
        if (String(event.hand) !== 'MAIN_HAND') return;
        if (!player.isShiftKeyDown() || !event.item || !event.item.isEmpty()) return;
        let level = player.level;
        if (level && (typeof level.isClientSide === 'function' ? level.isClientSide() : level.isClientSide)) return;
        try {
            player.tell(buildStatusMessage(event.server, player, target));
        } catch (error) {
            console.error('[ReimuFeed] Shift+右键状态查询失败: ' + error);
            player.tell('§c灵梦状态查询失败，请查看 KubeJS 服务端日志。');
        }
        // KubeJS cancel() throws EventExit; never put it inside the catch above.
        event.cancel();
    });

    // cchat:hold_item uses this server-script callback to hand over the
    // sourcePlayer metadata that is no longer present in the held ItemStack.
    if (typeof global !== 'undefined') {
        global.reimuFeedQuest = global.reimuFeedQuest || {};
        global.reimuFeedQuest.heldFoodCallback = queueManualHeldFood;
        global.reimuFeedQuest.isBusy = function (entityId) {
            return !!reimuFeedTasks[entityId];
        };
        console.info('[ReimuFeed] 已连接 cchat:hold_item 手持进食状态机');
    }

    // 交互方式 2：CreatureChat 互动面板自定义按钮「投喂进度」
    try {
        let KJSHelper = null;
        try { KJSHelper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e) {}

        let buttonHandler = function (json) {
            let input = JSON.parse(json || '{}');
            let npcId = input.npcId || '';
            let playerId = input.playerId || '';
            let server = getServer();
            if (!server) return '无法获取世界状态。';

            let player = findOnlinePlayer(server, playerId);
            let reimu = null;
            try {
                let uuid = UUID.fromString(npcId);
                for (let level of server.getAllLevels()) {
                    let candidate = null;
                    try { candidate = level.getEntity(uuid); } catch (e1) {}
                    if (!candidate) {
                        try { candidate = level.getEntityByUUID ? level.getEntityByUUID(uuid) : null; } catch (e2) {}
                    }
                    if (candidate) {
                        reimu = candidate;
                        break;
                    }
                }
            } catch (e) {
                console.error('[ReimuFeed] 互动按钮实体查找异常: ' + e);
            }

            if (!reimu) return '未找到对应的灵梦实体。';
            if (!player) return '未找到当前玩家。';

            return buildStatusMessage(server, player, reimu);
        };

        // 可见性条件：仅对妖归实际注册的灵梦实体显示
        let availabilityPredicate = function (stateJson) {
            try {
                let state = JSON.parse(stateJson || '{}');
                let entityTypeId = state.entityTypeId || '';
                return JSON.stringify(entityTypeId === REIMU_ENTITY_ID);
            } catch (e) {
                return 'false';
            }
        };

        if (KJSHelper && KJSHelper.registerCustomInteraction) {
            let reg = KJSHelper.registerCustomInteraction(
                'reimu:feed_status', '投喂进度',
                buttonHandler,
                availabilityPredicate,
                null,               // enabledWhenPredicate: 无门禁，随时可点
                '查看灵梦的饱腹状态、投喂成就进度和礼物储备',
                ''
            );
            console.info('[ReimuFeed] 注册互动按钮 reimu:feed_status: ' + (reg && reg.isSuccess ? reg.isSuccess() : 'unknown'));
        } else {
            console.warn('[ReimuFeed] KubeJSEventHelper 未加载，无法注册互动按钮');
        }
    } catch (e) {
        console.warn('[ReimuFeed] 注册互动按钮失败: ' + e);
    }

    if (typeof global !== 'undefined') {
        let existingHighScoreHook = global.reimuSpirit
            && typeof global.reimuSpirit.onHighScoreMeal === 'function'
            ? global.reimuSpirit.onHighScoreMeal : null;
        global.reimuSpirit = {
            getStatus: function (entity) {
                return readSpiritStatus(entity);
            },
            getValue: function (entity) {
                return readSpiritStatus(entity).value;
            },
            onHighScoreMeal: existingHighScoreHook || function (entity, summary) {
                // 剧情事件预留 hook。后续脚本可直接替换此函数，或调用 setHighScoreMealHook。
                console.info('[ReimuSpirit] 高分餐 hook 待接入 score=' + summary.score
                    + ' reimu=' + summary.reimuUuid);
            },
            setHighScoreMealHook: function (callback) {
                if (typeof callback !== 'function') return false;
                this.onHighScoreMeal = callback;
                return true;
            },
            highScoreThreshold: SPIRIT_HIGH_SCORE_THRESHOLD
        };

        global.reimuFeed = {
            getTasks: function () {
                return reimuFeedTasks;
            },
            stop: function (entity) {
                let id = entityUuidString(entity);
                let state = reimuFeedTasks[id];
                if (state && state.pending) {
                    let held = null;
                    try { held = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (ignored) {}
                    if (held && !held.isEmpty() && stackItemId(held) === state.pending.itemId) {
                        try { entity.setItemInHand(InteractionHand.MAIN_HAND, ItemStack.EMPTY); } catch (ignored2) {}
                    }
                    restoreMealItem(getServer(), id, state.pending);
                    state.pending = null;
                }
                if (state && (state.eatenCount || 0) > 0) settleSpiritMeal(entity, state, getServer(), 'stopped');
                delete reimuFeedTasks[id];
                stopAndStand(entity);
                if (entity.tags) {
                    entity.tags.remove('cchat_waiting');
                    entity.tags.remove('cchat_reimu_cooking');
                }
                return { success: true, message: '已停止进食任务' };
            },
            triggerCooking: function (entity, server) {
                if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，厨房状态机暂时停用。' };
                let id = entityUuidString(entity);
                stopAndStand(entity);
                let kitchen = readKitchenLocation(entity);
                if (!kitchen) return { success: false, message: '未找到神社厨房位置（需要米袋/锅/炉子）！' };
                let currentTick = server.tickCount;
                let window = { window: { label: '调试加餐' }, key: 'debug:' + currentTick };
                startCookingMeal(entity, server, window, kitchen, currentTick);
                return { success: true, message: '已强制触发灵梦厨房烹饪状态机！' };
            },
            triggerMeal: function (entity, server) {
                if (!isShrineMode(entity)) return { success: false, message: '灵梦正在外出冒险，神社用餐状态机暂时停用。' };
                stopAndStand(entity);
                let currentTick = server.tickCount;
                let window = { window: { label: '调试进餐' }, key: 'debug:' + currentTick };
                beginMeal(entity, server, window, currentTick);
                return { success: true, message: '已强制触发灵梦进餐状态机！' };
            },
            getStatus: function (entity, server) {
                let id = entityUuidString(entity);
                let task = reimuFeedTasks[id];
                let cd = getFeedCD(entity);
                let marker = getMealMarker(entity);
                let kitchen = readKitchenLocation(entity);
                let dining = readDiningLocation(entity);
                let spirit = readSpiritStatus(entity);
                return {
                    uuid: id,
                    feedCD: cd,
                    marker: marker,
                    task: task ? { phase: task.phase, key: task.key } : null,
                    kitchen: kitchen,
                    dining: dining,
                    spirit: spirit
                };
            },
            reset: function (entity) {
                let id = entityUuidString(entity);
                delete reimuFeedTasks[id];
                setMealMarker(entity, '');
                if (entity.tags) {
                    entity.tags.remove('cchat_waiting');
                    entity.tags.remove('cchat_reimu_cooking');
                }
                return { success: true, message: '已重置灵梦进食与烹饪任务状态！' };
            }
        };
    }
    try {
        registerMealRecoveryActions();
    } catch (e) {
        console.warn('[ReimuFeed] 注册餐次恢复动作失败: ' + e);
    }

    // 进餐/做饭期间受击打断与反击规则
    EntityEvents.hurt(event => {
        let victim = event.entity;
        if (!isReimuEntity(victim)) return;
        let id = entityUuidString(victim);
        if (!id || !reimuFeedTasks[id]) return;

        let task = reimuFeedTasks[id];
        let server = getServer();

        if (task.cooking) {
            abortCookingTraveling(victim, task, '烹饪期间受到攻击');
            mealSpeech(victim, randomChoice(MEAL_HURT_QUOTES), '愤怒', 'reimu:meal.hurt');
        } else if (task.meal) {
            abortMealToStroll(victim, task, server, '用餐期间受到攻击');
            mealSpeech(victim, randomChoice(MEAL_HURT_QUOTES), '愤怒', 'reimu:meal.hurt');
        }
    });

    // 进餐期间餐桌被拆除检测
    if (typeof BlockEvents !== "undefined" && BlockEvents.broken) {
        BlockEvents.broken(event => {
        let block = event.block;
        if (!block) return;
        let bId = String(block.id || '');
        if (bId.indexOf('table') === -1 && bId.indexOf('desk') === -1) return;

        let bx = block.x;
        let by = block.y;
        let bz = block.z;

        for (let id in reimuFeedTasks) {
            let task = reimuFeedTasks[id];
            if (!task || !task.meal) continue;
            let dining = task.targetPos;
            if (dining && Math.hypot(dining.x - bx, dining.z - bz) < 2.0 && Math.abs(dining.y - by) < 2) {
                let entity = task.entity;
                if (entity) {
                    mealSpeech(entity, randomChoice(TABLE_BROKEN_QUOTES), '吃惊', 'reimu:meal.table_broken');
                }
            }
        }
        });
    }

})();
