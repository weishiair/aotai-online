// Regression for overlapping keyboard listeners, dialog ownership and fall physics.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,viewAt,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/input';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
try {
 const tab=await open(browser,{width:1220,height:740,quality:'1'});
 tab.setDefaultTimeout(6500);
 await start(tab,{wait:250});
 const key=k=>tab.keyboard.press(k);
 const gameState=()=>tab.evaluate(()=>({
   flask:game.run.derived.waterServings,light:game.state.headlampOn,
   steady:game.state.steady,facing:game.state.yaw,trip:game.run.progress.passed.length,
   tent:game.run.tentId,x:game.state.pos.x,z:game.state.pos.z
 }));
 const clean=await gameState();
 for(const [open,selector] of [['j','#journal'],['c','#campDialog'],['?','#guideModal'],['Tab','#radialOverlay']]) {
   await key(open);await tab.waitForSelector(selector);
   for(const k of ['g','v','h','f','m','w','b'])await key(k);
   await tab.waitForTimeout(180);
   assert.equal(await tab.isVisible(selector),true,selector);
   assert.deepEqual(await gameState(),clean,selector+' leaked keys');
   assert.equal(await tab.isVisible('#mapOverlay'),false);
   assert.equal(await tab.isVisible('#handheldGps'),false);
   await key('Escape');await tab.waitForSelector(selector,{state:'hidden'});
 }
 await key('m');await tab.waitForSelector('#handheldGps');
 await key('Escape');await tab.waitForSelector('#handheldGps',{state:'hidden'});
 await key('Shift+M');await tab.waitForSelector('#mapOverlay');
 const zoom=()=>tab.evaluate(()=>game.mapView.getView().scale);
 const initial=await zoom();
 await key('=');
 assert.ok(Math.abs(await zoom()/initial-1.25)<1e-6,'map double zoom');
 await key('-');
 assert.ok(Math.abs(await zoom()/initial-1)<1e-6);
 await tab.click('[data-mark=meet]');
 await key('Escape');
 assert.ok(await tab.isVisible('#mapOverlay'),'first Esc only cancels pending mark');
 assert.equal(await tab.evaluate(()=>!!game.mapView._pendingMark),false);
 await key('Escape');assert.equal(await tab.isVisible('#mapOverlay'),false);
 await viewAt(tab,'camp2900',0);
 await tab.evaluate(()=>game.action('drop',{uid:game.player.inventory.find(i=>i.id==='food').uid,qty:1}));
 await tab.waitForSelector('#rescueBar[data-kind=pickup]');
 await key('p');await tab.waitForSelector('#rescueBar',{state:'hidden'});
 await key('Escape');await tab.waitForSelector('#rescueBar');
 console.log('PASS 4 dialogs, map zoom/Escape and scenic mode');
 await viewAt(tab,'village',9);
 // A stale slip should not contribute to the force of the NEXT landing.
 async function drop(height,stale) {
   await tab.evaluate(({height,stale})=>{
    const {localActor:a,state:s}=game;
    Object.assign(a,{vy:0,grounded:false,sliding:false,impact:stale,takeoff:s.pos.y+height,recover:0});
    s.pos.y+=height;
   },{height,stale});
 }
 await drop(3.1,3.6);
 await tab.waitForFunction(()=>game.player.stats.falls===1);
 const mild=await tab.evaluate(()=>[game.localActor.impact,game.localActor.fallLeft,game.player.injuries.length]);
 assert.ok(Math.abs(mild[0]-1.388)<.03,mild);
 assert.ok(mild[1]>1.6);assert.equal(mild[2],0);
 await key('m');await tab.waitForTimeout(220);
 assert.ok(await tab.evaluate(()=>game.localActor.fallLeft>0));
 await key('Escape');
 await tab.waitForFunction(()=>!game.localActor.fallLeft && game.room.simSec-game.player.lastFallSim>2.3);
 await drop(5.5,.2);
 await tab.waitForFunction(()=>game.player.stats.falls===2);
 assert.ok(await tab.evaluate(()=>game.player.injuries.some(i=>i.type==='fracture')));
 await tab.screenshot({path:dir+'/fall.jpg',quality:86});
 await tab.waitForFunction(()=>!game.localActor.fallLeft && game.room.simSec-game.player.lastFallSim>2.3);
 await drop(6.5,1.5);
 await tab.waitForSelector('#collapseOverlay');
 assert.equal(await tab.evaluate(()=>game.player.down?.cause),'fall');
 assert.equal(await tab.evaluate(()=>game.player.stats.falls),3);
 await tab.screenshot({path:dir+'/critical.jpg',quality:86});
 console.log('PASS 3 landings, fall lock across map, fracture and knockdown');
 validate();
}finally{await browser.close()}
