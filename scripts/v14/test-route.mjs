// Unit/boundary fixtures only. Unlike walk.mjs, these set positions and
// statuses deliberately in order to test invalid sequences and edge cases.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import './input-step.mjs';
import {lakePoint,heightAt,terrainHeightAt,LAKE_WATER_Y,LAKE_CENTER,LAKE_SITES,lakeShoreDistance,initHeightField,sampleRouteProfile,sampleRouteCrossSection,measureCliffHeight,SUMMIT_FRAME} from '../../public/shared/height.js';
import {frameHistory} from '../../public/js/frame-history.js';
import {Room,brief,snapshot} from '../../public/shared/room.js';
import {PRESET_BY_ID,MODES,massTier} from '../../public/shared/catalog.js';
import {MAP_VERSION,WAYPOINTS,SCENIC_LANDMARKS,byId,byScenicId,branches,trails,ROUTE_KM,ROUTE_LENGTH,routePointByDist,ALT_SCALE,worldYToAlt} from '../../public/shared/mountain.js';
import {LINE} from '../../public/shared/traverse.js';
import {GATES,LEGACY_GATES_14,legacyStageOf14,camps,visit,stamp,goal,canFinish,formatStamp,project,distance} from '../../public/shared/progress.js';
import {AI_RANGE,walkingPoint} from '../../public/shared/encounters.js';
import {qtyOf} from '../../public/shared/inventory.js';
import {v13Day,v13Front,sampleV13} from '../../public/shared/weather.js';
import {terrainWind} from '../../public/shared/climate.js';
import {rockLane,lanePoint,nearHazard,inHazard,pitRadius} from '../../public/shared/hazard-shape.js';
import {applyHazards} from '../../public/shared/hazards.js';
import {crossingStep, canRush} from '../../public/shared/mobility.js';
import {footing, move, trekTerrainFactor} from '../../public/shared/movement.js';
import {heatRate, restrictions, stepNeeds} from '../../public/shared/needs.js';
import {trekTravelCost,tentForecast,terrainLabel,isLakeWater,evaluateCamp} from '../../public/shared/camp.js';
import {waterView,WATER_BY_ID,SUPPLY_REACH,ENV_TRACES} from '../../public/shared/sites.js';
import {SaveStore,wrapSave,parseSave,saveKey,backupKey,fnv1a} from '../../public/shared/saves.js';

const heightData=fs.readFileSync('public/shared/pass-v14.bin');
await initHeightField(heightData.buffer.slice(heightData.byteOffset,heightData.byteOffset+heightData.byteLength));

let completed=0;
function test(name,fn){
  fn();completed++;
  console.log('PASS',name);
}
function action(r,p,kind,args={},id=p.maxRequest+1){
  return r.action(p,{action:kind,runId:p.runId,requestId:id,...args},r.lastWall);
}
function ok(r,p,kind,args={},id){
  const packet=action(r,p,kind,args,id);
  assert.equal(packet.ok,true,kind+' '+packet.reason);
  return packet;
}
const newRoom=()=>new Room('trek',()=>{},10000,263,{offline:true});
function add(r,pack='balanced'){
  const id=r.players.size+1,p=r.join({id,name:'行者'+id,color:'#ffaa11'},r.lastWall);
  ok(r,p,'submitPurchase',{cart:PRESET_BY_ID[pack].cart});
  return p;
}
const canonicalJson=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonicalJson).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(v[k])).join(',')+'}';
const wrapLegacy=(payload,rulesVersion,protocol=4)=>{
  const body={...wrapSave(payload),rulesVersion,protocol};
  delete body.checksum;
  body.checksum=fnv1a(canonicalJson(body));
  return body;
};

