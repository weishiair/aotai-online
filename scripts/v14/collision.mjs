// Sample the same collision code used by the player on the main and both alternate paths.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate} from './browser.mjs';
const browser=await launch();
const rows=[];
try{
 const tab=await open(browser,{width:960,height:640,quality:'0'});
 await start(tab,{wait:300});
 for (const q of ['0','1','2','3']) {
  await tab.locator('#qualityOptions button').nth(Number(q)).evaluate(btn=>btn.click());
  assert.equal(await tab.evaluate(()=>game.world.quality),Number(q));
  await tab.waitForTimeout(450);
  const report=await tab.evaluate(async()=>{
   const {trails,byId,routePointByDist}=await import('/shared/mountain.js');
   const {heightAt,BRIDGE,SUMMIT_FRAME}=await import('/shared/height.js');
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
   // through both gates, around the hut and past the board in both directions.
   const {x,z,yaw}=SUMMIT_FRAME,c=Math.cos(yaw),s=Math.sin(yaw);
   const gates=[[-.13,11],[-.13,7],[3.48,6],[3.48,0],[2.58,-4.5],[1.55,-9.4],
     [1.55,-11.32],[-3.63,-11.32],[-3.63,-16.3],[-3.25,-17.14]];
   const path=gates.map(([u,v])=>({x:x+u*c+v*s,z:z-u*s+v*c}));
   let summitSteps=0;
   for (const way of [path,path.slice().reverse()]) {
     let prev=way[0];
     for(let i=1;i<way.length;i++) {
       const a=way[i-1],b=way[i],n=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.08);
       for(let j=1;j<=n;j++) {
         const x=a.x+(b.x-a.x)*j/n,z=a.z+(b.z-a.z)*j/n;
         const actor={pos:{x,z,y:surface(prev.x,prev.z)},grounded:true};
         const floor=resolve(actor,prev.x,prev.z);
         if(!Number.isFinite(floor)||Math.hypot(actor.pos.x-x,actor.pos.z-z)>.002)
           throw Error('Summit obstruction at '+JSON.stringify([i,j,x,z]));
         prev={x,z};
         summitSteps++;
       }
     }
   }
   return {summitSteps,quality:document.querySelector('#quality').selectedOptions[0].textContent,rows,deck:surface(byId.brook.x,byId.brook.z)-BRIDGE.y};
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
     assert.ok(r.maxStep<.48,'Excessive step height');
     assert.ok(r.rockDelta<.4,'Unexpected rock in path');
   }
 }
}finally{await browser.close()}
