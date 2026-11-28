import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import nl.enjarai.doabarrelroll.api.event.RollContext;
import nl.enjarai.doabarrelroll.api.event.RollEvents;
import java.nio.file.Files;
import java.nio.file.Path;

/** Real installed Rhino and DABR SAM/event registry, without starting Minecraft. */
public class CheckDodge {
    // Vec3 同时暴露 public x/y/z 字段与 x()/y()/z() 方法；保留该形状验证 Rhino 互操作。
    public static class Vec {
        public final double x, y, z;
        public Vec(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
        public double x() { return x; }
        public double y() { return y; }
        public double z() { return z; }
        public Vec add(double x, double y, double z) { return new Vec(this.x + x, this.y + y, this.z + z); }
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        {
            ScriptableObject scope = cx.initStandardObjects();
            cx.addToScope(scope, "REAL_RHINO_CONTEXT", cx);
            cx.addToScope(scope, "CLIENT_SCRIPT", Files.readString(Path.of(args[0])));
            cx.addToScope(scope, "SERVER_SCRIPT", Files.readString(Path.of(args[1])));
            cx.addToScope(scope, "BOOSTER_SCRIPT", Files.readString(Path.of(args[4])));
            cx.addToScope(scope, "CONFIG_JSON", Files.readString(Path.of(args[2])));
            cx.addToScope(scope, "REAL_VEC", new NativeJavaClass(cx, scope, Vec.class));
            for (String[] entry : new String[][] {
                {"REAL_EVENTS", "nl.enjarai.doabarrelroll.api.event.RollEvents"},
                {"REAL_LISTENER", "nl.enjarai.doabarrelroll.api.event.RollEvents$CameraModifiersEvent"},
                {"REAL_CONTEXT", "nl.enjarai.doabarrelroll.api.event.RollContext"},
                {"REAL_ROTATION", "nl.enjarai.doabarrelroll.api.rotation.RotationInstant"}
            }) cx.addToScope(scope, entry[0], new NativeJavaClass(cx, scope, Class.forName(entry[1])));
            cx.evaluateString(scope, Files.readString(Path.of(args[3])), args[3], 1, null);
            System.out.println(ScriptableObject.getProperty(scope, "TEST_RESULT", cx));
            RollContext cameraInput = (RollContext) Context.jsToJava(cx,
                ScriptableObject.getProperty(scope, "nativeCameraInput", cx), RollContext.class);
            if (cx.hasTopCallScope()) throw new AssertionError("Expected a native call without Rhino top-call scope");
            RollEvents.lateCameraModifiers(cameraInput);
            Object reads = ScriptableObject.getProperty(scope, "nativeCameraReads", cx);
            if (((Number) reads).intValue() != 1 || cx.hasTopCallScope()) {
                throw new AssertionError("Native DABR callback must run the observer and clean up its scope");
            }
            ScriptableObject renderScope = cx.initStandardObjects();
            cx.addToScope(renderScope, "global", new java.util.HashMap<String, Object>());
            cx.evaluateString(renderScope, "var frame,ns=0,x=0,z=0,rolling=true,p={isFallFlying:function(){return true},"
                + "doABarrelRoll$getRoll:function(){return z},doABarrelRoll$isRolling:function(){return rolling},"
                + "doABarrelRoll$setRoll:function(n){z=n},doABarrelRoll$setRolling:function(n){rolling=n},"
                + "doABarrelRoll$changeElytraLook:function(a,b,c){if(b)throw Error('yaw');x+=a*.15;z+=c*.15}},"
                + "mc={player:p,level:{},isPaused:function(){return false}},bus={addListener:function(a,b,c,f){frame=f}};"
                + "var Java={loadClass:function(){return {EVENT_BUS:bus,getInstance:function(){return mc},getNanos:function(){return ns}}}};", "render fixture",1,null);
            cx.evaluateString(renderScope, Files.readString(Path.of(args[0]).resolveSibling("yh_roll_playback.js")), "roll playback",1,null);
            cx.evaluateString(renderScope, "function check(side,vertical){ns=0;x=z=0;global.yhRollPlayback.start(p,'1',side,vertical);"
                + "ns=200000000;frame({phase:'END'});if(x||z)throw Error('wrong phase');frame({phase:'START'});"
                + "if(x!==-180*vertical||z!==-180*side)throw Error('bad native attitude');ns=401000000;frame({phase:'START'});"
                + "if(x!==-360*vertical||z!==-360*side)throw Error('incomplete turn')}"
                + "check(1,0);check(-1,0);check(0,1);check(0,-1);rolling=false;z=13;ns=0;global.yhRollPlayback.start(p,'2',1,0);"
                + "ns=130000000;frame({phase:'START'});if(!rolling||z===13)throw Error('ordinary glide');global.yhRollPlayback.cancel();"
                + "if(rolling||z!==13)throw Error('cancel cleanup');", "render frames",1,null);
            System.out.println("Installed DABR camera callback passed outside Rhino script evaluation");
        }
    }
}
