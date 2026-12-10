// requires: mmdskin
// Per-garment touch permissions (loosen with alt, pull, take off with ctrl) for the model a target is bound to.
// Nothing here knows a model: the garment comes from the model's garment semantics (unified id, e.g. sleeve_left),
// its loosen/hide morphs from the semantics or the model's battle damage config, the wear profile from that
// config's clothesProfileIds, and the take-off rule from the profile transition that sets the garment's hide morph.
//   /garment_permission <target> <garment> <alt|pull|remove> <allow|deny>
//   /reimu_left_sleeve <target> <alt|pull|remove> <allow|deny>     (kept: the left sleeve, as before)
;(function () {
    var Permissions = Java.loadClass('com.shiroha.mmdskin.api.BodyManipulationApi')
    var Models = Java.loadClass('com.shiroha.mmdskin.api.ModelStateApi')
    var Living = Java.loadClass('net.minecraft.world.entity.LivingEntity')
    var Uuid = Java.loadClass('net.minecraft.commands.arguments.UuidArgument')
    var Word = Java.loadClass('com.mojang.brigadier.arguments.StringArgumentType')
    var Component = Java.loadClass('net.minecraft.network.chat.Component')
    var GARMENT = /^[a-z_]{3,32}(?:#[2-9])?$/

    function own(obj, key) { return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null }
    function sameSet(a, b) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(function (x) { return b.indexOf(x) >= 0 })
    }
    function profileJson(id) {
        var m = /^([a-z0-9_.-]+):([a-z0-9_./-]+)$/.exec(String(id || ''))
        if (!m || m[2].indexOf('..') >= 0) return null
        try {
            var text = JsonIO.readString('kubejs/data/' + m[1] + '/mmd_body_profiles/' + m[2] + '.json')
            return text ? JSON.parse(String(text)) : null
        } catch (missing) { return null }
    }

    // {model, profile, part, loosen, removeRule} for one garment of a model, or {error}.
    function resolve(model, garmentId) {
        var lib = global.restGarments, semantics = lib && lib.readSemantics(model)
        var garment = semantics && own(semantics.garments, garmentId)
        var damage = global.restBattleDamage && typeof global.restBattleDamage.modelConfig === 'function'
            ? global.restBattleDamage.modelConfig(model) : null
        if (!garment && !damage) return {error: '目标模型没有衣物语义：先运行 /cchat_script model_semantics annotate。'}
        // The battle damage part of this garment: the unified id itself, a part listing it as alias, or the
        // part with the same materials.
        var partId = null, part = null
        if (damage) Object.keys(damage.parts).forEach(function (id) {
            var p = damage.parts[id]
            if (partId) return
            if (id === garmentId || (p.aliases || []).indexOf(garmentId) >= 0 ||
                    (garment && sameSet(p.materials, garment.materials))) { partId = id; part = p }
        })
        var loosen = garment && garment.morphs && garment.morphs.loosen && garment.morphs.loosen[0] ||
            (damage && partId && own(damage.loosenMorphs, partId)) || null
        var hide = garment && garment.morphs && garment.morphs.hide || (part && part.hideMorph) || null
        var profiles = damage && Array.isArray(damage.clothesProfileIds) ? damage.clothesProfileIds : []
        for (var i = 0; i < profiles.length; i++) {
            var json = profileJson(profiles[i])
            var rule = json && (json.transitions || []).filter(function (t) {
                return t && t.gesture === 'ctrl' && t.set_morph && t.set_morph.name === hide && typeof t.part === 'string'
            })[0]
            if (rule) return {profile: profiles[i], part: rule.part, loosen: loosen, removeRule: rule.id}
        }
        return {profile: profiles[0] || null, part: null, loosen: loosen, removeRule: null}
    }

    function run(ctx, operation, garmentId, owner) {
        var source = ctx.getSource(), player = source.getPlayerOrException()
        var target = source.getLevel().getEntity(Uuid.getUuid(ctx, 'target'))
        var binding = target instanceof Living && Models.getState(target)
        if (!binding) { source.sendFailure(Component.literal('目标需要绑定 MMD 模型。')); return 0 }
        if (!GARMENT.test(garmentId)) { source.sendFailure(Component.literal('衣物请用统一 id，例如 sleeve_left。')); return 0 }
        var model = String(binding.modelId()), mode = String(Word.getString(ctx, 'mode'))
        if (mode !== 'allow' && mode !== 'deny') { source.sendFailure(Component.literal('权限值请用 allow 或 deny。')); return 0 }
        var found = resolve(model, garmentId), allow = mode === 'allow', ok = false
        if (found.error) { source.sendFailure(Component.literal(found.error)); return 0 }
        if (operation === 'alt') ok = !!found.loosen && Permissions.setAltAllowed(owner, player, target, model, found.loosen, allow)
        else if (operation === 'pull') ok = !!found.profile && !!found.part &&
            Permissions.setPullAllowed(owner, player, target, model, found.profile, found.part, allow)
        else ok = !!found.removeRule && Permissions.setRemovalAllowed(owner, player, target, model, found.removeRule, allow)
        if (!ok) { source.sendFailure(Component.literal('未能更新 ' + garmentId + ' 的 ' + operation + ' 权限（该模型的这件衣物没有对应的形态键或穿脱规则）。')); return 0 }
        source.sendSuccess(function () { return Component.literal(garmentId + ' ' + operation + ' · ' + mode) }, false)
        return 1
    }

    ServerEvents.commandRegistry(function (event) {
        var C = event.commands
        var target = C.argument('target', Uuid.uuid()), legacy = C.argument('target', Uuid.uuid())
        var garment = C.argument('garment', Word.string())
        ;['alt', 'pull', 'remove'].forEach(function (operation) {
            garment.then(C.literal(operation).then(C.argument('mode', Word.word()).executes(function (ctx) {
                var id = String(Word.getString(ctx, 'garment'))
                return run(ctx, operation, id, 'rest:garment_permission/' + id)
            })))
            // The owner key of the old command, so permissions it granted stay the same grant.
            legacy.then(C.literal(operation).then(C.argument('mode', Word.word()).executes(function (ctx) {
                return run(ctx, operation, 'sleeve_left', 'rest:reimu_left_sleeve')
            })))
        })
        target.then(garment)
        event.register(C.literal('garment_permission').requires(function (source) { return source.hasPermission(2) }).then(target))
        event.register(C.literal('reimu_left_sleeve').requires(function (source) { return source.hasPermission(2) }).then(legacy))
    })
    global.restGarmentPermissions = {resolve: resolve}
})()
