// Native Photon TrailEmitter owns history, vertex generation, materials and rendering.
// KJS supplies final wing positions and lifecycle only. No custom Java class or JavaAdapter.
(() => {
  if (global.windcutPhoton) global.windcutPhoton.clear();
  var Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
  var Player = Java.loadClass('net.minecraft.world.entity.player.Player');
  var Curios = Java.loadClass('top.theillusivec4.curios.api.CuriosApi');
  var PlayerCapability = Java.loadClass('com.elfmcys.yesstevemodel.capability.PlayerCapability');
  var PlayerRenderer = Java.loadClass('com.elfmcys.yesstevemodel.client.renderer.CustomPlayerRenderer');
  var Preview = Java.loadClass('com.elfmcys.yesstevemodel.client.entity.PlayerPreviewEntity');
  var Surface = Java.loadClass('rip.ysm.api.client.PresentationRenderContext');
  var Oculus = Java.loadClass('rip.ysm.compat.oculus.OculusCompat');
  var Stage = Java.loadClass('net.minecraftforge.client.event.RenderLevelStageEvent$Stage');
  var Matrix4f = Java.loadClass('org.joml.Matrix4f');
  var Vector3f = Java.loadClass('org.joml.Vector3f');
  var Vector4f = Java.loadClass('org.joml.Vector4f');
  var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
  var TrailEmitter = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.trail.TrailEmitter');
  var Texture = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.material.TextureMaterial');
  var Curve = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.number.curve.Curve');
  var Beziers = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.number.curve.ECBCurves');
  var Color = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.number.color.Color');
  var DestFactor = Java.loadClass('com.mojang.blaze3d.platform.GlStateManager$DestFactor');
  var Photon = Java.loadClass('com.lowdragmc.photon.Photon');
  var Layer = Java.loadClass('com.lowdragmc.photon.client.gameobject.emitter.data.RendererSetting$Layer');
  var config = JsonIO.read('kubejs/config/windcut_trails.json');
  if (!config || !config.anchors || !config.anchors.length) throw new Error('Missing windcut_trails.json anchors');
  var world = null, inverseView = null, camera = null, clock = 0, shaderPack = null;
  var active = {}, fading = [], gearThisTick = {}, byItem = {};
  var localPost = false, localYsm = false;
  var pmxAnchors = Object.create(null), pmxApi = null, pmxModels = null, pmxVanillaModel = null;
  var pmxDefaults = [], pmxDefaultByModel = Object.create(null), reportedPmx = Object.create(null);
  function pmxOffset(values) {
    if (!values || values.length !== 3) return null;
    var offset = [Number(values[0]), Number(values[1]), Number(values[2])];
    return offset.every(Number.isFinite) ? offset : null;
  }
  var defaultPmx = config.pmxDefaults;
  var defaultOffset = defaultPmx && pmxOffset(defaultPmx.offset);
  var defaultBones = defaultPmx && defaultPmx.bones;
  for (var i = 0; defaultOffset && defaultBones && i < defaultBones.length; i++) {
    if (defaultBones[i]) pmxDefaults.push({ bone: String(defaultBones[i]), offset: defaultOffset, useFallbackInset: true });
  }
  var configuredPmx = config.pmxAnchors || [];
  for (var i = 0; i < configuredPmx.length; i++) {
    var entry = configuredPmx[i];
    if (!entry || !entry.model || !entry.bone) continue;
    var offset = pmxOffset(entry.offset);
    if (offset) pmxAnchors[String(entry.model)] = { bone: String(entry.bone), offset: offset };
  }
  if ((pmxDefaults.length || Object.keys(pmxAnchors).length) && Platform.isLoaded('mmdskin')) {
    try {
      pmxApi = Java.loadClass('com.shiroha.mmdskin.api.PlayerBoneAttachmentApi');
      pmxModels = Java.loadClass('com.shiroha.mmdskin.player.sync.PlayerModelSyncService');
      pmxVanillaModel = String(Java.loadClass('com.shiroha.mmdskin.config.UIConstants').DEFAULT_MODEL_NAME);
    } catch (error) {
      pmxApi = null;
      console.warn('[Windcut PMX] Attachment API unavailable: ' + error);
    }
  }
  var rearDistance = Number(config.fallbackRearDistance);
  if (!(rearDistance > 0 && rearDistance <= 8)) throw new Error('Invalid fallbackRearDistance (blocks)');
  var fallbackInset = config.fallbackInset == null ? 0 : Number(config.fallbackInset);
  if (!(fallbackInset >= 0 && fallbackInset <= 8)) throw new Error('Invalid fallbackInset (blocks)');
  var vanillaRearDistance = Math.max(0, rearDistance - fallbackInset);
  var profiles = [config].concat(JsonIO.read('kubejs/config/valkyrie_trails.json').profiles);
  profiles.forEach(function(profile, index) {
    profile.id = index === 0 ? 'windcut' : String(profile.id);
    byItem[String(profile.item)] = profile;
    profile.textureResource = new ResourceLocation(String(profile.texture || config.texture));
    if (!profile.anchors || !profile.anchors.length) throw new Error('Missing trail anchors: ' + profile.id);
  });
  var spacing = Number(config.smoothing.minVertexDistance);
  var subdivisionBudget = Number(config.smoothing.maxSubdivisions);
  if (!(spacing >= 0.05 && spacing <= 0.5) || !(subdivisionBudget >= 16 && subdivisionBudget <= 64)) throw new Error('Invalid trail smoothing');
  var travelDivisor = Math.sqrt(subdivisionBudget) - 2;
  profiles.forEach(function(profile) {
    ['glide', 'boost'].forEach(function(mode) {
      var style = profile[mode];
      if (!style || !(style.lifetime > 0 && style.lifetime <= 20) || !(style.width > 0)) throw new Error('Invalid trail style: ' + profile.id + ':' + mode);
    });
  });
  function createEmitter(profile, mode) {
    // Native default constructor enables Catmull-Rom. Each strip owns its config.
    var emitter = new TrailEmitter(), preset = emitter.config, style = profile[mode];
    preset.setLooping(true);
    preset.setTime(Number(style.lifetime));
    preset.setMinVertexDistance(spacing);
    preset.setParallelRendering(false);
    var width = new Curve(0, 2, 0, Number(style.width) * 0.5, 0, '', '');
    width.setCurves(new Beziers(0, 0, 0.25, 0.25, 0.75, 0.75, 1, 1));
    preset.setWidthOverTrail(width);
    preset.setColorOverTrail(new Color(-1));
    preset.material.setMaterial(new Texture(profile.textureResource));
    preset.material.setCull(false);
    preset.material.setDepthTest(true);
    preset.material.setDepthMask(shaderPack);
    // With shaders, use the post-entity particle pass so this frame's wing sample is visible immediately.
    // The fullscreen Photon compositor is disabled by default after a live black-screen
    // report. Fullbright and additive soft edges do not need that compositor.
    preset.material.getBlendMode().setDstColorFactor(DestFactor.ONE);
    preset.renderer.setBloomEffect(!shaderPack && config.vanillaBloom === true);
    preset.renderer.setLayer(Layer.Translucent);
    preset.renderer.setBloomColor(-1);
    preset.renderer.getCull().setEnable(false);
    return emitter;
  }
  function color(stream, fade) {
    var s = stream.style;
    stream.emitter.setRGBAColor(new Vector4f(Number(s.red), Number(s.green), Number(s.blue), Number(s.alpha) * fade));
  }
  function clear() {
    Object.keys(active).forEach(function(key) { active[key].emitter.remove(true); });
    fading.forEach(function(stream) { stream.emitter.remove(true); });
    active = {}; fading = []; gearThisTick = {}; inverseView = null;
  }
  function checkWorld(mc) {
    if (world === null || mc.level === null || !world.equals(mc.level)) { clear(); world = mc.level; }
  }
  function stop(key, now) {
    var stream = active[key];
    if (!stream) return;
    // Its Transform stays at the last valid point: the native temporary head is frozen too.
    stream.emitter.remove(false);
    stream.stopped = now;
    fading.push(stream);
    delete active[key];
  }
  function ancestors(bones, index) {
    var result = [];
    for (var at = index; at >= 0; at = bones.get(at).parentIdx) result.unshift(Number(at));
    return result;
  }
  function chain(mesh, name) {
    var bones = mesh.bakedBones;
    for (var i = 0; i < bones.size(); i++) if (String(bones.get(i).name) === name) return ancestors(bones, i);
    return [];
  }
  function rearChain(mesh) {
    var bones = mesh.bakedBones, body = -1, top = -1, tops = 0;
    for (var i = 0; i < bones.size(); i++) {
      var bone = bones.get(i), name = String(bone.name).toLowerCase();
      if (name === 'root') return ancestors(bones, i);
      if (name === 'allbody') body = i;
      if (bone.parentIdx < 0) { top = i; tops++; }
    }
    // Some rigs have separate GUI/effect trees; never pick an arbitrary first bone.
    return ancestors(bones, body >= 0 ? body : tops === 1 ? top : -1);
  }
  function renderRoot(renderer, cap) {
    return new Matrix4f(inverseView).mul(renderer.renderEarlyMat).scale(cap.getHeightScale(), cap.getWidthScale(), cap.getHeightScale());
  }
  function insetRearOffset(offset, matrix) {
    // The transformed local Z axis gives the world-block distance per local unit.
    var scale = Math.hypot(matrix.m20(), matrix.m21(), matrix.m22());
    return scale > 0 ? Math.sign(offset) * Math.max(0, Math.abs(offset) - fallbackInset / scale) : 0;
  }
  // The local point is in baked model units. An empty rear chain means the renderer's root.
  function bonePoint(root, mesh, params, indices, x, y, z, rearOffset) {
    var matrix = new Matrix4f(root);
    for (var i = 0; i < indices.length; i++) {
      var index = indices[i], bone = mesh.bakedBones.get(index), p = index * 12;
      if (Number(params[p + 6]) === 0 && Number(params[p + 7]) === 0 && Number(params[p + 8]) === 0) return null;
      matrix.translate((bone.pivotX - params[p + 3]) / 16, (bone.pivotY + params[p + 4]) / 16, (bone.pivotZ + params[p + 5]) / 16);
      matrix.rotateZ(params[p + 2]).rotateY(params[p + 1]).rotateX(params[p]);
      matrix.scale(params[p + 6], params[p + 7], params[p + 8]);
      matrix.translate(-bone.pivotX / 16, -bone.pivotY / 16, -bone.pivotZ / 16);
    }
    var localZ = z / 16;
    if (rearOffset) localZ += insetRearOffset(rearOffset, matrix);
    var point = matrix.transformPosition(new Vector3f(x / 16, y / 16, localZ));
    // Explicit methods avoid Rhino's SRG field/method collision on camera coordinates.
    var position = new Vector3f(camera.x() + point.x(), camera.y() + point.y(), camera.z() + point.z());
    return position;
  }
  function fallbackGear(player, uuid) {
    if (gearThisTick[uuid] !== undefined) return gearThisTick[uuid];
    var inv = Curios.getCuriosInventory(player).resolve().orElse(null);
    var slot = inv && inv.getCurios().get('booster'), stacks = slot && slot.getStacks();
    for (var i = 0; stacks && i < stacks.getSlots(); i++) {
      var stack = stacks.getStackInSlot(i);
      var profile = !stack.isEmpty() && byItem[String(stack.id)];
      if (profile) {
        var tag = stack.getNbt();
        return gearThisTick[uuid] = {profile: profile, mode: tag && tag.getByte('Active') === 1 ? 'boost' : 'glide'};
      }
    }
    return gearThisTick[uuid] = null;
  }
  function vanillaRearPoint(player, partial) {
    var pos = player.getPosition(partial), look = player.getViewVector(partial);
    return new Vector3f(pos.x() - look.x() * vanillaRearDistance,
      pos.y() + player.getBbHeight() * 0.5 - look.y() * vanillaRearDistance, pos.z() - look.z() * vanillaRearDistance);
  }
  function pmxPoint(player, modelId, anchor) {
    var transform = pmxApi.findWorldTransform(player, modelId, anchor.bone).orElse(null);
    if (!transform) return null;
    // The current draw matrix already includes MMDskin's full glide pose and model scale.
    var z = anchor.offset[2];
    if (anchor.useFallbackInset) z = insetRearOffset(z, transform);
    transform.translate(anchor.offset[0], anchor.offset[1], z);
    var point = new Vector3f(transform.m30(), transform.m31(), transform.m32());
    return point.isFinite() ? point : null;
  }
  function samplePmx(event, mc) {
    var player = mc.player;
    if (!player || !world) return;
    var uuid = String(player.uuid), key = uuid + ':pmx';
    var partial = Number(event.getPartialTick()), now = clock + partial;
    if (localYsm || !player.isFallFlying() || !player.isAlive() || player.isRemoved() ||
        player.isSpectator() || player.isInvisibleTo(player)) {
      stop(key, now);
      return;
    }
    var gear = fallbackGear(player, uuid);
    if (!gear) { stop(key, now); return; }
    var profile = player.profile;
    var selectedModel = pmxModels.getPlayerModel(profile.getId(), profile.getName(), true);
    if (!selectedModel || String(selectedModel) === pmxVanillaModel) {
      stop(key, now);
      return;
    }
    var modelId = String(selectedModel), override = pmxAnchors[modelId];
    var cached = pmxDefaultByModel[modelId];
    var anchor = override || cached;
    if (!anchor && !pmxDefaults.length) { stop(key, now); return; }
    var position = anchor ? pmxPoint(player, modelId, anchor) : null;
    if (!position && override && cached && cached.bone !== override.bone) {
      anchor = cached;
      position = pmxPoint(player, modelId, anchor);
    }
    for (var i = 0; !position && i < pmxDefaults.length; i++) {
      var candidate = pmxDefaults[i];
      if (candidate === cached || (override && candidate.bone === override.bone)) continue;
      position = pmxPoint(player, modelId, candidate);
      if (position) {
        anchor = candidate;
        pmxDefaultByModel[modelId] = candidate;
      }
    }
    var attached = position !== null;
    var source = modelId + (attached ? ':bone:' + anchor.bone : ':center');
    if (!attached) {
      if (localPost) { stop(key, now); return; }
      position = vanillaRearPoint(player, partial);
      if (!position.isFinite()) { stop(key, now); return; }
    } else {
      stop(uuid + ':rear', now);
    }
    var stream = active[key];
    if (stream && (!stream.player.equals(player) || stream.modelId !== source ||
        stream.profile !== gear.profile || stream.mode !== gear.mode)) {
      stop(key, now);
      stream = null;
    }
    updateStream(key, stream, now, partial, player, gear.profile, gear.mode, position, null, [], source);
    if (!reportedPmx[source]) {
      reportedPmx[source] = true;
      console.log('[Windcut PMX] ' + (attached ? 'Attached to ' + anchor.bone : 'Using center fallback') + ' for ' + modelId);
    }
  }
  function updateStream(key, stream, now, partial, player, profile, mode, position, mesh, indices, modelId) {
    if (stream && (position.distanceSquared(stream.position) > Number(config.breakDistance) * Number(config.breakDistance) || now - stream.lastSeen > 2)) {
      stop(key, now); stream = null;
    }
    if (!stream) {
      var emitter = createEmitter(profile, mode);
      emitter.setLevel(world);
      emitter.transform().position(position);
      stream = {emitter: emitter, config: emitter.config, player: player, mesh: mesh, indices: indices,
        profile: profile, modelId: modelId, mode: mode, style: profile[mode], tickTravel: 0, maxTickTravel: 0};
      color(stream, 1);
      active[key] = stream;
      Minecraft.getInstance().particleEngine.add(emitter);
    } else {
      // Bound native Catmull-Rom expansion using the largest complete tick path.
      stream.tickTravel += position.distance(stream.position);
      stream.maxTickTravel = Math.max(stream.maxTickTravel, stream.tickTravel);
      stream.config.setMinVertexDistance(Math.max(spacing, stream.maxTickTravel / travelDivisor));
      stream.emitter.transform().position(position);
    }
    stream.position = position;
    stream.lastSeen = now;
  }
  function post(event) {
    var mc = Minecraft.getInstance(), player = event.getEntity(), renderer = event.getRenderer();
    if (!(player instanceof Player) || !mc.level || !mc.player ||
        Surface.isGui() || Preview.isPreviewPlayer(player) || Oculus.isRenderingShadowPass()) return;
    checkWorld(mc);
    if (inverseView === null || !player.level.equals(world) || !player.isAlive() || player.isSpectator() || player.isInvisibleTo(mc.player)) return;
    var cap = renderer instanceof PlayerRenderer ? PlayerCapability.get(player).orElse(null) : null;
    var model = cap && cap.isModelReady() ? cap.getCurrentModel() : null;
    if (player.equals(mc.player)) {
      localPost = true;
      if (model) localYsm = true;
    }
    var modelId = model ? String(cap.getModelId()) + '/main' : '';
    var uuid = String(player.uuid);
    var partial = Number(event.getPartialTick()), now = clock + partial;
    var root = null, attached = false;
    profiles.forEach(function(profile) {
      var selected = modelId === String(profile.model);
      var values = selected && cap.presentation().parameters();
      var enabled = selected && values.get(String(profile.enabledParameter));
      var boost = selected && values.get(String(profile.boostParameter));
      var mode = Number(boost || 0) > 0.5 ? 'boost' : 'glide';
      var mesh = null;
      if (selected && Number(enabled || 0) > 0.5) {
        attached = true;
        mesh = model.getGeoModel();
        if (!root) root = renderRoot(renderer, cap);
      }
      for (var i = 0; i < profile.anchors.length; i++) {
        var key = uuid + ':' + profile.id + ':' + i, stream = active[key], anchor = profile.anchors[i];
        if (!selected || Number(enabled || 0) <= 0.5) { stop(key, now); continue; }
        if (stream && (!stream.player.equals(player) || !stream.mesh.equals(mesh) || stream.mode !== mode)) { stop(key, now); stream = null; }
        var indices = stream ? stream.indices : chain(mesh, String(anchor.bone));
        // Dedicated anchors are authored in Bedrock coordinates (baked X is mirrored).
        var position = indices.length && bonePoint(root, mesh, model.getMatrixData(), indices, -Number(anchor.x), Number(anchor.y), Number(anchor.z));
        if (!position || !position.isFinite()) { stop(key, now); continue; }
        updateStream(key, stream, now, partial, player, profile, mode, position, mesh, indices, modelId);
      }
    });
    var key = uuid + ':rear', stream = active[key];
    var gear = !attached && player.isFallFlying() && fallbackGear(player, uuid);
    if (!gear || modelId === String(gear.profile.model)) { stop(key, now); return; }
    var rearMesh = model && model.getGeoModel();
    if (stream && (!stream.player.equals(player) || stream.modelId !== modelId || (rearMesh ? !rearMesh.equals(stream.mesh) : !!stream.mesh)
        || stream.profile !== gear.profile || stream.mode !== gear.mode)) {
      stop(key, now); stream = null;
    }
    var indices = [], rear;
    if (rearMesh) {
      indices = stream ? stream.indices : rearChain(rearMesh);
      var pivot = indices.length ? rearMesh.bakedBones.get(indices[indices.length - 1]) : null;
      rear = bonePoint(renderRoot(renderer, cap), rearMesh, model.getMatrixData(), indices,
        pivot ? pivot.pivotX : 0, pivot ? pivot.pivotY : 0, pivot ? pivot.pivotZ : 0, rearDistance);
    } else {
      rear = vanillaRearPoint(player, partial);
    }
    if (!rear || !rear.isFinite()) { stop(key, now); return; }
    updateStream(key, stream, now, partial, player, gear.profile, gear.mode, rear, rearMesh, indices, modelId);
  }
  function tick() {
    var mc = Minecraft.getInstance();
    checkWorld(mc);
    if (!world || mc.isPaused()) return;
    gearThisTick = {};
    var now = ++clock; // Same unpaused client-tick unit as native Photon particle lifetimes.
    Object.keys(active).forEach(function(key) {
      var s = active[key];
      if (!s.player.isAlive() || s.player.isRemoved() || now - s.lastSeen > 1) stop(key, now);
      s.tickTravel = 0;
    });
    fading = fading.filter(function(s) {
      var remaining = Math.min(1, 1 - (now - s.stopped) / Number(s.style.lifetime));
      if (remaining <= 0 || s.emitter.getParticleAmount() === 0) { s.emitter.remove(true); return false; }
      color(s, remaining * remaining);
      return true;
    });
  }
  global.windcutPhoton = {
    failed: false,
    beginFrame: function() { inverseView = null; localPost = localYsm = false; },
    view: function(event) {
      var stage = event.getStage();
      if ((!stage.equals(Stage.AFTER_SKY) && !(pmxApi && stage.equals(Stage.AFTER_ENTITIES))) ||
          Oculus.isRenderingShadowPass()) return;
      var mc = Minecraft.getInstance();
      checkWorld(mc);
      var usingShader = Photon.isUsingShaderPack();
      if (shaderPack !== usingShader) {
        clear();
        shaderPack = usingShader;
      }
      if (stage.equals(Stage.AFTER_ENTITIES)) {
        if (Surface.isGui()) return;
        try {
          samplePmx(event, mc);
        } catch (error) {
          pmxApi = null;
          if (mc.player) stop(String(mc.player.uuid) + ':pmx', clock);
          console.error('[Windcut PMX] Disabled after an error: ' + error);
        }
        return;
      }
      inverseView = new Matrix4f(event.getPoseStack().last().pose()).invert();
      camera = event.getCamera().getPosition();
    },
    post: post, tick: tick, clear: clear
  };
  // Generated client assets are rebuilt on resource reload. Clear on the client thread;
  // use the current bridge because this task can outlive a client-script reload.
  ClientEvents.highPriorityAssets(() => {
    Minecraft.getInstance().execute(() => {
      if (global.windcutPhoton) global.windcutPhoton.clear();
    });
  });
})();
