import {launch,open,start,validate} from './browser.mjs';
import {RULES_VERSION} from '../../public/shared/catalog.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const dir=process.env.OUT||'docs/tests/v14/device';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
try {
 for(const mobile of [false,true]){
  const w=mobile?390:1280,h=mobile?844:720;
  const tab=await open(browser,{width:w,height:h,mobile});
  tab.setDefaultTimeout(7500);
  const urls=[];
  tab.on('request',r=>urls.push(new URL(r.url()).pathname));
  await start(tab,{name:'报告匿名测试',wait:800,online:!mobile});
  await tab.waitForTimeout(1280);
  if (mobile) await tab.tap('#btnGuideMobile');
  else await tab.keyboard.press('Shift+Slash');
  await tab.waitForFunction(()=>document.getElementById('performanceSummary').innerText.includes('P95'));
  await tab.waitForTimeout(380);
  await tab.screenshot({path:dir+'/'+w+'.jpg',quality:90});
  async function getReport(label){
    const [dl]=await Promise.all([tab.waitForEvent('download'),tab.click('#savePerformance')]);
    const target=dir+'/'+w+'-'+label+'.json';await dl.saveAs(target);
    const raw=fs.readFileSync(target,'utf8');
    assert.doesNotMatch(raw,/报告匿名测试|localhost|127\.0\.0\.1|\btoken\b|roomId|runId|playerId|session|resume|\/Users\/|https?:/i);
    const data=JSON.parse(raw);
    assert.equal(data.link,mobile?'offline':'online');
    assert.equal(data.game,RULES_VERSION);
    assert.ok(data.firstFrame.mainThreadMs>0 && data.firstFrame.fromDepartureMs>0);
    assert.ok(data.first5s.frames>0 && data.last30s.p95Ms>0 && data.last30s.maxDrawCalls>0);
    assert.deepEqual(data.viewport,[w,h]);
    assert.equal(data.quality,2);
    console.log(label,w,data.last30s.frames,'frames',data.firstFrame);
    return data;
  }
  const prev=await getReport('first');
  assert.equal(prev.frameLimit,60);
  await tab.selectOption('#frameLimit','30');
  await tab.click('#copyPerformance');
  await tab.waitForFunction(()=>/复制/.test(document.querySelector('#performanceFeedback').innerText));
  await tab.waitForTimeout(660);
  await tab.selectOption('#renderScale','75');
  const paused=await getReport('changed');
  assert.equal(paused.last30s.frames,prev.last30s.frames);
  assert.equal(paused.renderMode,'75');
  assert.equal(paused.frameLimit,30);
  assert.equal(paused.renderSize[0],Math.floor(w*.75));
  await tab.click('#guideClose');
  await tab.waitForTimeout(1150);
  if (mobile) await tab.tap('#btnGuideMobile');
  else await tab.keyboard.press('Shift+Slash');
  const again=await getReport('recent');
  assert.ok(again.last30s.frames>prev.last30s.frames);
  assert.ok(again.last30s.settings.length>=2);
  assert.ok(again.last30s.frameLimits.includes(30));
  assert.match(await tab.innerText('#performanceSummary'),/多档混合/);
  assert.ok(urls.every(u=>!u.includes('performance')));
  await tab.close();
 }
 validate();
 console.log('PASS Download, privacy, menu exclusion, rendering scale, resumed recording');
} finally {await browser.close()}
