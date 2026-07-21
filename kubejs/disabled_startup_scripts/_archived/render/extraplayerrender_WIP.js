global.playerShowState = global.playerShowState || {};

ForgeEvents.onEvent('net.minecraftforge.event.TickEvent$PlayerTickEvent', event => {
    const player = event.player;
    const playerUUID = event.player.getStringUuid();
    
    // 确保逻辑仅在服务端执行
    if (player.level.isClientSide()) return; //TickEvent$PlayerTickEvent双端同时检查，必须禁用客户端
    
    // 每20 ticks（1秒）检查一次

        // 检查玩家是否拥有 "showplayer" 标签
        if (player.getTags().contains("showplayer")) {
            global.playerShowState[playerUUID] = true;
        } else {
            global.playerShowState[playerUUID] = false;
        }
    
});

// 加载 InventoryScreen 类
const InventoryScreen = Java.loadClass('net.minecraft.client.gui.screens.inventory.InventoryScreen');

ForgeEvents.onEvent('net.minecraftforge.client.event.RenderGuiEvent$Pre', e => {
    const guiGraphics = e.guiGraphics;
    const poseStack = guiGraphics.pose();
    const playerUUID = Client.player.getStringUuid();
    const isInDialogue = global.playerShowState && global.playerShowState[playerUUID] === true;
    
    if (isInDialogue) {
        poseStack.pushPose();
        
        // 获取屏幕宽度和高度
        const screenWidth = Client.window.guiScaledWidth;
        const screenHeight = Client.window.guiScaledHeight;
        
        // 计算基础缩放比例（以3840x2160为基准）
        const baseWidth = 3840;
        const baseHeight = 2160;
        const scaleFactorX = screenWidth / baseWidth;
        const scaleFactorY = screenHeight / baseHeight;
        // 使用较小的缩放因子以确保在各种分辨率下都能完整显示
        const scaleFactor = Math.min(scaleFactorX, scaleFactorY);
        
        // 基础尺寸设置
        const baseScale = 600; // 基础缩放大小
        const adaptiveScale = Math.max(0, baseScale * scaleFactor); // 最小80，避免过小
        
        // 自适应位置计算
        const xOffset = screenWidth * 0.08; // 左侧偏移比例
        const yOffset = screenHeight * 0.15; // 顶部偏移比例
        
        const xPos = xOffset + (adaptiveScale * 0.5); // 根据模型大小调整X位置
        const yPos = screenHeight - yOffset - (adaptiveScale * 0.3); // 从底部向上计算Y位置
        
        // 确保位置不会超出屏幕边界
        const finalXPos = Math.max(adaptiveScale * 0.5, Math.min(xPos, screenWidth - adaptiveScale * 0.5));
        const finalYPos = Math.max(adaptiveScale * 0.5, Math.min(yPos, screenHeight - adaptiveScale * 0.3));
        
        // 渲染玩家模型
        InventoryScreen.renderEntityInInventoryFollowsAngle(
            guiGraphics,
            finalXPos, // 自适应X位置
            finalYPos, // 自适应Y位置
            adaptiveScale, // 自适应缩放大小
            (Client.player.lookAngle.get('x') - Client.player.lookAngle.get('z')) / 2, // 水平旋转
            Client.player.lookAngle.get('y'), // 垂直旋转
            Client.player // 要渲染的实体
        );
        
        poseStack.popPose();
    }
});