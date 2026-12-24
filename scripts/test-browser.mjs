// Optional external Playwright. The instrumentation below exists only in the intercepted test response.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const errors = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync('docs/screens', { recursive: true });
async function open(mobile = false) {
  const p = await b.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: mobile ? 'reduce' : 'no-preference',
  });
  p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => errors.push(e.stack));
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  p.on('response', (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  await p.route('**/js/main.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({
      response: res,
      body:
        (await res.text()) +
        `
      globalThis.test={state,get run(){return run},net,remotes,renderer,scene,world,point:routePointByDist,
        moveTo(i){const w=WAYPOINTS[i];state.pos.set(w.x,surfaceHeightAt(w.x,w.z),w.z)},
        fall:enterDowned,action,applyWeatherMsg,updateLocal,
        weather(phase){climate=null;applyWeatherMsg({phase,remainSec:22})},
        count(){let nodes=0;scene.traverse(()=>nodes++);return {nodes,...renderer.info.memory}},
        cross(){
          const epoch=Date.now(),start=performance.now(),real=Date.now;
          let t=0,aim=10,min=37,camp=0,cautionUntil=0;
          const encounters=new Set();
          const long=state.mode!=='roam';
          Date.now=()=>epoch+t;
          performance.now=()=>start+t;
          try{
            climate=solo.front=front(263,epoch,state.mode);solo.lastManual=undefined;
            lastForecast=0;
            resetRun();
            for(;t<4200000&&!state.finished&&!state.downed;t+=50){
              const p=state.pos;
              const day=(6.33/24+t/480000)%1;
              world.dayInfo.nightMix=(day<.23||day>.81)?1:0;
              updateForecast();
              if(t%250===0)solo.tick(Date.now(),!!world.dayInfo.nightMix,()=>state.weatherPhase==='storm');
              if(story)encounters.add(story.kind);
              if(story&&!story.done&&!story.walking&&story.kind==='npc'&&distance(p,story)<14&&state.supplies>0)encounter();
              if(state.temp<35.6&&state.supplies&&state.heat<.001)useSupply();
              if(long && state.danger>.28)cautionUntil=t+4000;
              if(long)state.steady=t<cautionUntil;
              if(long&&state.weatherPhase!=='sunny'){
                keys.delete('w');
                if(!state.building&&!state.camping)toggleCamping();
                camp+=.05;
              }else{
                while(aim<ROUTE_LENGTH&&distance(p,routePointByDist(aim))<1.7)aim=Math.min(ROUTE_LENGTH,aim+.65);
                const q=routePointByDist(aim);state.yaw=Math.atan2(q.x-p.x,q.z-p.z);keys.add('w');
              }
              updateLocal(.05);
              if(t%150===0)journeyHUD();
              min=Math.min(min,state.temp);
            }
            return {outcome:run.outcome,points:run.progress.visited,seconds:run.seconds,min,camp,encounters:[...encounters],npc:run.stats.npc};
          }finally{Date.now=real;delete performance.now}
        },
        async churn(){
          const samples=[];
          for(let n=0;n<7;n++){
            for(let i=0;i<4;i++)addRemote({id:100+i,name:'测试',color:'#ef542d',loadout:'light',
              x:state.pos.x+1,z:state.pos.z,y:state.pos.y,mv:i%2?3:4});
            await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
            for(let i=0;i<4;i++)removeRemote(100+i);
            resetRun();state.building=.001;
            await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
            exitCamping();samples.push(this.count());
          }
          return samples;
        }};
    `,
    });
  });
  await p.goto('http://127.0.0.1:' + process.argv[2]);
  await p.waitForFunction(() => window.test);
  return p;
}
const shot = async (p, name) => p.screenshot({ path: 'docs/screens/' + name + '-v12.jpg', quality: 82 });
async function join(p, name, mode = 'roam', offline = false) {
  await p.fill('#joinName', name);
  await p.selectOption('#mode', mode);
  await p.click(offline ? '#offlineBtn' : '#joinBtn');
  await p.waitForFunction(() => test.run);
  await wait(650);
}
async function at(p, i) {
  await p.evaluate((i) => test.moveTo(i), i);
  await wait(350);
}
try {
  const a = await open(),
    c = await open(true);
  await shot(a, 'menu');
  await shot(c, 'phone-menu');
  await a.click('#previewBtn');
  await a.click('#fitting .next');
  await wait(300);
  await shot(a, 'fitting');
  await a.click('#fitting .modal-close');
  await a.click('[data-loadout=balanced]');
  await join(a, '山风');
  await join(c, '松影');
  await a.keyboard.press('Enter');
  await a.keyboard.type('vcgk');
  assert.equal(await a.evaluate(() => test.state.steady || !!test.state.building), false);
  await a.keyboard.press('Enter');
  await a.keyboard.press('v');
  await a.keyboard.down('w');
  await wait(600);
  await a.evaluate(() => window.dispatchEvent(new Event('blur')));
  await a.waitForFunction(() => test.state.speed === 0);
  await a.keyboard.up('w');
  await a.keyboard.press('Shift+w');
  await a.keyboard.press('h');
  for (const k of ['Tab', '?']) {
    await a.keyboard.press(k);
    await a.keyboard.press('Escape');
  }
  await c.tap('#steadyBtn');
  await c.waitForFunction(() => test.state.steady);
  const cd = await c.context().newCDPSession(c);
  const box = await c.locator('#joyBase').boundingBox();
  const pts = [
    { id: 1, x: box.x + box.width / 2, y: box.y + 5 },
    { id: 2, x: 323, y: 411 },
  ];
  await cd.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts });
  pts[1].x -= 65;
  await cd.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts });
  await wait(500);
  assert.ok(await c.evaluate(() => test.state.speed > 0 && test.state.yaw > 1.3));
  await shot(c, 'phone');
  await cd.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await c.waitForFunction(() => !test.state.speed);
  await c.tap('#campBtn');
  await wait(300);
  await c.tap('#campBtn');
  assert.ok(await c.evaluate(() => !test.state.building && !test.state.camping));
  await a.click('#journalBtn');
  await a.click('#team');
  await c.waitForFunction(() => !!test.run.invite);
  await c.tap('#journalBtn');
  await c.tap('#accept');
  await a.waitForFunction(() => !!test.run.team);
  await a.click('#journalBtn');
  await a.click('#meet');
  await c.waitForFunction(() => test.run.meeting === 0);
  await c.tap('#journalBtn');
  await c.tap('#link');
  await a.waitForFunction(() => !!test.run.invite);
  await a.click('#journalBtn');
  await a.click('#accept');
  await c.waitForFunction(() => !!test.run.linked);
  await c.tap('#journalBtn');
  await c.tap('#unlink');
  await wait(1000);
  await c.tap('#helpBtn');
  await a.waitForFunction(() => test.state.help);
  await a.keyboard.press('p');
  await c.evaluate(() => test.fall());
  await a.waitForSelector('#rescueBar');
  await shot(a, 'rescue');
  await a.keyboard.press('f');
  await c.waitForFunction(() => !test.state.downed);
  await a.keyboard.press('p');
  await a.waitForFunction(() => test.run.stats.rescueOthers === 1);
  assert.equal(await a.evaluate(() => test.run.bag.food), 2);
  await a.keyboard.down('g');
  await wait(400);
  await a.keyboard.up('g');
  assert.equal(await a.evaluate(() => test.run.bag.food), 1);
  await a.evaluate(() => test.fall());
  await c.evaluate(() => test.weather('warning'));
  await c.tap('#btnChatToggle');
  await c.waitForSelector('#rescueBar');
  await c.waitForSelector('#chatInput');
  await wait(450);
  await shot(c, 'warning');
  await c.tap('#rescueBar');
  await a.waitForFunction(() => !test.state.downed);
  await c.tap('#btnChatToggle');
  await c.evaluate(() => test.weather('sunny'));
  for (const p of [a, c]) await at(p, 1);
  await a.keyboard.press('c');
  await c.tap('#campBtn');
  await a.waitForFunction(() => test.state.camping);
  await c.waitForFunction(() => test.state.camping);
  await shot(a, 'camp');
  await c.setViewportSize({ width: 844, height: 390 });
  await wait(420);
  await shot(c, 'landscape');
  await a.keyboard.press('c');
  await c.tap('#campBtn');
  for (const i of [3, 4, 11, 12, 13]) {
    await Promise.all([a, c].map((p) => at(p, i)));
    if (i === 11)
      assert.ok(await a.evaluate(() => !test.state.finished && !test.run.progress.visited.includes(13)));
  }
  for (const p of [a, c]) await p.waitForSelector('#finishOverlay');
  await shot(a, 'finish');
  await a.click('#cardBtn');
  await a.uncheck('#privateNames');
  await shot(a, 'card');
  await a.click('#keepsake button');
  await a.click('#finishClose');
  await a.keyboard.press('k');
  await a.waitForFunction(() => !test.state.finished && test.run.stats.rescueOthers === 0);
  console.log('desktop, mobile, cancel, two players, camp, rescue, finish, reset OK');
  await a.evaluate(() => test.net.ws.close());
  await a.waitForFunction(() => test.state.disconnected);
  await a.waitForFunction(() => !test.state.disconnected);
  assert.equal(await a.evaluate(() => test.run.progress.visited.length), 1);
  await c.close();
  await a.close();
  for (const mode of ['trek', 'extreme', 'roam']) {
    const p = await open(mode !== 'trek');
    await p.selectOption('#tool', 'stove');
    await join(p, '风雪夜归人一二三四五六七', mode, true);
    if (mode === 'trek') {
      await p.evaluate(() => {
        test.state.temp = 35;
        test.weather('warning');
      });
      await wait(550);
      await shot(p, 'forecast');
    }
    if (mode !== 'trek') {
      await p.click('#weatherBtn');
      await p.waitForFunction(() => test.state.weatherPhase === 'storm');
      await wait(850);
      assert.equal(await p.evaluate(() => test.state.tool), 'stove');
      await p.click('#weatherBtn');
      await p.waitForFunction(() => test.state.weatherPhase === 'sunny');
    } else await p.evaluate(() => test.weather('sunny'));
    if (mode === 'roam') {
      await p.keyboard.down('w');
      await p.evaluate(() => {
        let aim = 8;
        window.pilot = setInterval(() => {
          const t = test.state,
            p = t.pos;
          let next=test.point(aim);
          while(aim<500&&Math.hypot(next.x-p.x,next.z-p.z)<5)next=test.point(++aim);
          t.yaw = Math.atan2(next.x - p.x, next.z - p.z);
        }, 50);
      });
      await p.waitForFunction(() => !!test.state.camp, undefined, { timeout: 95000 });
      await p.keyboard.up('w');
      await p.evaluate(() => clearInterval(window.pilot));
      console.log('real-time keyboard walk to camp', await p.evaluate(() => test.state.pos.toArray()));
    } else await at(p, 1);
    await p.click('#campBtn');
    await p.waitForFunction(() => test.state.camping);
    await p.click('#journalBtn');
    await p.click('#forecast');
    await wait(300);
    await shot(p, 'journal-' + mode);
    await p.click('#cook');
    await p.waitForFunction(() => test.state.heat > 0);
    await p.click('#campBtn');
    await p.evaluate(() => test.fall());
    await p.click('#sendBack');
    await p.waitForFunction(() => test.run.stats.rescuedByTeam === 1);
    if (mode === 'extreme') {
      await p.click('#journalBtn');
      await p.click('#withdraw');
      await p.click('#exitNow');
      await p.waitForFunction(() => test.run.outcome === 'withdraw');
      await p.click('#cardBtn');
      await shot(p, 'withdraw');
      const downloading = p.waitForEvent('download');
      await p.click('#download');
      const file = await downloading;
      await file.saveAs('docs/screens/withdraw-v12.png');
      assert.ok(fs.statSync('docs/screens/withdraw-v12.png').size > 10000);
      const old = await p.getAttribute('#download', 'href');
      await p.click('#keepsake button');
      await p.click('#finishAgain');
      await p.click('#journalBtn');
      await p.click('#review');
      assert.equal(await p.getAttribute('#download', 'href'), old);
      await p.click('#keepsake button');
      await p.click('#journal .modal-close');
    }
    for (const i of [3, 8, 11, 12, 13]) await at(p, i);
    await p.waitForSelector('#finishOverlay');
    assert.equal(await p.evaluate(() => test.run.outcome), 'lake');
    await p.click('#finishAgain');
    await p.waitForFunction(() => !test.state.finished && test.run.stats.downs === 0);
    if (mode === 'extreme') {
      const samples = await p.evaluate(() => test.churn());
      console.log('objects after seven resets', samples);
      assert.deepEqual(samples[2], samples.at(-1));
    }
    const result = await p.evaluate(() => test.cross());
    console.log('PASS offline', mode, result);
    assert.equal(result.outcome, 'lake');
    assert.equal(result.points.length, 14);
    if (mode === 'trek') {
      await p.click('#cardBtn');
      const downloading = p.waitForEvent('download');
      await p.click('#download');
      await (await downloading).saveAs('docs/screens/traverse-v12.png');
    }
    await p.close();
  }
} finally {
  await b.close();
  console.log('console', errors.slice(0, 4));
  assert.equal(errors.length, 0);
}
