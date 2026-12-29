import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launch,open,start,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/limit-ui';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
const report=[];
try {
  for (const online of [false,true]) {
    const tab=await open(browser,{width:1280,height:720,quality:'1'});
    tab.setDefaultTimeout(11000);
    await tab.selectOption('#shopFrameLimit','30');
    assert.equal(await tab.inputValue('#frameLimit'),'30');
    await tab.reload();
    await tab.waitForFunction(()=>window.game);
    assert.equal(await tab.inputValue('#shopFrameLimit'),'30');
    if(!online) await tab.screenshot({path:dir+'/prepare.jpg',quality:90});
    await start(tab,{online,wait:550});
    await tab.waitForTimeout(550);
    await tab.evaluate(()=>{
      const {renderer,camera,net}=game;
      window.meter={draws:0,network:0};
      const render=renderer.render.bind(renderer), send=net.send.bind(net);
      renderer.render=(s,c,...rest)=>{
        if(c===camera)meter.draws++;
        return render(s,c,...rest);
      };
      net.send=m=>{if(m.t==='pos')meter.network++;return send(m)};
    });
    for(const limit of [30,60,90,0]){
      if(limit!==30){
        await tab.keyboard.press('Shift+Slash');
        await tab.selectOption('#frameLimit',String(limit));
        assert.equal(await tab.inputValue('#shopFrameLimit'),String(limit));
        await tab.click('#guideClose');
      }
      await tab.keyboard.down('w');
      const sample=await tab.evaluate(async()=>{
        const pos=game.state.pos.clone(), sim=game.run.simSec;
        const raf=()=>new Promise(requestAnimationFrame);
        const from=await raf(), a={...meter};
        let now=from,ticks=0;
        while(now-from<2100){now=await raf();ticks++}
        const seconds=(now-from)/1000;
        const stats=game.diagnostics.report();
        return {limit:stats.frameLimit,draws:meter.draws-a.draws,ticks,
          fps:+((meter.draws-a.draws)/seconds).toFixed(1),seconds,sim:game.run.simSec-sim,
          moved:game.state.pos.distanceTo(pos),sent:meter.network-a.network,
          resolution:stats.renderSize,measured:stats.last30s.fps};
      });
      await tab.keyboard.up('w');
      report.push({online,...sample});console.log(JSON.stringify(report.at(-1)));
      assert.equal(sample.limit,limit);
      const expected=limit?Math.min(limit*sample.seconds,sample.ticks):sample.ticks;
      assert.ok(sample.draws<=expected+2 && sample.draws>=expected*.82);
      assert.ok(sample.moved>4 && sample.sim>1 && sample.sim<3.3);
      if (limit===30) assert.ok(Math.abs(sample.measured-30)<4);
      // Normal updates are throttled to 115 ms plus one animation callback.
      if (online) assert.ok(sample.sent >= 6.5*sample.seconds && sample.sent <= sample.seconds/.115+1);
      validate();
    }
    await tab.keyboard.press('Shift+Slash');
    await tab.selectOption('#frameLimit','60');
    await tab.screenshot({path:dir+'/guide.jpg',quality:92});
    await tab.close();
  }
  console.log('PASS frame limit, reload, movement, room time, network positions');
} finally {
  fs.writeFileSync(dir+'/checks.json',JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
