// Only this browser response exposes the test starting position and storm.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const errors = [];
async function join(name, mode, mobile = false, offline = false) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1152, height: 720 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: mobile ? 'reduce' : 'no-preference',
  });
  page.setDefaultTimeout(18000);
  page.on('pageerror', (e) => errors.push(e.stack));
  await page.route('**/js/main.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body:
        (await response.text()) +
        `
      window.pilot = {state,get run(){return run},remotes,get hiker(){return self},
        ridge(){
          const a=routePointByDist(1602),b=routePointByDist(1605);
          state.pos.set(a.x,surfaceHeightAt(a.x,a.z),a.z);
          state.ry=state.yaw=Math.atan2(b.x-a.x,b.z-a.z);
          if(solo){climate=null;applyWeatherMsg({phase:'storm',remainSec:60});}
        }
      };
    `,
    });
  });
  await page.goto('http://127.0.0.1:' + process.argv[2]);
  await page.fill('#joinName', name);
  await page.selectOption('#mode', mode);
  await page.selectOption('#tool', 'poles');
  await page.click(offline ? '#offlineBtn' : '#joinBtn');
  await page.waitForFunction(() => window.pilot?.run);
  await page.evaluate(() => pilot.ridge());
  return page;
}
async function rush(p) {
  await p.keyboard.down('Shift');
  await p.keyboard.down('w');
  await p.waitForSelector('#advice[data-risk]');
  await p.waitForFunction(() => pilot.state.sliding);
}
async function release(p) {
  await p.keyboard.up('w');
  await p.keyboard.up('Shift');
}
try {
  const hiker = await join('青石', 'extreme');
  const mate = await join('松针', 'extreme', true);
  await hiker.waitForFunction(() => pilot.remotes.size === 1);
  await hiker.click('#weatherBtn');
  await mate.waitForFunction(() => pilot.state.weatherPhase === 'storm');
  await rush(hiker);
  await mate.waitForFunction(() => [...pilot.remotes.values()][0]?.t.mv === 6);
  await hiker.waitForFunction(() => pilot.state.fallLeft > 0);
  await release(hiker);
  await mate.waitForFunction(() => [...pilot.remotes.values()][0]?.hiker.prone);
  await hiker.waitForFunction(() => pilot.run.down?.cause === 'fall');
  assert.match(await hiker.textContent('#collapseOverlay'), /滑坠重伤/);
  await mate.waitForSelector('#rescueBar');
  assert.equal(await mate.evaluate(() => [...pilot.remotes.values()][0].t.down.cause), 'fall');
  await hiker.screenshot({ path: 'docs/screens/fall-rescue-v12.jpg' });
  const foodBefore = await mate.evaluate(() => pilot.run.bag.food);
  await mate.tap('#rescueBar');
  await hiker.waitForFunction(() => pilot.run.stats.lifted === 1 && !pilot.state.downed);
  assert.deepEqual(
    await hiker.evaluate(() => [pilot.run.stats.falls, pilot.run.stats.downs, pilot.state.injury]),
    [1, 1, 20],
  );
  await mate.waitForFunction(() => pilot.run.stats.rescueOthers === 1);
  assert.equal(await mate.evaluate(() => pilot.run.bag.food), foodBefore - 1);
  await hiker.keyboard.press('k');
  await hiker.waitForFunction(() => !pilot.state.injury && !pilot.run.stats.falls);
  console.log('PASS 极境双端滑坠、倒地、触屏救援、伤势保留与重跑');
  await mate.close();
  await hiker.close();
  const p = await join('红旗', 'trek', false, true);
  await rush(p);
  await p.keyboard.press('v');
  await release(p);
  await p.waitForFunction(() => pilot.state.recover > 0);
  assert.equal(await p.evaluate(() => pilot.run.stats.falls), 0);
  await p.keyboard.press('k');
  await p.evaluate(() => pilot.ridge());
  await rush(p);
  await p.waitForFunction(() => pilot.state.fallLeft > 0);
  await release(p);
  await p.waitForFunction(() => pilot.state.fallLeft < 1.6);
  await p.screenshot({ path: 'docs/screens/fall-v12.jpg' });
  await p.waitForFunction(() => !pilot.state.fallLeft && pilot.state.steady && !pilot.hiker.prone);
  assert.deepEqual(
    await p.evaluate(() => [pilot.run.stats.falls, pilot.run.stats.downs, pilot.state.injury]),
    [1, 0, 12],
  );
  await p.keyboard.press('c');
  await p.waitForFunction(() => pilot.state.camping);
  await p.waitForFunction(() => pilot.state.injury === 0, undefined, { timeout: 40000 });
  console.log('PASS 沉浸稳步止滑、跌倒起身、扎营养伤');
} finally {
  await browser.close();
  assert.deepEqual(errors, []);
}
