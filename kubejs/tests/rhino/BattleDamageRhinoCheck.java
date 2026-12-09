import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.Scriptable;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

/** Verify Java interop and detached cloth under the installed Rhino engine. */
public class BattleDamageRhinoCheck {
    public boolean putMaterials(String[] materials) {
        return materials.length == 2 && materials[0].equals("袖") && materials[1].equals("袖２");
    }

    public boolean setMorphWeights(Map<String, Float> updates) {
        return updates.get("隐藏·左袖") instanceof Float && updates.get("隐藏·左袖") == 1f;
    }

    public boolean setMaterialsHidden(Map<String, Boolean> updates) {
        return updates.get("帯1") == Boolean.TRUE && updates.get("帯2") == Boolean.FALSE
                && updates.get("帯1").getClass() == Boolean.class;
    }

    public static void main(String[] args) throws IOException {
        Context cx = Context.enter();
        Scriptable scope = cx.initStandardObjects();
        cx.addToScope(scope, "Host", new BattleDamageRhinoCheck());
        cx.addToScope(scope, "HashMap", java.util.HashMap.class);
        cx.addToScope(scope, "Float", Float.class);
        cx.addToScope(scope, "Boolean", Boolean.class);
        Object result = cx.evaluateString(scope, """
                var changes = new HashMap();
                var pi = Math.acos(-1);
                changes.put('隐藏·左袖', Float.valueOf('1'));
                var materials = new HashMap();
                materials.put('帯1', Boolean.TRUE);
                materials.put('帯2', Boolean.FALSE);
                if (!Host.putMaterials(['袖', '袖２'])) throw new Error('String[] coercion failed');
                if (!Host.setMorphWeights(changes)) throw new Error('Float did not survive HashMap.put');
                if (!Host.setMaterialsHidden(materials)) throw new Error('Boolean did not survive HashMap.put');
                var yaw = 37.25 * pi / 180;
                if (!isFinite(pi) || Math.abs(pi - 3.141592653589793) > 1e-12 || !isFinite(Math.cos(yaw)))
                    throw new Error('Math.acos(-1) did not provide finite cutout coordinates');
                'PASS installed Rhino String[] / Map<String, Float> / Map<String, Boolean> / finite model yaw';
                """, "battle_damage_java_interop", 1, null);
        System.out.println(result);
        checkDetachment(cx, Path.of(args[0]));
    }

    private static String section(String source, String first, String next) {
        int start = source.indexOf("\n    " + first);
        int end = start < 0 ? -1 : source.indexOf("\n    " + next, start + 1);
        if (end < 0) throw new AssertionError("Could not locate battle damage source section: " + first);
        return source.substring(start, end);
    }

    private static void checkDetachment(Context cx, Path script) throws IOException {
        String source = Files.readString(script);
        String functions =
                section(source, "function clamp(", "function dimension(") +
                section(source, "function insideHole(", "// Share of the part's cloth samples") +
                section(source, "var detachCfg =", "// Only the configured material allowlist");
        Object result = cx.evaluateString(cx.initStandardObjects(), """
                (function () {
                    var cfg = {detach: {linkReach: 0.45, maxPatchRadius: 1.2, margin: 0.12}};
                """ + functions + """
                    var surface = [];
                    [0, 0.3, 0.6, 2, 2.3, 2.6, 2.9, 3.2].forEach(function (x) {
                        surface.push(x, 0, 0, 0, 0, 1, 0.1);
                    });
                    var entry = {config: {parts: {sleeve: {
                        surface: surface, materials: ['布'], anchorMask: [true]
                    }}}};
                    function hole(id, x) {
                        return {id: id, part: 'sleeve', center: [x, 0, 0], radii: [0.1, 0.1, 0.1], strength: 1};
                    }
                    var state = {parts: {sleeve: {}}, holes: [hole('h1', 0.3), hole('h2', 2.3)]};
                    var patches = fills(entry, state, []);
                    if (patches.length !== 2 ||
                            !patches.some(function (p) { return p.center[0] === 0.6 && p.hole === 'h1'; }) ||
                            !patches.some(function (p) { return p.center[0] === 2 && p.hole === 'h2'; }))
                        throw new Error('Expected one detached patch from each piece of the sleeve');
                    state.holes = [];
                    if (fills(entry, state, []).length) throw new Error('Mended cloth still has detached patches');
                    return 'PASS installed Rhino builds detached cloth sync patches and clears them after mending';
                })();
                """, script.toString(), 1, null);
        System.out.println(result);
    }
}
