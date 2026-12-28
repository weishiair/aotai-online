// v1.4 regression matrix. The driver submits only ordinary actions, movement
// and steering. It has no special stock, fast sleep, HP or weather overrides.
import {steer, walker} from '../v14/input-step.mjs';
import {Room} from '../../public/shared/room.js';
import {MODES, PRESET_BY_ID, ROAM_PRESET, LIMIT_G} from '../../public/shared/catalog.js';
import {routePointByDist, branches, byId, ALT_SCALE, worldYToAlt} from '../../public/shared/mountain.js';
import {distance, project, canFinish, goal} from '../../public/shared/progress.js';
import {evaluateCamp} from '../../public/shared/camp.js';
import {WATER_SOURCES, campSupplyList, waterView} from '../../public/shared/sites.js';

export function presetCart(pack) {
  if (pack === 'roam') return ROAM_PRESET.cart;
  if (!Object.hasOwn(PRESET_BY_ID,pack)) throw Error('unknown loadout ' + pack);
  return PRESET_BY_ID[pack].cart;
}

export function runEpisode({
  mode='trek', pack='balanced', strategy='managed', seed=263, startHour=MODES[mode].startTod*24,
  id=0, cart=null, maxSimSec=10800, alternate=false, verbose=false, sample=null, onAction=null,
}={}) {
  const room=new Room(mode,()=>{},10000,seed,{offline:false});
  const def=MODES[mode], managed=strategy==='managed', dt=.25;
  // A late start represents joining an already running room.
  const shift=startHour/24 - def.startTod;
  room.simSec=(Math.abs(shift)<1e-8 ? 0 : (shift+1)%1)*def.dayLen;
  room.lastDay=room.dayAt();
  const p=room.join({id:1,name:'回放者',color:'#e54f29'},room.lastWall);
  const failCounts={}, milestones={}, supplied=campSupplyList(mode);
  let req=0, camps=0, meals=0, foodEaten=0, waterDrunk=0, refills=0, repairs=0;
  let minTemp=37, lastS=0, stuck=0, posFail=null, packed=-Infinity, pitched=-Infinity;
  const log=(...line)=>{if (verbose) console.log(Math.round(p.activitySec), (project(p).s*ALT_SCALE/1000).toFixed(2),p.needs.temp.toFixed(2),Math.round(p.needs.energy),'E',p.derived.fuelUnits,'gas',...line)};
  const act=(action,extra={})=>{
    const r=room.action(p,{action,runId:p.runId,requestId:++req,...extra},room.lastWall);
    if (!r.ok) {
      const key=action+' '+r.reason;
      failCounts[key]=(failCounts[key]||0)+1;
    }
    onAction?.(p,room,action,extra,r);
    log(action,r.reason||'',room.weatherAt(p).phase,p.derived.tentDurability?.toFixed(0)||'—');
    return r.ok;
  };
  if(!act('submitPurchase',{cart:cart||presetCart(pack)})) throw Error(JSON.stringify(failCounts));
  const summary=()=>({time:Math.round(p.activitySec),water:p.derived.waterServings,food:p.derived.food,
    gas:p.derived.fuelUnits,energy:Math.round(p.needs.energy),health:Math.round(p.needs.health),temp:+p.needs.temp.toFixed(2)});

  let approach = null;
  function supplies() {
    approach = null;
    const n=p.needs;
    if(n.hydration<58 && p.derived.waterServings && act('drink')) waterDrunk++;
    if(!p.tentId && n.satiety<50 && p.derived.food && act('eat')) foodEaten++;
    if (p.tentId) return;
    for(const cs of supplied) {
      const point = cs.x === undefined ? byId[cs.campId] : cs;
      if ((p.claims[cs.campIndex]||0)>=cs.qty || distance(point,p)>16 || p.massG+200>LIMIT_G) continue;
      if (distance(point,p) <= .85) act('claimSupply',{campIndex:cs.campIndex});
      else approach = point;
      return;
    }
    if (p.derived.bottles*2 <= p.derived.waterServings || p.massG+500>LIMIT_G) return;
    for (const w of WATER_SOURCES) {
      if (distance(p,w)>16) continue;
      const stock=waterView(w,room.seed,p.waterUsed[w.id]||0).remainingHalf;
      if (!stock) continue;
      const d=p.derived;
      if(w.kind==='snow' && (!d.stove || d.fuelUnits<1 || d.bottles*2-d.waterServings<2 || stock<2 || p.massG+1000>LIMIT_G)) continue;
      if(distance(p,w)>.85) { approach=w; break }
      if(act('fillWater',{sourceId:w.id})) refills++;
      break;
    }
  }

  function camp(wx) {
    const t=room.tents.get(p.tentId);
    const n=p.needs,d=p.derived, hot=p.warmUntilSim>room.simSec, day=room.dayAt();
    const exposed=evaluateCamp(p,room).label==='暴露山脊';
    const storm=wx.phase!=='sunny', stay=room.simSec-pitched;
    if(managed) {
      if(t.durability<45 && d.repairs && act('repair',{uid:t.uid})) {repairs++; return}
      if(!hot && d.stove && d.fuelUnits && d.food &&
          (n.satiety<66 || (n.temp<35.8 && (storm||day.isNight))) && act('cook',{stoveOwnerId:p.id})) { meals++; return }
      if(n.satiety<54 && d.food && act('eat')) foodEaten++;
      if(d.stove && d.fuelUnits>1 && d.waterServings<=2 && d.bottles*2>=d.waterServings+2 &&
          p.massG+1000<=LIMIT_G && room.hasSnow(p) && act('melt',{stoveOwnerId:p.id})) return;
      if(d.stove && d.fuelUnits>1 && n.wet>.50 && act('dry',{stoveOwnerId:p.id})) return;
      const inj=p.injuries.find(i=>!i.treated);
      if(inj && d.kits && act('treat',{targetId:p.id,injuryId:inj.id})) return;
      const needRest=n.energy<42 || (storm && !exposed && n.energy<80) || (day.isNight && n.energy<63);
      if(needRest && n.hydration>16 && n.satiety>15 && (!storm || !exposed || t.durability>38)) {
        if(act('sleep',{hours:n.energy<28&&!exposed?2:1})) return;
      }
      // Wait out the front only if actually sheltered. A windward tent won't
      // survive a whole storm and must be packed while it is still intact.
      if(!exposed && storm && n.satiety>15 && n.hydration>15 && t.durability>27) return;
      if((n.temp<36.2 || (stay<16 && n.temp<36.9)) && t.durability>25 && stay<135) return;
    } else if(storm) return;
    if(act('packTent')) packed=room.simSec;
  }

  function decide() {
    const sim=room.simSec,n=p.needs,wx=room.weatherAt(p),d=p.derived;
    if(p.down || p.evac) {
      if(managed && !p.evac && d.sat) act('callEvac',{confirm:true,targetId:p.id,targetRun:p.runId});
      return;
    }
    if (p.task) {
      if(managed && p.task.kind==='sleep' && n.hydration<14 && d.waterServings) act('wake');
      return;
    }
    if(p.hazardFlags?.pit) {
      if(managed && n.stamina>=14) act('struggle');
      return;
    }
    for(const key of ['summit','lake']) if(p.progress.milestones[key] && !milestones[key]) milestones[key]=summary();
    if(canFinish(p.progress,p) && !p.tentId && !p.motion?.sliding) {
      if(act('finish')) milestones.home=summary();
      return;
    }
    if(managed) supplies();
    if(p.tentId) return camp(wx);
    const high=worldYToAlt(p.y)>2890, storm=wx.phase!=='sunny', cold=n.temp<35.3;
    const rest=n.energy<30 || (room.dayAt().isNight && n.energy<55);
    const advance=sim-packed;
    if(managed && mode!=='roam' && d.repairs && !d.tentId) {
      const broken=p.inventory.find(i=>['tent','alpineTent'].includes(i.id) && !i.deployed && i.durability<1);
      if(broken && act('repair',{uid:broken.uid})) {repairs++;return}
    }
    if(mode!=='roam' && d.tentId && ((managed && (cold || rest || (storm && high))) || (strategy==='campAlways' && storm))) {
      const ev=evaluateCamp(p,room);
      const sheltered=ev.status==='ok';
      const stop=sheltered ? advance>55 || n.temp<34.8 : (n.temp<34.6 || n.energy<21 || (rest && advance>210));
      if(ev.status!=='blocked' && (stop || strategy==='campAlways') && act('buildTent',{confirm:true})) {
        pitched=sim; camps++; return;
      }
    }
    const pr=project(p);
    const alt=alternate && branches.find(b=>(alternate === true || alternate === b.id) && pr.s>=b.start-12 && pr.s<b.end-10);
    const waypoint=goal(p.progress);
    const next=pr.s+Math.sign(waypoint.s-pr.s)*Math.min(4,Math.abs(waypoint.s-pr.s));
    const target=approach || routePointByDist(next,alt?.line);
    const a=walker(p);
    const steady=mode!=='roam' && managed && (a.danger>.25 || a.sliding || wx.phase==='storm' ||
      p.hazardEffects?.imbalanceMul>1.15);
    steer(room,p,target,dt,act,{stopAt:!!approach,steady,sprint:strategy==='rush'});
    if(Math.abs(pr.s-lastS)<.12) stuck+=dt; else {stuck=0;lastS=pr.s}
    if(stuck>75) posFail={s:pr.s,d:pr.dist,goal:goal(p.progress).name};
  }

  const started=performance.now();
  sample?.(p,room,0);
  while(!p.outcome && !posFail && room.simSec-p.startedSim<maxSimSec) {
    const before=room.simSec;
    decide();
    if(!p.outcome) room.tick(room.lastWall+dt*1000);
    sample?.(p,room,room.simSec-before);
    minTemp=Math.min(minTemp,p.needs.temp);
  }
  const r=p.result||{};
  return {
    id,mode,pack,strategy,seed,startHour:+startHour.toFixed(4),
    result:p.outcome||'timeout',reason:r.reason||p.outcome||'timeout',
    time:Math.round(p.activitySec),cycles:+(p.activitySec/def.dayLen).toFixed(2),milestones,
    routeStage:p.progress.stage,passed:p.progress.passed,alternatives:p.progress.alternatives,
    km:+(project(p).s*ALT_SCALE/1000).toFixed(2),walkedKm:+(p.stats.distanceUnits*ALT_SCALE/1000).toFixed(2),
    visited:p.progress.visited.length,minTemp:+minTemp.toFixed(2),endTemp:+p.needs.temp.toFixed(2),
    health:Math.round(p.needs.health), hydration:Math.round(p.needs.hydration),satiety:Math.round(p.needs.satiety),energy:Math.round(p.needs.energy),
    foodLeft:p.derived.food,waterLeft:p.derived.waterServings,fuelLeft:p.derived.fuelUnits,
    camps,meals,foodEaten,waterDrunk,refills,repairs,falls:p.stats.falls,downs:p.stats.downs,massG:p.massG,
    tentLeft:p.derived.tentDurability,posFail,computeMs:+(performance.now()-started).toFixed(1),
    failCounts:Object.keys(failCounts).length?failCounts:undefined,
  };
}