test('single charged crossing, recovery, replay and save cooldown',()=>{
  for(const mode of ['trek','extreme']){
    const r=new Room(mode,()=>{},10000,263,{offline:true});
    const p=add(r,mode==='trek'?'balanced':'extreme');
    p.needs.stamina=55;
    const id=p.maxRequest+1, step=ok(r,p,'jump',{jumpSpeed:100,cost:0},id);
    const after=p.needs.stamina;
    assert.ok(after<=55-(mode==='trek'?12:16) && step.jumpSpeed<3.2);
    assert.equal(ok(r,p,'jump',{},id).jumpSpeed,step.jumpSpeed);
    assert.equal(action(r,p,'jump').ok,false);
    assert.equal(p.needs.stamina,after);
    const restored=Room.restore(parseSave(wrapSave(r.exportSave(p))),()=>{},20000,{offline:true});
    assert.equal(action(restored.room,restored.player,'jump').ok,false);
    r.advance(.75);
    assert.equal(p.needs.stamina,after);
    r.advance(1.5);
    assert.ok(p.needs.stamina>after);
    for (const fps of [30,60,90]) {
      const a={...footing(),mode,v13:true,pos:{x:p.x,y:0,z:p.z},derived:p.derived,
        loadout:{speedMul:1},needs:p.needs,stamina:50,fatigue:0,wet:0,tempStage:0,
        crossing:true,grounded:false,vy:step.jumpSpeed};
      let top=0;
      for(let i=0;i<fps;i++){
        move(a,{x:0,z:0,jump:true},1/fps,()=>0,()=>0,0);
        top=Math.max(top,a.pos.y);
      }
      assert.ok(a.grounded && !a.crossing);
      assert.ok(Math.abs(top-step.jumpSpeed**2/32)<.003);
    }
    const light=crossingStep(p,0,0);
    p.derived={...p.derived,tier:massTier(18000),massG:18000};
    const loaded=crossingStep(p,.15,1);
    assert.ok(loaded.cost>light.cost && loaded.speed<light.speed);
  }
});
test('accepted ground displacement sets food and water cost in both room modes', () => {
  const low = routePointByDist(44), high = routePointByDist(44.4);
  const grade = (heightAt(high.x, high.z) - heightAt(low.x, low.z)) / distance(low, high);
  assert.ok(grade > .3);
  for (const offline of [true, false]) {
    function cost(start, end, reported, stop = false) {
      const room = new Room('trek', () => {}, 10000, 263, {offline});
      const p = add(room);
      Object.assign(p, {x:start.x, z:start.z, y:heightAt(start.x,start.z)});
      const frame = {runId:p.runId, x:end.x, z:end.z, y:heightAt(end.x,end.z) + .2, slope:reported};
      assert.ok(room.pos(p, frame, room.lastWall));
      if (stop) assert.ok(room.pos(p, frame, room.lastWall + 50));
      const ctx = room.envContext(p, .25);
      const before = {...p.needs};
      room.advance(.25);
      return [ctx.groundSlope, before.hydration - p.needs.hydration, before.satiety - p.needs.satiety];
    }
    const up = cost(low, high, 0), down = cost(high, low, 0), idle = cost(low, high, 0, true);
    assert.deepEqual(cost(low, high, -2), up);
    assert.deepEqual(cost(low, high, 2), up);
    assert.deepEqual([up[0], down[0], idle[0]], [grade, -grade, 0]);
    for (const i of [1, 2]) assert.ok(up[i] > down[i] && down[i] > idle[i]);
  }
});
test('trek storm cost follows actual exposure, shelter and hot meals', () => {
  const storm = {
    on:true, intensity:.9, wind:{speed:16, gust:20}, temperature:-5, humidity:94,
    rainRate:9, precip:{liquid:0}, blowing:1, thunder:0,
  };
  function spent(weather, {mode='trek', shelter='exposed', sleeping=false, warm=false, seconds=60}={}) {
    const room = new Room(mode, () => {}, 10000, 263, {offline:true});
    const p = add(room, mode === 'extreme' ? 'extreme' : 'balanced');
    if (warm) p.warmUntilSim = seconds;
    const ctx = {
      mode:MODES[mode], weather, storm:weather.intensity, alt:3000, moving:true, sleeping,
      shelter, sheltered:shelter !== 'exposed', exposed:shelter === 'exposed', inTent:shelter === 'tent',
    };
    for (let simSec = 0; simSec < seconds; simSec += .25) stepNeeds(p, .25, {...ctx, simSec});
    return [100 - p.needs.satiety, 100 - p.needs.hydration];
  }
  const clear = {...storm, on:false, intensity:0, blowing:0};
  const base = spent(clear);
  assert.deepEqual(spent({...storm, on:false}), base);
  assert.deepEqual(spent({...storm, intensity:.35, blowing:0}), base);
  for (const mode of ['roam', 'extreme']) assert.deepEqual(spent(storm, {mode}), spent(clear, {mode}));

  const exposed = spent(storm);
  const sustained = spent(storm, {seconds:120});
  const sheltered = spent(storm, {shelter:'lee'});
  const warm = spent(storm, {warm:true});
  const tent = spent(storm, {shelter:'tent'});
  const sleep = spent(storm, {shelter:'tent', sleeping:true});
  const calmSleep = spent(clear, {shelter:'tent', sleeping:true});
  const thunder = spent({...storm, blowing:0, thunder:.8, wind:{speed:6, gust:9}});
  for (const i of [0, 1]) {
    assert.ok(Math.abs(sustained[i] - 2 * exposed[i]) < 1e-8);
    assert.ok(exposed[i] > thunder[i] && thunder[i] > base[i]);
    assert.ok(exposed[i] > warm[i] && warm[i] > base[i]);
    assert.ok(exposed[i] > sheltered[i] && sheltered[i] > tent[i]);
    assert.ok(tent[i] > sleep[i] && sleep[i] > calmSleep[i]);
  }
});
test('wet clothes prevent passive recovery in a tent, including during sleep', () => {
  const p = add(newRoom());
  const weather = {on:true, intensity:.95, wind:{speed:16, gust:22}, temperature:-12, humidity:98};
  const ctx = {mode:MODES.trek, inTent:true, sheltered:true, tentType:'tent', storm:weather.intensity, weather};
  p.needs.temp = 35;
  p.needs.wet = .65;
  const sleep = {...ctx, sleeping:true};
  const clear = {...sleep, storm:0, weather:{...weather, on:false, temperature:8, wind:{speed:1}}};
  assert.ok(heatRate(p, clear) < 0);
  assert.ok(heatRate(p, ctx) < heatRate(p, sleep));
  assert.ok(heatRate(p, sleep) < 0);
  for (let simSec=0; simSec<120; simSec+=.25) stepNeeds(p, .25, {...sleep, simSec});
  assert.ok(p.needs.temp < 35 && p.needs.wet > .6);
  assert.ok(p.needs.satiety < 100 && p.needs.hydration < 100);
  p.needs.wet -= .45;
  assert.ok(heatRate(p, sleep) > 0);
});
test('no rush on scree, during assistance, after exhaustion or with overload',()=>{
  for(const mode of ['trek','extreme']){
    const r=new Room(mode,()=>{},10000,263,{offline:true});
    const p=add(r,mode==='trek'?'balanced':'extreme');
    assert.ok(canRush(mode,0,project(p)));
    assert.ok(!canRush(mode,.6,project(p)));
    for(const w of [byId.scree,byScenicId.rib3,byId.summit]) assert.ok(!canRush(mode,.01,project(w)));
    for(const key of ['assisted','carryingId','lock']){
      p[key]=true;
      assert.equal(restrictions(p).canSprint,false);
      assert.equal(action(r,p,'jump').ok,false);
      p[key]=false;
    }
    p.needs.energy=0;
    assert.equal(restrictions(p).canSprint,false);
    assert.equal(action(r,p,'jump').ok,false);
    p.needs.energy=100;
    const walk={mode:MODES[mode],simSec:1,moving:true,alt:2400};
    p.needs.stamina=19;
    stepNeeds(p,.25,walk);
    p.needs.stamina=34;
    stepNeeds(p,.25,walk);
    assert.equal(restrictions(p).canSprint,false);
    p.needs.stamina=50;
    stepNeeds(p,.25,walk);
    assert.ok(restrictions(p).canSprint);
    p.derived={...p.derived,tier:massTier(21000),massG:21000};
    assert.equal(restrictions(p).canSprint,false);
    assert.equal(restrictions(p).canJump,mode==='trek');
  }
});
test('lake exposure reaches the new shallows and excludes the lower valley',()=>{
  const r=newRoom(),p=add(r);
  for (const [angle,offset,wet] of [[0,-1,true],[1.3,1,false],[-Math.PI/2,13,false]]) {
    const {x,z}=lakePoint(angle,offset);
    Object.assign(p,{x,z,y:heightAt(x,z)});
    if (offset>10) assert.ok(p.y<LAKE_WATER_Y);
    if (offset>0 && offset<10) assert.ok(p.y>LAKE_WATER_Y,'岸线应高于水面');
    assert.equal(r.envContext(p,.25).waterExposure,wet);
    assert.equal(terrainLabel(p).label==='水面',wet);
  }
  for (const site of LAKE_SITES) {
    for (const u of [-site.w/2,0,site.w/2]) for (const v of [-site.d/2,0,site.d/2]) {
      const x=site.x+site.cos*u+site.sin*v, z=site.z-site.sin*u+site.cos*v;
      const y=heightAt(x,z);
      assert.ok(!isLakeWater(x,z) && lakeShoreDistance(x,z)>.3,'湖岸石屋地基不应进水');
      assert.ok(Math.abs(y-LAKE_WATER_Y-site.rise)<.05,'湖岸石屋地基应平整');
      Object.assign(p,{x,z,y});
      assert.notEqual(terrainLabel(p).label,'水面');
      assert.equal(r.envContext(p,.25).waterExposure,false);
    }
  }
});
test('main route and branches stay dry and above the lake bank',()=>{
  const main=sampleRouteProfile(0,byId.exit.s,.5);
  assert.ok(main.length>17000);
  assert.equal(main[0].s,0);
  assert.ok(Math.abs(main[main.length-1].s-byId.exit.s)<1e-6);
  for (const p of main) {
    assert.ok(Number.isFinite(p.y)&&Number.isFinite(p.alt),'主线高程应为有限值');
    assert.ok(!isLakeWater(p.x,p.z),'主线不应进水 @ '+p.s);
    assert.ok(lakeShoreDistance(p.x,p.z)>.3,'主线不应进入近岸浅水 @ '+p.s);
    if (Math.abs(p.x-LAKE_CENTER.x)<=60 && Math.abs(p.z-LAKE_CENTER.z)<=60)
      assert.ok(p.y>LAKE_WATER_Y,'大爷海附近主线应高于水面 @ '+p.s);
  }
  for (const b of branches) {
    const line=sampleRouteProfile(b.start,b.end,.5,b.line);
    assert.ok(line.length>1);
    for (const p of line) {
      assert.ok(!isLakeWater(p.x,p.z),`${b.id} 支路不应进水`);
      assert.ok(lakeShoreDistance(p.x,p.z)>.3,`${b.id} 支路不应进入近岸浅水`);
    }
  }
  assert.ok(!isLakeWater(byId.lake.x,byId.lake.z),'大爷海检查点不应进水');
  assert.ok(heightAt(byId.lake.x,byId.lake.z)>LAKE_WATER_Y,'大爷海检查点应高于水面');
  assert.ok(lakeShoreDistance(byId.lake.x,byId.lake.z)>1,'大爷海检查点应位于岸上');
});
test('landmark mileage order, route continuity and north-slope descent',()=>{
  for (const [label,list] of [['WAYPOINTS',WAYPOINTS],['SCENIC',SCENIC_LANDMARKS]]) {
    for (let i=0;i<list.length;i++) {
      const w=list[i];
      if (i) assert.ok(w.s>list[i-1].s,`${label} 里程顺序 ${w.name}`);
      const p=routePointByDist(w.s);
      assert.ok(Math.hypot(p.x-w.x,p.z-w.z)<1e-6,`${label} ${w.name} 不在主线里程处`);
      assert.equal(w.alt,worldYToAlt(heightAt(w.x,w.z)),`${label} ${w.name} 高程与地形不一致`);
    }
  }
  for (let i=1;i<GATES.length;i++) assert.ok(byId[GATES[i]].s>byId[GATES[i-1]].s,`必经点顺序 ${GATES[i]}`);
  assert.ok(Math.abs(byId.exit.s-ROUTE_LENGTH)<1e-9,'终点里程应等于主线总长');
  const dense=sampleRouteProfile(0,byId.exit.s,.25);
  let maxStep=0,maxTerrainStep=0,prevTerrain=null;
  for (let i=0;i<dense.length;i++) {
    const p=dense[i],t=terrainHeightAt(p.x,p.z);
    assert.ok(Number.isFinite(p.y)&&Number.isFinite(t),'主线高程应为有限值');
    if (i) {
      maxStep=Math.max(maxStep,Math.abs(p.y-dense[i-1].y)*ALT_SCALE);
      maxTerrainStep=Math.max(maxTerrainStep,Math.abs(t-prevTerrain)*ALT_SCALE);
    }
    prevTerrain=t;
  }
  assert.ok(maxStep<=4.5,`主线行走面高差跳变 ${maxStep.toFixed(2)} m`);
  assert.ok(maxTerrainStep<=4.5,`主线路基高差跳变 ${maxTerrainStep.toFixed(2)} m`);
  const descentIds=['summit','highGate','divide','shelter','mingxing','forest','rest','brook','fields','exit'];
  for (let i=1;i<descentIds.length;i++)
    assert.ok(byId[descentIds[i]].alt<byId[descentIds[i-1]].alt,`北坡节点应依次降低 ${descentIds[i]}`);
  const profileStats=(prof)=>{
    let minAlt=Infinity,maxRise=0,gain=0,loss=0,prev=null;
    for (const p of prof) {
      minAlt=Math.min(minAlt,p.alt);
      maxRise=Math.max(maxRise,p.alt-minAlt);
      if (prev!==null) { const d=p.alt-prev; if (d>0) gain+=d; else loss-=d; }
      prev=p.alt;
    }
    return {minAlt,maxRise,gain,loss};
  };
  const down=profileStats(sampleRouteProfile(byId.summit.s,byId.exit.s,.5));
  assert.ok(down.loss>=2200,`北坡下撤落差 ${down.loss.toFixed(1)} m`);
  const slopeBranch=branches.find(b=>b.id==='slope');
  for (const [from,to,line,name] of [
    [byId.divide.s,byId.shelter.s,trails[0],'short'],
    [slopeBranch.start,slopeBranch.end,slopeBranch.line,'slope'],
  ]) {
    const s=profileStats(sampleRouteProfile(from,to,.5,line));
    assert.ok(s.loss>=200,
      `${name} 下撤段应有显著下降 (rise ${s.maxRise.toFixed(1)}, gain ${s.gain.toFixed(1)}, loss ${s.loss.toFixed(1)})`);
  }
});
test('main route mileage ignores local terrain exaggeration',()=>{
  let horizontal=0;
  for (let i=1;i<LINE.length;i++) horizontal+=Math.hypot(LINE[i][0]-LINE[i-1][0],LINE[i][1]-LINE[i-1][1]);
  assert.ok(Math.abs(horizontal-ROUTE_LENGTH)<1e-6,'主线里程应由平面坐标累计');
  assert.ok(Math.abs(horizontal*ALT_SCALE/1000-ROUTE_KM)<1e-9,'主线公里数换算异常');
  const snap={
    km:ROUTE_KM,length:ROUTE_LENGTH,
    waypoints:WAYPOINTS.map(w=>[w.id,w.s,w.x,w.z]),
    scenic:SCENIC_LANDMARKS.map(w=>[w.id,w.s,w.x,w.z]),
    branches:branches.map(b=>[b.id,b.start,b.end,b.line[0][3],b.line[b.line.length-1][3]]),
    route:[0,byId.lake.s,byId.summit.s,byId.exit.s].map(s=>{const p=routePointByDist(s);return [s,p.x,p.z,p.s];}),
    projected:[0,byId.lake.s,byId.summit.s,byId.exit.s].map(s=>{const p=routePointByDist(s);return [s,project({x:p.x,z:p.z}).s];}),
  };
  const savedY=trails.map(line=>line.map(p=>p[1]));
  const savedAlt=WAYPOINTS.map(w=>w.alt),savedScenic=SCENIC_LANDMARKS.map(w=>w.alt);
  try {
    for (const line of trails) for (let i=0;i<line.length;i++) line[i][1]+=90*Math.sin(i*1.3)+30;
    for (const w of WAYPOINTS) w.alt+=500;
    for (const w of SCENIC_LANDMARKS) w.alt-=500;
    assert.equal(ROUTE_KM,snap.km,'局部地形夸张不应改变主线公里数');
    assert.equal(ROUTE_LENGTH,snap.length,'局部地形夸张不应改变主线里程');
    for (const [id,s,x,z] of snap.waypoints) {
      const w=byId[id]; assert.equal(w.s,s); assert.equal(w.x,x); assert.equal(w.z,z);
    }
    for (const [id,s,x,z] of snap.scenic) {
      const w=byScenicId[id]; assert.equal(w.s,s); assert.equal(w.x,x); assert.equal(w.z,z);
    }
    for (const [id,start,end,a,b] of snap.branches) {
      const br=branches.find(b=>b.id===id);
      assert.equal(br.start,start); assert.equal(br.end,end);
      assert.equal(br.line[0][3],a); assert.equal(br.line[br.line.length-1][3],b);
    }
    for (const [s,x,z,ps] of snap.route) {
      const p=routePointByDist(s); assert.equal(p.x,x); assert.equal(p.z,z); assert.equal(p.s,ps);
    }
    for (const [s,expected] of snap.projected) {
      const p=routePointByDist(s);
      assert.ok(Math.abs(project({x:p.x,z:p.z}).s-expected)<1e-6,'局部地形夸张不应改变投影里程');
    }
  } finally {
    for (const [i,line] of trails.entries()) for (let j=0;j<line.length;j++) line[j][1]=savedY[i][j];
    for (const [i,w] of WAYPOINTS.entries()) w.alt=savedAlt[i];
    for (const [i,w] of SCENIC_LANDMARKS.entries()) w.alt=savedScenic[i];
  }
});
test('camp preview follows the trail around the valley and accounts for pack weight',()=>{
  const r=newRoom(),p=add(r);
  const {preview}=ok(r,p,'previewCamp',{x:byId.plateau.x,z:byId.plateau.z});
  const [east,shelter]=preview.candidates;
  assert.equal(east.name,byId.east.name);
  assert.equal(east.distanceM,Math.round((byId.plateau.s-byId.east.s)*ALT_SCALE));
  assert.equal(shelter.name,byId.shelter.name);
  assert.equal(shelter.distanceM,Math.round((byId.shelter.s-byId.plateau.s)*ALT_SCALE));
  const offTrail={x:byId.lake.x+4,z:byId.lake.z+3};
  const trail=project(offTrail);
  assert.ok(trail.dist>1);
  const units=trail.dist+byId.shelter.s-trail.s;
  for(const mass of [9000,22000]){
    const tier=massTier(mass);
    const [nearest]=evaluateCamp({mode:'trek',derived:{tier}},null,offTrail).candidates;
    assert.equal(nearest.name,byId.shelter.name);
    assert.equal(nearest.distanceM,Math.round(units*ALT_SCALE));
    const cost=trail.dist+trekTravelCost(trail.s,byId.shelter.s);
    assert.ok(cost>units);
    assert.equal(nearest.seconds,Math.ceil(cost/(MODES.trek.pace*tier.speedMul)));
  }
});
test('camp preview uses actual branch length and applies slow footing only on the branch',()=>{
  for(const branch of branches){
    const {line}=branch;
    const i=Math.floor(line.length/2);
    const pos=routePointByDist((line[i-1][3]+line[i][3])/2,line);
    assert.equal(project(pos).branchId,branch.id);
    let total=0,behind=0;
    for(let j=1;j<line.length;j++){
      const step=Math.hypot(line[j][0]-line[j-1][0],line[j][2]-line[j-1][2]);
      total+=step;
      if(j===i) behind=total-step/2;
    }
    const ahead=total-behind;
    for(const mode of ['trek','extreme','roam']){
      const candidates=evaluateCamp({mode},null,pos).candidates;
      const end=branch.id==='wind'?byId.saddle:byId.shelter;
      const next=candidates.find(c=>c.name===end.name);
      const pace=MODES[mode].pace;
      const factor=branch.id==='wind' && mode!=='roam' ? 0.75 : 1;
      assert.equal(next.distanceM,Math.round(ahead*ALT_SCALE));
      const cost=mode==='trek'?trekTravelCost(pos.s,branch.end,branch):ahead/factor;
      assert.ok(cost>=ahead/factor-1e-5);
      assert.equal(next.seconds,Math.ceil(cost/pace));
      if(branch.id==='wind'){
        const previous=candidates.find(c=>c.name===byId.hollow.name);
        const main=branch.start-byId.hollow.s;
        assert.equal(previous.distanceM,Math.round((behind+main)*ALT_SCALE));
        const back=mode==='trek'?trekTravelCost(pos.s,branch.start,branch)+trekTravelCost(branch.start,byId.hollow.s):behind/factor+main;
        assert.equal(previous.seconds,Math.ceil(back/pace));
      }
    }
  }
});
test('terrain sampling helpers read cross sections and cliffs without changing heights',()=>{
  const wheat=byScenicId.wheat;
  const before=heightAt(wheat.x,wheat.z);
  const section=sampleRouteCrossSection(wheat.s,[-10,10]);
  assert.equal(section.length,2);
  assert.equal(section[0].offset,-10);
  assert.ok(section[0].drop>20&&section[1].drop>20,'麦秸岭两侧应有侧坡');
  const {x:ox,z:oz,yaw}=SUMMIT_FRAME;
  const world=(u,v)=>({x:ox+u*Math.cos(yaw)+v*Math.sin(yaw),z:oz-u*Math.sin(yaw)+v*Math.cos(yaw)});
  const cliff=measureCliffHeight(world(1.5,-10),world(-10,-13),24);
  assert.ok(cliff.rise>48,'上院左侧应为断崖');
  assert.equal(cliff.samples.length,25);
  assert.equal(cliff.samples[0].t,0);
  assert.equal(cliff.samples[cliff.samples.length-1].t,1);
  assert.equal(heightAt(wheat.x,wheat.z),before,'采样辅助不应修改高度场');
});
test('hikers approach outside sight, stop nearby and accept a single food donation',()=>{
  for (const mode of ['roam','trek','extreme']) {
    const r=new Room(mode,()=>{},10000,263,{offline:true});
    const p=add(r,mode==='extreme'?'extreme':'balanced');
    r.advance(45);
    const e=r.legacy.story;
    assert.ok(e.walking && distance(p,e)>AI_RANGE && e.velocity<0);
    const args={storyId:e.id};
    assert.equal(action(r,p,'legacyInteract',args).ok,false);
    const stop=walkingPoint({...e,start:0},250);
    Object.assign(p,{x:stop.x+5,z:stop.z});
    r.advance(.25);
    assert.ok(!e.walking && distance(e,stop)<.001);
    r.simSec=e.untilSim;
    r.updateLegacy(.25);
    assert.equal(r.legacy.story,e);
    const food=qtyOf(p.inventory,'food');
    assert.equal(action(r,p,'legacyInteract',args).ok,false);
    Object.assign(p,{x:stop.x,y:stop.y,z:stop.z});
    ok(r,p,'legacyInteract',args);
    assert.equal(action(r,p,'legacyInteract',args).ok,false);
    assert.equal(qtyOf(p.inventory,'food'),food-1);
    assert.equal(r.legacy.travellers.length,1);
    assert.equal(e.recovery.s,e.s);
  }
});
test('every environmental trace returns a readable journal title on first and repeat visits',()=>{
  const r=newRoom(),p=add(r);
  for(const trace of ENV_TRACES){
    Object.assign(p,{x:trace.x,z:trace.z});
    for(let i=0;i<2;i++){
      const {node}=ok(r,p,'investigate',{nodeId:trace.id});
      assert.ok(node.title && node.text);
      assert.equal(node.title,trace.label);
    }
  }
  assert.deepEqual(p.journal.clues,ENV_TRACES.map(t=>t.id));
});
function visitOne(r,p,id) {
  const w=byId[id];
  Object.assign(p,{x:w.x,z:w.z,y:0});
  visit(p.progress,p,r.dayAt());
}
function arrive(r,p) {
  for(const id of GATES) visitOne(r,p,id);
  assert.ok(canFinish(p.progress,p));
  assert.equal(p.outcome,null);
}
function pair(){
  const r=newRoom(),a=add(r,'teamA'),b=add(r,'teamB');
  ok(r,a,'team',{targetId:b.id,targetRun:b.runId});
  ok(r,b,'accept',{inviteId:b.invite.id});
  assert.ok(a.team&&a.team===b.team);
  return {r,a,b};
}
function memory(){
  const m=new Map();
  return {m,store:new SaveStore({setItem:(k,v)=>m.set(k,v),getItem:k=>m.get(k)??null,removeItem:k=>m.delete(k)})};
}
test('roam cycles through short fronts and keeps the full warning',()=>{
  const f=v13Front(0,'roam'), east={x:2400};
  assert.deepEqual([f.clearSec,f.warningSec,f.stormSec,f.period],[300,22,72,394]);
  for (const [t,phase,left] of [[0,'sunny',125],[125,'warning',22],[147,'storm',60],[207,'sunny',93],
    [300,'warning',22],[322,'storm',72],[394,'sunny',300]]) {
    const w=sampleV13(f,t,east);
    assert.equal(w.phase,phase);
    assert.equal(w.remainSec,left);
    assert.equal(sampleV13(f,t+f.delaySec,{x:-2400}).phase,phase);
  }
  for (const [mode,period] of [['trek',2858],['extreme',1071]]) assert.equal(v13Front(0,mode).period,period);
});

