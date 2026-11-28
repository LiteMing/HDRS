import com.google.gson.Gson;
import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.Scriptable;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;

/** Actual installed Rhino, Java Map/boxed values, food properties and NBT-shaped methods. */
public class CheckSpirit {
    public interface ElytraCallback {
        boolean useCustomElytra(Object entity, boolean tickElytra);
    }

    public static class TestPlayer { }
    public static class TestResourceLocation {
        private final String value;
        public TestResourceLocation(String namespace, String path) { value = namespace + ":" + path; }
        @Override public String toString() { return value; }
    }
    public static class TestStack {
        public static boolean empty;
        public static boolean allowed;
        public boolean isEmpty() { return empty; }
        public boolean hasTag(TestResourceLocation tag) { return allowed && tag.toString().equals("kubejs:gliding_boosters"); }
    }
    public static class TestStacks {
        public int getSlots() { return 1; }
        public TestStack getStackInSlot(int slot) { return new TestStack(); }
    }
    public static class TestCuriosSlot { public TestStacks getStacks() { return new TestStacks(); } }
    public static class TestCuriosHandler { public TestCuriosSlot get(String slot) { return "booster".equals(slot) ? new TestCuriosSlot() : null; } }
    public static class TestInventory { public TestCuriosHandler getCurios() { return new TestCuriosHandler(); } }
    public static class TestOptional {
        private final TestInventory inventory;
        public TestOptional(TestInventory inventory) { this.inventory = inventory; }
        public TestOptional resolve() { return this; }
        public TestInventory orElse(Object fallback) { return inventory; }
    }
    public static class TestCuriosApi {
        public static int scans;
        public static TestOptional getCuriosInventory(Object entity) { scans++; return new TestOptional(new TestInventory()); }
    }
    public static class TestEvent {
        public Object listener;
        public void register(Object value) { listener = value; }
    }
    public static class TestEvents { public static final TestEvent CUSTOM = new TestEvent(); }
    public static class TestScriptManager {
        public final Context context;
        public final Scriptable topLevelScope;
        public TestScriptManager(Context context, Scriptable topLevelScope) {
            this.context = context;
            this.topLevelScope = topLevelScope;
        }
    }
    public static class TestKubeJS {
        public static TestScriptManager manager;
        public static TestScriptManager getStartupScriptManager() { return manager; }
    }

