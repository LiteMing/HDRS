import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.ScriptableObject;
import dev.latvian.mods.rhino.util.HideFromJS;
import dev.latvian.mods.rhino.util.RemapPrefixForJS;
import net.minecraft.network.chat.Component;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;

public class CheckInterop {
    public enum Priority { HIGHEST }
    public static class CommandFactory {
        public static LiteralArgumentBuilder<Source> literal(String name) { return LiteralArgumentBuilder.literal(name); }
    }
    // Installed KubeJS CommandSourceStackMixin hides vanilla's Supplier method
    // and exposes kjs$sendSuccess(Component, boolean) under the same JS name.
    @RemapPrefixForJS("kjs$")
    public static class Source {
        public final ArrayList<String> messages = new ArrayList<>();
        @HideFromJS
        public void sendSuccess(Supplier<Component> message, boolean broadcast) {
            throw new AssertionError("Vanilla Supplier overload must be hidden from scripts");
        }
        public void kjs$sendSuccess(Component message, boolean broadcast) { messages.add(message.getString()); }
        public void sendFailure(Object message) { throw new AssertionError("Command failed: " + message); }
    }
    public static class Text {
        public static Component of(String text) { return Component.literal(text); }
    }
    public static class Registration {
        public final CommandDispatcher<Source> dispatcher = new CommandDispatcher<>();
        public CommandDispatcher<Source> getDispatcher() { return dispatcher; }
    }
    public static class Movement {
        private final Object entity, input;
        public Movement(Object entity, Object input) { this.entity = entity; this.input = input; }
        public Object getEntity() { return entity; }
        public Object getInput() { return input; }
    }
    public static class MouseButton {
        private final int action;
        public boolean canceled;
        public MouseButton(int action) { this.action = action; }
        public int getButton() { return 2; }
        public int getAction() { return action; }
        public void setCanceled(boolean value) { canceled = value; }
    }
    public enum Phase { START, END }
    public static class RenderTick {
        public final Phase phase = Phase.START;
    }
    public static class Bus {
        Consumer<Object> movement;
        public void addListener(Priority priority, boolean receiveCanceled, Class<?> eventClass, Consumer<Object> consumer) {
            if (priority != Priority.HIGHEST || receiveCanceled || eventClass != Movement.class) throw new AssertionError("Wrong listener signature");
            movement = consumer;
        }
    }
    public static class Forge {
        final Bus bus = new Bus();
        final Map<String, Consumer<Object>> listeners = new HashMap<>();
        public Bus eventBus() { return bus; }
        public void onEvent(String name, Consumer<Object> listener) { listeners.put(name, listener); }
    }
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        cx.getTypeWrappers().register(Component.class, (context, value) ->
            value instanceof Component component ? component : Component.literal(context.toString(value)));
        ScriptableObject scope = cx.initStandardObjects();
        ScriptableObject.putProperty(scope, "CLIENT_SCRIPT", Files.readString(Path.of(args[0])), cx);
        ScriptableObject.putProperty(scope, "STARTUP_SCRIPT", Files.readString(Path.of(args[1])), cx);
        String scenarios = Files.readString(Path.of(args[2]));
        cx.evaluateString(scope, scenarios.substring(0, scenarios.indexOf("scenario('client command")) + "\nreset();", "mocks", 1, null);
        Forge forge = new Forge();
        ScriptableObject.putProperty(scope, "REAL_FORGE", Context.javaToJS(cx, forge, scope), cx);
        ScriptableObject.putProperty(scope, "REAL_COMMANDS", new NativeJavaClass(cx, scope, CommandFactory.class), cx);
        ScriptableObject.putProperty(scope, "REAL_PRIORITY", new NativeJavaClass(cx, scope, Priority.class), cx);
        ScriptableObject.putProperty(scope, "REAL_MOVEMENT", new NativeJavaClass(cx, scope, Movement.class), cx);
        ScriptableObject.putProperty(scope, "REAL_SETTINGS", Context.javaToJS(cx, new HashMap<>(Map.of("enabled", false, "height", 12.0, "offset_x", 2.5, "offset_z", -1.5)), scope), cx);
        ScriptableObject.putProperty(scope, "REAL_TEXT", new NativeJavaClass(cx, scope, Text.class), cx);
        Source oldCall = new Source();
        cx.addToScope(scope, "OLD_SOURCE", oldCall);
        cx.evaluateString(scope, "OLD_SOURCE.sendSuccess(() => REAL_TEXT.of('expected feedback'), false);", "reproduce old arrow feedback", 1, null);
        check(oldCall.messages.size() == 1 && !oldCall.messages.get(0).equals("expected feedback"),
            "Old Supplier call must reproduce stringified function feedback");
        cx.evaluateString(scope, """
            var originalLoad = Java.loadClass;
            Java.loadClass = function(name) {
              if (name === 'net.minecraft.commands.Commands') return REAL_COMMANDS;
              if (name === 'net.minecraftforge.eventbus.api.EventPriority') return REAL_PRIORITY;
              if (name === 'net.minecraftforge.client.event.MovementInputUpdateEvent') return REAL_MOVEMENT;
              return originalLoad(name);
            };
            ForgeEvents = REAL_FORGE;
            Text = REAL_TEXT;
            loadStartup();
            JsonIO.read = function() { return REAL_SETTINGS; };
            loadClient(); tick();
            assert(state.starts === 0, 'Java Map settings preserve disabled boolean; type=' + typeof REAL_SETTINGS.enabled + ', value=' + REAL_SETTINGS.enabled + ', errors=' + state.errors.join('; '));
            """, "real Java types", 1, null);
        Registration registration = new Registration();
        forge.listeners.get("net.minecraftforge.client.event.RegisterClientCommandsEvent").accept(registration);
        Source source = new Source();
        check(registration.dispatcher.execute("yhstg classiccam", source) == 1, "status command");
        check(registration.dispatcher.execute("yhstg classiccam on", source) == 1, "on command");
        check(source.messages.get(0).contains("自动跟随：off"), "status feedback is a component");
        check(source.messages.get(1).contains("已启用"), "on feedback is a component");
        cx.evaluateString(scope, "assert(state.starts === 1, 'on starts'); near(state.playing.trackingOptions.offsetX, 2.5, 'Java Map offset'); keys('middle', 'w'); var actualInput = { forwardImpulse: 0.3, leftImpulse: 0.3, up: true, down: false, left: true, right: false, shiftKeyDown: true, jumping: true };", "setup input", 1, null);
        forge.bus.movement.accept(new Movement(cx.evaluateString(scope, "Client.player", "player", 1, null), ScriptableObject.getProperty(scope, "actualInput", cx)));
        cx.evaluateString(scope, "assert(actualInput.forwardImpulse === 0 && actualInput.shiftKeyDown && actualInput.jumping, 'Java event Consumer callback');", "check input", 1, null);
        MouseButton press = new MouseButton(1);
        forge.listeners.get("net.minecraftforge.client.event.InputEvent$MouseButton$Pre").accept(press);
        check(press.canceled, "Java integer mouse press consumes middle pick-block");
        cx.evaluateString(scope, "state.mouseX += 20; state.mouseY -= 10; state.now += 0.02;", "mouse drag", 1, null);
        forge.listeners.get("net.minecraftforge.event.TickEvent$RenderTickEvent").accept(new RenderTick());
        cx.evaluateString(scope, "near(state.playing.trackingOptions.yawOffset, 3, 'Java render enum yaw'); near(state.playing.trackingOptions.pitchOffset, -1.5, 'Java render enum pitch');", "check render", 1, null);
        MouseButton release = new MouseButton(0);
        forge.listeners.get("net.minecraftforge.client.event.InputEvent$MouseButton$Pre").accept(release);
        check(release.canceled, "Java integer mouse release is consumed");
        cx.evaluateString(scope, "near(state.settings.normal.yaw_offset, 3, 'Java mouse release persists yaw');", "check release", 1, null);
        try {
            registration.dispatcher.execute("yhstg mode player true", source);
            throw new AssertionError("Consumed server command");
        } catch (CommandSyntaxException expected) {
            check(expected.getType() == CommandSyntaxException.BUILT_IN_EXCEPTIONS.dispatcherUnknownArgument()
                    || expected.getType() == CommandSyntaxException.BUILT_IN_EXCEPTIONS.dispatcherUnknownCommand(), "server command must fall back");
        }
        check(registration.dispatcher.execute("yhstg classiccam off", source) == 1, "off command");
        cx.evaluateString(scope, "tick(3); assert(state.playing === null && state.starts === 1, 'off stays off'); assert(state.errors.length === 0, 'no bridge callback errors');", "verify off", 1, null);
        check(source.messages.size() == 3, "all Component feedback calls ran");
        check(source.messages.get(2).contains("已关闭"), "off feedback is a component");
        check(source.messages.stream().noneMatch(x -> x.contains("ArrowFunction") || x.contains("=>")), "no function text leaks");
        System.out.println("KubeJS remapped Component feedback + real Brigadier on/off/state, Java mouse Consumer and render enum callbacks passed; old arrow leakage reproduced");
    }
}
