let SmartKeyPrompts = Java.loadClass("com.mafuyu404.smartkeyprompts.SmartKeyPrompts");

const CuriosApi = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
ClientEvents.tick(event => {
    let Utils = Java.loadClass("com.mafuyu404.smartkeyprompts.init.Utils");
    if(!Client.paused){
    const { player } = event;
    const curiosHandler = CuriosApi.getCuriosHelper()
        .getCuriosHandler(player)
        .resolve().orElse(null);
    if (!curiosHandler) {
        console.log("无法获取 Curios 处理器！");
        return;
    }
SmartKeyPrompts.custom("lock_on", Utils.getKeyByDesc("key.lockon.lock_on"), "开启/关闭锁定");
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
const spellcardHandler = curiosHandler.getCurios().get("danmaku");
    const spellcardStack = spellcardHandler.getStacks().getStackInSlot(0);
    if (!spellcardStack.isEmpty()) {
 SmartKeyPrompts.custom("kubejs", Utils.getKeyByDesc("key.kubejs.spellcard"), "开启/关闭非符")
    }
     const boosterHandler = curiosHandler.getCurios().get("booster");
  
        const boosterStack = boosterHandler.getStacks().getStackInSlot(0);
        if (!boosterStack.isEmpty()&&!player.onGround()) {
 SmartKeyPrompts.custom("kubejs", Utils.getKeyByDesc("key.kubejs.booster"), "开启/关闭助推器")
        }
}
});
KeyBindEvents.firstKeyPress("key.kubejs.spellcard",event=>{
event.cancel()
        event.player.tell(1)
    
})
