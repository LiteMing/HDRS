// 每秒刷新 40 tick 的漂浮 I，脱下后自然到期，不移除其他来源的同名效果。
(() => {
    const Curios = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
    const Registry = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries');
    const Registries = Java.loadClass('net.minecraftforge.registries.ForgeRegistries');
    const ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    const Effect = Java.loadClass('net.minecraft.world.effect.MobEffectInstance');
    let floating;
    let checked = false;

    function refresh(player) {
        if (!player || player.level.isClientSide() || !player.isAlive() || player.isSpectator()) return;
        const inventory = Curios.getCuriosInventory(player).resolve().orElse(null);
        if (!inventory) return;
        const back = inventory.getCurios().get('back');
        if (!back) return;
        const stacks = back.getStacks();
        let equipped = false;
        for (let index = 0; index < stacks.getSlots(); index++) {
            const stack = stacks.getStackInSlot(index);
            if (!stack.isEmpty() && String(Registry.ITEM.getKey(stack.getItem())) === 'kubejs:fairy_wings') {
                equipped = true;
                break;
            }
        }
        if (!equipped) return;
        if (!checked) {
            checked = true;
            floating = Registries.MOB_EFFECTS.getValue(new ResourceLocation('youkaishomecoming', 'floating'));
            if (!floating) console.warn('[Fairy Wings] 需要含 floating 效果的 YH 0.38.0，翅膀暂不授予漂浮。');
        }
        if (floating) player.addEffect(new Effect(floating, 40, 0, true, false, true));
    }

    global.yhFairyWingsRefreshPlayer = refresh;
    ServerEvents.tick(event => {
        if (event.server.tickCount % 20 === 0) event.server.players.forEach(player => refresh(player));
    });
})();
