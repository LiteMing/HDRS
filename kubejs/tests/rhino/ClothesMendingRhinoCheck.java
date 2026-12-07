import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.Scriptable;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import org.joml.Matrix4d;
import org.joml.Vector3d;

/** Run the production mending scripts with host doubles and the launcher's JOML. */
public class ClothesMendingRhinoCheck {
    private int guideCalls;

    public Matrix4d bone() {
        return new Matrix4d().translation(0.1, 0.2, 0.5).rotateZ(Math.PI / 2).scale(0.09);
    }

    public void setGuide(Object entity, String model, String[] cutoutKeys, String[] materialNames,
                         String activeCutoutKey, String[] activeMaterialNames) {
        if (entity == null || model.isBlank() || !Arrays.equals(cutoutKeys, new String[]{"rest:battle_damage/h1"})
                || materialNames.length != 0 || !activeCutoutKey.equals(cutoutKeys[0]) || activeMaterialNames.length != 0) {
            throw new AssertionError("Unexpected selection passed by the mending script");
        }
        guideCalls++;
    }

    public static void main(String[] args) throws Exception {
        Path scripts = Path.of(args[0]);
        Context cx = Context.enter();
        Scriptable scope = cx.initStandardObjects();
        var host = new ClothesMendingRhinoCheck();
        cx.addToScope(scope, "Pose", host);
        cx.addToScope(scope, "Matrix4d", Matrix4d.class);
        cx.addToScope(scope, "Vector3d", Vector3d.class);
        cx.addToScope(scope, "InstalledGuide", Class.forName("com.shiroha.mmdskin.api.SurfaceCutoutGuideApi"));
        cx.addToScope(scope, "configText", Files.readString(scripts.resolve("config/battle_damage.json")));
        cx.evaluateString(scope, """
                var config = JSON.parse(configText);
                var model = Object.keys(config.models)[0], part = config.models[model].parts.left_sleeve;
                var center = part.fallbackCenter;
                var level = {playSound: function () {}, sendParticles: function () {}};
                var npc = {uuid: 'self', level: level, getSoundSource: function () {}, isSleeping: function () { return false }};
                var mc = {player: npc, screen: null};
                var state = {model: model, parts: {left_sleeve: {label: part.label, durability: 60, maxDurability: 80}},
                    holes: [{id: 'h1', part: 'left_sleeve', center: center, radii: [0.6, 0.6, 0.6], strength: 0.5}]};
                var mended = 0;
                var global = {
                    restBattleDamage: {
                        getState: function () { return state },
                        mendHole: function (target, id, amount) {
                            if (target !== npc || id !== 'h1') throw Error('Wrong hole');
                            mended += amount;
                            state.holes[0].strength -= amount;
                            return state;
                        }
                    },
                    restBattleDamageClient: {getState: function () { return state }}
                };
                var classes = {
                    Minecraft: {getInstance: function () { return mc }},
                    NearbyMmdEntities: {resolveModelName: function () { return model }},
                    EntityBoneAttachmentApi: {findWorldTransform: function () {
                        return {orElse: function () { return Pose.bone() }};
                    }},
                    SurfaceCutoutGuideApi: {setGuide: function (entity, model, keys, materials, activeKey, activeMaterials) {
                        Pose.setGuide(entity, model, keys, materials, activeKey, activeMaterials);
                    }, clear: function () {}},
                    Matrix4d: Matrix4d, Vector3d: Vector3d
                };
                var Java = {loadClass: function (name) { return classes[name.split('.').pop()] || {} }};
                var JsonIO = {readString: function () { return configText }};
                var PlayerEvents = {loggedOut: function () {}}, ServerEvents = {unloaded: function () {}};
                """, "mending_host", 1, null);
        for (String file : new String[] {"server_scripts/cchat/actions/clothes_mending.js", "client_scripts/clothes_mending.js"}) {
            cx.evaluateString(scope, Files.readString(scripts.resolve(file)), file, 1, null);
        }
        Object result = cx.evaluateString(scope, """
                npc.sendData = function () {};
                var draw = {id: 1, item: 'kubejs:sewing_needle'};
                var a = {target: npc.uuid, model: model, rest: center, world: [0, 0, 0], materialName: '肌'};
                var b = {target: npc.uuid, model: model, rest: [center[0]+0.2, center[1], center[2]],
                    world: [0, 0, 0], materialName: '肌'};
                global.restClothesMending.contact(npc, npc, draw, a, 1);
                global.restClothesMending.contact(npc, npc, draw, b, 2);
                if (Math.abs(mended-0.04) > 1e-8) throw Error('Rhino did not accumulate a slow skin stroke');
                var event = {getCamera: function () { return {getPosition: function () { return new Vector3d(0,0,0) }} }};
                var anchor = part.boneRestPos[0];
                var expected = Pose.bone().transformPosition(new Vector3d(center[0]-anchor[0], center[1]-anchor[1], center[2]-anchor[2]));
                draw.sampled = 2;
                draw.probe = {position: function () { return expected }};
                var guide = global.restClothesMendingSurface.frame(event, draw, npc, null, 2);
                if (!guide || guide.mendGuide.id !== 'h1') throw Error('Rhino/JOML guide picking failed');
                var point = guide.mendGuide.world;
                if (expected.distance(new Vector3d(point[0], point[1], point[2])) > 1e-8)
                    throw Error('Rhino/JOML guide transform failed');
                // A null entity takes the deployed API's headless guard after Rhino converts each argument.
                if (InstalledGuide.setGuide(null, model, ['rest:battle_damage/h1'], ['左袖'], '', ['左袖']) !== false ||
                    InstalledGuide.setGuide(null, model, [], [], '', []) !== false)
                    throw Error('Installed SurfaceCutoutGuideApi did not reject a null entity');
                'PASS installed Rhino mending stroke, JOML guide, and deployed SurfaceCutoutGuideApi String[] coercion';
                """, "mending_scenarios", 1, null);
        if (host.guideCalls != 1) throw new AssertionError("Expected one guide selection");
        System.out.println(result);
    }
}
