// 联机协议自测：node scripts/test-client.mjs [端口]
// 需先启动服务器。模拟两个真实客户端 + 验证机器人/中继/心跳。
// 天气权限用例按 init.allowManualWeather 分支：默认服务器断言「拒绝手动切换」；
// WEATHER_CTRL=1 启动的服务器则断言「全房间广播 + 8 秒限频 + 恢复晴天」。
// Phase 5：完赛用例验证服务端权威校验（10s 限频 / 终点距离 / 必经打卡 / 服务端计时）。
// 测试客户端会回复服务器保活 ping（pong），避免长时间用例被 25s 无帧保活机制踢线。
import net from 'node:net';
import crypto from 'node:crypto';
import { WAYPOINTS } from '../public/shared/mountain.js';

const PORT = Number(process.argv[2] || process.env.PORT || 8787);
let failed = 0;
function assert(name, cond) {
  console.log((cond ? '  ✓ ' : '  ✗ ') + name);
  if (!cond) failed++;
}

function connect() {
  return new Promise((resolve, reject) => {
    const sock = net.connect(PORT, '127.0.0.1');
    const key = crypto.randomBytes(16).toString('base64');
    let buf = Buffer.alloc(0), handshaken = false;
    const client = {
      sock, msgs: [], waiters: [],
      // 客户端帧必须加掩码（opcode: 0x1 文本 / 0xA pong）
      sendFrame(opcode, payload) {
        const mask = crypto.randomBytes(4);
        const len = payload.length;
        let header;
        if (len < 126) header = Buffer.from([0x80 | opcode, 0x80 | len]);
        else { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
        const masked = Buffer.from(payload);
        for (let i = 0; i < len; i++) masked[i] ^= mask[i & 3];
        sock.write(Buffer.concat([header, mask, masked]));
      },
      send(obj) { this.sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')); },
      wait(pred, timeout = 6000) {
        const hit = this.msgs.find(pred);
        if (hit) return Promise.resolve(hit);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('等待消息超时')), timeout);
          this.waiters.push(m => { if (pred(m)) { clearTimeout(timer); res(m); return true; } return false; });
        });
      },
    };
    sock.on('connect', () => {
      sock.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
    sock.on('error', reject);
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshaken) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = buf.subarray(0, idx).toString();
        if (!head.includes('101')) { reject(new Error('握手失败: ' + head.split('\r\n')[0])); return; }
        handshaken = true;
        buf = buf.subarray(idx + 4);
        resolve(client);
      }
      // 解析服务器帧（不带掩码）
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) break;
        const payload = buf.subarray(off, off + len);
        buf = buf.subarray(off + len);
        if (opcode === 0x1) {
          let msg;
          try { msg = JSON.parse(payload.toString('utf8')); } catch { continue; }
          client.msgs.push(msg);
          client.waiters = client.waiters.filter(w => !w(msg));
        } else if (opcode === 0x9) {
          // 服务器保活 ping（25s 无帧则踢线）：真实浏览器会自动回 pong，这里同样回 pong 保持长连接
          client.sendFrame(0xA, payload);
        }
      }
    });
  });
}

