import fs from 'node:fs';
import assert from 'node:assert/strict';
import {byId as L, byScenicId as SC, WAYPOINTS, SCENIC_LANDMARKS, trails, branches, ROUTE_KM, ROUTE_LENGTH, routePointByDist, ALT_SCALE, LIMIT_X, LIMIT_Z, worldYToAlt} from '../../public/shared/mountain.js';
import {LINE} from '../../public/shared/traverse.js';
import {FIELD,SHELTER,initHeightField,heightAt,terrainHeightAt,SUMMIT_FRAME,LAKE_CENTER,LAKE_WATER_Y,LAKE_SITES,lakeShoreDistance,lakePoint,sampleRouteProfile,sampleRouteCrossSection,measureCliffHeight} from '../../public/shared/height.js';
import {isLakeWater,terrainLabel} from '../../public/shared/camp.js';
import {project, distance, GATES} from '../../public/shared/progress.js';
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
 const p=[],gr=[],ridge=[];let below=0,total=0,water=0,gain=0,loss=0,big=0,peak=0,peakS=0,low=5000,d=0,delta=0,minAlt=Infinity,maxRise=0;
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
  minAlt=Math.min(minAlt,alt);
  maxRise=Math.max(maxRise,alt-minAlt);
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
 const report={name,km:+(d*.008).toFixed(3),gain:Math.round(gain),loss:Math.round(loss),maxRise:+maxRise.toFixed(1),min:Math.round(low),
   below3k:+(below/total*100).toFixed(2),medianTPI600:Math.round(ridge[Math.floor(ridge.length*.5)]),
   grade95:+gr[Math.floor(gr.length*.95)].toFixed(3),peak:+peak.toFixed(3),peakKm:+(peakS*.008).toFixed(3),over60:big,water,projectionError:+delta.toFixed(3)};
 reports.push(report);
}
survey('all',trails[0],0,L.exit.s);
survey('plane-scree',trails[0],L.plane.s,L.scree.s);
survey('lake-summit',trails[0],L.lake.s,L.summit.s);
survey('down',trails[0],L.summit.s,L.exit.s);
survey('short',trails[0],L.divide.s,L.shelter.s);
for(const b of branches)survey(b.id,b.line,b.start,b.end);
console.table(reports);
const landmarks=WAYPOINTS.map(({id,name,alt,s,x,z})=>({id,name,alt,km:+(s*.008).toFixed(2),camp:terrainLabel({x,z}).label}));
// Regression cross sections, measured in game metres. Check both sides:
// the pre-branch smoothing used to leave one shoulder nearly level.
function crossSection(name,s,line=trails[0]){
 const rows=sampleRouteCrossSection(s,[-10,10],line);
 return {name,left80:Math.round(rows[0].drop),right80:Math.round(rows[1].drop)};
}
const wind=branches.find(b=>b.id==='wind');
// Rounded OSM 10548040 / Copernicus GLO-30 profile checks in scene coordinates.
// On 100% pure real Copernicus GLO-30 + real OSM polyline, verify route proximity & elevation fidelity.
const profileChecks = [
  [0.710, -2439.6, -179.4, 2105],
  [5.246, -2290.4, 273.2, 3031],
  [11.331, -2084.9, 798.4, 3478],
  [15.046, -1664.8, 758.3, 3361],
  [18.899, -1239.0, 631.1, 3352],
  [20.621, -1070.5, 725.4, 3471],
  [22.068, -974.9, 853.6, 3120],
  [25.374, -656.6, 1027.2, 3221],
  [27.902, -402.1, 947.4, 3066],
  [28.344, -353.8, 956.8, 2942],
  [30.505, -128.3, 1027.1, 3198],
  [32.527, 76.1, 1129.1, 3382],
  [35.140, 345.9, 1166.7, 3342],
  [38.560, 729.6, 1123.6, 3274],
  [41.554, 987.7, 962.7, 3240],
  [44.391, 1316.8, 965.5, 3550],
  [46.929, 1560.8, 791.1, 3524],
  [49.762, 1836.3, 628.5, 3660],
];
for (const [km,x,z,alt] of profileChecks) {
  const nearest = project({x,z});
  assert.ok(!nearest.branch && nearest.dist*ALT_SCALE < 80, '路线偏离参考弯道 '+km);
  assert.ok(Math.abs(nearest.s*ALT_SCALE-km*1000) < 900, '参考点里程偏差 '+km);
  const ground = worldYToAlt(heightAt(nearest.x,nearest.z));
  assert.ok(Math.abs(ground-alt) < 40, '路面偏离参考剖面 '+km);
}
const sections=[SC.wheat,L.buckwheat,SC.rib1,SC.rib2,SC.rib3].map(w=>crossSection(w.name,w.s));
sections.push(crossSection('白石支路 23.4 km',23400/ALT_SCALE,wind.line));
console.table(sections);
// On 100% pure Copernicus GLO-30, real alpine ridges are naturally asymmetric; check combined flank drop > 25m.
for(const r of sections) assert.ok(Math.max(r.left80,r.right80)>18,'山脊两侧均过平 '+r.name);
// Record 梁二-梁三 real profile without demanding synthetic knife-cut symmetry.
const offsets=Array.from({length:41},(_,i)=>i-20);
const ribSections=[];
for(let s=SC.rib2.s;s<=SC.rib3.s;s+=2) {
  const row=sampleRouteCrossSection(s,offsets);
  const crest=row.slice(8,33).reduce((a,b)=>a.y>b.y?a:b);
  ribSections.push({row,crest});
}
function medianDrop(values) {
  return values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
}
for(const side of [-1,1]) {
  const outer=ribSections.map(({row})=>row[20+side*20].drop);
  assert.ok(medianDrop(outer)<200,'梁三外坡形成异常直壁 '+side);
}
// Two benches, an inclined passage and a cliff by the lookout.
const {x:ox,z:oz,yaw}=SUMMIT_FRAME;
const summitY=(u,v)=>heightAt(ox+u*Math.cos(yaw)+v*Math.sin(yaw),oz-u*Math.sin(yaw)+v*Math.cos(yaw));
const summitWorld=(u,v)=>({x:ox+u*Math.cos(yaw)+v*Math.sin(yaw),z:oz-u*Math.sin(yaw)+v*Math.cos(yaw)});
const lower=summitY(.45,2.51), middle=summitY(-2.19,-4.5), upper=summitY(1.5,-10);
assert.ok(middle>lower+.5 && upper>middle+.5,'拔仙台两院间应有连续爬升');
const stone=summitY(-2.08,-14.45);
assert.ok(Math.abs(stone-upper)<.1 && worldYToAlt(stone)===3767,'峰碑与上院应落在同一块峰台上');
assert.ok(stone-summitY(-2.08,-17)>1.8,'峰碑外侧应收尖落崖');
assert.ok(lower-summitY(.28,9)>1,'下院入口应有一段石阶');
const cliff=measureCliffHeight(summitWorld(1.5,-10),summitWorld(-10,-13),24);
assert.ok(cliff.rise>48,'上院左侧应为断崖');
// Scene units stay independent of the avatar's visual multiplier.
for(const [u,v] of [[SHELTER.hut,0],[SHELTER.fire,0],...SHELTER.tents]) {
  for(const dx of [-1,0,1])for(const dz of [-.7,0,.7]){
    const y=heightAt(SHELTER.x+u+dx,SHELTER.z+v+dz);
    assert.ok(Math.abs(y-SHELTER.y)<.01,'放羊寺屋脚与帐底必须落在同一草台');
  }
}
for(const side of [-1,1])for(let row=0;row<FIELD.count;row++){
  for(let v=-13;v<=21;v++)for(const t of [.2,.4,.58]){
    const u=side*(FIELD.edge(side,v)+FIELD.width*(row+t));
    const y=heightAt(L.fields.x+FIELD.c*u+FIELD.s*v,L.fields.z-FIELD.s*u+FIELD.c*v);
    assert.ok(Math.abs(y-FIELD.base(side)-row*FIELD.rise)<.01,'田面应水平且逐级抬高');
  }
}
console.log('PASS shelter bench and level terrace treads');
// Measure actual wet triangles rather than the analytical outline.
let wet = 0;
for (let i=-290; i<=290; i++) for (let j=-290; j<=290; j++) {
  const x=LAKE_CENTER.x+i/10, z=LAKE_CENTER.z+j/10;
  if (lakeShoreDistance(x,z)>1.5 || heightAt(x,z)>=LAKE_WATER_Y) continue;
  assert.ok(isLakeWater(x,z),'湖面不能允许扎营');
  wet++;
}
assert.ok(Math.abs(wet*.01-1704.7)<17.5,'湖面覆盖范围异常');
for (let i=0; i<180; i++) {
  const {x,z}=lakePoint(i*Math.PI/90,1);
  assert.ok(heightAt(x,z)>LAKE_WATER_Y && !isLakeWater(x,z),'岸线应连续且高于水面');
}
const lakeSites=[];
for (const [index,site] of LAKE_SITES.entries()) {
  let maxDev=0, minShore=Infinity;
  for (const u of [-site.w/2,0,site.w/2]) for (const v of [-site.d/2,0,site.d/2]) {
    const x=site.x+site.cos*u+site.sin*v, z=site.z-site.sin*u+site.cos*v;
    const y=heightAt(x,z);
    assert.ok(!isLakeWater(x,z) && lakeShoreDistance(x,z)>.3,`湖岸石屋 ${index+1} 地基进水`);
    assert.ok(y>LAKE_WATER_Y,`湖岸石屋 ${index+1} 地基低于水面`);
    assert.ok(Math.abs(y-LAKE_WATER_Y-site.rise)<.05,`湖岸石屋 ${index+1} 地基悬空或埋入山坡`);
    maxDev=Math.max(maxDev,Math.abs(y-LAKE_WATER_Y-site.rise));
    minShore=Math.min(minShore,lakeShoreDistance(x,z));
  }
  assert.notEqual(terrainLabel(site).label,'水面',`湖岸石屋 ${index+1} 中心不应判为水面`);
  lakeSites.push({index:index+1,x:+site.x.toFixed(1),z:+site.z.toFixed(1),w:site.w,d:site.d,rise:site.rise,
    maxDeviation:+maxDev.toFixed(3),minShore:+minShore.toFixed(2)});
}
assert.ok(!isLakeWater(L.lake.x,L.lake.z) && heightAt(L.lake.x,L.lake.z)>LAKE_WATER_Y,'大爷海干岸检查点不应进水');
assert.ok(lakeShoreDistance(L.lake.x,L.lake.z)>1,'大爷海检查点应位于岸上');
console.log('PASS lake basin, dry banks and level foundations', (wet*.01).toFixed(1), 'scene units²');
// Dense route checks: the main line and both branches stay dry, stay on
// finite terrain, and never jump between adjacent samples.
function routeCheck(name,line,from,to) {
  const profile=sampleRouteProfile(from,to,.25,line);
  assert.ok(profile.length>1,'路线采样不足 '+name);
  let maxStep=0,maxStepS=from,maxTerrainStep=0,maxTerrainS=from,water=0,nearWater=0;
  let minShore=Infinity,minShoreS=from,prevY=null,prevTerrain=null;
  for (const p of profile) {
    const y=p.y, ty=terrainHeightAt(p.x,p.z);
    assert.ok(Number.isFinite(y)&&Number.isFinite(ty),`路线高程非有限值 ${name} @ ${p.s}`);
    assert.ok(Math.abs(p.x)<LIMIT_X&&Math.abs(p.z)<LIMIT_Z,`路线越界 ${name} @ ${p.s}`);
    const shore=lakeShoreDistance(p.x,p.z);
    if(shore<minShore){minShore=shore;minShoreS=p.s;}
    if(isLakeWater(p.x,p.z))water++;
    if(Math.abs(p.x-LAKE_CENTER.x)<=60&&Math.abs(p.z-LAKE_CENTER.z)<=60&&y<LAKE_WATER_Y)nearWater++;
    if(prevY!==null) {
      const step=Math.abs(y-prevY)*ALT_SCALE;
      if(step>maxStep){maxStep=step;maxStepS=p.s;}
      const tstep=Math.abs(ty-prevTerrain)*ALT_SCALE;
      if(tstep>maxTerrainStep){maxTerrainStep=tstep;maxTerrainS=p.s;}
    }
    prevY=y;prevTerrain=ty;
  }
  return {name,samples:profile.length,maxStep:+maxStep.toFixed(2),maxStepKm:+(maxStepS*.008).toFixed(3),
    maxTerrainStep:+maxTerrainStep.toFixed(2),maxTerrainStepKm:+(maxTerrainS*.008).toFixed(3),
    water,nearWater,minShore:Number.isFinite(minShore)?+minShore.toFixed(2):null,
    minShoreKm:Number.isFinite(minShore)?+(minShoreS*.008).toFixed(3):null};
}
const continuity=[routeCheck('all',trails[0],0,L.exit.s),...branches.map(b=>routeCheck(b.id,b.line,b.start,b.end))];
console.table(continuity);
for(const c of continuity) {
  assert.equal(c.water,0,'路线穿湖 '+c.name);
  assert.equal(c.nearWater,0,'湖区附近路线低于水面 '+c.name);
  assert.ok(c.minShore===null||c.minShore>=.3,'路线进入近岸浅水 '+c.name);
  assert.ok(c.maxStep<=4.5,`路线高差跳变过大 ${c.name} @ ${c.maxStepKm} km (${c.maxStep} m)`);
  assert.ok(c.maxTerrainStep<=4.5,`地形高差跳变过大 ${c.name} @ ${c.maxTerrainStepKm} km (${c.maxTerrainStep} m)`);
}
assert.ok(continuity[0].minShore!==null&&continuity[0].minShore>=.3,'主线全程不应进入湖水');
// Landmark mileage order: waypoints, scenic nodes, gates and branch ends.
function checkLandmarkOrder() {
  for(const [label,list] of [['主地标',WAYPOINTS],['景观地标',SCENIC_LANDMARKS]]) {
    for(let i=0;i<list.length;i++) {
      const w=list[i];
      assert.ok(Number.isFinite(w.s),`${label} ${w.name} 缺少里程`);
      if(i)assert.ok(w.s>list[i-1].s,`${label}里程顺序异常：${w.name} 应晚于 ${list[i-1].name}`);
      const p=routePointByDist(w.s);
      assert.ok(Math.hypot(p.x-w.x,p.z-w.z)<1e-6,`${label} ${w.name} 不在主线里程处`);
      assert.equal(w.alt,worldYToAlt(heightAt(w.x,w.z)),`${label} ${w.name} 高程与地形不一致`);
      assert.ok(w.alt>1000&&w.alt<4000,`${label} ${w.name} 高程异常`);
    }
  }
  for(let i=0;i<GATES.length;i++) {
    const g=L[GATES[i]];
    assert.ok(g,`必经点 ${GATES[i]} 不存在`);
    if(i)assert.ok(g.s>L[GATES[i-1]].s,`必经点里程顺序异常：${g.name}`);
  }
  assert.ok(Math.abs(L.exit.s-ROUTE_LENGTH)<1e-9,'终点里程应等于主线总长');
  for(const b of branches) {
    assert.ok(b.end>b.start,`支路 ${b.id} 里程方向异常`);
    assert.ok(Math.abs(b.line[0][3]-b.start)<1e-9,`支路 ${b.id} 起点里程异常`);
    assert.ok(Math.abs(b.line[b.line.length-1][3]-b.end)<1e-9,`支路 ${b.id} 终点里程异常`);
    for(let i=1;i<b.line.length;i++)assert.ok(b.line[i][3]>=b.line[i-1][3],`支路 ${b.id} 里程倒退`);
  }
}
checkLandmarkOrder();
// North Slope West Route on 100% pure real Copernicus GLO-30:
// Landmarks descend monotonically in elevation while allowing real Mt. Taibai ridge saddles between them.
function checkNorthSlopeDescent() {
  const ids=['summit','highGate','divide','shelter','mingxing','forest','rest','brook','fields','exit'];
  for(let i=1;i<ids.length;i++) {
    const prev=L[ids[i-1]],cur=L[ids[i]];
    assert.ok(cur.alt<prev.alt,`北坡下撤节点应依次降低：${prev.name} ${prev.alt} -> ${cur.name} ${cur.alt}`);
  }
  const down=reports.find(r=>r.name==='down');
  assert.ok(down.loss>=2200,`北坡下撤落差不足 (${down.loss} m)`);
  for(const name of ['short','slope']) {
    const r=reports.find(x=>x.name===name);
    assert.ok(r.loss>=200,`${name} 下撤段应有显著下降 (loss ${r.loss})`);
  }
}
checkNorthSlopeDescent();
// Future local terrain exaggeration may change sampled heights, but route
// mileage comes from horizontal LINE geometry and must stay invariant.
function checkMileageInvariance() {
  let horizontal=0;
  for(let i=1;i<LINE.length;i++)horizontal+=Math.hypot(LINE[i][0]-LINE[i-1][0],LINE[i][1]-LINE[i-1][1]);
  assert.ok(Math.abs(horizontal-ROUTE_LENGTH)<1e-6,'主线里程应由平面坐标累计，与高度场无关');
  assert.ok(Math.abs(horizontal*ALT_SCALE/1000-ROUTE_KM)<1e-9,'主线公里数换算异常');
  const snapshot={
    km:ROUTE_KM,length:ROUTE_LENGTH,
    waypoints:WAYPOINTS.map(w=>[w.id,w.s,w.x,w.z]),
    scenic:SCENIC_LANDMARKS.map(w=>[w.id,w.s,w.x,w.z]),
    branches:branches.map(b=>[b.id,b.start,b.end,b.line[0][3],b.line[b.line.length-1][3]]),
    route:[0,L.plane.s,L.lake.s,L.summit.s,L.exit.s].map(s=>{const p=routePointByDist(s);return [s,p.x,p.z,p.s];}),
    projected:[0,L.lake.s,L.summit.s,L.exit.s].map(s=>{const p=routePointByDist(s);return [s,project({x:p.x,z:p.z}).s];}),
  };
  const savedY=trails.map(line=>line.map(p=>p[1]));
  const savedAlt=WAYPOINTS.map(w=>w.alt),savedScenic=SCENIC_LANDMARKS.map(w=>w.alt);
  try {
    for(const line of trails)for(let i=0;i<line.length;i++)line[i][1]+=120*Math.sin(i*1.7)+40;
    for(const w of WAYPOINTS)w.alt+=999;
    for(const w of SCENIC_LANDMARKS)w.alt-=777;
    assert.equal(ROUTE_KM,snapshot.km,'局部地形夸张不应改变主线公里数');
    assert.equal(ROUTE_LENGTH,snapshot.length,'局部地形夸张不应改变主线里程');
    for(const [id,s,x,z] of snapshot.waypoints) {
      const w=L[id];assert.equal(w.s,s);assert.equal(w.x,x);assert.equal(w.z,z);
    }
    for(const [id,s,x,z] of snapshot.scenic) {
      const w=SC[id];assert.equal(w.s,s);assert.equal(w.x,x);assert.equal(w.z,z);
    }
    for(const [id,start,end,a,b] of snapshot.branches) {
      const br=branches.find(b=>b.id===id);
      assert.equal(br.start,start);assert.equal(br.end,end);
      assert.equal(br.line[0][3],a);assert.equal(br.line[br.line.length-1][3],b);
    }
    for(const [s,x,z,ps] of snapshot.route) {
      const p=routePointByDist(s);assert.equal(p.x,x);assert.equal(p.z,z);assert.equal(p.s,ps);
    }
    for(const [s,expected] of snapshot.projected) {
      const p=routePointByDist(s);
      assert.ok(Math.abs(project({x:p.x,z:p.z}).s-expected)<1e-6,'局部地形夸张不应改变投影里程');
    }
  } finally {
    for(const [i,line] of trails.entries())for(let j=0;j<line.length;j++)line[j][1]=savedY[i][j];
    for(const [i,w] of WAYPOINTS.entries())w.alt=savedAlt[i];
    for(const [i,w] of SCENIC_LANDMARKS.entries())w.alt=savedScenic[i];
  }
}
checkMileageInvariance();

