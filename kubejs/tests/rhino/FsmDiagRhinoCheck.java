// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.Scriptable;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

/** Actual installed Rhino/JDK collections; Minecraft entities are fixtures. */
public class FsmDiagRhinoCheck {
    public record Parameter(float value, long expiresAt) {
        public boolean active(long now) { return expiresAt == 0 || expiresAt > now; }
        public String source() { return "SCRIPT"; }
    }
    public record State(Map<String, Parameter> parameters) {}
    public static class Host {
        public State state() {
            var values = new LinkedHashMap<String, Parameter>();
            values.put("v.timed", new Parameter(0.5f, 120));
            values.put("v.held", new Parameter(1, 0));
            values.put("v.expired", new Parameter(1, 90));
            return new State(Collections.unmodifiableMap(values));
        }
        public List<Object> emptyList() { return List.of(); }
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        Scriptable scope = cx.initStandardObjects();
        cx.addToScope(scope, "Host", new Host());
        for (Class<?> type : List.of(UUID.class, ArrayList.class, LinkedHashMap.class)) {
            scope.put(cx, type.getSimpleName() + "Class", scope, new NativeJavaClass(cx, scope, type));
        }
        cx.evaluateString(scope, """
            var warnings = [], output;
            var console = { warn: function(s) { warnings.push(String(s)); } };
            var level = { getEntity: function() { return target; } };
            var target = { x: 0, y: 0, z: 0, level: level, type: 'youkaishomecoming:shrine_maiden',
                currentYsmModel: function() { return 'touhou/reimu.ysm'; },
                getYsmPresentation: function() { return Host.state(); },
                getYsmPresentationTime: function() { return 100; }
            };
            var player = { x: 0, y: 0, z: 0, level: level,
                uuid: '00000000-0000-0000-0000-000000000002',
                sendData: function(channel, data) { output = JSON.parse(data.json); }
            };
            var registry = { listKnownToNpc: function(npc, viewer) {
                if (viewer !== player.uuid) throw new Error('incorrect viewer');
                return Host.emptyList();
            }};
            var Java = { loadClass: function(name) {
                if (name === 'java.util.UUID') return UUIDClass;
                if (name === 'java.util.ArrayList') return ArrayListClass;
                if (name === 'java.util.LinkedHashMap') return LinkedHashMapClass;
                return { INSTANCE: registry };
            }};
            var global = { reimuLocationHelper: { getHome: function() { return null; },
                getDisabledAutoLocations: function() { return []; } } };
            var Utils = { server: { tickCount: 100, getAllLevels: function() {
                return { iterator: function() { var done = false; return {
                    hasNext: function() { return !done; }, next: function() { done = true; return level; }
                }; } };
            } } };
            var YHModel = { supports: function() { return true; }, getAnimation: function() { return ''; },
                getAnimationTicksRemaining: function() { return 0; },
                listPresets: function() { return Host.emptyList(); }, profileJson: function() { return '{}'; }
            };
            """, "diag-host", 1, null);
        cx.evaluateString(scope, Files.readString(Path.of(args[0])), args[0], 1, null);
        cx.evaluateString(scope, """
            global.cchatDiag.sendPanel(player, null, '', [], '00000000-0000-0000-0000-000000000001', 'locations');
            if (warnings.length) throw new Error(warnings.join('; '));
            if (!output.locations.available) throw new Error('location query failed');
            var params = output.ysm.parameters;
            if (params.length !== 2 || params[0].name !== 'v.timed' || params[0].value !== 0.5
                    || params[0].remaining !== 20 || params[1].remaining !== -1) {
                throw new Error('incorrect YH parameter snapshot: ' + JSON.stringify(params));
            }
            """, "diag-assert", 1, null);
        System.out.println("PASS: location viewer and YH immutable parameter map on installed Rhino");
    }
}
