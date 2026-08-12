// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// PERCEPTION-1 SMOKE FIXTURE - NOT a product feature. Place in kubejs/server_scripts/.
//
// Verifies the PerceptionFixture base model end-to-end through the JSON script
// boundary (KubeJS 6/Rhino cannot convert JS objects into Java maps reliably):
//   1. registerPerceptionProducer('cchat:smoke', 'P1_LOCAL_ENHANCED', ttl)
//   2. /cchat_perception_smoke <npc> -> emits a fixture to the REAL npcId
//   3. logs acceptance + snapshot readback for the same npcId
//   4. logs whether the fixture is visible to the executing player
//   5. talking to the NPC afterwards should include the [Perception fixtures]
//      section in the prompt (verified by asking the NPC what it observed).
(function () {
    var EntitySelectorClass = Java.loadClass('net.minecraft.commands.arguments.selector.EntitySelector');

    var PRODUCER = 'cchat:smoke';
    var TTL_MS = 60000;

    // 1. Register the producer (KubeJS owner; reload clears it).
    var reg = CreatureChatEvents.registerPerceptionProducer(PRODUCER, 'P1_LOCAL_ENHANCED', TTL_MS);
    console.info('[cchat-perception] registerPerceptionProducer ' + PRODUCER + ': ' + reg.isSuccess());

    // 2. Command: emit a fixture for the targeted REAL NPC.
    ServerEvents.commandRegistry(function (event) {
        var commands = event.getCommands();
        var args = event.getArguments();
        event.register(
            commands.literal('cchat_perception_smoke')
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
                            var now = Date.now();

                            // Emit via the JSON boundary entry.
                            var fixtureJson = JSON.stringify({
                                fixtureId: 'smoke-' + now,
                                producer: PRODUCER,
                                subject: { type: 'entity', id: 'minecraft:wolf' },
                                observerNpcId: npcId,
                                playerId: playerId,
                                observedAt: now,
                                expiresAt: 0,
                                dimension: 'minecraft:overworld',
                                bounds: { x: Math.round(player.x), y: Math.round(player.y),
                                          z: Math.round(player.z), radius: 16 },
                                authority: 'P1_LOCAL_ENHANCED',
                                confidence: 0.9,
                                summary: '一只狼趴在云杉树旁，尾巴在摇晃。',
                                payload: { name: 'Spot', color: 'grey' },
                                attachments: [],
                                causalRoot: 'smoke-turn-1'
                            });
                            console.info('[cchat-perception] emitting to npc=' + npcId
                                    + ' player=' + playerId + ' json=' + fixtureJson);
                            var emitted = CreatureChatEvents.emitPerceptionFixture(npcId, fixtureJson);
                            console.info('[cchat-perception] emit success=' + emitted.isSuccess()
                                    + ' msg=' + emitted.getMessage());
                            player.sendSystemMessage(Component.literal(
                                '[cchat-perception] emit ' + (emitted.isSuccess() ? 'OK' : 'FAILED: ' + emitted.getMessage())));

                            // 3. Snapshot readback for the same npcId, as this player.
                            var visible = CreatureChatEvents.listPerceptionFixturesForPlayer(npcId, playerId);
                            console.info('[cchat-perception] visible-to-player snapshot size=' + visible.size());
                            var vit = visible.iterator();
                            while (vit.hasNext()) {
                                var f = vit.next();
                                console.info('[cchat-perception]   visible fixture producer=' + f.producer()
                                        + ' subject=' + f.subject().type() + ':' + f.subject().id()
                                        + ' summary=' + f.summary() + ' expiresAt=' + f.expiresAt());
                            }
                            // All-scope view for diagnostics.
                            var all = CreatureChatEvents.listPerceptionFixtures(npcId);
                            console.info('[cchat-perception] all-scope snapshot size=' + all.size());
                            return 1;
                        } catch (err) {
                            var msg = '[cchat-perception] command error: ' + err;
                            console.info(msg);
                            if (typeof player !== 'undefined' && player !== null) {
                                player.sendSystemMessage(Component.literal(msg));
                            }
                            return 0;
                        }
                    }))
        );
    });
})();

