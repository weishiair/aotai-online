// F03 体验验证：明确区分“真实浏览器正常时钟实玩段”与“加速时钟全程回放段”。
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || '/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs');

const port = process.argv[2];
const url = `http://127.0.0.1:${port}/`;
const logs = [];
const log = (s) => { logs.push(s); console.log(s); };
const t0 = Date.now();
let menuMs = 0, moveMs = 0, campMs = 0, mapMs = 0;

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('dialog', (d) => d.accept());

  const tMenu = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  await page.selectOption('#mode', 'trek');
  await page.waitForTimeout(800);
  await page.click('#offlineBtn');
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  menuMs = Date.now() - tMenu;

  // 正常时钟行走 6 秒
  const tMove = Date.now();
  await page.keyboard.down('w');
  await page.waitForTimeout(6000);
  await page.keyboard.up('w');
  moveMs = Date.now() - tMove;

  // 正常时钟查看地图 2 秒
  const tMap = Date.now();
  await page.keyboard.press('m');
  await page.waitForTimeout(2000);
  await page.keyboard.press('Escape');
  mapMs = Date.now() - tMap;

  // 正常时钟预览并真实搭帐（6 秒）→ 拔营
  const tCamp = Date.now();
  await page.keyboard.press('c');
  await page.waitForTimeout(600);
  const canBuild = await page.evaluate(() => {
    const b = document.getElementById('campBuildBtn');
    return b && !b.disabled;
  });
  if (canBuild) {
    await page.click('#campBuildBtn');
    await page.waitForTimeout(6800);
  }
  await page.keyboard.press('Escape');
  campMs = Date.now() - tCamp;

  const snap = await page.evaluate(() => ({
    health: document.querySelector('#need-health .need-value')?.textContent,
    stamina: document.querySelector('#need-stamina .need-value')?.textContent,
    satiety: document.querySelector('#need-satiety .need-value')?.textContent,
    hydration: document.querySelector('#need-hydration .need-value')?.textContent,
    energy: document.querySelector('#need-energy .need-value')?.textContent,
    temp: document.querySelector('#need-temp .need-value')?.textContent,
    weight: document.getElementById('weightText')?.textContent,
  }));

  const totalMs = Date.now() - t0;
  log(`=== F03 正常时钟浏览器体验段 (${new Date().toISOString()}) ===`);
  log(`说明：本记录为真实 Chrome 正常 1x 时钟实机操作段（采购→行走→查图→搭帐）；全程约 69.6 游戏公里 数据见加速规则回放 matrix-60.json。`);
  log(`现实总耗时: ${(totalMs / 1000).toFixed(1)}s | 采购/加载 ${((menuMs / totalMs) * 100).toFixed(0)}% | 行走 ${((moveMs / totalMs) * 100).toFixed(0)}% | 查图 ${((mapMs / totalMs) * 100).toFixed(0)}% | 搭帐 ${((campMs / totalMs) * 100).toFixed(0)}%`);
  log(`末端 HUD 状态: ${JSON.stringify(snap)}`);
  log(`pageerror: ${errors.length}`);
  if (errors.length) process.exit(1);
} finally {
  await browser.close();
}
fs.mkdirSync('docs/tests/v14/regression', { recursive: true });
fs.writeFileSync('docs/tests/v14/regression/experience-f03.txt', logs.join('\n') + '\n');
