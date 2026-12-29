// Run via BOTS=0 node scripts/room-test.mjs 19616 scripts/v13/test-journey.mjs
// The browser reads local state through a test-only response. No hooks are shipped.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const url = 'http://127.0.0.1:' + Number(process.argv[2]) + '/';
const out = 'docs/tests/v14/regression';
mkdirSync(out, { recursive: true });
const errors = [];
const dialogs = [];
let cancel = false;
async function page() {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.setDefaultTimeout(12000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
  p.on('dialog', async d => {
    dialogs.push(d.message());
    if (cancel) await d.dismiss(); else await d.accept();
  });
  await p.route('**/js/main.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() +
      '\nwindow.gameTest = {state, net, localActor, get run(){return run}, get solo(){return solo}};' });
  });
  await p.goto(url);
  await p.waitForFunction(() => !!window.gameTest);
  return p;
}
const play = async (p, button) => {
  await p.click('#' + button);
  await p.waitForFunction(() => gameTest.run?.stage === 'active');
  if (await p.isVisible('#skipArrival')) await p.keyboard.press('Escape');
  await p.waitForSelector('#hud');
};
const tab = async (p, name) => {
  await p.keyboard.press('j');
  await p.click('[data-journal-tab="' + name + '"]');
};
const camp = async (p, kind) => p.click('#tentPanel [data-tent-action="' + kind + '"]');
async function build(p) {
  await p.keyboard.press('c');
  await p.click('#campBuildBtn');
  await p.waitForFunction(() => !!gameTest.run.tentId);
}
const saved = p => p.evaluate(() => JSON.parse(localStorage.getItem('aotai-v14-save:trek'))?.payload.player);
try {
  const a = await page();
  await play(a, 'offlineBtn');
  assert.match(await a.innerText('#netText'), /离线独行/);
  const sample = await a.evaluate(async () => {
    const {updateProgressHUD} = await import('/js/hud-v13.js');
    const {v13Day} = await import('/shared/weather.js');
    const distant = {name:'横风', inside:false, phase:'active', remainSec:3, x:99,z:99,radius:2};
    const local = {...distant, name:'落石', inside:true, remainSec:12.9998, x:0,z:0};
    const read = (second, hazards) => {
      const day = v13Day({dayLen:1440}, second, 0.25);
      updateProgressHUD({day,hazards}, {x:0,z:0}, second, {phase:'storm',remainSec:12.9998});
      const danger = document.getElementById('hazardBanner');
      return [document.getElementById('mountainTime').textContent,
        document.getElementById('weatherBanner').textContent, danger.hidden ? '' : danger.textContent];
    };
    return [read(1079.5,[distant,local]), read(1080,[distant])];
  });
  assert.equal(sample[0][0], '第1天 23:59');
  assert.equal(sample[1][0], '第2天 00:00');
  assert.match(sample[0][1], /强风持续 13 秒/);
  assert.match(sample[0][2], /落石（13 秒）/);
  assert.equal(sample[1][2], '');
  console.log('PASS midnight rollover, weather rounding and local hazard priority');
  await a.click('#supplyBtn');
  assert.equal((await saved(a)).derived.waterServings, 5);
  await a.keyboard.press('v');
  await a.waitForFunction(() => gameTest.localActor.steady);
  if (await a.evaluate(() => gameTest.state.weatherPhase !== 'storm')) {
    // 窄屏通过「更多」切换天气，再回桌面检查预警和帐篷操作。
    await a.setViewportSize({width:900,height:720});
    if (!await a.isVisible('#weatherBtn')) await a.click('#moreBtn');
    await a.click('#weatherBtn');
    await a.setViewportSize({width:1440,height:900});
  }
  await a.waitForFunction(() => /降水约剩 \d+ 秒/.test(document.querySelector('#weatherBanner').innerText));
  await a.screenshot({ path: out + '/hud.png' });
  await build(a);
  await a.waitForFunction(() => document.querySelector('#weatherBanner').innerText.includes('留意帐篷耐久'));
  const tent = (await saved(a)).tentId;
  assert.ok(tent);
  await a.keyboard.press('c');
  await a.selectOption('#tentTarget', 'shoes');
  await a.waitForTimeout(1500);
  assert.equal(await a.inputValue('#tentTarget'), 'shoes');
  await camp(a, 'sleep1');
  await a.click('#offlineSleepFFBtn');
  await a.waitForFunction(() => !gameTest.run.task);
  assert.equal((await saved(a)).task, null);
  assert.ok((await saved(a)).activitySec >= 60);
  await camp(a, 'leave');
  await a.waitForFunction(() => !gameTest.run.tentId);
  for (let i = 0; i < 10; i++) {
    await a.keyboard.press('c');
    await a.waitForFunction(() => !!gameTest.run.tentId);
    assert.equal((await saved(a)).tentId, tent);
    await a.keyboard.press('c');
    await camp(a, i === 9 ? 'pack' : 'leave');
    await a.waitForFunction(() => !gameTest.run.tentId);
  }
  assert.equal((await saved(a)).inventory.filter(i => i.id === 'tent' && !i.deployed).length, 1);
  await tab(a, 'settings');
  await a.click('#saveExitBtn');
  const after = await saved(a);
  assert.equal(after.derived.waterServings, 5);
  assert.ok(await a.evaluate(() => !gameTest.run && !gameTest.solo && !gameTest.state.joined));
  await a.reload();
  await play(a, 'continueBtn');
  assert.equal(await a.evaluate(() => gameTest.run.derived.waterServings), 5);
  assert.match(await a.innerText('#netText'), /离线独行/);
  await tab(a, 'settings');
  await a.click('#saveExitBtn');
  console.log('PASS offline status, weather, steady, targets, sleep, 10 tent entries, packing and reload');
  const b = await page();
  const original = await saved(a);
  for (const [p, name] of [[a, 'A'], [b, 'B']]) {
    await p.selectOption('#presetSelect', 'team' + name);
    await p.fill('#joinName', '测试' + name);
    await play(p, 'joinBtn');
    assert.equal(await p.evaluate(() => gameTest.state.offline), false);
    assert.match(await p.innerText('#netText'), /已连接/);
  }
  await a.waitForFunction(() => document.querySelector('#onlineText').textContent === '同行 2');
  await tab(a, 'coop');
  await a.click('#team');
  await b.waitForFunction(() => !!gameTest.run.invite);
  await tab(b, 'coop');
  await b.click('#accept');
  await a.waitForFunction(() => !!gameTest.run.team);
  for (const p of [a, b]) await p.click('#journalClose');
  await a.keyboard.press('Shift+m');
  await a.locator('#mapTeamList [data-player-id]').first().click();
  await a.keyboard.press('Escape');
  await a.waitForSelector('#buddyBadge');
  assert.match(await a.innerText('#buddyBadge'), /测试B/);
  await build(a);
  await b.waitForFunction(() => gameTest.run.allTents.length === 1);
  await b.keyboard.press('c');
  await b.waitForFunction(() => !!gameTest.run.tentId);
  await b.waitForTimeout(1200);
  assert.ok(await b.evaluate(() => gameTest.run.tentId));
  await tab(b, 'coop');
  await b.click('#grantStoveBtn');
  await b.click('#journalClose');
  await a.waitForFunction(() => gameTest.run.stoves.length === 1);
  await a.keyboard.press('c');
  await camp(a, 'cook');
  await a.waitForFunction(() => gameTest.run.task?.kind === 'cook');
  await a.waitForTimeout(800);
  await a.screenshot({path: out + '/cook.png'});
  await a.waitForFunction(() => !gameTest.run.task, undefined, {timeout:42000});
  await b.waitForFunction(() => gameTest.run.derived.fuelUnits === 11);
  assert.equal(await a.evaluate(() => gameTest.run.derived.food), 6);
  await b.keyboard.press('c');
  await camp(b, 'sleep1');
  await b.waitForFunction(() => gameTest.run.task?.kind === 'sleep');
  cancel = true;
  await camp(a, 'pack');
  assert.match(dialogs.at(-1), /仍在帐内/);
  assert.equal(await b.evaluate(() => gameTest.run.task?.kind), 'sleep');
  cancel = false;
  await camp(a, 'pack');
  await b.waitForFunction(() => !gameTest.run.tentId && !gameTest.run.task);
  console.log('PASS online, map tracking, same-position entry, shared stove (A food 7→6, B fuel 12→11), pack cancel and confirm');
  const runId = await a.evaluate(() => gameTest.run.runId);
  await a.evaluate(() => gameTest.net.ws.close());
  await a.waitForFunction(() => document.querySelector('#netText').textContent.includes('重连'));
  await a.waitForFunction(() => document.querySelector('#netText').textContent.includes('已连接'));
  assert.equal(await a.evaluate(() => gameTest.run.runId), runId);
  await tab(a, 'settings');
  cancel = true;
  await a.click('#saveExitBtn');
  assert.ok(await a.evaluate(() => !!sessionStorage.getItem('aotai-v14-resume')));
  cancel = false;
  await a.click('#saveExitBtn');
  assert.ok(await a.evaluate(() => !sessionStorage.getItem('aotai-v14-resume')));
  assert.deepEqual(await saved(a), original);
  await play(a, 'continueBtn');
  await a.keyboard.press('k');
  await a.waitForSelector('#joinOverlay');
  assert.equal(await a.isVisible('#continueBtn'), false);
  assert.equal(await saved(a), undefined);
  assert.deepEqual(errors, []);
  console.log('PASS disconnect, resume, online exit confirmation, original offline slot intact, restart clears both slots');
} finally {
  console.log('Browser errors', errors);
  await browser.close();
}
