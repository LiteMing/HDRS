// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Feed host transactions. Phase progression is owned by action_graphs.
// Source SHA-256: 938aa1e00cb3b5f80ed34144b1c7649b111e7cd27ee7bcf392af8b4b06802e61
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
    // Server scripts are replaced on /reload; their transaction maps do not
    // survive. Return any reserved food through the old instance first.
    if (global.reimuFeed && global.reimuFeed.getTasks && global.reimuFeed.stop) {
        var previousTasks = global.reimuFeed.getTasks();
        Object.keys(previousTasks || {}).forEach(function (uuid) {
            var entity = global.cchatDirectorRuntime && global.cchatDirectorRuntime.find(uuid);
            if (entity) global.reimuFeed.stop(entity);
        });
    }
    const UUID = Java.loadClass('java.util.UUID');
    const ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    const InteractionHand = Java.loadClass('net.minecraft.world.InteractionHand');
    const UseAnim = Java.loadClass('net.minecraft.world.item.UseAnim');
    const ItemStack = Java.loadClass('net.minecraft.world.item.ItemStack');
    const Vec3 = Java.loadClass('net.minecraft.world.phys.Vec3');
    const SoundEvents = Java.loadClass('net.minecraft.sounds.SoundEvents');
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
    // Read-only native identity check; never create a chat record or scan NBT.
    function hasCchatIdentity(id) {
        try {
            var runtime = global.cchatDirectorRuntime;
            return !!id && !!runtime && typeof runtime.hasCchatIdentity === 'function'
                && runtime.hasCchatIdentity(String(id)) === true;
        } catch (ignoredIdentity) { return false; }
    }
    function isReimuEntity(entity) {
        if (!entity || !hasCchatIdentity(entityUuidString(entity))) return false;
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
    const SPIRIT_MAX = 100;
    const SELF_COOKED_SPIRIT_CAP = 20;
    const PASSIVE_SPIRIT_DRAIN_TICKS = 2400;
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
    const SPIRIT_NEXT_PASSIVE_DRAIN_KEY = 'cchat_reimu_spirit_next_passive_drain';
    const SELF_COOKED_QUOTE =
        '（啊呜啊呜……咀嚼）哈~ 自己亲手煮的白米饭就是香！果然劳动之后的饭菜最美味啦~';
    const KITCHEN_LOCATION_NAME = '博丽神社/厨房';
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

    function handTransactionApi() {
        try {
            if (typeof global !== 'undefined' && global.cchatBackpack) return global.cchatBackpack;
        } catch (e) {}
        return null;
    }

    function activeHandTransaction(entity) {
        let api = handTransactionApi();
        if (!api || typeof api.getHandTransaction !== 'function') return null;
        try { return api.getHandTransaction(entity); } catch (e) { return null; }
    }

    function rollbackFeedHandTransaction(entity, state, reason) {
        if (!state || !state.handTxId) return { success: true, skipped: true };
        let api = handTransactionApi();
        if (!api || typeof api.rollbackHandTransaction !== 'function') {
            return { success: false, reason: 'HAND_TRANSACTION_API_UNAVAILABLE' };
        }
        let result = api.rollbackHandTransaction(entity, state.handTxId, reason || 'feed_abort');
        if (result && result.success) state.handTxId = null;
        return result;
    }


    function getDynamicMealQuotes(fallbackArr, varName) {
        if (activeFeedBarks !== null && activeFeedBarks !== undefined) return activeFeedBarks;
        if (typeof global.getReimuRoutineBarks === 'function' && varName) {
            return global.getReimuRoutineBarks(varName, fallbackArr);
        }
        return fallbackArr;
    }
function randomChoice(arr) {
        return arr && arr.length ? arr[Math.floor(Math.random() * arr.length)] : '';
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

    function prepareHeldTransaction(reimu, hint, currentTick) {
        if (!reimu || !hint || !hint.itemId) return false;
        if (global.cchatReimuShrineRoutine.blocked(reimu)) return false;
        let reimuUuid = entityUuidString(reimu);
        if (!reimuUuid || reimuFeedTasks[reimuUuid]) return false;

        let hand = null;
        try { hand = reimu.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
        if (!hand || hand.isEmpty() || stackItemId(hand) !== hint.itemId) return false;

        let taskStack = oneFoodStack(hand);
        if (!taskStack) return false;
        let activeTx = activeHandTransaction(reimu);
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
            handTxId: activeTx ? activeTx.tx_id : null,
            finishTick: currentTick + FOOD_TASTE_WAIT_TICKS
        };
        delete manualFeedHints[reimuUuid];

        mealSpeech(reimu, randomChoice(getDynamicMealQuotes(MEAL_WAITING_QUOTES, 'MEAL_WAITING_QUOTES'))
            .replace('{food}', hint.displayName || hint.itemId));
        console.info('[ReimuFeed] 手持食物已登记，等待定时用餐 reimu=' + reimuUuid
            + ' item=' + hint.itemId + ' giver=' + hint.giverUuid);
        return true;
    }

    function queueManualHeldFood(reimu, stack, record) {
        if (!reimu || !isReimuEntity(reimu)) return false;
        if (global.cchatReimuShrineRoutine.blocked(reimu)) return false;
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
        if (feedRuns[reimuUuid] && global.reimuFeed) {
            // hold_item has already installed the new donor's item. Cancellation must not clear it.
            let incomingHand = reimu.getItemInHand(InteractionHand.MAIN_HAND);
            global.reimuFeed.stop(reimu);
            reimu.setItemInHand(InteractionHand.MAIN_HAND, incomingHand);
        }
        if (reimuFeedTasks[reimuUuid]) {
            let previous = reimuFeedTasks[reimuUuid];
            if (previous.pending) rollbackFeedHandTransaction(reimu, previous, 'new_manual_hold');
            previous.pending = null;
            delete reimuFeedTasks[reimuUuid];
        }

        let hint = {
            tx_id: record && record.tx_id ? record.tx_id : (activeHandTransaction(reimu) || {}).tx_id,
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
            console.info('[ReimuFeed] 手持食物已被收起，取消品尝 item=' + state.itemId);
            return;
        }

        let selected = {
            record: { snbt: state.snbt || '', sourcePlayer: state.giverUuid || '' },
            itemStack: oneFoodStack(hand),
            itemId: state.itemId,
            isYhFood: state.itemId && state.itemId.startsWith('youkaishomecoming:'),
            displayName: state.displayName || state.itemId,
            giverUuid: state.giverUuid,
            giverName: state.giverName || '背包'
        };
        if (!selected.itemStack) {
            delete reimuFeedTasks[state.reimuUuid];
            return;
        }

        if (!consumeMealItem(entity, state, server, selected, currentTick)) {
            delete reimuFeedTasks[state.reimuUuid];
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
            speech = randomChoice(getDynamicMealQuotes(EATING_QUOTES, 'EATING_QUOTES'));
        }
        mealSpeech(entity, speech
            .replace('{player}', selected.giverName)
            .replace('{food}', selected.displayName), '品尝', canonicalPlayerUuid(selected.giverUuid) ? 'TALK' : 'BARK');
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

    function broadcastReimuSpeech(reimu, message, label, force, mode) {
        if (!isReimuEntity(reimu)) return false;
        mode = mode || 'BARK';
        if (typeof global.reimuSay === 'function') {
            return global.reimuSay(reimu, message, null, { label: label || '品尝', force: !!force, mode: mode });
        }
        try {
            let entityId = entityUuidString(reimu);
            if (!entityId) return;
            if (!force && typeof global !== 'undefined') {
                if (global.isNpcBusySafe && global.isNpcBusySafe(entityId)) return;
                if (global.isNpcSpeakingSafe && global.isNpcSpeakingSafe(entityId)) return;
            }
            if (typeof global !== 'undefined' && global.publishCchatFixedSpeech) {
                return global.publishCchatFixedSpeech(reimu, message, label || '品尝', 24.0, 96.0, 'DROP_IF_BUSY', { typewriter: true, typewriterSpeedMs: 40, mode: mode });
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

    // Published stages can fall back to a namespaced schedule key. Resolve only
    // known source meal identities; preserve authored labels and manual snacks.
    function mealDisplayLabel(label, key) {
        function knownMeal(value) {
            var text = value === null || value === undefined ? '' : String(value);
            var schedule = /SCHEDULE_(BREAKFAST|LUNCH|DINNER)$/i.exec(text);
            var id = /(?:^|[:/])(BREAKFAST|LUNCH|DINNER)$/i.exec(text);
            var meal = String(schedule ? schedule[1] : id ? id[1] : '').toLowerCase();
            return meal === 'breakfast' ? '早饭' : meal === 'lunch' ? '午饭' : meal === 'dinner' ? '晚饭' : '';
        }
        var resolved = knownMeal(label);
        if (resolved) return resolved;
        var display = label === null || label === undefined ? '' : String(label).trim();
        if (!display || /SCHEDULE_[A-Z0-9_]+$/i.test(display)) return knownMeal(key) || '这顿饭';
        return display;
    }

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
        if (!MEAL_WINDOWS.length) return null;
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
            if (typeof global !== 'undefined') return global.creatureChatSeat || global.cchatSeatBridge;
        } catch (ignored) {}
        return null;
    }

    function setFeedWaiting(entity) {
        if (!entity || !entity.tags || !entity.persistentData || entity.tags.contains('cchat_waiting')) return;
        entity.tags.add('cchat_waiting');
        if (entity.persistentData) entity.persistentData.putString('cchat_waiting_owner', 'reimu_feed');
    }

    function clearFeedWaiting(entity) {
        if (!entity || !entity.persistentData ||
            String(entity.persistentData.getString('cchat_waiting_owner')) !== 'reimu_feed') return false;
        entity.tags.remove('cchat_waiting');
        entity.persistentData.remove('cchat_waiting_owner');
        return !entity.tags.contains('cchat_waiting');
    }

    function stopAndStand(entity) {
        try {
            var YsmPresentation = Java.loadClass('rip.ysm.api.entity.EntityPresentationAPI');
            if (YsmPresentation && YsmPresentation.supports && YsmPresentation.supports(entity))
                YsmPresentation.stop(entity);
        } catch (error) {}
        var helper = seatBridge();
        if (helper && typeof helper.standUp === 'function') {
            if (helper.standUp(entity) !== true || entity.isPassenger())
                throw new Error('SEAT_RELEASE_UNCONFIRMED');
        } else if (entity.isPassenger()) {
            throw new Error('SEAT_LEASE_API_UNAVAILABLE');
        }
        clearFeedWaiting(entity);
        if (entity.tags) entity.tags.remove('cchat_seating_nav');
        if (entity.navigation) entity.navigation.stop();
        return true;
    }

    function sitAtMealLocation(entity, position) {
        let helper = seatBridge();
        if (!helper) return false;
        try {
            return !!(helper.sitAtCurrent && helper.sitAtCurrent(entity, 8.0, position));
        } catch (e) {
            console.warn('[ReimuFeed] 饭桌座位脚本调用失败: ' + e);
            return false;
        }
    }

    function sitFallback(entity) {
        let helper = seatBridge();
        try {
            return !!(helper && helper.sitOnGround && helper.sitOnGround(entity));
        } catch (error) {
            console.warn('[ReimuFeed] Fallback seat was not confirmed: ' + error);
            return false;
        }
    }

    function mealSpeech(entity, text, label, mode) {
        if (text) return broadcastReimuSpeech(entity, text, label || '品尝', false, mode);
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
        let id = entityUuidString(entity);
        if (id && PublishHelper && PublishHelper.stopGoto) {
            try { PublishHelper.stopGoto(id); } catch (eStop) {}
        }
        state.navigationId = null;
        state.phase = 'eating';
        state.nextActionTick = currentTick;
        state.seated = true;
        state.seatDeadline = 0;
        state.handBlockedSinceTick = 0;
        state.phaseDeadline = 0;
        console.info('[ReimuFeed] ' + state.label + '已就座，开始进食 reimu=' + state.reimuUuid
            + ' limit=' + state.maxItems);
    }

    function useFallbackMeal(entity, state, currentTick, reason) {
        if (state.phase === 'fallback_seating') return;
        let id = entityUuidString(entity);
        if (id && PublishHelper && PublishHelper.stopGoto) {
            try { PublishHelper.stopGoto(id); } catch (eStop) {}
        }
        state.navigationId = null;
        state.fallback = true;
        state.maxItems = FALLBACK_ITEM_LIMIT;
        state.phase = 'fallback_seating';
        state.fallbackAttempts = 1;
        state.nextActionTick = currentTick + 10;
        state.seatDeadline = currentTick + MEAL_SEAT_TIMEOUT;
        state.phaseDeadline = 0;
        state.travelDeadline = 0;
        sitFallback(entity);
        mealSpeech(entity, '今天没能顺利到饭桌，就地吃一点东西吧。', '用餐');
        console.info('[ReimuFeed] ' + state.label + '改为原地用餐: ' + reason);

    }

    function finishMeal(entity, state) {
        let count = state.eatenCount || 0;
        if (count > 0) settleSpiritMeal(entity, state, getServer(), 'meal');
        if (count > 0) {
            let quote = '';
            if (state.satisfiedByCombo) {
                quote = randomChoice(getDynamicMealQuotes(MEAL_SATISFIED_COMBO_QUOTES, 'MEAL_SATISFIED_COMBO_QUOTES'));
                setActivityPerception(state.reimuUuid, '刚刚在餐桌优雅享用了一顿美味丰盛的定食组合，大满足，肚子里暖洋洋的，精神非常饱满。', 180000);
            } else if (state.isSelfCooked) {
                quote = randomChoice(getDynamicMealQuotes(FINISH_SELF_COOKED_QUOTES, 'FINISH_SELF_COOKED_QUOTES'));
                setActivityPerception(state.reimuUuid, '刚刚在厨房自己下厨煮了白米饭并吃饱了，踏实又惬意，心情很舒畅。', 180000);
            } else if (count > 1) {
                quote = randomChoice(getDynamicMealQuotes(FINISH_MEAL_MULTI_QUOTES, 'FINISH_MEAL_MULTI_QUOTES'));
                setActivityPerception(state.reimuUuid, '刚刚在餐桌连吃了 ' + count + ' 份美食，吃得饱饱的，心情很好。', 180000);
            } else {
                quote = randomChoice(getDynamicMealQuotes(FINISH_MEAL_SINGLE_QUOTES, 'FINISH_MEAL_SINGLE_QUOTES'));
                setActivityPerception(state.reimuUuid, '刚刚吃完了一份点心或主食，垫了垫肚子，心情安稳。', 180000);
            }
            mealSpeech(entity, quote.replace('{meal}', state.label || '这顿饭'), '满足');
        } else {
            setActivityPerception(state.reimuUuid, '到饭点在餐桌前坐下了，却发现没有吃的，空腹挨饿，有点委屈和抱怨。', 180000);
            mealSpeech(entity, '在桌前坐下了才发现根本没有吃的……好饿啊，只能先回去了。', '叹气');
        }
        stopAndStand(entity);
        delete reimuFeedTasks[state.reimuUuid];
        console.info('[ReimuFeed] ' + state.label + '结束 reimu=' + state.reimuUuid + ' eaten=' + count);
    }

    // 任何短状态机异常都必须释放座位/等待标签，并把灵梦交还给最基础的闲逛。
    // 这里不清空玩家后来放进主手的物品；只有仍是本脚本拿出的那份食物时才清掉，
    // 避免把外部交互的物品误删。
    // 近期活动感知沉淀器（Activity Perception Bridge）
    // 维护灵梦短期状态与活动感知，供 CChat LLM 在第一轮对话 Prompt 中自动获取
    let recentActivityPerceptions = {}; // uuid -> { text, timestamp, expiresAt }
    let activityReactionIssued = {}; // uuid -> timestamp, prevents duplicate queue submissions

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

    function setActivityPerception(npcId, summaryText, ttlMs, eventKey) {
        if (!hasCchatIdentity(npcId) || !summaryText) return;
        let now = Date.now();
        let ttl = ttlMs || 120000; // 默认 2 分钟
        recentActivityPerceptions[npcId] = {
            text: summaryText.substring(0, 256),
            timestamp: now,
            expiresAt: now + ttl,
            eventKey: eventKey || ('activity-' + now)
        };
        // Emit immediately and request one natural reaction. A later player
        // chat still refreshes the same fixture without spending another turn.
        // 引擎化规范: 感知仅作为静默上下文保留给后续玩家对话，彻底废除就餐脚本中硬编码的自由 LLM reaction
        syncActivityPerceptionFixture(npcId, false);
    }

    function syncActivityPerceptionFixture(npcId, requestReaction) {
        if (!hasCchatIdentity(npcId)) { delete recentActivityPerceptions[npcId];delete activityReactionIssued[npcId];return false; }
        // 彻底移除就餐流程中硬编码的自由 LLM 请求:
        // 感知只作为静默上下文 (Fixture) 供后续玩家主动交谈时查询，绝不在就餐行为中主动唤起大模型抢麦
        requestReaction = false;
        if (!npcId || !recentActivityPerceptions[npcId]) return false;
        let perc = recentActivityPerceptions[npcId];
        if (Date.now() > perc.expiresAt) {
            delete recentActivityPerceptions[npcId];
            return false;
        }

        // 白昼失效校验：如果事件属于夜间休息（如 rest-interrupted, sleepy-interact, rest-start），
        // 但当前世界已是白昼（tick 0~14000 或 >= 22500），强制使感知失效，防止历史残留污染白天的对话或切磋
        if (perc.eventKey && (perc.eventKey === 'rest-interrupted' || perc.eventKey === 'sleepy-interact' || perc.eventKey === 'rest-start')) {
            try {
                let srv = getServer();
                if (srv) {
                    for (let level of srv.getAllLevels()) {
                        let localTime = level.dayTime() % 24000;
                        let isNight = (localTime >= 14000 && localTime < 22500);
                        if (!isNight) {
                            delete recentActivityPerceptions[npcId];
                            delete activityReactionIssued[npcId];
                            return false;
                        }
                        break;
                    }
                }
            } catch (ignoredTime) {}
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
            summary: perc.text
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
            let errStr = reaction ? String(reaction.error ? reaction.error() : (reaction.message || '')) : '';
            if (errStr.indexOf('no online audience within hearing range') !== -1) return true;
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
            record: function (entity, summary, eventKey, ttlMs) {
                let npcId = typeof entity === 'string' ? entity : entityUuidString(entity);
                if (!hasCchatIdentity(npcId) || !summary) return false;
                setActivityPerception(npcId, summary, ttlMs || 180000, eventKey);
                return true;
            },
            sync: function (npcId) { return syncActivityPerceptionFixture(npcId, false); },
            clear: function (npcId) {
                let id = typeof npcId === 'string' ? npcId : entityUuidString(npcId);
                if (id && recentActivityPerceptions[id]) {
                    delete recentActivityPerceptions[id];
                    delete activityReactionIssued[id];
                    return true;
                }
                return false;
            }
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

    // 进餐阶段异常（抢座、拆凳子、餐桌被拆等）检测与反馈
    function checkDisturbanceDuringMeal(entity, state, server, currentTick) {
        if (!state || !state.meal || !state.seated) return false;
        // 仅在就座后的 holding 或 eating 阶段检测


        // 如果是就地用餐兜底，本身就没有椅子方块，不触发拆椅/抢座异常检测
        if (state.fallback) return false;

        let level = entity.level;
        if (!level) return false;

        // 1. 检查灵梦是否突然脱离了坐姿（!entityIsRiding）
        if (!entityIsRiding(entity)) {
            // 只有此前确实就座在具体座椅方块上时，才检测座椅是否被破坏
            let seatPos = state.seatPos;
            if (!seatPos) {
                try {
                    if (entity.persistentData && entity.persistentData.contains('cchat_seat_x')) {
                        seatPos = {
                            x: entity.persistentData.getInt('cchat_seat_x'),
                            y: entity.persistentData.getInt('cchat_seat_y'),
                            z: entity.persistentData.getInt('cchat_seat_z')
                        };
                    }
                } catch (eP) {}
            }

            if (!seatPos) {
                // 无座椅方块记录（如原地垫坐或普通起立），不触发拆椅恶作剧对白
                state.seated = false;
                return false;
            }

            let BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
            let isChairBlockPresent = false;
            try {
                let b = level.getBlock(new BlockPos(seatPos.x, seatPos.y, seatPos.z));
                let bId = b ? String(b.id || '').toLowerCase() : '';
                if (bId.includes('chair') || bId.includes('seat') || bId.includes('bench') || bId.includes('stool') || bId.includes('sofa')) {
                    isChairBlockPresent = true;
                }
            } catch (e) {}

            // 检查周围是否有玩家抢座（玩家坐在该座椅或极近距离载具上）
            let thievingPlayer = null;
            try {
                let players = level.players ? level.players : [];
                for (let p of players) {
                    if (entityIsRiding(p)) {
                        let dist = Math.hypot(p.x - (seatPos.x + 0.5), p.z - (seatPos.z + 0.5));
                        if (dist < 1.5) {
                            thievingPlayer = p;
                            break;
                        }
                    }
                }
            } catch (pErr) {}

            if (thievingPlayer) {
                let pName = (thievingPlayer.getName) ? thievingPlayer.getName().getString() : '你';
                setActivityPerception(state.reimuUuid, '刚才正在餐桌坐着吃饭，突然被玩家 ' + pName + ' 强行抢走座位挤了下来，正在生气并质问对方。', 180000);
                mealSpeech(entity, randomChoice(SEAT_STOLEN_QUOTES).replace('{player}', pName), '愤怒', 'TALK');
                state.seated = false;
                state.fallback = true;
                try {
                    if (entity.tags) setFeedWaiting(entity);
                    if (entity.navigation) entity.navigation.stop();
                } catch (e) {}
                return true;
            }

            // 只有座椅方块真的被拆除了，才触发恶作剧/拆椅文案
            if (!isChairBlockPresent) {
                setActivityPerception(state.reimuUuid, '刚才吃饭时椅子突然被拆掉，差点摔了个大跟头，正在气恼地抱怨谁搞恶作剧。', 180000);
                mealSpeech(entity, randomChoice(CHAIR_BROKEN_QUOTES), '吃惊');
                state.seated = false;
                state.fallback = true;
                try {
                    if (entity.tags) setFeedWaiting(entity);
                    if (entity.navigation) entity.navigation.stop();
                } catch (e) {}
                return true;
            }

            // 座椅方块完好且无抢座，不误判恶作剧
            state.seated = false;
            return false;
        }
        return false;
    }

    function abortMealToStroll(entity, state, server, reason) {
        if (!state) return;
        let id = entityUuidString(entity);
        if (id && PublishHelper && PublishHelper.stopGoto) {
            try { PublishHelper.stopGoto(id); } catch (eStop) {}
        }
        if (state.pending || state.handTxId) {
            rollbackFeedHandTransaction(entity, state, reason || 'feed_abort');
            state.pending = null;
        }

        if ((state.eatenCount || 0) > 0) settleSpiritMeal(entity, state, server, 'aborted');
        stopAndStand(entity);
        try {
            if (entity.tags) {
                clearFeedWaiting(entity);
                entity.tags.remove('cchat_reimu_cooking');
            }
        } catch (ignored) {}
        delete reimuFeedTasks[state.reimuUuid];

        // The shared scheduler resumes daily work after this run releases its
        // body claim. triggerStroll() calls reimuFeed.stop(), so invoking it
        // here would cancel our own run and overwrite its failure with FEED_STOP.
        try { if (entity.navigation) entity.navigation.stop(); } catch (ignoredNav) {}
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
            adjustedScore: adjustedScore,
            giverUuid: canonicalPlayerUuid(selected.giverUuid),
            sourcePlayer: (selected.record && (selected.record.sourcePlayer || selected.record.givenByPlayerUuid))
                || selected.giverUuid || '',
            selfCooked: !!(selected.record && (selected.record.sourcePlayer === '自己做的'
                || selected.record.sourcePlayer === '博丽灵梦')) || selected.giverUuid === 'reimu'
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
        value = Math.max(0, Math.min(SPIRIT_MAX, Number(value) || 0));
        try {
            if (data && isReimuEntity(entity) && (!data.contains(SPIRIT_KEY) || data.getInt(SPIRIT_KEY) !== value)) {
                data.putInt(SPIRIT_KEY, value);
            }
        } catch (ignoredClamp) {}
        return {
            value: value,
            max: SPIRIT_MAX,
            totalEarned: total,
            bestMealScore: best,
            lastMealScore: lastScore,
            recentMeals: Array.isArray(recentMeals) ? recentMeals : [],
            recentFoods: recentFoods,
            lastItems: Array.isArray(lastItems) ? lastItems : [],
            lastCategories: Array.isArray(lastCategories) ? lastCategories : [],
            lastCategoryLabels: Array.isArray(lastCategories) ? spiritCategoryLabels(lastCategories) : [],
            lastCombinations: Array.isArray(lastCombinations) ? lastCombinations : [],
            highScoreThreshold: SPIRIT_HIGH_SCORE_THRESHOLD,
            selfCookedCap: SELF_COOKED_SPIRIT_CAP
        };
    }

    function setSpirit(entity, value, reason) {
        if (!isReimuEntity(entity) || !entity.persistentData) return null;
        let before = readSpiritStatus(entity).value;
        let after = Math.max(0, Math.min(SPIRIT_MAX, Math.floor(Number(value) || 0)));
        try {
            entity.persistentData.putInt(SPIRIT_KEY, after);
            entity.persistentData.putString('cchat_reimu_spirit_last_change_reason', String(reason || 'set'));
            if (after >= 15 && entity.tags) entity.tags.remove('cchat_reimu_spirit_hungry');
        } catch (e) {
            console.warn('[ReimuSpirit] 写入灵力池失败: ' + e);
            return null;
        }
        return { success: true, before: before, after: after, changed: after - before, reason: reason || 'set' };
    }

    function addSpirit(entity, amount, reason, cap) {
        if (!isReimuEntity(entity)) return { success: false, added: 0, reason: 'CCHAT_IDENTITY_REQUIRED' };
        let status = readSpiritStatus(entity);
        let requested = Math.max(0, Math.floor(Number(amount) || 0));
        let effectiveCap = Math.max(0, Math.min(SPIRIT_MAX,
            cap === undefined || cap === null ? SPIRIT_MAX : Math.floor(Number(cap) || 0)));
        let target = Math.max(status.value, Math.min(effectiveCap, status.value + requested));
        let result = setSpirit(entity, target, reason || 'add');
        if (!result) return { success: false, before: status.value, after: status.value, added: 0, reason: reason || 'add' };
        result.added = Math.max(0, result.after - result.before);
        return result;
    }

    function consumeSpirit(entity, amount, reason) {
        if (!isReimuEntity(entity)) return { success: false, consumed: 0, reason: 'CCHAT_IDENTITY_REQUIRED' };
        let status = readSpiritStatus(entity);
        let requested = Math.max(0, Math.floor(Number(amount) || 0));
        if (requested <= 0) {
            return { success: true, before: status.value, after: status.value, consumed: 0, reason: reason || 'consume' };
        }
        if (status.value < requested) {
            return { success: false, before: status.value, after: status.value, consumed: 0,
                missing: requested - status.value, reason: reason || 'consume' };
        }
        let result = setSpirit(entity, status.value - requested, reason || 'consume');
        if (!result) return { success: false, before: status.value, after: status.value, consumed: 0, reason: reason || 'consume' };
        result.consumed = result.before - result.after;
        return result;
    }

    function spiritClock(entity, fallbackTick) {
        try {
            if (entity && entity.level && typeof entity.level.getGameTime === 'function') {
                return Number(entity.level.getGameTime());
            }
        } catch (ignored) {}
        return Number(fallbackTick) || 0;
    }

    function schedulePassiveSpiritDrain(entity, currentTick) {
        if (!isReimuEntity(entity) || !entity.persistentData) return;
        let now = spiritClock(entity, currentTick);
        try { entity.persistentData.putLong(SPIRIT_NEXT_PASSIVE_DRAIN_KEY, now + PASSIVE_SPIRIT_DRAIN_TICKS); } catch (ignored) {}
    }

    function applyPassiveSpiritDrain(entity, currentTick) {
        if (!isReimuEntity(entity) || !entity.persistentData) return null;
        if (global.cchatReimuShrineRoutine.blocked(entity)) {
            entity.persistentData.remove(SPIRIT_NEXT_PASSIVE_DRAIN_KEY);
            return null;
        }
        let now = spiritClock(entity, currentTick);
        let next = 0;
        try {
            next = entity.persistentData.contains(SPIRIT_NEXT_PASSIVE_DRAIN_KEY)
                ? Number(entity.persistentData.getLong(SPIRIT_NEXT_PASSIVE_DRAIN_KEY)) : 0;
        } catch (ignored) {}
        if (next <= 0 || next > now + PASSIVE_SPIRIT_DRAIN_TICKS * 2) {
            schedulePassiveSpiritDrain(entity, now);
            return null;
        }
        if (now < next) return null;
        let elapsedPeriods = Math.max(1, Math.floor((now - next) / PASSIVE_SPIRIT_DRAIN_TICKS) + 1);
        let available = readSpiritStatus(entity).value;
        let drained = Math.min(available, elapsedPeriods);
        let result = drained > 0 ? consumeSpirit(entity, drained, 'shrine_passive') : null;
        try {
            entity.persistentData.putLong(SPIRIT_NEXT_PASSIVE_DRAIN_KEY,
                next + elapsedPeriods * PASSIVE_SPIRIT_DRAIN_TICKS);
        } catch (ignoredWrite) {}
        return result;
    }


    function playerMeal(entity, playerId) {
        return readPersistentJson(entity, 'cchat_reimu_spirit_player_' + playerId, {totalEarned:0,bestMealScore:0});
    }

    function creditMeal(entity, playerId, score) {
        let meal = playerMeal(entity, playerId);
        meal.totalEarned += score;
        meal.bestMealScore = Math.max(meal.bestMealScore, score);
        entity.persistentData.putString('cchat_reimu_spirit_player_' + playerId, JSON.stringify(meal));
        return meal;
    }

    function mealLevel(meal) {
        if (meal.totalEarned >= 300 && meal.bestMealScore >= 75) return 3;
        if (meal.totalEarned >= 100 || meal.bestMealScore >= 45) return 2;
        if (meal.totalEarned >= 30 || meal.bestMealScore >= 15) return 1;
        return 0;
    }

    global.reimuMealLevel = function (entity, playerId) {
        return isReimuEntity(entity) ? mealLevel(playerMeal(entity, playerId)) : 0;
    };

    function checkAndPromoteFriendship(entity, player, summary) {
        if (!entity || !player || !summary) return;
        try {
            var npcId = entityUuidString(entity);
            var playerId = (player.getUuid) ? String(player.getUuid()) : String(player.uuid);
            var pName = (player.getName) ? player.getName().getString() : '你';
            var previousLevel = Number(PublishHelper.getFriendshipLevel(npcId, playerId));
            var total = summary.totalEarned, best = summary.bestMealScore;
            var targetLevel = mealLevel(summary);
            if (targetLevel > 0 && targetLevel > previousLevel) {
                PublishHelper.setFriendshipLevel(player, npcId, targetLevel);
                var actualLevel = Number(PublishHelper.getFriendshipLevel(npcId, playerId));
                if (!(actualLevel > previousLevel)) return;
                var title = '友谊提升至 ' + actualLevel + ' 级';
                var speech = '';
                if (actualLevel === 1) {
                    title = '友谊提升：相识初暖 (Lv.1)';
                    speech = '……唔，多谢款待。看来你确实不是普通的过客呢，博丽神社随时欢迎你来歇脚！';
                } else if (actualLevel === 2) {
                    title = '友谊提升：值得托付 (Lv.2)';
                    speech = '（心满意足地放下茶杯）手艺真不错嘛！有你在身边，外出巡视幻想乡好像也不会那么无聊了——如果遇到危险，就站到我身后吧！';
                } else if (actualLevel === 3) {
                    title = '友谊提升：挚友知音 (Lv.3)';
                    speech = '每次吃到你做的料理，就感觉全身充满使不完的灵力……呐，无论幻想乡发生什么异变，我们都要一起并肩战斗到最后哦！';
                }

                try {
                    var Component = Java.loadClass('net.minecraft.network.chat.Component');
                    player.sendSystemMessage(Component.literal('\u00a76\u00a7l【博丽神社羁绊】 \u00a7a' + title + '！'));
                    player.sendSystemMessage(Component.literal('\u00a77（累计投喂灵力: ' + total + '，单餐最佳: ' + best + '）'));
                } catch (eChat) {}

                if (speech) mealSpeech(entity, speech, title, 'TALK');
                setActivityPerception(npcId, '与玩家 ' + pName + ' 的羁绊提升至 ' + actualLevel + ' 级。灵梦对玩家非常感激与信任。', 300000);
                console.info('[ReimuFriendship] 友谊等级提升: player=' + pName + ' level=' + actualLevel + ' total=' + total + ' best=' + best);
            }
        } catch (ePromote) {
            console.warn('[ReimuFriendship] 友谊晋升结算异常: ' + ePromote);
        }
    }

    function settleSpiritMeal(entity, state, server, reason) {
        if (!isReimuEntity(entity) || !state || state.spiritSettled) return state ? state.spiritSummary : null;
        let items = state.mealItems || [];
        if (items.length === 0) return null;
        state.spiritSettled = true;

        let adjustedTotal = 0;
        let distinctItems = {};
        let categoryMap = {};
        let itemIds = [];
        let itemNames = [];
        let entirelySelfCooked = true;
        for (let i = 0; i < items.length; i++) {
            let item = items[i];
            adjustedTotal += Number(item.adjustedScore || 0);
            distinctItems[item.itemId] = true;
            itemIds.push(item.itemId);
            itemNames.push(item.displayName);
            if (!item.selfCooked) entirelySelfCooked = false;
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

        // 泛化抽象：优先调用通用计量引擎 CChatMeterEngine
        if (typeof global !== 'undefined' && global.CChatMeterEngine) {
            global.CChatMeterEngine.submitEventScore(entity, 'reimu_spirit', mealScore, {
                itemIds: itemIds,
                label: state.label || '加餐',
                reason: reason
            });
        }
        let oldStatus = readSpiritStatus(entity);
        let recentMeals = oldStatus.recentMeals.slice(0);
        recentMeals.unshift(mealScore);
        if (recentMeals.length > SPIRIT_RECENT_MEAL_LIMIT) recentMeals.length = SPIRIT_RECENT_MEAL_LIMIT;
        let spiritGain = addSpirit(entity, mealScore,
            entirelySelfCooked ? 'self_cooked_meal' : 'player_supplied_meal',
            entirelySelfCooked ? SELF_COOKED_SPIRIT_CAP : SPIRIT_MAX);
        let currentSpirit = spiritGain.after;

        let recentFoods = oldStatus.recentFoods.slice(0);
        for (let f = items.length - 1; f >= 0; f--) recentFoods.unshift(items[f].itemId);
        if (recentFoods.length > SPIRIT_RECENT_FOOD_LIMIT) recentFoods.length = SPIRIT_RECENT_FOOD_LIMIT;

        // Recompute bonuses using only dishes supplied by the same identified giver.
        let portions = {};
        items.forEach(function (item) {
            let giver = item.giverUuid || canonicalPlayerUuid(item.sourcePlayer);
            if (!giver || item.selfCooked) return;
            if (!portions[giver]) portions[giver] = {base:0, dishes:{}, categories:{}};
            let part = portions[giver];
            part.base += Number(item.adjustedScore || 0);
            part.dishes[item.itemId] = true;
            (item.comboCategories || []).forEach(function (category) { part.categories[category] = true; });
        });
        let credits = {};
        Object.keys(portions).forEach(function (giver) {
            let part = portions[giver];
            let score = Math.max(1, Math.round(part.base + (Object.keys(part.dishes).length - 1) * 4
                + mealCombination(part.categories).bonus));
            credits[giver] = creditMeal(entity, giver, score);
        });
        try {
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
            spiritAdded: spiritGain.added || 0,
            spirit: currentSpirit,
            spiritMax: SPIRIT_MAX,
            entirelySelfCooked: entirelySelfCooked,
            playerCredits: credits,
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
        Object.keys(credits).forEach(function (giver) {
            let player = findOnlinePlayer(server || getServer(), giver);
            if (player) checkAndPromoteFriendship(entity, player, credits[giver]);
        });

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

    function directFeederName(id,playerId) {
        let seen = !global.cchatPmxTouchPolicy || global.cchatPmxTouchPolicy(id,playerId).identifyPlayer;
        let actor = seen && PublishHelper.beginPlayerObservation(id,playerId);
        return actor ? String(actor.recognizedName() || '') : '';
    }

    function settleDirectFeedMeal(entity, player, stack, props, currentTick, observedName) {
        if (!isReimuEntity(entity) || !player || !stack || stack.isEmpty()) return null;
        let id = entityUuidString(entity);
        let itemId = stackItemId(stack);
        let profile = describeFood(stack, entity);
        let repeatFactor = recentRepeatFactor(entity, itemId);
        let baseScore = Math.max(1, Math.round(foodBaseScore(profile)));
        let score = Math.max(1, Math.round(baseScore * repeatFactor));
        let groups = profile.comboCategories || [];
        let itemNames = [(stack.getHoverName ? stack.getHoverName().getString() : itemId)];

        let oldStatus = readSpiritStatus(entity);
        let spiritGain = addSpirit(entity, score, 'player_hand_feed', SPIRIT_MAX);
        let currentSpirit = spiritGain.after;

        let recentMeals = oldStatus.recentMeals.slice(0);
        recentMeals.unshift(score);
        if (recentMeals.length > SPIRIT_RECENT_MEAL_LIMIT) recentMeals.length = SPIRIT_RECENT_MEAL_LIMIT;

        let recentFoods = oldStatus.recentFoods.slice(0);
        recentFoods.unshift(itemId);
        if (recentFoods.length > SPIRIT_RECENT_FOOD_LIMIT) recentFoods.length = SPIRIT_RECENT_FOOD_LIMIT;

        let playerId = entityUuidString(player);
        let name = observedName === undefined ? directFeederName(id,playerId) : observedName;
        let credit = name ? creditMeal(entity, playerId, score) : {totalEarned:0,bestMealScore:0};
        try {
            entity.persistentData.putInt(SPIRIT_LAST_SCORE_KEY, score);
            writePersistentJson(entity, SPIRIT_RECENT_FOODS_KEY, recentFoods);
            writePersistentJson(entity, SPIRIT_RECENT_MEALS_KEY, recentMeals);
            writePersistentJson(entity, 'cchat_reimu_spirit_last_categories', groups);
            writePersistentJson(entity, 'cchat_reimu_spirit_last_combinations', ['投喂加餐']);
        } catch (ignoredPersist) {}

        let summary = {
            reimuUuid: id,
            label: '玩家投喂',
            reason: 'player_hand_feed',
            score: score,
            spiritAdded: spiritGain.added || 0,
            spirit: currentSpirit,
            spiritMax: SPIRIT_MAX,
            entirelySelfCooked: false,
            totalEarned: credit.totalEarned,
            bestMealScore: credit.bestMealScore,
            highScore: score >= SPIRIT_HIGH_SCORE_THRESHOLD,
            threshold: SPIRIT_HIGH_SCORE_THRESHOLD,
            itemIds: [itemId],
            itemNames: itemNames,
            categories: groups,
            categoryLabels: spiritCategoryLabels(groups),
            distinctItems: 1,
            diversityBonus: 0,
            combinationBonus: 0,
            combinations: ['投喂加餐']
        };

        if (summary.highScore) {
            try {
                if (typeof global !== 'undefined' && global.reimuSpirit
                    && typeof global.reimuSpirit.onHighScoreMeal === 'function') {
                    global.reimuSpirit.onHighScoreMeal(entity, summary, getServer());
                }
            } catch (hookError) {
                console.warn('[ReimuSpirit] 投喂高分餐 hook 执行失败: ' + hookError);
            }
        }

        let playerName = name ? String(name) : '来源不明的食物';
        let foodDisplayName = itemNames[0];
        let quote = (score >= 15)
            ? '（开心地接过大口吃下）呼~ 味道真棒！多谢款待啦，' + playerName + '！感觉灵力恢复了不少呢~'
            : '（啊呜一口咽下）嗯，普通的【' + foodDisplayName + '】填饱肚子刚刚好，多谢款待啦！';
        mealSpeech(entity, quote, '多谢款待~', 'TALK');
        setActivityPerception(id, '刚才 ' + playerName + ' 直接投喂了【' + foodDisplayName + '】，灵梦开心地吃下了。', 120000);
        console.info('[ReimuSpirit] 玩家投喂结算: player=' + playerName + ' food=' + itemId + ' score=' + score + ' spirit=' + currentSpirit);
        if (name) checkAndPromoteFriendship(entity, player, summary);
        return summary;
    }

    function startNextMealItem(entity, state, server, currentTick, selected) {
        let held = null;
        try { held = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}

        // A hand lease already owns the current item. Reuse it across the
        // waiting/eating stages instead of taking a second snapshot.
        if (held && !held.isEmpty()) {
            if (!state.backpackOnly && held.isEdible() && !isFleshFood(held)) {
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
                let activeTx = activeHandTransaction(entity);
                if (activeTx) state.handTxId = activeTx.tx_id;
                state.pending = handCandidate;
                state.phase = 'holding';
                state.finishTick = currentTick + FOOD_TASTE_WAIT_TICKS;
                state.nextActionTick = state.finishTick;
                mealSpeech(entity, randomChoice(getDynamicMealQuotes(MEAL_WAITING_QUOTES, 'MEAL_WAITING_QUOTES')).replace('{food}', hDisplayName));
                console.info('[ReimuFeed] ' + state.label + '优先品尝手上现有食物 reimu=' + state.reimuUuid
                    + ' item=' + hItemId + ' finishTick=' + state.finishTick);
                return true;
            }
        }

        selected = selected || selectBestFoodFromPool(state.reimuUuid, entity, server, state);
        if (!selected) return false;

        state.handBlockedSinceTick = 0;
        state.phaseDeadline = 0;

        let heldStack = oneFoodStack(selected.itemStack);
        if (!heldStack) {
            if (!state.handBlockedSinceTick) state.handBlockedSinceTick = currentTick;
            state.phaseDeadline = state.handBlockedSinceTick + MEAL_HAND_WAIT_TIMEOUT;
            state.nextActionTick = currentTick + 20;
            return false;
        }

        let api = handTransactionApi();
        let txResult = api && typeof api.beginHandTransaction === 'function'
            ? api.beginHandTransaction(entity, 'feed:' + state.reimuUuid, {
                poolIndex: selected.slotIndex,
                sourceRecord: selected.record,
                stackToHold: heldStack,
                count: 1,
                sourcePlayer: selected.giverUuid || 'ui'
            })
            : { success: false, reason: 'HAND_TRANSACTION_API_UNAVAILABLE' };
        if (!txResult || !txResult.success) {
            if (!state.handBlockedSinceTick) state.handBlockedSinceTick = currentTick;
            state.phaseDeadline = state.handBlockedSinceTick + MEAL_HAND_WAIT_TIMEOUT;
            state.nextActionTick = currentTick + 20;
            console.warn('[ReimuFeed] 主手事务启动失败 item=' + selected.itemId + ': ' + (txResult && txResult.reason));
            return false;
        }

        state.handTxId = txResult.tx_id;
        state.pending = selected;
        state.pending.itemStack = heldStack;
        state.pending.tx_id = txResult.tx_id;
        state.phase = 'holding';
        state.finishTick = currentTick + FOOD_TASTE_WAIT_TICKS;
        state.nextActionTick = state.finishTick;
        mealSpeech(entity, randomChoice(getDynamicMealQuotes(MEAL_WAITING_QUOTES, 'MEAL_WAITING_QUOTES'))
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
            if (state.handTxId) rollbackFeedHandTransaction(entity, state, 'hand_item_changed');
            return false;
        }

        try {
            let sound = stack.getUseAnimation() === UseAnim.DRINK
                ? stack.getDrinkingSound() : stack.getEatingSound();
            entity.playSound(sound, 1.0, 1.0);
        } catch (ignored) {}

        let api = handTransactionApi();
        let commit = state.handTxId && api && typeof api.commitHandTransaction === 'function'
            ? api.commitHandTransaction(entity, state.handTxId, 1)
            : { success: false, reason: 'HAND_TRANSACTION_API_UNAVAILABLE' };
        if (!commit || !commit.success) {
            console.warn('[ReimuFeed] 主手事务结算失败 item=' + selected.itemId + ' reason=' + (commit && commit.reason));
            if (state.handTxId) rollbackFeedHandTransaction(entity, state, 'commit_failed');
            return false;
        }
        if (commit.remaining === 0) state.handTxId = null;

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
            if (String(api.getLocationDimension(id, KITCHEN_LOCATION_NAME)) !== levelDimensionId(entity.level)) return null;
            let position = api.getLocation(id, KITCHEN_LOCATION_NAME);
            if (!position || position.length < 3) return null;
            let center = { x: Number(position[0]), y: Number(position[1]), z: Number(position[2]) };
            let distSq = Math.pow(Number(entity.x) - center.x, 2) + Math.pow(Number(entity.z) - center.z, 2);
            if (distSq > 36 * 36) return null;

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
            if (!pot || !entity.level) return null;
            let BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
            let block = entity.level.getBlock(new BlockPos(Math.floor(pot.x), Math.floor(pot.y), Math.floor(pot.z)));
            if (!block || String(block.id || '') !== 'farmersdelight:cooking_pot') return null;
            return {
                x: center.x,
                y: center.y,
                z: center.z,
                potPos: pot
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
        return requestFlow(entity, 'reimu_cooking', { window: window, kitchen: kitchen });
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
                    let px = p.getX ? (p.getX() * 1.0) : (parseFloat(p.x) || 0.0);
                    let py = p.getY ? (p.getY() * 1.0) : (parseFloat(p.y) || 0.0);
                    let pz = p.getZ ? (p.getZ() * 1.0) : (parseFloat(p.z) || 0.0);
                    let ex = entity.getX ? (entity.getX() * 1.0) : (parseFloat(entity.x) || 0.0);
                    let ey = entity.getY ? (entity.getY() * 1.0) : (parseFloat(entity.y) || 0.0);
                    let ez = entity.getZ ? (entity.getZ() * 1.0) : (parseFloat(entity.z) || 0.0);
                    let dx = px - ex;
                    let dy = py - ey;
                    let dz = pz - ez;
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
                            let px = p.getX ? (p.getX() * 1.0) : (parseFloat(p.x) || 0.0);
                            let py = p.getY ? (p.getY() * 1.0) : (parseFloat(p.y) || 0.0);
                            let pz = p.getZ ? (p.getZ() * 1.0) : (parseFloat(p.z) || 0.0);
                            let ex = entity.getX ? (entity.getX() * 1.0) : (parseFloat(entity.x) || 0.0);
                            let ey = entity.getY ? (entity.getY() * 1.0) : (parseFloat(entity.y) || 0.0);
                            let ez = entity.getZ ? (entity.getZ() * 1.0) : (parseFloat(entity.z) || 0.0);
                            let dx = px - ex;
                            let dy = py - ey;
                            let dz = pz - ez;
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
                clearFeedWaiting(entity);
                entity.tags.remove('cchat_reimu_cooking');
            }
        } catch (e) {}

        let nearestPlayer = findNearestPlayer(entity.level, entity, 8.0);
        if (nearestPlayer) {
            try {
                let fdx = Number(nearestPlayer.x) - Number(entity.x);
                let fdz = Number(nearestPlayer.z) - Number(entity.z);
                let targetYaw = Math.atan2(-fdx, fdz) * (180 / Math.PI);
                entity.setYRot(targetYaw);
                entity.setYHeadRot(targetYaw);
            } catch (e) {}

            let pName = (nearestPlayer.getName) ? nearestPlayer.getName().getString() : '你';
            let quote = randomChoice(STOLEN_ACCUSATION_QUOTES).replace('{player}', pName);
            mealSpeech(entity, quote, '质问', 'TALK');

            try {
                if (SoundEvents && SoundEvents.VILLAGER_NO) {
                    entity.playSound(SoundEvents.VILLAGER_NO, 1.0, 1.0);
                }
            } catch (e) {}
            console.warn('[ReimuFeed] 灵梦做饭材料丢失，迁怒附近玩家: ' + pName);
        } else {
            let quote = randomChoice(KITCHEN_BROKEN_QUOTES);
            mealSpeech(entity, quote, '懊恼');

            try {
                if (SoundEvents && SoundEvents.VILLAGER_NO) {
                    entity.playSound(SoundEvents.VILLAGER_NO, 0.8, 0.8);
                }
            } catch (e) {}
            console.warn('[ReimuFeed] 灵梦做饭结构/材料受损，无附近玩家，进入懊恼状态');
        }

        delete reimuFeedTasks[id];
    }


    function arriveAtCookingPot(entity, state, currentTick) {
        if (!entity || !state) return;
        // A receipt is not permission to interact remotely or from another floor.
        if (cookingDistanceSquared(entity, state) > 7) return false;
        let pot = state.potPos;
        try {
            if (entity.navigation) entity.navigation.stop();
            if (entity.tags) setFeedWaiting(entity);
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

        if (!setupCookingPot(entity.level, pot)) return false;
        state.potSetupDone = true;

        setActivityPerception(state.reimuUuid, "刚刚前往厨房系上围裙、生火下锅煮饭。", 120000, "cooking-start-" + state.reimuUuid + "-" + currentTick);
        mealSpeech(entity, randomChoice(getDynamicMealQuotes(['系上围裙，下锅加水，开始生火做饭！'], 'COOKING_START_BARKS')), '高兴');
        try {
            if (SoundEvents && SoundEvents.FLINTANDSTEEL_USE) {
                entity.playSound(SoundEvents.FLINTANDSTEEL_USE, 0.8, 1.0);
            }
        } catch (e) {}
    }

    function abortCookingTraveling(entity, state, reason) {
        if (!state) return;
        let id = state.reimuUuid;
        if (id && PublishHelper && PublishHelper.stopGoto) {
            try { PublishHelper.stopGoto(id); } catch (eStop) {}
        }
        console.warn('[ReimuFeed] 无法到达厨房锅炉: ' + reason + '，放弃做饭');
        try {
            if (entity && entity.tags) {
                entity.tags.remove('cchat_reimu_cooking');
                clearFeedWaiting(entity);
            }
            if (entity && entity.navigation) entity.navigation.stop();
        } catch (e) {}
        delete reimuFeedTasks[id];
        mealSpeech(entity, '厨房那边怎么过不去啊……算了，晚点再做吧。', '叹气');
    }



    function finishCookingTask(entity, state, server, harvested, currentTick) {
        let id = state.reimuUuid;
        try {
            if (entity.tags) {
                clearFeedWaiting(entity);
                entity.tags.remove('cchat_reimu_cooking');
            }
        } catch (e) {}

        let count = harvested ? harvested.getCount() : 1;
        let itemId = harvested ? stackItemId(harvested) : 'farmersdelight:cooked_rice';
        let displayName = (harvested && harvested.getHoverName) ? harvested.getHoverName().getString() : '米饭';

        if (!GiftPoolManager || !server) return false;
        if (GiftPoolManager && server) {
            try {
                let mgr = GiftPoolManager.getInstance();
                let ok = mgr.addGiftRaw(id, itemId, count, '', '自己做的');
                if (!ok) return false;
                mgr.save(server);
                let pool = mgr.getOrCreatePool(id);
                console.info('[ReimuFeed] 烹饪完成收获: ' + itemId + ' x' + count + '，已入包(ok=' + ok + ', 背包总量=' + (pool ? pool.size() : 0) + ')');
            } catch (e) {
                console.error('[ReimuFeed] 存入背包失败: ' + e);
                return false;
            }
        }

        mealSpeech(entity, randomChoice(getDynamicMealQuotes(['好香啊，出锅啦~ 热腾腾的{food}！'], 'COOKING_FINISH_BARKS')).replace('{food}', displayName), '高兴');
        setActivityPerception(state.reimuUuid, "刚刚自己下厨煮好了一锅香喷喷的" + displayName + "出锅了，正准备盛饭去吃。", 120000, "cooking-finish-" + state.reimuUuid + "-" + currentTick);
        try {
            if (SoundEvents && SoundEvents.ITEM_PICKUP) {
                entity.playSound(SoundEvents.ITEM_PICKUP, 0.8, 1.0);
            }
        } catch (e) {}

        let savedWindow = state.window;
        delete reimuFeedTasks[id];

        // 烹饪完成，物品已入包，无缝转入进餐状态机，去餐桌就餐！
        feedRequests[id] = { window: savedWindow, fromCooking: true, backpackOnly: false };
        return true;
    }

    function beginMeal(entity, server, window, currentTick, fromCooking, backpackOnly) {
        return requestFlow(entity, 'reimu_meal', { window: window, fromCooking: !!fromCooking, backpackOnly: !!backpackOnly });
    }





    // 定时扫描服务端 Tick。只在每秒边界推进状态，避免每 tick 触发礼物池和导航读取。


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
        let meals = playerMeal(reimu,entityUuidString(player));
        let prog = getPlayerFeedProgress(server, player);
        let blocked = global.cchatReimuShrineRoutine.blocked(reimu);

        let lines = [];
        lines.push('§d§l=== 【博丽灵梦】作息与行为状态 ===');
        if (blocked) {
            lines.push('§7【神社日常】 ' + blocked.message);
        } else {
            let overview = getRoutineOverview(server, reimu);
            lines.push('§e【当前行为】 ' + overview.current);
            lines.push('§b【预期下个状态】 ' + overview.next);
            if (overview.detailNote) lines.push('  §7-> ' + overview.detailNote);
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
        lines.push('§d【灵梦灵力】 §f' + spirit.value + ' / ' + spirit.max + ' §7(最近一餐 §e' + spirit.lastMealScore
            + ' §7/你的最佳 §e' + meals.bestMealScore + ' §7/你的累计 §e' + meals.totalEarned + '§7)');
        if (spirit.lastMealScore > 0) {
            lines.push('§a【最近供餐】 ' + (spirit.lastCombinations.join('＋') || '普通用餐')
                + ' §7(' + (spirit.lastCategoryLabels.join('、') || '其他') + ')');
        }

        let nextMeal = !blocked && nextMealInfo(reimu.level);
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

        let level = player.level;
        if (level && (typeof level.isClientSide === 'function' ? level.isClientSide() : level.isClientSide)) return;

        // 分支 1：潜行空手右键 -> 状态面板查询
        if (player.isShiftKeyDown() && event.item && event.item.isEmpty()) {
            try {
                global.cchatDiag.sendPanel(player, null, '灵梦状态信息',
                    buildStatusMessage(event.server, player, target).split('\n'),
                    entityUuidString(target), 'feed');
            } catch (error) {
                console.error('[ReimuFeed] Shift+右键状态查询失败: ' + error);
                player.tell('§c灵梦状态查询失败，请查看 KubeJS 服务端日志。');
            }
            // KubeJS cancel() throws EventExit; never put it inside the catch above.
            event.cancel();
        }

        // 分支 2：非潜行手持食物右键投喂博丽灵梦 -> 监听原版/YH消费闭环并补充 SP
        if (!player.isShiftKeyDown() && event.item && !event.item.isEmpty()) {
            let item = event.item;
            if (typeof item.isEdible === 'function' && item.isEdible() && !isFleshFood(item)) {
                let oldCd = getFeedCD(target);
                if (oldCd === 0) {
                    let fedItem = item.copy();
                    let countBefore = item.getCount();
                    let npcId = entityUuidString(target), playerId = entityUuidString(player);
                    let name = directFeederName(npcId,playerId);
                    let receipt = String(UUID.randomUUID());
                    let server = event.server;
                    if (server && typeof server.scheduleInTicks === 'function') {
                        server.scheduleInTicks(1, function () {
                            try {
                                let newCd = getFeedCD(target);
                                if (newCd > oldCd && item.getCount() === countBefore - 1 && isReimuEntity(target)) {
                                    let curTick = (typeof server.getTickCount === 'function') ? server.getTickCount() : 0;
                                    settleDirectFeedMeal(target, player, fedItem, null, curTick, name);
                                    if (global.restRelationship) global.restRelationship.settle({npc:npcId,player:playerId,
                                        recognizedName:name,receipt:receipt,outcome:'FEED_COMPLETED',consumed:true,
                                        item:stackItemId(fedItem),gameTick:Number(target.level.getTime())});
                                }
                            } catch (eFeed) {
                                console.warn('[ReimuFeed] 右键投喂结算延迟检查异常: ' + eFeed);
                            }
                        });
                    }
                }
            }
        }
    });

    // cchat:hold_item uses this server-script callback to hand over the
    // sourcePlayer metadata that is no longer present in the held ItemStack.
    if (typeof global !== 'undefined') {
        global.reimuFeedQuest = global.reimuFeedQuest || {};
        global.reimuFeedQuest.heldFoodCallback = queueManualHeldFood;
        global.reimuFeedQuest.statusLines = function (server, player, reimu) {
            return buildStatusMessage(server, player, reimu).split('\n');
        };
        global.reimuFeedQuest.isBusy = function (entityId) {
            return !!reimuFeedTasks[entityId];
        };
        global.reimuFeedQuest.busyInfo = function (entityId) {
            var state = reimuFeedTasks[String(entityId)], runId = typeof feedRuns !== 'undefined' && feedRuns ? feedRuns[String(entityId)] : null;
            return state || runId ? { source: 'feed_engine', run_id: runId || null, phase: state && state.phase || null,
                label: state && state.label || null, key: state && state.key || state && state.window && state.window.key || null } : null;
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
            if (typeof KJSHelper.registerCustomStatusProvider === 'function') {
                let statusReg = KJSHelper.registerCustomStatusProvider(function (inputJson) {
                    try {
                        let data = JSON.parse(inputJson || '{}');
                        let npcId = data.npcId || '';
                        if (!npcId) return '[]';
                        let server = getServer();
                        if (!server) return '[]';

                        let uuid = UUID.fromString(npcId);
                        let entity = null;
                        for (let level of server.getAllLevels()) {
                            let candidate = null;
                            try { candidate = level.getEntity(uuid); } catch (e1) {}
                            if (!candidate) {
                                try { candidate = level.getEntityByUUID ? level.getEntityByUUID(uuid) : null; } catch (e2) {}
                            }
                            if (candidate) {
                                entity = candidate;
                                break;
                            }
                        }

                        if (!entity || !isReimuEntity(entity)) return '[]';

                        let sp = readSpiritStatus(entity);
                        let cd = getFeedCD(entity);
                        let lines = [];
                        let spVal = sp.value;
                        let spColor = spVal >= 80 ? '§a' : (spVal >= 30 ? '§e' : '§c');
                        lines.push('§d当前灵力: ' + spColor + spVal + '§7/' + SPIRIT_MAX);

                        if (cd > 0) {
                            let sec = Math.ceil(cd / 20);
                            lines.push('§6进食冷却: §e' + sec + '秒');
                        } else {
                            lines.push('§a进食状态: §f可进食');
                        }

                        let player = findOnlinePlayer(server, data.playerId);
                        let pData = player ? player.persistentData : null;
                        if (pData) {
                            let s1_1 = pData.getBoolean('cchat_danmaku_s1_stage1');
                            let s2_1 = pData.getBoolean('cchat_danmaku_s2_stage1');
                            let s3_1 = pData.getBoolean('cchat_danmaku_s3_stage1');
                            let stars1 = (s1_1 ? 1 : 0) + (s2_1 ? 1 : 0) + (s3_1 ? 1 : 0);
                            let starStr1 = (s1_1 ? '§e★' : '§7☆') + (s2_1 ? '§e★' : '§7☆') + (s3_1 ? '§e★' : '§7☆');
                            lines.push('§b早苗特训: ' + starStr1 + ' §7(' + stars1 + '/3)');

                            let s1_2 = pData.getBoolean('cchat_danmaku_s1_stage2');
                            let s2_2 = pData.getBoolean('cchat_danmaku_s2_stage2');
                            let s3_2 = pData.getBoolean('cchat_danmaku_s3_stage2');
                            let stars2 = (s1_2 ? 1 : 0) + (s2_2 ? 1 : 0) + (s3_2 ? 1 : 0);
                            let starStr2 = (s1_2 ? '§e★' : '§7☆') + (s2_2 ? '§e★' : '§7☆') + (s3_2 ? '§e★' : '§7☆');
                            if (stars2 > 0 || pData.contains('cchat_danmaku_stars_stage2')) {
                                lines.push('§d魔理沙特训: ' + starStr2 + ' §7(' + stars2 + '/3)');
                            }
                        }
                        return JSON.stringify(lines);
                    } catch (eStatus) {
                        return '[]';
                    }
                });
                console.info('[ReimuFeed] 注册互动面板灵力与进食状态提供器: ' + (statusReg && statusReg.isSuccess ? statusReg.isSuccess() : 'ok'));
            }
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
            setValue: function (entity, value, reason) {
                return setSpirit(entity, value, reason);
            },
            add: function (entity, amount, reason, cap) {
                return addSpirit(entity, amount, reason, cap);
            },
            consume: function (entity, amount, reason) {
                return consumeSpirit(entity, amount, reason);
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
            highScoreThreshold: SPIRIT_HIGH_SCORE_THRESHOLD,
            max: SPIRIT_MAX,
            selfCookedCap: SELF_COOKED_SPIRIT_CAP
        };

        let feedQuestApi = global.reimuFeedQuest || {};
        feedQuestApi.getSpirit = function (entity) { return readSpiritStatus(entity).value; };
        feedQuestApi.getSpiritStatus = function (entity) { return readSpiritStatus(entity); };
        feedQuestApi.setSpirit = function (entity, value, reason) { return setSpirit(entity, value, reason); };
        feedQuestApi.addSpirit = function (entity, amount, reason, cap) { return addSpirit(entity, amount, reason, cap); };
        feedQuestApi.consumeSpirit = function (entity, amount, reason) { return consumeSpirit(entity, amount, reason); };
        feedQuestApi.settleDirectFeed = function (entity, player, stack, props, currentTick) {
            return settleDirectFeedMeal(entity, player, stack, props, currentTick);
        };
        feedQuestApi.applyPassiveDrain = function (entity, currentTick) { return applyPassiveSpiritDrain(entity, currentTick); };
        global.reimuFeedQuest = feedQuestApi;

        global.reimuFeed = {
            getTasks: function () {
                return reimuFeedTasks;
            },
            releaseWaiting: clearFeedWaiting,
            stop: function (entity) {
                let id = entityUuidString(entity);
                let state = reimuFeedTasks[id];
                if (!state && !isReimuEntity(entity)) return { success: true, message: '无进食任务需要清理' };
                if (state && (state.pending || state.handTxId)) {
                    rollbackFeedHandTransaction(entity, state, 'feed_stop');
                    state.pending = null;
                }
                if (state && (state.eatenCount || 0) > 0) settleSpiritMeal(entity, state, getServer(), 'stopped');
                delete reimuFeedTasks[id];
                stopAndStand(entity);
                if (entity.tags) {
                    clearFeedWaiting(entity);
                    entity.tags.remove('cchat_reimu_cooking');
                }
                return { success: true, message: '已停止进食任务' };
            },
            triggerCooking: function (entity, server) {
                var blocked = global.cchatReimuShrineRoutine.blocked(entity);
                if (blocked) return blocked;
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
                var blocked = global.cchatReimuShrineRoutine.blocked(entity);
                if (blocked) return blocked;
                let id = entityUuidString(entity);
                if (reimuFeedTasks[id]) return { success: false, message: '已有进食或烹饪任务，请等待当前任务结束后再触发背包用餐。' };
                if (!selectBestFoodFromPool(id, entity, server)) {
                    return { success: false, message: '背包没有可食用的食物（腐肉类不食用），未启动用餐。' };
                }
                stopAndStand(entity);
                let currentTick = server.tickCount;
                // Count this meal toward the current meal window so the next
                // idle tick does not immediately start an automatic cook cycle.
                let scheduled = currentMealWindow(entity.level);
                let window = { window: { label: '背包用餐' }, key: scheduled ? scheduled.key : 'debug:' + currentTick };
                beginMeal(entity, server, window, currentTick, false, true);
                return reimuFeedTasks[id]
                    ? { success: true, message: '已开始背包用餐：只吃现有食物，不前往厨房补做饭。' }
                    : { success: false, message: '背包用餐未启动，请检查状态。' };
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
                    spirit: spirit,
                    engine_bound: !!requestAdapter,
                    run_id: feedRuns[id] || null
                };
            },
            reset: function (entity) {
                let id = entityUuidString(entity);
                delete reimuFeedTasks[id];
                setMealMarker(entity, '');
                if (entity.tags) {
                    clearFeedWaiting(entity);
                    entity.tags.remove('cchat_reimu_cooking');
                }
                return { success: true, message: '已重置灵梦进食与烹饪任务状态！' };
            }
        };
    }
    // 进餐/做饭期间受击打断与反击规则


    // No tick phase dispatcher: these maps contain transaction data and observed receipts only.
    var feedRequests = {}, feedRuns = {}, requestAdapter = null, activeFeedBarks = null;
    function requestFlow(entity, flow, payload) {
        var id = entityUuidString(entity);
        if (!id) return { success: false, reason: 'ACTOR_UNAVAILABLE', message: '进食目标实体不可用' };
        if (!isReimuEntity(entity)) return { success: false, reason: 'CCHAT_IDENTITY_REQUIRED' };
        var blocked = global.cchatReimuShrineRoutine.blocked(entity);
        if (blocked) return blocked;
        if (!requestAdapter) return { success: false, reason: 'FEED_ENGINE_UNBOUND', message: '进食引擎未绑定，请检查调度器加载结果' };
        if (feedRuns[id]) return { success: false, message: '已有进食或烹饪运行' };
        feedRequests[id] = payload || {};
        var accepted;
        try { accepted = requestAdapter.start(entity, flow, feedRequests[id]); }
        catch (e) { delete feedRequests[id]; return { success: false, message: String(e) }; }
        if (!accepted || accepted.success !== true || !accepted.run_id) {
            delete feedRequests[id];
            return Object.assign({}, accepted || {}, { success: false, message: accepted && (accepted.message || accepted.reason) || '调度器没有受理请求' });
        }
        feedRuns[id] = accepted.run_id;
        return Object.assign({}, accepted, { message: accepted.message || '已受理进食运行：' + accepted.run_id });
    }
    function beginFeedPreparation(entity, hint, currentTick) {
        return requestFlow(entity, 'reimu_held_feed', { hint: hint }).success === true;
    }
    function mealRequest(entity) {
        var id = entityUuidString(entity), request = feedRequests[id] || {};
        if (!request.window) {
            request.window = currentMealWindow(entity.level);
            if (!request.window) request.window = { window: { label: '加餐' }, key: 'manual:' + getServer().getTickCount() };
        }
        if (request.window.window) request.window.window.label = mealDisplayLabel(request.window.window.label, request.window.key);
        feedRequests[id] = request;
        return request;
    }
    function initializeMeal(entity, currentTick) {
        var id = entityUuidString(entity), request = mealRequest(entity), window = request.window;
        reimuFeedTasks[id] = {
            meal: true, reimuUuid: id, label: window.window.label, key: window.key,
            backpackOnly: !!request.backpackOnly, phase: 'traveling', fallback: false, maxItems: MEAL_ITEM_LIMIT,
            eatenCount: 0, foodNames: [], mealItems: [], mealCategoryMap: {}, spiritSettled: false,
            nextActionTick: currentTick, travelDeadline: currentTick + MEAL_TRAVEL_TIMEOUT,
            pending: null, handTxId: null, seated: false, milestone: false, udumbara: false, deadline: currentTick + MEAL_TOTAL_TIMEOUT,
            seatDeadline: 0, handBlockedSinceTick: 0, phaseDeadline: 0,
            lastCheckX: Number(entity.x), lastCheckY: Number(entity.y), lastCheckZ: Number(entity.z), stuckCheckTick: currentTick, stuckCount: 0
        };
        return true;
    }
    function resolveDining(entity, state) {
        var dining = readDiningLocation(entity);
        if (!dining && global.reimuLocationHelper && typeof global.reimuLocationHelper.refreshDiningLocation === 'function') dining = global.reimuLocationHelper.refreshDiningLocation(entity);
        if (!dining) return false;
        var dx = entity.x - (dining.x + .5), dy = entity.y - dining.y, dz = entity.z - (dining.z + .5);
        if (dx * dx + dy * dy + dz * dz > 10000) return false;
        state.targetPos = dining; state.entity = entity;
        return true;
    }
    function navigateMeal(entity, state, timeout) {
        stopAndStand(entity);
        var dining = state.targetPos;
        if (!dining || !PublishHelper || !PublishHelper.gotoPosition) return false;
        var nav = PublishHelper.gotoPosition(state.reimuUuid, dining.x + .5, dining.y, dining.z + .5, 1, 1.2, timeout || MEAL_TRAVEL_TIMEOUT);
        if (!nav || (nav.isSuccess && !nav.isSuccess())) return false;
        var data = typeof nav.getPayload === 'function' ? nav.getPayload() : typeof nav.data === 'function' ? nav.data() : nav.data;
        state.navigationId = data ? String(data) : null; state.navigationReceipt = null;
        return !!state.navigationId;
    }
    function initializeCooking(entity, currentTick, timeout) {
        var request = mealRequest(entity), kitchen = request.kitchen || readKitchenLocation(entity);
        if (!kitchen) return false;
        stopAndStand(entity);
        var id = entityUuidString(entity), pot = kitchen.potPos || kitchen;
        var state = { cooking: true, reimuUuid: id, window: request.window, label: request.window.window.label,
            phase: 'traveling_kitchen', kitchen: kitchen, potPos: pot, travelDeadline: currentTick + COOKING_TRAVEL_TIMEOUT,
            stuckCheckTick: currentTick, lastCheckX: Number(entity.x), lastCheckY: Number(entity.y), lastCheckZ: Number(entity.z),
            stuckCount: 0, cookStartTick: 0, nextSimmerSoundTick: 0, maxCookWaitTick: 0 };
        reimuFeedTasks[id] = state;
        setMealMarker(entity, request.window.key);
        mealSpeech(entity, randomChoice(getDynamicMealQuotes(['（揉了揉干瘪的肚子）神社仓库和塞钱箱又是空的……没办法，我先去厨房煮点米饭填饱肚子吧！'], 'START_COOKING_QUOTES')), '准备做饭');
        if (entity.tags) entity.tags.add('cchat_reimu_cooking');
        var nav = null;
        try { if (PublishHelper && PublishHelper.gotoPosition) nav = PublishHelper.gotoPosition(id, pot.x + .5, pot.y, pot.z + .5, 1, 1.5, timeout || COOKING_TRAVEL_TIMEOUT); } catch (ignored) {}
        if (nav && (!nav.isSuccess || nav.isSuccess())) {
            var data = typeof nav.getPayload === 'function' ? nav.getPayload() : typeof nav.data === 'function' ? nav.data() : nav.data;
            state.navigationId = data ? String(data) : null;
            return !!state.navigationId;
        }
        if (entity.navigation) return entity.navigation.moveTo(pot.x + .5, pot.y, pot.z + .5, 1) !== false;
        return false;
    }
    function maintainPot(entity, state, currentTick) {
        if (cookingDistanceSquared(entity, state) > 7) return false;
        var pot = state.potPos;
        if (entity.tags) setFeedWaiting(entity);
        if (entity.navigation) entity.navigation.stop();
        var dm = entity.getDeltaMovement ? entity.getDeltaMovement() : null;
        if (dm) {
            var x = typeof dm.x === 'function' ? dm.x() : Number(dm.x || 0), y = typeof dm.y === 'function' ? dm.y() : Number(dm.y || 0), z = typeof dm.z === 'function' ? dm.z() : Number(dm.z || 0);
            if (Math.abs(x) > .01 || Math.abs(z) > .01) entity.setDeltaMovement(new Vec3(0, y, 0));
        }
        if (entity.lookControl) entity.lookControl.setLookAt(pot.x + .5, pot.y + .5, pot.z + .5, 30, 30);
        if (currentTick >= state.nextSimmerSoundTick) {
            state.nextSimmerSoundTick = currentTick + 40;
            if (SoundEvents && SoundEvents.BUBBLE_COLUMN_UPWARDS_INSIDE) entity.playSound(SoundEvents.BUBBLE_COLUMN_UPWARDS_INSIDE, .6, 1.2);
        }
        return true;
    }
    function cookingDistanceSquared(entity, state) {
        var pot = state && state.potPos;
        if (!entity || !pot) return Infinity;
        return Math.pow(Number(entity.x) - pot.x - .5, 2)
            + Math.pow(Number(entity.y) - pot.y, 2)
            + Math.pow(Number(entity.z) - pot.z - .5, 2);
    }
    function navigationFailed(entity, state, currentTick, cooking) {
        if (state.navigationReceipt && state.navigationReceipt !== 'ARRIVED') return true;
        if (isNpcNavigating(state.reimuUuid)) {
            if (!cooking) { state.lastCheckX = Number(entity.x); state.lastCheckZ = Number(entity.z); state.stuckCheckTick = currentTick; }
            return false;
        }
        if (currentTick >= state.travelDeadline) {
            if (!cooking) return true;
            return cookingDistanceSquared(entity, state) > 7;
        }
        if (!cooking && currentTick - state.stuckCheckTick >= 60) {
            var moved = Math.hypot(Number(entity.x) - state.lastCheckX, Number(entity.z) - state.lastCheckZ);
            state.stuckCount = moved < .2 ? state.stuckCount + 1 : 0;
            state.lastCheckX = Number(entity.x); state.lastCheckZ = Number(entity.z); state.stuckCheckTick = currentTick;
            return state.stuckCount >= 3;
        }
        return false;
    }
    var operations = {
        open_meal: function (e, s, server, now) { var r = mealRequest(e); setMealMarker(e, r.window.key); return true; },
        open_cooking: function (e) { mealRequest(e); return true; },
        open_held: function (e) { var r=feedRequests[entityUuidString(e)] || {}; return !!(r.hint || manualFeedHints[entityUuidString(e)]); },
        resolve_kitchen: function (e) { var r=mealRequest(e); r.kitchen=readKitchenLocation(e); return !!r.kitchen; },
        init_meal: function (e,s,server,now) { return initializeMeal(e,now); },
        resolve_dining: function (e,s) { return resolveDining(e,s); },
        navigate_meal: function (e,s,server,now,params) { return navigateMeal(e,s,params.timeout_ticks); },
        seat_table: function (e,s) { var result=sitAtMealLocation(e,s.targetPos); if(result) s.seatPos=s.targetPos; return !!result; },
        seat_fallback: function (e,s,server,now) { useFallbackMeal(e,s,now,'饭桌不可达或无法入座'); return true; },
        begin_eating: function (e,s,server,now) { if(e.tags) setFeedWaiting(e); if(e.navigation) e.navigation.stop(); startMealEating(e,s,now); return true; },
        seat_disturbance: function (e,s,server,now) { checkDisturbanceDuringMeal(e,s,server,now); return true; },
        select_food: function (e,s,server) { s.selected=selectBestFoodFromPool(s.reimuUuid,e,server,s); return !!s.selected; },
        reserve_food: function (e,s,server,now) { return startNextMealItem(e,s,server,now,s.selected); },
        consume_food: function (e,s,server,now) { return !!s.pending && consumeMealItem(e,s,server,s.pending,now); },
        finish_meal: function (e,s) { finishMeal(e,s); return true; },
        init_cooking: function (e,s,server,now,params) { return initializeCooking(e,now,params.timeout_ticks); },
        setup_pot: function (e,s,server,now) { arriveAtCookingPot(e,s,now); return s.potSetupDone === true; },
        maintain_pot: function (e,s,server,now) { return maintainPot(e,s,now); },
        harvest_pot: function (e,s) { s.harvested=checkAndHarvestCookingPot(e.level,s.potPos); return !!s.harvested; },
        cooking_compromised: function (e,s,server,now) { handleCookingCompromised(e,s,server,now); return true; },
        finish_cooking: function (e,s,server,now) { return finishCookingTask(e,s,server,s.harvested || null,now) === true; },
        abort_cooking: function (e,s) { abortCookingTraveling(e,s,'厨房锅炉寻路超时且导航已停止'); return true; },
        prepare_held: function (e,s,server,now) { var id=entityUuidString(e), r=feedRequests[id] || {}; return prepareHeldTransaction(e,r.hint || manualFeedHints[id],now); },
        finish_held: function (e,s,server,now) { finishManualHeldFood(e,s,server,now); return s.eatenCount > 0; },
        empty_meal: function (e,s,server,now) {
            var r=mealRequest(e);
            if(r.fromCooking) { mealSpeech(e,'（摸了摸肚子）饭做好了，稍微休息一下吧~','准备中'); return true; }
            var mealLabel=mealDisplayLabel(r.window.window.label,r.window.key);
            var quote=randomChoice(getDynamicMealQuotes(HUNGRY_EMPTY_QUOTES,'HUNGRY_EMPTY_QUOTES')).replace('{meal}',mealLabel);
            setActivityPerception(entityUuidString(e),'现在正好是 ' + mealLabel + ' 时间，但神社和背包里没有任何吃的，空腹挨饿，肚子咕咕叫。',180000);
            mealSpeech(e,quote,'肚子咕咕叫~');
            if(SoundEvents && SoundEvents.PLAYER_BURP) e.playSound(SoundEvents.PLAYER_BURP,.4,.5);
            return true;
        },
        abort: function (e,s,server) { if(s) abortMealToStroll(e,s,server,'进餐引擎动作失败或期限到达'); return true; },
        hurt: function (e,s,server,now,params) {
            if(s && s.cooking) abortCookingTraveling(e,s,'烹饪期间受到攻击');
            else if(s && s.meal) abortMealToStroll(e,s,server,'用餐期间受到攻击');
            if(s && (s.cooking || s.meal)) mealSpeech(e,randomChoice(Array.isArray(params.barks)?params.barks:MEAL_HURT_QUOTES),'愤怒');
            return true;
        }
    };
    var checks = {
        needs_cooking: function (e,s,server) { var r=mealRequest(e); return !r.backpackOnly && !r.fromCooking && !hasAdequateMealStock(entityUuidString(e),e,server); },
        has_food: function (e,s,server) { var r=mealRequest(e); if(selectBestFoodFromPool(entityUuidString(e),e,server)) return true; if(r.backpackOnly) return false; var held=e.getItemInHand(InteractionHand.MAIN_HAND); return !!held && !held.isEmpty() && held.isEdible() && !isFleshFood(held); },
        near_table: function(e,s) { var p=s.targetPos; return Math.pow(e.x-p.x-.5,2)+Math.pow(e.y-p.y,2)+Math.pow(e.z-p.z-.5,2)<=2.25; },
        arrived: function(e,s) { return s.navigationReceipt==='ARRIVED'; },
        meal_navigation_failed: function(e,s,server,now) { return navigationFailed(e,s,now,false); },
        cooking_navigation_failed: function(e,s,server,now) { return navigationFailed(e,s,now,true); },
        kitchen_arrived: function(e,s,server,now) {
            var d=cookingDistanceSquared(e,s);
            if(s.navigationReceipt==='ARRIVED' && d<=7) return true;
            if(now-s.stuckCheckTick>=40) { var moved=Math.hypot(Number(e.x)-s.lastCheckX,Number(e.z)-s.lastCheckZ); s.stuckCount=moved<.2?s.stuckCount+1:0; s.lastCheckX=Number(e.x);s.lastCheckZ=Number(e.z);s.stuckCheckTick=now; }
            return d<=5 || ((now>=s.travelDeadline || s.stuckCount>=6) && d<=7);
        },
        meal_expired: function(e,s,server,now) { return !!s.deadline && now>=s.deadline; },
        seat_expired: function(e,s,server,now) { return !!s.seatDeadline && now>=s.seatDeadline; },
        hand_expired: function(e,s,server,now) { return !!s.handBlockedSinceTick && !!s.phaseDeadline && now>=s.phaseDeadline; },
        taste_ready: function(e,s,server,now) { return now>=s.finishTick; },
        satisfied: function(e,s) { return isMealSatisfied(s); },
        pot_compromised: function(e,s,server,now) { return checkCookingPotCompromised(e.level,s.potPos,s,now); },
        cook_expired: function(e,s,server,now) { return now>=s.maxCookWaitTick; },
        feed_cd_ready: function(e) { var cd=getFeedCD(e); return cd>=0 && cd<=200; }
    };
    function invoke(kind, operation, entity, now, params) {
        var handlers=kind==='check'?checks:operations, fn=handlers[operation];
        if(!fn) throw new Error('Unknown feed atom: '+kind+'.'+operation);
        var id=entityUuidString(entity), state=reimuFeedTasks[id];
        // Existing owned transactions must still be able to release resources.
        if(!isReimuEntity(entity) && !(operation==='abort' && state)) return false;
        if(operation!=='abort' && operation!=='hurt' && global.cchatReimuShrineRoutine.blocked(entity)) return false;
        params=params || {};
        var ok;
        activeFeedBarks=Array.isArray(params.barks)?params.barks:null;
        try { ok=fn(entity,state,getServer(),now,params) === true; }
        catch (error) {
            console.error('[ReimuFeed] ' + kind + '.' + operation + ' failed actor=' + id + ' tick=' + now + ': ' + error);
            throw error;
        }
        finally { activeFeedBarks=null; }
        var current=reimuFeedTasks[id];
        if(ok && current && Number.isInteger(params.duration_ticks)) {
            if(operation==='reserve_food' || operation==='prepare_held') { current.finishTick=now+params.duration_ticks;current.nextActionTick=current.finishTick; }
            if(operation==='setup_pot') current.maxCookWaitTick=now+params.duration_ticks;
        }
        if(ok && current && Number.isInteger(params.timeout_ticks)) {
            if(operation==='init_meal') current.deadline=now+params.timeout_ticks;
            if(operation==='navigate_meal' || operation==='init_cooking') current.travelDeadline=now+params.timeout_ticks;
            if(operation==='seat_fallback') current.seatDeadline=now+params.timeout_ticks;
        }
        return ok;
    }
    function recordNavigation(event, arrived) {
        var id=typeof event.entityId==='function'?String(event.entityId()):String(event.entityId || ''), state=reimuFeedTasks[id];
        if(!state || !state.navigationId) return;
        var result=arrived?'ARRIVED':String(typeof event.result==='function'?event.result():event.result || 'TIMEOUT');
        if(result==='REPLACED') return;
        var navId=typeof event.navigationId==='function'?event.navigationId():event.navigationId;
        if(!navId || String(navId)!==state.navigationId) return;
        state.navigationReceipt=result;
    }
    if(PublishHelper && PublishHelper.onArrival) PublishHelper.onArrival(function(e){recordNavigation(e,true);});
    if(PublishHelper && PublishHelper.onNavigationFailed) PublishHelper.onNavigationFailed(function(e){recordNavigation(e,false);});
    global.cchatReimuFeedEngine = {
        owns:function(entityId,runId) { return !!runId && feedRuns[String(entityId)]===runId; },
        configureSchedules:function(entries) {
            if(!Array.isArray(entries)) throw new Error('Meal schedules must be an array');
            var windows=entries.filter(function(e){return e.schedule && e.schedule.is_active===true;}).map(function(e){
                var s=e.schedule;
                if(!e.id || !e.name || !Number.isInteger(s.start_tick) || !Number.isInteger(s.end_tick) || s.start_tick<0 || s.end_tick>24000 || s.start_tick>=s.end_tick) throw new Error('Invalid meal schedule');
                // Generated entry keys wrap the original window id; preserve saved same-day receipts.
                var sourceWindow=/SCHEDULE_([A-Z0-9_]+)$/.exec(String(e.id));
                return {id:sourceWindow?sourceWindow[1].toLowerCase():e.id,label:mealDisplayLabel(e.name,e.id),start:s.start_tick,end:s.end_tick};
            });
            windows.sort(function(a,b){return a.start-b.start;});
            for(var i=1;i<windows.length;i++) if(windows[i].start<windows[i-1].end) throw new Error('Overlapping primary meal schedules');
            MEAL_WINDOWS=windows;
        },
        bind:function(adapter) { if(!adapter || typeof adapter.start!=='function' || typeof adapter.stop!=='function') throw new Error('Feed adapter requires start and stop'); requestAdapter=adapter; },
        request:requestFlow, invoke:invoke,
        end:function(entity,reason) {
            var id=entityUuidString(entity), state=reimuFeedTasks[id];
            if(state) abortMealToStroll(entity,state,getServer(),reason || '引擎运行结束');
            delete feedRequests[id];delete feedRuns[id];delete manualFeedHints[id];
        },
        // The shared scheduler calls this alongside its world scan, never a private phase tick.
        poll:function(entity,now) {
            if(!isReimuEntity(entity)) return null;
            var id=entityUuidString(entity);
            if(global.cchatReimuShrineRoutine.blocked(entity)) {
                delete manualFeedHints[id];
                if (entity.persistentData.contains(SPIRIT_NEXT_PASSIVE_DRAIN_KEY)) entity.persistentData.remove(SPIRIT_NEXT_PASSIVE_DRAIN_KEY);
                return null;
            }
            applyPassiveSpiritDrain(entity,now);
            if(feedRuns[id] || reimuFeedTasks[id]) return null;
            if(manualFeedHints[id]) return {flow:'reimu_held_feed',payload:{hint:manualFeedHints[id]}};
            var window=currentMealWindow(entity.level);
            if(window && getMealMarker(entity)!==window.key) return {flow:'reimu_meal',payload:{window:window}};
            if(entity.tags && entity.tags.contains('cchat_reimu_resting')) return null;
            if(readSpiritStatus(entity).value>=15) return null;
            var last=entity.persistentData.getInt('cchat_reimu_last_hungry_check');
            if(now-last<100) return null;
            entity.persistentData.putInt('cchat_reimu_last_hungry_check',now);
            var server=getServer();
            if(selectBestFoodFromPool(id,entity,server)) return {flow:'reimu_meal',payload:{window:{window:{label:'低灵力觅食'},key:'hungry:'+now},backpackOnly:true}};
            var kitchen=readKitchenLocation(entity);
            if(kitchen) return {flow:'reimu_cooking',payload:{window:{window:{label:'自炊低保'},key:'hungry_cook:'+now},kitchen:kitchen}};
            var quote=randomChoice(getDynamicMealQuotes(HUNGRY_EMPTY_QUOTES,'HUNGRY_EMPTY_QUOTES')).replace('{meal}','加餐');
            setActivityPerception(id,'灵力不足且神社和背包里没有任何吃的，空腹挨饿，肚子咕咕叫。',180000);
            mealSpeech(entity,quote,'肚子咕咕叫~');
            return null;
        }
    };
    // Existing compatibility status and ledger APIs are retained; starts report scheduler acceptance.
    var originalStop=global.reimuFeed.stop;
    global.reimuFeed.stop=function(entity) {
        var id=entityUuidString(entity);
        if(feedRuns[id] && requestAdapter) requestAdapter.stop(feedRuns[id],'FEED_STOP');
        delete feedRuns[id]; delete feedRequests[id]; delete manualFeedHints[id];
        return originalStop(entity);
    };
    global.reimuFeed.reset=function(entity) { var result=global.reimuFeed.stop(entity);if(isReimuEntity(entity))setMealMarker(entity,'');return result; };
    global.reimuFeed.triggerCooking=function(entity,server) {
        if(!isReimuEntity(entity)) return {success:false,reason:'CCHAT_IDENTITY_REQUIRED'};
        var blocked = global.cchatReimuShrineRoutine.blocked(entity);
        if (blocked) return blocked;
        var kitchen=readKitchenLocation(entity);
        if(!kitchen) return {success:false,message:'未找到神社厨房位置（需要米袋/锅/炉子）！'};
        return requestFlow(entity,'reimu_cooking',{kitchen:kitchen,window:{window:{label:'调试加餐'},key:'debug:'+server.getTickCount()}});
    };
    global.reimuFeed.triggerMeal=function(entity,server) {
        if(!isReimuEntity(entity)) return {success:false,reason:'CCHAT_IDENTITY_REQUIRED'};
        var blocked = global.cchatReimuShrineRoutine.blocked(entity);
        if (blocked) return blocked;
        if(!selectBestFoodFromPool(entityUuidString(entity),entity,server)) return {success:false,message:'背包没有可食用的食物（腐肉类不食用），未启动用餐。'};
        var scheduled=currentMealWindow(entity.level);
        return requestFlow(entity,'reimu_meal',{backpackOnly:true,window:{window:{label:'背包用餐'},key:scheduled?scheduled.key:'debug:'+server.getTickCount()}});
    };
    var originalBusy=global.reimuFeedQuest.isBusy;
    global.reimuFeedQuest.isBusy=function(entityId) { return !!feedRuns[String(entityId)] || originalBusy(entityId); };
    var originalBusyInfo=global.reimuFeedQuest.busyInfo;
    global.reimuFeedQuest.busyInfo=function(entityId) {
        var id=String(entityId), state=reimuFeedTasks[id], runId=feedRuns[id];
        if (state || runId) return { source:'feed_engine', run_id:runId || null, phase:state && state.phase || null,
            label:state && state.label || null, key:state && (state.key || state.window && state.window.key) || null };
        return typeof originalBusyInfo === 'function' ? originalBusyInfo(id) : null;
    };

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
                    mealSpeech(entity, randomChoice(TABLE_BROKEN_QUOTES), '吃惊');
                }
            }
        }
        });
    }

})();
