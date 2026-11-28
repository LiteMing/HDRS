// AUI pages can replace shared console; retain the native KubeJS logger.
const smartKeyClientLog = (typeof console !== 'undefined' ? console : null);
let SmartKeyPrompts = null;
try {
    SmartKeyPrompts = Java.loadClass("com.mafuyu404.smartkeyprompts.SmartKeyPrompts");
} catch (ignored) {}

const CuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
ClientEvents.tick(event => {
    if (!SmartKeyPrompts) return;
    let Utils = Java.loadClass("com.mafuyu404.smartkeyprompts.init.Utils");
    if(!Client.paused){
    const { player } = event;
    const curiosHandler = CuriosApi.getCuriosHelper()
        .getCuriosHandler(player)
        .resolve().orElse(null);
    if (!curiosHandler) {
        smartKeyClientLog.log("无法获取 Curios 处理器！");
        return;
    }
// Lock-on and classic camera hints live in yh_classic_camera_prompts.js.
    // if (["key.left", "key.right", "key.forward", "key.back"].map(desc => Utils.isKeyPressedOfDesc(desc)).includes(true)) {
    //     SmartKeyPrompts.show("parcool", "key.parcool.Dodge");
    // }
    // if (!player.onGround() && !player.isInWater()) {
    //     SmartKeyPrompts.show("parcool", "key.parcool.Breakfall");
    //     SmartKeyPrompts.show("parcool", "key.parcool.ClingToCliff");
             
    // }
    // if (player.isSprinting()) {
    //     SmartKeyPrompts.show("parcool", "key.parcool.FastRun");
    // }
    // if (Utils.isKeyPressedOfDesc("key.parcool.FastRun")) {
    //     SmartKeyPrompts.show("parcool", Utils.getKeyByDesc("key.parcool.Dodge"));
    //     SmartKeyPrompts.custom("parcool", Utils.getKeyByDesc("key.sneak"), "parcool.action.CatLeap");
    // }
    if(player.isFallFlying()){
    if(player.isRolling){
SmartKeyPrompts.custom("do_a_barrel_roll", Utils.getKeyByDesc("key.do_a_barrel_roll.toggle_enabled"), "关闭桶滚飞行");
    }
    else{SmartKeyPrompts.custom("do_a_barrel_roll", Utils.getKeyByDesc("key.do_a_barrel_roll.toggle_enabled"), "开启桶滚飞行");}
}        
     const boosterHandler = curiosHandler.getCurios().get("booster");
  
        const boosterStack = boosterHandler.getStacks().getStackInSlot(0);
        if (!boosterStack.isEmpty()&&!player.onGround()) {
            var boosterGliding = player.isFallFlying();
            var boosterNbt = boosterStack.getNbt();
            var boosterPushing = boosterGliding && boosterNbt && Number(boosterNbt.Active) === 1;
            var boosterHint = boosterPushing ? "方向键翻滚 / 松开停推"
                : boosterGliding ? "按住推进 / 方向＋短按闪避" : "按住推进";
            SmartKeyPrompts.custom("yh_booster", Utils.getKeyByDesc("key.kubejs.booster"), boosterHint);
            if (boosterPushing && player.abilities.mayfly) {
                SmartKeyPrompts.custom("yh_booster", Utils.getKeyByDesc("key.jump"), "按住，松推进键转飞行");
            }
        }
}
});