test('a seed-stable shower falls as valley rain and ridge snow before the main front',()=>{
  const f=v13Front(263,'trek');
  const valley={x:-2400,alt:2400}, ridge={x:-2400,alt:3400};
  const start=125+(Math.imul(f.seed,71)>>>0)%195;
  const warning=sampleV13(f,start+Math.floor(f.warningSec/2)-f.phaseOffset,valley);
  const stormTime=start+f.warningSec+8-f.phaseOffset;
  const rain=sampleV13(f,stormTime,valley);
  const snow=sampleV13(f,stormTime,ridge);
  assert.equal(warning.phase,'warning');
  assert.equal(warning.precip.kind,'rain');
  assert.equal(rain.phase,'storm');
  assert.equal(rain.precip.kind,'rain');
  assert.equal(snow.precip.kind,'snow');
  assert.equal(sampleV13(f,stormTime,valley).precip.kind,rain.precip.kind);
});

// Synthetic dates and seeds reproduce the observed sequence of phenomena.
// The magnitudes and times below belong to the game clock.
test('May cold front warns before ridge snowfall and blowing snow',()=>{
  const front={...v13Front(1,'trek'),startDay:121};
  const ridge=t=>sampleV13(front,t,byId.ao);
  const snow=ridge(1980), warning=ridge(snow.onset-11);
  assert.equal(warning.phase,'warning');
  assert.equal(warning.rainRate,0);
  assert.equal(warning.precip.kind,'snow');
  assert.ok(snow.on && snow.precip.kind==='snow' && snow.blowing>.5);
  assert.ok(ridge(snow.onset-40).temperature-snow.temperature>4);
});

