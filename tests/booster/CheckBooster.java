import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;

/** Runs the same behavioral fixtures in the installed KubeJS Rhino engine. */
public class CheckBooster {
    public static class Vec {
        public final double x, y, z;
        public Vec(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
        public double x() { return x; }
        public double y() { return y; }
        public double z() { return z; }
        public double lengthSqr() { return x * x + y * y + z * z; }
        public double dot(Vec v) { return x * v.x + y * v.y + z * v.z; }
        public Vec scale(double n) { return new Vec(x * n, y * n, z * n); }
        public Vec add(Vec v) { return new Vec(x + v.x, y + v.y, z + v.z); }
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        ScriptableObject scope = cx.initStandardObjects();
        cx.addToScope(scope, "CLIENT_SCRIPT", Files.readString(Path.of(args[0])));
        cx.addToScope(scope, "SERVER_SCRIPT", Files.readString(Path.of(args[1])));
        cx.addToScope(scope, "REAL_BYTE", new NativeJavaClass(cx, scope, Byte.class));
        cx.addToScope(scope, "REAL_VEC", new NativeJavaClass(cx, scope, Vec.class));
        cx.evaluateString(scope, Files.readString(Path.of(args[2])), args[2], 1, null);
        System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
    }
}
