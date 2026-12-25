// Exercise the same controls, receipts and poses players use in Chrome.
import assert from 'node:assert/strict';
import {launch,open,start,validate} from './browser.mjs';

const browser=await launch();
async function enter(mode,online=false,mobile=false,name='行者') {
  const tab=await open(browser,{quality:'0',width:mobile?390:960,height:mobile?844:640,mobile});
  tab.setDefaultTimeout(9000);
  await start(tab,{mode,online,name,wait:400});
  await tab.waitForFunction(()=>game.motion.recover<=0 && game.motion.grounded);
  return tab;
}
async function track(tab) {
  await tab.evaluate(()=>{
    const a=game.motion,h=game.hiker;
    const data=window.sample={air:0,land:0,peak:0,rush:false,stamina:game.run.needs.stamina,min:100};
    const base=game.state.pos.y;
    let last=true;
    function tick(){
      if(last && !a.grounded && a.vy>0) data.air++;
      if(!last && a.grounded) data.land++;
      last=a.grounded;
      data.rush ||= a.sprinting;
      data.peak=Math.max(data.peak,game.state.pos.y-base);
      data.min=Math.min(data.min,game.run.needs.stamina);
      data.knee=Math.max(data.knee||0,h.legs[0].knee.rotation.x);
      data.bend=Math.max(data.bend||0,h.landing);
      window.raf=requestAnimationFrame(tick);
    }
    tick();
  });
}
const stop=tab=>tab.evaluate(()=>{cancelAnimationFrame(window.raf);return window.sample;});
try{
  const a=await enter('trek',true,false,'同行甲');
  const b=await enter('trek',true,false,'同行乙');
  await track(a);
  await a.keyboard.down('Space');
  await a.waitForFunction(()=>window.sample.land>0);
  await a.waitForTimeout(1600);
  await a.keyboard.up('Space');
  const single=await stop(a);
  assert.equal(single.air,1);
  assert.ok(single.peak>.15 && single.peak<.34 && single.bend>.5 && single.knee>1);
  assert.ok(single.stamina-single.min>=12);
  const target=await b.evaluate(()=>({targetId:game.state.id,targetRun:game.run.runId}));
  await a.evaluate(t=>game.action('link',t),target);
  await b.waitForFunction(()=>game.run.invite?.type==='link');
  await b.evaluate(()=>game.action('accept',{inviteId:game.run.invite.id}));
  await a.waitForFunction(()=>game.run.assisted && game.motion.assisted);
  await track(a);
  for(const k of ['Shift','w','Space']) await a.keyboard.down(k);
  await a.waitForTimeout(850);
  for(const k of ['Space','w','Shift']) await a.keyboard.up(k);
  const linked=await stop(a);
  assert.ok(await a.evaluate(()=>game.run.assisted));
  assert.ok(!linked.rush && !linked.air);
  console.log('PASS online single crossing, landing and assisted walking',single);
  await a.close();await b.close();

  const tab=await enter('extreme',false,true);
  await track(tab);
  await tab.tap('#btnJump');
  await tab.waitForFunction(()=>window.sample.land>0);
  const touch=await stop(tab);
  assert.equal(touch.air,1);
  assert.ok(touch.stamina-touch.min>=16 && touch.peak<single.peak);
  await tab.waitForTimeout(1800);
  await tab.evaluate(()=>{
    game.player.needs.stamina=11;
    game.accept(game.snapshot(game.player,game.room),{initial:true});
  });
  await track(tab);
  await tab.tap('#btnJump');
  await tab.waitForTimeout(600);
  assert.equal((await stop(tab)).air,0);
  console.log('PASS extreme touch crossing, cost and low stamina',touch);
  await tab.close();

  const roam=await enter('roam');
  await track(roam);
  await roam.keyboard.down('Space');
  await roam.waitForFunction(()=>window.sample.air>=3);
  await roam.keyboard.up('Space');
  assert.ok((await stop(roam)).peak>1);
  console.log('PASS roam retains free jumping');
  validate();
}finally{await browser.close()}

