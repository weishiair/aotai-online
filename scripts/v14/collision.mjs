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
   const {heightAt,BRIDGE}=await import('/shared/height.js');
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
   return {quality:document.querySelector('#quality').selectedOptions[0].textContent,rows,deck:surface(byId.brook.x,byId.brook.z)-BRIDGE.y};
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
