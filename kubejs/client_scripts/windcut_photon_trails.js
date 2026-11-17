// Native Photon TrailEmitter owns history, vertex generation, materials and rendering.
// KJS supplies final wing positions and lifecycle only. No custom Java class or JavaAdapter.
(() => {
  if (global.windcutPhoton) global.windcutPhoton.clear();
  var Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
  var Player = Java.loadClass('net.minecraft.world.entity.player.Player');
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
  var active = {}, fading = [];
  var texture = new ResourceLocation(String(config.texture));
  var spacing = Number(config.smoothing.minVertexDistance);
  var subdivisionBudget = Number(config.smoothing.maxSubdivisions);
  if (!(spacing >= 0.05 && spacing <= 0.5) || !(subdivisionBudget >= 16 && subdivisionBudget <= 64)) throw new Error('Invalid trail smoothing');
  var travelDivisor = Math.sqrt(subdivisionBudget) - 2;
  ['glide', 'boost'].forEach(function(mode) {
    var style = config[mode];
    if (!style || !(style.lifetime > 0 && style.lifetime <= 20) || !(style.width > 0)) throw new Error('Invalid trail style: ' + mode);
  });
  function createEmitter(mode) {
    // Native default constructor enables Catmull-Rom. Each strip owns its config,
    // so adaptive spacing cannot affect another player, wing or fading strip.
    var emitter = new TrailEmitter(), preset = emitter.config, style = config[mode];
    preset.setLooping(true);
    preset.setTime(Number(style.lifetime));
    preset.setMinVertexDistance(spacing);
    preset.setParallelRendering(false);
    var width = new Curve(0, 2, 0, Number(style.width) * 0.5, 0, '', '');
    width.setCurves(new Beziers(0, 0, 0.25, 0.25, 0.75, 0.75, 1, 1));
    preset.setWidthOverTrail(width);
    preset.setColorOverTrail(new Color(-1));
    preset.material.setMaterial(new Texture(texture));
    preset.material.setCull(false);
    preset.material.setDepthTest(true);
    preset.material.setDepthMask(shaderPack);
    // With shaders, let Oculus select the pack's particle shader/framebuffer.
    // The fullscreen Photon compositor is disabled by default after a live black-screen
    // report. Fullbright and additive soft edges do not need that compositor.
    preset.material.getBlendMode().setDstColorFactor(DestFactor.ONE);
    preset.renderer.setBloomEffect(!shaderPack && config.vanillaBloom === true);
    preset.renderer.setLayer(shaderPack ? Layer.Opaque : Layer.Translucent);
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
    active = {}; fading = []; inverseView = null;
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
  function chain(mesh, name) {
    var bones = mesh.bakedBones, index = -1, result = [];
    for (var i = 0; i < bones.size(); i++) if (String(bones.get(i).name) === name) { index = i; break; }
    for (var at = index; at >= 0; at = bones.get(at).parentIdx) result.unshift(Number(at));
    return result;
  }
  function wingPoint(root, mesh, params, indices, anchor) {
    if (!indices.length) return null;
    var matrix = new Matrix4f(root);
    for (var i = 0; i < indices.length; i++) {
      var index = indices[i], bone = mesh.bakedBones.get(index), p = index * 12;
      if (Number(params[p + 6]) === 0 && Number(params[p + 7]) === 0 && Number(params[p + 8]) === 0) return null;
      matrix.translate((bone.pivotX - params[p + 3]) / 16, (bone.pivotY + params[p + 4]) / 16, (bone.pivotZ + params[p + 5]) / 16);
      matrix.rotateZ(params[p + 2]).rotateY(params[p + 1]).rotateX(params[p]);
      matrix.scale(params[p + 6], params[p + 7], params[p + 8]);
      matrix.translate(-bone.pivotX / 16, -bone.pivotY / 16, -bone.pivotZ / 16);
    }
    // OYSM mirrors authored Bedrock X before baking the geometry.
    return matrix.transformPosition(new Vector3f(-Number(anchor.x) / 16, Number(anchor.y) / 16, Number(anchor.z) / 16));
  }
  function post(event) {
    var mc = Minecraft.getInstance(), player = event.getEntity(), renderer = event.getRenderer();
    if (!(renderer instanceof PlayerRenderer) || !(player instanceof Player) || !mc.level || !mc.player ||
        Surface.isGui() || Preview.isPreviewPlayer(player) || Oculus.isRenderingShadowPass()) return;
    checkWorld(mc);
    if (inverseView === null || !player.level.equals(world) || !player.isAlive() || player.isSpectator() || player.isInvisibleTo(mc.player)) return;
    var cap = PlayerCapability.get(player).orElse(null);
    if (!cap || !cap.isModelReady() || !cap.getCurrentModel()) return;
    var model = cap.getCurrentModel(), mesh = model.getGeoModel(), values = cap.presentation().parameters();
    var selected = String(cap.getModelId()) + '/main' === String(config.model);
    var enabled = values.get(String(config.enabledParameter));
    var boost = values.get(String(config.boostParameter));
    var mode = Number(boost || 0) > 0.5 ? 'boost' : 'glide';
    var now = clock + Number(event.getPartialTick());
    var root = new Matrix4f(inverseView).mul(renderer.renderEarlyMat).scale(cap.getHeightScale(), cap.getWidthScale(), cap.getHeightScale());
    var uuid = String(player.uuid);
    for (var i = 0; i < config.anchors.length; i++) {
      var key = uuid + ':' + i, stream = active[key], anchor = config.anchors[i];
      if (!selected || Number(enabled || 0) <= 0.5) { stop(key, now); continue; }
      if (stream && (!stream.player.equals(player) || !stream.mesh.equals(mesh) || stream.mode !== mode)) { stop(key, now); stream = null; }
      var indices = stream ? stream.indices : chain(mesh, String(anchor.bone));
      var point = wingPoint(root, mesh, model.getMatrixData(), indices, anchor);
      if (!point || !point.isFinite()) { stop(key, now); continue; }
      // SRG Vec3 fields share their JS names with x()/y()/z(); field coercion crashes Rhino.
      var position = new Vector3f(camera.x() + point.x(), camera.y() + point.y(), camera.z() + point.z());
      if (stream && (position.distanceSquared(stream.position) > Number(config.breakDistance) * Number(config.breakDistance) || now - stream.lastSeen > 2)) {
        stop(key, now); stream = null;
      }
      if (!stream) {
        var emitter = createEmitter(mode), nativeConfig = emitter.config;
        emitter.setLevel(world);
        emitter.transform().position(position);
        stream = {emitter: emitter, config: nativeConfig, player: player, mesh: mesh, indices: indices,
          mode: mode, style: config[mode], tickTravel: 0, maxTickTravel: 0};
        color(stream, 1);
        active[key] = stream;
        mc.particleEngine.add(emitter);
      } else {
        // Native subdivision count grows with squared distance. Bound it by adapting
        // spacing to the largest complete tick's path length, including wing animation.
        // Keep the maximum while this strip lives so its older long segments stay bounded.
        stream.tickTravel += position.distance(stream.position);
        stream.maxTickTravel = Math.max(stream.maxTickTravel, stream.tickTravel);
        stream.config.setMinVertexDistance(Math.max(spacing, stream.maxTickTravel / travelDivisor));
        stream.emitter.transform().position(position);
      }
      stream.position = position;
      stream.lastSeen = now;
    }
  }
  function tick() {
    var mc = Minecraft.getInstance();
    checkWorld(mc);
    if (!world || mc.isPaused()) return;
    var now = ++clock; // Same unpaused client-tick unit as native Photon particle lifetimes.
    Object.keys(active).forEach(function(key) {
      var s = active[key];
      s.tickTravel = 0;
      if (!s.player.isAlive() || s.player.isRemoved() || now - s.lastSeen > 1) stop(key, now);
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
    beginFrame: function() { inverseView = null; },
    view: function(event) {
      if (!event.getStage().equals(Stage.AFTER_SKY) || Oculus.isRenderingShadowPass()) return;
      var mc = Minecraft.getInstance();
      checkWorld(mc);
      var usingShader = Photon.isUsingShaderPack();
      if (shaderPack !== usingShader) {
        clear();
        shaderPack = usingShader;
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
