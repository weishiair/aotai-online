// v1.3 性能采样（F06）：预热后采样 >=180 帧，记录中位/P95 帧间隔、渲染统计，
// 以及 10 次切图/切画质稳定检查；同端口支持对比 M0 基线快照（独立启动）。
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || '/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs');

const port = process.argv[2];
const tag = process.argv[3] || 'v13';
const url = `http://127.0.0.1:${port}/`;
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
  await page.waitForFunction(() => {
    const s = document.getElementById('joinStatus')?.textContent || '';
    const off = document.getElementById('offlineBtn') || document.getElementById('offline');
    return s.includes('就绪') || (off && !off.disabled && s.length > 0 && !s.includes('加载'));
  }, { timeout: 25000 });
  const off = (await page.$('#offlineBtn')) || (await page.$('#offline'));
  await off.click();
  await page.waitForFunction(() => document.getElementById('hud') && !document.getElementById('hud').hidden, { timeout: 15000 });

  // 预热 30 帧 + 采样 180 帧
  const sample = await page.evaluate(async () => {
    const collect = (n) => new Promise((resolve) => {
      const dts = [];
      let prev = performance.now();
      const step = (now) => {
        dts.push(now - prev);
        prev = now;
        if (dts.length >= n) resolve(dts);
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    await collect(30); // warmup
    const dts = await collect(180);
    const s = [...dts].sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)];
    const p95 = s[Math.floor(s.length * 0.95)];
    const avg = dts.reduce((a, b) => a + b, 0) / dts.length;
    const mem = performance.memory ? { usedMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) } : null;
    return { frames: dts.length, avgMs: +avg.toFixed(2), medianMs: +med.toFixed(2), p95Ms: +p95.toFixed(2), maxMs: +s.at(-1).toFixed(2), mem };
  });
  log(`[${tag}] spawn 180 frames: ${JSON.stringify(sample)}`);

  if (tag === 'v13') {
    // 10 次切图与关闭稳定检查
    const memBefore = await page.evaluate(() => performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null);
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('m');
      await page.waitForTimeout(80);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(80);
    }
    const memAfter = await page.evaluate(() => performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null);
    log(`[${tag}] 10x map toggle: memBefore=${memBefore}MB memAfter=${memAfter}MB`);
    // 音频状态检查（如有）
    const audioDbg = await page.evaluate(() => window.__audioDebug || 'ok(no-global-debug-hook)');
    log(`[${tag}] audio: ${JSON.stringify(audioDbg)}`);
  }

  log(`[${tag}] ERRORS=${errors.length}`);
  if (errors.length) for (const e of errors) log(e);
} finally {
  await browser.close();
}
fs.mkdirSync('docs/tests/v14/regression', { recursive: true });
fs.writeFileSync(`docs/tests/v14/regression/perf-${tag}.txt`, logs.join('\n') + '\n');
if (errors.length) process.exit(1);
