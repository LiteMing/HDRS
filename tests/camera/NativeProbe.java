import dev.latvian.mods.rhino.*;
import java.nio.file.*;
import java.util.*;
import team.creative.cmdcam.common.scene.definition.CameraSceneDefinition;
import team.creative.cmdcam.common.scene.tracking.TrackingOptions;
import team.creative.cmdcam.common.scene.tracking.CamTransitionStyle;

public class NativeProbe {
    // Same relevant Java surface as ApricityUI Window.Console: no info method.
    public static class UiConsole {
        public void log(Object message) {}
        public void error(Object message) {}
    }
    public static class Mode {
        public static boolean enabled = true;
        public static boolean isClassicControlEnabled() { return enabled; }
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        ScriptableObject scope = cx.initStandardObjects();
        cx.addToScope(scope, "CLIENT_SCRIPT", Files.readString(Path.of(args[0])));
        cx.addToScope(scope, "STARTUP_SCRIPT", Files.readString(Path.of(args[1])));
        String scenarios = Files.readString(Path.of(args[2]));
        cx.evaluateString(scope, scenarios.substring(0, scenarios.indexOf("scenario('client command")) + "\nreset();", "mocks", 1, null);
        cx.addToScope(scope, "REAL_DEFINITION", new NativeJavaClass(cx, scope, CameraSceneDefinition.class));
        cx.addToScope(scope, "REAL_OPTIONS", new NativeJavaClass(cx, scope, TrackingOptions.class));
        cx.addToScope(scope, "REAL_TRANSITION", new NativeJavaClass(cx, scope, CamTransitionStyle.class));
        cx.addToScope(scope, "REAL_MODE", new NativeJavaClass(cx, scope, Mode.class));
        cx.addToScope(scope, "REAL_OBJECTS", new NativeJavaClass(cx, scope, Objects.class));
        cx.addToScope(scope, "REAL_UUID", new NativeJavaClass(cx, scope, UUID.class));
        cx.addToScope(scope, "REAL_GLOBAL", new HashMap<>());
        cx.addToScope(scope, "REAL_UI_CONSOLE", new UiConsole());
        cx.evaluateString(scope, """
            var originalLoad = Java.loadClass;
            Java.loadClass = function(name) {
              if (name.indexOf('CameraSceneDefinition') >= 0) return REAL_DEFINITION;
              if (name.indexOf('TrackingOptions') >= 0) return REAL_OPTIONS;
              if (name.indexOf('CamTransitionStyle') >= 0) return REAL_TRANSITION;
              if (name === 'java.util.Objects') return REAL_OBJECTS;
              if (name === 'java.util.UUID') return REAL_UUID;
              return originalLoad(name);
            };
            YHStgClient = REAL_MODE;
            global = REAL_GLOBAL;
            Client.player.uuid = '00000000-0000-0000-0000-000000000001';
            loadClient();
            console = REAL_UI_CONSOLE;
            tick();
            assert(state.starts === 1, 'Native start failed: ' + state.errors.join(';'));
            var beforeX = Number(state.playing.trackingOptions.offsetX);
            keys('shift', 'd'); tick();
            near(Number(state.playing.trackingOptions.offsetX), beforeX + 0.15, 'native offset pan');
            assert(scroll(1), 'native scroll handled');
            loadClient(); tick();
            assert(state.starts === 1, 'native global map reload must retain scene identity');
            keys('shift', 'd'); tick();
            near(Number(state.playing.trackingOptions.offsetX), beforeX + 0.45, 'native reload pan');
            assert(scroll(1), 'native reload wheel');
            REAL_MODE.enabled = false; tick();
            assert(state.playing === null, 'native mode false exits');
            assert(state.errors.length === 0, state.errors.join(';'));
            """, "native camera probe", 1, null);
        System.out.println("Native scene/options/booleans/global-map/identity pan, scroll, UI Java console replacement and mode exit passed");
        var definition = CameraSceneDefinition.fromJson(Files.readString(Path.of(args[3])));
        if (!definition.validate().isEmpty()) throw new AssertionError(definition.validate());
        var scene = definition.toScene();
        if (scene.duration != 2000 || !(scene.mode instanceof team.creative.cmdcam.common.scene.mode.TrackingMode))
            throw new AssertionError("Declaration template duration/mode");
        System.out.println("Deployed declaration scene validates and compiles to native tracking scene (2000 ms)");
    }
}
