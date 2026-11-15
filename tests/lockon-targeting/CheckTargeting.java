import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.function.BiPredicate;
import java.util.function.Predicate;
import java.net.URLClassLoader;

public class CheckTargeting {
    public static class Probe {
        private static final Object ENTITY = new Object();
        public static Object sameEntity() { return ENTITY; }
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
        Object identity = cx.evaluateString(scope,
            "var held = PROBE.sameEntity(); held === PROBE.sameEntity()", "java-identity", 1, null);
        if (!Boolean.TRUE.equals(identity)) throw new AssertionError("Rhino Java identity changed; world/player snapshot binding must be reviewed");
        System.out.println("Installed Rhino repeated Java identity passed");
        try (URLClassLoader runtime = new URLClassLoader(new java.net.URL[]{Path.of(args[3]).toUri().toURL()})) {
            Class<?> policy = Class.forName("dev.xkmc.youkaishomecoming.content.capability.PlayerDanmakuPolicy", true, runtime);
            Class<?> disposition = Class.forName(policy.getName() + "$TargetDisposition", true, runtime);
            var classify = policy.getMethod("classifyTarget", boolean.class, boolean.class, boolean.class,
                boolean.class, boolean.class, boolean.class);
            var eligible = policy.getMethod("isUntargetedTarget", disposition, boolean.class);
            Object hostile = classify.invoke(null, false, false, false, false, true, false);
            Object fairy = classify.invoke(null, false, false, true, true, true, false);
            Object npc = classify.invoke(null, false, false, false, true, true, false);
            if (!Boolean.TRUE.equals(eligible.invoke(null, hostile, false))
                || !Boolean.TRUE.equals(eligible.invoke(null, fairy, false))
                || !Boolean.FALSE.equals(eligible.invoke(null, npc, false))
                || !Boolean.TRUE.equals(eligible.invoke(null, npc, true)))
                throw new AssertionError("Installed YH hostile/neutral/engaged policy differs from the bridge contract");
            System.out.println("Installed YH policy: ordinary hostile / fairy / neutral NPC / engaged NPC passed");
        }
        System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
        System.out.println("Installed Rhino -> Java BiPredicate and Predicate conversion passed");
    }
}
