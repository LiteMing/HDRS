// Only exterior faces contribute to the wool shell and the fitted drag collider.
StartupEvents.registry('item', function (event) {
    var faces = {west:[-2,0,0],east:[2,0,0],down:[0,-2,0],up:[0,2,0],north:[0,0,-2],south:[0,0,2]}
    function inside(x,y,z) { return x*x+y*y+z*z <= 38 }
    var elements = []
    for (var x=-5;x<=5;x+=2) for (var y=-5;y<=5;y+=2) for (var z=-5;z<=5;z+=2) {
        if (!inside(x,y,z)) continue
        var shell = {}
        Object.keys(faces).forEach(function (face) {
            var n = faces[face]
            if (!inside(x+n[0],y+n[1],z+n[2])) shell[face] = {texture:'#wool'}
        })
        if (Object.keys(shell).length) elements.push({from:[7+x,7+y,7+z],to:[9+x,9+y,9+z],faces:shell})
    }
    event.create('massage_ball').displayName('按摩球').maxStackSize(1)
        .modelJson({parent:'minecraft:block/block',textures:{wool:'minecraft:block/light_blue_wool',
            particle:'minecraft:block/light_blue_wool'},elements:elements,
            display:{gui:{rotation:[25,35,0],scale:[1.12,1.12,1.12]}}})
})