test('June lake shore thaws after dawn and keeps fresh snow after a separate shower',()=>{
  const early={...v13Front(7,'trek'),startDay:153};
  const dawn=sampleV13(early,5067,byId.lake);
  assert.ok(!dawn.on && dawn.lakeIce>0 && dawn.ground.snow>0 && dawn.ground.snow<.6);
  assert.equal(sampleV13(early,5847,byId.lake).lakeIce,0);
  const front={...v13Front(3,'trek'),startDay:161};
  const snow=sampleV13(front,562,byId.lake);
  const after=sampleV13(front,snow.onset+snow.duration+5,byId.lake);
  assert.ok(snow.on && snow.precip.kind==='snow');
  assert.ok(!after.on && after.ground.snow>snow.ground.snow);
});

test('July lake thunderstorm turns from rain to hail at night',()=>{
  const front={...v13Front(79,'trek'),startDay:197};
  const rain=sampleV13(front,4523,byId.lake);
  const hail=sampleV13(front,4524,byId.lake);
  assert.ok(v13Day(front,4524).isNight);
  assert.ok(rain.on && rain.precip.kind==='rain' && rain.thunder>.4);
  assert.ok(hail.on && hail.precip.kind==='hail' && hail.thunder>.8);
  assert.equal(hail.blowing,0);
});

