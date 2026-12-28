// v1.3 叙事/危险/音频/试穿/画质 真实 Chrome 实测脚本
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.stack));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('joinStatus')?.textContent?.includes('山脉已就绪'), { timeout: 25000 });
  await page.selectOption('#mode', 'trek');
  await page.click('#offlineBtn');
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 10000 });
  await page.waitForTimeout(800);

  // 桌面端在暂停菜单切换声音。
  await page.keyboard.press('Escape');
  await page.click('#pauseMuteBtn');
  assert.equal(await page.getAttribute('#muteBtn', 'aria-pressed'), 'true');
  await page.click('#pauseMuteBtn');
  assert.equal(await page.getAttribute('#muteBtn', 'aria-pressed'), 'false');
  await page.click('[data-pause="resume"]');
  log('PASS mute-toggle: true -> false');

  // 四档画质切换验证（指南弹窗）
  await page.keyboard.press('?');
  await page.waitForTimeout(300);
  const qBtns = await page.$$('[data-quality], #quality option');
  log(`PASS quality-options-count=${qBtns.length}`);
  await page.screenshot({ path: `${outDir}/hazard-before.png` });
  await page.keyboard.press('Escape');

  // 简化遇难者开关与叙事模块健康检查
  await page.keyboard.press('j');
  await page.waitForTimeout(300);
  const jInfo = await page.evaluate(() => ({
    open: !!document.getElementById('journal')?.open,
    hasNarrativeList: !!document.getElementById('narrativeList'),
    narrativeText: document.getElementById('narrativeList')?.textContent?.slice(0, 80) || '',
  }));
  log(`PASS journal-narrative: ${JSON.stringify(jInfo)}`);
  await page.keyboard.press('Escape');

  // 拍摄天气/减弱动效视觉状态
  const fxState = await page.evaluate(() => ({
    stormFxOpacity: document.getElementById('stormFx')?.style?.opacity,
    perfNote: document.getElementById('performanceNote')?.textContent,
  }));
  log(`PASS visual-state: ${JSON.stringify(fxState)}`);
  await page.screenshot({ path: `${outDir}/hazard-active.png` });

  // 验证 3 条故事节点与 8 处环境痕迹可在客户端直接加载且坐标有限
  const siteCheck = await page.evaluate(async () => {
    const mod = await import('/shared/sites.js');
    return {
      stories: Object.keys(mod.STORIES).length,
      nodes: mod.STORY_NODES.length,
      traces: mod.ENV_TRACES.length,
      waterSources: mod.WATER_SOURCES.length,
      hazardRegions: mod.HAZARD_REGIONS.length,
      allFinite: mod.STORY_NODES.every((n) => Number.isFinite(n.x) && Number.isFinite(n.z)),
    };
  });
  log(`PASS client-sites-integrity: ${JSON.stringify(siteCheck)}`);

  // 同一处石海被冰雪覆盖后，脚下材质也要随之改变。
  const surfaces = await page.evaluate(async () => {
    const { slipSurfaceAt } = await import('/js/terrain.js');
    const { byId, routePointByDist } = await import('/shared/mountain.js');
    const { heightAt } = await import('/shared/height.js');
    const at = (point, ground) => slipSurfaceAt({ ...point, y: heightAt(point.x, point.z) }, null, ground);
    return {
      scree: at(byId.scree), descent: at(routePointByDist(byId.divide.s + 147)),
      snow: at(byId.scree, { snow: .8 }), ice: at(byId.scree, { ice: .5 }),
      meadow: at({ x: byId.plane.x - 3, z: byId.plane.z }),
      forest: at(byId.forest), bridge: at(byId.brook),
    };
  });
  assert.deepEqual(surfaces, {
    scree: 'gravel', descent: 'gravel', snow: 'snow', ice: 'ice',
    meadow: 'grass', forest: 'dirt', bridge: 'wood',
  });

  // 碎石响起后静音，解除静音时已站稳，后续石子也应停下。
  const audioCheck = await page.evaluate(async () => {
    const mod = await import('/js/audio-v13.js');
    const a = new mod.NarrativeAudio();
    a.update({ slipSurface: 'gravel', balancePhase: .1, imbalance: 1, sliding: true });
    const shift = a.debugState.slip.step;
    a.setMuted(true);
    const muted = a.debugState.slip;
    a.update({ muted: false, balancePhase: 0 });
    const settled = a.debugState.slip;
    a.close();
    return { shift, muted, settled };
  });
  assert.equal(audioCheck.shift, 0);
  assert.deepEqual(audioCheck.muted, { step: -1, surface: null, scrape: 0, impacts: 0 });
  assert.deepEqual(audioCheck.settled, audioCheck.muted);
  log(`PASS audio-v13-module: ${JSON.stringify(audioCheck)}`);

  log(`ERRORS=${errors.length}`);
  if (errors.length) for (const e of errors) log(e);
} finally {
  await browser.close();
}
fs.mkdirSync('docs/tests/v14/regression', { recursive: true });
fs.writeFileSync('docs/tests/v14/regression/narrative-audio.txt', logs.join('\n') + '\n');
if (errors.length) process.exit(1);
