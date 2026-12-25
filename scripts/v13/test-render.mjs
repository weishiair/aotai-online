// Launch via room-test.mjs. Instrument only the in-memory test page, never the release build.
import assert from 'node:assert/strict';
const {chromium} = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome'});
const width = Number(process.env.WIDTH || 2560), height = Number(process.env.HEIGHT || 1440);
const n = Number(process.env.FRAMES || 180);
const online = !!process.env.ONLINE;
const errors = [];
try {
  const page = await browser.newPage({viewport:{width,height}});
  page.on('pageerror', e => { if(errors.length < 3) errors.push(e.stack); });
  page.on('console', msg => { if (/预热跳过|WebGL.*ERROR/.test(msg.text())) errors.push(msg.text().slice(0,300)); });
  await page.route('**/js/main.js', async route => {
    const response = await route.fetch();
    const body = await response.text() + `
      window.probe = {state,world,renderer,mapView,remotes,get run(){return run},get solo(){return solo},get story(){return legacyStory}};
      const originalRender=renderer.render.bind(renderer);
      const samples=window.samples=[];
      renderer.render=(s,c)=>{
        if (c!==camera || !state.joined) return originalRender(s,c);
        const start=performance.now();
        originalRender(s,c);
        samples.push({start,ms:performance.now()-start,tri:renderer.info.render.triangles,calls:renderer.info.render.calls});
      };
    `;
    await route.fulfill({response,body});
  });
  await page.goto('http://127.0.0.1:'+process.argv[2]);
  await page.waitForFunction(()=>!!window.probe);
  await page.selectOption('#quality','2');
  await page.waitForTimeout(Number(process.env.SHOP_MS || 1600));
  console.log(await page.evaluate(()=>{
    const {renderer}=probe,gl=renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info');
    return {gpu:ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,quality:probe.world.quality};
  }));
  await page.click(online?'#joinBtn':'#offlineBtn');
  await page.waitForFunction(()=>samples.length>=3 && probe.run?.stage==='active');
  console.log('start',await page.evaluate(()=>({firstRender:samples[0].ms,gap:samples[1].start-samples[0].start,remotes:probe.remotes.size})));
  async function measure(label) {
    const result = await page.evaluate(async n=>{
      const {pos} = probe.state, {x,z} = pos;
      const first = samples.length, times=[];
      while(times.length<=n) times.push(await new Promise(requestAnimationFrame));
      const frames=samples.slice(first);
      const intervals=times.slice(1).map((t,i)=>t-times[i]).sort((a,b)=>a-b);
      const mean = arr => +(arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(2);
      return {avg:mean(intervals),p95:+intervals[Math.floor(n*.95)].toFixed(2),max:+intervals.at(-1).toFixed(2),
        slow:intervals.filter(x=>x>25).length,draws:frames.length,renderMs:mean(frames.map(f=>f.ms)),
        distance:+Math.hypot(pos.x-x,pos.z-z).toFixed(2),map:probe.mapView.isOpen(),width:probe.renderer.domElement.width};
    },n);
    console.log(label,JSON.stringify(result));
    assert.equal(result.map,label==='map');
    assert.ok(result.draws>0);
    if(label==='walk') assert.ok(result.distance>0);
    assert.deepEqual(errors,[]);
  }
  await measure('spawn');
  await page.keyboard.down('w');await measure('walk');await page.keyboard.up('w');
  await page.evaluate(()=>{window.turnTimer=setInterval(()=>probe.state.yaw+=.021,16)});
  await measure('turn');await page.evaluate(()=>clearInterval(window.turnTimer));
  await page.keyboard.press('m');await measure('map');await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
  if(!online && process.env.CHECK_FIX) {
    await page.evaluate(()=>{
      const room=probe.solo;
      room.front.direction=1;
      room.legacy.nextStorySim=room.simSec+0.25;
    });
    await page.waitForFunction(()=>probe.story?.walking,null,{timeout:3000});
    await page.waitForTimeout(600);
    const before=await page.evaluate(()=>samples.length);
    await page.evaluate(()=>probe.solo.advance(probe.story.walkSec));
    await page.waitForTimeout(600);
    assert.deepEqual(errors,[]);
    assert.ok(await page.evaluate(before=>!probe.story.walking && samples.length>before,before));
    await page.click('#guideBtn');
    for(const [mode,factor] of [['75',.75],['full',1],['auto',Math.min(1,Math.sqrt(2560*1440/(width*height)))]]) {
      await page.selectOption('#renderScale',mode);
      const w=await page.evaluate(()=>probe.renderer.domElement.width);
      assert.ok(Math.abs(w-width*factor)<=1);
    }
    console.log('npc and scale controls passed');
    assert.deepEqual(errors,[]);
  }
} finally { await browser.close(); }