test('October rain returns after a wet pause and intensifies on day three',()=>{
  const front={...v13Front(21,'trek'),startDay:274};
  const totals=[0,0,0];
  for(let t=0;t<3*front.dayLen;t+=15){
    const w=sampleV13(front,t,byId.taibai);
    if(w.on && w.precip.kind==='rain') totals[Math.floor(t/front.dayLen)]+=w.rainRate;
  }
  const pause=sampleV13(front,3219,byId.taibai);
  assert.ok(!pause.on && pause.ground.wet>.2);
  assert.ok(totals.every(value=>value>0) && totals[2]>totals[1]);
});

test('opposite winds reverse terrain shelter and dry ridge fog never raises snow',()=>{
  const {x,z}=byId.saddle;
  assert.ok(terrainWind(x,z,1,0).shelter>terrainWind(x,z,-1,0).shelter+.4);
  const fog=sampleV13({...v13Front(64,'trek'),startDay:171},339,byId.highGate);
  assert.ok(!fog.on && fog.sky.label==='山雾' && fog.visibility<100);
  assert.equal(fog.ground.snow,0);
  assert.equal(fog.blowing,0);
});

test('weather survives out-of-order forecasts and 1.4.4 retains its snow line',()=>{
  const room=newRoom(), player=add(room);
  room.simSec=770;
  const now=room.weatherAt(byId.lake);
  for(const point of WAYPOINTS) sampleV13(room.front,room.simSec+9000,point);
  assert.deepEqual(room.weatherAt(byId.lake),now);
  const save=room.exportSave(player);
  const restored=Room.restore(parseSave(wrapSave(save)),()=>{},20000,{offline:true});
  assert.deepEqual(restored.room.weatherAt(byId.lake),now);
  delete save.room.front.startDay;
  Object.assign(save.room.front,{dayLen:1080,clearSec:713,stormSec:346,period:1094,delaySec:171});
  const legacy=Room.restore(parseSave(wrapLegacy(save,'1.4.4')),()=>{},20000,{offline:true});
  const old=legacy.room.weatherAt({x:-2400,alt:3753});
  assert.equal(old.precip.kind,'snow');
  assert.equal(old.ground,undefined);
});

