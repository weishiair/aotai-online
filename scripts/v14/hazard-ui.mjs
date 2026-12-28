// Synthetic time / location fixtures exercise prompts, shapes, damage and inputs.
// The full journey test is separate (walk.mjs).
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {launch,open,start,viewAt,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/hazards';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
const take=async (tab,id,ms=490)=>{
  await tab.waitForTimeout(ms);validate();
  const info=await tab.evaluate(()=>{
    const h=document.querySelector('#hazardBanner'),b=document.querySelector('#rescueBar');
    return {hz:h.hidden?'':h.textContent,act:b.hidden?'':b.dataset.kind,
      clock:document.querySelector('#mountainTime').textContent,
      health:game.player.needs.health,calls:game.renderer.info.render.calls};
  });
  console.log(id,info);
  await tab.screenshot({path:dir+'/'+id+'.jpg',quality:89});
  return info;
};
async function zone(tab,id,t){
  await tab.evaluate(async ({id,t})=>{
    const {hazardPlan}=await import('/shared/sites.js');
    const {room:r,player:p}=game;
    const ev=hazardPlan(r.seed,r.mode).find(h=>h.regionId===id);
    r.hazardPlan=ev?[{...ev,start:r.simSec-ev.warningSec+t,end:r.simSec+t+ev.activeSec}]:[];
    game.accept(game.snapshot(p,r),{initial:true});
  },{id,t});
}
// Keep walking under an active hazard banner, then brace using the visible control.
async function braceUnderBanner(tab, touch = false) {
  await tab.waitForSelector('#hazardBanner');
  await tab.emulateMedia({reducedMotion: touch ? 'reduce' : 'no-preference'});
  const before = await tab.evaluate(() => game.sound.debugState);
  assert.equal(before.slip.step, -1);
  await tab.evaluate(async () => {
    const { SLIP_WINDOW_SECONDS } = await import('/shared/movement.js');
    game.state.joy.y = 1;
    Object.assign(game.localActor, { danger: 1, sliding: true, slideLeft: SLIP_WINDOW_SECONDS, brace: 0 });
  });
  const prompt = tab.locator('#balancePrompt');
  await prompt.waitFor({timeout: 1500});
  assert.match(await prompt.innerText(), touch ? /点这里稳住.*松开摇杆/ : /按 V 稳住.*松开方向键/);
  assert.ok(await tab.isVisible('#hazardBanner'));
  await tab.waitForFunction(() => game.sound.debugState.slip.surface === 'ice', null, {timeout: 1200});
  assert.equal(await tab.evaluate(() => game.sound.debugState.slip.impacts), 0);
  if (touch) {
    assert.equal(await tab.evaluate(() => game.camera.rotation.z), 0);
  } else {
    await tab.waitForFunction(() => game.camera.rotation.z > .01);
    await tab.waitForFunction(() => game.camera.rotation.z < -.01);
  }
  if (touch) await prompt.tap();
  else await tab.keyboard.press('v');
  await tab.waitForFunction(() => game.state.steady && !game.localActor.sliding && game.localActor.recover > 0);
  assert.ok(await prompt.isHidden());
  assert.equal(await tab.evaluate(() => { game.state.joy.y = 0; return game.player.stats.falls; }), 0);
  await tab.waitForFunction(() => Math.abs(game.camera.rotation.z) < .001);
  const after = await tab.evaluate(() => game.sound.debugState);
  assert.deepEqual(after.slip, { step: -1, surface: null, scrape: 0, impacts: 0 });
  assert.equal(after.nodeCount, before.nodeCount);
  await tab.emulateMedia({reducedMotion: 'no-preference'});
  if (touch) await tab.tap('#steadyBtn');
  else await tab.keyboard.press('v');
}
async function pit(tab,touch=false){
  await viewAt(tab,'notch',5);
  await zone(tab,'r-snowpit',-.2);
  const shot=await take(tab,touch?'pit-mobile':'pit');
  assert.match(shot.hz,/附近危险.+雪坑/);
  const session=touch&&await tab.context().newCDPSession(tab);
  if(touch) {
    const b=await tab.locator('#joyBase').boundingBox();
    assert.ok(b);
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',
      touchPoints:[{x:b.x+b.width/2,y:b.y+b.height*.06,id:1}]});
  } else await tab.keyboard.down('w');
  await tab.waitForFunction(()=>game.run.pit,null,{timeout:4200});
  if(touch)await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  else await tab.keyboard.up('w');
  const active=await take(tab,touch?'pit-mobile-help':'pit-help');
  assert.equal(active.act,'struggle');
  assert.match(active.hz,/危险生效/);
  for (let i=0;i<3;i++){
    if(touch)await tab.tap('#rescueBar',{timeout:1800});
    else await tab.keyboard.press('f');
    await tab.waitForTimeout(240);
  }
  await tab.waitForFunction(()=>!game.run.pit,null,{timeout:2000});
  assert.ok(await tab.evaluate(()=>game.run.decisions.some(d=>d.kind==='snowpit')));
}
try {
 const page=await open(browser,{width:1360,height:800});
 page.setDefaultTimeout(8000);
 await start(page,{wait:650});
 await viewAt(page,'scree',-21);
 await page.waitForFunction(()=>document.getElementById('mountainTime').textContent.includes(' 10:'));
 await zone(page,'r-rockfall',4);
 await page.waitForFunction(()=>document.getElementById('hazardBanner').textContent.includes('前兆预警'));
 const warn=await take(page,'rock-warn');
 assert.match(warn.hz,/前兆预警.+九重石海/);
 await page.waitForFunction(()=>document.getElementById('hazardBanner').textContent.includes('附近危险'));
 const active=await take(page,'rock-active',200);
 assert.match(active.hz,/附近危险.+九重石海/);
 assert.equal(active.health,warn.health);
 await page.keyboard.press('Shift+M');await take(page,'rock-map');await page.keyboard.press('Escape');
 await page.keyboard.down('w');
 await page.waitForFunction(()=>game.player.hazardFlags.hits['r-rockfall-1']==='hit');
 await page.keyboard.up('w');
 const hit=await take(page,'rock-hit');
 assert.match(hit.hz,/危险生效/);
 assert.ok(Math.abs(warn.health-hit.health-15)<1);
 await page.waitForFunction(()=>document.querySelector('#hazardBanner').hidden);
 const after=await take(page,'rock-end',250);
 assert.ok(Math.abs(after.health-hit.health)<1);
 await viewAt(page,'divide',132);
 await zone(page,'r-down',-.2);
 assert.match((await take(page,'descent-rock')).hz,/归途碎石坡/);
 await viewAt(page,'forest',118);
 await zone(page,'r-gully',-.2);
 assert.match((await take(page,'gully')).hz,/林下冰沟/);
 await braceUnderBanner(page);
 await viewAt(page,'baiqi',67);
 await zone(page,'r-whiteout',-.3);
 await page.waitForFunction(()=>game.scene.fog.density>.037 && game.run.hazardEffects?.visibilityMul===.34);
 assert.match((await take(page,'whiteout')).hz,/白毛风/);
 // Isolate wind from independent ridge fog. The hazard plan still uses the room seed.
 await page.evaluate(async()=>{
   const {v13Front}=await import('/shared/weather.js');
   game.room.front=v13Front(3,game.room.mode);
 });
 await viewAt(page,'plane',290);
 await zone(page,'r-crosswind',-.3);
 await page.waitForFunction(()=>game.world.weather.crosswind>.8 && game.scene.fog.density<.004);
 assert.match((await take(page,'wind')).hz,/横风/);
 await viewAt(page,'taibai',-3);
 await zone(page,'r-thunder',2.8);
 const storm=await take(page,'thunder-warning',540);
 assert.match(storm.hz,/前兆预警.+高脊雷暴/);
 const before=await page.evaluate(()=>game.sound.debugState);
 assert.ok(before.supported&&!before.failed && before.contextState==='running');
 await page.waitForFunction(()=>game.world.weather.thunder>.85 && game.sound.debugState.thunder.gain>.01);
 assert.match((await take(page,'thunder')).hz,/危险生效.+高脊雷暴/);
 await page.keyboard.press('Escape');
 await page.click('#pauseMuteBtn');await page.waitForTimeout(170);
 const muted=await page.evaluate(()=>game.sound.debugState);
 assert.equal(muted.muted,true);assert.equal(muted.thunder.gain,0);
 assert.equal(muted.wind.gain,0);assert.equal(muted.footstep.gain,0);
 await page.click('#pauseMuteBtn');
 await page.click('[data-pause="resume"]');
 await page.waitForFunction(()=>game.sound.debugState.thunder.gain>.01);
 assert.equal(await page.evaluate(()=>game.sound.debugState.nodeCount),before.nodeCount);
 await zone(page,null,0);
 await page.waitForFunction(()=>game.world.weather.thunder<.1&&game.sound.debugState.thunder.gain<.01);
 console.log('PASS whiteout, wind and local thunder, mute/unmute with stable graph of',before.nodeCount,'nodes');
 await pit(page);
 await viewAt(page,'camp2900',-20);
 await zone(page,null,0);
 await page.evaluate(async ()=>{
   const {waterView,WATER_BY_ID}=await import('/shared/sites.js');
   const {player:p,room:r}=game;
   const spring=WATER_BY_ID['w-2900'];
   while(waterView(spring,r.seed).dry)r.seed++;
   const y=game.world.collision.surface(spring.x,spring.z);
   Object.assign(p,{x:spring.x,z:spring.z,y});game.state.pos.set(spring.x,y,spring.z);
   game.action('drink');
 });
 const ws=await take(page,'spring');
 assert.equal(ws.act,'fillWater');
 const water=await page.evaluate(()=>game.run.derived.waterServings);
 await page.evaluate(()=>game.action('drop',{uid:game.player.inventory.find(i=>i.id==='food').uid,qty:1}));
 await page.waitForFunction(()=>document.querySelector('#rescueBar').dataset.kind==='pickup');
 await page.keyboard.press('f');
 await page.waitForFunction(()=>!game.room.drops.length&&document.querySelector('#rescueBar').dataset.kind==='fillWater');
 await page.keyboard.press('f');
 await page.waitForFunction(n=>game.run.derived.waterServings===n+1,water);
 await viewAt(page,'camp2900',0,{hour:23.995});
 await page.waitForFunction(()=>document.querySelector('#mountainTime').textContent.includes('第2天 00:'));
 // The renderer interpolates up to a quarter second ahead of the fixed-step
 // room. Compare the shortest distance across midnight, then verify the date.
 const diff=await page.evaluate(()=>{
   const delta=Math.abs(game.world.dayInfo.timeOfDay-game.room.dayAt().timeOfDay);
   return Math.min(delta,1-delta)*1440;
 });
 assert.ok(diff<.5,'sky and clock differ by '+diff+' game minutes');
 await page.waitForFunction(()=>game.room.dayAt().dayNumber===2 && game.world.dayInfo.timeOfDay<.05);
 assert.match(await page.innerText('#mountainTime'),/^第2天 00:/);
 await take(page,'midnight');
 await page.keyboard.press('j');
 await page.click('[data-jact="claim"]');
 await page.waitForFunction(()=>game.run.claims[2]===1);
 await page.waitForFunction(()=>document.querySelector('#journal .dialog-feedback')?.innerText.includes('已领取'));
 await page.click('[data-jact="forecast"]');
 await take(page,'journal',300);
 await page.click('#journalClose');
 await page.keyboard.press('c');
 await page.locator('#campDialog').waitFor();
 assert.match(await page.locator('#campTitle').innerText(),/2900营地/);
 await page.click('#campCancelPreviewBtn');
 await page.waitForTimeout(340);
 assert.equal(await page.locator('#campDialog').isVisible(),false);
 await page.keyboard.press('c');await page.click('#campBuildBtn');
 await page.waitForFunction(()=>game.run.tentId,null,{timeout:15000});
 if(!await page.locator('#tentPanel').isVisible())await page.keyboard.press('c');
 await page.locator('#tentOutlook').waitFor();
 assert.match(await page.locator('#tentOutlook').innerText(),/耐久|破损/);
 await take(page,'tent');
 assert.match(await page.locator('#campTitle').innerText(),/2900营地/);
 await page.close();
 const mobile=await open(browser,{width:390,height:844,mobile:true,quality:'1'});
 await start(mobile,{wait:550});
 await viewAt(mobile,'forest',118);
 await zone(mobile,'r-gully',-.2);
 await braceUnderBanner(mobile,true);
 await pit(mobile,true);
 validate();
 console.log('PASS Hazard UI, water and drop priority, clock, forecast and touch');
}finally{await browser.close()}
