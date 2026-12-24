import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const errors = [];
try {
  for (const mobile of [false, true]) {
    const p = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      hasTouch: true,
      isMobile: mobile,
    });
    p.on('pageerror', (e) => errors.push(e.message));
    if (!mobile)
      await p.addInitScript(() => {
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 10 });
        const original = window.matchMedia.bind(window);
        window.matchMedia = (q) =>
          q.includes('pointer') ? original(q.includes('fine') ? 'all' : 'not all') : original(q);
      });
    await p.route('**/js/main.js', async (r) => {
      const response = await r.fetch();
      await r.fulfill({ response, body: (await response.text()) + '\nwindow.probe=state;' });
    });
    await p.goto('http://127.0.0.1:' + process.argv[2]);
    await p.waitForFunction(() => window.probe);
    async function verify(touch) {
      for (const id of ['#joystick', '#btnJump', '#btnSprint'])
        assert.equal(await p.isVisible(id), touch, id);
      if (!touch)
        assert.ok(
          await p.evaluate(() => !probe.touchSprint && !probe.touchJump && !probe.joy.x && !probe.joy.y),
        );
    }
    assert.equal(await p.evaluate(() => document.body.classList.contains('touch-mode')), mobile);
    if (mobile) await p.tap('#offlineBtn');
    else await p.click('#offlineBtn');
    await p.waitForFunction(() => probe.joined);
    await p.waitForTimeout(850);
    await verify(mobile);
    await p.screenshot({ path: 'docs/screens/' + (mobile ? 'touch' : 'desktop') + '-v121.jpg', quality: 89 });
    if (!mobile) {
      assert.equal(
        await p.evaluate(() => getComputedStyle(document.querySelector('#campBtn'), '::after').content),
        '"C"',
      );
      await p.tap('#steadyBtn');
      await p.waitForFunction(() => probe.steady);
      await verify(true);
    }
    const cd = await p.context().newCDPSession(p);
    const points = [];
    for (const id of ['#joyBase', '#btnSprint']) {
      const b = await p.locator(id).boundingBox();
      points.push({
        id: points.length + 1,
        x: b.x + b.width / 2,
        y: b.y + b.height * (points.length ? 0.5 : 0.15),
      });
    }
    await cd.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    await p.waitForFunction(() => probe.touchSprint && probe.joy.y > 0);
    await p.keyboard.press('w');
    await verify(false);
    await cd.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await p.touchscreen.tap(200, 360);
    await verify(true);
    await p.mouse.move(230, 340);
    await p.mouse.move(310, 330);
    await verify(false);
    await p.touchscreen.tap(200, 360);
    await verify(true);
    await p.mouse.wheel(0, 100);
    await p.waitForFunction(() => !document.body.classList.contains('touch-mode'));
    await verify(false);
    await p.setViewportSize({ width: 620, height: 750 });
    await verify(false);
    console.log(
      'PASS',
      mobile ? 'phone' : 'hybrid laptop',
      'startup, touch + sprint, keyboard reset, mouse, wheel, resize',
    );
    await p.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
