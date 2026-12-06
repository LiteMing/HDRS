const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
function source(file){return fs.readFileSync(path.join(__dirname,'../server_scripts',file),'utf8').replace(/\r\n/g,'\n')}
function section(s,start,end){const i=s.indexOf(start),j=s.indexOf(end,i+start.length);assert.ok(i>=0&&j>i,start);return s.slice(i,j)}
test('E waiting and damage protection use the formal level of the player',()=>{
    const s=source('cchat/actions/creaturechat_tea_action.js')
    let wait,protect=0,waiting=0,level=0
    const player={uuid:'a',type:'minecraft:player'},npc={uuid:'reimu',isRemoved:()=>false,distanceToSqr:()=>1}
    const ctx={KubeJSEventHelper:{registerCustomInteraction:(id,label,run)=>wait=run},
        getEntityByUuid:()=>npc,isCreatureChatNpc:()=>true,getFriendshipLevelSafe:()=>level,
        setManualWait:()=>waiting++,console:{info(){},warn(){},error:e=>{throw Error(e)}}}
    vm.runInNewContext(section(s,'    KubeJSEventHelper.registerCustomInteraction(','    /**\n     * 1b.'),ctx)
    const libs={ActiveChatEntityIndex:{getUrgeTrackedEntities:()=>[npc]},ProtectionTargetPolicy:{canProtectAgainst:()=>true},
        CreatureChatBehaviorService:{executeBehavior:()=>protect++},ChatDataManager:{getServerInstance:()=>({getOrCreateChatData:()=>({})})},
        LlmBillingPlan:{scriptSystem:()=>({})}}
    let hurt
    Object.assign(ctx,{EntityEvents:{hurt:f=>hurt=f},Java:{loadClass:n=>libs[n.split('.').pop()]},
        getServer:()=>({getAllLevels:()=>[{}]}),beginReimuProtection:()=>({success:true}),isEntityRiding:()=>false,clearManualWait(){}})
    vm.runInNewContext(section(s,'    EntityEvents.hurt(', "    if (typeof global !== 'undefined')"),ctx)
    const rows=[]
    for(level of [0,1,2,3]){
        const before=[waiting,protect]
        wait(JSON.stringify({npcId:'reimu',playerId:'a'}));hurt({entity:player,source:{actual:{}}})
        rows.push([level,waiting-before[0],protect-before[1]])
    }
    assert.deepEqual(rows,[[0,0,0],[1,1,0],[2,1,1],[3,1,1]])
    console.log('E wait/protect',JSON.stringify(rows))
})
test('E adventure and training validate current friendship and shared spirit at execution',()=>{
    const adventure=source('cchat/roles/reimu/cchat_reimu_adventure_engine.js')
    const training=source('training/creaturechat_reimu_training.js')
    let level=0,spirit=0,entered=0,scheduled=0,debited=0,run
    const player={getUuid:()=>'a',getName:()=>({getString:()=>'A'}),sendSystemMessage(){},persistentData:{putString(){}}}
    const npc={getUuid:()=>'n'}
    const server={scheduleInTicks:()=>scheduled++}
    const ctx={getServer:()=>server,getEntityByUuid:()=>npc,findOnlinePlayer:()=>player,
        getFriendshipLevelSafe:()=>level,getSpirit:()=>spirit,getReimuSpirit:()=>spirit,
        consumeReimuSpirit:(npc,n)=>{debited+=n;return {success:true}},ensureState:()=>({}),
        enterAdventure:()=>{entered++;return {success:true}},broadcastMessage(){},sendStanceActionBar(){},
        Component:{literal:s=>s},saySpeech(){},triggerTrainingPerception(){},
        KubeJSEventHelper:{registerCustomInteraction:(id,label,fn)=>run=fn}}
    vm.runInNewContext(adventure.match(/var MIN_ADVENTURE_SPIRIT = \d+;/)[0]
        +section(adventure,'    function adventureEligibility(','    function playerList(')
        +section(adventure,"        KubeJSEventHelper.registerCustomInteraction(","        KubeJSEventHelper.registerCustomInteraction("),ctx)
    vm.runInNewContext(section(training,'    var STAGE_CONFIGS','    const Component')
        +training.match(/const TRAINING_SPIRIT_COST = \d+;/)[0]
        +section(training,'    function launchTrainingStage(','    function finishTrainingSession('),ctx)
    const rows=[]
    for(const row of [[1,15],[2,14],[2,15],[1,29],[1,30],[2,30],[3,30]]){
        ;[level,spirit]=row
        const before=entered
        run('{"npcId":"n","playerId":"a"}')
        const stages=[]
        for(let n=1;n<=3;n++){
            const prev=scheduled,cost=debited
            ctx.launchTrainingStage(npc,player,'reimu_training_'+n)
            stages.push(scheduled>prev)
            assert.equal(debited-cost,scheduled>prev?30:0)
        }
        assert.equal(entered>before,level>=2&&spirit>=15)
        assert.deepEqual(stages,[1,2,3].map(n=>level>=n&&spirit>=30))
        rows.push([level,spirit,entered>before,stages])
    }
    console.log('E adventure/training',JSON.stringify(rows))
})
