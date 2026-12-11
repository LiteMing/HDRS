StartupEvents.registry('item', function (event) {
    function piece(from, to, texture, rotation) {
        var faces = {}
        ;['up','down','north','south','west','east'].forEach(function (face) {
            faces[face] = {texture: '#' + texture}
        })
        var element = {from: from, to: to, faces: faces}
        if (rotation) element.rotation = rotation
        return element
    }
    // A roll worn by the length it lays (battle_damage.json wounds.bandage), not one bandage per wound.
    var wounds = (JsonIO.read('kubejs/config/battle_damage.json') || {}).wounds
    var durability = Math.max(1, Math.floor(Number(wounds && wounds.bandage && wounds.bandage.durability) || 64))
    event.create('bandage').displayName('绷带').maxStackSize(1).maxDamage(durability)
        .modelJson({parent: 'minecraft:block/block',
            textures: {cloth: 'minecraft:block/white_wool', wrap: 'minecraft:block/light_gray_wool', particle: 'minecraft:block/white_wool'},
            elements: [
                piece([5,6,7], [11,10,9], 'cloth'),
                piece([7,4,5], [9,12,11], 'wrap'),
                piece([7,7,4], [9,9,12], 'cloth')
            ],
            display: {gui: {rotation: [25,35,0], scale: [1.05,1.05,1.05]}}})
    // A flat scrubbing brush: a wide, thin wooden back with a bristle pad under it, and a handle leaning off one end
    // (kubejs/assets/kubejs/itemdrag/work_ends/cleaning_brush.json: the pad's centre touches, the handle's end is held).
    event.create('cleaning_brush').displayName('表面刷').maxStackSize(1).maxDamage(96)
        .modelJson({parent: 'minecraft:block/block',
            textures: {handle: 'minecraft:block/spruce_planks', back: 'minecraft:block/stripped_spruce_log', bristles: 'minecraft:block/yellow_wool',
                band: 'minecraft:block/light_blue_wool', particle: 'minecraft:block/yellow_wool'},
            elements: [
                piece([3,1,6], [13,3,10], 'back'),
                piece([3.5,0,6.5], [12.5,1,9.5], 'bristles'),
                piece([3,2.4,5.9], [13,2.9,10.1], 'band'),
                piece([7.25,3,7.25], [8.75,15,8.75], 'handle', {origin: [8,3,8], axis: 'z', angle: 22.5})
            ],
            display: {gui: {rotation: [25,35,0], scale: [1.05,1.05,1.05]}}})
    // Ointment jar: worn by rubbing (battle_damage.json wounds.salve.durability), touches with its open mouth.
    var salveDurability = Math.max(1, Math.floor(Number(wounds && wounds.salve && wounds.salve.durability) || 48))
    event.create('ointment').displayName('药膏').maxStackSize(1).maxDamage(salveDurability)
        .modelJson({parent: 'minecraft:block/block',
            textures: {jar: 'minecraft:block/white_terracotta', label: 'minecraft:block/lime_terracotta', lid: 'minecraft:block/oak_planks',
                salve: 'minecraft:block/honeycomb_block', particle: 'minecraft:block/white_terracotta'},
            elements: [
                piece([5,0,5], [11,6,11], 'jar'),
                piece([4.9,2,4.9], [11.1,4,11.1], 'label'),
                piece([5.5,6,5.5], [10.5,6.5,10.5], 'salve'),
                // The lid pushed aside, ajar, so the salve shows at the mouth.
                piece([7.5,6.4,4.6], [14.3,7.9,11.4], 'lid', {origin: [11,7,8], axis: 'z', angle: -22.5})
            ],
            display: {gui: {rotation: [25,35,0], scale: [1.2,1.2,1.2]}, ground: {scale: [0.6,0.6,0.6]}}})
})
