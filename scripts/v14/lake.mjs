// Compare the first linear reflection pass and normal water after it.
// The fixture changes scenes only. No changes to production materials.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,viewAt,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/lake';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
try {
  const tab=await open(browser,{width:2560,height:1440});
  await start(tab);
  await viewAt(tab,'scree',-18);
  await tab.waitForTimeout(900);
  await tab.evaluate(()=>{
    let previous,programs=game.renderer.info.programs.length;
    window.frames=[];
    game.scene.traverse(o=>{if(o.material?.uniforms?.uMirror) window.water=o.material.uniforms});
    function tick(t){
      const next=game.renderer.info.programs.length;
      if(previous) frames.push({ms:+(t-previous).toFixed(1),added:next-programs,total:next,reflected:water.uReflection.value>0});
      previous=t;programs=next;
      if(frames.length<220) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  await viewAt(tab,'lake',-30,{hour:11});
  await tab.waitForFunction(()=>frames.length===220);
  const rows=await tab.evaluate(()=>frames);
  const at=rows.findIndex(r=>r.reflected);
  const max=key=>Math.max(...rows.map(r=>r[key]));
  const summary={at,maxMs:max('ms'),maxNewPrograms:max('added'),totalPrograms:rows.at(-1).total};
  console.log(summary);
  await tab.screenshot({path:dir+'/lake.jpg',quality:90});
  fs.writeFileSync(dir+'/transition.json',JSON.stringify({summary,rows},null,2)+'\n');
  validate();
  assert.ok(at>=0 && at<180 && rows.at(-1).reflected);
  await tab.locator('#qualityOptions button').nth(0).evaluate(b=>b.click());
  await tab.waitForFunction(()=>water.uReflection.value===0 && water.uMirror.value===null);
  await tab.locator('#qualityOptions button').nth(2).evaluate(b=>b.click());
  await tab.waitForFunction(()=>water.uReflection.value>0);
  await viewAt(tab,'forest',-9);
  await tab.waitForFunction(()=>water.uMirror.value===null);
  validate();
  console.log('PASS lake entry, restored reflections and target release');
} finally {await browser.close()}
