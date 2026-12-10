StartupEvents.registry('item', function (event) {
    function piece(from, to, texture) {
        var faces = {}
        ;['up','down','north','south','west','east'].forEach(function (face) {
            faces[face] = {texture: '#' + texture}
        })
        return {from: from, to: to, faces: faces}
    }
    // A roll worn by the length it lays (battle_damage.json wounds.bandage), not one bandage per wound.
    var roll = (JsonIO.read('kubejs/config/battle_damage.json') || {}).wounds
    var durability = Math.max(1, Math.floor(Number(roll && roll.bandage && roll.bandage.durability) || 64))
    event.create('bandage').displayName('绷带').maxStackSize(1).maxDamage(durability)
        .modelJson({parent: 'minecraft:block/block',
            textures: {cloth: 'minecraft:block/white_wool', wrap: 'minecraft:block/light_gray_wool', particle: 'minecraft:block/white_wool'},
            elements: [
                piece([5,6,7], [11,10,9], 'cloth'),
                piece([7,4,5], [9,12,11], 'wrap'),
                piece([7,7,4], [9,9,12], 'cloth')
            ],
            display: {gui: {rotation: [25,35,0], scale: [1.05,1.05,1.05]}}})
    event.create('cleaning_brush').displayName('表面刷').maxStackSize(1).maxDamage(96)
        .modelJson({parent: 'minecraft:block/block',
            textures: {handle: 'minecraft:block/spruce_planks', bristles: 'minecraft:block/yellow_wool', band: 'minecraft:block/light_blue_wool', particle: 'minecraft:block/yellow_wool'},
            elements: [
                piece([7.5,5,7.5], [8.5,14,8.5], 'handle'),
                piece([5,1,5], [11,5,11], 'bristles'),
                piece([5,1,5], [11,2,11], 'band')
            ],
            display: {gui: {rotation: [25,35,0], scale: [1.1,1.1,1.1]}}})
})
