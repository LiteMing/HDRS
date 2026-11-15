import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.function.BiPredicate;
import java.util.function.Predicate;

public class CheckTargeting {
    public static class Probe {
        public static boolean test(BiPredicate<Object, Object> predicate) {
            return predicate.test("pilot", "enemy") && !predicate.test("pilot", "friend");
        }
        public static boolean visibility(Predicate<Object> predicate) {
            return predicate.test("pilot") && !predicate.test("other");
        }
    }

    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        ScriptableObject scope = cx.initStandardObjects();
        cx.addToScope(scope, "CLIENT_SCRIPT", Files.readString(Path.of(args[0])));
        cx.addToScope(scope, "SERVER_SCRIPT", Files.readString(Path.of(args[1])));
        cx.addToScope(scope, "PROBE", new NativeJavaClass(cx, scope, Probe.class));
        cx.evaluateString(scope, Files.readString(Path.of(args[2])), args[2], 1, null);
        Object result = cx.evaluateString(scope,
            "PROBE.test((p, t) => String(p) === 'pilot' && String(t) === 'enemy')", "interop", 1, null);
        if (!Boolean.TRUE.equals(result)) throw new AssertionError("Rhino BiPredicate conversion failed");
        Object visibility = cx.evaluateString(scope,
            "PROBE.visibility(p => String(p) === 'pilot')", "visibility-interop", 1, null);
        if (!Boolean.TRUE.equals(visibility)) throw new AssertionError("Rhino Predicate conversion failed");
        System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
        System.out.println("Installed Rhino -> Java BiPredicate and Predicate conversion passed");
    }
}
