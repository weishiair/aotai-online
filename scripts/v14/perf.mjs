// Local frame pacing probe. Use a quiet GPU for comparisons. requestAnimationFrame
// intervals measure scheduling, not GPU execution. Travel between named scenes
// is synthetic. The initial departure and headlamp toggle use real controls.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {launch,open,start,viewAt,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14', quality=process.env.QUALITY||'2';
const w=+process.env.WIDTH||2560,h=+process.env.HEIGHT||1440,n=+process.env.FRAMES||180;
fs.mkdirSync(dir,{recursive:true});
const results={config:{w,h,n,quality,online:!!process.env.ONLINE},trials:[]};
const snap=()=>fs.writeFileSync(dir+'/pacing-'+quality+'.json',JSON.stringify(results,null,2)+'\n');
const browser=await launch();
try{
 results.browser=browser.version();
 for(const wait of [0,1900]){
  const tab=await open(browser,{width:w,height:h,quality});
  tab.setDefaultTimeout(26000);
  await tab.evaluate(()=>{
    const observed={mutations:0,frames:0,longTasks:[]};
    new MutationObserver(list=>observed.mutations+=list.length)
      .observe(document.getElementById('hud'),{childList:true,subtree:true,attributes:true});
    if(PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver(list=>{
        for(const e of list.getEntries()) observed.longTasks.push([Math.round(e.startTime),Math.round(e.duration)]);
      }).observe({type:'longtask',buffered:true});
    }
    const {renderer,camera}=game;
    const render=renderer.render.bind(renderer);
    renderer.render=(scene,c,...args)=>{
      const result=render(scene,c,...args);
      if(c===camera && game.state.joined)observed.frames++;
      return result;
    };
    window.observed=observed;
    window.collect=async n=>{
      const from=observed.frames,changes=observed.mutations;
      let prev=await new Promise(requestAnimationFrame);
      let intervals=[],calls=0,tri=0;
      for(let i=0;i<n;i++){
        const t=await new Promise(requestAnimationFrame);
        intervals.push(t-prev);prev=t;
        calls=Math.max(calls,renderer.info.render.calls);
        tri=Math.max(tri,renderer.info.render.triangles);
      }
      const {geometries,textures}=renderer.info.memory;
      const stats=intervals.sort((a,b)=>a-b);
      const pct=p=>+stats[Math.ceil(p*n)-1].toFixed(2);
      const avg=intervals.reduce((a,b)=>a+b,0)/n;
      return {frames:n,median:pct(.5),p95:pct(.95),p99:pct(.99),max:pct(1),over25:stats.filter(x=>x>25).length,
        over50:stats.filter(x=>x>50).length,avgMs:+avg.toFixed(2),fps:+(1000/avg).toFixed(1),
        renders:observed.frames-from,hudMutations:observed.mutations-changes,
        res:[renderer.domElement.width,renderer.domElement.height],calls,tri,geometries,textures,programs:renderer.info.programs.length};
    };
  });
  const trial={wait,scenes:{}};
  results.trials.push(trial);
  const measure=async (key,total=n)=>{
    const m=await tab.evaluate(total=>collect(total),total);
    trial.scenes[key]=m;
    console.log(key,JSON.stringify(m));
    validate();
    assert.ok(m.renders>0);
    if(key==='map')assert.ok(m.renders<total*.72);
  };
  await start(tab,{wait,online:!!process.env.ONLINE});
  await measure('spawn',Math.max(n,185));
  await tab.keyboard.down('w');
  await measure('walk');
  await tab.keyboard.up('w');
  const read=async()=>tab.evaluate(()=>game.diagnostics.report());
  trial.start=await read();
  console.log('depart',wait,JSON.stringify(trial.start.firstFrame),JSON.stringify(trial.start.first5s));
  assert.equal(trial.start.quality,+quality);
  if(wait===0) {
    trial.longTasks=await tab.evaluate(()=>observed.longTasks);
    snap();await tab.close();continue;
  }
  await tab.evaluate(()=>{
    const start=performance.now();
    const look=()=>{game.state.yaw+=.032;if(performance.now()-start<3000)requestAnimationFrame(look)};
    requestAnimationFrame(look);
  });
  await measure('look');
  await tab.keyboard.press('Shift+M');
  await tab.waitForSelector('#mapOverlay');
  await measure('map');
  await tab.keyboard.press('Escape');
  await tab.evaluate(()=>{
    window.toggleAt=performance.now();window.togglePrograms=game.renderer.info.programs.length;
    window.lampProbe=collect(90);
  });
  await tab.keyboard.press('h');
  await tab.waitForFunction(()=>game.run.lampOn);
  trial.lamp=await tab.evaluate(async()=>({before:togglePrograms,...await lampProbe}));
  console.log('lamp',JSON.stringify(trial.lamp));
  assert.equal(trial.lamp.before,trial.lamp.programs,'Toggling the lamp compiled new programs');
  await tab.keyboard.press('h');
  await tab.waitForFunction(()=>!game.run.lampOn);
  if(!process.env.ONLINE) {
    for(const [id,offset,hr] of [['scree',-18,11],['summit',-8,17],['lake',-30,11],['forest',-9,10],
      ['brook',-9,10],['fields',-25,12],['exit',-10,20],['village',9,7]]) {
      await viewAt(tab,id,offset,{hour:hr});
      await tab.waitForTimeout(900);
      await measure(id);
    }
  }
  trial.end=await read();
  trial.longTasks=await tab.evaluate(()=>observed.longTasks);
  snap();await tab.close();
 }
 validate();
 console.log('PASS QHD frame intervals, draw counts, shader and texture counts');
}finally{await browser.close()}
