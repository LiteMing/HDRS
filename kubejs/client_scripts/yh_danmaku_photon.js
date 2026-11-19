// Client presentation bridge. Author rules live in assets/<namespace>/yh_vfx/*.json.
(() => {
  var oldBridge = global.yhDanmakuPhoton;
  if (oldBridge) {
    if (oldBridge.dispose) oldBridge.dispose();
    else oldBridge.clear();
  }
  if (!Platform.isLoaded('photon') || !Platform.isLoaded('youkaishomecoming')) return;
  try {
    if (Number(YHDanmakuClient.getApiVersion()) < 2) throw new Error('requires YH danmaku API 2');
  } catch (error) {
    console.warn('[YH Photon] Adapter unavailable: ' + error);
    return;
  }

  var Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
  var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
  var FXHelper = Java.loadClass('com.lowdragmc.photon.client.fx.FXHelper');
  var FXProjectEffect = Java.loadClass('com.lowdragmc.photon.client.fx.FXProjectEffect');
  var ParticleEmitter = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.particle.ParticleEmitter');
  var TrailEmitter = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.trail.TrailEmitter');
  var BeamEmitter = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.beam.BeamEmitter');
  var EmptyFXObject = Java.loadClass('com.lowdragmc.photon.client.gameobject.EmptyFXObject');
  var Vector3f = Java.loadClass('org.joml.Vector3f');
  var Vector4f = Java.loadClass('org.joml.Vector4f');

  var mc = Minecraft.getInstance();
  var MAX_TRACKED = 64, MAX_RUNTIMES = 96, MAX_EMITTERS = 128, MAX_PARTICLES = 768;
  var MAX_DISTANCE_SQ = 48 * 48, MAX_JUMP_SQ = 24 * 24;
  var selectors = { entity_type: 'entityType', item_id: 'itemId', spell_id: 'sourceSpellId' };
  var stages = ['spawn', 'trail', 'remove'];
  var rules = [], assets = Object.create(null), warnings = Object.create(null);
  var active = Object.create(null), tracked = 0, runtimes = [], emitters = 0, particles = 0;
  var world = null, resourceGeneration = -1, bootstrapped = false, tick = 0;

  function warnOnce(key, error) {
    if (warnings[key]) return;
    warnings[key] = true;
    console.warn('[YH Photon] ' + key + ': ' + error);
  }

  function readRule(resource) {
    var reader = resource.openAsReader();
    try {
      var lines = [], line, bytes = 0;
      while ((line = reader.readLine()) !== null) {
        line = String(line);
        bytes += line.length + 1;
        if (bytes > 16384) throw new Error('rule exceeds 16 KiB');
        lines.push(line);
      }
      return JSON.parse(lines.join('\n'));
    } finally {
      reader.close();
    }
  }

  function resourceId(value) {
    if (typeof value !== 'string' || !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value)) {
      throw new Error('expected a namespaced resource ID');
    }
    return value;
  }

  function loadEffect(id, stage) {
    var key = stage + ':' + id;
    if (Object.prototype.hasOwnProperty.call(assets, key)) return assets[key];
    assets[key] = null;
    try {
      var fx = FXHelper.getFX(new ResourceLocation(id));
      if (!fx) throw new Error('missing or unreadable .fx');
      var objects = fx.getMainFX().objects();
      if (objects.size() > 12) throw new Error('maximum 12 objects per .fx');
      var count = 0, capacity = 0;
      for (var i = 0; i < objects.size(); i++) {
        var object = objects.get(i);
        if (object instanceof EmptyFXObject) continue;
        if (!(object instanceof ParticleEmitter || object instanceof TrailEmitter || object instanceof BeamEmitter)) {
          throw new Error('unsupported emitter: ' + object.getName());
        }
        count++;
        var config = object.config;
        if (stage !== 'trail' && config.isLooping()) throw new Error(stage + ' emitters must be one shots');
        if (object instanceof ParticleEmitter) {
          if (config.subEmitters.isEnable() || config.trails.isEnable()) {
            throw new Error('sub-emitters and per-particle trails are outside the budget; use a Trail Emitter');
          }
          var max = Number(config.getMaxParticles());
          if (max < 1 || max > 64) throw new Error('particle emitter max must be 1–64');
          capacity += max;
        } else if (object instanceof TrailEmitter) {
          if (Number(config.getTime()) < 1 || Number(config.getTime()) > 32) {
            throw new Error('trail lifetime must be 1–32 ticks');
          }
          capacity++;
        } else {
          capacity++;
        }
      }
      if (count < 1 || count > 4) throw new Error('expected 1–4 emitters');
      assets[key] = { fx: fx, emitters: count, particles: capacity };
    } catch (error) {
      warnOnce(id + ' [' + stage + ']', error);
    }
    return assets[key];
  }

  function parseRule(id, raw) {
    if (!raw || raw.format !== 1 || !raw.match || Array.isArray(raw.match) || typeof raw.match !== 'object') {
      throw new Error('expected format 1 and a match object');
    }
    Object.keys(raw).forEach(function(key) {
      if (['format', 'match', 'priority', 'spawn', 'trail', 'remove'].indexOf(key) < 0) throw new Error('unknown field ' + key);
    });
    var priority = raw.priority === undefined ? 0 : raw.priority;
    if (typeof priority !== 'number' || Math.floor(priority) !== priority || Math.abs(priority) > 100000) {
      throw new Error('priority must be an integer from -100000 to 100000');
    }
    var rule = { id: id, priority: priority, match: [] };
    Object.keys(raw.match).forEach(function(key) {
      if (!Object.prototype.hasOwnProperty.call(selectors, key)) throw new Error('unknown selector ' + key);
      var values = Array.isArray(raw.match[key]) ? raw.match[key] : [raw.match[key]];
      if (values.length === 0 || values.length > 64) throw new Error(key + ' needs 1–64 IDs');
      rule.match.push({ field: selectors[key], values: values.map(resourceId) });
    });
    if (rule.match.length === 0) throw new Error('match must have at least one selector');
    stages.forEach(function(stage) {
      if (raw[stage] !== undefined && raw[stage] !== null) rule[stage] = resourceId(raw[stage]);
    });
    // An explicit null stage supports a silent override. A rule with all bad references is skipped.
    var hasReference = false, hasEffect = false;
    stages.forEach(function(stage) {
      if (rule[stage]) {
        hasReference = true;
        rule[stage] = loadEffect(rule[stage], stage);
        if (rule[stage]) hasEffect = true;
      }
    });
    return hasReference && !hasEffect ? null : rule;
  }

  function loadRules() {
    FXHelper.clearCache();
    assets = Object.create(null);
    warnings = Object.create(null);
    rules = [];
    var resources = mc.getResourceManager().listResources('yh_vfx', function(id) {
      return String(id.getPath()).slice(-5) === '.json';
    });
    var entries = resources.entrySet().iterator();
    while (entries.hasNext()) {
      var entry = entries.next(), id = String(entry.getKey());
      try {
        var rule = parseRule(id, readRule(entry.getValue()));
        if (rule) rules.push(rule);
      } catch (error) {
        warnOnce(id, error);
      }
    }
    rules.sort(function(a, b) { return b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    console.log('[YH Photon] Loaded ' + rules.length + ' rule(s).');
  }

  function matchingRule(projectile) {
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      if (rule.match.every(function(selector) {
        return selector.values.indexOf(String(projectile[selector.field])) >= 0;
      })) return rule;
    }
    return null;
  }

  function near(projectile) {
    var player = mc.player;
    if (!player) return false;
    var x = Number(projectile.x) - player.getX();
    var y = Number(projectile.y) - player.getY();
    var z = Number(projectile.z) - player.getZ();
    return x * x + y * y + z * z <= MAX_DISTANCE_SQ;
  }

  function move(effect, projectile) {
    effect.runtime.getRoot().transform().position(new Vector3f(Number(projectile.x), Number(projectile.y), Number(projectile.z)));
    var tint = Number(projectile.tint) >>> 0;
    if (tint === effect.tint) return;
    effect.tint = tint;
    var rgba = new Vector4f(((tint >>> 16) & 255) / 255, ((tint >>> 8) & 255) / 255, (tint & 255) / 255, 1);
    for (var i = 0; i < effect.tintTargets.size(); i++) {
      var object = effect.tintTargets.get(i);
      if (!(object instanceof EmptyFXObject)) object.setRGBAColor(rgba);
    }
  }

  function play(asset, projectile, following) {
    if (!asset || runtimes.length >= MAX_RUNTIMES || emitters + asset.emitters > MAX_EMITTERS
        || particles + asset.particles > MAX_PARTICLES || !near(projectile)) return null;
    var runtime = null;
    try {
      runtime = asset.fx.createRuntime();
      var effect = { runtime: runtime, tintTargets: runtime.findObjects('tint'), tint: -1,
        budget: asset, until: following ? Infinity : tick + 60 };
      move(effect, projectile);
      runtime.emmit(new FXProjectEffect(world));
      // Photon resets its objects when starting a runtime.
      effect.tint = -1;
      move(effect, projectile);
      runtimes.push(effect);
      emitters += asset.emitters;
      particles += asset.particles;
      return effect;
    } catch (error) {
      if (runtime) runtime.destroy(true);
      warnOnce('runtime ' + asset.fx.getFxLocation(), error);
      return null;
    }
  }

  function retire(effect, immediate) {
    if (!effect || effect.until !== Infinity) return;
    effect.runtime.destroy(immediate);
    effect.until = immediate ? tick : tick + 32;
  }

  function keyOf(projectile, entity) {
    return (entity ? 'world:' : 'virtual:') + projectile.id;
  }

  function start(projectile, entity, spawn, track) {
    if (!projectile || !near(projectile)) return;
    var key = keyOf(projectile, entity);
    if (active[key]) return;
    var rule = matchingRule(projectile);
    if (!rule) return;
    // Reserve trail capacity before spending the remainder on the one-shot.
    if ((rule.trail || rule.remove) && (spawn || rule.trail) && tracked < MAX_TRACKED && track()) {
      active[key] = { rule: rule, entity: entity, last: projectile, trail: play(rule.trail, projectile, true) };
      tracked++;
    }
    if (spawn) play(rule.spawn, projectile, false);
  }

  function stop(key, projectile, showRemoval) {
    var entry = active[key];
    if (!entry) return;
    delete active[key];
    tracked--;
    retire(entry.trail, !showRemoval);
    if (showRemoval) play(entry.rule.remove, projectile || entry.last, false);
  }

  function update(key, projectile) {
    var entry = active[key];
    if (!entry || !projectile) return;
    if (!near(projectile)) {
      stop(key, projectile, false);
      if (!entry.entity) YHDanmakuClient.untrack(Number(projectile.id));
      return;
    }
    var last = entry.last;
    var x = Number(projectile.x) - Number(last.x);
    var y = Number(projectile.y) - Number(last.y);
    var z = Number(projectile.z) - Number(last.z);
    if (x * x + y * y + z * z > MAX_JUMP_SQ) {
      retire(entry.trail, true);
      entry.trail = play(entry.rule.trail, projectile, true);
    } else if (entry.trail) {
      move(entry.trail, projectile);
    }
    entry.last = projectile;
  }

  function clear() {
    for (var i = 0; i < runtimes.length; i++) runtimes[i].runtime.destroy(true);
    Object.keys(active).forEach(function(key) {
      var entry = active[key];
      if (!entry.entity) YHDanmakuClient.untrack(Number(entry.last.id));
    });
    active = Object.create(null);
    runtimes = [];
    tracked = emitters = particles = 0;
    bootstrapped = false;
  }

  function sync() {
    var level = mc.level;
    if (world === null ? level !== null : !world.equals(level)) {
      clear();
      world = level;
    }
    if (!world) return false;
    var generation = Number(YHDanmakuClient.getResourceGeneration());
    if (generation <= 0) return false;
    if (generation !== resourceGeneration) {
      clear();
      resourceGeneration = generation;
      loadRules();
    }
    return true;
  }

  function bootstrap() {
    bootstrapped = true;
    if (rules.length === 0) return;
    var projectiles = YHDanmakuClient.getProjectiles();
    for (var i = 0; i < projectiles.size() && tracked < MAX_TRACKED; i++) {
      var projectile = projectiles.get(i);
      start(projectile, null, false, function() { return YHDanmakuClient.track(Number(projectile.id)); });
    }
    if (tracked >= MAX_TRACKED) return;
    var entities = YHDanmakuClient.getWorldProjectiles();
    for (var j = 0; j < entities.size() && tracked < MAX_TRACKED; j++) {
      var entity = entities.get(j);
      start(YHDanmakuClient.snapshotWorldProjectile(entity), entity, false, function() { return true; });
    }
  }

  var disposed = false;
  global.yhDanmakuPhoton = { clear: clear, dispose: function() { disposed = true; clear(); } };
  function listen(callback) {
    return function(event) {
      if (disposed) return;
      try {
        callback(event);
      } catch (error) {
        warnOnce('adapter', error);
      }
    };
  }

  YHDanmakuEvents.projectileSpawned(listen(function(event) {
    if (sync()) start(event.projectile, null, true, function() { return event.track(); });
  }));
  YHDanmakuEvents.projectileUpdated(listen(function(event) {
    var projectile = event.projectile;
    update(keyOf(projectile, null), projectile);
  }));
  YHDanmakuEvents.projectileRemoved(listen(function(event) {
    var projectile = event.projectile;
    stop(keyOf(projectile, null), projectile, sync());
  }));
  YHDanmakuEvents.worldProjectileAdded(listen(function(event) {
    if (sync()) start(event.projectile, event.entity, true, function() { return true; });
  }));
  YHDanmakuEvents.worldProjectileRemoved(listen(function(event) {
    var projectile = event.projectile;
    stop(keyOf(projectile, event.entity), projectile, sync());
  }));
  YHDanmakuEvents.projectilesReset(listen(clear));

  ClientEvents.tick(listen(function() {
    if (!sync() || !mc.player || mc.isPaused()) return;
    tick++;
    runtimes = runtimes.filter(function(effect) {
      if (tick < effect.until && effect.runtime.isAlive()) return true;
      if (effect.until === Infinity) {
        // Release capacity once, while keeping the projectile's removal registration.
        effect.until = tick;
      }
      effect.runtime.destroy(true);
      emitters -= effect.budget.emitters;
      particles -= effect.budget.particles;
      return false;
    });
    if (!bootstrapped) bootstrap();
    Object.keys(active).forEach(function(key) {
      var entry = active[key];
      if (!entry.entity) return;
      if (entry.entity.isRemoved()) {
        stop(key, entry.last, true);
      } else {
        update(key, YHDanmakuClient.snapshotWorldProjectile(entry.entity));
      }
    });
  }));
})();
