import com.lowdragmc.photon.client.fx.*;
import com.lowdragmc.photon.client.gameobject.IFXObject;
import com.lowdragmc.photon.client.gameobject.emitter.particle.*;
import com.lowdragmc.photon.client.gameobject.emitter.particle.ParticleConfig.Space;
import com.lowdragmc.photon.client.gameobject.emitter.trail.*;
import com.lowdragmc.photon.client.gameobject.emitter.data.*;
import com.lowdragmc.photon.client.gameobject.emitter.data.number.*;
import com.lowdragmc.photon.client.gameobject.emitter.data.number.color.*;
import com.lowdragmc.photon.client.gameobject.emitter.data.number.curve.*;
import com.lowdragmc.photon.client.gameobject.emitter.data.shape.Sphere;
import com.lowdragmc.photon.client.gameobject.emitter.data.material.TextureMaterial;
import com.lowdragmc.lowdraglib.gui.editor.runtime.AnnotationDetector;
import com.lowdragmc.lowdraglib.syncdata.TypedPayloadRegistries;
import com.lowdragmc.lowdraglib.syncdata.payload.NbtTagPayload;
import com.lowdragmc.photon.integration.PhotonLDLibPlugin;
import com.mojang.blaze3d.platform.GlStateManager;
import net.minecraft.nbt.*;
import net.minecraft.resources.ResourceLocation;
import java.nio.file.*;
import java.util.*;

/** Native Photon serializer; produces editable projects and runtime exports without starting Minecraft. */
public class ExportPhotonExamples {
    static void material(MaterialSetting m, RendererSetting r, String texture) {
        m.setMaterial(new TextureMaterial(new ResourceLocation(texture)));
        m.setCull(false); m.setDepthTest(true); m.setDepthMask(false);
        m.getBlendMode().setDstColorFactor(GlStateManager.DestFactor.ONE);
        r.setBloomEffect(false); r.setLayer(RendererSetting.Layer.Translucent);
        r.getCull().setEnable(false);
    }
    static IFXObject burst(boolean removal) {
        var e = new ParticleEmitter(); e.setName("tint");
        var c = e.config;
        int count = removal ? 9 : 18;
        c.setLooping(false); c.setDuration(3); c.setMaxParticles(count);
        c.setStartLifetime(new Constant(removal ? 10 : 12));
        c.setStartSpeed(new Constant(removal ? .045 : .065));
        c.setStartSize(new NumberFunction3(.16, .16, .16));
        c.setStartColor(new Color(-1)); c.setSimulationSpace(Space.World);
        var sphere = new Sphere(); sphere.setRadius(.06f); sphere.setRadiusThickness(1);
        c.shape.setShape(sphere);
        c.emission.setEmissionMode(EmissionSetting.Mode.Exacting);
        var b = new EmissionSetting.Burst(); b.time = 0; b.cycles = 1; b.interval = 1; b.probability = 1;
        b.setCount(new Constant(count)); c.emission.setBursts(List.of(b));
        c.emission.setEmissionRate(new Constant(0));
        var alpha = new Gradient(-1); alpha.getGradientColor().addAlpha(0, 1); alpha.getGradientColor().addAlpha(1, 0);
        c.colorOverLifetime.setEnable(true); c.colorOverLifetime.setColor(alpha);
        c.physics.setEnable(true); c.physics.setGravity(new Constant(0)); c.physics.setFriction(new Constant(.02));
        material(c.material, c.renderer, "photon:textures/particle/ring.png");
        return e;
    }
    static IFXObject trail() {
        var e = new TrailEmitter(); e.setName("tint");
        var c = e.config; c.setLooping(true); c.setTime(8); c.setMinVertexDistance(.06f);
        var w = new Curve(0, 2, 0, .1f, 0, "", "");
        w.setCurves(new ECBCurves(0, 0, .25f, .25f, .75f, .75f, 1, 1));
        c.setWidthOverTrail(w); c.setColorOverTrail(new Color(-1));
        material(c.material, c.renderer, "kubejs:textures/particle/windcut_ribbon.png");
        return e;
    }
    static void save(Path root, String name, IFXObject object) throws Exception {
        var fx = new FX(); fx.getMainFX().objects().add(object);
        var export = new CompoundTag(); export.putInt("_version", 1); export.put("fx", fx.serializeNBT());
        var path = root.resolve("kubejs/assets/rest/fx/danmaku/" + name + ".fx");
        Files.createDirectories(path.getParent()); NbtIo.writeCompressed(export, path.toFile());
        var project = export.copy(); project.put("resources", new CompoundTag());
        var source = root.resolve("tools/yh-vfx/projects/" + name + ".fxproj");
        Files.createDirectories(source.getParent()); NbtIo.write(project, source.toFile());
        var decoded = new FX(); decoded.deserializeNBT(NbtIo.readCompressed(path.toFile()).getCompound("fx"));
        if (decoded.getMainFX().objects().size() != 1) throw new AssertionError("Native FX round trip failed: " + name);
        var runtime = decoded.createRuntime(true);
        if (runtime.getObjects().size() != 2 || runtime.findObject("tint") == null) throw new AssertionError("Native runtime failed: " + name);
        runtime.destroy(true);
        System.out.println("Export + native decode/runtime passed: " + path);
    }
    public static void main(String[] args) throws Exception {
        net.minecraft.SharedConstants.tryDetectVersion();
        net.minecraft.server.Bootstrap.bootStrap();
        TypedPayloadRegistries.init();
        TypedPayloadRegistries.register(NbtTagPayload.class, NbtTagPayload::new, PhotonLDLibPlugin.NUMBER_FUNCTION_ACCESSOR, 1000);
        TypedPayloadRegistries.register(NbtTagPayload.class, NbtTagPayload::new, PhotonLDLibPlugin.NUMBER_FUNCTION3_ACCESSOR, 1000);
        TypedPayloadRegistries.register(NbtTagPayload.class, NbtTagPayload::new, PhotonLDLibPlugin.SHAPE_ACCESSOR, 1000);
        TypedPayloadRegistries.postInit();
        PhotonLDLibPlugin.REGISTER_FX_OBJECTS = new HashMap<>();
        for (var cls : List.of(ParticleEmitter.class, TrailEmitter.class)) {
            var wrapper = new AnnotationDetector.Wrapper<>(cls.getAnnotation(com.lowdragmc.lowdraglib.gui.editor.annotation.LDLRegisterClient.class), cls, () -> cls == ParticleEmitter.class ? new ParticleEmitter() : new TrailEmitter());
            PhotonLDLibPlugin.REGISTER_FX_OBJECTS.put(wrapper.annotation().name(), wrapper);
        }
        PhotonLDLibPlugin.REGISTER_SHAPES = new HashMap<>();
        var shape = new AnnotationDetector.Wrapper<>(Sphere.class.getAnnotation(com.lowdragmc.lowdraglib.gui.editor.annotation.LDLRegister.class), Sphere.class, Sphere::new);
        PhotonLDLibPlugin.REGISTER_SHAPES.put(shape.annotation().name(), shape);
        var root = Path.of(args[0]); save(root, "birth", burst(false)); save(root, "vanish", burst(true)); save(root, "trail", trail());
    }
}
