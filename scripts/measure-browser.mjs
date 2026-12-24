const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
import assert from 'node:assert/strict';
const errors = [];
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('http://127.0.0.1:' + process.argv[2]);
  await page.click('#joinBtn', { timeout: 30000 });
  await page.waitForSelector('#joinOverlay', { state: 'hidden' });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'docs/screens/desktop-v12.jpg', quality: 83 });
  for (const moving of [false, true]) {
    if (moving) await page.keyboard.down('w');
    console.log(
      moving ? 'walking' : 'standing',
      await page.evaluate(async () => {
        const a = [];
        for (let i = 0; i < 181; i++) a.push(await new Promise(requestAnimationFrame));
        const d = a
          .slice(1)
          .map((t, i) => t - a[i])
          .sort((a, b) => a - b);
        return {
          median: d[89],
          p95: d[170],
          avg: (a.at(-1) - a[0]) / 180,
          over33: d.filter((ms) => ms > 33.5).length,
        };
      }),
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
