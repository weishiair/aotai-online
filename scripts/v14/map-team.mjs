// Real two-tab map interaction. Keep a personal mark across joining and
// leaving, verify the shared one is visible and cancellable only by its owner.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate} from './browser.mjs';
const browser=await launch(),dir=process.env.OUT||'docs/tests/v14/map';
fs.mkdirSync(dir,{recursive:true});
async function coop(p,id) {
  await p.keyboard.press('j');
  await p.click('[data-journal-tab="coop"]');
  await p.click('#'+id);
  await p.click('#journalClose');
}
async function mark(p,kind,x,y) {
  await p.click('#mapMarkButtons [data-mark="'+kind+'"]');
  await p.locator('#fullMap').click({position:{x,y}});
}
async function take(p,label) {
  await p.waitForTimeout(300);
  await p.screenshot({path:dir+'/'+label+'.jpg',quality:90});
}
try{
  const a=await open(browser,{quality:'0',width:1360,height:800});
  const b=await open(browser,{quality:'0',width:1100,height:750});
  for(const [p,name] of [[a,'云杉'],[b,'山风']]) {
    p.setDefaultTimeout(8000);
    await start(p,{name,online:true,wait:250});
  }
  await a.waitForFunction(()=>Array.from(game.remotes.values()).some(x=>x.t.name==='山风'&&x.t.runId));
  await a.keyboard.press('Shift+M');
  await mark(a,'water',333,294);
  await a.waitForFunction(()=>game.run.marks.length===1);
  assert.equal(await a.locator('#onlineText').innerText(),'同行 2');
  await a.waitForSelector('.map-mark-row .map-mark-cancel');
  assert.ok((await a.locator('#mapMarkList').innerText()).includes('仅自己'));
  await a.keyboard.press('Escape');
  await coop(a,'team');
  await b.waitForFunction(()=>game.run.invite);
  await coop(b,'accept');
  await a.waitForFunction(()=>game.run.team);
  assert.equal(await b.evaluate(()=>game.run.marks.length),0);
  await b.keyboard.down('w');await b.waitForTimeout(3100);await b.keyboard.up('w');
  await a.keyboard.press('Shift+M');
  await a.waitForSelector('.map-player.is-teammate');
  await a.waitForFunction(()=>Array.from(game.remotes.values()).some(r=>r.t.teamInfo?.track?.length>=2));
  assert.equal(await a.locator('.map-player').count(),1);
  await mark(a,'meet',442,436);
  await b.waitForFunction(()=>game.run.marks.length===1 && game.run.marks[0].kind==='meet');
  await b.keyboard.press('Shift+M');
  await b.waitForSelector('.map-mark-row');
  assert.equal(await b.locator('.map-mark-cancel').count(),0);
  await mark(a,'meet',380,366);
  await b.waitForFunction(()=>game.run.marks.length===1 && game.run.marks[0].kind==='meet');
  await take(a,'marks');
  await a.click('.map-mark-row[data-kind="meet"] .map-mark-cancel');
  await b.waitForFunction(()=>game.run.marks.length===0);
  await a.click('.map-player.is-teammate');
  await a.waitForSelector('.map-player.is-teammate[data-selected="true"]');
  const ownTrail=await a.evaluate(()=>{
    const r=Array.from(game.remotes.values()).find(r=>r.t.name==='山风');
    const t=game.mapView._tracks().find(t=>t.id===String(r.t.id));
    return t && Math.hypot(t.points.at(-1).x-game.run.x,t.points.at(-1).z-game.run.z);
  });
  assert.ok(ownTrail>2,'teammate trail follows the other avatar');
  await a.click('#mapZoomIn');
  await take(a,'tracking');
  await a.click('#mapClose');
  await a.waitForSelector('#buddyBadge');
  assert.ok((await a.locator('#buddyBadge').innerText()).includes('山风'));
  await take(a,'compass');
  await b.click('#mapClose');
  a.once('dialog',d=>d.accept());
  await coop(a,'leaveTeam');
  await b.waitForFunction(()=>!game.run.team);
  await a.waitForFunction(()=>!game.run.team && document.querySelector('#buddyBadge').hidden);
  assert.equal(await a.evaluate(()=>game.run.marks.length),1);
  assert.equal(await b.evaluate(()=>game.run.marks.length),0);
  assert.ok(await a.evaluate(()=>Array.from(game.remotes.values()).every(x=>!x.t.teamInfo)));
  validate();
  console.log('PASS private mark, team mark replacement, cancel, team trail, follow, compass, disband, online human count');
} catch(e) {
  for(const [i,p] of browser.contexts().flatMap(c=>c.pages()).entries())await take(p,'error-'+i);
  throw e;
} finally {await browser.close()}
