//  // CreatureChat → 对话玩家本人聊天栏同步
//  // 当玩家收到 NPC 回复时，在本人聊天栏输出：角色名 ：文本

//  const CC = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
//  const ServerEntityFinder = Java.loadClass('com.owlmaddie.utils.ServerEntityFinder');
//  const UUID = Java.loadClass('java.util.UUID');
//  const Component = Java.loadClass('net.minecraft.network.chat.Component');
//  const ChatFormatting = Java.loadClass('net.minecraft.ChatFormatting');

//  // CC.onScriptReload() removed: CreatureChat manages reload rounds automatically via the KubeJS plugin

//  function getServerWorld(player) {
//    // KubeJS 下的 mapping 不统一，挨个试
//    try { if (typeof player.getServerWorld === 'function') return player.getServerWorld(); } catch (e) {}
//    try { if (typeof player.getServerLevel === 'function') return player.getServerLevel(); } catch (e) {}
//    try { if (typeof player.serverLevel === 'function') return player.serverLevel(); } catch (e) {}
//    try { if (player.serverLevel) return player.serverLevel; } catch (e) {}
//    try { if (typeof player.getLevel === 'function') return player.getLevel(); } catch (e) {}
//    try { if (typeof player.level === 'function') return player.level(); } catch (e) {}
//    try { if (player.level) return player.level; } catch (e) {}
//    let srv = null;
//    try { srv = player.server; } catch (e) {}
//    if (srv) {
//      let iter = null;
//      try { iter = srv.getWorlds ? srv.getWorlds() : (srv.getAllLevels ? srv.getAllLevels() : null); } catch (e) {}
//      if (iter) {
//        try {
//          let it = iter.iterator();
//          while (it.hasNext()) {
//            return it.next(); // 取第一个，单机一般够用
//          }
//        } catch (e) {}
//      }
//    }
//    return null;
//  }

//  function getSpeakerName(player, entityId) {
//    let entity = null;
//    let world = null;
//    try {
//      world = getServerWorld(player);
//      if (!world) {
//        console.log('[CC-SelfEcho] no world resolved');
//        return Component.literal('Entity(' + (entityId ? String(entityId).substring(0, 8) : '???') + ')');
//      }
//      entity = ServerEntityFinder.getEntityByUUID(world, UUID.fromString(entityId));
//    } catch (e) {
//      console.log('[CC-SelfEcho] resolveEntity error: ' + e);
//    }

//    if (!entity) {
//      let short = entityId ? String(entityId).substring(0, 8) : '???';
//      console.log('[CC-SelfEcho] entity not found, fallback. eid=' + short);
//      return Component.literal('Entity(' + short + ')');
//    }

//    // 1. 命名牌
//    let customName = null;
//    try { customName = entity.getCustomName && entity.getCustomName(); } catch (e) {
//      console.log('[CC-SelfEcho] getCustomName error: ' + e);
//    }
//    if (customName) return customName;

//    // 2. 显示名
//    let disp = null;
//    try { disp = entity.getDisplayName && entity.getDisplayName(); } catch (e) {
//      console.log('[CC-SelfEcho] getDisplayName error: ' + e);
//    }
//    if (disp) return disp;

//    // 3. 实体类型翻译名
//    let type = null;
//    try { type = entity.getType && entity.getType(); } catch (e) {
//      console.log('[CC-SelfEcho] getType error: ' + e);
//    }
//    if (type) {
//      try { if (typeof type.getDescription === 'function') return type.getDescription(); } catch (e) {}
//      try {
//        if (typeof type.getDescriptionId === 'function') {
//          return Component.translatable(type.getDescriptionId());
//        }
//      } catch (e) {}
//    }

//    return Component.literal('生物');
//  }

//  CC.onPlayerReceiveMessage(event => {
//    const player = event.getPlayer();
//    const entityId = event.getEntityId();
//    const message = event.getMessage();

//    if (!player || !entityId || !message) return;

//    const text = String(message).trim();
//    if (!text) return;

//    const name = getSpeakerName(player, entityId);

//    // 在玩家本人聊天栏输出：角色名 ：文本
//    const line = Component.empty()
//      .append(name.copy().withStyle(ChatFormatting.YELLOW))
//      .append(Component.literal(' ：').withStyle(ChatFormatting.RESET))
//      .append(Component.literal(text).withStyle(ChatFormatting.WHITE));
//    player.sendSystemMessage(line);
//  });

//  console.log('[CreatureChat] self chat echo loaded');
