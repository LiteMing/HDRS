// priority: 96
// SPDX-License-Identifier: AGPL-3.0-or-later
// Standard transport for Scene choice nodes. The Scene runtime owns answers,
// player/context validation, deadlines and branch execution.
(function () {
    function create(options) {
        options = options || {};
        var helper;
        try { helper = options.transport || Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'); }
        catch (error) { console.warn('[Scene choice] FLOW_CHOICE_API_UNAVAILABLE: ' + String(error.message || error)); return { offerChoice: null, closeChoice: null }; }
        function send(request, open) {
            var result = open ? helper.showSceneChoice(JSON.stringify(request)) : helper.closeSceneChoice(JSON.stringify(request));
            if (!result || !result.isSuccess()) {
                var reason = result && String(result.getMessage()) || 'FLOW_CHOICE_API_UNAVAILABLE';
                if (!open && reason === 'PLAYER_UNAVAILABLE') return true;
                throw new Error(reason);
            }
            return true; // Submission only. Scene runtime owns eligibility, deadlines and branch selection.
        }
        return { offerChoice: function (request) { return send(request, true); },
            closeChoice: function (request) { return send(request, false); } };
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
