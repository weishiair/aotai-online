import assert from 'node:assert/strict';
import { marks } from '../public/shared/progress.js';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const errors = [];
async function open(mobile = false) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 768 },
    hasTouch: mobile,
    isMobile: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
  });
  page.setDefaultTimeout(18000);
  page.on('pageerror', (err) => {
    errors.push(err.stack);
    console.log(err.stack);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.log(m.text().slice(0, 900));
    }
  });
  await page.route('**/js/main.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({
      response: res,
      body:
        (await res.text()) +
        `
  window.survey={state,world,renderer,scene,camera,setPanorama,
   move(s,yaw,pitch,t,phase='sunny'){
    const a=routePointByDist(s);
    state.pos.set(a.x,surfaceHeightAt(a.x,a.z),a.z);
    state.ry=state.yaw=yaw;state.pitch=pitch;
    climate=null;world.dayInfo.timeOfDay=t;world.dayInfo.dayLenSec=1e8;
    applyWeatherMsg({phase,remainSec:9});world.weather.mix=world.weather.target;
    state.wind=1;
   },
   read(){
    const u=scene.getObjectByName('Dayehai').material.uniforms;
    return {level:world.quality,ratio:renderer.getPixelRatio(),shadow:renderer.shadowMap.enabled,mirror:u.uReflection.value,
     size:u.uMirror.value?.image.width||0,gl:renderer.getContext().getError(),calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,...renderer.info.memory};
   }
  };`,
    });
  });
  await page.goto('http://127.0.0.1:' + process.argv[2]);
  await page.waitForFunction(() => window.survey);
  assert.equal(await page.inputValue('#quality'), mobile ? '1' : '2');
  return page;
}
async function enter(page) {
  await page.click('#offlineBtn');
  await page.waitForFunction(() => survey.state.joined);
  await page.waitForTimeout(750);
}
const shot = (page, name) => page.screenshot({ path: 'docs/screens/' + name + '-v12.jpg', quality: 91 });
async function frameTimes(page) {
  return page.evaluate(async () => {
    const times = [];
    for (let i = 0; i <= 120; i++) times.push(await new Promise(requestAnimationFrame));
    const d = times
      .slice(1)
      .map((t, i) => t - times[i])
      .sort((a, b) => a - b);
    return {
      median: d[59],
      p95: d[113],
      avg: (times.at(-1) - times[0]) / 120,
      over33: d.filter((t) => t > 33.5).length,
    };
  });
}
try {
  const page = await open();
  await page.selectOption('#quality', '1');
  await page.reload();
  await page.waitForFunction(() => window.survey);
  assert.equal(await page.inputValue('#quality'), '1');
  await enter(page);
  const lake = [marks[13] - 0.8, -2.18, 0.1, 0.4];
  await page.evaluate((a) => survey.move(...a), lake);
  await page.waitForTimeout(850);
  const samples = [];
  for (const level of [0, 1, 2, 3, 0, 2]) {
    await page.evaluate(() => survey.setPanorama(false));
    await page.click('#guideBtn');
    await page.locator('#qualityOptions button').nth(level).click();
    assert.equal(
      await page.locator('#qualityOptions button').nth(level).getAttribute('aria-pressed'),
      'true',
    );
    await page.click('#guideClose');
    await page.evaluate(() => survey.setPanorama(true));
    await page.waitForTimeout(600);
    const read = await page.evaluate(() => survey.read());
    console.log('lake', read);
    assert.equal(read.level, level);
    assert.equal(read.shadow, level !== 0);
    assert.equal(read.gl, 0);
    assert.equal(read.size, [0, 0, 384, 768][level]);
    assert.equal(read.mirror, level > 1 ? 1 : 0);
    if (samples.length < 4) {
      if (!process.env.QUICK) console.log('lake frame ms', level, await frameTimes(page));
      await shot(page, 'shore-' + level);
    }
    samples.push(read);
  }
  assert.equal(samples[0].textures, samples[4].textures);
  assert.equal(samples[2].textures, samples[5].textures);
  for (const [name, ...args] of [
    ['woods', 10, 1.24, 0.17, 0.5],
    ['sunrise', marks[4] + 19, 1.86, -0.2, 0.286],
    ['gold', marks[9] + 30, 1.31, -0.16, 0.278],
    ['dusk', marks[12] - 17, -1.85, -0.17, 0.73],
    ['stars', marks[12] - 17, -1.8, -0.25, 0.835],
    ['campfire', marks[4] + 20, 1.92, -0.25, 0.821],
    ['moon', marks[9] + 30, 1.93, -0.24, 0.814],
    ['front', marks[9] + 14, -1.55, 0.01, 0.5, 'warning'],
    ['snowstorm', marks[9] + 14, -1.55, 0.01, 0.5, 'storm'],
  ]) {
    await page.evaluate((a) => survey.move(...a), args);
    await page.waitForTimeout(870);
    const read = await page.evaluate(() => survey.read());
    assert.equal(read.gl, 0);
    assert.equal(read.size, 0);
    console.log(name, read.calls, read.triangles, read.textures);
    await shot(page, name);
  }
  await page.evaluate(() => {
    survey.move(0, 1.63, 0.095, 0.39);
    const {x, z} = survey.scene.getObjectByName('Dayehai').position;
    survey.state.pos.set(x - 11.4, 194, z + 0.6);
  });
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => survey.read().mirror), 1);
  await shot(page, 'reflection');
  await page.close();
  const phone = await open(true);
  await enter(phone);
  await phone.tap('#btnGuideMobile');
  await phone.locator('#qualityOptions button').first().tap();
  await shot(phone, 'phone-quality');
  assert.equal(await phone.evaluate(() => survey.read().ratio), 1);
  await phone.locator('#qualityOptions button').nth(1).tap();
  await phone.tap('#guideClose');
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.waitForTimeout(530);
  assert.equal(await phone.evaluate(() => survey.read().ratio), 1.25);
  assert.equal(await phone.evaluate(() => survey.read().gl), 0);
  assert.ok(await phone.evaluate(() => Math.abs(survey.camera.aspect - innerWidth / innerHeight) < 0.001));
  await phone.close();
  assert.deepEqual(errors, []);
  console.log('PASS scenery + persistence, four presets, mirror lifecycle, mobile resize, no WebGL errors');
} finally {
  await browser.close();
}