try {
  console.log(`\n联机协议自测 → 127.0.0.1:${PORT}\n`);

  // 客户端 1
  const c1 = await connect();
  c1.send({ t: 'join', name: '测试甲' });
  const init1 = await c1.wait(m => m.t === 'init');
  assert('握手 + join + init', init1.id > 0 && Array.isArray(init1.players));
  assert('机器人在线（≥3 名）', init1.players.filter(p => String(p.id).startsWith('bot-')).length >= 3);
  // Phase 2：init.weather 由布尔升级为三段天气对象 { phase, on, remainSec }
  assert('init.weather 为对象且 phase 合法',
    !!init1.weather && typeof init1.weather === 'object' && ['sunny', 'warning', 'storm'].includes(init1.weather.phase));
  assert('init.weather.on 为布尔', typeof init1.weather.on === 'boolean');
  assert('init.weather.remainSec 为数字且 ≥0', Number.isFinite(init1.weather.remainSec) && init1.weather.remainSec >= 0);
  // v0.6 Phase 3：服务端权威昼夜时钟
  assert('init.weather.dayTime 合法（0 ≤ dayTime < 1）',
    Number.isFinite(init1.weather.dayTime) && init1.weather.dayTime >= 0 && init1.weather.dayTime < 1);
  assert('init.weather.dayLenSec 为合法正数', Number.isFinite(init1.weather.dayLenSec) && init1.weather.dayLenSec >= 20);
  assert('init 顶层 dayTime 合法（0 ≤ dayTime < 1）',
    Number.isFinite(init1.dayTime) && init1.dayTime >= 0 && init1.dayTime < 1);
  assert('init 顶层 dayLenSec 为合法正数', Number.isFinite(init1.dayLenSec) && init1.dayLenSec >= 20);
  assert('init 顶层包含 cairns 数组', Array.isArray(init1.cairns));

  // 客户端 2 加入，1 应收到广播
  const c2 = await connect();
  c2.send({ t: 'join', name: '测试乙', loadout: 'heavy' });
  const init2 = await c2.wait(m => m.t === 'init');
  const joinMsg = await c1.wait(m => m.t === 'join' && m.player && m.player.id === init2.id);
  assert('加入广播（甲看到乙）', joinMsg.player.name === '测试乙');
  assert('重装背包外观随加入广播同步', joinMsg.player.loadout === 'heavy');
  assert('旧客户端缺省均衡背包', init2.players.find(p => p.id === init1.id)?.loadout === 'balanced');

  // 聊天中继
  c1.send({ t: 'chat', text: '鳌太线联机测试' });
  const chatMsg = await c2.wait(m => m.t === 'chat' && m.id === init1.id);
  assert('聊天中继（乙收到甲）', chatMsg.text === '鳌太线联机测试' && chatMsg.name === '测试甲');

  // 位置同步
  c1.send({ t: 'pos', x: -840, y: 35, z: 255, ry: 1.6, mv: 1 });
  const posMsg = await c2.wait(m => m.t === 'pos' && m.id === init1.id);
  assert('位置同步（乙收到甲坐标）', posMsg.x === -840 && posMsg.mv === 1);

  // 机器人在行走
  const botPos = await c1.wait(m => m.t === 'pos' && String(m.id).startsWith('bot-'), 8000);
  assert('机器人行走广播', Number.isFinite(botPos.x));

  // 心跳
  c1.send({ t: 'ping', ts: 12345 });
  const pong = await c1.wait(m => m.t === 'pong');
  assert('ping/pong 延迟测量', pong.ts === 12345);

  // 扎营状态同步（mv=3）——稍等 60ms 避开服务器 pos 限频
  await new Promise(r => setTimeout(r, 60));
  c1.send({ t: 'pos', x: -700, y: 40, z: 170, ry: 1.5, mv: 3 });
  const campMsg = await c2.wait(m => m.t === 'pos' && m.id === init1.id && m.mv === 3);
  assert('扎营状态同步（mv=3 中继）', campMsg.mv === 3);

  // 失温倒下事件中继
  c1.send({ t: 'event', kind: 'collapse', wp: '塘口' });
  const ev = await c2.wait(m => m.t === 'event' && m.kind === 'collapse');
  assert('失温倒下事件中继', ev.id === init1.id && ev.wp === '塘口');

  // ---------------- Phase 4：mv=4 濒危倒地 / 救援 ----------------
  const noMsg = (client, pred, ms) => Promise.race([
    client.wait(pred, ms).then(() => true).catch(() => false),
    new Promise(r => setTimeout(() => r(false), ms + 200)),
  ]);
  // event 限频 3s：等过 collapse 的窗口后再发 down
  await new Promise(r => setTimeout(r, 3200));
  c2.send({t:'pos',x:-600,y:40,z:170,ry:1,mv:0});
  c2.send({ t: 'event', kind: 'down', wp: '塘口' });
  const downEv = await c1.wait(m => m.t === 'event' && m.kind === 'down');
  assert('倒地事件中继（down 带坐标）', downEv.id === init2.id && downEv.wp === '塘口' && Number.isFinite(downEv.x) && Number.isFinite(downEv.z));

  // mv=4 状态中继
  await new Promise(r => setTimeout(r, 80));
  c2.send({ t: 'pos', x: -600, y: 40, z: 170, ry: 1.5, mv: 4 });
  const mv4 = await c1.wait(m => m.t === 'pos' && m.id === init2.id && m.mv === 4);
  assert('mv=4 失温濒危状态中继', mv4.mv === 4);

  // 自救被拒绝
  c1.send({ t: 'rescue', targetId: init1.id });
  assert('自我救援被拒绝', (await noMsg(c1, m => m.t === 'rescued', 1200)) === false);

  // 距离过远被拒绝（两人相距 >18 世界单位）
  await new Promise(r => setTimeout(r, 2200)); // 过 rescue 2s 限频
  await new Promise(r => setTimeout(r, 80));
  c1.send({ t: 'pos', x: 800, y: 40, z: -170, ry: 1.5, mv: 0 });
  await new Promise(r => setTimeout(r, 150));
  c2.msgs = c2.msgs.filter(m => m.t !== 'rescued');
  c1.send({ t: 'rescue', targetId: init2.id });
  assert('距离过远救援被拒绝', (await noMsg(c2, m => m.t === 'rescued', 1200)) === false);

  // 靠近后救援成功：被救者收到 rescued，发起者收到全房播报
  await new Promise(r => setTimeout(r, 2200));
  await new Promise(r => setTimeout(r, 80));
  c1.send({ t: 'pos', x: -598, y: 40, z: 168, ry: 1.5, mv: 0 });
  await new Promise(r => setTimeout(r, 150));
  c1.send({ t: 'rescue', targetId: init2.id });
  const rescuedMsg = await c2.wait(m => m.t === 'rescued' && m.byId === init1.id, 4000);
  assert('靠近倒地队友救援成功（被救者收到 rescued）', rescuedMsg.byName === '测试甲');
  const rescueCast = await c1.wait(m => m.t === 'event' && m.kind === 'rescued' && m.targetId === init2.id, 4000);
  assert('救援成功全房播报', rescueCast.byName === '测试甲' && rescueCast.targetName === '测试乙');

  // Phase 2：服务端每 5 秒广播一次完整 weather 包，持续同步 remainSec（≤7s 内必到）
  c1.msgs = c1.msgs.filter(m => m.t !== 'weather');
  c2.msgs = c2.msgs.filter(m => m.t !== 'weather');
  const syncStart = Date.now();
  const syncWx = await c2.wait(m => m.t === 'weather', 7000);
  const syncSec = (Date.now() - syncStart) / 1000;
  assert(`周期 weather 广播到达（≤7s，实测 ${syncSec.toFixed(1)}s）`, !!syncWx && syncSec <= 7);
  assert('周期 weather 包字段合法（phase/on/remainSec）',
    ['sunny', 'warning', 'storm'].includes(syncWx.phase) && typeof syncWx.on === 'boolean' &&
    Number.isFinite(syncWx.remainSec) && syncWx.on === (syncWx.phase === 'storm'));
  assert('周期 weather.remainSec 在合理区间（0~130s）', syncWx.remainSec >= 0 && syncWx.remainSec <= 130);
  assert('周期 weather.dayTime 合法（0 ≤ dayTime < 1）',
    Number.isFinite(syncWx.dayTime) && syncWx.dayTime >= 0 && syncWx.dayTime < 1);
  assert('周期 weather.dayLenSec 为合法正数', Number.isFinite(syncWx.dayLenSec) && syncWx.dayLenSec >= 20);

  // 天气权限：服务端在 init 下发 allowManualWeather
  assert('init 下发 allowManualWeather 布尔字段', typeof init1.allowManualWeather === 'boolean');
  if (init1.allowManualWeather) {
    // WEATHER_CTRL=1 演示模式：手动切换 → phase 立即变 storm 并全房间广播
    c1.msgs = c1.msgs.filter(m => m.t !== 'weather');
    c2.msgs = c2.msgs.filter(m => m.t !== 'weather');
    c1.send({ t: 'weather', on: true });
    const wx = await c2.wait(m => m.t === 'weather' && m.on === true, 4000);
    assert('手动切换 → phase=storm 且 on=true（演示模式）',
      wx.phase === 'storm' && wx.on === true && Number.isFinite(wx.remainSec));

    // 限频验证：8 秒窗口内的第二次手动切换应被拒绝（不出现晴天广播）
    c1.msgs = c1.msgs.filter(m => m.t !== 'weather'); // 清掉历史包，只看本次之后的广播
    c1.send({ t: 'weather', on: false });
    const rapid = await Promise.race([
      c1.wait(m => m.t === 'weather' && m.on === false, 3000).then(() => true).catch(() => false),
      new Promise(r => setTimeout(() => r(false), 3500)),
    ]);
    assert('天气手动切换限频生效（演示模式）', rapid === false);

    // 收尾：等限频窗口过去，把房间天气恢复为晴天
    await new Promise(r => setTimeout(r, 5200));
    c1.msgs = c1.msgs.filter(m => m.t !== 'weather'); // 只认恢复请求之后的新广播
    c1.send({ t: 'weather', on: false });
    await c1.wait(m => m.t === 'weather' && m.phase === 'sunny' && m.on === false, 5000);
    console.log('  · 已将房间天气恢复为晴天');
  } else {
    // 默认联机模式：手动切换必须被服务端忽略。
    // 注意：为避免与「每 5 秒周期 weather 同步广播」混淆，这里断言的是「未出现被切到目标相位的广播」，
    // 而不是「没有任何 weather 广播」（周期同步包属正常行为）。
    assert('init 字段 allowManualWeather 默认 false', init1.allowManualWeather === false);
    // 目标相位故意选「服务端 2 秒内不可能自然进入」的那一侧，避免与自然周期误判：
    // warning 的自然下一相位是 storm（所以发 on:false 找 sunny，natural 不会给出 sunny）；
    // sunny/storm 的自然下一相位都不是 storm（所以发 on:true 找 storm）。
    const wantOn = init1.weather.phase !== 'warning';
    c2.msgs = c2.msgs.filter(m => m.t !== 'weather'); // 排除此前的历史天气消息
    c1.send({ t: 'weather', on: wantOn });
    const rejected = await Promise.race([
      c2.wait(m => m.t === 'weather' && m.on === wantOn && m.phase === (wantOn ? 'storm' : 'sunny'), 2000)
        .then(() => true).catch(() => false),
      new Promise(r => setTimeout(() => r(false), 2400)),
    ]);
    assert('默认拒绝手动切换天气（2 秒内无对应相位广播）', rejected === false);
  }

  // ---------------- v0.6 Phase 4：玩家互助路标玛尼堆（cairn_sync + 5s 限频 + 每人最多 3 座） ----------------
  const cairnBase = init1.players.find(p => p.id === init1.id);
  c1.msgs = c1.msgs.filter(m => m.t !== 'cairn_sync' && !(m.t === 'event' && m.kind === 'cairn'));
  c2.msgs = c2.msgs.filter(m => m.t !== 'cairn_sync' && !(m.t === 'event' && m.kind === 'cairn'));
  c1.send({ t: 'pos', x: -658, y: 106, z: 85, ry: 1.1, mv: 0 });
  await new Promise(r => setTimeout(r, 80));
  c1.send({ t: 'cairn', x: -657, z: 86 });
  const cSync = await c2.wait(m => m.t === 'cairn_sync' && Array.isArray(m.cairns) && m.cairns.some(c => c.ownerName === '测试甲'), 4000);
  assert('路标玛尼堆同步（cairn_sync 全房广播）', !!cSync);
  const cEv = await c2.wait(m => m.t === 'event' && m.kind === 'cairn' && m.name === '测试甲', 4000);
  assert('路标玛尼堆事件轻提示广播', !!cEv);
  // 5 秒限频内再次堆放应被拒绝（数量不变）
  const countBefore = cSync.cairns.length;
  c2.msgs = c2.msgs.filter(m => m.t !== 'cairn_sync');
  c1.send({ t: 'cairn', x: -656, z: 86 });
  assert('路标玛尼堆 5 秒限频生效', (await noMsg(c2, m => m.t === 'cairn_sync' && m.cairns.length > countBefore, 1000)) === false);

  // ---------------- Phase 5：服务端权威完赛校验（限频 / 终点距离 / 必经打卡 / 服务端计时） ----------------
  const wpOf = name => WAYPOINTS.find(w => w.name === name);
  const FINISH_TOAST = '未经过足够主线航点，本次不计入榜单';
  // 清空双方「完赛相关」历史消息，避免 wait 谓词命中旧包（机器人也可能广播 leaderboard）
  const clearFinishMsgs = () => {
    const keep = m => !(m.t === 'toast' || m.t === 'leaderboard' || m.t === 'finish_ok' ||
      (m.t === 'event' && m.kind === 'finish'));
    c1.msgs = c1.msgs.filter(keep);
    c2.msgs = c2.msgs.filter(keep);
  };
  // 传送到航点：pos 有 40ms 限频，每步等 120ms 确保服务端接收并记录打卡
  const teleportTo = async (client, name) => {
    const wp = wpOf(name);
    client.send({ t: 'pos', x: wp.x, y: 40, z: wp.z, ry: 0, mv: 1 });
    await new Promise(r => setTimeout(r, 120));
  };

  // 1) 初始位置（塘口附近）直接 finish：未到终点且 0 打卡 → 拒绝 + 不入榜
  clearFinishMsgs();
  c1.send({ t: 'finish', seconds: 60 });
  const reject1 = await c1.wait(m => m.t === 'toast' && m.msg === FINISH_TOAST, 4000);
  assert('初始位置直接 finish 被拒（toast：未经过足够主线航点）', !!reject1);
  assert('被拒完赛不写入排行榜（无「测试甲」条目）',
    (await noMsg(c2, m => m.t === 'leaderboard' && m.list.some(e => e.name === '测试甲'), 1200)) === false);

  // 2) 等过 10 秒限频 → reset_run → 只传送到终点大爷海（大爷海距拔仙台 <60，仅打卡 1 个）→ 仍不足 3 个被拒
  await new Promise(r => setTimeout(r, 10500));
  c1.send({ t: 'reset_run' });
  await teleportTo(c1, '大爷海');
  clearFinishMsgs();
  c1.send({ t: 'finish', seconds: 60 });
  const reject2 = await c1.wait(m => m.t === 'toast' && m.msg === FINISH_TOAST, 4000);
  assert('已到终点但打卡不足 3 个 → 仍被拒绝', !!reject2);

  // 3) 再等过限频 → reset_run → 依次打卡 4 个主线关键航点 → 抵达大爷海 → 完赛成功
  await new Promise(r => setTimeout(r, 10500));
  c1.send({ t: 'reset_run' });
  await new Promise(r => setTimeout(r, 60)); // 确保 reset_run 先于打卡 pos 被处理
  for (const name of ['鳌山', '飞机梁', '东塬', '拔仙台']) await teleportTo(c1, name);
  await teleportTo(c1, '大爷海');
  clearFinishMsgs();
  c1.send({ t: 'finish', seconds: 999, rescuedByTeam: 0, rescueOthers: 1, visited: 14, loadout: '重装领队' }); // 客户端谎报 999 秒，服务端必须忽略
  const ok = await c1.wait(m => m.t === 'finish_ok', 5000);
  assert('合法完赛 → finish_ok 回执（服务端计时 = 30s 下限，忽略客户端 999s）',
    !!ok && ok.name === '测试甲' && Number.isInteger(ok.seconds) && ok.seconds === 30);
  const lb = await c2.wait(m => m.t === 'leaderboard' && m.list.some(e => e.name === '测试甲'), 5000);
  const myEntry = lb && lb.list.find(e => e.name === '测试甲');
  assert('完赛写入平安登顶名录且携带安全字段',
    !!myEntry && myEntry.seconds === ok.seconds && myEntry.rescuedByTeam === 0 && myEntry.rescueOthers === 0 && myEntry.visited < 14 && myEntry.downs === 0);
  const fin = await c2.wait(m => m.t === 'event' && m.kind === 'finish' && m.name === '测试甲', 5000);
  assert('完赛全房间播报且秒数与 finish_ok 一致', !!fin && fin.seconds === ok.seconds);

  // 4) 完赛上报 10 秒限频：紧接着重复上报 → 只收到「频繁」toast
  clearFinishMsgs();
  c1.send({ t: 'finish', seconds: 30 });
  const busy = await c1.wait(m => m.t === 'toast' && m.msg.includes('频繁'), 4000);
  assert('完赛上报 10 秒限频生效（重复上报被拒）', !!busy);

  // 离开广播
  c2.sock.end();
  const leave = await c1.wait(m => m.t === 'leave' && m.id === init2.id);
  assert('退出广播（甲看到乙离开）', leave.name === '测试乙');

  c1.sock.end();
  console.log(failed === 0 ? '\n全部通过 ✅\n' : `\n${failed} 项失败 ❌\n`);
  process.exit(failed === 0 ? 0 : 1);
} catch (e) {
  console.error('\n自测失败：', e.message, '\n');
  process.exit(1);
}
