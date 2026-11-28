// HCDRS elytra orientation bridge. OpenYSM HCD 0.6.1 + Do a Barrel Roll 3.5.6.
// Client only; passes pose parameters without selecting or locking an animation.
(function () {
    var owner = 'hcdrs_flight';
    var Presentations;
    try {
        Presentations = Java.loadClass('rip.ysm.api.client.EntityPresentationClientAPI');
    } catch (missingYsm) {
        console.info('[HCDRS flight] OpenYSM presentation API unavailable; bridge disabled.');
        return;
    }
    // Hot reload replaces the previous closure even if the new configuration is disabled.
    Presentations.unregisterSignalProvider(owner);
    var config = JsonIO.read('kubejs/config/hcdrs_flight_follow.json');
    if (!config || config.enabled !== true) return;
    var RenderContext, Signals, Snapshot, Constraints, RollEntity, Collections, HashMap, Float;
    try {
        RenderContext = Java.loadClass('rip.ysm.api.client.PresentationRenderContext');
        Signals = Java.loadClass('rip.ysm.api.PresentationSignalAPI');
        Snapshot = Java.loadClass('rip.ysm.api.PresentationSignalAPI$Snapshot');
        Constraints = Java.loadClass('rip.ysm.api.PresentationSignalAPI$Constraints');
        RollEntity = Java.loadClass('nl.enjarai.doabarrelroll.api.RollEntity');
        Collections = Java.loadClass('java.util.Collections');
        HashMap = Java.loadClass('java.util.HashMap');
        Float = Java.loadClass('java.lang.Float');
    } catch (missingApi) {
        console.info('[HCDRS flight] Required flight API unavailable; bridge disabled: ' + missingApi);
        return;
    }
    var models = Object.create(null);
    (config.models || []).forEach(function (model) { models[String(model)] = true; });
    var empty = Collections.emptyList();
    function snapshot(active, pitch, yaw, roll) {
        var parameters = new HashMap();
        // Force actual java.lang.Float values, not Rhino Double or plain JS objects.
        parameters.put('v.hcdrs_flight_active', Float.valueOf(String(active)));
        parameters.put('v.hcdrs_flight_rx', Float.valueOf(String(pitch)));
        parameters.put('v.hcdrs_flight_ry', Float.valueOf(String(yaw)));
        parameters.put('v.hcdrs_flight_rz', Float.valueOf(String(roll)));
        return new Snapshot(empty, empty, parameters, Constraints.NONE);
    }
    var idle = snapshot(0, 0, 0, 0);
    var reportedError = false;
    function wrap(angle) { return ((angle + 180) % 360 + 360) % 360 - 180; }
    Signals.register(owner, empty);
    Presentations.registerSignalProvider(owner, function (entity, model) {
        if (!models[String(model)]) return null;
        try {
            // GUI keeps authored flying/expression animation, but its own camera
            // owns the root orientation. Never sample live world roll/mouse yaw here.
            if (RenderContext.isGui()) return idle;
            if (!Client.level || !(entity instanceof RollEntity) || !entity.isAlive()
                    || entity.isPassenger() || !entity.isFallFlying()
                    || !entity['doABarrelRoll$isRolling']()) return idle;
            // Provider runs from player rendering, so sample this frame, not the last client tick.
            var partial = Number(Client.getFrameTime());
            if (!isFinite(partial)) return idle;
            partial = Math.max(0, Math.min(1, partial));
            var oldBody = Number(entity.yBodyRotO);
            var body = oldBody + wrap(Number(entity.yBodyRot) - oldBody) * partial;
            var yaw = Number(entity.getViewYRot(partial));
            var pitch = Number(entity.getViewXRot(partial));
            var roll = Number(entity['doABarrelRoll$getRoll'](partial));
            if (!isFinite(body) || !isFinite(yaw) || !isFinite(pitch) || !isFinite(roll)) return idle;
            // JSON X/Y are negated by OpenYSM; Z is not. Three single-axis bones
            // compose Ry(body-viewYaw) * Rx(-viewPitch) * Rz(-roll), before the authored pose.
            return snapshot(1, pitch, wrap(yaw - body), -roll);
        } catch (error) {
            if (!reportedError) {
                reportedError = true;
                console.error('[HCDRS flight] Pose sampling failed; using original animation: ' + error);
            }
            return idle;
        }
    });
    console.info('[HCDRS flight] Registered client pose bridge for ' + Object.keys(models).length + ' models.');
})();
