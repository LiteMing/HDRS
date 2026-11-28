// GL 妖精翅膀：KJS 只注册物品和装备属性，漂浮物理由 YH floating 效果负责。
// 新增或修改此文件后需完整重启；服务端效果刷新脚本可 /reload。
(() => {
    StartupEvents.registry('item', event => {
        event.create('fairy_wings')
            .displayName(Text.translatable('item.kubejs.fairy_wings'))
            .maxStackSize(1)
            .rarity('uncommon')
            .texture('kubejs:item/fairy_wings');
    });

    if (!Platform.isLoaded('curios')) return;
    const Registry = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries');
    const Attributes = Java.loadClass('net.minecraft.world.entity.ai.attributes.Attributes');
    const Modifier = Java.loadClass('net.minecraft.world.entity.ai.attributes.AttributeModifier');
    const Operation = Java.loadClass('net.minecraft.world.entity.ai.attributes.AttributeModifier$Operation');

    ForgeEvents.onEvent('top.theillusivec4.curios.api.event.CurioAttributeModifierEvent', event => {
        if (String(event.getSlotContext().identifier()) !== 'back') return;
        const stack = event.getItemStack();
        if (String(Registry.ITEM.getKey(stack.getItem())) !== 'kubejs:fairy_wings') return;
        // 1.21 ADD_MULTIPLIED_BASE 对应 1.20.1 MULTIPLY_BASE；不改基础最大生命值。
        event.addModifier(Attributes.MAX_HEALTH,
            new Modifier(event.getUuid(), 'kubejs:fairy_wings', -0.5, Operation.MULTIPLY_BASE));
    });

    ForgeEvents.onEvent('top.theillusivec4.curios.api.event.CurioChangeEvent', event => {
        if (String(event.getIdentifier()) !== 'back') return;
        if (typeof global.yhFairyWingsRefreshPlayer === 'function') {
            global.yhFairyWingsRefreshPlayer(event.getEntity());
        }
    });
})();