    public static class Interop {
        public static Map<?, ?> readJson(String json) { return new Gson().fromJson(json, Map.class); }
    }
    public static class Tag {
        private final Map<String, Number> values = new HashMap<>();
        public boolean contains(String key) { return values.containsKey(key); }
        public double getDouble(String key) { return values.getOrDefault(key, 0).doubleValue(); }
        public int getInt(String key) { return values.getOrDefault(key, 0).intValue(); }
        public void putDouble(String key, double value) { values.put(key, value); }
        public void putInt(String key, int value) { values.put(key, value); }
    }
    public static class Food {
        public int getNutrition() { return 5; }
        public float getSaturationModifier() { return 0.6F; }
    }
    public static class Component { }
    public static class Sequence { }
    public static class GuiState { public int leftHeight = 39, rightHeight = 39; }
    /** Keep all three real drawString-shaped overloads: a Component mock must not become a JS string. */
    public static class Graphics {
        public int blits, texts;
        public String text;
        public void blit(Object texture, int x, int y, int width, int height, float u, float v,
                         int sourceWidth, int sourceHeight, int textureWidth, int textureHeight) {
            if (sourceHeight != 5 || textureWidth != 182 || textureHeight != 30) throw new AssertionError("Texture contract");
            blits++;
        }
        public int drawString(Object font, String text, int x, int y, int color, boolean shadow) {
            this.text = text; texts++; return x;
        }
        public int drawString(Object font, Component text, int x, int y, int color, boolean shadow) { throw new AssertionError("Component overload"); }
        public int drawString(Object font, Sequence text, int x, int y, int color, boolean shadow) { throw new AssertionError("Sequence overload"); }
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        cx.setApplicationClassLoader(CheckSpirit.class.getClassLoader());
        ScriptableObject scope = cx.initStandardObjects();
        for (int i = 0; i < 9; i++) cx.addToScope(scope,
            new String[] {"SERVER_SCRIPT", "HUD_SCRIPT", "CONFIG_JSON", "HUD_CONFIG_JSON", "GLIDE_SCRIPT", "BAR_SCRIPT", "TOOLTIP_SCRIPT", "KEYBIND_SCRIPT", "SKP_SCRIPT"}[i],
            Files.readString(Path.of(args[i])));
        cx.addToScope(scope, "REAL_DATA", new NativeJavaClass(cx, scope, Interop.class));
        cx.addToScope(scope, "REAL_TAG", new NativeJavaClass(cx, scope, Tag.class));
        cx.addToScope(scope, "REAL_FOOD", new NativeJavaClass(cx, scope, Food.class));
        cx.addToScope(scope, "REAL_COMPONENT", new NativeJavaClass(cx, scope, Component.class));
        cx.addToScope(scope, "REAL_GRAPHICS", new NativeJavaClass(cx, scope, Graphics.class));
        cx.addToScope(scope, "REAL_GUI_STATE", new NativeJavaClass(cx, scope, GuiState.class));
        cx.addToScope(scope, "REAL_ELYTRA_CALLBACK", new NativeJavaClass(cx, scope, ElytraCallback.class));
        cx.addToScope(scope, "REAL_HUD_ATLAS", javax.imageio.ImageIO.read(Path.of(args[12]).toFile()));
        cx.evaluateString(scope, Files.readString(Path.of(args[9])), args[9], 1, null);
        System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));

        cx.addToScope(scope, "REAL_TEST_EVENTS", new NativeJavaClass(cx, scope, TestEvents.class));
        cx.addToScope(scope, "REAL_TEST_PLAYER", new NativeJavaClass(cx, scope, TestPlayer.class));
        cx.addToScope(scope, "REAL_TEST_CURIOS", new NativeJavaClass(cx, scope, TestCuriosApi.class));
        cx.addToScope(scope, "REAL_TEST_RESOURCE_LOCATION", new NativeJavaClass(cx, scope, TestResourceLocation.class));
        cx.addToScope(scope, "REAL_TEST_KUBEJS", new NativeJavaClass(cx, scope, TestKubeJS.class));
        TestKubeJS.manager = new TestScriptManager(cx, scope);
        cx.addToScope(scope, "REAL_TEST_GLOBAL", new HashMap<String, Object>());
        cx.evaluateString(scope,
            "global = REAL_TEST_GLOBAL; var testWarnings = []; var console = { warn: function(message) { testWarnings.push(String(message)); } };\n"
                + "var Java = { loadClass: function(name) {\n"
                + "  if (name === 'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents') return REAL_TEST_EVENTS;\n"
                + "  if (name === 'net.fabricmc.fabric.api.entity.event.v1.EntityElytraEvents$Custom') return REAL_ELYTRA_CALLBACK;\n"
                + "  if (name === 'top.theillusivec4.curios.api.CuriosApi') return REAL_TEST_CURIOS;\n"
                + "  if (name === 'net.minecraft.world.entity.player.Player') return REAL_TEST_PLAYER;\n"
                + "  if (name === 'net.minecraft.resources.ResourceLocation') return REAL_TEST_RESOURCE_LOCATION;\n"
                + "  if (name === 'dev.latvian.mods.kubejs.KubeJS') return REAL_TEST_KUBEJS;\n"
                + "  throw new Error('Unexpected Java class: ' + name);\n"
                + "} };",
            "elytra-adapter-bootstrap.js", 1, null);
        cx.evaluateString(scope, Files.readString(Path.of(args[4])), "booster_gliding.js", 1, null);
        Object adapter = TestEvents.CUSTOM.listener;
        ElytraCallback callback = (ElytraCallback) Context.jsToJava(cx, adapter, ElytraCallback.class);
        if (cx.hasTopCallScope()) throw new AssertionError("Fixture must invoke the adapter after top-level script execution");
        TestStack.allowed = true;
        TestStack.empty = false;
        boolean[] callbackResults = new boolean[5];
        Throwable[] callbackFailure = new Throwable[1];
        Thread serverTick = new Thread(() -> {
            try {
                callbackResults[0] = callback.useCustomElytra(new TestPlayer(), false);
                callbackResults[1] = callback.useCustomElytra(new TestPlayer(), true);
                callbackResults[2] = callback.useCustomElytra(new Object(), false);
                TestStack.allowed = false;
                callbackResults[3] = callback.useCustomElytra(new TestPlayer(), false);
                TestStack.allowed = true;
                TestStack.empty = true;
                callbackResults[4] = callback.useCustomElytra(new TestPlayer(), false);
                if (cx.hasTopCallScope()) throw new AssertionError("Callback top-call scope was not cleared");
            } catch (Throwable error) {
                callbackFailure[0] = error;
            }
        }, "Server thread");
        serverTick.start();
        serverTick.join();
        if (callbackFailure[0] != null) throw new AssertionError("Direct Java callback failed on the server thread", callbackFailure[0]);
        if (!callbackResults[0] || !callbackResults[1] || callbackResults[2] || callbackResults[3] || callbackResults[4]
            || TestCuriosApi.scans != 4) {
            throw new AssertionError("Server-thread callback results do not match booster eligibility: "
                + java.util.Arrays.toString(callbackResults) + ", scans=" + TestCuriosApi.scans);
        }
        System.out.println("Installed Rhino booster Elytra Java callback passed across threads");

        ScriptableObject boosterScope = cx.initStandardObjects();
        cx.addToScope(boosterScope, "OPTIONAL", new NativeJavaClass(cx, boosterScope, java.util.Optional.class));
        cx.evaluateString(boosterScope, Files.readString(Path.of(args[10])), args[10], 1, null);
        cx.evaluateString(boosterScope, Files.readString(Path.of(args[11])), args[11], 1, null);
        cx.evaluateString(boosterScope, "checkBoosterServer();", "booster-server-check.js", 1, null);
        System.out.println("Installed Rhino Booster server press/tick/release and Curios slot checks passed");
    }
}
