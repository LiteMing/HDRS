 // =============================================================================
 // AD 妖精生成补齐（Forge 端）
 // 上游 AD 的 ModEntitySpawn 使用 Fabric BiomeModifications，Forge 环境不生效，
 // 这里通过 Forge BiomeLoadingEvent 给大多数原版生物群系添加妖精生成。
 // 需要重启游戏生效（startup_scripts）。
 // =============================================================================

 var AD_FAIRY_WEIGHT = 80;
 var AD_SUNFLOWER_FAIRY_WEIGHT = 20;
 var AD_ICE_FAIRY_WEIGHT = 20;
 var AD_EXCLUDED_CATEGORIES = ['OCEAN', 'NETHER', 'THE_END'];

 var ADModEntities = null;
 try {
   ADModEntities = Java.loadClass('net.reimaden.arcadiandream.entity.ModEntities');
 } catch (e) {
   console.log(`[AD-Spawn] ModEntities not available: ${e}`);
 }

 if (ADModEntities) {
   var ADMobSpawnSettings = Java.loadClass('net.minecraft.world.level.biome.MobSpawnSettings');
   var ADMobCategory = Java.loadClass('net.minecraft.world.entity.MobCategory');

   // 注意：Forge 1.20.1 (47.x) 已移除 BiomeLoadingEvent，
   // 用 LevelEvent$PotentialSpawns（运行时刷怪候选）注入妖精生成
   ForgeEvents.onEvent('net.minecraftforge.event.level.LevelEvent$PotentialSpawns', event => {
     // 只处理怪物组刷怪候选
     let category = null;
     try { category = event.getMobCategory(); } catch (e) {}
     if (category == null || category !== ADMobCategory.MONSTER) return;

     // 排除海洋/下界/末地
     try {
       const pos = event.getPos();
       const biome = event.getLevel().getBiome(pos).value();
       const catName = `${biome.getBiomeCategory()}`;
       if (catName === 'OCEAN' || catName === 'NETHER' || catName === 'THE_END') return;
     } catch (e) {}

     try {
       const list = event.getList();
       list.add(new ADMobSpawnSettings.SpawnerData(ADModEntities.FAIRY, AD_FAIRY_WEIGHT, 1, 3));
       list.add(new ADMobSpawnSettings.SpawnerData(ADModEntities.SUNFLOWER_FAIRY, AD_SUNFLOWER_FAIRY_WEIGHT, 1, 1));
       list.add(new ADMobSpawnSettings.SpawnerData(ADModEntities.ICE_FAIRY, AD_ICE_FAIRY_WEIGHT, 1, 2));
     } catch (e) {
       console.log(`[AD-Spawn] add spawn error: ${e}`);
     }
   });

   console.log('[AD-Spawn] fairy spawn injector loaded (PotentialSpawns)');
 } else {
   console.log('[AD-Spawn] skipped: AD ModEntities not found');
 }
