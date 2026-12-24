import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.stack);
  });
  await p.route('**/js/main.js', async (r) => {
    const response = await r.fetch();
    await r.fulfill({
      response,
      body:
        (await response.text()) +
        `
 window.probe={state,world,scene,move,footing,groundY,THREE,WAYPOINTS};
 `,
    });
  });
  await p.goto('http://127.0.0.1:' + process.argv[2]);
  await p.click('#offlineBtn');
  await p.waitForFunction(() => window.probe?.state.joined);
  const result = await p.evaluate(async () => {
    const { state, world, scene, move, footing, groundY: g, THREE, WAYPOINTS } = probe;
    const { fork } = await import('/shared/progress.js');
    const { ROUTE_SAMPLES } = await import('/shared/mountain.js');
    const c = world.collision,
      h = c.surface;
    const { Vector3: V, Matrix4: M } = THREE;
    const matrix = new M();
    const targets = [];
    let count = 0,
      shore = 0;
    world.setQuality(0);
    scene.traverse((m) => {
      if (m.userData.solidRock) shore++;
      if (
        !m.isInstancedMesh ||
        m.userData.thin ||
        !m.userData.total ||
        m.geometry.attributes.position.count !== 240
      )
        return;
      count += m.count;
      if (m.count !== m.userData.total) throw Error('missing rocks on low');
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, matrix);
        const { x, z } = new V().setFromMatrixPosition(matrix);
        if (h(x, z) - g(x, z) > 2.5) targets.push([x, z]);
      }
    });
    const pos = (x, z) => new V(x, g(x, z), z);
    // A vertical step with known dimensions exercises blocking independently
    // of the height function used by the in-game rocks.
    const { rockCollision } = await import('/js/rock-collision.js');
    const base = state.pos.clone();
    const cliff = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 7, 8), new THREE.MeshBasicMaterial(), 1);
    cliff.setMatrixAt(0, new M().makeTranslation(base.x, base.y - 0.5, base.z));
    const synthetic = rockCollision(new THREE.Group().add(cliff), new THREE.Group());
    const wall = base.clone();
    wall.x += 5;
    synthetic.resolve({ grounded: true, pos: wall }, base.x - 5, base.z);
    if (wall.x >= base.x - 1.5 || wall.x <= base.x - 2) throw Error('wall crossing');
    const sight = base.clone();
    sight.x += 5;
    sight.y += 1;
    synthetic.clipCamera(sight.clone().add(new V(-10, 0, 0)), sight);
    if (Math.abs(sight.x - base.x + 1.74) > 0.001) throw Error('camera contact');
    const exit = base.clone();
    exit.y += 3;
    exit.x += 2;
    synthetic.resolve({ grounded: true, pos: exit }, base.x, base.z);
    if (exit.x < base.x + 1.99) throw Error('blocked ledge exit');
    const fall = { ...state, ...footing(), mode: 'trek', pos: base.clone() };
    fall.pos.y += 3;
    for (let i = 0; i < 24 && !fall.fallLeft; i++)
      move(fall, { x: i < 6 ? 1 : 0, z: 0, sprint: true }, 0.05, g, g, 0, synthetic);
    if (!fall.fallLeft) throw Error('no fall from rock');
    cliff.geometry.dispose();
    cliff.material.dispose();
    cliff.dispose();
    let samples = 0,
      blocked = 0;
    for (const line of [ROUTE_SAMPLES, fork])
      for (let i = 1; i < line.length; i++) {
        const [x, , z] = line[i - 1],
          [u, , v] = line[i];
        const n = Math.ceil(Math.hypot(u - x, v - z) / 0.2);
        let old = pos(x, z);
        for (let j = 1; j <= n; j++) {
          const next = pos(x + ((u - x) * j) / n, z + ((v - z) * j) / n);
          const a = { pos: next.clone(), grounded: true };
          const y = c.resolve(a, old.x, old.z);
          samples++;
          if (a.pos.distanceTo(next) > 0.001 || y > next.y + 0.31) blocked++;
          old = next;
        }
      }
    const run = (x, z, mode = 'roam') => ({ ...state, ...footing(), mode, pos: pos(x, z), stamina: 100 });
    const advance = (a, x, z, jump = false, dt = 0.05) =>
      move(a, { x, z, jump, sprint: true }, dt, g, g, 0, c);
    let checks = 0,
      clipped = 0,
      slide = 0,
      penetration = 0,
      landed = 0,
      jumped = 0,
      shot;
    for (const [x, z] of targets.slice(0, 48)) {
      for (const [u, v] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ]) {
        const a = run(x - u * 6, z - v * 6);
        if (h(a.pos.x, a.pos.z) > a.pos.y + 0.01) continue;
        const origin = a.pos.clone();
        origin.y += 1.26;
        const goal = new V(x, g(x, z) + 1.25, z);
        const end = goal.clone();
        c.clipCamera(origin, end);
        if (goal.distanceTo(end) > 0.2) clipped++;
        checks++;
        for (let i = 0; i < 8; i++) {
          advance(a, u, v);
          if (a.pos.y < h(a.pos.x, a.pos.z) - 0.001) penetration++;
        }
        if (Math.abs((a.pos.x - x) * v - (a.pos.z - z) * u) > 0.15) slide++;
        if (!shot && a.pos.distanceTo(goal) < 4 && (x - a.pos.x) * u + (z - a.pos.z) * v > 1)
          shot = [...a.pos.toArray(), Math.atan2(x - a.pos.x, z - a.pos.z)];
      }
      const a = run(x, z);
      a.pos.y = h(x, z) + 1;
      a.grounded = false;
      a.takeoff = a.pos.y;
      for (let i = 0; i < 12; i++) advance(a, 0, 0);
      if (a.grounded && Math.abs(a.pos.y - h(x, z)) < 0.001) landed++;
      advance(a, 0, 0, true);
      for (let i = 0; i < 4; i++) advance(a, 0, 0);
      if (a.pos.y > h(x, z) + 0.8) jumped++;
    }
    world.setQuality(2);
    if (shot) {
      state.pos.set(...shot);
      state.yaw = state.ry = shot[3];
      state.pitch = 0.21;
    }
    return { count, shore, samples, blocked, checks, clipped, slide, penetration, landed, jumped, shot };
  });
  console.log(result);
  assert.ok(result.count >= 4600 && result.shore >= 20);
  assert.equal(result.blocked, 0);
  assert.ok(result.checks > 50 && result.clipped === result.checks && result.slide > 15);
  assert.equal(result.penetration, 0);
  assert.equal(result.landed, 48);
  assert.equal(result.jumped, 48);
  await p.waitForTimeout(1400);
  await p.screenshot({ path: 'docs/screens/rocks-v121.jpg', quality: 90 });
  assert.deepEqual(errors, []);
  console.log('PASS low quality rocks, routes, camera, jumping and landing');
} finally {
  await browser.close();
}
