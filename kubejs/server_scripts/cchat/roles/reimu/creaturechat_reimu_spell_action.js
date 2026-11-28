// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// 博丽灵梦 CreatureChat 交互面板拓展：无缝接线“修改符卡”与 AI 创作

(function () {
    const KubeJSEventHelper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie && com.owlmaddie.events && com.owlmaddie.events.KubeJSEventHelper);

    const UUID = Java.loadClass('java.util.UUID');
    const REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    const DYNAMIC_SPELL_ID = 'youkaishomecoming:dynamic_spell';

    let OpenSpellPreviewToClient = null;
    let YoukaisHomecoming = null;
    let DynamicSpellItem = null;
    let SpellRegistry = null;

    try {
        OpenSpellPreviewToClient = Java.loadClass('dev.xkmc.youkaishomecoming.content.spell.preview.OpenSpellPreviewToClient');
        YoukaisHomecoming = Java.loadClass('dev.xkmc.youkaishomecoming.init.YoukaisHomecoming');
        DynamicSpellItem = Java.loadClass('dev.xkmc.youkaishomecoming.content.item.danmaku.DynamicSpellItem');
        SpellRegistry = Java.loadClass('dev.xkmc.youkaishomecoming.content.spell.runtime.SpellRegistry');
    } catch (e) {
        console.warn('[ReimuSpellAction] YoukaisHomecoming 符卡类加载警告: ' + e);
    }

    let currentServer = null;

    ServerEvents.loaded(event => {
        currentServer = event.server;
    });

    function getServer() {
        if (currentServer) return currentServer;
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function getPlayerByUuid(uuidStr) {
        let server = getServer();
        if (!server || !uuidStr) return null;
        try {
            let uuid = typeof uuidStr === 'string' ? UUID.fromString(uuidStr) : uuidStr;
            return server.getPlayerList().getPlayer(uuid);
        } catch (e) {
            return null;
        }
    }

    function getEntityByUuid(uuidStr) {
        let server = getServer();
        if (!server || !uuidStr) return null;
        try {
            let uuid = typeof uuidStr === 'string' ? UUID.fromString(uuidStr) : uuidStr;
            for (let level of server.getAllLevels()) {
                let entity = level.getEntity(uuid);
                if (entity) return entity;
            }
        } catch (e) {}
        return null;
    }

    /**
     * 在玩家背包中寻找空符卡 / 动态符卡物品
     */
    function findDynamicSpellCard(player) {
        if (!player) return null;

        // 1. 优先检查主手
        let mainHand = player.getMainHandItem();
        if (mainHand && !mainHand.isEmpty() && String(mainHand.id) === DYNAMIC_SPELL_ID) {
            return mainHand;
        }

        // 2. 检查副手
        let offHand = player.getOffhandItem();
        if (offHand && !offHand.isEmpty() && String(offHand.id) === DYNAMIC_SPELL_ID) {
            return offHand;
        }

        // 3. 遍历玩家随身背包
        let inventory = player.getInventory();
        if (inventory) {
            let size = inventory.getContainerSize ? inventory.getContainerSize() : 36;
            for (let i = 0; i < size; i++) {
                let stack = inventory.getItem(i);
                if (stack && !stack.isEmpty() && String(stack.id) === DYNAMIC_SPELL_ID) {
                    return stack;
                }
            }
        }
        return null;
    }

    /**
     * 注册“修改符卡”自定义互动按钮
     */
    try {
        if (KubeJSEventHelper && KubeJSEventHelper.registerCustomInteraction) {
            KubeJSEventHelper.registerCustomInteraction(
                'cchat:reimu_edit_spell',
                '修改符卡',
                function (inputJson) {
                    let data = JSON.parse(inputJson || '{}');
                    let npcId = data.npcId;
                    let playerId = data.playerId;

                    let player = getPlayerByUuid(playerId);
                    let npc = getEntityByUuid(npcId);

                    if (!player) {
                        return '（困惑地眨了眨眼）……咦？找不到这位施主的气息呢。';
                    }

                    // 检索背包中的空符卡/动态符卡
                    let spellStack = findDynamicSpellCard(player);

                    if (!spellStack) {
                        // 未携带空符卡
                        return '（上下打量了你一番，无奈地摊开双手）“喂喂，两手空空可画不出弹幕来啊。想要创作或者修改符卡，好歹先在背包里备好一张空白符卡【' + DYNAMIC_SPELL_ID + '】吧？去准备好再来找我~”';
                    }

                    // 已持有符卡，准备唤起编辑器或 AI 生成界面
                    let boundSpellId = null;
                    try {
                        if (DynamicSpellItem && DynamicSpellItem.getSpellId) {
                            boundSpellId = DynamicSpellItem.getSpellId(spellStack);
                        }
                    } catch (e) {}

                    let openedSuccessfully = false;

                    try {
                        let server = getServer();
                        let executeAction = function () {
                            if (boundSpellId && SpellRegistry && OpenSpellPreviewToClient) {
                                let def = SpellRegistry.get(boundSpellId);
                                if (def) {
                                    if (DynamicSpellItem && DynamicSpellItem.applyDraftTraits) {
                                        OpenSpellPreviewToClient.sendPreview(player, DynamicSpellItem.applyDraftTraits(spellStack, def));
                                    } else {
                                        OpenSpellPreviewToClient.sendPreview(player, def);
                                    }
                                    openedSuccessfully = true;
                                    return;
                                }
                            }
                            // 纯空白草稿或未注册草稿：打开草稿编辑器
                            if (YoukaisHomecoming && OpenSpellPreviewToClient) {
                                YoukaisHomecoming.HANDLER.toClientPlayer(OpenSpellPreviewToClient.draftEditor(), player);
                                openedSuccessfully = true;
                            }
                        };

                        if (server) {
                            server.execute(executeAction);
                        } else {
                            executeAction();
                        }
                    } catch (err) {
                        console.error('[ReimuSpellAction] 打开符卡编辑器异常: ' + err);
                    }

                    if (boundSpellId) {
                        return '（微微一笑，双指夹住灵符轻轻一晃）“感应到了，这是关于【' + boundSpellId + '】的符卡呢。来吧，在博丽神脉的思维结界下尽情调整你的弹幕轨迹吧！在编辑器里也可以随时呼唤 AI 寻求灵感哦~”';
                    } else {
                        return '（单手轻挥御币，在空中划出一道朱红结界）“好，空白符卡已经就位了。来吧，借用博丽神社的灵气，随心所欲地绘制属于你独一无二的弹幕规则吧！在编辑器里点击 AI 按钮还能直接帮你构思弹幕呢~”';
                    }
                },
                function (stateJson) {
                    // 仅对博丽灵梦实体展示
                    try {
                        let state = JSON.parse(stateJson || '{}');
                        let entity = getEntityByUuid(state.npcId);
                        if (entity) {
                            return JSON.stringify(String(entity.type) === REIMU_ENTITY_ID);
                        }
                        return 'true';
                    } catch (e) {
                        return 'true';
                    }
                },
                function (stateJson) {
                    // 始终保持可用状态，点击时根据背包状态做生动对白反馈与引导
                    return 'true';
                },
                '使用背包中的空符卡打开弹幕编辑器进行创作与 AI 调整',
                '背包中缺少空符卡'
            );
            console.info('[ReimuSpellAction] 成功注册灵梦互动选项：cchat:reimu_edit_spell [修改符卡]');
        }
    } catch (e) {
        console.error('[ReimuSpellAction] 注册灵梦交互选项失败: ' + e);
    }
})();
