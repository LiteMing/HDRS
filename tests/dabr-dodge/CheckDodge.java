import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;

/** Real installed Rhino and DABR SAM/event registry, without starting Minecraft. */
public class CheckDodge {
    // Vec3 同时暴露 public x/y/z 字段与 x()/y()/z() 方法；保留该形状验证 Rhino 互操作。
    public static class Vec {
        public final double x, y, z;
        public Vec(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
        public double x() { return x; }
        public double y() { return y; }
        public double z() { return z; }
        public Vec add(double x, double y, double z) { return new Vec(this.x + x, this.y + y, this.z + z); }
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        {
            ScriptableObject scope = cx.initStandardObjects();
            cx.addToScope(scope, "CLIENT_SCRIPT", Files.readString(Path.of(args[0])));
            cx.addToScope(scope, "SERVER_SCRIPT", Files.readString(Path.of(args[1])));
            cx.addToScope(scope, "CONFIG_JSON", Files.readString(Path.of(args[2])));
            cx.addToScope(scope, "REAL_VEC", new NativeJavaClass(cx, scope, Vec.class));
            for (String[] entry : new String[][] {
                {"REAL_EVENTS", "nl.enjarai.doabarrelroll.api.event.RollEvents"},
                {"REAL_LISTENER", "nl.enjarai.doabarrelroll.api.event.RollEvents$CameraModifiersEvent"},
                {"REAL_CONTEXT", "nl.enjarai.doabarrelroll.api.event.RollContext"},
                {"REAL_ROTATION", "nl.enjarai.doabarrelroll.api.rotation.RotationInstant"}
            }) cx.addToScope(scope, entry[0], new NativeJavaClass(cx, scope, Class.forName(entry[1])));
            cx.evaluateString(scope, Files.readString(Path.of(args[3])), args[3], 1, null);
            System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
        }
    }
}
