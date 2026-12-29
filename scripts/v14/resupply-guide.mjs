// Each fresh run can display the one-shot water tip once. Recreate the same
// spring with one serving left for the two independent ways to leave the tip.
import assert from 'node:assert/strict';
import {launch,open,start,viewAt,validate} from './browser.mjs';

const browser = await launch();
try {
  for (const mobile of [false,true]) for (const scenario of ['drink','leave']) {
    const page = await open(browser, {width:mobile ? 390 : 1000, height:mobile ? 844 : 660, mobile, quality:'1'});
    try {
      await start(page, {preset:'balanced'});
      await viewAt(page,'camp2900',0,{hour:11});
      await page.evaluate(async () => {
        const {recompute} = await import('/shared/catalog.js');
        const {routePointByDist} = await import('/shared/mountain.js');
        const {manualV13, v13Front} = await import('/shared/weather.js');
        const {player:p, room:r, state, world} = game;
        const w = game.run.waterSources.find(w => w.id === 'w-tower');
        p.waterUsed[w.id] = w.capacityHalf - 1;
        // Stand on the approach side and face back towards the trail.
        const road = routePointByDist(w.s - 3.2);
        const yaw = Math.atan2(road.x - w.x, road.z - w.z);
        const x = w.x + .95 * Math.sin(yaw), z = w.z + .95 * Math.cos(yaw);
        const y = world.collision.surface(x,z);
        const bottles = p.inventory.filter(item => item.id === 'water');
        p.inventory = p.inventory.filter(item => item.id !== 'water');
        Object.assign(p,{x,y,z,ry:yaw});
        // The weather banner has priority over tips. Set clear weather at the spring itself.
        r.front = manualV13(v13Front(3, r.mode), r.simSec, false, p);
        const sync = () => {recompute(p); game.accept(game.snapshot(p,r),{initial:true})};
        sync();
        state.pos.set(x,y,z);
        state.yaw = state.ry = yaw;
        window.restoreBottles = () => {p.inventory.push(...bottles); sync()};
      });
      const full = page.locator('#trekGuideBar:visible').filter({hasText:'水瓶当前已满'});
      await page.waitForFunction(()=>document.querySelector('#advice').textContent.includes('需要自带水瓶'));
      assert.equal(await full.count(),0,'no bottles at a reachable spring');
      await page.evaluate(()=>window.restoreBottles());
      await full.waitFor({timeout:4000});
      assert.ok((await full.innerText()).includes(mobile ? '可点补水' : '按 F 补水'));
      if (scenario === 'drink') {
        if (mobile) await page.tap('#supplyBtn');
        else await page.keyboard.press('g');
        const fill = page.locator('#rescueBar[data-kind="fillWater"]');
        await fill.waitFor();
        await full.waitFor({state:'hidden',timeout:1200});
        if (mobile) await fill.tap();
        else await page.keyboard.press('f');
        await page.waitForFunction(()=>document.querySelector('#advice').textContent.includes('已取尽'));
        assert.equal(await full.count(),0,'last refill cannot show a full-bottle tip');
        assert.ok(await fill.isHidden());
      } else {
        if (mobile) {
          const touch = await page.context().newCDPSession(page);
          const stick = await page.locator('#joyBase').boundingBox();
          await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:stick.x+stick.width/2,y:stick.y+.07*stick.height,id:1}]});
          try { await full.waitFor({state:'hidden',timeout:1800}) }
          finally {await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await touch.detach()}
        } else {
          await page.keyboard.down('w');
          try {await full.waitFor({state:'hidden',timeout:1800})}
          finally {await page.keyboard.up('w')}
        }
        assert.ok(await page.evaluate(async () => {
          const {withinReach} = await import('/shared/sites.js');
          return !withinReach(game.state.pos,game.run.waterSources.find(w=>w.id==='w-tower'));
        }));
      }
      console.log('PASS water guide', mobile ? 'touch' : 'desktop', scenario);
    } finally { await page.close() }
  }
  validate();
} finally { await browser.close() }
