import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.Scriptable;
import dev.latvian.mods.rhino.util.RemapForJS;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;

/** Exercise the brush with the names exposed by the installed KubeJS mixins. */
public class SurfaceBrushRhinoCheck {
    public static class Tag {
        private final Map<String, Object> values = new HashMap<>();

        public Tag getCompound(String key) { return values.get(key) instanceof Tag tag ? tag : new Tag(); }
        public boolean contains(String key) { return values.containsKey(key); }
        public double getDouble(String key) { return ((Number) values.getOrDefault(key, 0)).doubleValue(); }
        public int getInt(String key) { return ((Number) values.getOrDefault(key, 0)).intValue(); }
        public long getLong(String key) { return ((Number) values.getOrDefault(key, 0)).longValue(); }
        public void put(String key, Tag value) { values.put(key, value); }
        public void putDouble(String key, double value) { values.put(key, value); }
        public void putInt(String key, int value) { values.put(key, value); }
        public void putLong(String key, long value) { values.put(key, value); }
    }

    public static class Stack {
        private Tag tag;
        private int damage;

        @RemapForJS("getNbt") public Tag getTag() { return tag; }
        @RemapForJS("setNbt") public void setTag(Tag tag) { this.tag = tag; }
        public int getDamageValue() { return damage; }
        public int getMaxDamage() { return 96; }
        public void setDamageValue(int damage) { this.damage = damage; }
    }

    public static class Level {
        public long now = 100;
        @RemapForJS("getTime") public long getGameTime() { return now; }
    }

    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        Scriptable scope = cx.initStandardObjects();
        cx.addToScope(scope, "stack", new Stack());
        cx.addToScope(scope, "level", new Level());
        cx.addToScope(scope, "TagClass", new NativeJavaClass(cx, scope, Tag.class));
        cx.evaluateString(scope, """
                var global = {};
                var Java = {loadClass: function (id) {
                    if (id === 'net.minecraft.nbt.CompoundTag') return TagClass;
                    if (id === 'net.minecraft.world.item.DyeItem' || id === 'net.minecraft.world.item.BucketItem') return function () {};
                    return {};
                }};
                function check(value, label) { if (!value) throw new Error(label); }
                """, "brush_host", 1, null);
        Path script = Path.of(args[0], "startup_scripts", "surface_brush_state.js");
        cx.evaluateString(scope, Files.readString(script), script.toString(), 1, null);
        cx.evaluateString(scope, """
                var player = {mainHandItem:stack, level:level};
                var brush = global.restSurfaceBrush;
                check(typeof stack.getTag === 'undefined' && typeof level.getGameTime === 'undefined', 'vanilla aliases hidden');
                check(brush.mode(player).key === 'dry', 'fresh brush');
                var kept = new TagClass();
                kept.putInt('Other', 17);
                stack.setNbt(kept);
                brush.addPigment(stack, {removedDirt:function () { return 0; }, removedBlood:function () { return 0; },
                    removedPaint:function () { return 1; }, removedPaintRgb:function () { return 0xff0000; }});
                stack.setDamageValue(95);
                check(brush.mode(player).rgb === 0xff0000, 'saturated brush uses collected paint');
                brush.rinse(stack,level.getTime());
                check(brush.mode(player).key === 'wet' && stack.getDamageValue() === 0, 'rinsed brush');
                check(stack.getNbt().getInt('Other') === 17, 'unrelated NBT preserved');
                level.now = 341;
                check(brush.mode(player).key === 'dry', 'brush dries');
                """, "brush_checks", 1, null);
        System.out.println("PASS surface brush KubeJS NBT and clock aliases");
    }
}
