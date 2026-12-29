// Isolated approach fixtures, normal camera/clock/locomotion, no navigation markers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate,viewAt} from './browser.mjs';
const out=process.env.OUT||'docs/tests/v14/resupply-ground';
fs.mkdirSync(out,{recursive:true});
const browser=await launch();
try {
  const mobile=!!process.env.MOBILE;
  const page=await open(browser,{width:mobile?390:1000,height:mobile?844:660,mobile,quality:'1'});
  const mode=process.env.MODE || 'trek';
  await start(page,{mode,preset:mode==='extreme'?'extreme':'balanced'});
  for (const [camp, source] of [['shelter','w-house'],['camp2900','w-2900']]) {
    await viewAt(page,camp,0,{hour:mobile?23:11});
    await page.waitForFunction(id=>!!game.scene.getObjectByName('resupply-'+id),source);
    assert.equal(await page.evaluate(id=>!!game.scene.getObjectByName('resupply-'+id),camp),false);
    assert.equal(await page.locator('#rescueBar[data-kind="claimSupply"]').count(),0);
    assert.doesNotMatch(await page.locator('body').innerText(), /值守者|应急干粮|箱旁领粮/);
  }
  await page.evaluate(()=>{game.room.seed=1907;game.accept(game.snapshot(game.player,game.room))});
  if(mobile)await page.tap('#lampBtn');
  const ids=await page.evaluate(()=>game.run.waterSources.map(w=>w.id));
  for(const id of ids) {
    if(mobile && !['w-tower','w-2900'].includes(id))continue;
    const info=await page.evaluate(async id=>{
      const {player:p,state,room:r,world}=game;
      const {project,distance}=await import('/shared/progress.js');
      const {routePointByDist}=await import('/shared/mountain.js');
      const {withinReach}=await import('/shared/sites.js');
      const target=game.run.waterSources.find(w=>w.id===id);
      const road=routePointByDist(target.s-3.2), y=world.collision.surface(road.x,road.z);
      const ry=Math.atan2(target.x-road.x,target.z-road.z);
      Object.assign(p,{x:road.x,y,z:road.z,ry,navOn:false});
      game.accept(game.snapshot(p,r),{initial:true});state.pos.set(road.x,y,road.z);
      state.yaw=state.ry=ry;state.pitch=.16;
      window.arrived=()=>withinReach(state.pos,target);
      window.range=()=>distance(state.pos,target);
      return {id,initial:window.range(),off:project(target).dist,condition:target.condition,dry:target.dry,remaining:target.remainingHalf,kind:target.kind};
    },id);
    await page.waitForTimeout(330);
    assert.ok(info.initial>1.25,id+' must start outside reach');
    const touch=mobile && await page.context().newCDPSession(page);
    if(touch){
      const b=await page.locator('#joyBase').boundingBox();
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:b.x+b.width/2,y:b.y+.07*b.height,id:1}]});
    } else await page.keyboard.down('w');
    try {await page.waitForFunction(()=>window.arrived(),null,{timeout:5000,polling:'raf'})}
    finally {
      if(touch){await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await touch.detach()}
      else await page.keyboard.up('w');
    }
    await page.waitForTimeout(200);
    const range=await page.evaluate(()=>window.range());
    assert.ok(range<1.26,id+' stopping distance '+range);
    await page.screenshot({path:out+'/'+id+'.jpg',quality:82});
    if(!info.dry){
      const tries=id==='w-tower'?info.remaining:1;
      for(let i=0;i<tries;i++){
        for(let n=0;n<(info.kind==='snow'?2:1);n++){
          if(mobile)await page.tap('#supplyBtn');else await page.keyboard.press('g');
        }
        const button=page.locator('#rescueBar[data-kind="fillWater"]');
        // At the lake a nearer unread clue can own F. The journal offers
        // the same authority-checked action independently of clue priority.
        if(await button.isVisible() || await button.waitFor({timeout:900}).then(()=>true,()=>false)){
          if(mobile)await button.tap();else await page.keyboard.press('f');
        } else {
          await page.keyboard.press('j');
          page.once('dialog',d=>d.accept());
          await page.click('[data-jact="water"]');
          await page.keyboard.press('Escape');
        }
        await page.waitForFunction(({id,i})=>game.run.waterUsed[id]>i,{id,i},{timeout:4000});
      }
      if(id==='w-tower'){
        assert.equal(await page.evaluate(()=>game.run.waterSources.find(w=>w.id==='w-tower').condition),'已取尽');
        await page.waitForFunction(()=>document.querySelector('#advice').textContent.includes('取尽'));
        assert.equal(await page.locator('#trekGuideBar:visible').filter({hasText:'水瓶当前已满'}).count(),0);
        await page.screenshot({path:out+'/empty.jpg',quality:82});
      }
    }
    console.log('PASS approach',id,info.initial.toFixed(2),range.toFixed(2),info.condition);
  }
  validate();
} finally {await browser.close()}
