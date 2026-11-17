import dev.latvian.mods.rhino.*;
import dev.latvian.mods.rhino.mod.util.MinecraftRemapper;
import org.joml.Vector3f;
import java.nio.file.*;
import java.util.zip.GZIPInputStream;

/** Installed SRG Minecraft + installed Rhino mappings: no remapped Minecraft test copy. */
public class CheckWindcutSrg {
    public static class VelocityReceiver {
        public net.minecraft.world.phys.Vec3 movement;
        public void setDeltaMovement(net.minecraft.world.phys.Vec3 movement) { this.movement = movement; }
    }
    public static void main(String[] args) throws Exception {
        var vector = Class.forName("net.minecraft.world.phys.Vec3");
        vector.getField("f_82479_"); // Fail if the named development classpath accidentally won.
        var camera = vector.getConstructor(double.class, double.class, double.class).newInstance(1743.92, 133.77, 1071.80);
        var point = new Vector3f(1.25f, -2.5f, 3.75f);
        var cx = Context.enter();
        try (var mappings = new GZIPInputStream(Context.class.getResourceAsStream("/mm.jsmappings"))) {
            cx.setRemapper(MinecraftRemapper.load(mappings, false));
        }
        var scope = cx.initStandardObjects();
        ScriptableObject.putProperty(scope, "camera", Context.javaToJS(cx, camera, scope), cx);
        ScriptableObject.putProperty(scope, "point", Context.javaToJS(cx, point, scope), cx);
        ScriptableObject.putProperty(scope, "Vector3f", new NativeJavaClass(cx, scope, Vector3f.class), cx);
        boolean reproduced = false;
        try { cx.evaluateString(scope, "camera.x + point.x", "old-coordinate-access", 1, null); }
        catch (NullPointerException e) {
            reproduced = java.util.Arrays.stream(e.getStackTrace()).anyMatch(f ->
                    f.getClassName().equals("dev.latvian.mods.rhino.FieldAndMethods") && f.getMethodName().equals("getDefaultValue"));
        }
        if (!reproduced) throw new AssertionError("Did not reproduce the actual SRG FieldAndMethods crash");
        System.out.println("Reproduced reported FieldAndMethods null receiver using installed SRG Vec3 and Rhino mappings.");
        String coordinateLine = Files.readAllLines(Path.of("kubejs/client_scripts/windcut_photon_trails.js")).stream()
                .filter(s -> s.contains("var position = new Vector3f(")).findFirst().orElseThrow();
        var result = (Vector3f)((Wrapper)cx.evaluateString(scope, coordinateLine + "position;", "deployed-coordinate-access", 1, null)).unwrap();
        var expected = new Vector3f((float)(1743.92 + point.x()), (float)(133.77 + point.y()), (float)(1071.80 + point.z()));
        if (!result.equals(expected)) throw new AssertionError("World coordinates differ: " + result + " != " + expected);
        System.out.println("Deployed trail coordinate expression passed with installed SRG Minecraft and Rhino mappings.");
        var receiver = new VelocityReceiver();
        ScriptableObject.putProperty(scope, "player", Context.javaToJS(cx, receiver, scope), cx);
        ScriptableObject.putProperty(scope, "p", Context.javaToJS(cx, receiver, scope), cx);
        ScriptableObject.putProperty(scope, "Vec3", new NativeJavaClass(cx, scope, vector), cx);
        cx.evaluateString(scope, "var x=7.5,y=-4.25,z=9.125;", "velocity-input", 1, null);
        for (String path : new String[]{"kubejs/client_scripts/keybind.js", "kubejs/client_scripts/yh_dabr_dodge.js"}) {
            String write = Files.readAllLines(Path.of(path)).stream().filter(s -> s.contains(".setDeltaMovement(")).findFirst().orElseThrow();
            receiver.movement = null;
            cx.evaluateString(scope, write, path, 1, null);
            if (receiver.movement == null || vector.getField("f_82479_").getDouble(receiver.movement) != 7.5 ||
                    vector.getField("f_82480_").getDouble(receiver.movement) != -4.25 || vector.getField("f_82481_").getDouble(receiver.movement) != 9.125)
                throw new AssertionError("Client vector-only velocity write failed: " + path);
        }
        System.out.println("Both deployed client velocity writes passed vector-only receiver with installed SRG Vec3/Rhino mappings.");
    }
}
