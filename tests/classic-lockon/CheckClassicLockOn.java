import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Objects;

public class CheckClassicLockOn {
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        ScriptableObject scope = cx.initStandardObjects();
        cx.addToScope(scope, "AIM_SCRIPT", Files.readString(Path.of(args[0])));
        cx.addToScope(scope, "BRIDGE_SCRIPT", Files.readString(Path.of(args[1])));
        cx.addToScope(scope, "PROMPTS_SCRIPT", Files.readString(Path.of(args[3])));
        cx.addToScope(scope, "REAL_GLOBAL", new HashMap<>());
        cx.addToScope(scope, "REAL_OBJECTS", new NativeJavaClass(cx, scope, Objects.class));
        cx.evaluateString(scope, Files.readString(Path.of(args[2])), args[2], 1, null);
        System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
    }
}
