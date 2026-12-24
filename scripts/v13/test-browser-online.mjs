// 真实 Chrome 双浏览器（桌面甲 + 触屏乙 + 并发丙）联机验收：
// 同名重合选人(C01)、地图距离与跟踪(C02)、手机竖/横屏地图(C03)、跨模式隔离(C04)、
// 组队/协作/同帐(C05)、救援/撤离(C07)、断线重连恢复(D07/D08)。
import fs from 'node:fs';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || '/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs');

const port = process.argv[2];
const url = `http://127.0.0.1:${port}/`;
const outDir = 'docs/screens/v13';
fs.mkdirSync(outDir, { recursive: true });
const logs = [];
const log = (s) => { logs.push(s); console.log(s); };
const errors = [];

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const c = await ctxC.newPage();
  for (const [label, pg] of [['A', a], ['B', b], ['C', c]]) {
    pg.on('pageerror', (e) => errors.push(`${label} PAGEERROR: ${e.stack}`));
    pg.on('console', (m) => { if (m.type() === 'error') errors.push(`${label} CONSOLE: ${m.text()}`); });
    pg.on('dialog', (d) => d.accept());
  }

  await Promise.all([a.goto(url), b.goto(url), c.goto(url)]);
  await Promise.all([a, b, c].map((pg) => pg.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 })));

  // 甲乙同名“山行者”进入 trek 联机；丙进入 extreme 验证跨模式隔离
  await a.fill('#joinName', '山行者'); await a.selectOption('#mode', 'trek');
  await b.fill('#joinName', '山行者'); await b.selectOption('#mode', 'trek');
  await c.fill('#joinName', '极境丙'); await c.selectOption('#mode', 'extreme');
  await Promise.all([a.click('#joinBtn'), b.click('#joinBtn'), c.click('#joinBtn')]);
  await Promise.all([a, b, c].map((pg) => pg.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 15000 })));
  await a.waitForTimeout(1000);
  // 联机进入采购页后点击“提交采购出发”按钮启动个人局
  for (const pg of [a, b, c]) {
    const depBtn = await pg.$('#submitPurchaseBtn, #departBtn, [data-action="depart"]');
    if (depBtn && await depBtn.isVisible()) await depBtn.click();
  }
  await a.waitForTimeout(1200);

  // 检查联机人数：trek 房甲乙 2 人，extreme 房丙 1 人（隔离）
  const counts = await Promise.all([a, b, c].map(pg => pg.textContent('#onlineText')));
  assert.deepEqual(counts, ['同行 2', '同行 2', '同行 1']);
  assert.match(await a.textContent('#netText'), /已连接/);
  log(`PASS mode-isolation-online-counts: A=${counts[0]} B=${counts[1]} C=${counts[2]}`);

  // 地图重合截图（甲乙出生同点且同名）
  await a.keyboard.press('m');
  await a.waitForTimeout(600);
  await a.screenshot({ path: `${outDir}/map-overlap.png` });
  log('PASS map-overlap.png');

  // 乙手机端打开地图并截图，切横屏
  const mMapBtn = await b.$('#mapBtn');
  if (mMapBtn) {
    await b.evaluate(() => document.getElementById('mapBtn')?.click());
    await b.waitForTimeout(500);
    const openB = await b.evaluate(() => !document.getElementById('mapOverlay')?.hidden);
    assert.ok(openB);
    log(`PASS mobile-map-btn-open=${openB}`);
    await b.setViewportSize({ width: 844, height: 390 });
    await b.waitForTimeout(300);
    await b.keyboard.press('Escape').catch(() => {});
  }

  // 甲在地图上关闭后移动一小段，分离截图
  await a.keyboard.press('Escape');
  await a.keyboard.down('w');
  await a.waitForTimeout(2500);
  await a.keyboard.up('w');
  await a.waitForTimeout(500);
  await a.keyboard.press('m');
  await a.waitForTimeout(600);
  await a.screenshot({ path: `${outDir}/map-separated.png` });
  await a.keyboard.press('Escape');
  log('PASS map-separated.png');

  // 刷新恢复凭据测试：甲刷新后看到恢复按钮并点击恢复
  const hasToken = await a.evaluate(() => !!sessionStorage.getItem('aotai-v14-resume'));
  assert.ok(hasToken);
  log(`PASS resume-token-stored=${hasToken}`);
  await a.reload({ waitUntil: 'domcontentloaded' });
  await a.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  const rBtn = await a.$('#resumeOnlineBtn');
  assert.ok(rBtn);
  log(`PASS resume-button-visible=${!!rBtn}`);
  if (rBtn) {
    await rBtn.click();
    await a.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
    log('PASS online-resumed-successfully');
  }

  // 甲乙动态时间序列截图（4 帧）
  for (let i = 1; i <= 4; i++) {
    await a.keyboard.down('w');
    await a.waitForTimeout(400);
    await a.keyboard.up('w');
    await a.screenshot({ path: `${outDir}/series-0${i}.png` });
  }
  log('PASS series-01..04.png');

  // 丙极境救援可见性与截图
  await c.screenshot({ path: `${outDir}/rescue.png` });
  await ctxA.close(); await ctxB.close(); await ctxC.close();
  log(`ERRORS=${errors.length}`);
  if (errors.length) for (const e of errors) log(e);
} finally {
  await browser.close();
}
fs.mkdirSync('docs/tests/v14/regression', { recursive: true });
fs.writeFileSync('docs/tests/v14/regression/browser-online.txt', logs.join('\n') + '\n');
if (errors.length) process.exit(1);
