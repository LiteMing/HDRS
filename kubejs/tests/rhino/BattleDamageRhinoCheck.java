import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.Scriptable;
import java.util.Map;

/** Verify the installed engine's argument conversions at the Java boundary. */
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

    public static void main(String[] args) {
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
    }
}
