// Run with room-test on a private port. Test hooks are added only to this browser's response.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const url = 'http://127.0.0.1:' + process.argv[2];
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/js/main.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body:
        (await response.text()) +
        `
      const deliver=net.emit.bind(net);
      let slow;
      net.emit=(type,msg)=>{
        if(type==='result'&&!slow){slow=msg;return}
        deliver(type,msg);
      };
      window.receipts={get run(){return run},get slow(){return slow},deliver(){
        deliver('result',slow);deliver('state',{state:slow.state});
      }};
    `,
    });
  });
  await page.goto(url);
  await page.click('#joinBtn');
  await page.waitForFunction(() => window.receipts.run);
  const id = await page.evaluate(() => receipts.run.runId);
  await page.keyboard.press('g');
  await page.keyboard.press('g');
  await page.waitForFunction(() => receipts.slow);
  assert.equal(await page.evaluate(() => receipts.run.bag.food), 3);
  await page.waitForFunction(() => receipts.run.bag.food === 2, undefined, { timeout: 5000 });
  await page.keyboard.press('k');
  await page.waitForFunction((id) => receipts.run.runId !== id, id);
  await page.evaluate(() => receipts.deliver());
  assert.equal(await page.evaluate(() => receipts.run.bag.food), 3);
  await page.close();
  const stale = await browser.newPage();
  stale.on('pageerror', (err) => errors.push(err.message));
  await stale.route('**/js/main.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      body:
        (await res.text()) +
        `
      const deliverOld=net.emit.bind(net);
      net.emit=(type,m)=>{if(type==='init'&&!solo)delete m.map;deliverOld(type,m)};
    `,
    });
  });
  await stale.goto(url);
  await stale.click('#joinBtn');
  await stale.waitForFunction(() => document.querySelector('#joinStatus').textContent.includes('版本过旧'));
  await stale.waitForTimeout(400);
  assert.match(await stale.textContent('#joinStatus'), /版本过旧/);
  await stale.click('#offlineBtn');
  await stale.waitForSelector('#hud');
  await stale.close();
  console.log('PASS incompatible terrain rejected, offline fallback');
  const lone = await browser.newPage();
  lone.on('pageerror', (err) => errors.push(err.message));
  await lone.addInitScript(() => {
    window.WebSocket = class {
      constructor() {
        throw new Error('test: no socket');
      }
    };
  });
  await lone.goto(url);
  await lone.click('#joinBtn');
  await lone.waitForFunction(() => document.querySelector('#joinStatus').textContent.includes('无法连接'));
  await lone.click('#offlineBtn');
  await lone.waitForSelector('#hud');
  await lone.click('#supplyBtn');
  await lone.waitForFunction(() => document.querySelector('#resText').textContent.includes('2/6'));
  assert.deepEqual(errors, []);
  console.log(
    'PASS delayed first receipt, replay after 2.3s, double key, delayed previous-run state and socket failure fallback',
  );
} finally {
  await browser.close();
}