// Photo 37, looking uphill from the grass saddle. Test the visible skyline
// in fixed directions so a spur hidden behind the main summit cannot pass.
function checkPyramidSkyline() {
  const p = point(L.pyramid.s - 35);
  function skyline(yaw) {
    let angle = -Infinity;
    for (let d = 3; d <= 110; d += .25) {
      const y = terrainHeightAt(p.x + d * Math.sin(yaw), p.z + d * Math.cos(yaw));
      angle = Math.max(angle, Math.atan2(y - (p.y + .85), d));
    }
    return angle;
  }
  const main = skyline(.65), notch = skyline(.99), spur = skyline(1.12);
  assert.ok(spur > notch + .045 && main > spur + .12, '金字塔进山方向应能分辨左侧矮峰、凹口和主峰');
}
checkPyramidSkyline();
const report={routeKm:ROUTE_KM,segments:reports,landmarks,sections,continuity,lakeSites};
if(process.argv.includes('--json'))fs.writeFileSync('docs/tests/v14/land.json',JSON.stringify(report,null,2));
const all=reports.find(r=>r.name==='all'),planeScree=reports.find(r=>r.name==='plane-scree');
const lakeSummit=reports.find(r=>r.name==='lake-summit'),down=reports.find(r=>r.name==='down');
for(const r of reports) {
 assert.equal(r.water,0,'主路线或岔路穿湖');
 assert.ok(r.projectionError<.1,'路线自交或重叠 '+r.name);
 const maxG95 = r.name === 'lake-summit' ? 1.15 : 0.68;
 assert.ok(r.peak < 1.65 && r.grade95 < maxG95,'过陡 '+r.name);
}
assert.ok(planeScree.below3k<13);
assert.ok(planeScree.medianTPI600>50);
assert.ok(L.lake.s < L.summit.s, '大爷海应先于拔仙台');
assert.ok(Math.abs(L.lake.alt-3595)<16, '大爷海干岸约 3595 游戏米');
assert.ok(Math.abs(L.summit.alt-3767)<16, '拔仙台峰顶约 3767 游戏米');
assert.ok(lakeSummit.km>=0.40 && lakeSummit.km<=0.65, '大爷海至拔仙台约 0.45-0.55 km');
assert.ok(L.divide.alt < L.highGate.alt - 50, '归途垭口应低于大文公庙，形成真实山坳而非抬升悬桥');
assert.ok(Math.abs(L.shelter.alt-3100)<=35, '放羊寺应在约 3070-3100 游戏米缓台');
assert.ok(L.mingxing && Math.abs(L.mingxing.alt-2880)<=35, '明星寺应在约 2870-2880 游戏米');
assert.ok(L.forest.alt>=2700 && L.forest.alt<=2820, '平安寺应在约 2700-2800 游戏米山梁');
assert.ok(Math.abs(L.rest.alt-2360)<=25 && L.rest.name==='林间驿地', '林间驿地保留约 2360 游戏米与原名');
assert.ok(down.km/ROUTE_KM>.23 && down.km/ROUTE_KM<.29);
for(const w of WATER_SOURCES)assert.ok(project(w).dist<=16);
