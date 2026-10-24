// priority: 96
// SPDX-License-Identifier: AGPL-3.0-or-later
// Standard transport for Scene choice nodes. The Scene runtime owns answers,
// player/context validation, deadlines and branch execution.
(function () {
    function create(options) {
        options = options || {};
        var Component, style, ClickEvent, action;
        try {
            Component = Java.loadClass('net.minecraft.network.chat.Component');
            ClickEvent = Java.loadClass('net.minecraft.network.chat.ClickEvent');
            action = Java.loadClass('net.minecraft.network.chat.ClickEvent$Action').RUN_COMMAND;
            style = Java.loadClass('net.minecraft.network.chat.Style').EMPTY.withUnderlined(true);
            Component.literal('').setStyle(style.withClickEvent(new ClickEvent(action, '/')));
        } catch (error) {
            console.warn('[Scene choice] FLOW_CHOICE_API_UNAVAILABLE: ' + String(error.message || error));
            return { offerChoice: null };
        }
        function player(uuid) {
            if (options.player) return options.player(uuid);
            var director = global.cchatDirectorRuntime;
            var UUID = Java.loadClass('java.util.UUID');
            var recipient = director && director.server().getPlayerList().getPlayer(UUID.fromString(String(uuid)));
            if (!recipient) throw new Error('PLAYER_UNAVAILABLE');
            return recipient;
        }
        return { offerChoice: function (request) {
            var recipient = player(request.player_uuid);
            var messages = request.options.map(function (option) {
                var command = '/cchat_script scene-choice ' + request.scene_run_id + ' ' + request.node_id + ' ' + option.id;
                return Component.literal(String(option.name)).setStyle(style.withClickEvent(new ClickEvent(action, command)));
            });
            recipient.sendSystemMessage(Component.literal(request.prompt));
            messages.forEach(function (message) { recipient.sendSystemMessage(message); });
            return true; // Transport submission, never a display/read acknowledgement.
        } };
    }
    global.CchatSceneChoice = { create: create };

    ServerEvents.commandRegistry(function (event) {
        var C = event.commands, A = event.arguments;
        var Component = Java.loadClass('net.minecraft.network.chat.Component');
        var registerSub = function(name, builder) {
            if (typeof global.registerCchatScriptSubcommand === 'function') {
                global.registerCchatScriptSubcommand(name, builder);
            } else {
                global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders || [];
                global.cchatScriptSubcommandBuilders.push({ name: name, builder: builder });
            }
        };

        function buildChoiceBranch(builder) {
            return builder
                .then(C.argument('run', A.STRING.create(event))
                    .then(C.argument('node', A.STRING.create(event))
                        .then(C.argument('option', A.STRING.create(event))
                            .executes(function (ctx) {
                                try {
                                    if (!ctx.source.player) throw new Error('FLOW_CHOICE_PLAYER_REQUIRED');
                                    var runtime = global.cchatSceneRuntime, director = global.cchatDirectorRuntime;
                                    if (!runtime || !director) throw new Error('SCENE_IMPLEMENTATION_UNAVAILABLE');
                                    var result = runtime.choose(String(A.STRING.getResult(ctx, 'run')), String(A.STRING.getResult(ctx, 'node')),
                                        String(A.STRING.getResult(ctx, 'option')), director.entityId(ctx.source.player));
                                    // Installed KubeJS exposes sendSuccess(Component, boolean), not the vanilla Supplier overload.
                                    ctx.source.sendSuccess(Component.literal('已选择：' + result.name), false);
                                    return 1;
                                } catch (error) {
                                    ctx.source.sendFailure(Component.literal(String(error.message || error)));
                                    return 0;
                                }
                            }))));
        }

        registerSub('scene-choice', function (rootNode, Commands, Arguments, ev) {
            rootNode.then(buildChoiceBranch(Commands.literal('scene-choice')));
            rootNode.then(buildChoiceBranch(Commands.literal('scene_choice')));
        });
    });
})();
