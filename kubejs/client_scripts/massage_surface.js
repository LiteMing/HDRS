// requires: itemdrag
// Markers and short-lived ripples are expressed in the same animated bone frame as the hit test.
;(function () {
    var Minecraft=Java.loadClass('net.minecraft.client.Minecraft')
    var Bones=Java.loadClass('com.shiroha.mmdskin.api.EntityBoneAttachmentApi')
    var Models=Java.loadClass('com.shiroha.mmdskin.entity.NearbyMmdEntities')
    var Vector=Java.loadClass('org.joml.Vector3d')
    var Matrix=Java.loadClass('org.joml.Matrix4d')
    var Projection=Java.loadClass('org.joml.Matrix4f')
    var Pixel=Java.loadClass('org.joml.Vector3f')
    var RenderType=Java.loadClass('net.minecraft.client.renderer.RenderType')
    var mc=Minecraft.getInstance(), fx={}, last={}, historyTick=-10, tracked='', activeZone='', ripples=[], labels=[], reported=false
    function array(p) { return [p.x(),p.y(),p.z()] }
    function vector(a) { return new Vector(a[0],a[1],a[2]) }
    function compact(a) { return a.map(function(x){return Math.round(x*10000)/10000}) }
    function move(frame,a) { return frame.transformPosition(vector(a)) }
    function clearMarkers(live) {
        Object.keys(fx).forEach(function(key) {
            if (!live[key]) { fx[key].remove(true); delete fx[key] }
        })
    }
    function clear() {
        clearMarkers({})
        last={}
        labels=[]
        reported=false
        historyTick=-10
        tracked=activeZone=''
        ripples=[]
    }
    function ring(event,bone,normal,ripple,age) {
        var n=vector(normal).normalize(), u=new Vector(0,1,0)
        if (Math.abs(n.y())>.85) u.set(1,0,0)
        u.cross(n).normalize()
        var v=new Vector(n).cross(u).normalize(), hit=vector(ripple.local).fma(.09,n)
        var tap=ripple.outcome==='ITEM_TAP', r=(tap ? .25 : .18)+age*(tap ? .105 : .074), width=.075*(1-age/14)
        var alpha=Math.round(205*(1-age/12)), camera=event.getCamera().getPosition()
        var matrix=event.getPoseStack().last().pose(), buffers=mc.renderBuffers().bufferSource()
        var type=RenderType.lightning(), out=buffers.getBuffer(type)
        function vertex(angle,radius) {
            var p=new Vector(hit).fma(Math.cos(angle)*radius,u).fma(Math.sin(angle)*radius,v)
            bone.transformPosition(p)
            out.vertex(matrix,p.x()-camera.x(),p.y()-camera.y(),p.z()-camera.z())
                .color(tap?255:120,tap?182:225,tap?96:255,alpha).endVertex()
        }
        for (var i=0;i<24;i++) {
            var a=i*Math.PI/12,b=(i+1)*Math.PI/12
            vertex(a,r); vertex(a,r+width); vertex(b,r+width); vertex(b,r)
        }
        buffers.endBatch(type)
    }
    function frame(e,drag,config,npc,hit,tick,guideAlpha) {
        labels=[]
        if (!drag || !npc || npc.isSleeping() || !config) { if (tracked) clear(); return }
        var model=String(Models.resolveModelName(npc,false))
        var skin=Object.prototype.hasOwnProperty.call(config.models,model) && config.models[model]
        if (!skin) { if (tracked) clear(); return }
        var zones=skin.regions
        var key=drag.id+'/'+npc.uuid+'/'+model
        if (tracked!==key) { clear(); tracked=key }
        var ball=!drag.released && drag.item===String(config.ball), fresh=drag.probeTick!==historyTick && drag.probeTick!=null
        var probe=drag.probe && drag.probe.position(), radius=drag.probe && Number(drag.probe.radius())
        var measured=fresh && probe && tick-drag.sampled<=1
        var material=hit && String(hit.materialName())
        var skinHit=skin.materials ? skin.materials.indexOf(material)>=0 : material===skin.material
        var surface=skinHit && hit && hit.entityId().equals(npc.uuid) && String(hit.modelId())===model && hit.worldPosition()
        var showGuides=ball && guideAlpha>0
        var projection=showGuides && mc.screen ? new Projection(e.getProjectionMatrix()).mul(e.getPoseStack().last().pose()) : null
        var next={}, best=Infinity, pick=null, live={}, camera=e.getCamera().getPosition()
        ripples=ripples.filter(function(r){return tick-r.start<12})
        Object.keys(zones).forEach(function(id) {
            var region=zones[id], bone=Bones.findWorldTransform(npc,model,region.bone).orElse(null)
            if (!bone) return
            var center=move(bone,region.offset), normal=bone.transformDirection(vector(region.normal)).normalize()
            var minFacing=typeof region.minFacing==='number' ? region.minFacing : -.08
            var facing=region.requireFacing===false ||
                normal.dot(new Vector(camera.x()-center.x(),camera.y()-center.y(),camera.z()-center.z()).normalize())>=minFacing
            if (showGuides && facing) {
                live[id]=true
                center.fma(.016,normal)
                var color=Number(region.color)
                if (region.color==null || !isFinite(color) || color<0 || color>0xffffff) color=0xa7deee
                if (global.restMassageMarker) fx[id]=global.restMassageMarker(fx[id],center,id,guideAlpha,color)
                if (projection) {
                    var clip=projection.transformProject(new Pixel(center.x()-camera.x(),center.y()-camera.y(),center.z()-camera.z()))
                    if (clip.isFinite() && Math.abs(clip.x())<1 && Math.abs(clip.y())<1 && Math.abs(clip.z())<1)
                        labels.push({x:(1+clip.x())*mc.screen.width/2,y:(1-clip.y())*mc.screen.height/2,
                            text:String(region.label),color:(guideAlpha<<24)|color})
                }
            }
            ripples.forEach(function(r) {
                if (r.zone===id && facing) ring(e,bone,region.normal,r,tick-r.start+Number(e.getPartialTick()))
            })
            if (!measured) return
            var inverse=new Matrix(bone).invert()
            var local=array(move(inverse,array(probe))), world=array(probe)
            next[id]={local:compact(local),world:compact(world)}
            if (!surface || (region.material && material!==region.material) || !facing || probe.distanceTo(surface)>radius+.039) return
            var location=array(move(inverse,array(surface))), score=0
            for (var j=0;j<3;j++) score+=Math.pow((location[j]-region.offset[j])/region.radii[j],2)
            if (score>1 || score>=best) return
            best=score
            pick={zone:id,hit:compact(location),local:next[id].local,world:next[id].world,radius:radius}
            var dt=drag.probeTick-historyTick
            if (last[id] && dt>0 && dt<=2) {
                pick.dt=dt; pick.before=last[id].local; pick.beforeWorld=last[id].world
            }
        })
        clearMarkers(live)
        if (!reported && ball && Object.keys(live).length) {
            reported=true
            console.log('[PMX Massage] model='+model+' active markers='+Object.keys(live).join(','))
        }
        if (fresh) {
            last=next
            historyTick=drag.probeTick
            activeZone=pick ? String(zones[pick.zone].label) : ''
        }
        return pick
    }
    if (global.restMassageSurface) global.restMassageSurface.clear()
    global.restMassageSurface={frame:frame,clear:clear,release:function(){clearMarkers({});last={};labels=[];activeZone=''},
        draw:function(gui){
            labels.forEach(function(p){gui.drawWordWrap(mc.font,Text.of(p.text),Math.floor(p.x)+4,Math.floor(p.y)-8,48,p.color)})
        },label:function(){return activeZone},
        pulse:function(m,tick){
            if (tracked!==m.id+'/'+m.target+'/'+m.model) return
            ripples.push({zone:m.zone,local:m.local,outcome:m.outcome,start:tick})
            if (ripples.length>3) ripples.shift()
        }}
})()
