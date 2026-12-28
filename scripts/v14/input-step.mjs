// Headless input driver. Keep the same foothold state between ticks. One
// side-effect-free prediction at <=50 ms per frame, one accepted position
// sample at the end. Does not teleport or override needs / hazards / progress.
import {initHeightField, heightAt, surfaceHeightAt} from '../../public/shared/height.js';
import {readFileSync} from 'node:fs';
import {stepLocomotion} from '../../public/shared/locomotion.js';
import {footing} from '../../public/shared/movement.js';
import {restrictions} from '../../public/shared/needs.js';

const grid=readFileSync(new URL('../../public/shared/pass-v14.bin',import.meta.url));
await initHeightField(grid.buffer.slice(grid.byteOffset,grid.byteOffset+grid.byteLength));
const actors=new WeakMap();

export function walker(p) {
  if (!actors.has(p)) actors.set(p,{ v13:true, ...footing(), pos:{}, loadout:{speedMul:1,coldMul:1} });
  return actors.get(p);
}

export function steer(room,p,aim,dt,act,{steady=false,sprint=false,stopAt=false}={}) {
  const a=walker(p), n=p.needs, wx=room.weatherAt(p);
  const limits=restrictions(p);
  const dx=aim.x-p.x, dz=aim.z-p.z, len=Math.hypot(dx,dz)||1;
  Object.assign(a.pos,{x:p.x,y:p.y,z:p.z});
  Object.assign(a,{
    mode:room.mode,derived:p.derived,tool:p.derived.poles?'poles':'none',
    stamina:n.stamina, fatigue:100-n.energy, tempStage:n.tempStage, wet:n.wet, needs:n, injuries:p.injuries,
    injury:p.injuries.some(i=>['sprain','fracture'].includes(i.type)&&!i.treated)?1:0,steady,
    restrictions:limits,shoeGripMul:limits.shoeGrip,lock:p.lock || n.stamina <= 0,
    hazardEffects:p.hazardEffects,assisted:p.assisted,carryingId:p.carryingId,
  });
  const substeps=Math.ceil(dt/.05);
  const input={x:dx/len,z:dz/len,sprint:sprint&&!steady&&n.stamina>35};
  const ctx={dt:dt/substeps,heightAt,surfaceHeightAt,storm:wx.intensity};
  for (let i=0;i<substeps;i++) {
    if (stopAt && Math.hypot(a.pos.x-aim.x,a.pos.z-aim.z)<.7) break;
    const events=stepLocomotion(a,input,ctx);
    for (const ev of events) {
      if (ev.type==='fall') act('slipFall',{severity:ev.severity,critical:ev.critical});
      else if (ev.type==='fallSettle') act('slipFall',{severity:ev.severity,settle:true});
    }
    if (p.down) return;
  }
  return room.pos(p,{runId:p.runId, ...a.pos,ry:Math.atan2(dx,dz),sprint:a.sprinting,steady,slope:a.lastSlope,sliding:a.sliding},room.lastWall);
}