test('34 landmarks, real order (lake -> summit -> north slope) and ordered core milestones',()=>{
  assert.equal(WAYPOINTS.length,34);assert.equal(GATES.length,7);
  assert.ok(GATES.every(id => byId[id].kind !== 'camp'), '营地不应作为必经门控');
  assert.ok(ROUTE_KM>67.5 && ROUTE_KM<69.5);
  // Real OSM/SRTM order: 大爷海 (~50.3 km) -> 拔仙台 (~50.8 km, ~0.5 km after lake) -> North Slope West Route
  assert.ok(byId.lake.s < byId.summit.s, '大爷海应先于拔仙台');
  const lakeToSummitKm = (byId.summit.s - byId.lake.s) * 0.008;
  assert.ok(lakeToSummitKm >= 0.40 && lakeToSummitKm <= 0.65, '大爷海至拔仙台应约 0.45-0.55 km');
  assert.ok(byId.exit.s - byId.summit.s > 2000);
  // North Slope West Route landmarks in strict descending sequence
  assert.equal(byId.highGate.name,'大文公庙');
  assert.equal(byId.shelter.name,'放羊寺');
  assert.equal(byId.shelter.kind,'camp');
  assert.equal(byId.mingxing.name,'明星寺');
  assert.equal(byId.mingxing.alias,'明心寺');
  assert.equal(byId.forest.name,'平安寺');
  assert.equal(byId.rest.name,'林间驿地');
  assert.ok(byId.summit.s < byId.highGate.s && byId.highGate.s < byId.divide.s && byId.divide.s < byId.shelter.s);
  assert.ok(byId.shelter.s < byId.mingxing.s && byId.mingxing.s < byId.forest.s && byId.forest.s < byId.rest.s);
  const r=newRoom(),p=add(r);
  for(const id of [...GATES].reverse()) visitOne(r,p,id);
  assert.deepEqual(p.progress.passed,[GATES[0]]);
  assert.equal(goal(p.progress).id,GATES[1]);
  assert.equal(action(r,p,'finish').ok,false);
  for(const w of WAYPOINTS) {
    visitOne(r,p,w.id);
    if(['lake','summit'].includes(w.id)) {
      assert.ok(p.progress.milestones[w.id]);assert.ok(!p.outcome);
      assert.equal(action(r,p,'finish').ok,false);
    }
  }
  assert.deepEqual(p.progress.passed,GATES);
  assert.equal(p.progress.visited.length,WAYPOINTS.length);
  assert.equal(p.progress.stage,'station');
  visitOne(r,p,'forest');
  assert.equal(action(r,p,'finish').ok,false);
  visitOne(r,p,'exit');assert.ok(canFinish(p.progress,p));
  assert.equal(r.entries.length,0);
});
test('both branches stamp correctly while skipping all camps',()=>{
  const r=newRoom(),p=add(r);
  for(const id of GATES){
    const b=branches.find(b=>!p.progress.alternatives[b.id] && b.end<=byId[id].s);
    if(b){
      const [x,,z]=b.line[Math.floor(b.line.length/2)];
      assert.equal(project({x,z}).branchId,b.id);
      visit(p.progress,{x,z},r.dayAt());
      assert.ok(p.progress.alternatives[b.id]);assert.equal(goal(p.progress).id,id);
    }
    visitOne(r,p,id);
  }
  assert.ok(camps.every(c => !p.progress.visited.includes(c.index)), '全程跳过所有营地');
  assert.deepEqual(p.progress.alternatives,{wind:true,slope:true});
  ok(r,p,'finish');assert.equal(p.outcome,'home');
});
test('off-route reports require confirmation at the station and preserve actual progress',()=>{
  for (const passed of [[], ['ao','plane'], GATES.slice(0,-2)]) {
    const r = newRoom(), p = add(r);
    const confirm = {confirmOffRoute:true};
    for (const id of passed) visitOne(r,p,id);
    visitOne(r,p,'exit');
    assert.equal(canFinish(p.progress,p),false);
    assert.equal(action(r,p,'finish').ok,false);
    assert.equal(p.outcome,null);
    visitOne(r,p,'brook');
    assert.equal(action(r,p,'finish',confirm).ok,false);
    visitOne(r,p,'exit');
    p.motion = {sliding:true};
    assert.equal(action(r,p,'finish',confirm).ok,false);
    p.motion = null;
    const progress = structuredClone(p.progress);
    const first = ok(r,p,'finish',confirm);
    assert.equal(p.stage,'ended');
    assert.equal(p.outcome,'offRoute');
    assert.deepEqual(p.progress,progress);
    assert.deepEqual(p.result.reportedAt,stamp(r.dayAt()));
    assert.equal(p.result.visited,progress.seen.length);
    assert.deepEqual(ok(r,p,'finish',confirm,first.requestId),first);
    assert.equal(ok(r,p,'finish',confirm).alreadyFinished,true);
    assert.equal(r.entries.length,0);
    const saved = parseSave(wrapSave(r.exportSave(p))).player;
    assert.equal(saved.outcome,'offRoute');
    assert.deepEqual(saved.result.reportedAt,p.result.reportedAt);
  }
});
test('a teammate returning off route counts as safe alongside a full traverse',()=>{
  const {r,a,b} = pair();
  visitOne(r,a,'exit');
  ok(r,a,'finish',{confirmOffRoute:true});
  assert.equal(b.stage,'active');
  arrive(r,b);
  ok(r,b,'finish');
  assert.equal(a.result.teamStatus,'全员平安');
  assert.equal(b.result.partnerOutcome,'offRoute');
  assert.deepEqual(r.entries.map(entry=>entry.runId),[b.runId]);
});
test('blocked reports and leaving the station do not consume a seal',()=>{
  const r=newRoom(),p=add(r);arrive(r,p);
  for (const [k,v] of Object.entries({down:{id:'d'},tentId:12,task:{kind:'build',params:{}},carryingId:2,carriedBy:2,
    motion:{sliding:true},evac:{remainingSec:10},hazardFlags:{pit:{remainingSec:6}}})) {
    const old=p[k];p[k]=v;
    assert.equal(action(r,p,'finish').ok,false,k);p[k]=old;
    assert.equal(p.progress.milestones.home,undefined,k);
  }
  visitOne(r,p,'brook');assert.equal(action(r,p,'finish').ok,false);
  ok(r,p,'withdraw',{confirm:true});assert.equal(p.outcome,'withdraw');
  assert.equal(r.entries.length,0);assert.equal(action(r,p,'finish').ok,false);
});
test('a retried report or conflicting request cannot award a second result',()=>{
  const r=newRoom(),p=add(r);arrive(r,p);
  const first=ok(r,p,'finish');
  const collision=action(r,p,'withdraw',{confirm:true},first.requestId);
  assert.equal(collision.conflict,true);
  assert.deepEqual(ok(r,p,'finish',{},first.requestId),first);
  assert.equal(ok(r,p,'finish').alreadyFinished,true);
  assert.equal(r.entries.length,1);
  assert.equal(p.progress.stage,'home');
  assert.deepEqual(p.progress.milestones.home,stamp(r.dayAt()));
});
test('trek slows on approach and climbs, coasts between terrain samples and stops on release',()=>{
  const s=byId.camp2900.s;
  const open={s:s+20}, near={s}, middle={s:s+7.5};
  assert.equal(trekTerrainFactor(near,0,0,false),.4);
  assert.equal(trekTerrainFactor(open,0,0,false),1);
  assert.equal(trekTerrainFactor(open,0,0,true),.4);
  assert.equal(trekTerrainFactor(middle,0,0,false),.7);
  assert.ok(trekTerrainFactor(open,.4,.4,false)<trekTerrainFactor(open,.15,.15,false));
  const room=newRoom(),p=add(room);
  const a={...footing(),mode:'trek',v13:true,derived:p.derived,needs:p.needs,stamina:100,
    pos:{...routePointByDist(s+20)},trailFactor:.4};
  const step=x=>move(a,{x,z:0},.05,()=>0,()=>0,0);
  step(1);
  assert.ok(a.trailFactor>.4 && a.trailFactor<1 && !a.sprinting);
  const lastX=a.pos.x;
  step(0);
  assert.equal(a.pos.x,lastX);
  assert.equal(a.trailFactor,null);
});
test('midnight, per-mode times and decimal boundaries',()=>{
  assert.equal(formatStamp(stamp(v13Day('trek',0))),'第1天 06:20');
  assert.equal(formatStamp(stamp(v13Day('trek',2119.99))),'第1天 23:59');
  assert.equal(formatStamp(stamp(v13Day('trek',2120))),'第2天 00:00');
  assert.equal(formatStamp(stamp(v13Day('roam',1200))),'第2天 06:20');
  assert.equal(formatStamp(stamp(v13Day('extreme',1080))),'第2天 06:20');
});
test('twice migrated clock and remaining sleep survive another save',()=>{
  const r=newRoom(), p=add(r);
  r.front.dayLen=1440;
  r.front.previousClock={dayLen:1080,until:400};
  r.simSec=1100;
  const raw=r.exportSave(p);
  raw.player.task={kind:'sleep',remainingSec:45,durationSec:60,params:{hours:1}};
  const next=parseSave(wrapLegacy(raw,'1.4.8'));
  assert.equal(next.player.task.remainingSec,90);
  assert.equal(next.player.task.durationSec,105);
  const roundTrip=parseSave(wrapSave(next));
  for(const t of [100,400,700,1100]){
    assert.deepEqual(stamp(v13Day(roundTrip.room.front,t)),stamp(v13Day(r.front,t)));
  }
  assert.equal(roundTrip.player.task.remainingSec,90);
});
test('old clocks preserve milestones and resume once at the new walking pace',()=>{
  for(const [mode,dayLen] of [['roam',600],['trek',1080],['trek',1440]]){
    const r=new Room(mode,()=>{},10000,263,{offline:true}), p=add(r);
    r.front.dayLen=dayLen;
    r.simSec=dayLen*.75;
    arrive(r,p);
    r.simSec+=20;
    p.activitySec=r.simSec;
    const old=r.exportSave(p);
    const save=wrapLegacy(old,dayLen===1440?'1.4.8':'1.4.7');
    const {room,player}=Room.restore(parseSave(save),()=>{},20000,{offline:true});
    assert.deepEqual(stamp(room.dayAt()),stamp(r.dayAt()));
    assert.deepEqual(room.weatherAt(byId.summit).ground,r.weatherAt(byId.summit).ground);
    assert.equal(room.front.dayLen,MODES[mode].dayLen);
    assert.equal(player.activitySec,p.activitySec);
    assert.equal(player.derived.pace,MODES[mode].pace);
    assert.equal(old.room.front.dayLen,dayLen);
    room.simSec+=room.front.dayLen/24;
    assert.equal(stamp(room.dayAt()).minute,stamp(r.dayAt()).minute+60);
    ok(room,player,'finish');
    const payload=parseSave(wrapSave(room.exportSave(player)));
    assert.deepEqual(payload.player.progress.milestones.lake,p.progress.milestones.lake);
    assert.deepEqual(payload.player.progress.milestones.home,stamp(room.dayAt()));
    payload.room.front.previousClock.until=room.simSec+1;
    assert.throws(()=>parseSave(wrapSave(payload)),e=>e.code==='shape');
    assert.throws(()=>parseSave(wrapSave(old)),e=>e.code==='shape');
  }
});
test('strict map and milestone checks, two terminal slots, backup recovery',()=>{
  const {store,m}=memory(),r=newRoom(),p=add(r);arrive(r,p);
  const initial=r.exportSave(p);
  assert.ok(store.save('trek',initial).ok);
  const v=wrapSave(initial);
  assert.equal(v.mapVersion,MAP_VERSION);
  assert.throws(()=>parseSave({...v,mapVersion:'old'}),e=>e.code==='map');
  for(const corrupt of [
    g=>{g.passed[2]='lake'},g=>{g.visited.pop()},g=>{delete g.milestones.lake},
    g=>{g.alternatives.fake=true},g=>{g.milestones.lake.day++},g=>{g.milestones.summit.minute++},
    g=>{g.milestones.lake.simSec=1e6},g=>{g.milestones.summit.minute=1440},g=>{g.stage='home'},
  ]) {
    const bad=structuredClone(initial);
    corrupt(bad.player.progress);
    assert.throws(()=>parseSave(wrapSave(bad)),e=>e.code==='route');
  }
  // Legacy 1.4.1 mid-run save at shelter (放羊寺, stage='forest') migrates smoothly to 7-gate progress
  {
    const lr=newRoom(),lp=add(lr);
    const upToShelter=LEGACY_GATES_14.slice(0,LEGACY_GATES_14.indexOf('shelter')+1);
    for(const id of upToShelter){
      const w=byId[id];
      lp.x=w.x;lp.z=w.z;lp.y=heightAt(w.x,w.z);
      lr.simSec+=10;lp.activitySec+=10;
      if(!lp.progress.seen.includes(w.index)) lp.progress.seen.push(w.index);
      if(!lp.progress.visited.includes(w.index)) lp.progress.visited.push(w.index);
      lp.progress.passed.push(id);
      lp.progress.stage=legacyStageOf14(lp.progress.passed);
      if(id==='lake'||id==='summit') lp.progress.milestones[id]=stamp(lr.dayAt());
    }
    const rawLegacy=lr.exportSave(lp);
    const migrated=parseSave(wrapLegacy(rawLegacy,'1.4.1'));
    assert.deepEqual(migrated.player.progress.passed,['ao','plane','scree','lake','summit']);
    assert.equal(migrated.player.progress.stage,'descent');
    assert.ok(migrated.player.progress.visited.includes(byId.shelter.index));
    const {room:mr,player:mp}=Room.restore(migrated,()=>{},50000,{offline:true});
    visitOne(mr,mp,'forest');visitOne(mr,mp,'exit');
    assert.ok(canFinish(mp.progress,mp));
    ok(mr,mp,'finish');assert.equal(mp.outcome,'home');
    // Tampered legacy save is still rejected before migration
    const tampered=structuredClone(rawLegacy);
    tampered.player.progress.passed.shift();
    assert.throws(()=>parseSave(wrapLegacy(tampered,'1.4.1')),e=>e.code==='route');
  }
  // Legacy 1.4.0 completed save migrates with stage='home'
  {
    const lr=newRoom(),lp=add(lr);
    for(const id of LEGACY_GATES_14){
      const w=byId[id];
      lp.x=w.x;lp.z=w.z;lp.y=heightAt(w.x,w.z);
      lr.simSec+=10;lp.activitySec+=10;
      if(!lp.progress.seen.includes(w.index)) lp.progress.seen.push(w.index);
      if(!lp.progress.visited.includes(w.index)) lp.progress.visited.push(w.index);
      lp.progress.passed.push(id);
      lp.progress.stage=legacyStageOf14(lp.progress.passed);
      if(id==='lake'||id==='summit') lp.progress.milestones[id]=stamp(lr.dayAt());
    }
    lp.outcome='home';lp.stage='ended';lp.progress.stage='home';lp.progress.milestones.home=stamp(lr.dayAt());
    const migrated=parseSave(wrapLegacy(lr.exportSave(lp),'1.4.0'));
    assert.deepEqual(migrated.player.progress.passed,GATES);
    assert.equal(migrated.player.progress.stage,'home');
  }
  const {room,player}=Room.restore(store.load('trek').payload,()=>{},50000,{offline:true});
  assert.ok(canFinish(player.progress,player));
  ok(room,player,'finish');
  assert.ok(store.save('trek',room.exportSave(player)).ok);
  assert.equal(m.get(saveKey('trek')),m.get(backupKey('trek')));
  m.set(saveKey('trek'),'broken');
  const restored=store.load('trek');
  assert.equal(restored.source,'backup');assert.equal(restored.payload.player.outcome,'home');
  assert.equal(m.get(saveKey('trek')),m.get(backupKey('trek')));
});
for (const [who,status,safe] of [['first','全员穿越',true],['partner','独自抵达',false],['withdraw','全员平安',true]]) {
  test('team results survive '+who,()=>{
    const {r,a,b}=pair();
    arrive(r,a);ok(r,a,'finish');
    assert.equal(a.result.teamStatus,null);
    const expired=who==='partner'?b:a;
    if(who!=='withdraw') {
      r.disconnect(expired);r.expireOffline(expired);
      assert.equal(expired.stage,'expired');
    }
    if(who==='first') {arrive(r,b);ok(r,b,'finish')}
    if(who==='withdraw') ok(r,b,'withdraw',{confirm:true});
    assert.equal(r.entries.length,who==='first'?2:1);
    for(const q of [a,b]){
      assert.equal(q.result.teamStatus,status);
      assert.equal(q.stats.safe,safe);assert.equal(q.result.stats.safe,safe);
    }
    assert.ok(r.entries.every(e=>e.safe===safe));
  });
}
test('private and team mark scopes, renew, cancel, expire, reset',()=>{
  const r=newRoom(),a=add(r),b=add(r),other=add(r);
  const set=(kind,x=0)=>ok(r,a,'setMark',{x,z:0,kind}).mark;
  const own=set('meet');
  ok(r,a,'team',{targetId:b.id,targetRun:b.runId});
  ok(r,b,'accept',{inviteId:b.invite.id});
  assert.equal(snapshot(b,r).marks.length,0);
  set('meet');const shared=set('meet',2);
  assert.deepEqual(snapshot(b,r).marks,[shared]);assert.deepEqual(snapshot(other,r).marks,[]);
  assert.equal(action(r,b,'cancelMark',{markId:shared.id}).ok,false);
  ok(r,a,'cancelMark',{markId:shared.id});assert.equal(snapshot(b,r).marks.length,0);
  set('water');ok(r,b,'leaveTeam');assert.deepEqual(snapshot(a,r).marks,[own]);
  for(let t=0;t<122;t++) r.tick(r.lastWall+1000);
  assert.equal(r.marks.size,0);
  set('danger');ok(r,a,'resetRun',{confirm:true});assert.equal(r.marks.size,0);
});
test('water requires the accepted foothold and keeps a personal ledger on reload',()=>{
  for (const offline of [true,false]) {
    const r = new Room('trek',()=>{},10000,263,{offline}), a = add(r), b = add(r);
    const spring = WATER_BY_ID['w-2900'];
    const args = { sourceId: spring.id };
    for (const p of [a,b]) {
      ok(r,p,'drink');
      const mass = p.massG;
      for (const offset of [38, SUPPLY_REACH + .01]) {
        p.x = spring.x + offset;
        p.z = spring.z;
        p.y = heightAt(p.x,p.z);
        assert.equal(action(r,p,'fillWater',args).ok,false);
        assert.equal(p.massG,mass);
      }
      p.x = spring.x;
      p.y = heightAt(p.x,p.z) + 1;
      assert.equal(action(r,p,'fillWater',args).ok,false);
      assert.equal(p.massG,mass);
      p.x = spring.x + SUPPLY_REACH;
      p.y = heightAt(p.x,p.z);
      const id = p.maxRequest + 1, first = ok(r,p,'fillWater',args,id);
      assert.deepEqual(ok(r,p,'fillWater',args,id),first);
      assert.equal(p.massG-mass,500);
    }
    const old = r.exportSave(a);
    old.player.waterUsed[spring.id] = 6;
    const wrapped = wrapLegacy(old,'1.4.2',offline?3:4);
    const restored = Room.restore(parseSave(wrapped),()=>{},10000,{offline:true});
    const state = snapshot(restored.player,restored.room);
    assert.equal(state.waterSources.find(w=>w.id===spring.id).remainingHalf,0);
    assert.deepEqual(state.progress.passed,a.progress.passed);
  }
});
test('a 1.4.9 trek save retains the original eight rations and receipt', () => {
  const room = newRoom();
  const p = room.join({id:1, name:'行者'}, room.lastWall);
  ok(room, p, 'submitPurchase', {cart:{...PRESET_BY_ID.balanced.cart, food:8}});
  p.receipt.presetId = 'balanced';
  const payload = parseSave(wrapLegacy(room.exportSave(p), '1.4.9'));
  const {player} = Room.restore(payload, () => {}, 10000, {offline:true});
  assert.equal(player.derived.food, 8);
  assert.equal(player.massG, 13850);
  assert.deepEqual(player.receipt, p.receipt);
});
test('a 1.4.6 save keeps packed food but cannot claim more at camp',()=>{
  const room = newRoom(), player = add(room);
  const {x,z,index} = byId.camp2900;
  Object.assign(player, {x,z,y:heightAt(x,z)});
  const old = room.exportSave(player);
  old.player.claims = { [index]: 1 };
  const payload = parseSave(wrapLegacy(old, '1.4.6'));
  const restored = Room.restore(payload,()=>{},10000,{offline:true});
  const result = action(restored.room,restored.player,'claimSupply',{campIndex:index});
  assert.equal(result.ok,false);
  assert.deepEqual(restored.player.inventory,player.inventory);
  assert.equal(restored.room.exportSave(restored.player).player.claims,undefined);
});
test('snow refill with one free serving does not duplicate water, pit and rope rescue',()=>{
  const {r,a,b}=pair(),src=WATER_BY_ID['w-snow'];
  ok(r,a,'rope',{targetId:b.id,targetRun:b.runId});
  ok(r,b,'accept',{inviteId:b.invite.id});
  b.hazardFlags.pit={eventId:'pit',remainingSec:12};b.activity='trapped';
  assert.equal(brief(b,a).activity,'trapped');
  ok(r,a,'ropePull',{targetId:b.id,targetRun:b.runId});
  assert.equal(b.hazardFlags.pit,null);assert.equal(b.stats.ropeRescues,1);
  assert.equal(a.stats.rescueOthers,1);assert.equal(b.rescueLog.at(-1).kind,'ropeIn');
  Object.assign(b,{x:src.x,z:src.z,y:heightAt(src.x,src.z)});
  ok(r,b,'drink');
  const half=b.derived.waterServings, gas=b.derived.fuelUnits;
  assert.equal(action(r,b,'fillWater',{sourceId:src.id}).ok,false);
  assert.equal(b.derived.waterServings,half);assert.equal(b.derived.fuelUnits,gas);
  ok(r,b,'drink');const {waterServings,fuelUnits}=b.derived;
  ok(r,b,'fillWater',{sourceId:src.id});
  assert.equal(b.derived.waterServings,waterServings+2);assert.equal(b.derived.fuelUnits,fuelUnits-1);
  assert.equal(waterView(src,r.seed,b.waterUsed[src.id]).remainingHalf,src.capacityHalf-2);
});
test('forecast matches actual wear and guest insulation follows the host tent',()=>{
  const r=newRoom(),p=add(r),tent={tenant:p.id,ownerId:p.id,id:'t',x:p.x,z:p.z,durability:90,tentId:'tent',occupants:new Set()};
  r.tents.set(tent.id,tent);
  const f=tentForecast(tent,r.front,r.simSec,180);
  for(let i=0;i<720;i++) {r.simSec+=.25;r.advanceTents(.25)}
  assert.equal(f.site,terrainLabel(tent).label);
  assert.equal(f.left,Math.ceil(tent.durability-1e-8));
  const ctx={inTent:true,tentType:'alpineTent',storm:1,night:true};
  p.needs.temp=34;
  const rate=heatRate(p,ctx);
  assert.ok(rate>heatRate(p,{...ctx,tentType:'tent'}));
  const guest={...p,derived:{...p.derived,tentId:null}};
  assert.equal(heatRate(guest,ctx),rate);
});
for(const id of ['r-rockfall','r-down']){
  test('no hits on warning, beyond either edge or after the event '+id,()=>{
    const r=newRoom(),p=add(r);
    const ev=r.hazardPlan.find(e=>e.regionId===id);
    r.hazardPlan=[ev];
    const lane=rockLane(ev);
    const expose=()=>applyHazards(r,p,.25,r.envContext(p,.25));
    const health=p.needs.health;
    r.simSec=ev.start+ev.warningSec-.25;
    Object.assign(p,lanePoint(lane,0,0));
    assert.ok(inHazard(ev,p));
    assert.equal(expose().effects.hit,false);
    r.simSec+=.25;
    for(const [u,v] of [[0,lane.width+.3],[0,-lane.width-.3],[lane.reach+.1,0],[-lane.reach-.1,0]]){
      Object.assign(p,lanePoint(lane,u,v));
      assert.ok(nearHazard(ev,p));
      assert.equal(inHazard(ev,p),false);
      assert.equal(expose().effects.hit,false);
    }
    assert.equal(p.needs.health,health);
    Object.assign(p,lanePoint(lane,0,lane.width-.2));
    assert.equal(expose().effects.hit,true);
    assert.equal(expose().effects.hit,false);
    assert.equal(p.needs.health,health-15);
    const late=add(r);
    Object.assign(late,{x:p.x,z:p.z});
    r.simSec=ev.end;
    assert.ok(!applyHazards(r,late,.25,r.envContext(late,.25)).effects.hit);
  });
}
test('snowpit footprint, steady pace, partner activity and cooperative pull',()=>{
  const {r,a,b}=pair();
  const ev=r.hazardPlan.find(e=>e.regionId==='r-snowpit');
  r.hazardPlan=[ev];
  r.simSec=ev.start+ev.warningSec;
  Object.assign(a,{x:ev.x+pitRadius(ev)+1,z:ev.z});
  Object.assign(b,{x:a.x,z:a.z,lastMoveSim:r.simSec});
  ok(r,a,'rope',{targetId:b.id,targetRun:b.runId});
  ok(r,b,'accept',{inviteId:b.invite.id});
  const expose=()=>applyHazards(r,b,.25,r.envContext(b,.25));
  assert.ok(!inHazard(ev,b)&&nearHazard(ev,b));
  expose();assert.equal(b.hazardFlags.pit,null);
  b.x=ev.x+1;b.motion={steady:true};
  expose();assert.equal(b.hazardFlags.pit,null);
  b.motion.steady=false;
  expose();
  assert.equal(brief(b,a).activity,'trapped');
  assert.equal(snapshot(b,r).pit.remainingSec,12);
  ok(r,a,'ropePull',{targetId:b.id,targetRun:b.runId});
  assert.equal(b.hazardFlags.pit,null);
  assert.equal(a.rescueLog.at(-1).kind,'ropeOut');
  assert.equal(b.rescueLog.at(-1).kind,'ropeIn');
  expose();assert.equal(b.hazardFlags.pit,null);
});
test('stack IDs, item conservation, invalid quantities, full handover',()=>{
  const r=newRoom(),p=add(r),q=add(r);
  const initial=p.derived.food;
  const uid=p.inventory.find(i=>i.id==='food').uid;
  const target={targetId:q.id,targetRun:q.runId,uid};
  assert.equal(action(r,p,'transfer',{...target,qty:0}).ok,false);
  for (const qty of [1,1,initial-2])ok(r,p,'drop',{uid,qty});
  assert.ok(!p.inventory.some(i=>i.id==='food'));
  assert.equal(new Set(r.drops.map(o=>o.uid)).size,3);
  const payload=parseSave(wrapSave(r.exportSave(p)));
  const saved=Room.restore(payload,()=>{},10000,{offline:true});
  const take=(room,player)=>{for(const d of [...room.drops])ok(room,player,'pickup',{dropId:d.id})};
  take(saved.room,saved.player);take(r,p);
  assert.equal(saved.player.derived.food,initial);
  assert.equal(p.derived.food,initial);
  ok(r,p,'transfer',{...target,uid:p.inventory.find(i=>i.id==='food').uid,qty:initial});
  assert.ok(!p.inventory.some(i=>i.id==='food'));
  assert.equal(q.derived.food,2*initial);
});
test('repairable first save, corrupted mark and broken new input leave backup intact',()=>{
  const r=newRoom(),p=add(r),{m,store}=memory();
  ok(r,p,'setMark',{kind:'water',x:1,z:3});
  const data=r.exportSave(p);
  assert.ok(store.save('trek',data).ok);
  const saved=m.get(backupKey('trek'));
  assert.ok(saved);
  const bad=structuredClone(data);bad.room.marks[0].expiresSim=-1;
  assert.equal(store.save('trek',bad).ok,false);
  assert.equal(m.get(backupKey('trek')),saved);
  m.set(saveKey('trek'),JSON.stringify(wrapSave(bad)));
  assert.equal(store.load('trek').source,'backup');
  for (const key of ['drops','hazardPlan','front','marks','tents']) {
    const bad=structuredClone(data);
    delete bad.room[key];
    assert.throws(()=>parseSave(wrapSave(bad)),e=>e.code==='shape');
  }
});
test('first five seconds, rolling performance window, no hidden gaps and reset',()=>{
  const h=frameHistory(), draw={calls:80,triangles:52000},size={width:2560,height:1440};
  const addFrame=(n,ms)=>{for(let i=0;i<n;i++)h.record(ms,2,draw,size,2)};
  addFrame(50,100);addFrame(19400,10);
  const data=h.read();
  assert.equal(data.first5s.frames,50);
  assert.equal(data.first5s.worstMs,100);
  assert.equal(data.last30s.frames,3000);
  assert.equal(data.last30s.fps,100);
  assert.equal(data.spikes.length,0);
  addFrame(30,44);
  assert.equal(h.read().spikes.length,10);
  h.clear();assert.equal(h.read().first5s,null);
});
console.log('Route and interaction tests passed:',completed);
