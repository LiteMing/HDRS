// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// PLAY FIXTURE - NOT a product feature. Place in kubejs/server_scripts/.
//
// PLAY-1: Mystia lamprey quest, tying EVENT-1 + PROMPT-3 + BOND-1 together:
//   - scope: entity type id AND model id conjunction (youkai + mystia_lorelei)
//   - promotion condition: cumulative raw_lamprey gifts >= 16 (pool snapshot
//     by source player)
//   - first promotion to friendship 2 -> reward roasted_lamprey x1 + upsertBond
//   - persona fragment 'worrying about lamprey' only while the quest is open,
//     player-dimension (other players keep it)
//   - two-phase idempotent completion via a persisted quest ledger
(function () {
    var HashMapClass = Java.loadClass('java.util.HashMap');
    var GiftPoolManagerClass = Java.loadClass('com.owlmaddie.items.GiftPoolManager');
    var EntitySelectorClass = Java.loadClass('net.minecraft.commands.arguments.selector.EntitySelector');
    // NOTE: single-player / current-pool smoke. The gift count is the current
    // pool stock (not per-player cumulative history — GiftRecord.sourcePlayer
    // stores the display name, and the pool is consumable), and the quest
    // ledger is in-memory per npc x player. A production quest needs a
    // persistent per-player cumulative ledger (PLAY-1.2).
    var questLedger = new HashMapClass(); // "npcId\u001fplayerId" -> {status, rewardGiven, bondCreated}

    var NPC_ENTITY_TYPE = 'youkaishomecoming:youkai';
    var NPC_MODEL_ID = 'touhou_little_maid:mystia_lorelei';
    var QUEST_ID = 'mystia:lamprey_16';
    var REQUIRED_LAMPREY = 16;
    var LAMPREY_ITEM = 'youkaishomecoming:raw_lamprey';
    var REWARD_ITEM = 'youkaishomecoming:roasted_lamprey';
    var BOND_KIND = 'secret';
    var BOND_STATEMENT = '玩家帮助米斯蒂娅找到了足够的八目鳗。';

    function ledgerKey(npcId, playerId) {
        return String(npcId) + '\u001f' + String(playerId);
    }

    function isMystia(npcId) {
        try {
            var identity = CreatureChatEvents.getNpcIdentity(npcId);
            return identity.matches(NPC_ENTITY_TYPE, NPC_MODEL_ID);
        } catch (err) {
            console.info('[cchat-mystia] identity lookup failed: ' + err);
            return false;
        }
    }

    // Cumulative raw_lamprey gifts in the pool. GiftRecord.sourcePlayer stores
    // the display name (not the UUID), and ctx.playerId() is a UUID, so the
    // per-player filter cannot match directly. PLAY-1 counts the whole pool
    // (single-player smoke); multi-player quest scoping should track a
    // dedicated cumulative ledger keyed by player UUID instead.
    function lampreyGiven(npcId, playerId) {
        try {
            var pool = GiftPoolManagerClass.getInstance().getPoolSnapshot(npcId);
            var total = 0;
            var it = pool.iterator();
            var seen = [];
            while (it.hasNext()) {
                var rec = it.next();
                seen.push(String(rec.itemId) + ' x' + rec.count + ' src=' + String(rec.sourcePlayer));
                if (rec.itemId === LAMPREY_ITEM) {
                    total += rec.count;
                }
            }
            console.info('[cchat-mystia] pool npc=' + npcId + ' size=' + pool.size()
                    + ' records=' + JSON.stringify(seen));
            return total;
        } catch (err) {
            console.info('[cchat-mystia] pool read failed: ' + err);
            return 0;
        }
    }

    function ledger(npcId, playerId) {
        let entry = questLedger.get(ledgerKey(npcId, playerId));
        if (entry === null || entry === undefined) {
            // Restore from the persisted Bond: a completed quest stays completed
            // across reloads/restarts.
            entry = { status: 'ACTIVE', rewardGiven: false, bondCreated: false };
            if (npcId !== null && questCompleted(npcId, playerId)) {
                entry.status = 'COMPLETED';
                entry.bondCreated = true;
            }
            questLedger.put(ledgerKey(npcId, playerId), entry);
        }
        return entry;
    }

    // ---- promotion condition: mystia:lamprey_quest ----
    var promoReg = CreatureChatEvents.registerPromotionCondition(
        'mystia', 'lamprey_quest', 'COUNTER',
        '累计赠送生八目鳗 16 条（PLAY-1）', 1, REQUIRED_LAMPREY,
        function (ctx) {
            if (!isMystia(ctx.npcId())) {
                return JSON.stringify({ current: 0, required: REQUIRED_LAMPREY,
                    satisfied: false, note: 'not mystia' });
            }
            var given = lampreyGiven(ctx.npcId(), ctx.playerId());
            console.info('[cchat-mystia] evaluator npc=' + ctx.npcId() + ' player='
                    + ctx.playerId() + ' given=' + given);
            var satisfied = given >= REQUIRED_LAMPREY;
            return JSON.stringify({ current: given, required: REQUIRED_LAMPREY,
                satisfied: satisfied, note: satisfied ? '够啦！' : '还需要 ' + (REQUIRED_LAMPREY - given) + ' 条' });
        }
    );
    console.info('[cchat-mystia] registerPromotionCondition: ' + promoReg.isSuccess());

    // ---- EVENT-1: first promotion -> reward + bond (automatic two-phase) ----
    function completeQuestFor(player, npcId, playerId) {
        let entry = ledger(npcId, playerId);
        if (entry.status === 'COMPLETED') return;
        entry.status = 'REWARD_PENDING';
        questLedger.put(ledgerKey(npcId, playerId), entry);
        // Reward once (if not yet given) into the player inventory.
        if (!entry.rewardGiven && player !== null) {
            try {
                let stack = Item.of(REWARD_ITEM, 1);
                if (!player.getInventory().add(stack)) {
                    player.dropItem(stack, false);
                }
                entry.rewardGiven = true;
            } catch (err) {
                console.info('[cchat-mystia] reward failed: ' + err);
            }
        }
        // Bond once (idempotent via sourceKey).
        if (!entry.bondCreated) {
            try {
                var bond = CreatureChatEvents.upsertBond(
                    npcId, playerId, QUEST_ID, BOND_KIND, BOND_STATEMENT);
                if (bond.isSuccess()) {
                    entry.bondCreated = true;
                } else {
                    console.info('[cchat-mystia] bond rejected: ' + bond.getMessage());
                }
            } catch (err) {
                console.info('[cchat-mystia] bond failed: ' + err);
            }
        }
        if (entry.rewardGiven && entry.bondCreated) {
            entry.status = 'COMPLETED';
            console.info('[cchat-mystia] quest COMPLETED for ' + playerId
                    + ': reward + bond applied');
        } else {
            console.info('[cchat-mystia] REWARD_PENDING for ' + playerId
                    + ': reward=' + entry.rewardGiven + ' bond=' + entry.bondCreated);
        }
        questLedger.put(ledgerKey(npcId, playerId), entry);
    }

    CreatureChatEvents.onFriendshipChanged(function (event) {
        try {
            if (!isMystia(event.getEntityId())) return;
            if (!(event.getPrevious() < 2 && event.getCurrent() >= 2)) return;
            if (event.getAuthority() !== 'POLICY_ENFORCED') return;
            if (event.getSource() !== 'PROMOTION') return;
            let entry = ledger(event.getEntityId(), event.getPlayerId());
            if (entry.status === 'COMPLETED') return;
            console.info('[cchat-mystia] quest completed by ' + event.getPlayerId()
                    + ' (friendship ' + event.getPrevious() + ' -> ' + event.getCurrent() + ')');
            // Apply reward + bond immediately; the command stays as a retry-safe
            // fallback for the other half if a crash interrupts this handler.
            completeQuestFor(event.getPlayer(), event.getEntityId(), event.getPlayerId());
        } catch (err) {
            console.info('[cchat-mystia] event handler error: ' + err);
        }
    });

    // Persisted completion flag: the quest Bond survives reloads (script
    // memory does not), so reloading must not resurrect the fragment.
    function questCompleted(npcId, playerId) {
        try {
            return CreatureChatEvents.hasBond(npcId, playerId, QUEST_ID);
        } catch (err) {
            console.info('[cchat-mystia] hasBond failed: ' + err);
            return false;
        }
    }

    // ---- PROMPT-3: worrying fragment while the quest is open (player dimension) ----
    var fragReg = CreatureChatEvents.registerPersonaFragment(
        'mystia', 'lamprey_worry',
        '你正在为找不到足够的八目鳗发愁',
        function (ctx) {
            if (!isMystia(ctx.npcId())) return false;
            return !questCompleted(ctx.npcId(), ctx.playerId());
        }
    );
    console.info('[cchat-mystia] registerPersonaFragment: ' + fragReg.isSuccess());

    // ---- command: /cchat_mystia_quest <player> ----
    // Rewards and bond are applied by the command so the two-phase completion
    // is observable and retry-safe (re-running after a crash completes the
    // missing half without duplicating).
    ServerEvents.commandRegistry(function (event) {
        var commands = event.getCommands();
        var args = event.getArguments();
        event.register(
            commands.literal('cchat_mystia_quest')
                .requires(function (src) { return src.hasPermission(2); })
                .then(commands.argument('npc', args.ENTITY.create(event))
                    .executes(function (ctx) {
                        try {
                            var selector = ctx.getArgument('npc', EntitySelectorClass);
                            var npc = selector.findSingleEntity(ctx.getSource());
                            let player = ctx.source.getPlayer();
                            if (player === null) return 0;
                            var npcId = String(npc.uuid);
                            var playerId = String(player.uuid);
                            // players map keys are the display name (with
                            // formatting codes), same as the runtime writer.
                            var playerName = player.getDisplayName().getString();
                            var identity = CreatureChatEvents.getNpcIdentity(npcId);
                            console.info('[cchat-mystia] command identity npc=' + npcId
                                    + ' ' + identity);
                            if (!identity.matches(NPC_ENTITY_TYPE, NPC_MODEL_ID)) {
                                player.sendSystemMessage(Component.literal(
                                    '[cchat-mystia] target is not Mystia'));
                                return 1;
                            }
                            let entry = ledger(npcId, playerId);
                            if (entry.status === 'COMPLETED') {
                                player.sendSystemMessage(Component.literal(
                                    '[cchat-mystia] quest already completed for this player'));
                                return 1;
                            }
                            // P1 fix: the lamprey condition is enforced before any
                            // reward — a player who reached friendship >= 2 through
                            // other sources must not skip the quest condition.
                            var given = lampreyGiven(npcId, playerId);
                            if (given < REQUIRED_LAMPREY) {
                                player.sendSystemMessage(Component.literal(
                                    '[cchat-mystia] not enough lamprey: ' + given
                                    + '/' + REQUIRED_LAMPREY + ' (current pool stock)'));
                                return 1;
                            }
                            // Friendship auto-promotion: grant friendship 2 through
                            // the behavior path (which re-checks the gate). This
                            // fires EVENT-1, whose handler completes reward + bond
                            // automatically. The result is checked so the message
                            // never claims success when the gate rejected it.
                            let current = CreatureChatEvents.getFriendshipLevel(npcId, playerName);
                            console.info('[cchat-mystia] current friendship=' + current
                                    + ' playerName=[' + playerName + ']');
                            if (current < 2) {
                                var promoted = CreatureChatEvents.setFriendshipLevel(player, npcId, 2);
                                if (!promoted) {
                                    player.sendSystemMessage(Component.literal(
                                        '[cchat-mystia] promotion rejected; check lamprey progress and logs'));
                                    return 0;
                                }
                                player.sendSystemMessage(Component.literal(
                                    '[cchat-mystia] friendship raised to 2 (quest condition met)'));
                                return 1;
                            }
                            completeQuestFor(player, npcId, playerId);
                            return 1;
                        } catch (err) {
                            console.info('[cchat-mystia] command error: ' + err);
                            return 0;
                        }
                    }))
        );
    });
})();





