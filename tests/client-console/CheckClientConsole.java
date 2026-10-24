import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

public class CheckClientConsole {
    // Java field/method shape verified against installed KubeJS ScriptType/ConsoleJS.
    // No Forge bootstrap or actual UI rendering is simulated by this fixture.
    public static class NativeType {
        public static final NativeType CLIENT = new NativeType();
        public final NativeLog console = new NativeLog();
    }
    public static class NativeLog {
        public final List<String> messages = new ArrayList<>();
        public void info(Object value) { messages.add("info:" + value); }
        public void log(Object value) { messages.add("log:" + value); }
        public void warn(Object value) { messages.add("warn:" + value); }
        public void error(Object value) { messages.add("error:" + value); }
    }
    // Relevant installed AUI surface: no info(). Shared logger use is a failure.
    public static class UiConsole {
        public void log(Object value) { throw new AssertionError("Business log reached AUI"); }
        public void warn(Object value) { throw new AssertionError("Business warning reached AUI"); }
        public void error(Object value) { throw new AssertionError("Business error reached AUI"); }
    }
    public static class UiWindow {
        public UiConsole getConsole() { return new UiConsole(); }
    }
    public static void main(String[] args) throws Exception {
        Path scripts = Path.of(args[0]);
        Context cx = Context.enter();
        {
            try (var paths = Files.walk(scripts)) {
                for (Path path : paths.filter(p -> p.toString().endsWith(".js")).toList()) {
                    cx.compileString(Files.readString(path), path.toString(), 1, null);
                }
            }
            int count = 0;
            for (String file : List.of("creaturechat_fsm_diag_client.js", "keybind.js")) {
                for (boolean pollutedBeforeLoad : new boolean[] {false, true}) {
                    NativeType.CLIENT.console.messages.clear();
                    var scope = cx.initStandardObjects();
                    cx.addToScope(scope, "NATIVE_TYPE", new NativeJavaClass(cx, scope, NativeType.class));
                    cx.addToScope(scope, "UI_WINDOW", new UiWindow());
                    cx.evaluateString(scope, """
                        var tick, receive, sent = 0;
                        var global = {boosterKey: {name: 'booster', consumeClick: function() {return true;}}};
                        var Client = {player: {sendData: function() {sent++;}}};
                        var ClientEvents = {tick: function(fn) {tick = fn;}};
                        var NetworkEvents = {dataReceived: function(name, fn) {receive = fn;}};
                        var Java = {loadClass: function(name) {
                          if (name === 'dev.latvian.mods.kubejs.script.ScriptType') return NATIVE_TYPE;
                          return {getInstance: function() {return {player: null};}};
                        }};
                        var console = NATIVE_TYPE.CLIENT.console;
                        """, "isolated client fixtures", 1, null);
                    String pollution = "let window = UI_WINDOW; let console = window.getConsole();";
                    if (pollutedBeforeLoad) cx.evaluateString(scope, pollution, "AUI global binding", 1, null);
                    cx.evaluateString(scope, Files.readString(scripts.resolve(file)), file, 1, null);
                    if (!pollutedBeforeLoad) cx.evaluateString(scope, pollution, "AUI global binding", 1, null);
                    if (file.startsWith("creaturechat")) {
                        cx.evaluateString(scope, """
                            global.openFsmDashboard(); tick();
                            receive({getData: function() {return {getString: function() {return 'invalid json';}};}});
                            """, "dashboard callbacks after AUI", 1, null);
                        if (!NativeType.CLIENT.console.messages.stream().anyMatch(s -> s.startsWith("info:"))
                                || !NativeType.CLIENT.console.messages.stream().anyMatch(s -> s.startsWith("warn:")))
                            throw new AssertionError("Dashboard initialization and parse warning must reach native logger");
                    } else {
                        Object sent = cx.evaluateString(scope, "tick({player: Client.player}); sent;", "keybind callback after AUI", 1, null);
                        if (cx.toNumber(sent) != 1 || !NativeType.CLIENT.console.messages.contains("log:booster"))
                            throw new AssertionError("Key callback must send and log after AUI replacement");
                    }
                    count++;
                }
            }
            System.out.println("All client scripts compile in installed Rhino; " + count + " dashboard/keybind console replacement scenarios passed");
        }
    }
}
