// Tab + F toggles SKP; Tab + wheel selects the foreground category.
// Use native group filtering; pin the two UI controls after gameplay hints.
(() => {
  global.skpUiHandleKey = null;
  global.skpUiHandleScroll = null;
  global.skpUiShows = null;
  let config, prompts, hud, arrayList, minecraft, input, glfw;
  try {
    config = Java.loadClass('com.mafuyu404.smartkeyprompts.Config');
    prompts = Java.loadClass('com.mafuyu404.smartkeyprompts.SmartKeyPrompts');
    hud = Java.loadClass('com.mafuyu404.smartkeyprompts.init.HUD');
    arrayList = Java.loadClass('java.util.ArrayList');
    minecraft = Java.loadClass('net.minecraft.client.Minecraft');
    input = Java.loadClass('com.mojang.blaze3d.platform.InputConstants');
    glfw = Java.loadClass('org.lwjgl.glfw.GLFW');
  } catch (ignored) {
    return;
  }

  const SETTINGS_PATH = 'kubejs/config/smartkey_ui.json';
  const HIDDEN_POSITION = 2; // Installed SKP drawHud returns before drawing at positions 2 and 6.
  const CATEGORIES = [
    { id: 'all', label: '全部' },
    { id: 'camera', label: '镜头' },
    { id: 'combat', label: '战斗' },
    { id: 'flight', label: '飞行与载具' },
    { id: 'tools', label: '交互与工具' },
    { id: 'other', label: '其他' }
  ];
  const GROUPS = {
    skp_ui: 'shared', smartkeyprompts: 'shared',
    yh_follow_camera: 'camera', yh_classic_camera: 'camera',
    lock_on: 'combat', combat_mouse: 'combat', tacz_skp: 'combat', slashblade_skp: 'combat',
    do_a_barrel_roll: 'flight', yh_booster: 'flight', parcool: 'flight',
    immersive_aircraft_skp: 'flight', iceandfire_skp: 'flight',
    diligentstalker: 'tools', jei_skp: 'tools', emi_skp: 'tools', rest_body_contact: 'tools'
  };
  const log = typeof console !== 'undefined' ? console : null;
  let warned = false;
  let handledPress = false;
  let hint = null;
  let categoryHints = [];
  let category = 0;
  let filteredGroups = [];
  let settingsSnapshot = null;
  let filterReady = false;
  let visiblePosition = 5;
  try {
    var saved = JsonIO.read(SETTINGS_PATH);
    if (saved && isVisiblePosition(Number(saved.visible_position))) {
      visiblePosition = Number(saved.visible_position);
    }
    if (saved) {
      for (var i = 0; i < CATEGORIES.length; i++) {
        if (CATEGORIES[i].id === String(saved.category)) category = i;
      }
      filteredGroups = strings(saved.filtered_groups);
      // Remember previously discovered third-party groups across reload/restart.
      for (var j = 0; j < filteredGroups.length; j++) rememberGroup(filteredGroups[j]);
      settingsSnapshot = JSON.stringify(saved);
    }
  } catch (ignored) {}

  function isVisiblePosition(position) {
    return position >= 1 && position <= 8 && position === Math.floor(position)
      && position !== 2 && position !== 6;
  }

  // Whether SKP draws a group's prompts now: shown (not hidden with Tab + F) and not blacklisted, by the player or
  // by the current category. Touch tools ask it before moving their controls off their own hint line.
  global.skpUiShows = function (group) {
    var current = config.get();
    if (!isVisiblePosition(Number(current.position()))) return false;
    return strings(current.blacklist()).indexOf(String(group)) < 0;
  };

  function each(collection, callback) {
    if (!collection) return;
    if (typeof collection.iterator === 'function') {
      var iterator = collection.iterator();
      while (iterator.hasNext()) callback(iterator.next());
    } else {
      for (var i = 0; i < collection.length; i++) callback(collection[i]);
    }
  }

  function strings(collection) {
    var result = [];
    each(collection, function (entry) {
      if (entry !== null && typeof entry !== 'undefined' && result.indexOf(String(entry)) < 0) {
        result.push(String(entry));
      }
    });
    return result;
  }

  function rememberGroup(group) {
    if (group === null || typeof group === 'undefined') return false;
    group = String(group);
    if (Object.prototype.hasOwnProperty.call(GROUPS, group)) return false;
    GROUPS[group] = 'other';
    return true;
  }

  function discoverGroups() {
    var changed = false;
    function inspect(prompt) { if (rememberGroup(prompt.group)) changed = true; }
    each(hud.KeyPromptCache, inspect);
    each(hud.KeyPromptList, inspect);
    return changed;
  }

  function warn(error) {
    if (warned) return;
    warned = true;
    try { if (log) log.warn('[SKP UI] 提示更新失败：' + error); } catch (ignored) {}
  }

  function applySettings(position, nextCategory) {
    var current = config.get();
    var blacklist = strings(current.blacklist());
    var baseline = blacklist.filter(function (group) { return filteredGroups.indexOf(group) < 0; });
    var effective = baseline.slice();
    var owned = [];
    var selected = CATEGORIES[nextCategory].id;
    Object.keys(GROUPS).forEach(function (group) {
      if (selected === 'all' || GROUPS[group] === 'shared' || GROUPS[group] === selected
          || baseline.indexOf(group) >= 0) return;
      effective.push(group);
      owned.push(group);
    });
    var settings = { visible_position: visiblePosition, category: selected, filtered_groups: owned };
    var snapshot = JSON.stringify(settings);
    // Persist ownership before the native blacklist: later reloads can distinguish
    // our category filters from the player's original blacklist entries.
    if (snapshot !== settingsSnapshot) {
      JsonIO.write(SETTINGS_PATH, settings);
      settingsSnapshot = snapshot;
    }
    if (position !== Number(current.position()) || JSON.stringify(effective) !== JSON.stringify(blacklist)) {
      var nativeList = current.blacklist();
      if (JSON.stringify(effective) !== JSON.stringify(blacklist)) {
        nativeList = new arrayList();
        for (var i = 0; i < effective.length; i++) nativeList.add(effective[i]);
      }
      config.UNIT.setValue(new config(current.scale(), position, nativeList));
      // Update ownership immediately: even if disk saving fails, memory is filtered.
      filteredGroups = owned;
      category = nextCategory;
      config.UNIT.save();
    }
    filteredGroups = owned;
    category = nextCategory;
    filterReady = true;
  }

  function activeClient() {
    var mc = minecraft.getInstance();
    return mc && mc.player !== null && mc.level !== null && mc.player.isAlive()
      && mc.screen === null && !mc.isPaused() && mc.isWindowActive()
      && mc.mouseHandler.isMouseGrabbed() ? mc : null;
  }

  function consumeOffhand(mc, key, scanCode) {
    var swap = mc.options.keySwapOffhand;
    if (!swap.matches(key, scanCode)) return;
    swap.setDown(false);
    while (swap.consumeClick()) {}
  }

  global.skpUiHandleKey = function (key, scanCode, action) {
    if (global.yhBoosterDirectionPress) global.yhBoosterDirectionPress(key, scanCode, action);
    if (key !== glfw.GLFW_KEY_F) return;
    if (action === glfw.GLFW_RELEASE) {
      handledPress = false;
      return;
    }
    var mc = activeClient();
    if (!mc) return;
    if (handledPress) {
      consumeOffhand(mc, key, scanCode);
      return;
    }
    if (action !== glfw.GLFW_PRESS
        || !input.isKeyDown(mc.getWindow().getWindow(), glfw.GLFW_KEY_TAB)) return;
    handledPress = true;
    consumeOffhand(mc, key, scanCode);
    try {
      var current = config.get();
      var position = Number(current.position());
      var hiding = isVisiblePosition(position);
      if (hiding) {
        visiblePosition = position;
      }
      discoverGroups();
      applySettings(hiding ? HIDDEN_POSITION : visiblePosition, category);
      mc.player.displayClientMessage(Text.of(hiding
        ? '按键提示已隐藏（Tab + F 恢复）' : '按键提示已显示'), true);
    } catch (error) {
      warn(error);
    }
  };

  global.skpUiHandleScroll = function (delta) {
    var mc = activeClient();
    if (!mc || delta === 0 || !input.isKeyDown(mc.getWindow().getWindow(), glfw.GLFW_KEY_TAB)) return false;
    try {
      discoverGroups();
      var next = (category + (delta < 0 ? 1 : -1) + CATEGORIES.length) % CATEGORIES.length;
      applySettings(Number(config.get().position()), next);
      mc.player.displayClientMessage(Text.of('按键提示分类：' + CATEGORIES[category].label), true);
    } catch (error) { warn(error); }
    return true; // Accepted Tab chord never changes the hotbar, including on save failure.
  };

  ClientEvents.tick(() => {
    if (!activeClient()) return;
    try {
      // Only a newly discovered group or first load can change settings here.
      // Idle ticks reuse native collections and builders without saving to disk.
      var discovered = discoverGroups();
      if (!filterReady || (discovered && CATEGORIES[category].id !== 'all')) {
        var current = config.get();
        // The default All category needs no new preference file on first load.
        if (category === 0 && filteredGroups.length === 0) filterReady = true;
        else applySettings(Number(current.position()), category);
      }
      if (hint === null) {
        hint = prompts.addDesc('显示/隐藏按键提示').forKey('key.keyboard.tab+key.keyboard.f')
          .withKeyAlias('Tab + F').withCustom(true).withOrder(2147483647);
      }
      if (!categoryHints[category]) {
        categoryHints[category] = prompts.addDesc('提示分类：' + CATEGORIES[category].label)
          .forKey('key.keyboard.tab').withKeyAlias('Tab + 滚轮').withCustom(true).withOrder(2147483646);
      }
      hint.toGroup('skp_ui');
      categoryHints[category].toGroup('skp_ui');
    } catch (error) { warn(error); }
  });
})();
