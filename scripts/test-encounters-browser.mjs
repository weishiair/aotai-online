import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const errors = [];
async function join(reverse) {
  const page = await browser.newPage({
    viewport: reverse ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: reverse,
    isMobile: reverse,
  });
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.route('**/js/main.js', async (r) => {
    const response = await r.fetch();
    await r.fulfill({
      response,
      body:
        (await response.text()) +
        `
    window.sight={state,world,scene,camera,remotes,addRemote,removeRemote,updateRemotes,
      get story(){return story}, point:routePointByDist,groundY,
      get guest(){return scene.getObjectByName('story-guest')},
      get self(){return self}, get now(){return serverNow()},
    };
  `,
    });
  });
  await page.goto('http://127.0.0.1:' + process.argv[2]);
  await page.fill('#joinName', reverse ? '回望' : '望山');
  await page.selectOption('#mode', 'trek');
  await page.click('#joinBtn');
  await page.waitForFunction(() => window.sight?.state.joined);
  if (reverse) await page.evaluate(() => (sight.state.yaw += Math.PI));
  return page;
}
try {
  const a = await join(false),
    b = await join(true);
  await a.waitForFunction(() => sight.remotes.size >= 4);
  const fade = await a.evaluate(() => {
    const { state, addRemote, removeRemote, remotes, updateRemotes, self } = sight;
    const packet = {
      id: 'bot-test',
      x: state.pos.x + 165,
      y: state.pos.y,
      z: state.pos.z,
      ry: 0,
      mv: 1,
      color: '#ff0000',
      loadout: 'light',
      name: '测试',
    };
    addRemote(packet);
    const r = remotes.get(packet.id),
      h = r.hiker;
    const values = [];
    for (const range of [165, 155, 150, 132, 114, 100, 65, 45, 160]) {
      packet.x = state.pos.x + range;
      r.motion.push(packet, performance.now(), true);
      updateRemotes(0.016, performance.now());
      values.push([
        range,
        h.root.visible
          ? (h.body.children[0].children.find((o) => o.isMesh)?.material.opacity ??
            [...h.aiMaterials.values()][0].opacity)
          : 0,
        h.root.visible ? h.tag.material.opacity : 0,
      ]);
    }
    const own = self.upper.children[0].material.opacity;
    removeRemote(packet.id);
    return { values, own };
  });
  console.log('range, body, name', fade);
  const opacity = fade.values.map((v) => v[1]);
  assert.equal(fade.own, 1);
  assert.ok(opacity[0] === 0 && opacity[1] === 0 && opacity[5] === 1 && opacity[8] === 0);
  for (let j = 2; j <= 5; j++) assert.ok(opacity[j] > opacity[j - 1]);
  assert.equal(fade.values[5][2], 0);
  assert.equal(fade.values[7][2], 1);
  const sample = async (page) => {
    await page.waitForFunction(() => sight.story?.walking);
    return page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      const { story: e, guest, state, camera, point, groundY } = sight;
      const origin = point(e.origin);
      const x = origin.x,
        z = origin.z;
      const pos = state.pos.clone().set(x, groundY(x, z) + 1, z);
      const projection = pos.clone().project(camera);
      const dist = Math.hypot(state.pos.x - x, state.pos.z - z);
      const eye = camera.position;
      let occluded = false;
      for (let i = 1; i < 100; i++) {
        const mid = eye.clone().lerp(pos, i / 100);
        if (groundY(mid.x, mid.z) > mid.y + 0.2) occluded = true;
      }
      return {
        origin: e.origin,
        id: e.id,
        age: sight.now - e.start,
        dist,
        hidden: !guest.visible,
        occluded,
        ndc: projection.toArray(),
        safe:
          dist >= 155 ||
          occluded ||
          Math.abs(projection.x) > 1 ||
          Math.abs(projection.y) > 1 ||
          projection.z > 1,
      };
    });
  };
  const samples = await Promise.all([a, b].map(sample));
  console.log('first appearance', samples);
  assert.equal(samples[0].id, samples[1].id);
  assert.equal(samples[0].origin, samples[1].origin);
  for (const s of samples) assert.ok(s.safe && s.age < 1100);
  await a.waitForTimeout(1100);
  await a.evaluate(() => {
    const { story: e, state, point, groundY } = sight;
    const at = point(e.s - 19);
    state.pos.set(at.x, groundY(at.x, at.z), at.z);
    state.yaw = state.ry = Math.atan2(e.x - at.x, e.z - at.z);
  });
  await a.waitForFunction(() => sight.guest.visible);
  await a.waitForTimeout(650);
  const pos = await a.evaluate(() => sight.guest.position.toArray());
  await a.waitForTimeout(850);
  const next = await a.evaluate(() => sight.guest.position.toArray());
  const moved = Math.hypot(next[0] - pos[0], next[2] - pos[2]);
  assert.ok(moved > 1 && moved < 3.5);
  await a.screenshot({ path: 'docs/screens/approach-v122.jpg', quality: 89 });
  assert.deepEqual(errors, []);
  console.log('PASS different camera directions, safe shared site, walk in view', moved);
} finally {
  await browser.close();
}
