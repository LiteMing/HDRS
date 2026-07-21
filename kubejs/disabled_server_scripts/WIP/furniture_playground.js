BlockEvents.rightClicked(event=>{

    if(event.block.id=='immersive_furniture:furniture_entity'){    
    event.server.tell(`${event.block.entity.serializeNBT().getString(`FurnitureHash`)=='3419aac207acf448c516c769490961f0c3afd2cca491535a01d4245c42006ce7'}`)
        if (event.level.isClientSide()) return
let blockState = Block.getBlock("minecraft:chest").defaultBlockState()

event.player.openMenu(blockState.getMenuProvider(event.level,event.block.pos.offset(0,1,0)))
event.cancel()

    }
})
BlockEvents.rightClicked('minecraft:cauldron',event=>{      
    if (event.level.isClientSide()) return
let blockState = Block.getBlock("minecraft:enchanting_table").defaultBlockState()
event.player.openMenu(blockState.getMenuProvider(event.level,event.block.pos.offset(1,0,-1)))
})
