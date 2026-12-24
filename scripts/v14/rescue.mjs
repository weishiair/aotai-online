// Deliberate fall action is the room fixture. All recovery actions use the visible UI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/rescue';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
const shot=async(tab,id)=>{
  await tab.waitForTimeout(400);validate();
  await tab.screenshot({path:dir+'/'+id+'.jpg',quality:88});
};
async function fall(tab){
  await tab.evaluate(()=>game.action('fall'));
  await tab.waitForSelector('#collapseOverlay');
}
try{
 const a=await open(browser,{width:1120,height:720,quality:'0'});
 const b=await open(browser,{width:1120,height:720,quality:'0'});
 for(const t of [a,b]){t.setDefaultTimeout(8500);t.on('dialog',d=>d.accept())}
 await start(a,{online:true,name:'队长',preset:'teamA',wait:300});
 await start(b,{online:true,name:'队员',preset:'teamB',wait:300});
 await b.waitForFunction(()=>game.remotes.size>0);
 await fall(a);
 await b.waitForSelector('#rescueBar[data-kind="rescue"]');
 await b.keyboard.press('f');
 await a.waitForFunction(()=>!game.run.down && game.run.stats.lifted===1);
 await b.waitForFunction(()=>game.run.derived.kits===0 && game.run.stats.rescueOthers===1);
 await fall(a);
 await b.waitForFunction(()=>[...game.remotes.values()].some(r=>!!r.t.down));
 await b.keyboard.press('j');await b.click('[data-journal-tab="coop"]');
 await b.click('#satelliteBtn');
 await a.waitForFunction(()=>!!game.run.evac);
 await b.waitForFunction(()=>!game.run.derived.sat);
 await shot(a,'pending');
 assert.match(await a.innerText('#collapseCount'),/撤离倒计时/);
 for(const id of ['#sendBack','#giveUpBtn','#evacSelfBtn','#waitDownBtn'])assert.ok(!await a.locator(id).isVisible());
 assert.ok((await a.evaluate(()=>game.run.evac.remainingSec))>20);
 console.log('PASS F rescue, one kit and teammate evacuation accepted');

 const solo=await open(browser,{width:390,height:844,mobile:true,quality:'0'});
 solo.setDefaultTimeout(8500);
 await start(solo,{mode:'roam',wait:250});
 for(const touch of [true,false]){
   await fall(solo);
   if(touch){await shot(solo,'immediate');await solo.tap('#sendBack')}
   else await solo.keyboard.press('Space');
   await solo.waitForFunction(()=>game.run.stage==='active'&&!game.run.down,null,{timeout:1800});
 }
 assert.equal(await solo.evaluate(()=>game.run.rescueLog.length),2);
 await solo.close();
 console.log('PASS roam rescue tap and space delivered before timeout');

 const single=await open(browser,{width:1060,height:700,quality:'0'});
 single.on('dialog',d=>d.accept());
 await start(single,{preset:'light',wait:300});
 await fall(single);
 await single.click('#evacSelfBtn');
 await single.waitForFunction(()=>game.run.evac);
 await single.waitForTimeout(600);
 await single.reload();
 await single.click('#continueBtn');
 // A freshly loaded tab may still be warming its shaders.
 await single.waitForFunction(()=>game.run?.evac);
 assert.equal(await single.evaluate(()=>game.run.derived.sat),false);
 await shot(single,'resume');
 console.log('PASS saved evacuation resumes without consuming a second device');
 for(const page of [a,single]){
   await page.waitForSelector('#finishOverlay',{timeout:37000});
   assert.equal(await page.evaluate(()=>game.run.outcome),'evacuated');
   assert.equal(await page.innerText('#finishTitle'),'救援撤离');
 }
 validate();
 console.log('PASS real-clock evacuation completion and countdown');
} finally{await browser.close()}
