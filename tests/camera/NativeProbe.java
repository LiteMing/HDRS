import dev.latvian.mods.rhino.*;
import java.nio.file.*;
import java.util.*;
import team.creative.cmdcam.common.scene.definition.CameraSceneDefinition;
import team.creative.cmdcam.common.scene.tracking.TrackingOptions;
import team.creative.cmdcam.common.scene.tracking.CamTransitionStyle;
import team.creative.cmdcam.common.scene.tracking.SmoothedTargetPose;
import team.creative.cmdcam.common.target.CamTargetPose;
import team.creative.creativecore.common.util.math.vec.Vec3d;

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
        cx.addToScope(scope, "REAL_PROFILE_SETTINGS", new HashMap<>(Map.of(
            "enabled", false,
            "flight_rotation", new HashMap<>(Map.of("damping_ms", 180.0,
                "trigger_degrees_per_second", 420.0, "max_degrees_per_second", 150.0)),
            "normal", new HashMap<>(Map.of("height", 5.0, "yaw_offset", 17.0)),
            "gliding", new HashMap<>(Map.of("height", .4, "yaw_offset", -23.0, "pitch_offset", -60.0)))));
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
            assert(state.playing.trackingOptions.blockCollision, 'native normal block collision opt in');
            assert(state.playing.trackingOptions.hidePlayerWhenClose, 'native normal near body hiding opt in');
            assert(state.playing.trackingOptions.enterStyle === REAL_TRANSITION.CUT && Number(state.playing.trackingOptions.enterDurationMs) === 0, 'native immediate gameplay entry');
            near(Number(state.playing.trackingOptions.dampingOrDefault(90)), 0, 'native zero damping accepted');
            var beforeX = Number(state.playing.trackingOptions.offsetX);
            keys('middle', 'd'); tick();
            near(Number(state.playing.trackingOptions.offsetX), beforeX + 0.15, 'native offset pan');
            keys(); assert(!scroll(1), 'native ordinary wheel passes through');
            keys('middle', 'd');
            assert(scroll(1), 'native scroll handled');
            state.playing.trackingOptions.dampingMs = 90;
            state.playing.trackingOptions.blockCollision = false;
            state.playing.trackingOptions.hidePlayerWhenClose = false;
            loadClient(); tick();
            assert(state.playing.trackingOptions.blockCollision, 'native live reload opts in');
            assert(state.playing.trackingOptions.hidePlayerWhenClose, 'native live reload enables near body hiding');
            assert(state.starts === 1, 'native global map reload must retain scene identity');
            near(Number(state.playing.trackingOptions.dampingOrDefault(90)), 0, 'native live reload removes old damping');
            keys('middle', 'd'); tick();
            near(Number(state.playing.trackingOptions.offsetX), beforeX + 0.45, 'native reload pan');
            keys('middle', 'd');
            assert(scroll(1), 'native reload wheel');
            keys('middle');
            for (var low = 0; low < 20; low++) scroll(1);
            near(Number(state.playing.trackingOptions.offsetY), -11, 'native below-body camera minimum');
            loadClient(); tick();
            near(Number(state.playing.trackingOptions.offsetY), -11, 'native low height survives reload');
            keys(); tick();
            mouseButton(1); mouseFrame(20, -10);
            near(Number(state.playing.trackingOptions.yawOffsetOrZero()), 3, 'native nullable Double yaw');
            near(Number(state.playing.trackingOptions.pitchOffsetOrZero()), -1.5, 'native nullable Double pitch');
            mouseButton(0);
            loadClient(); tick();
            near(Number(state.playing.trackingOptions.yawOffsetOrZero()), 3, 'native live yaw recovery');
            near(Number(state.playing.trackingOptions.pitchOffsetOrZero()), -1.5, 'native live pitch recovery');
            mouseButton(1); mouseFrame(0, 0, 40); mouseButton(0);
            mouseFrame(0, 0, 40); mouseButton(1); mouseButton(0);
            near(Number(state.playing.trackingOptions.offsetX), 0, 'native reset pan');
            near(Number(state.playing.trackingOptions.offsetY), 0, 'native reset height');
            near(Number(state.playing.trackingOptions.offsetZ), 0, 'native reset distance');
            near(Number(state.playing.trackingOptions.yawOffsetOrZero()), 0, 'native reset yaw');
            near(Number(state.playing.trackingOptions.pitchOffsetOrZero()), 0, 'native reset pitch');
            near(state.settings.normal.height, 9, 'native reset saved default height');
            assert(state.starts === 1, 'native angle updates and reset do not restart camera');
            REAL_MODE.enabled = false; tick();
            assert(state.playing === null && !global.yhClassicCameraIsActive(), 'native modern mode releases the auto combat camera');
            state.gliding = true; tick();
            assert(state.playing !== null && state.playing.trackingOptions.alignToFlight, 'native modern mode still enables the glide camera');
            state.gliding = false; tick();
            assert(state.playing === null, 'native modern combat does not keep the glide camera');
            combatSession(false); tick();
            global.yhFollowCameraToggle(); tick(); var manualOwned = state.playing;
            assert(manualOwned !== null && global.yhFollowCameraIsActive(), 'native standalone entry');
            assert(!global.yhClassicCameraIsActive(), 'native standalone cannot authorize classic spell aim');
            assert(manualOwned.trackingOptions.gameplayControls && !manualOwned.trackingOptions.barrelRollFollow && !manualOwned.trackingOptions.alignToFlight, 'native non-gliding booleans');
            loadClient(); tick();
            assert(state.playing === manualOwned && global.yhFollowCameraIsActive(), 'native Java-map manual session survives reload');
            global.yhFollowCameraToggle(); tick(); assert(state.playing === null, 'native standalone exit');
            JsonIO.read = function() { return REAL_PROFILE_SETTINGS; };
            loadClient(); state.gliding = true; global.yhFollowCameraToggle();
            assert(state.playing.trackingOptions.alignToFlight && state.playing.trackingOptions.barrelRollFollow, 'real native flight API opt in');
            assert(state.playing.trackingOptions.blockCollision, 'native gliding block collision opt in');
            assert(!state.playing.trackingOptions.hidePlayerWhenClose, 'native gliding retains body visibility');
            near(Number(state.playing.trackingOptions.flightRotationDampingOrZero()), 180, 'native nullable flight filter and nested Java Map opt in');
            near(Number(state.playing.trackingOptions.flightRotationTriggerOrDefault()), 420, 'native angular trigger');
            near(Number(state.playing.trackingOptions.flightRotationMaxSpeedOrDefault()), 150, 'native angular limit');
            near(Number(state.playing.trackingOptions.yawOffset), -23, 'nested Java Map flight yaw');
            near(Number(state.playing.trackingOptions.offsetY), .4 - 9, 'nested Java Map flight height');
            mouseButton(1); mouseFrame(10, 0); mouseButton(0);
            near(state.settings.gliding.yaw_offset, -21.5, 'nested flight save');
            near(state.settings.normal.yaw_offset, 17, 'nested normal retained');
            var savedProfiles = state.settings;
            JsonIO.read = function() { return savedProfiles; };
            loadClient(); tick();
            near(Number(state.playing.trackingOptions.yawOffset), -21.5, 'native flight reload');
            state.gliding = false; tick();
            near(Number(state.playing.trackingOptions.yawOffset), 17, 'native normal restored');
            assert(!state.playing.trackingOptions.alignToFlight && !state.playing.trackingOptions.barrelRollFollow, 'native normal leaves flight API');
            assert(state.playing.trackingOptions.blockCollision, 'native collision retained after landing');
            assert(state.playing.trackingOptions.hidePlayerWhenClose, 'native near body hiding retained after landing');
            near(Number(state.playing.trackingOptions.flightRotationDampingOrZero()), 0, 'native normal clears flight filter');
            global.yhFollowCameraToggle(); tick();
            assert(state.errors.length === 0, state.errors.join(';'));
            """, "native camera probe", 1, null);
        System.out.println("Native scene/options/booleans/global-map, nested Java Map dual profiles, pan, scroll, mouse yaw/pitch, reload, double-click reset, UI Java console, classic combat gate and mode-independent glide passed");
        var smoother = new SmoothedTargetPose();
        var initial = new CamTargetPose(new Vec3d(0, 64, 0), 1.8F, 1.62F, 0, 0, 0);
        var moved = new CamTargetPose(new Vec3d(3, 65, -2), 1.8F, 1.62F, 35, 50, -10);
        smoother.update(initial, 1.0 / 60.0, 0);
        var direct = smoother.update(moved, 1.0 / 60.0, 0);
        if (direct.eyePosition.x != 3 || direct.eyePosition.y != 65 || direct.eyePosition.z != -2
                || direct.bodyYaw != 35 || direct.viewYaw != 50 || direct.pitch != -10)
            throw new AssertionError("Zero damping must adopt the current player pose without movement or angular lag");
        var stopped = smoother.update(moved, 0, 0);
        if (stopped.eyePosition.x != 3 || stopped.eyePosition.z != -2)
            throw new AssertionError("Stopped player must not leave a follow catch-up tail");
        System.out.println("Native zero-damping filter follows movement and angles immediately without a catch-up tail");
        var definition = CameraSceneDefinition.fromJson(Files.readString(Path.of(args[3])));
        if (!definition.validate().isEmpty()) throw new AssertionError(definition.validate());
        var scene = definition.toScene();
        if (scene.duration != 2000 || !(scene.mode instanceof team.creative.cmdcam.common.scene.mode.TrackingMode))
            throw new AssertionError("Declaration template duration/mode");
        System.out.println("Deployed declaration scene validates and compiles to native tracking scene (2000 ms)");
    }
}
