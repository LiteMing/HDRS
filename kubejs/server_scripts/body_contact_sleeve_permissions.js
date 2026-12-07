// requires: mmdskin
;(function () {
    var Permissions = Java.loadClass('com.shiroha.mmdskin.api.BodyManipulationApi')
    var Models = Java.loadClass('com.shiroha.mmdskin.api.ModelStateApi')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var Uuid = Java.loadClass('net.minecraft.commands.arguments.UuidArgument')
    var Word = Java.loadClass('com.mojang.brigadier.arguments.StringArgumentType')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var owner = 'rest:reimu_left_sleeve'
    var model = '博麗霊夢 ver3.00 · 触摸与战损'

    function run(ctx, operation) {
        var source = ctx.getSource(), player = source.getPlayerOrException()
        var target = source.getLevel().getEntity(Uuid.getUuid(ctx, 'target'))
        var binding = target instanceof Living && Models.getState(target)
        if (!binding || String(binding.modelId()) !== model) {
            source.sendFailure(Component.literal('目标需要绑定灵梦的触摸与战损模型。'))
            return 0
        }
        var mode = String(Word.getString(ctx, 'mode'))
        if (mode !== 'allow' && mode !== 'deny') {
            source.sendFailure(Component.literal('权限值请用 allow 或 deny。'))
            return 0
        }
        var allow = mode === 'allow', ok
        if (operation === 'alt') {
            ok = Permissions.setAltAllowed(owner, player, target, model, '衣装·左袖放宽', allow)
        } else if (operation === 'pull') {
            ok = Permissions.setPullAllowed(owner, player, target, model, 'rest:reimu_clothes', 'left_sleeve', allow)
        } else {
            ok = Permissions.setRemovalAllowed(owner, player, target, model, 'rest:reimu_remove_left_sleeve', allow)
        }
        if (!ok) {
            source.sendFailure(Component.literal('未能更新左袖权限。'))
            return 0
        }
        source.sendSuccess(function () {
            return Component.literal('灵梦左袖 ' + operation + ' · ' + mode)
        }, false)
        return 1
    }

    ServerEvents.commandRegistry(function (event) {
        var C = event.commands
        var target = C.argument('target', Uuid.uuid())
        ;['alt', 'pull', 'remove'].forEach(function (operation) {
            target.then(C.literal(operation)
                .then(C.argument('mode', Word.word()).executes(function (ctx) { return run(ctx, operation) })))
        })
        event.register(C.literal('reimu_left_sleeve')
            .requires(function (source) { return source.hasPermission(2) }).then(target))
    })
})()
