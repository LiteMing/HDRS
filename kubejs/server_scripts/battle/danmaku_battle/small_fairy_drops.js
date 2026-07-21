const STG_SMALL_FAIRY_TYPE = 'youkaishomecoming:small_fairy';

const STG_SMALL_FAIRY_RESOURCE_DROPS = [
    { item: 'arcadiandream:star_item', min: 3, max: 6 },
    { item: 'arcadiandream:power_item', min: 1, max: 2 },
    { item: 'arcadiandream:point_item', min: 1, max: 2 }
];

function stgRandomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function stgSummonResourceItem(level, itemId, count, x, y, z) {
    if (count <= 0) return;

    var dropX = x + (Math.random() - 0.5) * 0.6;
    var dropY = y + 0.35;
    var dropZ = z + (Math.random() - 0.5) * 0.6;
    Utils.server.runCommandSilent(
        `execute in ${level.dimension} run summon item ${dropX} ${dropY} ${dropZ} {Item:{id:"${itemId}",Count:${count}b},PickupDelay:0s}`
    );
}

EntityEvents.death(event => {
    var stgDeadEntity = event.entity;
    if (stgDeadEntity.type !== STG_SMALL_FAIRY_TYPE) return;

    for (var stgDropIndex = 0; stgDropIndex < STG_SMALL_FAIRY_RESOURCE_DROPS.length; stgDropIndex++) {
        var stgDrop = STG_SMALL_FAIRY_RESOURCE_DROPS[stgDropIndex];
        stgSummonResourceItem(
            stgDeadEntity.level,
            stgDrop.item,
            stgRandomInt(stgDrop.min, stgDrop.max),
            stgDeadEntity.x,
            stgDeadEntity.y,
            stgDeadEntity.z
        );
    }
});
