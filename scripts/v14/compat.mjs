// Isolated temporary browser. Only synthetic snapshots created by the shipped
// v1.3.2 rules are used. No browser profile or real player data is read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,origin,start,validate} from './browser.mjs';
import {MAP_VERSION} from '../../public/shared/mountain.js';
import {Room} from '../../public/classic/shared/room.js';
import {WAYPOINTS as W} from '../../public/classic/shared/mountain.js';
import {visit} from '../../public/classic/shared/progress.js';
import {heightAt,initHeightField} from '../../public/classic/shared/height.js';
import {PRESET_BY_ID} from '../../public/classic/shared/catalog.js';
import {wrapSave} from '../../public/classic/shared/saves.js';

const out=process.env.OUT||'docs/tests/v14/compat';
fs.mkdirSync(out,{recursive:true});
const bin=fs.readFileSync('public/shared/qinling-v11.bin');
await initHeightField(bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.length));
const room=new Room('trek',()=>{},100,1907,{offline:true});
const p=room.join({id:1,name:'旧行者'},100);
const r=room.action(p,{runId:null,action:'submitPurchase',cart:PRESET_BY_ID.balanced.cart,requestId:1},100);
assert.equal(r.ok,true);
const arrive=w=>{
  p.x=w.x;p.z=w.z;p.y=heightAt(p.x,p.z);
  visit(p.progress,p);
};
for(const w of W.slice(0,13)) arrive(w);
assert.equal(p.progress.stage,'return');
const old=JSON.stringify(wrapSave(room.exportSave(p)));
arrive(W[13]);
const lake=JSON.stringify(wrapSave(room.exportSave(p)));
const browser=await launch();
const get=async (tab,k)=>tab.evaluate(k=>localStorage.getItem(k),k);
const key='aotai-v13-save:trek',backup='aotai-v13-backup:trek',copy='aotai-classic-save:trek',fresh='aotai-v14-save:trek';
try{
 for(const damaged of [false,true]){
  const tab=await open(browser,{width:1280,height:800,quality:'0'});
  tab.setDefaultTimeout(14000);
  const sockets=[];
  tab.on('websocket',ws=>sockets.push(ws.url()));
  tab.on('dialog',d=>d.accept());
  const original=damaged?'broken-main':old,previous=damaged?lake:old;
  await tab.evaluate(([key,value,backup,prev])=>{
    localStorage.setItem(key,value);localStorage.setItem(backup,prev);
    sessionStorage.setItem('aotai-v13-resume','leave-intact');
  },[key,original,backup,previous]);
  await start(tab,{wait:200});
  await tab.keyboard.down('w');await tab.waitForTimeout(750);await tab.keyboard.up('w');
  await tab.keyboard.press('j');
  await tab.click('[data-journal-tab="settings"]');await tab.click('#saveExitBtn');
  const v14=await get(tab,fresh);
  assert.equal(JSON.parse(v14).mapVersion,MAP_VERSION);
  await tab.click('#classicLink');
  await tab.waitForURL('**/classic/index.html?mode=trek');
  await tab.waitForSelector('#continueBtn');
  assert.equal(await get(tab,copy),damaged?lake:old);
  assert.equal(await tab.isVisible('#joinBtn'),false);
  assert.match(await tab.title(),/经典/);
  if(!damaged) await tab.screenshot({path:out+'/classic.jpg',quality:86});
  await tab.click('#continueBtn');
  if(damaged) {
    await tab.waitForFunction(()=>game.run?.outcome === 'lake');
    await tab.waitForSelector('#finishOverlay');
    await tab.screenshot({path:out+'/classic-lake.jpg',quality:86});
    assert.equal(JSON.parse(await get(tab,copy)).payload.player.outcome,'lake');
  } else {
    await tab.waitForFunction(()=>game.run?.stage==='active');
    assert.equal(await tab.evaluate(()=>game.run.progress.stage),'return');
    assert.equal(await tab.evaluate(()=>game.state.name),'旧行者');
    await tab.keyboard.press('g');
    await tab.waitForFunction(()=>game.run.derived.waterServings===5);
    await tab.keyboard.press('j');await tab.click('[data-journal-tab="settings"]');await tab.click('#saveExitBtn');
    const edited=await get(tab,copy);
    assert.notEqual(edited,old);
    await tab.reload();await tab.waitForSelector('#continueBtn');
    assert.equal(await get(tab,copy),edited);
  }
  assert.equal(await get(tab,key),original);
  assert.equal(await get(tab,backup),previous);
  assert.equal(await get(tab,fresh),v14);
  assert.equal(await tab.evaluate(()=>sessionStorage.getItem('aotai-v13-resume')),'leave-intact');
  await tab.goto(origin+'/');
  await tab.click('#continueBtn');
  await tab.waitForFunction(()=>game.run?.stage==='active');
  assert.equal(await tab.evaluate(()=>game.run.progress.route),MAP_VERSION);
  assert.equal(await tab.evaluate(()=>game.run.derived.waterServings),6);
  assert.deepEqual(sockets,[]);
  validate();
  console.log('PASS classic',damaged?'backup → lake ending':'resume → independent write', 'v1.4 resume, originals intact, 0 sockets');
  await tab.close();
 }
}finally{await browser.close()}
