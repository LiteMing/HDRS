// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.Scriptable;
import vibe.liteming.llmcore.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/** Actual Rhino + installed llmcore + loopback HTTP; Minecraft entities/events are host doubles. */
public class JevRhinoCheck {
    public static class TickServer {
        final ArrayDeque<Consumer<Object>> ticks = new ArrayDeque<>();
        public void scheduleInTicks(long delay, Consumer<Object> callback) { ticks.add(callback); }
        void tick() {
            int count = ticks.size();
            for (int i = 0; i < count; i++) ticks.remove().accept(null);
        }
    }
    public static class Classes {
        final Context cx;
        final Scriptable scope;
        Classes(Context cx, Scriptable scope) { this.cx = cx; this.scope = scope; }
        public Object loadClass(String name) throws Exception {
            if (name.equals("com.owlmaddie.events.KubeJSEventHelper")) return scope.get(cx, "helperStub", scope);
            return new NativeJavaClass(cx, scope, Class.forName(name));
        }
    }
    static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }
    static void run(Context cx, Scriptable scope, String code) {
        cx.evaluateString(scope, code, "jev-scenario", 1, null);
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        Scriptable scope = cx.initStandardObjects();
        TickServer ticks = new TickServer();
        cx.addToScope(scope, "TestServer", ticks);
        cx.addToScope(scope, "Java", new Classes(cx, scope));
        run(cx, scope, """
            var logs = [], warnings = [], fixtures = [], stowed = 0;
            var behaviorState = { found: true, following: false, protecting: false,
                sparring: false, fleeing: false, navigating: false, leading: false, error: '' };
            var console = { info: function(s) { logs.push(String(s)); },
                warn: function(s) { warnings.push(String(s)); }, error: function(s) { warnings.push(String(s)); } };
            var Utils = { server: TestServer };
            var sendListener, receiveListener, eventPublic = false;
            var helperStub = {
                registerPerceptionProducer: function() {},
                onPlayerSendMessage: function(fn) { sendListener = fn; },
                onPlayerReceiveMessage: function(fn) { receiveListener = fn; },
                setNpcThinking: function() { return true; },
                emitPerceptionFixture: function(id, json) {
                    fixtures.push(JSON.parse(json));
                    return { isSuccess: function() { return true; }, getMessage: function() { return ''; } };
                },
                getBehaviorStateJson: function() { return JSON.stringify(behaviorState); },
                executeBehavior: function() { return true; }
            };
            var entity = { uuid: 'npc', tags: { contains: function() { return false; } } };
            var player = { uuid: 'player' };
            var global = { cchatBackpack: {
                getMainHandItem: function() { return { isEmpty: function() { return false; },
                    getName: function() { return { getString: function() { return 'apple'; } }; } }; },
                stowItem: function() { stowed++; return { success: true }; }
            }};
            var event = { getMessage: function() { return '测试动作'; }, getEntity: function() { return entity; },
                getEntityId: function() { return 'npc'; }, getPlayer: function() { return player; },
                isPublicSpeech: function() { return eventPublic; } };
            var receiveEvent = { getMessage: function() { return 'NPC reply'; },
                getEntity: function() { return entity; }, getEntityId: function() { return 'npc'; },
                getPlayer: function() { return player; } };
            """);
        String script = Files.readString(Path.of(args[0]));
        cx.evaluateString(scope, script, args[0], 1, null);
        run(cx, scope, """
            function actionIds(menu) {
                var ids = [];
                for (var key in menu.optionMap) {
                    if (menu.optionMap[key].actionId) ids.push(menu.optionMap[key].actionId);
                }
                return ids;
            }
            behaviorState.following = true;
            behaviorState.protecting = true;
            behaviorState.sparring = true;
            behaviorState.fleeing = true;
            var activeIds = actionIds(global.jevEngine.buildDiscreteActionMenu(entity, player, null));
            if (activeIds.indexOf('UNFOLLOW') < 0 || activeIds.indexOf('FOLLOW') >= 0
                    || activeIds.indexOf('UNPROTECT') < 0 || activeIds.indexOf('PROTECT') >= 0
                    || activeIds.indexOf('UNSPAR') < 0 || activeIds.indexOf('SPAR') >= 0
                    || activeIds.indexOf('UNFLEE') < 0 || activeIds.indexOf('FLEE') >= 0) {
                throw new Error('active runtime state produced contradictory actions: ' + activeIds.join(','));
            }
            behaviorState.following = false;
            behaviorState.protecting = false;
            behaviorState.sparring = false;
            behaviorState.fleeing = false;
            entity.type = 'youkaishomecoming:shrine_maiden';
            var spiritValue = 10;
            global.reimuFeedQuest = { getSpiritStatus: function() { return { value: spiritValue, max: 100 }; } };
            var hungryIds = actionIds(global.jevEngine.buildDiscreteActionMenu(entity, player, null));
            if (hungryIds.indexOf('FOLLOW') >= 0 || hungryIds.indexOf('PROTECT') < 0
                    || hungryIds.indexOf('SPAR') < 0) {
                throw new Error('spirit gates produced wrong actions: ' + hungryIds.join(','));
            }
            spiritValue = 4;
            var exhaustedIds = actionIds(global.jevEngine.buildDiscreteActionMenu(entity, player, null));
            if (exhaustedIds.indexOf('FOLLOW') >= 0 || exhaustedIds.indexOf('PROTECT') >= 0) {
                throw new Error('exhausted spirit gates produced wrong actions: ' + exhaustedIds.join(','));
            }
            entity.type = 'test:npc';
            delete global.reimuFeedQuest;
            """);

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        AtomicReference<String> answer = new AtomicReference<>("0");
        AtomicReference<Integer> responseStatus = new AtomicReference<>(200);
        List<String> bodies = new CopyOnWriteArrayList<>();
        server.createContext("/chat", exchange -> {
            bodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            int status = responseStatus.get();
            String responseJson = status == 200
                ? ("{\"choices\":[{\"message\":{\"content\":\"" + answer.get()
                    + "\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":1}}")
                : "{\"error\":{\"message\":\"upstream test failure\"}}";
            byte[] body = responseJson
                .getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        ProviderSpec provider = new ProviderSpec("test", "openai",
            "http://127.0.0.1:" + server.getAddress().getPort() + "/chat", "model", 0.0, 16, List.of());
        List<LlmRequestLogger.Event> logEvents = new CopyOnWriteArrayList<>();
        Consumer<LlmRequestLogger.Event> listener = logEvents::add;
        LlmRequestLogger.addListener(listener);
        // Match the installed mod policy: an unspecified billing context must
        // be rejected before provider execution. This keeps the integration
        // test from passing if JEV silently regresses to legacy requests.
        LlmRequestAccounting.install(new LlmRequestAccounting.Policy() {
            @Override
            public LlmRequestAccounting.Reservation preflight(LlmBillingContext billing) {
                if (billing == null || !billing.specified()) {
                    return LlmRequestAccounting.Reservation.deny(
                            LlmRequestAccounting.DenyCode.INVALID_CONTEXT,
                            "test policy requires explicit billing context");
                }
                return LlmRequestAccounting.Reservation.allow();
            }

            @Override
            public LlmRequestAccounting.Reservation reserve(LlmRequest request,
                    LlmRequestAccounting.AttemptEstimate estimate) {
                LlmRequestAccounting.Reservation admission = preflight(
                        request == null ? null : request.billingContext());
                if (!admission.allowed()) return admission;
                return LlmRequestAccounting.Reservation.allow("test-reservation",
                        estimate == null ? 1L : Math.max(1L, estimate.totalTokens()));
            }

            @Override
            public void settle(LlmRequest request, LlmRequestAccounting.Reservation reservation,
                    LlmRequestAccounting.AttemptUsage usage) {
            }
        });
        try (LlmOrchestrator orchestrator = new LlmOrchestrator(Map.of("test", provider))) {
            orchestrator.setRoutingConfig(new PriorityRoutingConfig(Map.of("ACTION_DECISION", List.of("test/model")), List.of()));
            SharedLlmRuntime.install(orchestrator);
            int scenario = 0;
            for (String choice : List.of("0", "3", "1")) {
                answer.set(choice);
                run(cx, scope, "eventPublic = " + (scenario++ == 1 ? "true" : "false") + ";");
                int before = bodies.size();
                run(cx, scope, "sendListener(event);");
                check(!ticks.ticks.isEmpty(), "query never scheduled: " + cx.evaluateString(scope,
                    "logs.concat(warnings).join('\\n')", "diagnostics", 1, null));
                long deadline = System.nanoTime() + 5_000_000_000L;
                while (!ticks.ticks.isEmpty() && System.nanoTime() < deadline) {
                    Thread.sleep(10);
                    ticks.tick();
                }
                check(ticks.ticks.isEmpty(), "Jev1 query did not finish");
                run(cx, scope, "receiveListener(receiveEvent);");
                while (!ticks.ticks.isEmpty() && System.nanoTime() < deadline) {
                    Thread.sleep(10);
                    ticks.tick();
                }
                check(ticks.ticks.isEmpty(), "Jev3 query did not finish");
                check(bodies.size() == before + 2, "expected Jev1 then Jev3 HTTP requests");
            }
            run(cx, scope, """
                if (warnings.length) throw new Error(warnings.join(' | '));
                if (fixtures.length !== 3 || stowed !== 2) throw new Error('fixture/action callbacks did not run: fixtures=' + fixtures.length + ' stowed=' + stowed + ' logs=' + logs.join(' || '));
                """);
            String diagnosticLogs = (String) cx.evaluateString(scope, "logs.join('\\n')", "diagnostics", 1, null);
            check(diagnosticLogs.contains("[JEV-DATA] dispatch requestId=jev_"), "missing JEV request id dispatch diagnostics");
            check(diagnosticLogs.contains("[JEV-DATA] future-created requestId=jev_"), "missing future diagnostics");
            check(diagnosticLogs.contains("[JEV-DATA] response requestId=jev_"), "missing response diagnostics");
            check(diagnosticLogs.contains("provider=test") && diagnosticLogs.contains("model=model"), "missing route target diagnostics");
            check(diagnosticLogs.contains("attempts=1") && diagnosticLogs.contains("success-content"), "missing attempt/content diagnostics");
            check(logEvents.size() == 6, "missing llmcore logging events");
            for (LlmRequestLogger.Event event : logEvents) {
                check(event.success() && event.purpose().equals("ACTION_DECISION"), "wrong purpose or failed route");
                check(event.provider().equals("test") && event.model().equals("model"), "wrong route target");
                check(event.billingPrincipal().equals("SCRIPT_SYSTEM"), "JEV did not attach script billing context");
            }
            for (String body : bodies) {
                var messages = JsonParser.parseString(body).getAsJsonObject().getAsJsonArray("messages");
                check(messages.size() == 2, "lost prompt messages");
                check(messages.get(0).getAsJsonObject().get("role").getAsString().equals("system"), "lost role");
                check(!messages.get(0).getAsJsonObject().get("content").getAsString().isBlank(), "lost system prompt");
            }

            // Exercise the completed provider-failure path as well. It must
            // reach the callback without blocking and retain a useful failure
            // category/reason in the JEV diagnostics.
            responseStatus.set(500);
            int beforeFailure = bodies.size();
            run(cx, scope, "sendListener(event);");
            long failureDeadline = System.nanoTime() + 5_000_000_000L;
            while (!ticks.ticks.isEmpty() && System.nanoTime() < failureDeadline) {
                Thread.sleep(10);
                ticks.tick();
            }
            check(ticks.ticks.isEmpty(), "provider failure query did not finish");
            check(bodies.size() == beforeFailure + 1,
                    "provider failure should reach HTTP once before circuit-breaker rejection");
            String failureDiagnostics = (String) cx.evaluateString(scope, "logs.join('\\n')", "diagnostics", 1, null);
            check(failureDiagnostics.contains("category=provider-or-route-execution-failure"), "provider failure category missing");
            check(failureDiagnostics.contains("upstream test failure") || failureDiagnostics.contains("HTTP 500"), "provider failure reason missing");
            check(logEvents.size() == 7, "missing failed llmcore logging event");
            SharedLlmRuntime.clear(orchestrator);
            System.out.println("PASS: private/public send -> Jev1, completed dialogue -> Jev3, all logged by llmcore");
        } finally {
            LlmRequestAccounting.clear();
            LlmRequestLogger.removeListener(listener);
            server.stop(0);
        }
    }
}
