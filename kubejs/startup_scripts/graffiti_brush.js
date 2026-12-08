StartupEvents.registry('item', function (event) {
    function piece(from,to,texture) {
        var faces = {}
        ;['up','down','north','south','west','east'].forEach(function (face) { faces[face] = {texture:'#'+texture} })
        return {from:from,to:to,faces:faces}
    }
    event.create('graffiti_brush').displayName('涂鸦画笔').maxStackSize(1)
        .modelJson({parent:'minecraft:block/block',textures:{handle:'minecraft:block/spruce_planks',
            tip:'minecraft:block/red_wool',ferrule:'minecraft:block/iron_block',particle:'minecraft:block/red_wool'},
            elements:[piece([7.25,1,7.25],[8.75,12,8.75],'handle'),
                piece([6.5,11,6.5],[9.5,13,9.5],'ferrule'),piece([5.5,13,5.5],[10.5,16,10.5],'tip')],
            display:{gui:{rotation:[25,35,0],scale:[1.1,1.1,1.1]}}})
})
