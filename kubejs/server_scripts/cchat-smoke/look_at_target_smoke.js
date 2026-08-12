// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// PERCEPTION-2 SMOKE FIXTURE - NOT a product feature. Place in kubejs/server_scripts/.
//
// /cchat_look_smoke <npc> - share the executing player's LOOK_AT_TARGET to a
// real NPC. The server re-raycasts from the player's eyes (client hint is
// 'MISS' here: the command does not carry a target), compiles a bounded
// fixture and logs the result. Talking to the NPC afterwards should include
// the [Perception fixtures] section describing what the player pointed at.
//
// Verify:
//   1. aim at a block -> share -> NPC names the block and its position
//   2. aim at a named wolf -> share -> NPC describes the wolf (type/name)
//   3. aim at air -> share -> NO_TARGET (stable failure, no fixture)
//   4. too far NPC -> OUT_OF_RANGE
//   5. after 10s TTL the fixture disappears from the prompt
(function () {
    var EntitySelectorClass = Java.loadClass('net.minecraft.commands.arguments.selector.EntitySelector');
    var LookAtTargetServiceClass = Java.loadClass('com.owlmaddie.perception.target.LookAtTargetService');

    ServerEvents.commandRegistry(function (event) {
        var commands = event.getCommands();
        var args = event.getArguments();
        event.register(
            commands.literal('cchat_look_smoke')
                .requires(function (src) { return src.hasPermission(2); })
                .then(commands.argument('npc', args.ENTITY.create(event))
                    .executes(function (ctx) {
                        let player = null;
                        try {
                            var selector = ctx.getArgument('npc', EntitySelectorClass);
                            var npc = selector.findSingleEntity(ctx.getSource());
                            player = ctx.source.getPlayer();
                            if (player === null) return 0;
                            var npcId = String(npc.uuid);
                            console.info('[cchat-look] sharing player look to npc=' + npcId);

                            var result = LookAtTargetServiceClass.share(
                                player, npcId,
                                'MISS',    // client kind: command carries no hint
                                '',        // client entity id
                                0, 0, 0    // client block pos (advisory)
                            );
                            console.info('[cchat-look] code=' + result.code()
                                    + ' success=' + result.isSuccess()
                                    + ' msg=' + result.message());
                            if (result.isSuccess()) {
                                var f = result.fixture();
                                console.info('[cchat-look] fixture producer=' + f.producer()
                                        + ' subject=' + f.subject().type() + ':' + f.subject().id()
                                        + ' playerId=' + f.playerId()
                                        + ' summary=' + f.summary());
                                player.sendSystemMessage(Component.literal(
                                    '[cchat-look] OK: ' + f.summary()));
                            } else {
                                player.sendSystemMessage(Component.literal(
                                    '[cchat-look] ' + result.code() + ': ' + result.message()));
                            }
                            return 1;
                        } catch (err) {
                            var msg = '[cchat-look] command error: ' + err;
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

