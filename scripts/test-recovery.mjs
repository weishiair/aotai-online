import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const errors = [];
async function join(name, offline) {
  const page = await browser.newPage({ viewport: { width: 1152, height: 720 } });
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.stack);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.route('**/js/main.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({
      response: res,
      body:
        (await res.text()) +
        `
   window.hike={
    get story(){return story},
    get stats(){return run?.stats},
    get food(){return run.bag.food},
    get people(){return scene.children.filter(o=>o.name.startsWith('rescued-') && o.visible)},
    get name(){return this.people[0]?.name},
    get position(){return this.people[0]?.position.toArray()},
    get thanks(){return this.people[0]?.children.some(o=>o.isSprite && o.visible && o.position.y>2.1)},
    get prone(){return this.people[0]?.children[0].rotation.x},
    setup(kind){
     const now=Date.now();
     solo.story={id:'local-'+kind,kind,...routePointByDist(14),origin:14,start:now-12500,walking:false,done:false,until:now+50000};
     solo.broadcast({t:'story', story:solo.story});
    },
    stepAside(){state.pos.z+=3},
    observe([x,y,z]){state.pos.set(x,surfaceHeightAt(x,z+5),z+5)},
    approach(){
     const at=routePointByDist(story.s-6);
     state.pos.set(at.x,surfaceHeightAt(at.x,at.z),at.z);
     state.ry=state.yaw=Math.atan2(story.x-at.x,story.z-at.z);state.pitch=.12;
    },
    advance(){
      const plan=solo.travellers[0];
      plan.start-=9500;solo.story.until=Date.now()-1;
      recovered.clear();recovered.add(plan);
    },
    reset:resetRun
   };`,
    });
  });
  await page.goto('http://127.0.0.1:' + process.argv[2]);
  await page.fill('#joinName', name);
  await page.click(offline ? '#offlineBtn' : '#joinBtn');
  await page.waitForFunction(() => window.hike?.stats);
  return page;
}
try {
  const a = await join('知春', false);
  const b = await join('阿青', false);
  const lone = await join('独行', true);
  for (const kind of ['npc', 'light']) {
    await lone.evaluate((k) => {
      hike.setup(k);
      hike.approach();
    }, kind);
    await lone.waitForSelector('#rescueBar');
    await lone.click('#rescueBar');
    await lone.waitForFunction(() => hike.people.length === 1 && hike.prone > 0.1);
    const pos = await lone.evaluate(() => hike.position);
    await lone.waitForFunction(() => hike.thanks && Math.abs(hike.prone) < 0.01);
    assert.deepEqual(await lone.evaluate(() => [hike.stats.npc, hike.food]), [1, 2]);
    await lone.waitForTimeout(2100);
    if (kind === 'npc') await lone.screenshot({ path: 'docs/screens/rescued-thanks.jpg', quality: 88 });
    await lone.evaluate(() => hike.advance());
    await lone.waitForFunction(() => !hike.story && hike.people.length === 1);
    assert.ok(
      await lone.evaluate((p) => Math.hypot(hike.position[0] - p[0], hike.position[2] - p[2]) > 5, pos),
    );
    await lone.evaluate(() => hike.reset());
    await lone.waitForFunction(() => hike.people.length === 0 && hike.stats.npc === 0);
    console.log('PASS solo', kind, 'stand, thank, depart, reset');
  }
  await lone.close();
  await a.waitForFunction(() => hike.story?.kind === 'npc' && !hike.story.walking, undefined, {
    timeout: 40000,
  });
  await a.evaluate(() => hike.approach());
  await b.evaluate(() => {
    hike.approach();
    hike.stepAside();
  });
  await a.waitForTimeout(600);
  await a.keyboard.press('f');
  await a.waitForFunction(() => hike.thanks);
  await b.waitForFunction(() => hike.thanks);
  const first = await b.evaluate(() => hike.position);
  assert.deepEqual(await a.evaluate(() => [hike.stats.npc, hike.food]), [1, 2]);
  assert.deepEqual(await b.evaluate(() => [hike.stats.npc, hike.food]), [0, 3]);
  await a.waitForFunction(() => !hike.story && hike.people.length === 1);
  await a.screenshot({ path: 'docs/screens/rescued-walk.jpg', quality: 88 });
  const c = await join('后来者', false);
  // A traveller now starts further up the trail and may already be walking
  // out of the starting area's draw range. Move only the observer.
  await c.evaluate(pos=>hike.observe(pos),await a.evaluate(()=>hike.position));
  await c.waitForFunction(() => hike.people.length === 1);
  // Compare live frames after the late joiner's initial shader compilation.
  await c.waitForTimeout(1000);
  const [pa, pb, pc] = await Promise.all(
    [a, b, c].map((p) =>
      p.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        return hike.position;
      }),
    ),
  );
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  console.log('online distance walked', dist(pa, first), 'client difference', dist(pa, pb), dist(pb, pc));
  assert.ok(dist(first, pa) > 6 && dist(pa, pb) < 1 && dist(pb, pc) < 1);
  await c.click('#guideBtn');
  await c.waitForFunction(() => /FPS.*往返/.test(document.getElementById('performanceNote').textContent));
  console.log('PASS diagnostics', await c.innerText('#performanceNote'));
  assert.deepEqual(errors, []);
  console.log('PASS rescued traveller persists beyond event, both clients and late join');
} finally {
  await browser.close();
}
