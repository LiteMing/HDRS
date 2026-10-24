import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.ScriptableObject;
import java.nio.file.Files;
import java.nio.file.Path;

public class CheckRhino {
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        ScriptableObject scope = cx.initStandardObjects();
        ScriptableObject.putProperty(scope, "CLIENT_SCRIPT", Files.readString(Path.of(args[0])), cx);
        ScriptableObject.putProperty(scope, "STARTUP_SCRIPT", Files.readString(Path.of(args[1])), cx);
        cx.evaluateString(scope, Files.readString(Path.of(args[2])), args[2], 1, null);
        System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
    }
}
