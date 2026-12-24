import fs from 'node:fs';
import assert from 'node:assert/strict';
import {byId as L, WAYPOINTS, trails, branches, ROUTE_KM, routePointByDist, ALT_SCALE, LIMIT_X,LIMIT_Z} from '../../public/shared/mountain.js';
import {initHeightField,heightAt} from '../../public/shared/height.js';
import {isLakeWater,terrainLabel} from '../../public/shared/camp.js';
import {project, distance} from '../../public/shared/progress.js';
import {WATER_SOURCES} from '../../public/shared/sites.js';
const data=fs.readFileSync('public/shared/pass-v14.bin');
await initHeightField(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
const reports=[];
function point(q,line) {
 const p=routePointByDist(q,line);
 p.y=heightAt(p.x,p.z);
 return p;
}
function survey(name,line,from,to) {
 const p=[],gr=[],ridge=[];let below=0,total=0,water=0,gain=0,loss=0,big=0,peak=0,peakS=0,low=5000,d=0,delta=0;
 for(let s=from;s<to;s+=.75) {
  const a=point(s,line),b=point(s+3,line);
  assert.ok(Math.abs(a.x)<LIMIT_X&&Math.abs(a.z)<LIMIT_Z&&Number.isFinite(a.y));
  const v=project(a);
  assert.ok(v.dist<.008);
  delta=Math.max(delta,Math.abs(v.s-s));
  if(isLakeWater(a.x,a.z))water++;
  const grade=Math.abs(b.y-a.y)/Math.max(.4,distance(a,b));
  if(grade>peak) {peak=grade;peakS=s;}
  if(grade>.6)big++;
  gr.push(grade);
  if(p.length) {
   const y=8*(a.y-p.at(-1).y);
   gain+=Math.max(0,y);
   loss+=Math.max(0,-y);
   d+=distance(a,p.at(-1));
  }
  const alt=a.y*8+2000;
  low=Math.min(low,alt);
  if(alt<3000) below++;
  let average=0;
  for(let i=0;i<16;i++) {
    const t=i*Math.PI/8;
    average+=heightAt(a.x+75*Math.cos(t),a.z+75*Math.sin(t))/16;
  }
  ridge.push((a.y-average)*ALT_SCALE);
  total++;
  p.push(a);
 }
 gr.sort((a,b)=>a-b);ridge.sort((a,b)=>a-b);
 const report={name,km:+(d*.008).toFixed(3),gain:Math.round(gain),loss:Math.round(loss),min:Math.round(low),
   below3k:+(below/total*100).toFixed(2),medianTPI600:Math.round(ridge[Math.floor(ridge.length*.5)]),
   grade95:+gr[Math.floor(gr.length*.95)].toFixed(3),peak:+peak.toFixed(3),peakKm:+(peakS*.008).toFixed(3),over60:big,water,projectionError:+delta.toFixed(3)};
 reports.push(report);
}
survey('all',trails[0],0,L.exit.s);
survey('plane-scree',trails[0],L.plane.s,L.scree.s);
survey('summit-lake',trails[0],L.summit.s,L.lake.s);
survey('down',trails[0],L.lake.s,L.exit.s);
survey('short',trails[0],L.divide.s,L.shelter.s);
for(const b of branches)survey(b.id,b.line,b.start,b.end);
console.table(reports);
const landmarks=WAYPOINTS.map(({id,name,alt,s,x,z})=>({id,name,alt,km:+(s*.008).toFixed(2),camp:terrainLabel({x,z}).label}));
const report={routeKm:ROUTE_KM,segments:reports,landmarks};
if(process.argv.includes('--json'))fs.writeFileSync('docs/tests/v14/land.json',JSON.stringify(report,null,2));
for(const r of reports) {
 assert.equal(r.water,0,'主路线或岔路穿湖');
 assert.ok(r.projectionError<.1,'路线自交或重叠 '+r.name);
 assert.ok(r.peak < .82 && r.grade95 < .48,'过陡 '+r.name);
}
assert.ok(reports[1].below3k<13);
assert.ok(reports[1].medianTPI600>50);
assert.ok(Math.abs(L.lake.alt-3590)<16);
assert.ok(reports[3].km/ROUTE_KM>.23 && reports[3].km/ROUTE_KM<.27);
for(const w of WATER_SOURCES)assert.ok(project(w).dist<=16);
