// Sample the same collision code used by the player on the main and both alternate paths.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate} from './browser.mjs';
const browser=await launch();
const rows=[];
try{
 const tab=await open(browser,{width:960,height:640,quality:'0'});
 await start(tab,{wait:300});
 // Photo 37: the collision surface includes the visible summit stones.
 // Measure the top half-unit against the shoulder along and across the
 // approach. A flattened cap used to pass the terrain-only skyline test.
 const crest=await tab.evaluate(()=>{
   const points=[], {surface}=game.world.collision;
   let peak=-Infinity;
   const c=Math.cos(.65), s=Math.sin(.65);
   for(let i=-30;i<=30;i++)for(let j=-30;j<=30;j++){
     const x=i*.08, z=j*.08, y=surface(-41+x,1110+z);
     points.push({across:x*c-z*s,along:x*s+z*c,y});
     peak=Math.max(peak,y);
   }
   function span(depth,axis){
     const band=points.filter(p=>p.y>=peak-depth).map(p=>p[axis]);
     return Math.max(...band)-Math.min(...band);
   }
   return ['across','along'].map(axis=>({axis,tip:span(.5,axis),shoulder:span(1.4,axis)}));
 });
 for(const {axis,tip,shoulder} of crest){
   assert.ok(tip>0 && tip<.95 && tip<shoulder*.55, '金字塔峰顶应双向收尖 '+axis);
 }
 for (const q of ['0','1','2','3']) {
  await tab.locator('#qualityOptions button').nth(Number(q)).evaluate(btn=>btn.click());
  assert.equal(await tab.evaluate(()=>game.world.quality),Number(q));
  await tab.waitForTimeout(450);
  const report=await tab.evaluate(async()=>{
   const {trails,byId,routePointByDist}=await import('/shared/mountain.js');
   const {heightAt,BRIDGE,SUMMIT_FRAME,SHELTER,TEMPLE_COURTS}=await import('/shared/height.js');
   const {surface,resolve}=game.world.collision;
   const rows=[];
   for(const [id,line] of trails.entries()){
    const r={id,steps:0,blocked:0,maxShift:0,rockDelta:0,maxStep:0,examples:[]};
    for(const dir of [1,-1]){
     const from=dir===1?line[0][3]:line.at(-1)[3], to=dir===1?line.at(-1)[3]:line[0][3];
     let a=routePointByDist(from,line);
     for(let s=from;(to-s)*dir>0;){
       s=dir>0?Math.min(s+.36,to):Math.max(s-.36,to);
       const b=routePointByDist(s,line),y=surface(a.x,a.z),actor={pos:{...b,y},grounded:true};
       const floor=resolve(actor,a.x,a.z),d=Math.hypot(actor.pos.x-b.x,actor.pos.z-b.z);
       if(!Number.isFinite(floor+d))throw Error('non-finite ground');
       r.steps++;
       r.rockDelta=Math.max(r.rockDelta,Math.abs(surface(b.x,b.z)-heightAt(b.x,b.z)));
       r.maxStep=Math.max(r.maxStep,Math.abs(floor-y));
       r.maxShift=Math.max(r.maxShift,d);
       if(d>.002){
         r.blocked++;
         if(r.examples.length<5)r.examples.push([dir,s,b.x,b.z,d]);
       }
       a=b;
     }
    }
    rows.push(r);
   }
   // The summit lookout is off the main centreline. Exercise the turns
   // through both gates, to the left of the hut and along the cliff rail.
   const {x,z,yaw}=SUMMIT_FRAME,c=Math.cos(yaw),s=Math.sin(yaw);
   // A clear centreline alone can also mean missing walls. Check the
   // structures on either side of the passage and both bridge rails.
   function checkSolid(name,px,pz,clearance) {
     const rise=surface(px,pz)-heightAt(px,pz);
     if (!(rise>clearance)) throw Error(name+' has no collision at '+[px,pz]);
   }
   const point=([u,v])=>({x:x+u*c+v*s,z:z-u*s+v*c});
   const hut=point([.53,.41]), rail=point([-2.81,-3.12]);
   checkSolid('summit hut',hut.x,hut.z,.7);
   checkSolid('summit rail',rail.x,rail.z,.2);
   const {HIKER_HEIGHT}=await import('/js/player.js');
   const marker=point([-2.08,-14.45]), slab=point([-2.35,-14.29]);
   const ratio=(surface(marker.x,marker.z)-surface(slab.x,slab.z))/HIKER_HEIGHT;
   if (!(ratio>.48 && ratio<.69)) throw Error('Summit stone should be waist high: '+ratio);
   const anchor=game.scene.getObjectByName('拔仙台').userData.center;
   if (Math.hypot(anchor.x-marker.x,anchor.z-marker.z)>.1) throw Error('Summit label off peak');
   checkSolid('shelter',SHELTER.x+SHELTER.hut,SHELTER.z,.64);
   for (const [name,site] of Object.entries(TEMPLE_COURTS)) checkSolid(name,site.x,site.z,.7);
   for (const side of [-1,1]) {
     const u=side*(BRIDGE.width/2-.14);
     checkSolid('bridge rail',BRIDGE.x+u*Math.cos(BRIDGE.angle),BRIDGE.z-u*Math.sin(BRIDGE.angle),.38);
   }
   const gates=[[.17,10.13],[.29,8.86],[.425,5.72],[.45,3.07],[-2.27,2.38],
     [-2.35,-.59],[-2.18,-4.8],[-2.27,-7.86],[-2.34,-9.11],[-2.34,-11.22],
     [-2.17,-13.31],[-2.08,-14.092]];
   const path=[byId.summit,...gates.map(point)];
   let summitSteps=0;
   for (const way of [path,path.slice().reverse()]) {
     let prev=way[0];
     for(let i=1;i<way.length;i++) {
       const a=way[i-1],b=way[i],n=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.08);
       for(let j=1;j<=n;j++) {
         const x=a.x+(b.x-a.x)*j/n,z=a.z+(b.z-a.z)*j/n;
         const y=surface(prev.x,prev.z);
         const actor={pos:{x,z,y},grounded:true};
         const floor=resolve(actor,prev.x,prev.z);
         if(!Number.isFinite(floor)||Math.abs(floor-y)>.15||Math.hypot(actor.pos.x-x,actor.pos.z-z)>.002)
           throw Error('Summit obstruction at '+JSON.stringify([i,j,x,z]));
         prev={x,z};
         summitSteps++;
       }
     }
   }
   const {WATER_SOURCES,campSupplyList,withinReach}=await import('/shared/sites.js');
   for(const site of [...WATER_SOURCES,...campSupplyList('roam'),...campSupplyList('trek')]) {
     const road=routePointByDist(site.s), id=site.id||site.campId;
     for(const [from,to] of [[road,site],[site,road]]) {
       let prev=from;
       for(let i=1;i<=20;i++){
         const x=from.x+(to.x-from.x)*i/20,z=from.z+(to.z-from.z)*i/20;
         const actor={pos:{x,y:surface(prev.x,prev.z),z},grounded:true};
         const y=resolve(actor,prev.x,prev.z);
         if(Math.hypot(actor.pos.x-x,actor.pos.z-z)>.002 || Math.abs(y-heightAt(x,z))>.65)
           throw Error('Blocked supply path '+id);
         if(to===site && i===20 && !withinReach({x,y,z},site))throw Error('Unreachable supply '+id);
         prev={x,z};
       }
     }
   }
   return {summitSteps,markerToHiker:ratio,quality:document.querySelector('#quality').selectedOptions[0].textContent,rows,deck:surface(byId.brook.x,byId.brook.z)-BRIDGE.y};
  });
  rows.push(report);
  console.log(JSON.stringify(report));validate();
 }
 fs.mkdirSync('docs/tests/v14',{recursive:true});
 fs.writeFileSync('docs/tests/v14/collision.json',JSON.stringify(rows,null,2));
 for(const result of rows) {
   assert.ok(Math.abs(result.deck)<.05);
   for (const r of result.rows) {
     assert.ok(r.steps>1000);
     assert.equal(r.blocked,0,'Unexpected obstruction on line '+r.id);
     assert.ok(r.maxStep<.55,'Excessive step height');
     assert.ok(r.rockDelta<.4,'Unexpected rock in path');
   }
 }
 // A pre-rebuild save can place the player several units above the path.
 // Load it through Continue and check the first snapshot as well as motion.
 const legacy=await tab.evaluate(async()=>{
   const {wrapSave,saveKey}=await import('/shared/saves.js');
   const payload=game.room.exportSave(game.player);
   const {x,z}=payload.player;
   const floor=game.world.collision.surface(x,z);
   payload.player.y=floor+4;
   return {key:saveKey('trek'),file:JSON.stringify(wrapSave(payload)),x,z,floor};
 });
 await tab.addInitScript(({key,file})=>localStorage.setItem(key,file),legacy);
 await tab.reload();
 await tab.click('#continueBtn');
 await tab.waitForFunction(()=>game.run?.stage==='active');
 const resumed=await tab.evaluate(()=>{
   const {x,y,z}=game.player;
   return {x,y,z,grounded:game.motion.grounded,falls:game.player.stats.falls};
 });
 assert.deepEqual(resumed,{x:legacy.x,y:legacy.floor,z:legacy.z,grounded:true,falls:0});
 validate();
}finally{await browser.close()}
