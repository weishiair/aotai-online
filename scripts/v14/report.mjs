// Browser fixtures for the end of a run. The independent walk.mjs is the complete input-based run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate} from './browser.mjs';
const out=process.env.OUT||'docs/tests/v14/report';
fs.mkdirSync(out,{recursive:true});
const browser=await launch();
try {
 for(const mobile of [false,true]){
   const tab=await open(browser,{mobile,width:mobile?390:1440,height:mobile?844:900,quality:'1'});
   const take=async name=>tab.screenshot({path:out+'/'+(mobile?'phone-':'desktop-')+name+'.jpg',quality:90});
   tab.setDefaultTimeout(9000);
   tab.on('dialog',d=>d.accept());
   await start(tab,{wait:350});
   await tab.evaluate(async()=>{
     const {WAYPOINTS,byId,ROUTE_SAMPLES,headingAt,routePointByDist}=await import('/shared/mountain.js');
     const {visit}=await import('/shared/progress.js');
     const {heightAt}=await import('/shared/height.js');
     const {player:p,room:r}=game;
     for(const w of WAYPOINTS.slice(0,-1)) {
       r.simSec=p.activitySec=w.s*.274;
       visit(p.progress,w,r.dayAt());
     }
     const s=byId.exit.s-10,pt=routePointByDist(s);
     Object.assign(p,{x:pt.x,z:pt.z,y:heightAt(pt.x,pt.z),ry:headingAt(s)});
     r.simSec=p.activitySec=s*.274;
     p.stats.distanceUnits=s;
     p.routeTrace=ROUTE_SAMPLES.filter((_,i)=>i%5===0).map(([x,y,z])=>[x,z]);
     visit(p.progress,p,r.dayAt());
     game.accept(game.snapshot(p,r),{initial:true});
     game.state.ry=game.state.yaw=p.ry;
     game.maybeSaveNow('位置检查点');
   });
   await tab.waitForSelector('#stationPrompt');
   await tab.waitForTimeout(550);
   await take('station');
   assert.equal(await tab.evaluate(()=>game.run.outcome),null);
   await tab.reload();
   await tab.click('#continueBtn');
   await tab.waitForSelector('#stationPrompt');
   assert.equal(await tab.evaluate(()=>game.run.outcome),null);
   if(mobile) await tab.tap('#reportHome');else await tab.keyboard.press('f');
   await tab.waitForSelector('#finishOverlay');
   await tab.waitForTimeout(350);
   assert.equal(await tab.innerText('#finishTitle'),'平安出山');
   assert.match(await tab.innerText('#finishLoadout'),/均衡自给/);
   assert.equal(await tab.locator('#tripSeals .done').count(),3);
   assert.equal(await tab.evaluate(()=>game.room.entries.length),1);
   await take('finish');
   await tab.click('#finishClose');
   await tab.click('#returnToReport');await tab.waitForSelector('#finishOverlay');
   await tab.click('#cardBtn');
   await tab.waitForSelector('#keepsake[open]');await tab.waitForTimeout(200);
   await take('card');
   const snap=()=>tab.evaluate(()=>document.querySelector('#postcard').toDataURL());
   const png=await snap();
   assert.ok(png.length>40000);
   const [download]=await Promise.all([tab.waitForEvent('download'),tab.click('#download')]);
   const savedAs=out+'/'+(mobile?'phone':'desktop')+'-keepsake.png';
   await download.saveAs(savedAs);
   assert.equal(fs.readFileSync(savedAs).subarray(1,4).toString(),'PNG');
   await tab.click('#keepsake .modal-close');
   const after=await tab.evaluate(()=>['save','backup'].map(slot=>JSON.parse(localStorage.getItem('aotai-v14-'+slot+':trek')).payload.player));
   assert.equal(after[0].outcome,'home');assert.equal(after[1].outcome,'home');
   assert.ok(after[0].progress.milestones.summit.simSec>=after[0].progress.milestones.lake.simSec);
   assert.ok(after[0].progress.milestones.home.simSec>=after[0].progress.milestones.summit.simSec);
   await tab.reload();
   await tab.waitForSelector('#reviewSave');
   assert.equal(await tab.isVisible('#continueBtn'),false);
   await tab.click('#reviewSave');await tab.waitForSelector('#keepsake[open]');
   assert.ok((await snap()).length>40000);
   assert.equal(await tab.evaluate(()=>!!game.run),false);
   assert.equal(await tab.evaluate(()=>document.body.scrollWidth>innerWidth+1),false);
   validate();
   console.log('PASS',mobile?'mobile':'desktop','station reload, explicit finish, report, PNG download, read-only review');
   await tab.close();
 }
}finally{await browser.close()}
