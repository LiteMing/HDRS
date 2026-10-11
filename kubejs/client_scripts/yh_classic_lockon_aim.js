// =============================================================================
// YH Classic Camera + LockOn 射线自瞄原型脚本
// =============================================================================
// 核心逻辑：
// 1. 仅在 classiccam 激活模式下生效；
// 2. 按住 Z 键（发射态）时启用锁定，松开 Z 键自动解锁；
// 3. 锁定期间彻底禁用 LockOn 的鼠标移动玩家功能（保持 WASD 纯键盘走位）；
// 4. 水平 XZ 平面射线索敌：以自机朝向到视口边缘连线为轴，忽略高度差（|ΔY| <= 12格），
//    容差扇区内的敌对生物按水平距离由近到远排序，优先锁定最近的敌人。
// =============================================================================

(() => {
  const aimConsole = (typeof console !== 'undefined' && console) ? console : {
    info: function () {},
    warn: function () {},
    error: function () {}
  };

  let Minecraft = null;
  let InputConstants = null;
  let GLFW = null;
  let LockOnHandler = null;
  let EnemyClass = null;
  let apisLoaded = false;

  function loadApis() {
    if (apisLoaded) return true;
    try {
      Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
      InputConstants = Java.loadClass('com.mojang.blaze3d.platform.InputConstants');
      GLFW = Java.loadClass('org.lwjgl.glfw.GLFW');
      LockOnHandler = Java.loadClass('tfar.lockon.LockOnHandler');
      EnemyClass = Java.loadClass('net.minecraft.world.entity.monster.Enemy');
      apisLoaded = true;
      aimConsole.info('[YH Classic LockOn] APIs loaded successfully');
      return true;
    } catch (e) {
      // 容错降级：不影响游戏启动
      return false;
    }
  }

  // 配置项：便于创作者微调
  const CONFIG = {
    // 最大索敌距离（水平 XZ 平面半径，格）
    MAX_RANGE: 36.0,
    // 最小距离防贴脸抖动
    MIN_RANGE: 0.5,
    // 索敌扇区容差半角（度数，18° 对应 36° 宽连线通道）
    TOLERANCE_ANGLE_DEG: 18.0,
    // 忽略高度差的最大允许 Y 轴距离（格）
    MAX_Y_DIFF: 12.0,
    // 是否仅在按住 Z 键发射时索敌（松开即解）
    REQUIRE_Z_KEY: true,
    // 索敌扫描 tick 周期（2 tick 约 100ms 一次，兼顾性能与灵敏度）
    SCAN_INTERVAL_TICKS: 2
  };

  const COS_TOLERANCE = Math.cos(CONFIG.TOLERANCE_ANGLE_DEG * (Math.PI / 180));

  let scanTimer = 0;
  let wasLockedByScript = false;

  function isClassicCamActive() {
    try {
      if (typeof global.yhClassicCameraIsActive === 'function') {
        return global.yhClassicCameraIsActive();
      }
      return !!global['yhClassicControlCameraScene'];
    } catch (e) {
      return false;
    }
  }

  function isZKeyPressed(mc) {
    if (!InputConstants || !GLFW || !mc) return false;
    try {
      let window = mc.getWindow();
      if (!window) return false;
      let windowHandle = window.getWindow();
      return InputConstants.isKeyDown(windowHandle, GLFW.GLFW_KEY_Z);
    } catch (e) {
      return false;
    }
  }

  function isValidEnemy(player, entity) {
    if (!entity || !entity.isAlive() || entity === player) return false;
    try {
      if (entity.isSpectator && entity.isSpectator()) return false;
      if (entity.isInvisible && entity.isInvisible()) return false;
      if (entity.isAlliedTo && entity.isAlliedTo(player)) return false;
    } catch (e) {}

    // 1. 实现了 vanilla Enemy 接口的生物（僵尸、骷髅等）
    if (EnemyClass && entity instanceof EnemyClass) return true;

    // 2. YH YoukaiEntity 正在弹幕战斗
    try {
      if (entity.clientInDanmakuCombat) return true;
    } catch (e) {}

    // 3. 正在以玩家为攻击目标的生物
    try {
      if (entity.getTarget && entity.getTarget() === player) return true;
    } catch (e) {}

    // 4. 非友好生物分类（如被激怒的生物、各类怪物）
    try {
      let category = entity.getType().getCategory();
      if (category && !category.isFriendly()) return true;
    } catch (e) {}

    return false;
  }

  function findBestTarget(mc, player) {
    let level = mc.level;
    if (!level) return null;

    let px = player.getX();
    let py = player.getY();
    let pz = player.getZ();

    // 计算水平朝向单位向量（忽略仰角/俯角）
    let look = player.getLookAngle();
    let hLen = Math.sqrt(look.x * look.x + look.z * look.z);
    let dirX = hLen > 0.001 ? look.x / hLen : 0;
    let dirZ = hLen > 0.001 ? look.z / hLen : 1;

    let candidates = [];
    try {
      let entities = level.entitiesForRendering();
      let iterator = entities.iterator();

      while (iterator.hasNext()) {
        let entity = iterator.next();
        if (!isValidEnemy(player, entity)) continue;

        let ex = entity.getX();
        let ey = entity.getY();
        let ez = entity.getZ();

        // 1. 高度差过滤（在宽容度柱体内即可，忽略高度差手动微操）
        let dy = Math.abs(ey - py);
        if (dy > CONFIG.MAX_Y_DIFF) continue;

        // 2. 水平距离过滤
        let dx = ex - px;
        let dz = ez - pz;
        let distSq = dx * dx + dz * dz;
        if (distSq > CONFIG.MAX_RANGE * CONFIG.MAX_RANGE || distSq < CONFIG.MIN_RANGE * CONFIG.MIN_RANGE) continue;
        let dist = Math.sqrt(distSq);

        // 3. 与自机到屏幕边缘连线的水平夹角判定
        let normX = dx / dist;
        let normZ = dz / dist;
        let dot = dirX * normX + dirZ * normZ;

        if (dot >= COS_TOLERANCE) {
          candidates.push({
            entity: entity,
            dist: dist,
            dot: dot
          });
        }
      }
    } catch (e) {
      return null;
    }

    if (candidates.length === 0) return null;

    // 4. 按水平距离由近到远排序（首选最近敌人）
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0].entity;
  }

  ClientEvents.tick(event => {
    if (Client.paused || !loadApis()) return;
    let mc = Minecraft.getInstance();
    if (!mc || !mc.player) return;

    // 1. 严格限定只在 classiccam 激活状态下执行
    let inClassicCam = isClassicCamActive();

    if (!inClassicCam) {
      if (wasLockedByScript) {
        try {
          if (LockOnHandler.isLockedOn()) LockOnHandler.forceUnlock();
          LockOnHandler.setMouseMovementTempEnabled(false);
        } catch (e) {}
        wasLockedByScript = false;
      }
      return;
    }

    // 2. classiccam 模式下，强制禁用 LockOn 的鼠标位移移动玩家功能（保持 WASD 纯键盘移动）
    try {
      LockOnHandler.setMouseMovementTempEnabled(false);
    } catch (e) {}

    // 3. 检查发射态（Z 键按住）
    let firing = isZKeyPressed(mc);
    if (!firing && CONFIG.REQUIRE_Z_KEY) {
      // 松开 Z 键：释放锁定
      if (wasLockedByScript || (LockOnHandler && LockOnHandler.isLockedOn())) {
        try {
          LockOnHandler.forceUnlock();
        } catch (e) {}
        wasLockedByScript = false;
      }
      return;
    }

    // 4. 按住 Z 键发射中：定期索敌与维持锁定
    scanTimer++;
    if (scanTimer % CONFIG.SCAN_INTERVAL_TICKS !== 0) return;

    let currentLocked = null;
    try {
      if (LockOnHandler.isLockedOn()) {
        currentLocked = LockOnHandler.getLockedTarget();
      }
    } catch (e) {}

    let bestTarget = findBestTarget(mc, mc.player);

    if (bestTarget) {
      // 如果已有锁定且当前最佳目标未变，且目标仍存活有效，保持锁定
      if (currentLocked === bestTarget && bestTarget.isAlive()) {
        wasLockedByScript = true;
        return;
      }
      // 切换或执行锁定到连线上最近的敌人
      try {
        LockOnHandler.tryLockOnEntity(bestTarget);
        wasLockedByScript = true;
      } catch (e) {}
    } else {
      // 鼠标指向的连线内当前无敌人：释放锁定
      if (wasLockedByScript && LockOnHandler.isLockedOn()) {
        try {
          LockOnHandler.forceUnlock();
        } catch (e) {}
        wasLockedByScript = false;
      }
    }
  });

  ClientEvents.loggedOut(() => {
    wasLockedByScript = false;
    if (LockOnHandler) {
      try {
        LockOnHandler.forceUnlock();
        LockOnHandler.setMouseMovementTempEnabled(false);
      } catch (e) {}
    }
  });

  aimConsole.info('[YH Classic LockOn] Script initialized (prototype v1.0)');
})();