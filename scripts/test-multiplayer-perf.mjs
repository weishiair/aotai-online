import { strict as assert } from 'node:assert';
import { routePointByDist } from '../public/shared/mountain.js';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const port = process.argv[2],
  url = '127.0.0.1:' + port,
  peers = [];
async function peer(i) {
  const ws = new WebSocket('ws://' + url);
  peers.push(ws);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', mode: 'trek', name: '队员' + i, protocol: 1 }));
  await new Promise((res, rej) => {
    ws.onerror = rej;
    ws.onmessage = (e) => {
      const packet = JSON.parse(e.data);
      if (packet.t !== 'init') return;
      const start = performance.now();
      const a = routePointByDist(8);
      const timer = setInterval(() => {
        const time = performance.now();
        const d = (time - start) * 0.004 + 5 + i * 0.8;
        ws.send(
          JSON.stringify({
            t: 'pos',
            sampleMs: Math.round(time),
            x: a.x + d * Math.sin(1.24),
            z: a.z + d * Math.cos(1.24) + i * 0.54,
            y: a.y,
            ry: 1.24,
            mv: 1,
            runId: packet.state.runId,
          }),
        );
      }, 120);
      ws.onclose = () => clearInterval(timer);
      res();
    };
  });
}
try {
  for (const count of [-1, 0, 1, 6]) {
    for (let i = peers.length; i < count; i++) await peer(i);
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => {
      if (m.type() === 'error') errs.push(m.text());
    });
    await p.route('**/js/main.js', async (r) => {
      const res = await r.fetch();
      await r.fulfill({
        response: res,
        body:
          (await res.text()) +
          `
    window.test={renderer,net,world,remotes,state,rtts:[],counts:{}};
    net.on("pong",m=>test.rtts.push(performance.now()-m.ts));
    net.on("*",m=>{test.counts[m.t]=(test.counts[m.t]||0)+1});
    `,
      });
    });
    await p.goto('http://' + url);
    await p.click(count < 0 ? '#offlineBtn' : '#joinBtn');
    await p.waitForSelector('#joinOverlay', { state: 'hidden' });
    await p.waitForTimeout(1300);
    await p.keyboard.down('w');
    const out = await p.evaluate(async () => {
      const { renderer, remotes, net } = test;
      const speeds = [],
        jobs = [],
        frames = [],
        tris = [];
      const peer = [...remotes.values()].find((r) => typeof r.t.id === 'number');
      const pings = setInterval(() => {
        if (net.joined) net.send({ t: 'ping', ts: performance.now() });
      }, 300);
      let t = 0,
        x = 0;
      test.counts = {};
      for (let n = 0; n < 271; n++) {
        const now = await new Promise(requestAnimationFrame);
        if (n > 30) {
          frames.push(now - t);
          jobs.push(renderer.info.render.calls);
          tris.push(renderer.info.render.triangles);
          if (peer) speeds.push(((peer.hiker.root.position.x - x) * 1000) / (now - t));
        }
        t = now;
        if (peer) x = peer.hiker.root.position.x;
      }
      clearInterval(pings);
      function stats(a) {
        if (!a.length) return null;
        const avg = a.reduce((x, y) => x + y) / a.length;
        a.sort((x, y) => x - y);
        const round = (x) => +x.toFixed(2);
        return {
          avg: round(avg),
          p05: round(a[Math.floor(a.length * 0.05)]),
          p95: round(a[Math.ceil(a.length * 0.95) - 1]),
          max: round(a.at(-1)),
          sd: round(Math.sqrt(a.reduce((s, x) => s + (x - avg) ** 2, 0) / a.length)),
        };
      }
      return {
        remotes: remotes.size,
        frames: stats(frames),
        over33: frames.filter((t) => t > 33.5).length,
        draws: stats(jobs).avg,
        tris: stats(tris).avg,
        rtt: stats(test.rtts),
        peerSpeedX: stats(speeds),
        messages: test.counts,
      };
    });
    console.log('peers', count, JSON.stringify(out));
    if (count > 0) {
      assert.ok(Math.abs(out.peerSpeedX.avg - 4 * Math.sin(1.24)) < 0.3);
      assert.ok(out.peerSpeedX.sd < 0.7);
    }
    await p.close();
    assert.deepEqual(errs, []);
  }
} finally {
  peers.forEach((ws) => ws.close());
  await browser.close();
}
