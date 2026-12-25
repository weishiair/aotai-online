// 双真实 Chrome 客户端「风雪前的六秒」端到端验收：
// 桌面端小北 + 窄屏触控端阿岚：Q 招呼 → 快捷回应 → 陌生人 F 协助搭帐(3s) → 会合记录 → 同帐与炉具明账。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { launch, open, start, validate } from './browser.mjs';

const port = Number(process.argv[2] || 19841);
if (!process.argv[2]) process.argv.push(String(port));

const srv = spawn(process.execPath, ['server/server.js'], {
  env: { ...process.env, PORT: String(port), BOTS: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server start timeout')), 8000);
  srv.stdout.on('data', (d) => { if (String(d).includes('http://localhost:')) { clearTimeout(t); resolve(); } });
  srv.on('exit', (c) => { clearTimeout(t); reject(new Error('server exited ' + c)); });
});

const browser = await launch();
try {
  // 桌面端小北（带炉具）+ 窄屏触控端阿岚（带高山帐）
  const bei = await open(browser, { width: 1280, height: 800, quality: '0' });
  const lan = await open(browser, { width: 390, height: 844, quality: '0', mobile: true });
  try {
    await start(bei, { online: true, name: '小北', wait: 300, preset: 'teamB' });
    await start(lan, { online: true, name: '阿岚', wait: 300, preset: 'teamA' });
    await bei.waitForFunction(() => game.remotes.size >= 1, null, { timeout: 6000 });
    await lan.waitForFunction(() => game.remotes.size >= 1, null, { timeout: 6000 });

    // 1) 小北短按 Q 招呼 -> 阿岚在独立快捷条看到并点击「我回来接你」
    await bei.keyboard.press('q');
    await lan.waitForFunction(() => !document.getElementById('coopQuickBar')?.hidden && document.getElementById('coopQuickText')?.textContent?.includes('小北'), null, { timeout: 5000 });
    await lan.click('#coopQuickActions button.primary');
    await bei.waitForFunction(() => !document.getElementById('coopQuickBar')?.hidden && document.getElementById('coopQuickText')?.textContent?.includes('阿岚'), null, { timeout: 5000 });
    console.log('1) PASS 招呼与快捷回应双端同步');

    // 2) 阿岚在原地开始搭帐 -> 未组队陌生人小北看到「帮 阿岚 搭帐」并按 F 加入协助
    await lan.keyboard.press('c');
    await lan.click('#campBuildBtn');
    await bei.waitForFunction(() => {
      const b = document.getElementById('rescueBar');
      return b && !b.hidden && b.dataset.kind === 'assistBuild' && b.textContent.includes('阿岚');
    }, null, { timeout: 5000 });
    await bei.keyboard.press('f');
    await bei.waitForFunction(() => game.run?.assistingId != null, null, { timeout: 4000 });
    // 协助缩短至 <=3s，随后阿岚入帐、小北自动退出协助态
    await lan.waitForFunction(() => !!game.run?.tentId, null, { timeout: 6000 });
    await bei.waitForFunction(() => game.run?.assistingId === null, null, { timeout: 4000 });
    console.log('2) PASS 陌生人近身按 F 协助搭帐并自动退出协助态');

    // 双方近身停留已满足会合条件，校验 stats.rendezvous >= 1
    await bei.waitForFunction(() => (game.run?.stats?.rendezvous || 0) >= 1, null, { timeout: 4000 });
    console.log('3) PASS 实际会合记入同行经历 (rendezvous >= 1)');

    // 3) 组队 + 同帐邀请「暂留帐外」与入帐 + 帐内炉具明账与一键授权
    const lanId = await lan.evaluate(() => game.state.id);
    const lanRun = await lan.evaluate(() => game.run.runId);
    await bei.evaluate(({ id, runId }) => game.action('team', { targetId: id, targetRun: runId }, { force: true }), { id: lanId, runId: lanRun });
    await lan.waitForFunction(() => game.run?.invite?.type === 'team' && document.getElementById('coopQuickText')?.textContent?.includes('组队'), null, { timeout: 4000 });
    await lan.click('#coopQuickActions button.primary');
    await bei.waitForFunction(() => !!game.run?.team, null, { timeout: 4000 });

    const beiId = await bei.evaluate(() => game.state.id);
    const beiRun = await bei.evaluate(() => game.run.runId);
    await lan.evaluate(({ id, runId }) => game.action('tent', { targetId: id, targetRun: runId }, { force: true }), { id: beiId, runId: beiRun });
    try {
      await bei.waitForFunction(() => !document.getElementById('coopQuickBar')?.hidden && document.getElementById('coopQuickText')?.textContent?.includes('进入同帐'), null, { timeout: 4000 });
    } catch (err) {
      console.log('DEBUG lan:', await lan.evaluate(() => ({ tentId: game.run?.tentId, team: game.run?.team, invite: game.run?.invite, dialog: document.getElementById('campDialog')?.open })));
      console.log('DEBUG bei:', await bei.evaluate(() => ({ tentId: game.run?.tentId, team: game.run?.team, invite: game.run?.invite, barHidden: document.getElementById('coopQuickBar')?.hidden, barText: document.getElementById('coopQuickText')?.textContent })));
      throw err;
    }
    // 点击「暂留帐外」只隐藏横幅而不拒绝邀请
    await bei.click('#coopQuickActions button:nth-child(2)');
    await bei.waitForFunction(() => document.getElementById('coopQuickBar')?.hidden && game.run?.invite?.type === 'tent', null, { timeout: 3000 });
    // 再从手记接受进帐
    await bei.evaluate(() => game.action('accept', { inviteId: game.run.invite.id }, { force: true }));
    await bei.waitForFunction(() => !!game.run?.tentId, null, { timeout: 4000 });

    // 小北打开营地面板：看到同帐明账与一键授权阿岚用炉按钮
    await bei.keyboard.press('c');
    await bei.waitForFunction(() => document.getElementById('campDialog')?.open && !document.getElementById('tentStoveLedger')?.hidden, null, { timeout: 4000 });
    const ledgerText = await bei.textContent('#tentStoveLedger');
    assert.match(ledgerText, /用 自己 的炉与气/);
    await bei.click('#tentStoveLedger button');
    await lan.waitForFunction(() => game.run?.stoves?.length === 1, null, { timeout: 4000 });
    console.log('4) PASS 同帐「暂留帐外」与帐内炉具明账/一键授权闭环');

    validate();
    console.log('PASS coop phase1 browser verification');
  } finally {
    await bei.close();
    await lan.close();
  }
} finally {
  await browser.close();
  srv.kill();
}
