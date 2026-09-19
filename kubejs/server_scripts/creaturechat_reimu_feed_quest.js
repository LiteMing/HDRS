// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 专项脚本：灵梦投喂统计与前夕自动进食 (Reimu Feed Quest)
// 联动：Youkai's Homecoming (妖归)「满足的灵梦」隐藏成就 (youkaishomecoming:main/feed_reimu)
// 与 CreatureChat 礼物背包系统 (GiftPoolManager) 与对话广播。
//
// 核心逻辑：
// 1. 统计检测：空手潜行右键或点击互动面板「投喂状态」按钮，查看饱腹倒计时与美食收集度；
// 2. 背包检索：当灵梦处于可投喂前夕 10 秒 (feedCD <= 200 ticks)，从礼物背包中检索 yh 食物，在线赠送者优先；
// 3. 效率挑选：在线层级内优先挑选赠送者尚未品尝的食物，离线食物按礼物池顺序兜底；
// 4. 10 秒手持展示：将食物放置在灵梦主手，头顶弹出预设等待气泡（纯脚本模板，零 LLM 消耗）；
// 5. 进食与结算：10 秒后无条件消耗并播放吃东西音效；在线玩家即时结算，离线玩家记录增量并在下次登录时补发。

(function () {
    const UUID = Java.loadClass('java.util.UUID');
    const StringClass = Java.loadClass('java.lang.String');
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

    // 预设等待气泡（10秒前夕手持等待，纯脚本编码，无 LLM 消耗）
    const WAITING_QUOTES = [
        '闻起来好香呀……稍微放凉一凉再吃~',
        '还有一会儿就消化完啦，等下就吃这个【{food}】！',
        '（嗅了嗅）吸溜……先捧着看一会儿，马上就开动！',
        '这个【{food}】看起来真诱人，先等肚子腾出点位置来~',
        '稍微等我十秒钟哦，马上就能尝尝看啦！'
    ];

    const NOT_READY_QUOTES = [
        '我先把【{food}】拿出来，等肚子空一点就吃~',
        '这份【{food}】先交给我保管，消化完马上就开动！'
    ];

    // 吃掉台词模板（零 token 消耗）
    const EATING_QUOTES = [
        '（啊呜啊呜……咀嚼）哈~ 多谢 {player} 送来的【{food}】，味道真不错呢，神社要是每天都有这么好吃的点心就好了~',
        '呼……吃饱了吃饱了！【{food}】果然名不虚传，多谢款待啦，{player}！',
        '（咽下）嗯~ 这个【{food}】手艺真棒！{player}，下次如果还有的话记得再带点来呗？',
        '多谢 {player} 送的【{food}】！神社的赛钱箱要是也能像肚子一样塞满就好了……',
        '（满足地擦了擦嘴角）唔呼呼~ 肚子里暖洋洋的！{player}，你送的【{food}】太合我胃口啦！'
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
        // Keep the path inside the world save without loading java.io.File,
        // which KubeJS blocks through its class filter. A typed Java String
        // selects Path.resolve(String) unambiguously in Rhino.
        return server.getWorldPath(LevelResource.ROOT)
            .resolve(new StringClass('reimu_feed_pending.json'));
    }

    function loadPendingFeedCredits(server) {
        pendingFeedCredits = {};
        pendingFeedCreditsLoaded = true;
        let file = null;
        try {
            file = pendingFeedFile(server);
            if (!file || !file.toFile().exists()) return;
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
        return record.sourcePlayer || record.givenByPlayerUuid || null;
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
        try {
            return UUID.fromString(String(sourcePlayer)).toString();
        } catch (e) {
            return null;
        }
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

    // 挑选最佳投喂食物：在线赠送者优先，在线层级内优先未完成成就；离线食物按礼物池顺序兜底。
    function selectBestFoodFromPool(reimuUuid, reimu, server) {
        if (!GiftPoolManager) return null;
        let pool = GiftPoolManager.getInstance().getPoolSnapshot(reimuUuid);
        if (!pool || pool.isEmpty()) return null;

        let adv = getAdvancement(server);
        let advCriteriaKeys = adv ? adv.getCriteria().keySet() : null;

        let onlineUncompleted = null;
        let onlineAny = null;
        let offlineAny = null;

        for (let i = 0; i < pool.size(); i++) {
            let rec = pool.get(i);
            if (!rec || !rec.itemId) continue;

            // 必须是 yh 模组食物
            if (!rec.itemId.startsWith('youkaishomecoming:')) continue;

            let giverUuid = canonicalPlayerUuid(rec.sourcePlayer);
            if (!giverUuid) continue;
            let giver = findOnlinePlayer(server, rec.sourcePlayer);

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
            if (!stack.isEdible() || stack.getItem().is(FLESH_FOOD_TAG)) continue;

            // 校验是否在 feed_reimu 的食物名录中
            if (advCriteriaKeys && !advCriteriaKeys.contains(rec.itemId)) continue;

            let playerProg = giver ? getPlayerFeedProgress(server, giver) : null;
            let isUncompleted = !!(playerProg && playerProg.remaining.indexOf(rec.itemId) !== -1);

            let candidate = {
                slotIndex: i,
                record: rec,
                itemStack: stack,
                itemId: rec.itemId,
                displayName: rec.displayName || stack.getHoverName().getString(),
                giverPlayer: giver,
                giverUuid: giverUuid,
                giverName: playerDisplayName(server, rec.sourcePlayer, giver),
                online: !!giver,
                isUncompleted: isUncompleted
            };

            if (giver && isUncompleted && !onlineUncompleted) onlineUncompleted = candidate;
            else if (giver && !onlineAny) onlineAny = candidate;
            else if (!giver && !offlineAny) offlineAny = candidate;
        }

        return onlineUncompleted || onlineAny || offlineAny;
    }

    function isEligibleFeedFood(server, stack, itemId) {
        if (!server || !stack || stack.isEmpty()) return false;
        let resolvedId = itemId || stackItemId(stack);
        if (!resolvedId || !resolvedId.startsWith('youkaishomecoming:')) return false;
        try {
            if (!stack.isEdible() || stack.getItem().is(FLESH_FOOD_TAG)) return false;
        } catch (e) {
            return false;
        }
        let adv = getAdvancement(server);
        if (adv && adv.getCriteria() && !adv.getCriteria().keySet().contains(resolvedId)) {
            return false;
        }
        return true;
    }

    function beginFeedPreparation(reimu, hint, currentTick) {
        if (!reimu || !hint || !hint.itemId) return false;
        let reimuUuid = entityUuidString(reimu);
        if (!reimuUuid || reimuFeedTasks[reimuUuid]) return false;

        let hand = null;
        try { hand = reimu.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
        if (!hand || hand.isEmpty() || stackItemId(hand) !== hint.itemId) return false;

        let taskStack = oneFoodStack(hand);
        if (!taskStack) return false;
        reimuFeedTasks[reimuUuid] = {
            preparing: true,
            itemStack: taskStack,
            itemId: hint.itemId,
            snbt: hint.snbt || '',
            displayName: hint.displayName || hint.itemId,
            giverUuid: hint.giverUuid,
            giverName: hint.giverName,
            finishTick: currentTick + 200
        };
        delete manualFeedHints[reimuUuid];

        let waitMsg = randomChoice(WAITING_QUOTES)
            .replace('{food}', hint.displayName || hint.itemId);
        broadcastReimuSpeech(reimu, waitMsg);
        console.info('[ReimuFeed] 手持食物进入十秒进食状态 reimu=' + reimuUuid
            + ' item=' + hint.itemId + ' giver=' + hint.giverUuid);
        return true;
    }

    function queueManualHeldFood(reimu, stack, record) {
        if (!reimu || !isReimuEntity(reimu)) return false;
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

        let sourcePlayer = canonicalPlayerUuid(sourcePlayerOf(record));
        if (!sourcePlayer) {
            console.info('[ReimuFeed] 手持物不是玩家赠送食物，保持普通手持: item=' + itemId);
            delete manualFeedHints[reimuUuid];
            return false;
        }

        // Any explicit hold_item handoff supersedes a previous pending task;
        // the item id can be the same while the donor is different.
        if (reimuFeedTasks[reimuUuid]) {
            delete reimuFeedTasks[reimuUuid];
        }

        let giver = findOnlinePlayer(server, sourcePlayer);
        let hint = {
            itemId: itemId,
            snbt: (record && record.snbt) || '',
            displayName: (record && record.displayName) || stack.getHoverName().getString(),
            giverUuid: sourcePlayer,
            giverName: playerDisplayName(server, sourcePlayer, giver)
        };
        manualFeedHints[reimuUuid] = hint;

        let cd = getFeedCD(reimu);
        if (cd >= 0 && cd <= 200) {
            return beginFeedPreparation(reimu, hint, server.getTickCount());
        }

        if (cd > 200) {
            broadcastReimuSpeech(reimu, randomChoice(NOT_READY_QUOTES)
                .replace('{food}', hint.displayName));
        }
        console.info('[ReimuFeed] 手持食物等待饱腹冷却进入前夕十秒 item=' + itemId
            + ' feedCD=' + cd);
        return true;
    }

    // 气泡与公屏播报
    let PublishHelper = null;
    try { PublishHelper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); } catch (e) {}

    function broadcastReimuSpeech(reimu, message) {
        try {
            let entityId = entityUuidString(reimu);
            if (!entityId) return;
            if (PublishHelper && PublishHelper.publishNpcMessage) {
                PublishHelper.publishNpcMessage(entityId, message, JSON.stringify({
                    audience: 'ALL',
                    label: '品尝'
                }));
            } else {
                // 降级原版公屏
                let server = reimu.getServer();
                if (server && ComponentClass) {
                    server.getPlayerList().broadcastSystemMessage(
                        ComponentClass.literal('§d[博丽灵梦] §f' + message), false
                    );
                }
            }
        } catch (e) {
            console.error('[ReimuFeed] 灵梦发言播报异常: ' + e);
        }
    }

    // 定时扫描服务端 Tick
    ServerEvents.tick(event => {
        let server = event.server;
        let currentTick = server.getTickCount();

        // 每秒 (20 ticks) 检查一次
        if (currentTick % 20 !== 0) return;

        for (let level of server.getAllLevels()) {
            let entities;
            try {
                entities = level.getAllEntities ? level.getAllEntities() : (level.getEntities ? level.getEntities().getAll() : []);
            } catch (iterErr) {
                continue;
            }
            for (let entity of entities) {
                if (!isReimuEntity(entity)) continue;

                let reimuUuid = entityUuidString(entity);
                if (!reimuUuid) continue;
                let task = reimuFeedTasks[reimuUuid];

                // 阶段二：处于 10 秒手持等待期中，检测是否到开动时刻
                if (task && task.preparing) {
                    let heldNow = null;
                    try { heldNow = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
                    if (!heldNow || heldNow.isEmpty() || stackItemId(heldNow) !== task.itemId) {
                        console.info('[ReimuFeed] 手持物已被替换，取消进食任务 item=' + task.itemId);
                        delete reimuFeedTasks[reimuUuid];
                        continue;
                    }
                    if (currentTick >= task.finishTick) {
                        // 10 秒时间到，开始吃掉！
                        try {
                            let stack = task.itemStack;
                            let sound = (stack.getUseAnimation() === UseAnim.DRINK)
                                ? stack.getDrinkingSound()
                                : stack.getEatingSound();
                            entity.playSound(sound, 1.0, 1.0);

                            // 正常消耗一份；若手上是堆叠物，保留剩余数量。
                            let remainingHand = ItemStack.EMPTY;
                            try {
                                let heldCount = heldNow.getCount();
                                if (heldCount > 1) {
                                    remainingHand = heldNow.copy();
                                    remainingHand.setCount(heldCount - 1);
                                }
                            } catch (consumeErr) {}
                            entity.setItemInHand(InteractionHand.MAIN_HAND, remainingHand);

                            // 重新赋予饱腹冷却 (nutrition * 100 ticks)
                            let foodProps = stack.getItem().getFoodProperties(stack, entity);
                            let nutrition = foodProps ? foodProps.getNutrition() : 4;
                            setFeedCD(entity, nutrition * 100);

                            // 先检测食物效果。离线时也要把优昙华标记写入增量账本。
                            let wasMilestone = false;
                            let hasUdumbara = false;
                            if (foodProps && YHEffects) {
                                let effects = foodProps.getEffects();
                                for (let pair of effects) {
                                    if (pair.getFirst().getEffect() === YHEffects.UDUMBARA.get()) {
                                        hasUdumbara = true;
                                        break;
                                    }
                                }
                            }

                            // 成就与粒子结算：在线即时触发；离线记录增量，登录时补发。
                            let giver = findOnlinePlayer(server, task.giverUuid);
                            let creditedOnline = false;

                            if (giver && YHCriteriaTriggers) {
                                try {
                                    let beforeProg = getPlayerFeedProgress(server, giver);
                                    let beforePercent = beforeProg ? beforeProg.percent : 0;

                                    // 触发 yh 原生成就
                                    YHCriteriaTriggers.FEED_REIMU.trigger(giver, stack);
                                    creditedOnline = true;

                                    let afterProg = getPlayerFeedProgress(server, giver);
                                    if (afterProg && afterProg.percent > beforePercent) {
                                        // 产生了新进度，广播爱心粒子 (EntityEvent.IN_LOVE_HEARTS = 7)
                                        entity.level().broadcastEntityEvent(entity, 7);
                                    }

                                    if (afterProg && afterProg.isDone && (!beforeProg || !beforeProg.isDone)) {
                                        wasMilestone = true;
                                    }

                                    if (hasUdumbara && YHCriteriaTriggers.REIMU_HAPPY) {
                                        YHCriteriaTriggers.REIMU_HAPPY.trigger(giver);
                                    }
                                } catch (creditErr) {
                                    console.warn('[ReimuFeed] 在线成就结算失败，将记录离线增量: ' + creditErr);
                                }
                            }

                            if (!creditedOnline) {
                                queuePendingFeedCredit(server, task, hasUdumbara);
                            }

                            // 触发灵梦对话
                            let speech = '';
                            if (wasMilestone) {
                                speech = MILESTONE_COMPLETE_QUOTE
                                    .replace('{player}', task.giverName)
                                    .replace('{food}', task.displayName);
                            } else if (hasUdumbara) {
                                speech = UDUMBARA_QUOTE
                                    .replace('{player}', task.giverName)
                                    .replace('{food}', task.displayName);
                            } else {
                                speech = randomChoice(EATING_QUOTES)
                                    .replace('{player}', task.giverName)
                                    .replace('{food}', task.displayName);
                            }
                            broadcastReimuSpeech(entity, speech);
                        } catch (err) {
                            console.error('[ReimuFeed] 进食处理异常: ' + err);
                        } finally {
                            delete reimuFeedTasks[reimuUuid];
                        }
                    }
                    continue;
                }

                // cchat:hold_item 路径：食物已经从礼物池取出并在手上，
                // 等待 feedCD 进入前夕十秒后再创建同一套十秒进食任务。
                let manualHint = manualFeedHints[reimuUuid];
                if (manualHint) {
                    let heldManual = null;
                    try { heldManual = entity.getItemInHand(InteractionHand.MAIN_HAND); } catch (e) {}
                    if (!heldManual || heldManual.isEmpty() || stackItemId(heldManual) !== manualHint.itemId) {
                        delete manualFeedHints[reimuUuid];
                    } else {
                        let manualCd = getFeedCD(entity);
                        if (manualCd >= 0 && manualCd <= 200) {
                            beginFeedPreparation(entity, manualHint, currentTick);
                            continue;
                        }
                    }
                }

                // 阶段一：未在进食任务中，检测 feedCD 是否处在可投喂前夕 10 秒 (<= 200 ticks)
                let cd = getFeedCD(entity);
                if (cd >= 0 && cd <= 200) {
                    // 主手必须为空
                    if (!entity.getItemInHand(InteractionHand.MAIN_HAND).isEmpty()) continue;

                    // 从礼物背包中寻找适合的 yh 食物
                    let selected = selectBestFoodFromPool(reimuUuid, entity, server);
                    if (selected) {
                        // 扣减礼物库存 1 个
                        let consumed = consumeOneFoodFromPool(reimuUuid, selected.slotIndex, server);
                        if (consumed) {
                            // 放入灵梦主手，产生手持视觉
                            entity.setItemInHand(InteractionHand.MAIN_HAND, selected.itemStack);

                            // 设定 10 秒后进食时刻 (200 ticks)
                            let targetTick = currentTick + Math.max(cd, 200);
                            reimuFeedTasks[reimuUuid] = {
                                preparing: true,
                                itemStack: selected.itemStack,
                                itemId: selected.itemId,
                                snbt: selected.record.snbt || '',
                                displayName: selected.displayName,
                                giverUuid: selected.giverUuid,
                                giverName: selected.giverName,
                                finishTick: targetTick
                            };

                            // 头顶冒出等待气泡（纯脚本模板，零 LLM 消耗）
                            let waitMsg = randomChoice(WAITING_QUOTES)
                                .replace('{food}', selected.displayName);
                            broadcastReimuSpeech(entity, waitMsg);
                        }
                    }
                }
            }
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
    function buildStatusMessage(server, player, reimu) {
        let cd = getFeedCD(reimu);
        let prog = getPlayerFeedProgress(server, player);

        let lines = [];
        lines.push('§d§l=== 灵梦投喂与饱腹状态 ===');

        if (cd < 0) {
            lines.push('§c【饱腹状态】 无法读取灵梦的消化状态，请重启游戏后再试。');
        } else if (cd <= 0) {
            let bar = renderBar(0, 10, 10, '§a', '§8');
            lines.push('§a【饱腹状态】 [' + bar + '§a] 空腹 (0s) - 随时可以投喂！');
        } else {
            let remainSec = Math.ceil(cd / 20);
            let bar = renderBar(cd, 1200, 10, '§6', '§8');
            lines.push('§e【饱腹消化】 [' + bar + '§e] 剩余约 §6' + remainSec + ' §e秒 (正在消化中)');
        }

        let reimuUuid = entityUuidString(reimu);
        if (!reimuUuid) return '无法读取灵梦实体 UUID。';
        let task = reimuFeedTasks[reimuUuid];
        if (task && task.preparing) {
            let server = reimu.getServer();
            let waitSec = Math.max(1, Math.ceil((task.finishTick - server.getTickCount()) / 20));
            lines.push('§6【当前动作】 灵梦正捧着【' + task.displayName + '】（来自 ' + task.giverName + '），将在 ' + waitSec + ' 秒后开动！');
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
                    if (rec && rec.itemId && rec.itemId.startsWith('youkaishomecoming:')
                        && rec.sourcePlayer === pUuid) {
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

    // startup_scripts owns the Forge interaction listener. Wire its callback
    // after this server script has loaded so both paths use the same output.
    if (global.reimuFeedBridge) {
        global.reimuFeedBridge.statusCallback = function (player, target) {
            if (!isReimuEntity(target)) return '';
            return buildStatusMessage(player.getServer(), player, target);
        };
        console.info('[ReimuFeed] 已连接 startup bridge 的 shift+右键状态回调');
    } else {
        console.warn('[ReimuFeed] startup bridge 尚未加载；重启游戏后才可使用 shift+右键查询');
    }

    // cchat:hold_item uses this server-script callback to hand over the
    // sourcePlayer metadata that is no longer present in the held ItemStack.
    if (typeof global !== 'undefined') {
        global.reimuFeedQuest = global.reimuFeedQuest || {};
        global.reimuFeedQuest.heldFoodCallback = queueManualHeldFood;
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
})();
