// Full real-clock walks using the production page, inputs and actions. No edits to
// coordinates, inventory, weather, clock, damage, collision or progress.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {GATES} from '../../public/shared/progress.js';
import {launch, open, start, validate} from './browser.mjs';
const mode=process.env.MODE||'trek', dual=!!process.env.DUAL;
const dir=process.env.OUT||'docs/tests/v14/'+(dual?'pair-':'walk-')+mode;
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
const width=Number(process.env.WIDTH||1100),height=Number(process.env.HEIGHT||700);
const wallStart=Date.now();
const clients=[];
let firstReporter=null, watchedAt=0;
async function connect(name,alt) {
  const page=await open(browser,{width,height,quality:process.env.QUALITY||'1'});
  page.on('dialog',d=>d.accept());
  await start(page,{mode,name,online:dual,wait:800,preset:process.env.PACK||null});
  await install(page,alt);
  return {name,page,alt,lastGate:-1,lastPrint:0,held:false,events:[],done:false};
}
async function install(page,alt,saved=null) {
  await page.evaluate(async ({alt,saved,mode})=>{
    const {project,distance,canFinish,goal}=await import('/shared/progress.js');
    const {byId,routePointByDist,branches}=await import('/shared/mountain.js');
    const {evaluateCamp}=await import('/shared/camp.js');
    const {withinReach}=await import('/shared/sites.js');
    const turn=(angle)=>{
      let delta=angle-game.state.yaw;
      delta=Math.atan2(Math.sin(delta),Math.cos(delta));
      if(Math.abs(delta)<.002)return;
      const cv=game.renderer.domElement;
      for(const [type,x] of [['pointerdown',450],['pointermove',450-Math.max(-.7,Math.min(.7,delta))/.0045],['pointerup',450]])
        cv.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:320,buttons:type==='pointerup'?0:1,pointerId:251,bubbles:true,pointerType:'mouse'}));
    };
    const errors=saved?.errors||[];
    game.net.on('result',r=>{if(!r.ok)errors.push(r.reason)});
    const log=saved?.actions||[];
    const doAction=(k,extra={})=>{log.push([Math.floor(game.run.simSec),k]); game.action(k,extra)};
    let lastS=0,lastProgress=0,waitForTent=-99,packed=-99;
    const {worldYToAlt}=await import('/shared/mountain.js');
    let followTrail=false;
    function routeAim(pos,progress) {
      const pr=project(pos),s=pr.s;
      const branch=alt && branches.find(b=>s>=b.start-1 && s<b.end-1);
      const lead=pr.dist>1.6 ? 1 : 3;
      return routePointByDist(Math.min(s+lead,goal(progress).s),branch?.line);
    }
    function guideFrame() {
      if(followTrail && game.run && !game.run.outcome){
        const pos=game.state.pos,target=routeAim(pos,game.run.progress);
        turn(Math.atan2(target.x-pos.x,target.z-pos.z));
      }
      requestAnimationFrame(guideFrame);
    }
    requestAnimationFrame(guideFrame);
    window.hike=()=>{
      followTrail=false;
      const {state,run,localActor:a}=game;
      const pos=state.pos,n=run.needs,t=project(pos),s=t.s,dt=run.simSec,d=run.derived;
      const stage=run.progress.stage;
      const status={seed:run.room.seed,sim:+dt.toFixed(1),km:+(s*.008).toFixed(2),distance:+(run.stats.distanceUnits*.008).toFixed(2),stage,
        next:goal(run.progress).id,passed:run.progress.passed.length,temp:+n.temp.toFixed(1),energy:Math.round(n.energy),water:d.waterServings,food:d.food,
        wx:state.weatherPhase,team:!!run.team,task:run.task?.kind||'',position:[+pos.x.toFixed(1),+pos.z.toFixed(1)],off:+t.dist.toFixed(1),
        falls:run.stats.falls,downs:run.stats.downs,reason:run.result?.reason,outcome:run.outcome,teamStatus:run.result?.teamStatus,
        err:errors.slice(-2),log:log.length};
      if (run.outcome) return status;
      if (state.disconnected || run.evac) {lastProgress=dt;return status}
      if (run.task) {
        lastProgress=dt;
        if(run.task.kind==='sleep'&&n.hydration<14&&d.waterServings)doAction('wake');
        return status;
      }
      if (run.down) {lastProgress=dt;return {...status,down:true};}
      if (run.pit) {lastProgress=dt;if(n.stamina>=14)doAction('struggle');return status;}
      if(canFinish(run.progress,pos) && !a.sliding && !a.fallLeft && !run.tentId) return {...status,station:true};
      if(run.day.isNight!==!!run.lampOn && d.lamp)doAction('toggleLamp',{on:run.day.isNight});
      if(n.hydration<58 && d.waterServings>0) {doAction('drink');return status;}
      if(!run.tentId && n.satiety<50 && d.food>0) {doAction('eat');return status;}
      let approach=null;
      if(!run.tentId){
        const supply=run.campSupplies.find(c=>c.remaining>0 && distance(c,pos)<12 && run.massG<24600);
        if(supply && withinReach(pos,supply)){doAction('claimSupply',{campIndex:supply.campIndex});return status;}
        approach=supply;
        if(d.bottles*2>d.waterServings && run.massG<=24500) {
          const w=run.waterSources.find(w=>!w.dry&&w.remainingHalf>0&&distance(w,pos)<12 &&
            (w.kind!=='snow' || d.stove&&d.fuelUnits>0&&d.bottles*2-d.waterServings>=2&&w.remainingHalf>=2&&run.massG<=24000));
          if(w && withinReach(pos,w)){doAction('fillWater',{sourceId:w.id});return status;}
          approach??=w;
        }
      }
      const storm=state.weatherPhase!=='sunny',dark=run.day.isNight,hot=run.warmUntilSim>dt;
      if (run.tentId && game.room) {
        lastProgress=dt;
        const exposed=evaluateCamp(game.player,game.room).label==='暴露山脊',t=run.tent;
        if(t.durability<45&&d.repairs) {doAction('repair',{uid:t.uid});return status}
        if(!hot&&d.stove&&d.fuelUnits&&d.food&&(n.satiety<66||n.temp<35.8&&(storm||dark))) {
          doAction('cook',{stoveOwnerId:state.id});return status;
        }
        if(n.satiety<54&&d.food) {doAction('eat');return status}
        if(d.stove&&d.fuelUnits>1&&d.waterServings<=2&&d.bottles*2>=d.waterServings+2&&run.massG<=24000&&game.room.hasSnow(game.player)){
          doAction('melt',{stoveOwnerId:state.id});return status;
        }
        if(d.stove&&d.fuelUnits>1&&n.wet>.50){doAction('dry',{stoveOwnerId:state.id});return status}
        const inj=run.injuries.find(i=>!i.treated);
        if(inj&&d.kits){doAction('treat',{targetId:state.id,injuryId:inj.id});return status}
        const needRest=n.energy<42||storm&&!exposed&&n.energy<80||dark&&n.energy<63;
        if(needRest&&n.hydration>16&&n.satiety>15&&(!storm||!exposed||t.durability>38)) {
          doAction('sleep',{hours:n.energy<28&&!exposed?2:1});return status;
        }
        if(!exposed&&storm&&n.satiety>15&&n.hydration>15&&t.durability>27)return status;
        if((n.temp<36.2||dt-waitForTent<16&&n.temp<36.9)&&t.durability>25&&dt-waitForTent<135)return status;
        doAction('packTent');packed=dt;
        return status;
      }
      if(mode!=='roam' && game.room){
        if(!d.tentId&&d.repairs) {
          const broken=run.inventory.find(i=>['tent','alpineTent'].includes(i.id)&&!i.deployed&&i.durability<1);
          if(broken){doAction('repair',{uid:broken.uid});return status}
        }
        const rest=n.energy<30||dark&&n.energy<55;
        if((rest || n.temp<35.3 || storm&&worldYToAlt(pos.y)>2890) && d.tentId && !a.sliding && !a.fallLeft){
          // The room can be a movement packet behind the camera. Inspect
          // the same patch of slope that buildTent will submit, as in the UI.
          const ev=evaluateCamp(game.player,game.room,pos);
          const stop=ev.status==='ok'?dt-packed>55||n.temp<34.8:n.temp<34.6||n.energy<21||rest&&dt-packed>210;
          if(ev.status!=='blocked' && stop) {
            waitForTent=dt;
            doAction('buildTent',{x:pos.x,z:pos.z,confirm:true});return status;
          }
        }
      }
      if(Math.abs(lastS-s)>1.5) {lastS=s;lastProgress=dt;}
      const delay=dt-lastProgress;
      if(delay>15)return {...status,blocked:true};
      const route=alt && branches.find(b=>s>=b.start-1 && s<b.end-1);
      const aim=approach || routeAim(pos,run.progress);
      followTrail=!approach;
      const avoid=approach && delay>2?Math.sin(delay*1.4)*.4:0;
      const bearing=Math.atan2(aim.x-pos.x,aim.z-pos.z)+avoid;
      const angle=Math.atan2(Math.sin(bearing-state.yaw),Math.cos(bearing-state.yaw));
      turn(bearing);
      if(approach && Math.abs(angle)>.35)return status;
      if(approach && distance(approach,pos)<6)return {...status,nudge:true};
      const brake=mode!=='roam' && (a.danger>.18||a.sliding||state.weatherPhase==='storm'||(s>byId.divide.s && s<byId.shelter.s && !route)||(run.hazardEffects?.imbalanceMul||1)>1.1);
      return {...status,move:true,toggle:brake!==!!state.steady};
    };
    window.details=()=>({progress:game.run.progress,stats:game.run.stats,outcome:game.run.outcome,seconds:game.run.activitySec,
      teamStatus:game.run.result?.teamStatus,errors,actions:log,seed:game.run.room.seed,mode:game.run.mode});
  },{alt,saved,mode});
}
async function update(c) {
  const {page,name}=c;
  const status=await page.evaluate(()=>window.hike());
  c.status=status;
  if(process.env.RELOAD && !dual && !c.resumed && status.stage==='descent' && !status.task) {
    if(c.held)await page.keyboard.up('w');
    c.held=false;
    const before=await page.evaluate(()=>window.details());
    await page.reload();
    await page.waitForFunction(()=>window.game);
    await page.selectOption('#mode',mode);
    await page.click('#continueBtn',{timeout:5000});
    await page.waitForFunction(()=>game.run?.stage==='active');
    await install(page,c.alt,before);
    const after=await page.evaluate(()=>window.details());
    assert.equal(before.seed,after.seed);
    assert.deepEqual(after.progress.milestones,before.progress.milestones);
    assert.ok(Math.abs(before.seconds-after.seconds)<2);
    c.resumed=true;
    await page.screenshot({path:dir+'/resumed.jpg',quality:86});
    console.log('LAKE RELOAD PASS',before.seconds,after.seconds);
    return;
  }
  if(status.nudge) {
    if(c.held)await page.keyboard.up('w');
    c.held=false;
    await page.keyboard.down('w');await page.waitForTimeout(mode==='roam'?42:110);await page.keyboard.up('w');
  }
  if(status.toggle)await page.keyboard.press('v');
  if(!status.move&&c.held) {await page.keyboard.up('w');c.held=false;}
  if(status.move) {
    if(!c.held||Date.now()-c.lastKey>1800) {
      if(c.held) await page.keyboard.up('w');
      await page.keyboard.down('w');c.held=true;c.lastKey=Date.now();
    }
  }
  if(status.passed!==c.lastGate || status.sim-c.lastPrint>=60 || status.outcome && !c.done || status.blocked) {
    console.log(name,JSON.stringify(status));
    c.events.push(status);
    fs.writeFileSync(dir+'/'+name+'.json',JSON.stringify(c.events,null,2));
    if(status.passed!==c.lastGate && [0,2,4,7,10,11,13,14,15,16].includes(status.passed))
      await page.screenshot({path:dir+'/'+name+'-'+status.passed+'.jpg',quality:86});
    c.lastGate=status.passed;c.lastPrint=status.sim;
  }
  if(status.blocked) {
    await page.screenshot({path:dir+'/'+name+'-blocked.jpg'});
    throw Error(name+' No route progress '+JSON.stringify(status));
  }
  if(status.station && !c.finishAt) {
    firstReporter??=c;
    c.finishAt=Date.now()+2400;
  }
  if(dual && status.station && c!==firstReporter && (!watchedAt || Date.now()-watchedAt<9000)) {
    assert.ok(!firstReporter.submitted||Date.now()-firstReporter.submitted<24000);
    return;
  }
  if(dual && c===firstReporter && status.outcome==='home' && !watchedAt) {
    assert.match(await page.locator('#finishTeamStatus').innerText(),/待定/);
    await page.click('#spectateBtn',{timeout:4000});
    await page.waitForFunction(()=>game.state.spectating,null,{timeout:2500});
    await page.waitForTimeout(650);
    assert.ok(await page.locator('#returnToReport').isVisible());
    await page.screenshot({path:dir+'/watch.jpg',quality:86});
    watchedAt=Date.now();
    console.log('WATCH',name,'pending team status');
  }
  if(status.station && Date.now()>=c.finishAt && !c.submitted) {
    assert.ok(await page.locator('#stationPrompt').isVisible());
    if(c.alt && dual)await page.click('#reportHome');
    else await page.keyboard.press('f');
    c.submitted=Date.now();
  }
  if(status.station && Date.now()-c.submitted>4000)throw Error('未收到出山回执');
  c.done=!!status.outcome;
  validate();
}
try{
 clients.push(await connect('云杉',!!process.env.ALT));
 if(dual){
  clients.push(await connect('山风',!process.env.ALT));
  const [a,b]=clients.map(c=>c.page);
  await a.waitForFunction(()=>Array.from(game.remotes.values()).some(r=>r.t?.runId));
  await a.evaluate(()=>{const t=[...game.remotes.values()].find(r=>r.t?.runId).t; game.action('team',{targetId:t.id,targetRun:t.runId});});
  await b.waitForFunction(()=>game.run.invite);
  await b.evaluate(()=>game.action('accept',{inviteId:game.run.invite.id}));
  await a.waitForFunction(()=>!!game.run.team);
 }
 do{
   await Promise.all(clients.map(update));
   await new Promise(r=>setTimeout(r,mode==='roam'?115:220));
   if(Date.now()-wallStart>7900000)throw Error('journey watchdog');
 }while(!clients.every(c=>c.done));
 await clients[0].page.waitForTimeout(1500);
 for(const c of clients){
   const details=await c.page.evaluate(()=>window.details());
   if(process.env.RELOAD&&!dual){assert.ok(c.resumed);details.resumedAtLake=c.resumed;}
   details.wallSeconds=Math.round((Date.now()-wallStart)/1000);
   fs.writeFileSync(dir+'/'+c.name+'-result.json',JSON.stringify(details,null,2));
   await c.page.screenshot({path:dir+'/'+c.name+'-result.jpg',quality:90});
   assert.equal(details.outcome,'home');
   assert.deepEqual(details.progress.passed,GATES);
   assert.ok(details.stats.distanceUnits>8200);
   assert.equal(details.progress.visited.length,34);
   assert.deepEqual(details.progress.alternatives,c.alt?{wind:true,slope:true}:{});
   assert.deepEqual(details.errors,[]);
   if(dual){
     assert.equal(details.teamStatus,'全员穿越');
     assert.ok(watchedAt && Date.now()-watchedAt>=9000);
     assert.equal(await c.page.evaluate(()=>game.state.spectating),false);
     assert.ok(await c.page.locator('#finishOverlay').isVisible());
     assert.match(await c.page.locator('#finishTeamStatus').innerText(),/全员穿越/);
     assert.equal(await c.page.locator('#finishRatingLabel').innerText(),'全员穿越');
   }
 }
 validate();console.log('WALK PASS',mode,dual?'pair':'solo');
} finally{await browser.close()}
