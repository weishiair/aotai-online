// Two separate browsers in the same room. Real keyboard input, repeated entry.
import assert from 'node:assert/strict';
import {launch,open,start,validate} from './browser.mjs';
const browser = await launch();
const press = (p,k) => p.keyboard.press(k);
const journal = async p => {
  await press(p,'j');
  await p.click('[data-journal-tab="coop"]');
};
const debug=async p=>p.evaluate(()=>{
 const {state,run:r}=game;
 return {active:document.activeElement?.id,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id),
   x:state.pos.x,z:state.pos.z,id:state.id,room:[r.x,r.z],tents:r.allTents,team:r.team,mate:r.teammate?.id,task:r.task?.kind,logs:window.ops.slice(-6)};
});
try {
 for(let i=0;i<Number(process.env.LOOPS||3);i++){
   const separateTents = i === 1;
   const a=await open(browser,{width:1120,height:730,quality:'0'});
   const b=await open(browser,separateTents
     ? {width:390,height:844,quality:'0',mobile:true}
     : {width:1120,height:730,quality:'0'});
   try{
    for(const [p,name] of [[a,'A'],[b,'B']]){
      const preset = separateTents && p === b ? 'balanced' : 'team'+name;
      await start(p,{online:true,name:'行者'+name,wait:150,preset});
      assert.equal(await p.evaluate(()=>game.run.derived.stove),name==='B');
      await p.evaluate(()=>{
        window.ops=[];
        game.net.on('result',e=>window.ops.push([e.action,e.ok,e.reason]));
        addEventListener('keydown',e=>window.ops.push([e.key,e.target?.id,e.target?.tagName]),true);
      });
    }
    await a.waitForFunction(()=>game.remotes.size===1);
    await journal(a);await a.click('#team');await b.waitForFunction(()=>game.run.invite);
    await journal(b);await b.click('#accept');
    await a.waitForFunction(()=>game.run.team);
    for(const p of [a,b])await p.click('#journalClose');
    await press(a,'c'); await a.click('#campBuildBtn');
    await a.waitForFunction(()=>game.run.tentId);
    await b.waitForFunction(()=>game.run.allTents.length===1);
    if (separateTents) {
      await b.tap('#campBtn');
      await b.waitForSelector('#campEnterBtn');
      assert.ok(await b.isDisabled('#campBuildBtn'));
      assert.match(await b.innerText('#campPreviewReasons'), /重叠/);
      await b.tap('#campEnterBtn');
      await b.waitForFunction(()=>game.run.tentId);
      assert.equal(await a.evaluate(()=>game.run.tentId),await b.evaluate(()=>game.run.tentId));
      await b.tap('#tentInteriorPanelBtn');
      await b.click('#tentPanel [data-tent-action="leave"]');
      await b.waitForFunction(()=>!game.run.tentId);
      await b.keyboard.down('w');
      await b.waitForFunction(()=>{
        const t=game.run.allTents[0];
        return Math.hypot(game.state.pos.x-t.x,game.state.pos.z-t.z)>1.6;
      },null,{timeout:6000});
      await b.keyboard.up('w');
      await b.waitForTimeout(500);
      await b.tap('#campBtn');
      await b.waitForSelector('#campEnterBtn');
      await b.tap('#campBuildBtn',{timeout:4000});
      await b.waitForFunction(()=>game.run.tentId && game.run.allTents.length===2);
      assert.notEqual(await a.evaluate(()=>game.run.tentId),await b.evaluate(()=>game.run.tentId));
      console.log('Two teammates pitched separate tents');
    } else {
      for(let j=0;j<5;j++){
        await press(b,'c');
        await b.waitForFunction(()=>game.run.tentId,null,{timeout:3500});
        await b.waitForTimeout(660);
        assert.ok(await b.evaluate(()=>game.run.tentId),'Do not automatically leave a tent due to stale position packets');
        if(j===4)break;
        await press(b,'c');
        await b.click('#tentPanel [data-tent-action="leave"]',{timeout:3500});
        await b.waitForFunction(()=>!game.run.tentId,null,{timeout:3500});
      }
      console.log('Two players — camp pass',i+1);
      await journal(b);await b.click('#grantStoveBtn');
      await a.waitForFunction(()=>game.run.stoves.length===1,null,{timeout:3500});
    }
    validate();
    for(const p of [a,b])await p.evaluate(()=>game.net.send({t:'leave',runId:game.run.runId}));
    await b.waitForTimeout(350);
   }catch(e){
     for(const p of [a,b]) console.log(JSON.stringify(await debug(p)));
     throw e;
   } finally {await a.close();await b.close()}
 }
}finally{await browser.close()}
