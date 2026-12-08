// priority: 5
;(function () {
    var tools = Object.create(null)
    function register(id, descriptor) {
        if (!id || !descriptor || typeof descriptor.match !== 'function') throw Error('Invalid surface tool descriptor')
        tools[String(id)] = descriptor
        return descriptor
    }
    function unregister(id) { delete tools[String(id)] }
    function resolve(itemId) {
        var ids = Object.keys(tools)
        for (var i = 0; i < ids.length; i++) {
            var descriptor = tools[ids[i]]
            if (descriptor.match(String(itemId))) return descriptor
        }
        return null
    }
    var api = global.restSurfaceToolBus = {
        register: register,
        unregister: unregister,
        resolve: resolve,
        list: function () { return Object.keys(tools) }
    }
    if (typeof CreatureChatEvents !== 'undefined') CreatureChatEvents.onScriptUnload(function () {
        if (global.restSurfaceToolBus === api) delete global.restSurfaceToolBus
        tools = Object.create(null)
    })
})()
