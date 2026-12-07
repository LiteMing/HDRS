StartupEvents.registry('item', function (event) {
    function piece(from, to, texture) {
        var faces = {}
        ;['up', 'down', 'north', 'south', 'west', 'east'].forEach(function (face) {
            faces[face] = {texture: '#' + texture}
        })
        return {from: from, to: to, faces: faces}
    }
    event.create('sewing_needle').displayName('裁缝针线').maxStackSize(1)
        .modelJson({parent: 'minecraft:block/block',
            textures: {steel: 'minecraft:block/iron_block', spool: 'minecraft:block/white_wool',
                thread: 'minecraft:block/red_wool', particle: 'minecraft:block/white_wool'},
            elements: [
                piece([7.875, 1, 7.875], [8.125, 3, 8.125], 'steel'),
                piece([7.7, 3, 7.7], [8.3, 13, 8.3], 'steel'),
                piece([5, 10, 5], [11, 11, 11], 'spool'),
                piece([5.75, 11, 5.75], [10.25, 14, 10.25], 'thread'),
                piece([5, 14, 5], [11, 15, 11], 'spool')
            ],
            display: {gui: {rotation: [20, 35, -22], scale: [1.12, 1.12, 1.12]}}})
})
