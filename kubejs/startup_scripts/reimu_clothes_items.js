StartupEvents.registry('item', function (event) {
    var garments = {
        reimu_scarf: '灵梦的领巾',
        reimu_coat: '灵梦的外褂',
        reimu_obi: '灵梦的腰带',
        reimu_left_sleeve: '灵梦的左袖',
        reimu_right_sleeve: '灵梦的右袖',
        reimu_red_skirt: '灵梦的红外裙',
        reimu_white_skirt: '灵梦的白内裙',
        reimu_shoes: '灵梦的木屐'
    }
    Object.keys(garments).forEach(function (id) {
        event.create(id).displayName(garments[id]).maxStackSize(1).texture('kubejs:item/' + id)
    })
})
