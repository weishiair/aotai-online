// Three choices at one reproducible fork. Initial positions and weather are
// fixtures. After that, follow either trail using only actions and locomotion.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {steer} from '../v14/input-step.mjs';
import {Room} from '../../public/shared/room.js';
import {PRESET_BY_ID} from '../../public/shared/catalog.js';
import {routePointByDist, byId as L, RIDGE_START, ALT_SCALE} from '../../public/shared/mountain.js';
import {heightAt} from '../../public/shared/height.js';
import {fork, distance, project} from '../../public/shared/progress.js';
import {evaluateCamp, terrainLabel} from '../../public/shared/camp.js';

const dt=.25, duration=260;
function fixture(){
  const room = new Room('trek',()=>{},10000,263);
  const a=room.join({id:1,name:'甲'},10000), b=room.join({id:2,name:'乙'},10000);
  const act=(p,action,args={})=>{
    const msg={action,runId:p.runId,requestId:p.maxRequest+1,...args};
    const r=room.action(p,msg,room.lastWall);
    assert.ok(r.ok, action+' '+r.reason);
    return true;
  };
  for(const [p,pack] of [[a,'teamA'],[b,'teamB']]) act(p,'submitPurchase',{cart:PRESET_BY_ID[pack].cart});
  act(a,'team',{targetId:b.id,targetRun:b.runId});
  act(b,'accept',{inviteId:b.invite.id});
  for(let ds=60;ds<200;ds+=5) {
    const p=routePointByDist(RIDGE_START+ds);
    Object.assign(a,{x:p.x,z:p.z,y:heightAt(p.x,p.z)});
    if(evaluateCamp(a,room).status==='risk') break;
  }
  const branchPos=fork[Math.round((fork.length-1)*.2)];
  Object.assign(b,{x:branchPos[0],y:branchPos[1],z:branchPos[2]});
  assert.equal(evaluateCamp(a,room).status,'risk');
  assert.equal(evaluateCamp(b,room).label,'背风山坳');
  Object.assign(a.needs,{energy:68,hydration:72,satiety:70,temp:36.2});
  Object.assign(b.needs,{energy:70,hydration:75,satiety:70,temp:36.4});
  room.simSec=60;
  const f=room.front,[west,east]=f.range;
  const u=Math.min(1,Math.max(0,(a.x-west)/(east-west)));
  const lag=f.delaySec*(f.direction===1?u:1-u);
  room.front={...f,phaseOffset:f.clearSec+f.warningSec-15-room.simSec+lag};
  assert.equal(room.weatherAt(a).phase,'warning');
  return {room,a,b,act};
}

function compare(choice){
  const {room,a,b,act}=fixture();
  const begin=room.simSec, initial=project(a).s, fuel=b.derived.fuelUnits;
  const send=(action,args)=>act(a,action,args);
  const target={targetId:b.id,targetRun:b.runId};
  const host={targetId:a.id,targetRun:a.runId};
  let onBranch=false, pledged=false, reached=false;
  let branchIndex=0, meetSec=null;
  if(choice==='wind') send('buildTent',{confirm:true});
  for(let i=0;i<duration/dt;i++){
    if(choice==='meet') {
      if(!onBranch && distance(a,L.plane)<6) onBranch=true;
      if(!onBranch) {
        steer(room,a,routePointByDist(Math.max(RIDGE_START,project(a).s-12)),dt,send,{steady:true});
      } else if(distance(a,b)>3 && !a.tentId && !a.task){
        while(branchIndex<fork.length-1 && distance(a,{x:fork[branchIndex][0],z:fork[branchIndex][2]})<5) branchIndex++;
        const [x,,z]=fork[branchIndex];
        steer(room,a,{x,z},dt,send,{steady:true});
      } else if(!a.tentId && !a.task){
        meetSec=room.simSec-begin;
        assert.equal(terrainLabel(a).label,'背风山坳');
        send('buildTent',{confirm:true});
        act(b,'assistBuild',host);
      } else if(a.tentId && !pledged) {
        send('tent',target);
        act(b,'accept',{inviteId:b.invite.id});
        act(b,'grantStove',host);
        send('cook',{targetId:a.id,stoveOwnerId:b.id});
        pledged=true;
      }
    }
    if(choice==='continue' && !reached) {
      const s=project(a).s;
      steer(room,a,routePointByDist(Math.min(L.saddle.s,s+20)),dt,send,{steady:true});
      reached=distance(a,L.saddle)<15;
    }
    room.tick(room.lastWall+dt*1000);
  }
  assert.equal(room.simSec-begin,duration);
  assert.ok(!a.down && !a.outcome);
  if(choice==='meet') {
    assert.ok(onBranch && meetSec>0 && pledged && a.tentId && a.tentId===b.tentId);
    assert.equal(a.stats.assistedBuilds,1);
    assert.equal(a.stats.cook,1);
    assert.equal(b.derived.fuelUnits,fuel-1);
  }
  if(choice==='wind') assert.ok(a.tentId && !b.tentId && a.stats.cook===0);
  if(choice==='continue') assert.ok(project(a).s>initial+120 && !a.tentId);
  const camp=room.tents.get(a.tentId);
  return {choice, meetSec, site:terrainLabel(a).label, elapsed:duration,
    temp:+a.needs.temp.toFixed(2),energy:Math.round(a.needs.energy),hydration:Math.round(a.needs.hydration),
    durability:+(camp?.durability??a.derived.tentDurability).toFixed(1),
    shared:!!(a.tentId && b.tentId===a.tentId), meals:a.stats.cook, sharedFuel:fuel-b.derived.fuelUnits,
    remainingToSaddleM:Math.round(Math.max(0,L.saddle.s-project(a).s)*ALT_SCALE),reached};
}
const rows=['wind','meet','continue'].map(compare);
assert.ok(rows[1].durability>rows[0].durability);
assert.ok(rows[2].remainingToSaddleM<rows[0].remainingToSaddleM);
const labels={wind:'原地强搭',meet:'折返白石支路会合',continue:'稳步赶往 2800 营地'};
const lines=[
  'F01 · 岔口决策对照 · 固定种子 263，预警剩 15 秒，同样装备和初始状态，分别模拟 210 秒',
  '甲携带高山帐篷，乙携带炉具。空余里程按主线投影折算，仅代表游戏场景。',
  '',
  '| 决定 | 体温 | 精力 | 水分 | 帐篷耐久 | 同帐 | 共用燃气 | 离 2800 营地 |',
  '|---|---:|---:|---:|---:|---|---:|---:|',
  ...rows.map(r=>'| '+[labels[r.choice],r.temp+'°C',r.energy,r.hydration,r.durability,r.shared?'是':'否',r.sharedFuel+' 格',r.remainingToSaddleM+' m'].join(' | ')+' |'),
  '',
  '折返组在第 '+rows[1].meetSec+' 秒会合，协助搭帐并使用同伴的炉具完成一餐。',
];
console.log(lines.join('\n'));
const out=new URL('../../docs/tests/v14/regression/',import.meta.url);
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(new URL('fork-comparison.txt',out),lines.join('\n')+'\n');
