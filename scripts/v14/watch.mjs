// Both browsers start normally. Leave one player at the gate, walk the other
// beyond the spawn draw distance, then check the spectator camera follows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/watch';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
const shot=(tab,id)=>tab.screenshot({path:dir+'/'+id+'.jpg',quality:89});
try{
 const a=await open(browser,{width:1160,height:680,quality:'1'});
 const b=await open(browser,{width:960,height:640,quality:'0'});
 for(const t of [a,b])t.setDefaultTimeout(8000);
 for(const [p,name] of [[a,'观山'],[b,'寻路']])await start(p,{name,online:true,mode:'roam',wait:400});
 await a.waitForFunction(()=>game.remotes.size===1);
 await a.evaluate(()=>{const t=[...game.remotes.values()][0].t;game.action('team',{targetId:t.id,targetRun:t.runId})});
 await b.waitForFunction(()=>game.run.invite);
 await b.evaluate(()=>game.action('accept',{inviteId:game.run.invite.id}));
 await a.waitForFunction(()=>game.run.team);
 // The new ascent bends twice before the spectator distance threshold.
 // Use the same drag input as the journey runner to stay on the trail.
 await b.evaluate(async()=>{
   const {project}=await import('/shared/progress.js');
   const {routePointByDist}=await import('/shared/mountain.js');
   window.steerTimer=setInterval(()=>{
     const {pos,yaw}=game.state;
     const target=routePointByDist(project(pos).s+5);
     const delta=Math.atan2(target.x-pos.x,target.z-pos.z)-yaw;
     const turn=Math.atan2(Math.sin(delta),Math.cos(delta));
     const canvas=game.renderer.domElement;
     for(const [type,x] of [['pointerdown',450],['pointermove',450-turn/.0045],['pointerup',450]])
       canvas.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:320,buttons:type==='pointerup'?0:1,pointerId:251,bubbles:true,pointerType:'mouse'}));
   },100);
 });
 await b.keyboard.down('Shift');await b.keyboard.down('w');
 await a.waitForTimeout(480);await shot(a,'depart');
 await a.waitForFunction(()=>[...game.remotes.values()][0].t.mv===2);
 const capped=await a.evaluate(()=>{
  const h=[...game.remotes.values()][0].hiker;
  return h.tag.scale.x * innerHeight *game.camera.projectionMatrix.elements[5] / (2*game.camera.position.distanceTo(h.root.position));
 });
 assert.ok(capped<130 && capped>0);
 await a.evaluate(()=>game.action('withdraw',{confirm:true}));
 await a.waitForSelector('#spectateBtn');
 await a.click('#spectateBtn');
 await a.waitForSelector('#watching');
 const prev=await a.evaluate(()=>({x:game.run.x,z:game.run.z,food:game.run.derived.food}));
 await a.keyboard.press('g');await a.keyboard.press('f');await a.keyboard.down('w');
 await a.waitForFunction(()=>{
   const h=[...game.remotes.values()][0].hiker;
   return h.root.position.distanceTo(game.state.pos)>244;
 },null,{timeout:37000});
 await b.evaluate(()=>clearInterval(window.steerTimer));
 await b.keyboard.up('w');await b.keyboard.up('Shift');
 await a.keyboard.up('w');await a.waitForTimeout(850);
 validate();
 const result=await a.evaluate(()=>{
   const r=[...game.remotes.values()][0],h=r.hiker;
   return {visible:h.root.visible,tag:h.tag.visible,camera:game.camera.position.distanceTo(h.root.position),
    weather:game.world.weather.mix,positionError:h.root.position.distanceTo(r.t),
    separation:h.root.position.distanceTo(game.state.pos),
    own:{x:game.run.x,z:game.run.z,food:game.run.derived.food}};
 });
 await shot(a,'watch');
 assert.deepEqual(result.own,prev);
 assert.ok(result.visible && !result.tag && result.separation>230 && result.camera<13 && result.positionError<.4);
 assert.match(await a.innerText('#watchName'),/寻路/);
 assert.match(await a.innerText('#watchStatus'),/体温/);
 await a.keyboard.press('Escape');await a.waitForSelector('#finishOverlay');
 await a.click('#spectateBtn');await a.waitForSelector('#watching');
 await b.evaluate(()=>game.action('withdraw',{confirm:true}));
 await a.waitForSelector('#finishOverlay');
 assert.equal(await a.locator('#watching').isVisible(),false);
 assert.match(await a.innerText('#finishTeamStatus'),/全员平安/);
 validate();
 console.log('PASS Watch distance, animation, name tag size, controls and automatic return',result);
} finally {await browser.close()}
