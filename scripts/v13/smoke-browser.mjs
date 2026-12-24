import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || '/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs');
const port = process.argv[2];
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.stack));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  await page.goto('http://127.0.0.1:' + port + '/');
  await page.waitForFunction(() => document.getElementById('joinStatus').textContent.includes('山脉已就绪'), { timeout: 25000 });
  console.log('loaded menu ok');
  await page.selectOption('#mode', 'trek');
  // 处理覆盖确认对话框
  page.on('dialog', (d) => d.accept());
  await page.click('#offlineBtn');
  console.log('offline HUD shown');
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  await page.waitForTimeout(1500);
  const status = await page.evaluate(() => ({
    hudHidden: document.getElementById('hud').hidden,
    joinHidden: document.getElementById('joinOverlay').hidden,
    departBar: !!document.getElementById('offlineDepartBar'),
    needs: document.querySelector('#need-health .need-value')?.textContent,
    temp: document.querySelector('#need-temp .need-value')?.textContent,
    weight: document.getElementById('weightText')?.textContent,
    errBanner: document.getElementById('errBanner')?.textContent,
    detail: document.getElementById('detail')?.textContent,
  }));
  console.log('after offline depart:', JSON.stringify(status));
  await page.screenshot({ path: 'docs/screens/v13/smoke-trek-start.png' });
  await page.keyboard.press('m');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'docs/screens/v13/smoke-map.png' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await page.waitForTimeout(500);
  console.log('campDialog open:', await page.evaluate(() => document.getElementById('campDialog').open), await page.textContent('#campPreviewStatus'));
  await page.screenshot({ path: 'docs/screens/v13/smoke-camp-preview.png' });
  console.log('ERRORS', errors.length, errors.slice(0, 10));
} finally {
  await browser.close();
}
if (errors.length) process.exit(1);
