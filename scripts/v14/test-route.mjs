// Unit/boundary fixtures only. Unlike walk.mjs, these set positions and
// statuses deliberately in order to test invalid sequences and edge cases.
import assert from 'node:assert/strict';
import './input-step.mjs';
import {frameHistory} from '../../public/js/frame-history.js';
import {Room,brief,snapshot} from '../../public/shared/room.js';
import {PRESET_BY_ID} from '../../public/shared/catalog.js';
import {MAP_VERSION,WAYPOINTS,byId,branches,ROUTE_KM} from '../../public/shared/mountain.js';
import {GATES,visit,stamp,goal,canFinish,formatStamp,project} from '../../public/shared/progress.js';
import {v13Day} from '../../public/shared/weather.js';
import {rockLane,lanePoint,nearHazard,inHazard,pitRadius} from '../../public/shared/hazard-shape.js';
import {applyHazards} from '../../public/shared/hazards.js';
import {heatRate} from '../../public/shared/needs.js';
import {tentForecast,terrainLabel} from '../../public/shared/camp.js';
import {waterView,WATER_BY_ID} from '../../public/shared/sites.js';
import {SaveStore,wrapSave,parseSave,saveKey,backupKey} from '../../public/shared/saves.js';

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
test('33 landmarks, ordered gates and return leg',()=>{
  assert.equal(WAYPOINTS.length,33);assert.equal(GATES.length,16);
  assert.ok(ROUTE_KM>69 && ROUTE_KM<70);
  assert.ok(byId.lake.s>byId.summit.s && byId.exit.s-byId.lake.s>2000);
  const r=newRoom(),p=add(r);
  for(const id of [...GATES].reverse()) visitOne(r,p,id);
  assert.deepEqual(p.progress.passed,[GATES[0]]);
  assert.equal(goal(p.progress).id,GATES[1]);
  assert.equal(action(r,p,'finish').ok,false);
  for(const w of WAYPOINTS) {
    visitOne(r,p,w.id);
    if(['summit','lake'].includes(w.id)) {
      assert.ok(p.progress.milestones[w.id]);assert.ok(!p.outcome);
      assert.equal(action(r,p,'finish').ok,false);
    }
  }
  assert.deepEqual(p.progress.passed,GATES);
  assert.equal(p.progress.visited.length,33);
  assert.equal(p.progress.stage,'station');
  visitOne(r,p,'forest');
  assert.equal(action(r,p,'finish').ok,false);
  visitOne(r,p,'exit');assert.ok(canFinish(p.progress,p));
  assert.equal(r.entries.length,0);
});
test('both branches stamp correctly without bypassing the rejoin gate',()=>{
  const r=newRoom(),p=add(r);
  for(const id of GATES){
    const b=branches.find(b=>b.end===byId[id].s);
    if(b){
      const [x,,z]=b.line[Math.floor(b.line.length/2)];
      assert.equal(project({x,z}).branchId,b.id);
      visit(p.progress,{x,z},r.dayAt());
      assert.ok(p.progress.alternatives[b.id]);assert.equal(goal(p.progress).id,id);
    }
    visitOne(r,p,id);
  }
  assert.deepEqual(p.progress.alternatives,{wind:true,slope:true});
  ok(r,p,'finish');assert.equal(p.outcome,'home');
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
test('midnight, per-mode times and decimal boundaries',()=>{
  assert.equal(formatStamp(stamp(v13Day('trek',0))),'第1天 06:20');
  assert.equal(formatStamp(stamp(v13Day('trek',794.99))),'第1天 23:59');
  assert.equal(formatStamp(stamp(v13Day('trek',795))),'第2天 00:00');
  assert.equal(formatStamp(stamp(v13Day('roam',600))),'第2天 06:20');
});
test('strict map and milestone checks, two terminal slots, backup recovery',()=>{
  const {store,m}=memory(),r=newRoom(),p=add(r);arrive(r,p);
  const initial=r.exportSave(p);
  assert.ok(store.save('trek',initial).ok);
  const v=wrapSave(initial);
  assert.equal(v.mapVersion,MAP_VERSION);
  assert.throws(()=>parseSave({...v,mapVersion:'old'}),e=>e.code==='map');
  for(const corrupt of [
    g=>{g.passed[3]='lake'},g=>{g.visited.pop()},g=>{delete g.milestones.lake},
    g=>{g.alternatives.fake=true},g=>{g.milestones.lake.day++},g=>{g.milestones.summit.minute++},
    g=>{g.milestones.lake.simSec=1e6},g=>{g.milestones.summit.minute=1440},g=>{g.stage='home'},
  ]) {
    const bad=structuredClone(initial);
    corrupt(bad.player.progress);
    assert.throws(()=>parseSave(wrapSave(bad)),e=>e.code==='route');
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
test('snow refill with one free serving does not duplicate water, pit and rope rescue',()=>{
  const {r,a,b}=pair(),src=WATER_BY_ID['w-snow'];
  ok(r,a,'rope',{targetId:b.id,targetRun:b.runId});
  ok(r,b,'accept',{inviteId:b.invite.id});
  b.hazardFlags.pit={eventId:'pit',remainingSec:12};b.activity='trapped';
  assert.equal(brief(b,a).activity,'trapped');
  ok(r,a,'ropePull',{targetId:b.id,targetRun:b.runId});
  assert.equal(b.hazardFlags.pit,null);assert.equal(b.stats.ropeRescues,1);
  assert.equal(a.stats.rescueOthers,1);assert.equal(b.rescueLog.at(-1).kind,'ropeIn');
  Object.assign(b,{x:src.x,z:src.z});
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
