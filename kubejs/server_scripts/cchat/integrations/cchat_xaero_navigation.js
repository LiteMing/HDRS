// priority: 96
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional server-side waypoint sharing. No Xaero client classes are loaded here.
// Protocol checked against Xaero Minimap Forge 1.20.1 26.4.2.
(function () {
    function fail(code) { throw new Error(code); }
    function text(value) {
        if (value === null || value === undefined) fail('NAVIGATION_NAME_REQUIRED');
        var result = String(value);
        if (!result.trim() || result.length > 32 || /[\u0000-\u001f\u007f\u00a7]/.test(result)
            || /\^(col|min|ast)\^/.test(result)) fail('NAVIGATION_NAME_INVALID');
        return result;
    }
    function encode(value) {
        return value.replace(/:/g, '^col^').replace(/-/g, '^min^').replace(/_/g, '-').replace(/\*/g, '^ast^');
    }
    function coordinate(value) {
        if (typeof value !== 'number' || !isFinite(value)) fail('NAVIGATION_COORDINATE_INVALID');
        var block = Math.floor(value);
        if (block < -2147483648 || block > 2147483647) fail('NAVIGATION_COORDINATE_INVALID');
        return block;
    }
    function prepare(point) {
        if (!point) fail('NAVIGATION_POINT_REQUIRED');
        var name = text(point.name);
        var dimension = String(point.dimension || '');
        if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(dimension)) fail('NAVIGATION_DIMENSION_INVALID');
        var x = coordinate(point.x), y = coordinate(point.y), z = coordinate(point.z);
        var vanilla = { 'minecraft:overworld': 'dim%0', 'minecraft:the_nether': 'dim%-1', 'minecraft:the_end': 'dim%1' };
        var parts = dimension.split(':');
        var directory = vanilla[dimension] || ('dim%' + parts[0] + '$' + parts[1].replace(/\//g, '%').replace(/\.+$/, function (dots) { return dots.replace(/\./g, ','); }));
        var destination = 'Internal-' + encode(directory) + '-waypoints';
        var initials = name.substring(0, 1);
        if (/^[\ud800-\udbff]/.test(initials)) initials = name.substring(0, 2);
        return {
            name: name, dimension: dimension, x: x, y: y, z: z,
            fallback: name + ' [' + dimension + '] ' + x + ' ' + y + ' ' + z,
            share: ['xaero-waypoint', encode(name), encode(initials), x, y, z, 0, false, 0, destination].join(':')
        };
    }
    function create(options) {
        options = options || {};
        function send(uuid, message) {
            if (options.send) return options.send(uuid, message);
            var director = global.cchatDirectorRuntime;
            var UUID = Java.loadClass('java.util.UUID');
            var Component = Java.loadClass('net.minecraft.network.chat.Component');
            var player = director && director.server().getPlayerList().getPlayer(UUID.fromString(uuid));
            if (!player) fail('NAVIGATION_PLAYER_UNAVAILABLE');
            player.sendSystemMessage(Component.literal(message));
        }
        return { offer: function (playerUuid, point) {
            var uuid = String(playerUuid || '');
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) fail('NAVIGATION_PLAYER_INVALID');
            var message = prepare(point);
            send(uuid, message.fallback);
            send(uuid, message.share);
            return { status: 'submitted', player_uuid: uuid };
        } };
    }
    global.CchatXaeroNavigation = { create: create, prepare: prepare };
})();
