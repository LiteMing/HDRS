import dev.latvian.mods.rhino.*;
import dev.latvian.mods.rhino.mod.util.MinecraftRemapper;
import com.lowdragmc.photon.client.gameobject.emitter.trail.*;
import com.lowdragmc.photon.client.gameobject.particle.TrailParticle;
import com.lowdragmc.lowdraglib.gui.editor.ui.sceneeditor.data.Transform;
import com.elfmcys.yesstevemodel.resource.*;
import com.elfmcys.yesstevemodel.geckolib3.geo.render.built.GeoModel;
import dev.latvian.mods.kubejs.BuiltinKubeJSPlugin;
import dev.latvian.mods.kubejs.util.ClassFilter;
import dev.latvian.mods.kubejs.util.JsonIO;
import dev.latvian.mods.kubejs.util.MapJS;
import com.google.gson.JsonParser;
import org.joml.*;
import com.mojang.blaze3d.vertex.PoseStack;
import java.nio.file.*;
import java.util.*;
import static java.lang.Math.max;
import static java.lang.Math.PI;

/** Real constructors/history; world, entity, GUI and events are fixtures. No game/GL startup. */
public class CheckWindcutTrail {
    static int checks;
    static void check(boolean value, String message) { checks++; if (!value) throw new AssertionError(message); }
    public static class World { public long gameTime; }
    public static class Player {
        public World level;
        public String uuid = "player-a";
        public final com.mojang.authlib.GameProfile profile = new com.mojang.authlib.GameProfile(new UUID(1, 2), "FixturePlayer");
        public boolean alive = true, removed;
        public boolean flying = true;
        public boolean isFallFlying() { return flying; }
        public float getBbHeight() { return .6f; }
        public net.minecraft.world.phys.Vec3 getPosition(float partial) {
            return new net.minecraft.world.phys.Vec3(100 + partial, 5, -2);
        }
        public net.minecraft.world.phys.Vec3 look = new net.minecraft.world.phys.Vec3(0, 0, 1);
        public net.minecraft.world.phys.Vec3 getViewVector(float partial) { return look; }
        public boolean isAlive() { return alive; }
        public boolean isRemoved() { return removed; }
        public boolean isSpectator() { return false; }
        public boolean isInvisibleTo(Player player) { return false; }
    }
    public static class Model {
        final GeoModel mesh;
        final float[] params;
        Model(GeoModel mesh) {
            this.mesh = mesh; params = new float[mesh.bakedBones.size() * 12];
            for (int i = 0; i < mesh.bakedBones.size(); i++) {
                var bone = mesh.bakedBones.get(i);
                params[i*12] = bone.rotX; params[i*12+1] = bone.rotY; params[i*12+2] = bone.rotZ;
                params[i*12+6] = params[i*12+7] = params[i*12+8] = 1;
            }
        }
        public GeoModel getGeoModel() { return mesh; }
        public float[] getMatrixData() { return params; }
    }
    public static class Presentation {
        public final Map<String, Float> values = new HashMap<>();
        public Map<String, Float> parameters() { return values; }
    }
    public static class Cap {
        static Cap instance;
        public String id = "HCDRS/「博丽灵梦」";
        public Model model;
        final Presentation presentation = new Presentation();
        public static Optional<Cap> get(Player p) { return Optional.of(instance); }
        public boolean isModelReady() { return true; }
        public Model getCurrentModel() { return model; }
        public String getModelId() { return id; }
        public Presentation presentation() { return presentation; }
        public float getHeightScale() { return .7f; }
        public float getWidthScale() { return .9f; }
    }
    public static class Renderer { public Matrix4f renderEarlyMat = new Matrix4f().translate(1, 2, 3); }
    public static class Surface { static boolean gui; public static boolean isGui() { return gui; } }
    public static class Oculus { static boolean shadow; public static boolean isRenderingShadowPass() { return shadow; } }
    public static class Photon { static boolean shaders; public static boolean isUsingShaderPack() { return shaders; } }
    public static class Preview { static boolean preview; public static boolean isPreviewPlayer(Player p) { return preview; } }
    public static class Stage {
        public static final Stage AFTER_SKY = new Stage(), AFTER_ENTITIES = new Stage();
    }
    public static class PmxFixture {
        public static final String DEFAULT_MODEL_NAME = "默认 (原版渲染)";
        static String modelId;
        static Matrix4d pose;
        static Set<String> bones = Set.of("腰");
        static List<String> queries = new ArrayList<>();
        public static String getPlayerModel(UUID uuid, String playerName, boolean local) {
            if (!new UUID(1, 2).equals(uuid) || !"FixturePlayer".equals(playerName) || !local) {
                throw new AssertionError("PMX model lookup received the wrong player profile");
            }
            return modelId;
        }
        public static Optional<Matrix4d> findWorldTransform(Player player, String modelId, String boneName) {
            if (!PmxFixture.modelId.equals(modelId)) throw new AssertionError("PMX API received the wrong model");
            queries.add(boneName);
            return pose != null && bones.contains(boneName) ? Optional.of(new Matrix4d(pose)) : Optional.empty();
        }
    }
    public static class Camera {
        public net.minecraft.world.phys.Vec3 getPosition() { return new net.minecraft.world.phys.Vec3(1700, 100, 1000); }
    }
    public static class View {
        public Stage getStage() { return Stage.AFTER_SKY; }
        public float getPartialTick() { return .3f; }
        public PoseStack getPoseStack() { return new PoseStack(); }
        public Camera getCamera() { return new Camera(); }
    }
    public static class Post {
        public Player getEntity() { return MC.client.player; }
        public Object getRenderer() { return renderer; }
        public float getPartialTick() { return .3f; }
    }
    public static class Stack {
        public String id = "";
        public byte active;
        public boolean isEmpty() { return id.isEmpty(); }
        public Stack getNbt() { return this; }
        public byte getByte(String key) { return key.equals("Active") ? active : 0; }
    }
    public static class GearSlot {
        public GearSlot getStacks() { return this; }
        public int getSlots() { return 1; }
        public Stack getStackInSlot(int i) { return stack; }
    }
    static final Stack stack = new Stack();
    public static class Curios {
        public static Curios getCuriosInventory(Player p) { return new Curios(); }
        public Optional<Curios> resolve() { return Optional.of(this); }
        public Map<String,GearSlot> getCurios() { return Map.of("booster",new GearSlot()); }
    }
    // Exercise exact native Photon constructors, Transform and history; replace only Level/engine wiring.
    public static class Emitter {
        public final TrailEmitter nativeEmitter;
        public final TrailConfig config;
        public final Transform transform;
        public boolean stopped, forced;
        public Emitter(TrailConfig config) {
            nativeEmitter = new TrailEmitter(config); // This MUST be the registered native class.
            this.config = nativeEmitter.config;
            transform = nativeEmitter.transform;
        }
        public Emitter() {
            nativeEmitter = new TrailEmitter();
            config = nativeEmitter.config;
            transform = nativeEmitter.transform;
        }
        public Transform transform() { return nativeEmitter.transform(); }
        public void setLevel(World world) {}
        public void setRGBAColor(Vector4f color) { nativeEmitter.setRGBAColor(color); }
        public void remove(boolean force) { stopped = true; forced |= force; nativeEmitter.remove(force); }
        public int getParticleAmount() { return nativeEmitter.getParticleAmount(); }
    }
    public static class Engine {
        public List<Emitter> all = new ArrayList<>();
        public void add(Emitter emitter) { all.add(emitter); }
    }
    public static class Client {
        public World level = new World();
        public Player player = new Player();
        public Engine particleEngine = new Engine();
        final Queue<Runnable> tasks = new ArrayDeque<>();
        public void execute(Runnable task) { tasks.add(task); }
        void runTasks() { while (!tasks.isEmpty()) tasks.remove().run(); }
        public boolean isPaused() { return false; }
    }
    public static class MC { static final Client client = new Client(); public static Client getInstance() { return client; } }
    public static class Startup { public boolean firstLoad = true; }
    public static class KubeJS { static Startup startup = new Startup(); public static Startup getStartupScriptManager() { return startup; } }
    public static class Phase { public String phase; Phase(String phase) { this.phase = phase; } }
    static final Renderer renderer = new Renderer();
    static Context cx;
    static Scriptable scope;
    static Object js(String source) { return cx.evaluateString(scope, source, "probe", 1, null); }
    static void load(String path) throws Exception { cx.evaluateString(scope, Files.readString(Path.of(path)), path, 1, null); }
    static void call(String method, Object arg) {
        var bridge = (Scriptable) ScriptableObject.getProperty((Scriptable)ScriptableObject.getProperty(scope, "global", cx), "windcutPhoton", cx);
        var fn = (Function)ScriptableObject.getProperty(bridge, method, cx);
        fn.call(cx, scope, bridge, new Object[]{Context.javaToJS(cx, arg, scope)});
    }
    static TrailParticle particle(Emitter e) throws Exception {
        var field = TrailEmitter.class.getDeclaredField("trailParticle"); field.setAccessible(true);
        return (TrailParticle) field.get(e.nativeEmitter);
    }
    static Model loadGearModel(String folder, String candidate) throws Exception {
        var files = new HashMap<String, byte[]>();
        for (Path root : List.of(Path.of("config/yes_steve_model/custom/HCDRS").resolve(folder), Path.of(candidate))) {
            try (var walk = Files.walk(root)) {
                for (Path path : walk.filter(Files::isRegularFile).toList())
                    files.put(root.relativize(path).toString().replace('\\', '/'), Files.readAllBytes(path));
            }
        }
        var raw = new YSMFolderDeserializer(files).deserialize();
        return new Model(YSMClientMapper.buildParsedBundle(raw, "probe").getMainModelData().getModels().get(0));
    }
    public static void main(String[] args) throws Exception {
        // Regression for the reported crash: construct the ACTUAL native emitter with LDLib 1.0.52.
        var direct = new TrailEmitter(new TrailConfig());
        check(direct.name().equals("trail"), "Native TrailEmitter registration/name failed");
        direct.remove(true);
        var files = new HashMap<String,byte[]>();
        var root = Path.of("config/yes_steve_model/custom/HCDRS/「博丽灵梦」");
        try (var walk = Files.walk(root)) {
            for (Path p : walk.filter(Files::isRegularFile).toList()) files.put(root.relativize(p).toString().replace('\\','/'), Files.readAllBytes(p));
        }
        var raw = new YSMFolderDeserializer(files).deserialize();
        Cap.instance = new Cap();
        Cap.instance.model = new Model(YSMClientMapper.buildParsedBundle(raw, "probe").getMainModelData().getModels().get(0));
        Cap.instance.presentation.values.put("v.hcdrs_windcut_trail", 1f);
        Cap.instance.presentation.values.put("v.hcdrs_windcut_boost", 0f);
        MC.client.player.level = MC.client.level;
        cx = Context.enter();
        try (var mappings = new java.util.zip.GZIPInputStream(Context.class.getResourceAsStream("/mm.jsmappings"))) {
            cx.setRemapper(MinecraftRemapper.load(mappings, false));
        }
        scope = cx.initStandardObjects();
        var types = new HashMap<String,Class<?>>();
        types.put("com.lowdragmc.photon.Photon", Photon.class);
        types.put("net.minecraft.client.Minecraft", MC.class);
        types.put("net.minecraft.world.entity.player.Player", Player.class);
        types.put("top.theillusivec4.curios.api.CuriosApi", Curios.class);
        types.put("com.elfmcys.yesstevemodel.capability.PlayerCapability", Cap.class);
        types.put("com.elfmcys.yesstevemodel.client.renderer.CustomPlayerRenderer", Renderer.class);
        types.put("com.elfmcys.yesstevemodel.client.entity.PlayerPreviewEntity", Preview.class);
        types.put("rip.ysm.api.client.PresentationRenderContext", Surface.class);
        types.put("rip.ysm.compat.oculus.OculusCompat", Oculus.class);
        types.put("net.minecraftforge.client.event.RenderLevelStageEvent$Stage", Stage.class);
        types.put("com.lowdragmc.photon.client.gameobject.emitter.trail.TrailEmitter", Emitter.class);
        types.put("dev.latvian.mods.kubejs.KubeJS", KubeJS.class);
        types.put("com.shiroha.mmdskin.api.PlayerBoneAttachmentApi", PmxFixture.class);
        types.put("com.shiroha.mmdskin.player.sync.PlayerModelSyncService", PmxFixture.class);
        types.put("com.shiroha.mmdskin.config.UIConstants", PmxFixture.class);
        var filter = new ClassFilter();
        // Installed registerClasses ignores ScriptType; avoid its game-path static initializer in this headless test.
        new BuiltinKubeJSPlugin().registerClasses(null, filter);
        check(!filter.isAllowed("java.lang.Class"), "Actual KubeJS filter did not reject the reported class");
        js("var global={},Java={},hooks={},assetCallback=null, errors=[]; var Platform={isLoaded:function(id){return id==='mmdskin';}}; var console={log:function(){},warn:function(e){errors.push(String(e));},error:function(e){errors.push(String(e));}}; var ForgeEvents={onEvent:function(n,f){hooks[n]=f;}};var ClientEvents={highPriorityAssets:function(f){assetCallback=f;}};");
        Scriptable java = (Scriptable)ScriptableObject.getProperty(scope,"Java",cx);
        ScriptableObject.putProperty(java,"loadClass",new BaseFunction() {
            @Override public Object call(Context context, Scriptable s, Scriptable self, Object[] a) {
                try {
                    String name = context.toString(a[0]);
                    if (!filter.isAllowed(name)) throw Context.reportRuntimeError("Class is not allowed by class filter: " + name, context);
                    return new NativeJavaClass(context,s,types.containsKey(name)?types.get(name):Class.forName(name));
                }
                catch (ClassNotFoundException e) { throw new RuntimeException(e); }
            }
        },cx);
        var windcutFixture = JsonIO.readJson(Path.of("kubejs/config/windcut_trails.json")).getAsJsonObject();
        windcutFixture.getAsJsonArray("pmxAnchors").add(JsonParser.parseString("""
            {"model":"@pmx_fixture_variant","bone":"CustomHips","offset":[4,2,-1]}
            """));
        var valkyrieConfig = JsonIO.read(Path.of("kubejs/config/valkyrie_trails.json"));
        ScriptableObject.putProperty(scope, "windcutConfig", Context.javaToJS(cx, MapJS.of(windcutFixture), scope), cx);
        ScriptableObject.putProperty(scope, "valkyrieConfig", Context.javaToJS(cx, valkyrieConfig, scope), cx);
        js("var JsonIO={read:function(p){return String(p).indexOf('valkyrie_trails')>=0?valkyrieConfig:windcutConfig;}};");
        boolean rejected = false;
        try { js("Java.loadClass('java.lang.Class');"); }
        catch (EvaluatorException e) { rejected = e.getMessage().contains("Class is not allowed by class filter"); }
        check(rejected, "Script loader bypassed the actual KubeJS filter");
        // Test the actual Photon object, including its same-named transform field AND method.
        ScriptableObject.putProperty(scope, "emitter", Context.javaToJS(cx, direct, scope), cx);
        var probePosition = new Vector3f(12, 34, 56);
        ScriptableObject.putProperty(scope, "position", Context.javaToJS(cx, probePosition, scope), cx);
        boolean fieldChainRejected = false;
        try { js("emitter.transform.position(position);"); }
        catch (EcmaError e) { fieldChainRejected = e.getMessage().contains("Cannot find function position"); }
        check(fieldChainRejected, "Actual Photon transform field/method collision was not reproduced");
        String transformWrite = Files.readAllLines(Path.of("kubejs/client_scripts/windcut_photon_trails.js")).stream()
                .map(String::trim).filter(s -> s.startsWith("emitter.transform")).findFirst().orElseThrow();
        js(transformWrite);
        check(direct.transform().position().equals(probePosition), "Deployed transform write failed on actual Photon object");
        load("kubejs/startup_scripts/windcut_photon_events.js");
        KubeJS.startup.firstLoad = false;
        load("kubejs/startup_scripts/windcut_photon_events.js");
        check(cx.toNumber(js("Object.keys(hooks).length")) == 4, "Startup duplicated hooks");
        load("kubejs/client_scripts/windcut_photon_trails.js");
        call("view",new View()); call("post",new Post());
        check(MC.client.particleEngine.all.size()==2,"Package/main matching did not emit both wings");
        var right = MC.client.particleEngine.all.get(0);
        var left = MC.client.particleEngine.all.get(1);
        float initialAlpha = right.nativeEmitter.getRGBAColor().w;
        check(right.nativeEmitter.config.isSmoothInterpolation(),"Native Catmull-Rom smoothing disabled");
        check(right.nativeEmitter.config != left.nativeEmitter.config,"Trail configuration leaked between wings");
        check(right.nativeEmitter.config.getTime()==8,"Glide lifetime wrong");
        check(!right.nativeEmitter.config.renderer.isBloomEffect(), "Default trail still runs the reported fullscreen black-screen compositor");
        check(particle(right).getRealLight(.5f)==net.minecraft.client.renderer.LightTexture.FULL_BRIGHT,"Disabling bloom lost native fullbright lighting");
        check(right.nativeEmitter.config.material.getBlendMode().getDstColorFactor() == com.mojang.blaze3d.platform.GlStateManager.DestFactor.ONE,
                "Trail darkens the background instead of adding emission");
        right.nativeEmitter.tick(); left.nativeEmitter.tick();
        Vector3f old = particle(right).getTails().getPosition(0);
        MC.client.level.gameTime=1; renderer.renderEarlyMat.translate(2,0,0);
        call("view",new View()); call("post",new Post()); right.nativeEmitter.tick();
        check(particle(right).getTails().size()==2,"Native history not accumulating");
        check(particle(right).getTails().getPosition(0).equals(old),"Old world point moved with player");
        check(particle(right).getTails().getPosition(1).x > old.x+1.9,"Wing did not follow model transform");
        Surface.gui=true; call("post",new Post()); Surface.gui=false;
        Oculus.shadow=true; call("post",new Post()); Oculus.shadow=false;
        Preview.preview=true; call("post",new Post()); Preview.preview=false;
        check(MC.client.particleEngine.all.size()==2,"GUI/shadow/preview spawned effects");
        Cap.instance.presentation.values.put("v.hcdrs_windcut_boost",1f); call("post",new Post());
        check(MC.client.particleEngine.all.size()==4 && right.stopped && left.stopped,"Boost transition did not freeze old emitters");
        check(MC.client.particleEngine.all.get(2).nativeEmitter.config.getTime()==14,"Boost lifetime wrong");
        Vector3f frozen=right.transform.position();
        renderer.renderEarlyMat.translate(2,0,0); call("post",new Post());
        check(right.transform.position().equals(frozen),"Stopped native head was dragged");
        MC.client.level.gameTime=2; call("tick",null);
        check(right.nativeEmitter.getRGBAColor().w < initialAlpha,"Stopped trail did not fade");
        Cap.instance.id="other"; call("post",new Post());
        check(MC.client.particleEngine.all.get(2).stopped,"Wrong model continued emitting");
        Cap.instance.id="HCDRS/「博丽灵梦」"; call("post",new Post());
        int before=MC.client.particleEngine.all.size();
        renderer.renderEarlyMat.translate(1000,0,0); call("post",new Post());
        check(MC.client.particleEngine.all.size()==before+2,"Teleport did not split strips");
        js("var clearCalls=0, clearOriginal=global.windcutPhoton.clear; global.windcutPhoton.clear=function(){clearCalls++;clearOriginal();};");
        js("assetCallback();");
        check(cx.toNumber(js("clearCalls")) == 0, "Asset generation mutated particles off the client thread");
        MC.client.runTasks();
        check(cx.toNumber(js("clearCalls")) == 1, "Resource asset callback did not dispatch clear");
        check(MC.client.particleEngine.all.stream().allMatch(e -> e.forced),"Resource reload leaked emitters: " + js("JSON.stringify(errors)") + "; forced=" + MC.client.particleEngine.all.stream().map(e -> e.forced).toList());
        call("view",new View()); call("post",new Post());
        load("kubejs/client_scripts/windcut_photon_trails.js");
        check(MC.client.particleEngine.all.stream().allMatch(e -> e.forced),"Client script reload leaked emitters");
        call("view",new View()); call("post",new Post());
        MC.client.level = new World(); MC.client.player.level = MC.client.level; call("tick",null);
        check(MC.client.particleEngine.all.stream().allMatch(e -> e.forced),"World switch leaked emitters");
        call("view",new View()); call("post",new Post());
        int lastPair = MC.client.particleEngine.all.size()-2;
        Cap.instance.presentation.values.put("v.hcdrs_windcut_trail",0f); call("post",new Post());
        check(MC.client.particleEngine.all.get(lastPair).stopped && MC.client.particleEngine.all.get(lastPair+1).stopped,"Unequip/landing kept emitting");
        Cap.instance.presentation.values.put("v.hcdrs_windcut_trail",1f);
        var bones=Cap.instance.model.mesh.bakedBones;
        int gate=-1;
        for(int i=0;i<bones.size();i++) if(bones.get(i).name.startsWith("HcdrsWindcut_visible_") && bones.get(i).name.contains("main_right")) { gate=i;break; }
        check(gate>=0,"Real visibility gate not found");
        for(int j=6;j<9;j++) Cap.instance.model.params[gate*12+j]=0;
        int oldCount=MC.client.particleEngine.all.size(); call("post",new Post());
        check(MC.client.particleEngine.all.size()==oldCount+1,"Hidden ancestor emitted a native trail");
        for(int j=6;j<9;j++) Cap.instance.model.params[gate*12+j]=1;
        call("post",new Post());
        var newest=MC.client.particleEngine.all.get(MC.client.particleEngine.all.size()-1);
        // No world rendering for several client ticks: a stale endpoint must stop following.
        call("tick",null);call("tick",null);call("tick",null);
        check(newest.stopped,"Offscreen stream did not stop");
        call("view",new View());call("post",new Post());
        newest=MC.client.particleEngine.all.get(MC.client.particleEngine.all.size()-1);
        MC.client.player.alive=false;call("tick",null);MC.client.player.alive=true;
        check(newest.stopped,"Dead player kept emitting");
        // Deferred packs need their own particle shader, before deferred lighting,
        // and a written depth to distinguish the ribbon from sky/background pixels.
        Photon.shaders=true;
        call("beginFrame",null); call("view",new View()); call("post",new Post());
        var shaderRight=MC.client.particleEngine.all.get(MC.client.particleEngine.all.size()-2);
        check(newest.forced,"Shader toggle retained particles from the old render pipeline");
        check(!shaderRight.config.renderer.isBloomEffect(),"Shader pack still forced Photon's incompatible MRT shader");
        check(shaderRight.config.renderer.getLayer()==com.lowdragmc.photon.client.gameobject.emitter.data.RendererSetting.Layer.Translucent,
                "Shader trail must render after the entity's current-frame wing sample");
        check(shaderRight.config.material.isDepthMask(),"Deferred pack ribbon omitted depth writes");
        check(particle(shaderRight).getRealLight(.5f)==net.minecraft.client.renderer.LightTexture.FULL_BRIGHT,"Shader ribbon lost fullbright lighting");
        shaderRight.nativeEmitter.tick();
        boolean subdivided=false, bounded=true, finite=true;
        boolean tickSampled=false;
        int maxCurvePoints=0;
        for(int n=0;n<40;n++) {
            // Multiple rendered positions feed the next native 20 Hz history sample.
            int rawBeforeTick = particle(shaderRight).getRawTails().size();
            for(int frame=0;frame<4;frame++) {
                renderer.renderEarlyMat.translate(n%2==0 ? 1.875f : -1.875f, (n%3-1)*.5f, .2f);
                call("view",new View()); call("post",new Post());
            }
            check(particle(shaderRight).getRawTails().size() == rawBeforeTick,
                    "Render-frame transform updates entered native history before its tick");
            shaderRight.nativeEmitter.tick();
            var p=particle(shaderRight);
            tickSampled |= p.getRawTails().size() > rawBeforeTick;
            subdivided |= p.getTails().size()>p.getRawTails().size();
            bounded &= p.getTails().size()<=64*max(1,p.getRawTails().size());
            maxCurvePoints=max(maxCurvePoints,p.getTails().size());
            for(int j=0;j<p.getTails().size();j++) finite &= p.getTails().getPosition(j).isFinite();
            call("tick",null);
        }
        check(subdivided,"Actual native curve never subdivided a turn");
        check(bounded,"Native squared-distance interpolation exceeded the configured budget: "+maxCurvePoints);
        check(finite,"Native curve generated non-finite coordinates");
        check(shaderRight.config.getMinVertexDistance() > .1f,
                "High-speed path did not adapt native interpolation spacing");
        check(tickSampled,"Native 20 Hz history did not record the updated trail position");
        var lastRaw=particle(shaderRight).getRawTails().getPosition(particle(shaderRight).getRawTails().size()-1);
        renderer.renderEarlyMat.translate(.1f,.1f,0);call("post",new Post());
        check(particle(shaderRight).getHeadPosition(.5f).distance(lastRaw)>.05f,"Native per-frame head failed to update between history ticks");
        Photon.shaders=false; call("view",new View()); call("post",new Post());
        newest=MC.client.particleEngine.all.get(MC.client.particleEngine.all.size()-1);
        check(shaderRight.forced,"Disabling shaders retained deferred particles");
        check(!newest.config.renderer.isBloomEffect() && !newest.config.material.isDepthMask(),"Vanilla safe compositor/depth settings were not restored");
        call("view",new View());
        // Same deployed multi-profile script on both actual native candidate meshes.
        call("clear", null);
        Cap.instance.presentation.values.put("v.hcdrs_windcut_trail", 0f);
        Cap.instance.presentation.values.put("v.hcdrs_reimu_valkyrie_trail", 1f);
        Cap.instance.presentation.values.put("v.hcdrs_reimu_valkyrie_boost", 0f);
        Cap.instance.model = loadGearModel("「博丽灵梦」", "tests/valkyrie/_work/reimu_valkyrie/candidate");
        Cap.instance.id = "HCDRS/「博丽灵梦」";
        int gearStart = MC.client.particleEngine.all.size();
        call("view", new View()); call("post", new Post());
        check(MC.client.particleEngine.all.size() == gearStart + 2, "Reimu Valkyrie did not emit two native bone trails");
        var reimuTrail = MC.client.particleEngine.all.get(gearStart);
        check(reimuTrail.nativeEmitter.getRGBAColor().x > .9f && reimuTrail.nativeEmitter.getRGBAColor().y < .4f,
            "Red Reimu profile style lost");
        check(reimuTrail.transform().position().isFinite(), "Reimu anchor is not finite");
        Cap.instance.presentation.values.put("v.hcdrs_reimu_valkyrie_boost", 1f);
        call("post", new Post());
        check(reimuTrail.stopped, "Profile mode switch did not retire old Reimu trail");
        var reimuBoost = MC.client.particleEngine.all.get(MC.client.particleEngine.all.size() - 1);
        check(reimuBoost.config.getTime() == 14, "Reimu boost style not used");
        Cap.instance.presentation.values.put("v.hcdrs_marisa_speed_gear_trail", 1f);
        Cap.instance.presentation.values.put("v.hcdrs_marisa_speed_gear_boost", 1f);
        Cap.instance.model = loadGearModel("「雾雨魔理沙」", "tests/valkyrie/_work/marisa_speed_gear/candidate");
        Cap.instance.id = "HCDRS/「雾雨魔理沙」";
        int marisaStart = MC.client.particleEngine.all.size();
        call("post", new Post());
        check(reimuBoost.stopped, "Changing character retained Reimu active stream");
        check(MC.client.particleEngine.all.size() == marisaStart + 3, "Marisa engine and twin pods did not all emit");
        var marisaTrail = MC.client.particleEngine.all.get(marisaStart);
        check(marisaTrail.nativeEmitter.getRGBAColor().z == 1 && marisaTrail.nativeEmitter.getRGBAColor().y < .8f,
            "Purple Marisa profile style lost");
        check(marisaTrail.transform().position().isFinite(), "Marisa engine anchor not finite");
        int nozzle = -1;
        for (int i = 0; i < Cap.instance.model.mesh.bakedBones.size(); i++)
            if (Cap.instance.model.mesh.bakedBones.get(i).name.equals("HcdrsMarisaSpeed_MS_Nozzle")) nozzle = i;
        check(nozzle >= 0, "Real Marisa moving nozzle bone missing");
        var beforeNozzle = new Vector3f(marisaTrail.transform().position());
        Cap.instance.model.params[nozzle * 12 + 4] += 4;
        call("post", new Post());
        check(marisaTrail.transform().position().distance(beforeNozzle) > .1f, "Native trail did not follow animated nozzle bone");
        Cap.instance.presentation.values.put("v.hcdrs_marisa_speed_gear_trail", 0f);
        call("post", new Post());
        check(marisaTrail.stopped, "Unequipping Marisa gear did not stop engine trail");
        // No presentation signals or per-model assets are available on the rear path.
        var player = MC.client.player;
        var vanilla = new Post(){ @Override public Object getRenderer(){ return this; } };
        Cap.instance.presentation.values.clear();
        Cap.instance.id = "other";
        var customModel = Cap.instance.model;
        int bodyRoot = -1;
        for (int i=0; i<customModel.mesh.bakedBones.size(); i++)
            if ("Root".equalsIgnoreCase(customModel.mesh.bakedBones.get(i).name)) { bodyRoot=i; break; }
        check(bodyRoot>=0 && customModel.mesh.bakedBones.get(bodyRoot).parentIdx>=0, "Missing nested rig root in test mesh");
        var bone = customModel.mesh.bakedBones.get(bodyRoot);
        for (int i=bodyRoot; i>=0; i=customModel.mesh.bakedBones.get(i).parentIdx)
            Arrays.fill(customModel.params,i*12,i*12+6,0);
        renderer.renderEarlyMat.translation(2,3,4);
        stack.id = "kubejs:windcut"; call("tick", null);
        int rearStart = MC.client.particleEngine.all.size();
        call("post",new Post()); call("post",new Post());
        check(MC.client.particleEngine.all.size()==rearStart+1,"Unlisted YSM model needs exactly one emitter");
        var rear = MC.client.particleEngine.all.get(rearStart);
        var rest = new Vector3f(1702+.7f*bone.pivotX/16,103+.9f*bone.pivotY/16,1004+.7f*bone.pivotZ/16+.375f);
        check(rear.transform().position().distance(rest)<.001f, "YSM fallback did not move half a world block toward the Root pivot");
        player.look = new net.minecraft.world.phys.Vec3(0,1,0);
        call("post",new Post());
        check(rear.transform().position().distance(rest)<.001f, "Looking up dragged the root-bound point");
        customModel.params[bodyRoot*12+1] = (float)(PI/2);
        customModel.params[bone.parentIdx*12+4] = 8;
        call("post",new Post());
        check(rear.transform().position().distance(new Vector3f(rest).add(.375f,.45f,-.375f))<.001f,
            "Final endpoint did not combine root rotation, parent translation and renderer scale");
        Cap.instance.model = null;
        stack.id = "kubejs:reimu_valkyrie"; stack.active=1; call("tick",null);
        call("post",vanilla);
        check(rear.stopped && MC.client.particleEngine.all.size()==rearStart+2,"Vanilla renderer missing or linked old strip");
        var vanillaBoost=MC.client.particleEngine.all.get(rearStart+1);
        check(vanillaBoost.transform().position().distance(new Vector3f(100.3f,4.55f,-2))<.001f,
            "Vanilla fallback did not move half a block toward the body along the view axis");
        check(vanillaBoost.config.getTime()==14 && vanillaBoost.nativeEmitter.getRGBAColor().x==1,
            "Vanilla fallback did not use equipped boost style");
        player.flying=false; call("post",vanilla); player.flying=true;
        check(vanillaBoost.stopped,"Landing did not retire rear emitter");
        Cap.instance.model=customModel; Cap.instance.id="HCDRS/「博丽灵梦」";
        stack.id="kubejs:marisa_speed_gear"; stack.active=0; call("tick",null); call("post",new Post());
        var crossModel=MC.client.particleEngine.all.get(rearStart+2);
        check(crossModel.config.getTime()==8 && crossModel.nativeEmitter.getRGBAColor().z==1,"Cross-equipped gear missing fallback style");
        Cap.instance.id="HCDRS/「雾雨魔理沙」";
        Cap.instance.presentation.values.put("v.hcdrs_marisa_speed_gear_trail",1f);
        call("post",new Post());
        check(crossModel.stopped && MC.client.particleEngine.all.size()==rearStart+6,"Whitelisted bones must replace, not duplicate, rear trail");
        stack.id="minecraft:stick"; call("tick",null); call("post",vanilla);
        check(MC.client.particleEngine.all.size()==rearStart+6,"Unsupported gear emitted a rear trail");
        call("view", new View());
        PmxFixture.modelId = "宝改-幽々子";
        PmxFixture.pose = new Matrix4d().translation(100, 5, -2).rotateY(PI / 2).scale(.1);
        stack.id = "kubejs:marisa_speed_gear";
        call("tick", null);
        var stage = new View(){ @Override public Stage getStage(){ return Stage.AFTER_ENTITIES; } };
        int beforePmx = MC.client.particleEngine.all.size();
        call("beginFrame", null); call("view", stage);
        var pmx = MC.client.particleEngine.all.get(beforePmx);
        check(pmx.transform().position().distance(new Vector3f(100, 5.05f, -2)) < .001f,
            "A PMX offset shorter than half a block must stop at the waist along the rear axis");
        check(PmxFixture.queries.equals(List.of("腰")), "A standard waist should take one query");
        PmxFixture.pose = new Matrix4d().translation(100, 6, -2)
                .rotateY(PI / 2).rotateX(PI / 2).rotateY(PI / 2).scale(.25);
        var pitchedAndBanked = new Vector3f(100.125f, 6, -1.875f);
        call("beginFrame", null); call("view", stage);
        check(MC.client.particleEngine.all.size() == beforePmx + 1
                && pmx.transform().position().distance(pitchedAndBanked) < .001f,
            "PMX fallback did not move half a world block along the rotated rear axis");
        PmxFixture.modelId = "@pmx_fixture_variant";
        PmxFixture.bones = Set.of("CustomHips", "腰");
        PmxFixture.queries.clear();
        call("beginFrame", null); call("view", stage);
        var variant = MC.client.particleEngine.all.get(beforePmx + 1);
        check(pmx.stopped && PmxFixture.queries.equals(List.of("CustomHips"))
                && variant.transform().position().distance(new Vector3f(100.5f, 7, -1.75f)) < .001f,
            "The exact PMX variant override did not take priority over the standard waist");
        PmxFixture.bones = Set.of("下半身", "上半身");
        PmxFixture.queries.clear();
        call("beginFrame", null); call("view", stage);
        var lowerBody = MC.client.particleEngine.all.get(beforePmx + 2);
        check(variant.stopped && lowerBody.transform().position().distance(pitchedAndBanked) < .001f
                && PmxFixture.queries.equals(List.of("CustomHips", "腰", "下半身")),
            "A missing override did not pick the next available torso bone in order");
        PmxFixture.queries.clear();
        call("beginFrame", null); call("view", stage);
        check(MC.client.particleEngine.all.size() == beforePmx + 3
                && PmxFixture.queries.equals(List.of("CustomHips", "下半身")),
            "PMX fallback discarded the already resolved torso bone");
        var renderedPose = PmxFixture.pose;
        PmxFixture.pose = null;
        call("beginFrame", null); call("view", stage);
        var center = MC.client.particleEngine.all.get(beforePmx + 3);
        check(lowerBody.stopped && center.transform().position().distance(new Vector3f(100.3f,4.55f,-2)) < .001f,
            "Missing PMX pose kept a stale anchor or connected unrelated trail segments");
        PmxFixture.pose = renderedPose;
        call("beginFrame", null); call("view", stage);
        var recovered = MC.client.particleEngine.all.get(beforePmx + 4);
        check(center.stopped && recovered.transform().position().distance(pitchedAndBanked) < .001f,
            "An empty PMX frame prevented reattaching to a later frame");
        int queriesBeforeYsm = PmxFixture.queries.size();
        call("beginFrame",null); call("view",new View()); call("post",new Post()); call("view",stage);
        check(recovered.stopped && PmxFixture.queries.size() == queriesBeforeYsm,
            "YSM draw did not take priority over PMX requests");
        PmxFixture.modelId = PmxFixture.DEFAULT_MODEL_NAME;
        call("beginFrame", null); call("view", new View()); call("post", vanilla);
        int emittersBeforeVanilla = MC.client.particleEngine.all.size();
        call("view", stage);
        check(PmxFixture.queries.size() == queriesBeforeYsm && MC.client.particleEngine.all.size() == emittersBeforeVanilla,
            "Vanilla model selection queried PMX or duplicated its rear emitter");
        renderer.renderEarlyMat=null;
        ScriptableObject.putProperty(scope,"badEvent",Context.javaToJS(cx,new Post(),scope),cx);
        js("hooks['net.minecraftforge.client.event.RenderLivingEvent$Post'](badEvent);");
        check(cx.toBoolean(js("global.windcutPhoton.failed")),"Event failure was allowed to crash/loop");
        check(cx.toNumber(js("errors.length"))==1,"Error log was not once-only");
        System.out.println("Installed Rhino + native Photon/LDLib constructors/history: "+checks+" integration cases passed. World/events are fixtures; game/GL not run.");
    }
}
