import { strict as assert } from 'node:assert';
import { marks } from '../public/shared/progress.js';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => {
    console.log(e.stack);
    errors.push(e.message);
  });
  page.on('console', (msg) => {
    if (['error', 'warning'].includes(msg.type())) {
      console.log(msg.text().slice(0, 1000));
      if (msg.type() === 'error') errors.push(msg.text());
    }
  });
  await page.route('**/js/main.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({
      response: res,
      body:
        (await res.text()) +
        `
 window.survey={state,scene,renderer,world,camera,self:()=>self,move(s,yaw,pitch){
 const a=routePointByDist(s),b=routePointByDist(s+8);
 state.pos.set(a.x,heightAt(a.x,a.z),a.z);
 state.ry=state.yaw=yaw??Math.atan2(b.x-a.x,b.z-a.z);state.pitch=pitch;
 climate=null;world.dayInfo.timeOfDay=yaw===1.86 ? .294 : .355;
 applyWeatherMsg({phase:'sunny',remainSec:100});
 if(!document.body.classList.contains('panorama'))setPanorama(true);
 }};
 `,
    });
  });
  await page.goto('http://127.0.0.1:' + process.argv[2]);
  await page.waitForFunction(() => window.survey, undefined, { timeout: 11000 });
  await page.click('#offlineBtn');
  await page.waitForFunction(() => window.survey.state.joined);
  await page.waitForTimeout(1350);
  await page.screenshot({ path: 'docs/screens/start-v12.jpg', quality: 87 });
  for (const [name, s, yaw, pitch] of [
    ['ascent', marks[3] - 85, null, 0.12],
    ['ridge', marks[4] + 24, null, 0.16],
    ['valley', marks[4] + 19, 1.86, -0.15],
    ['cliffs', marks[9] + 30, 2.55, 0.1],
    ['summit', marks[12] - 13, 2.55, 0.04],
    ['lake', marks[13] - 18, null, 0.22],
  ]) {
    await page.evaluate((a) => survey.move(...a), [s, yaw, pitch]);
    await page.waitForTimeout(700);
    console.log(
      name,
      await page.evaluate(() => {
        const tree = survey.scene.getObjectByName('Qinling');
        return [
          tree.children.length,
          tree.children.filter((c) => c.visible).length,
          survey.renderer.info.render.triangles,
          survey.renderer.info.render.calls,
          survey.renderer.info.memory,
        ];
      }),
    );
    const result = await page.evaluate(async () => {
      const { surfaceHeightAt, DX, DZ, NX, NZ } = await import('/shared/height.js');
      const { ROUTE_KM, ALT_SCALE, WAYPOINTS, worldYToAlt } = await import('/shared/mountain.js');
      const tree = survey.scene.getObjectByName('Qinling'),
        p = survey.state.pos;
      // Pair the exact edge intervals used by adjacent tiles, including stitched edges.
      const seams = new Set();
      let error = 0,
        checked = 0,
        levels = new Set(),
        flips = 0;
      for (const m of tree.children) {
        if (!m.visible) continue;
        const g = m.geometry,
          a = g.attributes.position,
          id = g.index.array;
        const x = Math.round(a.getX(0) / DX + NX / 2),
          z = Math.round(a.getZ(0) / DZ + NZ / 2);
        const step = Math.round((a.getX(1) - a.getX(0)) / DX);
        levels.add(step);

        const near = step === 1 && Math.hypot(a.getX(544) - p.x, a.getZ(544) - p.z) < 15;
        for (let k = 0; k < id.length; k += 3) {
          const i = id[k],
            j = id[k + 1],
            l = id[k + 2];
          if (i === j || j === l || l === i) continue;
          if (near) {
            const u = (a.getX(i) + a.getX(j) + a.getX(l)) / 3,
              v = (a.getZ(i) + a.getZ(j) + a.getZ(l)) / 3;
            if (Math.hypot(u - p.x, v - p.z) < 6) {
              checked++;
              error = Math.max(
                error,
                Math.abs(surfaceHeightAt(u, v) - (a.getY(i) + a.getY(j) + a.getY(l)) / 3),
              );
            }
          }
          const ix = i % 33,
            iz = (i / 33) | 0,
            jx = j % 33,
            jz = (j / 33) | 0,
            lx = l % 33,
            lz = (l / 33) | 0;
          if ((jx - ix) * (lz - iz) - (jz - iz) * (lx - ix) > 0) flips++;
          if (ix > 0 && ix < 32 && iz > 0 && iz < 32 && jx > 0 && jx < 32 && jz > 0 && jz < 32) continue;
          edge(ix, iz, jx, jz);
          edge(jx, jz, lx, lz);
          edge(lx, lz, ix, iz);
        }
        function edge(u, v, w, h) {
          if (!((u === w && (u === 0 || u === 32)) || (v === h && (v === 0 || v === 32)))) return;
          const ax = x + step * u,
            az = z + step * v,
            bx = x + step * w,
            bz = z + step * h;
          if ((ax === bx && (ax === 0 || ax === NX)) || (az === bz && (az === 0 || az === NZ))) return;
          const A = ax + az * (NX + 1),
            B = bx + bz * (NX + 1),
            key = Math.min(A, B) + ':' + Math.max(A, B);
          if (!seams.delete(key)) seams.add(key);
        }
      }
      return {
        levels: levels.size,
        error,
        checked,
        flips,
        unmatched: seams.size,
        km: ROUTE_KM,
        scale: ALT_SCALE,
        heights: WAYPOINTS.map((w) => worldYToAlt(surfaceHeightAt(w.x, w.z))),
      };
    });
    console.log(name, JSON.stringify(result));
    assert.ok(
      result.checked > 1000 &&
        result.error < 0.001 &&
        !result.flips &&
        !result.unmatched &&
        result.levels === 7,
    );
    assert.ok(Math.abs(result.km - 43.51) < 0.001 && result.scale === 8);
    await page.screenshot({ path: 'docs/screens/' + name + '-v12.jpg', quality: 90 });
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
