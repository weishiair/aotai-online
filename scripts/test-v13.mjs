#!/usr/bin/env node
// 鳌太线 v1.4 统一测试总入口
// 用法：node scripts/test-v13.mjs [rules|room|browser|matrix|long|all]
// - 失败返回非零退出码；缺少 Chrome/Playwright 时明确标为未测 (UNTESTED)，不伪造通过。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NODE = process.execPath;
const DEFAULT_PW = '/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs';
const PW_PATH = process.env.PLAYWRIGHT_PATH || (fs.existsSync(DEFAULT_PW) ? DEFAULT_PW : '');

const rawArgs = process.argv.slice(2);
const targets = new Set(rawArgs.length ? rawArgs : ['rules', 'room']);
if (targets.has('all')) {
  targets.delete('all');
  for (const t of ['rules', 'room', 'browser', 'matrix', 'long']) targets.add(t);
}

console.log('════════════════════════════════════════════════════════════');
console.log(`  鳌太线 v${pkg.version} 统一测试总入口`);
console.log(`  时间：${new Date().toISOString()}`);
console.log(`  Node：${process.version} (${NODE})`);
console.log(`  目标：${[...targets].join(', ')}`);
console.log(`  种子：263 / 811 / 1907（矩阵） + 4099（额外抽查）`);
console.log(`  Playwright：${PW_PATH || '未找到（浏览器项将标为未测）'}`);
console.log('════════════════════════════════════════════════════════════');

const results = [];
function runStep(name, cmd, args, envExtra = {}) {
  console.log(`\n▶ [${name}] ${path.basename(cmd)} ${args.join(' ')}`);
  const t0 = Date.now();
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...envExtra },
  });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  if (res.status === 0) {
    results.push({ name, status: 'PASS', sec });
    console.log(`  ✓ [${name}] PASS (${sec}s)`);
  } else {
    results.push({ name, status: 'FAIL', code: res.status, sec });
    console.log(`  ✗ [${name}] FAIL exit=${res.status} (${sec}s)`);
  }
}

if (targets.has('rules')) {
  fs.mkdirSync(path.join(ROOT, 'docs/tests/v14'), {recursive:true});
  runStep('rules:frame-limit', NODE, ['scripts/v14/test-frame-limit.mjs']);
  runStep('rules:music', NODE, ['scripts/v14/test-music.mjs']);
  runStep('rules:budget', NODE, ['scripts/v13/test-render-budget.mjs']);
  runStep('rules:route', NODE, ['scripts/v14/test-route.mjs']);
  runStep('rules:encounters', NODE, ['scripts/test-encounters.mjs']);
  runStep('rules:falls', NODE, ['scripts/test-falls.mjs']);
  runStep('rules:land', NODE, ['scripts/v14/land-check.mjs','--json']);
  runStep('rules:test-rules', NODE, ['scripts/v13/test-rules.mjs']);
  runStep('rules:controls', NODE, ['scripts/v13/test-controls.mjs']);
  runStep('rules:fork-F01', NODE, ['scripts/v13/test-fork-scenarios.mjs']);
  runStep('rules:coop-replay', NODE, ['scripts/v13/test-coop-replay.mjs']);
  runStep('rules:gait', NODE, ['scripts/v14/test-gait.mjs']);
  runStep('rules:motion-physics', NODE, ['scripts/v14/test-motion-physics.mjs']);
  runStep('rules:trek-guide', NODE, ['scripts/v14/test-trek-guide.mjs']);
  runStep('rules:self-talk', NODE, ['scripts/v14/test-self-talk.mjs']);
  runStep('rules:item-poses', NODE, ['scripts/v14/test-item-poses.mjs']);
  runStep('rules:local-client', NODE, ['scripts/v14/test-local-client.mjs']);
}

if (targets.has('room')) {
  runStep('room:test-net-v3', NODE, ['scripts/v13/test-net.mjs'], { BOTS: '0' });
}

if (targets.has('browser')) {
  const scenarios = ['compat','coop','connection','map-team','watch','rescue','device','hazard-ui','input','collision','report','layout','limit-ui','lake','encounter','mountain-scenes','mobility','preload','resupply-ground','resupply-guide'];
  if (!PW_PATH) {
    console.log('\n⚠ [browser] 未找到 Playwright，以下浏览器验收标为未测 (UNTESTED)');
    for (const name of scenarios) results.push({name:'browser:'+name,status:'UNTESTED',sec:'0.0'});
    results.push({ name: 'browser:offline', status: 'UNTESTED', sec: '0.0' });
    results.push({ name: 'browser:online', status: 'UNTESTED', sec: '0.0' });
    results.push({ name: 'browser:narrative-audio', status: 'UNTESTED', sec: '0.0' });
    results.push({ name: 'browser:journey', status: 'UNTESTED', sec: '0.0' });
    results.push({ name: 'browser:perf', status: 'UNTESTED', sec: '0.0' });
  } else {
    const env = { BOTS: '0', PLAYWRIGHT_PATH: PW_PATH };
    runStep('browser:offline', NODE, ['scripts/room-test.mjs', '19611', 'scripts/v13/test-browser-offline.mjs'], env);
    runStep('browser:online', NODE, ['scripts/room-test.mjs', '19612', 'scripts/v13/test-browser-online.mjs'], env);
    runStep('browser:narrative-audio', NODE, ['scripts/room-test.mjs', '19613', 'scripts/v13/test-narrative-audio.mjs'], env);
    runStep('browser:journey', NODE, ['scripts/room-test.mjs', '19616', 'scripts/v13/test-journey.mjs'], env);
    runStep('browser:perf', NODE, ['scripts/room-test.mjs', '19614', 'scripts/v13/test-perf.mjs'], env);
    for (const [i,name] of scenarios.entries()) {
      runStep('browser:'+name, NODE, ['scripts/room-test.mjs', String(19641+i), 'scripts/v14/'+name+'.mjs'], {
        ...env, BOTS: name === 'map-team' ? '2' : name === 'encounter' ? '1' : '0',
        OUT: path.join(ROOT, 'docs/tests/v14', name),
      });
    }
  }
}

if (targets.has('matrix')) {
  runStep('matrix:60-and-extra', NODE, ['scripts/v13/run-matrix.mjs']);
  runStep('matrix:wide-72', NODE, ['scripts/v14/wide.mjs']);
}

if (targets.has('long')) {
  if (!PW_PATH) {
    console.log('\n⚠ [long] 未找到 Playwright，正常时钟浏览器体验段标为未测 (UNTESTED)');
    results.push({ name: 'long:experience-F03', status: 'UNTESTED', sec: '0.0' });
  } else {
    runStep('long:experience-F03', NODE, ['scripts/room-test.mjs', '19615', 'scripts/v13/test-experience-f03.mjs'], { BOTS: '0', PLAYWRIGHT_PATH: PW_PATH });
  }
}

console.log('\n════════════════ 汇总 ════════════════');
let fails = 0, untested = 0;
for (const r of results) {
  if (r.status === 'FAIL') fails++;
  if (r.status === 'UNTESTED') untested++;
  console.log(`  ${r.status.padEnd(8)} ${r.name.padEnd(26)} (${r.sec}s)`);
}
console.log(`合计：PASS ${results.length - fails - untested}，FAIL ${fails}，UNTESTED ${untested}`);
process.exit(fails ? 1 : 0);
