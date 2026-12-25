// Exercise the real entry point without injecting hooks into main.js.
import assert from 'node:assert/strict';
import { launch, origin } from './browser.mjs';

const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const requests = new Map();
  const errors = [];
  let sockets = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('websocket', () => sockets++);
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    requests.set(path, (requests.get(path) || 0) + 1);
  });

  // A successful HTTP status alone doesn't mean the data or image can be used.
  await page.route('**/shared/pass-v14.bin', route => route.fulfill({ body: 'short' }), { times: 1 });
  await page.route('**/art/granite.jpg', route => route.fulfill({ body: 'broken' }), { times: 1 });
  await page.goto(origin);
  await page.waitForSelector('#bootRetry');
  assert.match(await page.innerText('#bootStatus'), /地形、岩石贴图下载失败/);
  assert.equal(await page.innerText('#bootCount'), '4 / 6');
  assert.equal(await page.locator('#joinOverlay').evaluate(el => el.inert), true);
  assert.equal(sockets, 0);
  await page.tap('#bootRetry');
  await page.waitForSelector('#boot', { state: 'detached' });
  assert.equal(requests.get('/shared/pass-v14.bin'), 2);
  assert.equal(requests.get('/art/granite.jpg'), 2);
  for (const path of ['/art/ridgelight.bin', '/art/strata.bin', '/art/traverse-relief.png']) {
    assert.equal(requests.get(path), 1, path);
  }
  assert.equal(sockets, 0);
  await page.tap('#joinBtn');
  await page.waitForSelector('#hud');
  assert.equal(sockets, 1);

  // A slow final asset must also gate automatic reconnection on a direct link.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/art/traverse-relief.png', async route => {
    await held;
    await route.continue();
  });
  await page.goto(origin + '/?resume=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#bootCount')?.textContent === '5 / 6');
  assert.equal(sockets, 1);
  release();
  await page.waitForSelector('#hud');
  assert.equal(sockets, 2);
  assert.deepEqual(errors, []);
  await page.close();

  const desktop = await browser.newPage();
  // Block both the modulepreload hint and any fallback import request.
  await desktop.route('**/js/main.js', route => route.abort());
  await desktop.goto(origin);
  await desktop.waitForSelector('#bootRetry');
  assert.equal(await desktop.innerText('#bootRetry'), '刷新重试');
  await desktop.unroute('**/js/main.js');
  await desktop.route('**/alpine-ui.css', route => route.abort(), { times: 1 });
  await desktop.click('#bootRetry');
  await desktop.waitForSelector('#bootRetry');
  assert.equal(await desktop.innerText('#bootRetry'), '刷新重试');
  await desktop.click('#bootRetry');
  await desktop.waitForSelector('#boot', { state: 'detached' });
  assert.equal(await desktop.locator('#joinOverlay').evaluate(el => el.inert), false);
  await desktop.close();

  const stalled = await browser.newPage();
  await stalled.clock.install();
  // Leave both transfers unanswered until the page cancels them.
  await stalled.route('**/art/strata.bin', () => {}, { times: 1 });
  await stalled.route('**/art/granite.jpg', () => {}, { times: 1 });
  await stalled.goto(origin, { waitUntil: 'domcontentloaded' });
  await stalled.waitForFunction(() => document.querySelector('#bootCount')?.textContent === '4 / 6');
  await stalled.clock.fastForward(31000);
  await stalled.waitForSelector('#bootRetry', { timeout: 5000 });
  assert.match(await stalled.innerText('#bootStatus'), /岩层纹理、岩石贴图下载失败/);
  await stalled.click('#bootRetry');
  await stalled.waitForSelector('#boot', { state: 'detached' });
  await stalled.close();

  const url = origin + '/shared/pass-v14.bin';
  const first = await fetch(url);
  const etag = first.headers.get('etag');
  await first.arrayBuffer();
  assert.ok(etag);
  const cached = await fetch(url, { headers: { 'If-None-Match': etag } });
  assert.equal(cached.status, 304);
  assert.equal((await cached.arrayBuffer()).byteLength, 0);
  const changed = await fetch(url, { headers: { 'If-None-Match': '"old"' } });
  assert.equal(changed.status, 200);
  assert.ok((await changed.arrayBuffer()).byteLength > 0);
  console.log('PASS web preload, retry, delayed resume, startup recovery and cache validation');
} finally {
  await browser.close();
}
