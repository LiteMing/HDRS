import java.lang.reflect.Proxy;
import team.creative.cmdcam.common.target.EntityRollAccess;

/** Exercises the API in the actual installed Barrel Roll JAR, without launching a game. */
public class BarrelRollApiProbe {
    public static void main(String[] args) throws Exception {
        Class<?> api = Class.forName("nl.enjarai.doabarrelroll.api.RollEntity");
        boolean[] rolling = {true}, invalid = {false};
        float[] partial = {-1};
        Object entity = Proxy.newProxyInstance(api.getClassLoader(), new Class<?>[]{api}, (proxy, method, values) -> {
            if (method.getName().equals("doABarrelRoll$isRolling")) return rolling[0];
            if (method.getName().equals("doABarrelRoll$getRoll") && values != null && values.length == 1) {
                partial[0] = (float) values[0];
                return invalid[0] ? Float.NaN : 170.0F + partial[0] * 20.0F;
            }
            throw new UnsupportedOperationException(method.toString());
        });
        Float result = EntityRollAccess.sample(entity, .25F);
        if (result == null || result != 175F || partial[0] != .25F) throw new AssertionError("Installed interpolated roll API was not used");
        rolling[0] = false;
        if (EntityRollAccess.sample(entity, .5F) != null) throw new AssertionError("Inactive roll must not activate flight follow");
        rolling[0] = true; invalid[0] = true;
        if (EntityRollAccess.sample(entity, .5F) != null) throw new AssertionError("Invalid roll must not reach camera transforms");
        if (EntityRollAccess.sample(new Object(), .5F) != null) throw new AssertionError("Foreign objects must be ignored");
        System.out.println("Installed Barrel Roll public RollEntity API, render interpolation, inactive/non-finite fallback passed");
    }
}
