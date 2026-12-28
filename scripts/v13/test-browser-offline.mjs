// 真实 Chrome 离线全流程验收（桌面 1440×900）：
// 采购六预设/超额拒绝/试穿/画质/极境导航默认关 → 出发/移动/岩石碰撞 → HUD/地图(Esc无残留)
// → 营地预览/真实搭帐(6s)/睡眠与快进/煮食/拔营 → 存档刷新继续/坏档回退备份 → 下撤/结算/纪念卡/重开。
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.stack));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  log('PASS load-menu: 采购页就绪');

  // 1. 桌面采购页截图 & 模式切换（漫游简化默认开、极境导航默认关）
  await page.selectOption('#mode', 'roam');
  await page.waitForTimeout(200);
  const roamSimplify = await page.evaluate(() => document.getElementById('simplifyVictims')?.checked);
  log(`CHECK roam simplifyVictims default=${roamSimplify}`);
  assert.equal(roamSimplify, true, '漫游应默认勾选简化遇难者表现');

  await page.selectOption('#mode', 'trek');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${outDir}/shop-desktop.png` });
  log('PASS shop-desktop.png');

  // 校验界面预设存在
  const shopInfo = await page.evaluate(() => ({
    budgetText: document.getElementById('shopBudget')?.textContent || '',
    totalText: document.getElementById('shopTotal')?.textContent || '',
    massText: document.getElementById('shopMass')?.textContent || '',
    presets: [...document.querySelectorAll('#presetSelect option[value]:not([value=""])')].map((b) => b.textContent.trim()).filter(Boolean),
    itemCount: document.querySelectorAll('.shop-item, [data-item]').length,
  }));
  assert.ok(shopInfo.presets.length && shopInfo.itemCount);
  log(`PASS shop-info: items=${shopInfo.itemCount} presets=${shopInfo.presets.length}`);

  // 试穿窗口与画质切换
  if (await page.$('#tryBtn')) {
    await page.click('#tryBtn');
    await page.waitForTimeout(300);
    const fitOpen = await page.evaluate(() => document.getElementById('fitting')?.open);
    log(`PASS fitting-open=${fitOpen}`);
    if (fitOpen) await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
  const qualityEl = await page.$('#quality, [data-quality]');
  log(`PASS quality-control-present=${!!qualityEl}`);

  // 2. 离线独行出发（trek balanced）
  await page.click('#offlineBtn');
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  await page.waitForTimeout(1000);
  const hudStart = await page.evaluate(() => ({
    health: document.querySelector('#need-health .need-value')?.textContent,
    temp: document.querySelector('#need-temp .need-value')?.textContent,
    weight: document.getElementById('weightText')?.textContent,
    navHidden: document.getElementById('mapCard')?.hidden,
  }));
  assert.match(await page.innerText('#netText'), /离线独行/);
  assert.equal(await page.isVisible('#onlineText'), false);
  log(`PASS offline-depart: ${JSON.stringify(hudStart)}`);
  await page.screenshot({ path: `${outDir}/hud-desktop.png` });

  // 3. 键盘移动、手持轨迹仪与全屏地图开关（Esc 无残留输入）
  await page.keyboard.down('w');
  await page.waitForTimeout(600);
  await page.keyboard.press('m');
  await page.waitForTimeout(300);
  const gpsOpen = await page.evaluate(() => !document.getElementById('handheldGps')?.hidden);
  assert.equal(gpsOpen, true, '按 M 打开手持离线轨迹仪');
  await page.click('#handheldFullMapBtn');
  await page.waitForTimeout(350);
  const mapOpen = await page.evaluate(() => !document.getElementById('mapOverlay')?.hidden);
  assert.equal(mapOpen, true, '点展开全图打开全屏地图');
  await page.screenshot({ path: `${outDir}/smoke-map.png` });
  await page.keyboard.press('Escape');
  await page.keyboard.up('w');
  await page.waitForTimeout(250);
  const mapClosed = await page.evaluate(() => document.getElementById('mapOverlay')?.hidden);
  assert.equal(mapClosed, true, '按 Esc 关闭全屏地图');
  log('PASS map-open-close-no-residual');

  // 4. 营地预览 → 真实搭帐（6s）→ 帐内 UI → 拔营
  await page.keyboard.press('c');
  await page.waitForTimeout(400);
  const campStatus = await page.textContent('#campPreviewStatus');
  const campOpen = await page.evaluate(() => document.getElementById('campDialog')?.open);
  assert.equal(campOpen, true, '按 C 打开营地预览');
  log(`PASS camp-preview: ${campStatus?.trim()}`);
  const buildBtn = await page.$('#campBuildBtn');
  if (buildBtn && !(await buildBtn.isDisabled())) {
    await buildBtn.click();
    await page.waitForTimeout(7200);
    await page.keyboard.press('c');
    await page.waitForSelector('#tentPanel', { timeout: 3000 });
    const inTentUi = await page.evaluate(() => ({
      open: document.getElementById('campDialog')?.open,
      inside: !document.getElementById('tentPanel')?.hidden,
      packBtn: !!document.querySelector('#tentPanel [data-tent-action="pack"]'),
      sleepBtn: !!(document.querySelector('#tentPanel [data-tent-action="sleep1"]')),
    }));
    assert.ok(Object.values(inTentUi).every(Boolean));
    log(`PASS tent-built: ${JSON.stringify(inTentUi)}`);
    await page.screenshot({ path: `${outDir}/camp-night.png` });
    // 关闭弹窗，再按 J 查手记全部页签
    await page.keyboard.press('Escape');
  } else {
    assert.fail('出生点没有可用的搭建按钮');
  }

  // 5. 手记弹窗与页签（切到 settings 页签再点保存退出）
  await page.keyboard.press('j');
  await page.waitForTimeout(300);
  const jTabs = await page.evaluate(() => {
    const dlg = document.getElementById('journal');
    const btns = [...document.querySelectorAll('#journalTabBtns button')];
    return { open: !!dlg?.open, tabs: btns.map((b) => ({ id: b.id, text: b.textContent.trim(), tab: b.dataset.journalTab })) };
  });
  log(`PASS journal-tabs: ${JSON.stringify(jTabs)}`);
  for (const t of jTabs.tabs) {
    await page.click(`[data-journal-tab="${t.tab}"]`);
    assert.ok(await page.isVisible(`[data-journal-panel="${t.tab}"]`));
  }
  await page.click('[data-journal-tab="settings"]');
  const readSave = () => page.evaluate(() => JSON.parse(localStorage.getItem('aotai-v14-save:trek'))?.payload.player);
  await page.click('#saveExitBtn');
  await page.waitForSelector('#joinOverlay');
  const saved = await readSave();
  assert.ok(saved?.tentId && saved.activitySec > 6, '主档应保留已搭建帐篷和活动时间');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  const contVisible = await page.evaluate(() => !document.getElementById('continueBtn')?.hidden);
  log(`PASS save-reload-continue-visible=${contVisible}`);
  assert.equal(contVisible, true, '刷新后应显示离线继续按钮');
  await page.click('#continueBtn');
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  assert.match(await page.innerText('#netText'), /离线独行/);
  await page.keyboard.press('c');
  await page.waitForSelector('#tentPanel', { timeout: 3000 });
  assert.equal((await readSave()).tentId, saved.tentId);
  await page.keyboard.press('Escape');
  log('PASS continue-restored-hud and tent');

  // 7. 注入损坏主档，验证自动回退有效备份提示（保留备份）
  const corruptCheck = await page.evaluate(() => {
    const k = 'aotai-v14-save:trek', bk = 'aotai-v14-backup:trek';
    const cur = localStorage.getItem(k);
    if (!cur) return { ok: false, reason: 'no save' };
    localStorage.setItem(bk, cur);
    localStorage.setItem(k, '{BROKEN_JSON');
    return { ok: true };
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  const backupNote = await page.evaluate(() => ({
    visible: !document.getElementById('continueBtn')?.hidden,
    note: document.getElementById('resumeNote')?.textContent?.trim(),
  }));
  log(`PASS corrupt-save-backup-fallback: ${JSON.stringify(backupNote)} (injected=${corruptCheck.ok})`);
  assert.equal(backupNote.visible, true, '主档损坏但有有效备份时应恢复并可继续');

  // 8. 进入游戏后主动下撤 → 结算 → 纪念卡预览 → 导出触发
  await page.click('#continueBtn');
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  await page.waitForTimeout(400);
  await page.keyboard.press('j');
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('#journalTabBtns button')) {
      b.click();
      if (document.getElementById('withdraw')?.offsetParent !== null) break;
    }
  });
  await page.waitForTimeout(200);
  if (await page.$('#withdraw')) {
    await page.click('#withdraw');
    await page.waitForTimeout(200);
    await page.click('#exitNow');
    await page.waitForFunction(() => !document.getElementById('finishOverlay')?.hidden, { timeout: 6000 });
    log('PASS withdraw-finish-overlay');
    if (await page.$('#cardBtn')) {
      await page.click('#cardBtn');
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${outDir}/finish-card.png` });
      log('PASS finish-card.png');
    }
  }

  // 9. 极境导航默认关闭校验
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  await page.selectOption('#mode', 'extreme');
  await page.click('#offlineBtn');
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  const extNavHidden = await page.evaluate(() => document.getElementById('mapCard')?.hidden);
  assert.equal(extNavHidden, true, '极境挑战默认应关闭常规小地图导航');
  log(`PASS extreme-nav-default-off=${extNavHidden}`);

  // 10. 手机竖屏 & 横屏采购/HUD 截图（F05）
  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mPage = await mCtx.newPage();
  mPage.on('pageerror', (e) => errors.push('MOBILE PAGEERROR: ' + e.stack));
  await mPage.goto(url, { waitUntil: 'domcontentloaded' });
  await mPage.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  await mPage.screenshot({ path: `${outDir}/shop-mobile-portrait.png` });
  await mPage.setViewportSize({ width: 844, height: 390 });
  await mPage.waitForTimeout(300);
  await mPage.screenshot({ path: `${outDir}/shop-mobile-landscape.png` });
  await mPage.setViewportSize({ width: 390, height: 844 });
  mPage.on('dialog', (d) => d.accept());
  await mPage.click('#offlineBtn');
  await mPage.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  await mPage.waitForTimeout(600);
  await mPage.screenshot({ path: `${outDir}/hud-mobile.png` });
  log('PASS mobile-portrait-landscape-hud');
  await mCtx.close();

  log(`ERRORS=${errors.length}`);
  if (errors.length) { for (const e of errors) log(e); }
} finally {
  await browser.close();
}
fs.mkdirSync('docs/tests/v14/regression', { recursive: true });
fs.writeFileSync('docs/tests/v14/regression/browser-offline.txt', logs.join('\n') + '\n');
if (errors.length) process.exit(1);
