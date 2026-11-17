import com.google.gson.Gson;
import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;

/** Actual installed Rhino, Java Map/boxed values, food properties and NBT-shaped methods. */
public class CheckSpirit {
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
            if (sourceHeight != 5 || textureWidth != 182 || textureHeight != 10) throw new AssertionError("Texture contract");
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
        ScriptableObject scope = cx.initStandardObjects();
        for (int i = 0; i < 6; i++) cx.addToScope(scope,
            new String[] {"SERVER_SCRIPT", "HUD_SCRIPT", "CONFIG_JSON", "HUD_CONFIG_JSON", "GLIDE_SCRIPT", "BAR_SCRIPT"}[i],
            Files.readString(Path.of(args[i])));
        cx.addToScope(scope, "REAL_DATA", new NativeJavaClass(cx, scope, Interop.class));
        cx.addToScope(scope, "REAL_TAG", new NativeJavaClass(cx, scope, Tag.class));
        cx.addToScope(scope, "REAL_FOOD", new NativeJavaClass(cx, scope, Food.class));
        cx.addToScope(scope, "REAL_COMPONENT", new NativeJavaClass(cx, scope, Component.class));
        cx.addToScope(scope, "REAL_GRAPHICS", new NativeJavaClass(cx, scope, Graphics.class));
        cx.addToScope(scope, "REAL_GUI_STATE", new NativeJavaClass(cx, scope, GuiState.class));
        cx.evaluateString(scope, Files.readString(Path.of(args[6])), args[6], 1, null);
        System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
    }
}
