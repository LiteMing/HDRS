// =============================================================================
// YH Classic Camera + LockOn 射线自瞄原型脚本
// =============================================================================
// 核心逻辑：
// 1. 仅在 classiccam 激活模式下生效；
// 2. 按住 Z 键（或射击/攻击键）时启用锁定，松开自动解锁；
// 3. 锁定期间彻底禁用 LockOn 的鼠标移动玩家功能（保持 WASD 纯键盘走位）；
// 4. 水平 XZ 平面射线索敌：以自机朝向到视口边缘连线为轴，忽略高度差（|ΔY| <= 12格），
//    容差扇区内的生物按水平距离由近到远排序，优先锁定最近目标；
// 5. 动作栏实时显示锁定目标与距离反馈。
// =============================================================================

(() => {
  const aimConsole = (typeof console !== 'undefined' && console) ? console : {
    info: function () {},
    warn: function () {},
    error: function () {}
  };

  let Minecraft = null;
  let InputConstants = null;
  let LockOnHandler = null;
  let EnemyClass = null;
  let ComponentClass = null;
  let YHStgClient = null;
  let apisLoaded = false;

  function loadApis() {
    if (apisLoaded) return true;
    try {
      Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
      InputConstants = Java.loadClass('com.mojang.blaze3d.platform.InputConstants');
      LockOnHandler = Java.loadClass('tfar.lockon.LockOnHandler');
      EnemyClass = Java.loadClass('net.minecraft.world.entity.monster.Enemy');
      ComponentClass = Java.loadClass('net.minecraft.network.chat.Component');
      try {
        YHStgClient = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.control.ClassicControlClient');
      } catch (e) {}
      apisLoaded = true;
      aimConsole.info('[YH Classic LockOn] APIs loaded successfully');
      return true;
    } catch (e) {
      return false;
    }
  }

  // 配置项：便于创作者微调
  const CONFIG = {
    // 最大索敌距离（水平 XZ 平面半径，格）
    MAX_RANGE: 40.0,
    // 最小距离防贴脸抖动（格）
    MIN_RANGE: 1.0,
    // 索敌扇区容差半角（度数，20° 对应 40° 宽连线通道）
    TOLERANCE_ANGLE_DEG: 20.0,
    // 忽略高度差的最大允许 Y 轴距离（格）
    MAX_Y_DIFF: 14.0,
    // 是否仅在按住射击键（Z 或攻击键）时索敌（松开即解）
    REQUIRE_FIRE_KEY: true,
    // 是否仅限制敌对生物（false 时允许锁定任意生物用于测试）
    ONLY_HOSTILE: false,
    // 索敌扫描 tick 周期（2 tick 约 100ms 一次）
    SCAN_INTERVAL_TICKS: 2,
    // 是否在 Actionbar 显示锁定目标提示
    SHOW_ACTIONBAR_FEEDBACK: true
  };

  const COS_TOLERANCE = Math.cos(CONFIG.TOLERANCE_ANGLE_DEG * (Math.PI / 180));

  let scanTimer = 0;
  let wasLockedByScript = false;
  let lastLockedTarget = null;

  function isClassicCamActive() {
    try {
      if (typeof global.yhClassicCameraIsActive === 'function') {
        if (global.yhClassicCameraIsActive()) return true;
      }
      if (global['yhClassicControlCameraScene']) return true;
      if (YHStgClient && YHStgClient.isEnabled && YHStgClient.isEnabled()) return true;
    } catch (e) {}
    return false;
  }

  function isFiring(mc) {
    if (!mc) return false;
    try {
      // 1. 物理 Z 键（GLFW keycode 90）
      let window = mc.getWindow();
      if (window && InputConstants) {
        let windowHandle = window.getWindow();
        if (InputConstants.isKeyDown(windowHandle, 90)) return true;
      }
      // 2. 原版攻击键（鼠标左键或自定义攻击按键）
      if (mc.options && mc.options.keyAttack && mc.options.keyAttack.isDown()) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function isValidTarget(player, entity) {
    if (!entity || !entity.isAlive() || entity === player) return false;
    try {
      if (entity.isSpectator && entity.isSpectator()) return false;
      if (entity.isInvisible && entity.isInvisible()) return false;
      if (entity.isAlliedTo && entity.isAlliedTo(player)) return false;
    } catch (e) {}

    if (!CONFIG.ONLY_HOSTILE) return true;

    // 敌对生物判定
    if (EnemyClass && entity instanceof EnemyClass) return true;
    try { if (entity.clientInDanmakuCombat) return true; } catch (e) {}
    try { if (entity.getTarget && entity.getTarget() === player) return true; } catch (e) {}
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

    // 核心：基于玩家水平 Yaw 角度做纯数学投影（绝对不依赖不存在的 Vec3 属性）
    let yaw = player.getYRot();
    let rad = -yaw * (Math.PI / 180.0);
    let dirX = Math.sin(rad);
    let dirZ = Math.cos(rad);

    let candidates = [];
    try {
      let entities = level.entitiesForRendering();
      if (!entities) return null;
      let iterator = entities.iterator();

      while (iterator.hasNext()) {
        let entity = iterator.next();
        if (!isValidTarget(player, entity)) continue;

        let ex = entity.getX();
        let ey = entity.getY();
        let ez = entity.getZ();

        // 1. 高度差过滤（宽容度柱体内即可，免除手动高低微操）
        let dy = Math.abs(ey - py);
        if (dy > CONFIG.MAX_Y_DIFF) continue;

        // 2. 水平距离过滤
        let dx = ex - px;
        let dz = ez - pz;
        let distSq = dx * dx + dz * dz;
        if (distSq > CONFIG.MAX_RANGE * CONFIG.MAX_RANGE || distSq < CONFIG.MIN_RANGE * CONFIG.MIN_RANGE) continue;
        let dist = Math.sqrt(distSq);

        // 3. 与自机朝向射线的水平夹角判定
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

    // 4. 按水平距离由近到远排序（首选连线上最近目标）
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0];
  }

  function showFeedback(player, target, dist) {
    if (!CONFIG.SHOW_ACTIONBAR_FEEDBACK || !player || !ComponentClass) return;
    try {
      let name = target.getName().getString();
      let text = '§6[STG锁定] §e' + name + ' §7(' + dist.toFixed(1) + 'm)';
      player.displayClientMessage(ComponentClass.literal(text), true);
    } catch (e) {}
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
        lastLockedTarget = null;
      }
      return;
    }

    // 2. classiccam 模式下，强制禁用 LockOn 的鼠标位移移动玩家功能（保持 WASD 纯键盘移动）
    try {
      LockOnHandler.setMouseMovementTempEnabled(false);
    } catch (e) {}

    // 3. 检查发射态（Z 键或攻击键）
    let firing = isFiring(mc);
    if (!firing && CONFIG.REQUIRE_FIRE_KEY) {
      // 松开射击键：释放锁定
      if (wasLockedByScript || (LockOnHandler && LockOnHandler.isLockedOn())) {
        try {
          LockOnHandler.forceUnlock();
        } catch (e) {}
        wasLockedByScript = false;
        lastLockedTarget = null;
      }
      return;
    }

    // 4. 按住发射键中：定期索敌与维持锁定
    scanTimer++;
    if (scanTimer % CONFIG.SCAN_INTERVAL_TICKS !== 0) return;

    let currentLocked = null;
    try {
      if (LockOnHandler.isLockedOn()) {
        currentLocked = LockOnHandler.getLockedTarget();
      }
    } catch (e) {}

    let candidate = findBestTarget(mc, mc.player);

    if (candidate) {
      let bestTarget = candidate.entity;
      // 如果已有锁定且当前最佳目标未变，且目标仍存活有效，保持锁定并刷新提示
      if (currentLocked === bestTarget && bestTarget.isAlive()) {
        wasLockedByScript = true;
        showFeedback(mc.player, bestTarget, candidate.dist);
        return;
      }
      // 切换或执行锁定到连线上最近的敌人
      try {
        let success = LockOnHandler.tryLockOnEntity(bestTarget);
        if (success) {
          wasLockedByScript = true;
          lastLockedTarget = bestTarget;
          showFeedback(mc.player, bestTarget, candidate.dist);
          aimConsole.info('[YH Classic LockOn] Target acquired: ' + bestTarget.getName().getString() + ' (' + candidate.dist.toFixed(1) + 'm)');
        }
      } catch (e) {}
    } else {
      // 鼠标指向的连线内当前无敌人：释放锁定
      if (wasLockedByScript && LockOnHandler.isLockedOn()) {
        try {
          LockOnHandler.forceUnlock();
        } catch (e) {}
        wasLockedByScript = false;
        lastLockedTarget = null;
      }
    }
  });

  ClientEvents.loggedOut(() => {
    wasLockedByScript = false;
    lastLockedTarget = null;
    if (LockOnHandler) {
      try {
        LockOnHandler.forceUnlock();
        LockOnHandler.setMouseMovementTempEnabled(false);
      } catch (e) {}
    }
  });

  aimConsole.info('[YH Classic LockOn] Script initialized (v1.1 robust)');
})();