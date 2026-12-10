// PMX samples come from the rendered mesh. The feeding session checks the held stack,
// actual target, reach and block occlusion before this classifier sees a sample.
;(function () {
    var json = String(JsonIO.readString('kubejs/config/massage_regions.json'))
    var config = JSON.parse(json)
    // Models whose data lives in their own folder (rest.model_data.json, see startup_scripts/model_sidecars.js).
    if (global.restModelSidecars && global.restModelSidecars.models().length) {
        config = global.restModelSidecars.merge('massage_regions.json', config)
        json = JSON.stringify(config)
    }
    if (!config.models || !config.ball) throw Error('Invalid massage_regions.json')
    var Models = Java.loadClass('com.shiroha.mmdskin.api.ModelStateApi')
    function vector(a,limit) {
        return Array.isArray(a) && a.length === 3 && a.every(function(n) {
            return typeof n === 'number' && isFinite(n) && Math.abs(n) <= limit
        })
    }
    function minus(a,b) { return [a[0]-b[0],a[1]-b[1],a[2]-b[2]] }
    function dot(a,b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2] }
    function norm(a) { return Math.sqrt(dot(a,a)) }
    function regionDistance(p,r) {
        var v=minus(p,r.offset)
        var scaled=v.map(function(x,i){return x/r.radii[i]})
        return dot(scaled,scaled)
    }
    function classify(drag,m,now,regions) {
        var s=m.massage, path=drag.path
        if (!s || !Object.prototype.hasOwnProperty.call(regions,s.zone)) { path.motion=null; return null }
        var r=regions[s.zone], prev=path.motion
        if ((r.material && m.materialName!==r.material) ||
                !vector(s.hit,100) || !vector(s.local,100) || !vector(s.world,3e7) || !vector(m.world,3e7)
                || !(typeof s.radius === 'number' && s.radius>0 && s.radius<=1) || regionDistance(s.hit,r)>1
                || norm(minus(s.world,m.world))>s.radius+.04) { path.motion=null; return null }
        if (prev && prev.tick===now) return null
        var continuous=prev && prev.model===m.model && prev.material===m.materialName && prev.zone===s.zone && now-prev.tick<=2
        var state=continuous ? prev : {model:m.model,material:m.materialName,zone:s.zone,begin:now,travel:0,settled:false}
        path.motion=state
        var before=continuous ? state.local : s.before, beforeWorld=continuous ? state.world : s.beforeWorld
        var dt=continuous ? now-state.tick : s.dt
        state.local=s.local
        state.world=s.world
        state.tick=now
        if (!vector(before,100) || !vector(beforeWorld,3e7) || !(dt===1 || dt===2)) return null
        var step=minus(s.local,before), speed=norm(step)/dt, worldSpeed=norm(minus(s.world,beforeWorld))/dt
        if (worldSpeed<.0015 || worldSpeed>.65 || speed>7) return null
        var normal=dot(step,r.normal), tangent=Math.sqrt(Math.max(0,dot(step,step)-normal*normal))
        var outcome
        // A quick inward press, or a strike across the rim from outside, counts once until separation.
        if (!state.settled && worldSpeed>=.035 && (-normal/dt>=.48 || (!continuous && regionDistance(before,r)>1.3 && speed>=.85))) {
            outcome='ITEM_TAP'
        } else if (drag.item===String(config.ball) && continuous && speed<.85) {
            state.travel+=tangent
            var travel=typeof r.rollTravel==='number' && isFinite(r.rollTravel) && r.rollTravel>0 ? r.rollTravel : .85
            if (now-state.begin>=4 && state.travel>=travel) outcome='MASSAGE_ROLL'
        }
        if (!outcome) return null
        if (state.settled && now-state.begin<8) return null
        if (!state.settled && drag.lastMassage!=null && now-drag.lastMassage<6) return null
        var continuation=state.settled
        state.settled=true
        state.begin=now
        state.travel=0
        if (!continuation) drag.lastMassage=now
        return {outcome:outcome,zone:s.zone,label:String(r.label),local:s.hit,continuation:continuation}
    }
    global.restMassage = {
        json:json, ball:config.ball,
        contact:function(player,npc,drag,m,now) {
            var skin=Object.prototype.hasOwnProperty.call(config.models,m.model) && config.models[m.model]
            if (!skin || typeof m.materialName!=='string' ||
                    !(skin.materials ? skin.materials.indexOf(m.materialName)>=0 : m.materialName===skin.material) ||
                    !m.massage) { drag.path.motion=null; return null }
            var binding=Models.getState(npc)
            if (!binding || String(binding.modelId())!==m.model) { drag.path.motion=null; return null }
            return classify(drag,m,now,skin.regions)
        }
    }
})()
