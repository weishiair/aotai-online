// Run in an archived checkout with the same replay/input driver on both revisions.
import fs from 'node:fs';
import {gzipSync} from 'node:zlib';
import {runEpisode} from '../v13/replay-v13.mjs';
import {WAYPOINTS, ALT_SCALE, branches, routePointByDist, ROUTE_LENGTH} from '../../public/shared/mountain.js';
import {surfaceHeightAt} from '../../public/shared/height.js';
import {project} from '../../public/shared/progress.js';
import {WATER_SOURCES, waterIsDry} from '../../public/shared/sites.js';
import {RULES_VERSION} from '../../public/shared/catalog.js';

const out=process.argv[2];
if (!out) throw Error('Usage: node scripts/v14/resupply.mjs OUTPUT_DIRECTORY');
fs.mkdirSync(out,{recursive:true});
const round=n=>+n.toFixed(2);
const save=(name,data)=>fs.writeFileSync(out+'/'+name+'.json',JSON.stringify(data,null,2)+'\n');
function profile(start,end,line) {
  let up=0,down=0,m=0,maxRise=0,maxFall=0,prev,grades=[];
  const steps=Math.ceil(end-start);
  for(let i=0;i<=steps;i++) {
    const p=routePointByDist(start+(end-start)*i/steps,line);
    p.y=surfaceHeightAt(p.x,p.z);
    if(prev) {
      const d=Math.hypot(p.x-prev.x,p.z-prev.z), rise=p.y-prev.y;
      up+=Math.max(0,rise); down+=Math.max(0,-rise); m+=d;
      if(d){grades.push(100*Math.abs(rise)/d);maxRise=Math.max(maxRise,100*rise/d);maxFall=Math.min(maxFall,100*rise/d)}
    }
    prev=p;
  }
  grades.sort((a,b)=>a-b);
  return {km:round(m*ALT_SCALE/1000),upM:round(up*ALT_SCALE),downM:round(down*ALT_SCALE),maxGrade:round(maxRise),minGrade:round(maxFall),gradeP95:round(grades[Math.floor(grades.length*.95)])};
}
const legs=WAYPOINTS.slice(1).map((w,i)=>({from:WAYPOINTS[i].id,to:w.id,...profile(WAYPOINTS[i].s,w.s)}));
let dry={};
for(const stove of [true,false]) {
  let longestKm=0,worstSeed,between,counts={};
  const gaps=legs.map(()=>[]);
  const sources=[...WATER_SOURCES].sort((a,b)=>a.s-b.s);
  for(let seed=1;seed<=1000;seed++) {
    let last={id:'start',s:0};
    for(const w of [...sources,{id:'exit',s:ROUTE_LENGTH}]) {
      if(waterIsDry(w,seed)){counts[w.id]=(counts[w.id]||0)+1;continue}
      if(!stove&&w.kind==='snow')continue;
      const km=(w.s-last.s)*ALT_SCALE/1000;
      if(km>longestKm){longestKm=km;worstSeed=seed;between=[last.id,w.id]}
      last=w;
    }
    // Peak distance since an available refill anywhere within each leg.
    let prior=0;
    for(let i=0;i<legs.length;i++){
      const from=WAYPOINTS[i].s,end=WAYPOINTS[i+1].s;
      let peak=0;
      for(const w of sources){
        if(w.s<=from || w.s>end || waterIsDry(w,seed) || (!stove && w.kind==='snow'))continue;
        peak=Math.max(peak,w.s-prior);prior=w.s;
      }
      gaps[i].push(Math.max(peak,end-prior)*ALT_SCALE/1000);
    }
  }
  dry[stove?'withFuel':'withoutFuel']={longestKm:round(longestKm),worstSeed,between,counts,
    legs:gaps.map((g,i)=>{
      const worstSeed=g.indexOf(Math.max(...g))+1;
      g.sort((a,b)=>a-b);
      return {to:legs[i].to,p50Km:round(g[499]),p95Km:round(g[949]),maxKm:round(g[999]),worstSeed};
    })};
}
save('terrain',{rules:RULES_VERSION,legs,branches:branches.map(b=>({id:b.id,...profile(b.start,b.end,b.line)})),dry});
const fields=['stamina','energy','hydration','satiety'];
const archive=[];
const seeds=(process.env.SEEDS||'263,811,1907').split(',').map(Number);
const alternate=process.env.ALTERNATE||false;
for(const startHour of [6+1/3,18]) for(const strategy of ['managed','ignore']) for(const seed of seeds) {
  for(const pack of ['roam','light','balanced','heavy','extreme']) {
    let i=0,prevDistance=0,previous,prevHp=100;
    const rows=Array(legs.length).fill(null);
    function sample(p,room,dt) {
      const s=project(p).s;
      while(i<legs.length-1 && s>=WAYPOINTS[i+1].s)i++;
      const values=fields.map(k=>round(p.needs[k]));
      const row=rows[i]??={to:legs[i].to,moveSec:0,stopSec:0,km:0,entry:previous || values,min:previous || values,exit:values,
        recovery:[0,0,0,0],lowSec:[0,0,0,0],healthLost:0,
        minWater:p.derived.waterServings,zeroHydrationSec:0,entryG:p.massG,minG:p.massG,maxG:p.massG};
      const delta=p.stats.distanceUnits-prevDistance;
      prevDistance=p.stats.distanceUnits;
      row[delta>.001?'moveSec':'stopSec']+=dt;
      row.km+=delta*ALT_SCALE/1000;
      for(let j=0;j<fields.length;j++){
        row.recovery[j]+=Math.max(0,values[j]-(previous?.[j] ?? values[j]));
        if(values[j]<20)row.lowSec[j]+=dt;
      }
      row.healthLost+=Math.max(0,prevHp-p.needs.health);
      prevHp=p.needs.health; previous=values;
      row.min=row.min.map((v,j)=>Math.min(v,values[j]));row.exit=values;
      row.minG=Math.min(row.minG,p.massG);row.maxG=Math.max(row.maxG,p.massG);row.exitG=p.massG;
      row.minWater=Math.min(row.minWater,p.derived.waterServings);
      if(p.needs.hydration<=0)row.zeroHydrationSec+=dt;
      row.stock=[p.derived.waterServings,p.derived.food,p.derived.fuelUnits];
    }
    const actions=[];
    function onAction(p,room,action,args,receipt) {
      if(!['eat','drink','melt','cook','fillWater','claimSupply','sleep','buildTent'].includes(action))return;
      actions.push({to:legs[i].to,sec:round(p.activitySec),action,target:args.sourceId??args.campIndex,
        added:receipt.water?.addedHalf??receipt.got,reason:receipt.reason??undefined});
    }
    const result=runEpisode({seed,mode:['extreme','roam'].includes(pack)?pack:'trek',pack,sample,onAction,strategy,startHour,alternate});
    delete result.computeMs;
    for(const row of rows)if(row){row.km=round(row.km);row.recovery=row.recovery.map(round);row.healthLost=round(row.healthLost)}
    const episode={fields,result,rows,actions,alternate:alternate||'main'};
    archive.push(JSON.stringify(episode));
    console.log(seed,strategy,startHour,pack,result.result,result.walkedKm,result.time,result.waterLeft,result.foodLeft,result.posFail);
  }
}

// Each compressed line is one complete episode, with nulls after an early ending.
fs.writeFileSync(out+'/episodes.jsonl.gz',gzipSync(archive.join('\n')+'\n',{level:9}));
