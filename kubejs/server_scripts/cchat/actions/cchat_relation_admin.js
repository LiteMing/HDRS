// priority: -1
// requires: creaturechat
;(function () {
    var Mob = Java.loadClass('net.minecraft.world.entity.Mob')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var labels = {affection:'好感', trust:'信赖', mood:'气氛'}

    function fail(source, text) {
        source.sendFailure(Component.literal(text))
        return 0
    }

    function run(ctx, args, operation, metric, explicitNpc, explicitPlayer) {
        var source = ctx.getSource()
        var executor = source.getPlayer()
        var player = explicitPlayer ? args.PLAYER.getResult(ctx,'player') : executor
        if (!player) return fail(source,'请指定 NPC 和玩家。')

        var npc = explicitNpc ? args.ENTITY.getResult(ctx,'npc') : executor.rayTrace(12,false).entity
        if (!(npc instanceof Mob) || !npc.isAlive())
            return fail(source,'请对准一个存活的 NPC，或指定一个 NPC 实体选择器。')

        var book = global.restRelationship
        if (!book) return fail(source,'ReSt 关系账本未加载。')
        var npcId = String(npc.uuid), playerId = String(player.uuid)
        var stats = book.read(npc,playerId,Number(npc.level.getTime()),operation !== 'get')
        var previous
        if (metric) {
            previous = stats[metric]
            var value = Number(args.DOUBLE.getResult(ctx,'value')), key = 'rest:' + metric
            var actual = operation === 'set'
                ? CreatureChatEvents.setRelationMetric(npcId,playerId,key,value)
                : CreatureChatEvents.addRelationMetric(npcId,playerId,key,value)
            if (actual == null) return fail(source,'未能更新' + labels[metric] + '。')
            book.notifyChange(npc,playerId,stats)
            stats[metric] = Number(actual)
        }

        var values = Object.keys(labels).map(function (field) {
            var changed = field === metric && previous !== stats[field]
            return labels[field] + ' ' + (changed ? previous + ' → ' : '') + stats[field]
        })
        var pair = npc.getDisplayName().getString() + ' 对 ' + player.getName().getString()
        source.sendSuccess(Component.literal(pair + '：' + values.join('，')),false)
        return 1
    }

    function buildCommand(root, commands, args, event) {
        function targets(node, operation, metric) {
            return node.executes(function (ctx) { return run(ctx,args,operation,metric,false,false) })
                .then(commands.argument('npc',args.ENTITY.create(event))
                    .executes(function (ctx) { return run(ctx,args,operation,metric,true,false) })
                    .then(commands.argument('player',args.PLAYER.create(event))
                        .executes(function (ctx) { return run(ctx,args,operation,metric,true,true) })))
        }

        var branch = commands.literal('relation')
            .requires(function (source) { return source.hasPermission(2) })
            .executes(function (ctx) {
                ctx.getSource().sendSuccess(Component.literal(
                    '/cchat_script relation get [NPC [玩家]]\n' +
                    '/cchat_script relation set|add <affection|trust|mood> <数值> [NPC [玩家]]\n' +
                    '默认使用准星指向的 NPC 和执行者。好感、信赖为 0～100，气氛为 -50～100。'),false)
                return 1
            })
            .then(targets(commands.literal('get'),'get',null))
        ;['set','add'].forEach(function (operation) {
            var edit = commands.literal(operation)
            Object.keys(labels).forEach(function (metric) {
                edit.then(commands.literal(metric)
                    .then(targets(commands.argument('value',args.DOUBLE.create(event)),operation,metric)))
            })
            branch.then(edit)
        })
        root.then(branch)
    }

    global.registerCchatScriptSubcommand('relation',buildCommand)
    CreatureChatEvents.onScriptUnload(function () {
        global.cchatScriptSubcommandBuilders = global.cchatScriptSubcommandBuilders.filter(function (entry) {
            return entry.builder !== buildCommand
        })
    })
})()
