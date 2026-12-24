import assert from 'node:assert/strict';
import { MAP_VERSION, ROUTE_KM, WAYPOINTS as w } from '../public/shared/mountain.js';
const port = process.argv[2],
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sockets = [];
async function connect(name, mode = 'trek', loadout = 'balanced') {
  const ws = new WebSocket('ws://127.0.0.1:' + port),
    msgs = [];
  sockets.push(ws);
  let seq = 0;
  const send = (data) => ws.send(JSON.stringify(data));
  const c = {
    msgs,
    send,
    ws,
    async until(pred, timeout = 3000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const msg = msgs.find(pred);
        if (msg) return msg;
        await wait(10);
      }
      throw Error(name + ' timeout ' + pred + ' ' + JSON.stringify(msgs.slice(-2)));
    },
    async act(action, extra = {}, ok = true) {
      const m = { t: 'action', runId: c.state.runId, requestId: ++seq, action, ...extra };
      send(m);
      const result = await c.until((x) => x.t === 'result' && x.requestId === m.requestId);
      if (ok !== null) assert.equal(result.ok, ok, action + ' ' + result.reason);
      return { ...result, m };
    },
    async pos(i, mv = 1) {
      await wait(65);
      send({ t: 'pos', runId: c.state.runId, ...w[i], y: 50, mv });
      await wait(25);
    },
    async reset() {
      const previous = c.state.runId;
      send({ t: 'reset_run', runId: previous });
      await c.until((m) => m.t === 'reset_ok' && m.previous === previous);
      assert.notEqual(c.state.runId, previous);
      assert.equal(c.state.progress.visited.length, 1);
    },
  };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    msgs.push(m);
    if (
      m.state &&
      (!c.state ||
        m.t === 'reset_ok' ||
        (m.state.runId === c.state.runId && c.state.version <= m.state.version))
    )
      c.state = m.state;
  };
  ws.onopen = () => send({ t: 'join', name, protocol: 1, mode, loadout });
  c.init = await c.until((m) => m.t === 'init');
  c.id = c.init.id;
  assert.equal(c.init.mode, mode);
  assert.equal(c.init.map, MAP_VERSION);
  assert.equal(c.init.routeKm, ROUTE_KM);
  return c;
}
const target = (c) => ({ targetId: c.id, targetRun: c.state.runId });
const rescue = (c) => ({ ...target(c), downId: c.state.down.id });
try {
  const a = await connect('甲'),
    b = await connect('乙'),
    c = await connect('丙', 'trek', 'light'),
    d = await connect('丁', 'extreme');
  assert.equal(d.init.players.filter((p) => typeof p.id === 'number').length, 1);
  assert.deepEqual(a.init.weather.front, b.init.weather.front);
  assert.ok(!b.init.players.some((p) => p.bag || p.stats));
  await a.act('help');
  await a.act('help', {}, false);
  assert.ok(!d.msgs.some((m) => m.kind === 'help'));
  const gift = await a.act('gift', target(c));
  a.send(gift.m);
  await wait(50);
  assert.equal(a.state.bag.food + c.state.bag.food, 5);
  assert.equal(c.state.bag.food, 3);
  await c.pos(1);
  await c.act('collect');
  assert.deepEqual([c.state.bag.food, c.state.bag.boxes[0]], [4, 1]);
  await c.act('collect', {}, false);
  await c.act('eat');
  await c.act('eat', {}, false);
  await c.act('collect');
  assert.deepEqual([c.state.bag.food, c.state.bag.boxes[0]], [4, 0]);
  await c.pos(0);
  await b.act('gift', target(c), false);
  assert.equal(b.state.bag.food, 3);
  await b.act('team', target(a));
  await a.act('accept', { inviteId: a.state.invite.id });
  await a.act('meet', { index: 1 });
  assert.equal(b.state.meeting, 1);
  await wait(1550);
  await a.act('link', target(b));
  await b.act('reject', { inviteId: b.state.invite.id });
  assert.ok(!a.state.linked);
  await b.act('link', target(a));
  await a.act('accept', { inviteId: a.state.invite.id });
  assert.equal(b.state.linked, a.id);
  await b.act('unlink');
  assert.ok(!a.state.linked);
  await Promise.all([a.pos(1, 3), b.pos(1, 3)]);
  await b.act('cook');
  await b.act('wait');
  await a.act('collect');
  await c.pos(1);
  console.log('PASS 模式隔离、互赠幂等、满包、补领、组队、集合、拒绝、搀扶、共同扎营与煮食');
  await c.act('down');
  const event = rescue(c);
  const sum = a.state.bag.food + b.state.bag.food;
  const rs = await Promise.all([a.act('rescue', event, null), b.act('rescue', event, null)]);
  assert.equal(rs.filter((x) => x.ok).length, 1);
  assert.equal(a.state.bag.food + b.state.bag.food, sum - 1);
  await a.act('rescue', event, false);
  await c.pos(1, 4);
  assert.equal(c.state.stats.lifted, 1);
  assert.equal(c.state.stats.downs, 1);
  assert.ok(!c.state.down);
  for (const client of [a, b, c]) assert.equal(client.msgs.filter((m) => m.kind === 'rescued').length, 1);
  await c.act('down');
  const second = rescue(c);
  assert.notEqual(second.downId, event.downId);
  await c.pos(1);
  await a.act('rescue', event, false);
  c.ws.close();
  await b.until((m) => m.t === 'leave' && m.id === c.id);
  await a.act('rescue', second, false);
  console.log('PASS 三人并发救援、旧编号、迟到 mv=4、断线');
  const previous = a.state.runId;
  for (const points of [[13], [3, 4, 8, 13], [3, 4, 13, 12], [3, 12, 13]]) {
    await a.reset();
    for (const i of points) await a.pos(i);
    const rejection = await a.act('finish', {}, false);
    assert.ok(rejection.target && rejection.retryMs > 0);
    await a.act('finish', {}, false);
  }
  await a.reset();
  await a.act('eat', { runId: previous }, false);
  assert.equal(a.state.bag.food, 3);
  await b.reset();
  await b.act('team', target(a));
  await a.act('accept', { inviteId: a.state.invite.id });
  await b.act('withdraw');
  assert.equal(b.state.outcome, 'withdraw');
  assert.ok(!a.state.outcome);
  await b.act('finish', {}, false);
  for (const i of [3, 8, 11, 12, 13]) await a.pos(i);
  const fin = await a.act('finish', { seconds: 999, rescueOthers: 80, visited: 14 });
  assert.equal(a.state.seconds, 30);
  assert.equal(a.state.stats.rescueOthers, 0);
  a.send(fin.m);
  await wait(80);
  assert.equal(a.msgs.filter((m) => m.kind === 'finish').length, 1);
  assert.ok(a.state.stats.safe && b.state.stats.safe);
  assert.ok(!d.msgs.some((m) => m.t === 'leaderboard'));
  assert.equal(a.msgs.filter((m) => m.t === 'leaderboard').at(-1).list.length, 1);
  console.log('PASS 结算拒绝、旧局、两点登顶、撤离互斥、全员归来、重复与虚报');
  const npc = await d.until((m) => m.t === 'story' && m.story?.kind === 'npc' && !m.story.walking, 34000);
  const e = await connect('戊', 'extreme');
  assert.equal(e.init.story.id, npc.story.id);
  const p = npc.story;
  for (const c of [d, e]) c.send({ t: 'pos', runId: c.state.runId, x: p.x, z: p.z });
  await wait(80);
  const claims = await Promise.all([d, e].map((c) => c.act('story', { storyId: p.id }, null)));
  assert.equal(claims.filter((c) => c.ok).length, 1);
  assert.equal(d.state.stats.npc + e.state.stats.npc, 1);
  assert.equal(d.state.bag.food + e.state.bag.food, 5);
  await d.pos(1, 6);
  await d.act('eat', {}, false);
  await d.pos(1, 5);
  await d.pos(1, 5);
  await d.act('down', { cause: 'fall' });
  assert.equal(d.state.stats.falls, 1);
  assert.equal(d.state.down.cause, 'fall');
  await e.until((m) => m.kind === 'down' && m.id === d.id && m.down.cause === 'fall');
  const late = rescue(d);
  await d.until((m) => m.t === 'return', 17000);
  await e.act('rescue', late, false);
  assert.equal(d.state.stats.rescuedByTeam, 1);
  console.log('PASS 事件中途加入、NPC 唯一救助、真实 15 秒送回与超时拒绝');
} finally {
  for (const ws of sockets) ws.close();
}
