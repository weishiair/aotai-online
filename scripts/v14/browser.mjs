// Test-only browser instrumentation. Served source is never edited.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
export const origin='http://127.0.0.1:'+process.argv[2];
export const errors=[];
export async function launch(){
  return chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
}
export async function open(browser,{width=1440,height=900,quality='2',url='/',mobile=false,context=null}={}) {
  const tab=await (context??browser).newPage({viewport:{width,height},hasTouch:mobile,isMobile:mobile});
  tab.on('pageerror',error=>{if(errors.length<8) { errors.push(error.stack); console.error(error.stack); }});
  tab.on('console',m=>{if ((m.type()==='error'||/预热跳过|WebGL.*ERROR|未就绪/.test(m.text())) && errors.length<8) {
    errors.push(m.text().slice(0,300)); console.error(m.text().slice(0,300));
  }});
  await tab.route('**/js/main.js',async route=>{
    const response=await route.fetch();
    const body=await response.text() + `
      window.game = { state, world, scene, camera, renderer, mapView, remotes, localActor, action, net, shop, setPanorama,
        get run(){ return run }, get room(){ return solo }, get player(){ return soloPlayer },
        get hiker(){ return self }, get card(){return cardApi},
        get motion(){return localActor}, get sound(){return audioSys}, get music(){return music},
        get diagnostics(){return diagnostics}, accept, maybeSaveNow, snapshot };
    `;
    await route.fulfill({response,body});
  });
  await tab.goto(origin+url);
  await tab.waitForFunction(()=>window.game);
  await tab.selectOption('#quality',quality);
  return tab;
}
export async function start(tab,{mode='trek',online=false,name='云杉',wait=1400,preset=null}={}) {
  await tab.selectOption('#mode',mode);
  if(preset)await tab.selectOption('#presetSelect',preset);
  await tab.locator('#joinName').fill(name);
  await tab.waitForTimeout(wait);
  const button=online?'#joinBtn':'#offlineBtn';
  const touch = await tab.evaluate(()=>matchMedia('(pointer:coarse)').matches);
  if (touch) await tab.tap(button);
  else await tab.click(button);
  await tab.waitForFunction(()=>game.run?.stage==='active');
  if (await tab.isVisible('#skipArrival')) {
    if (touch) await tab.tap('#skipArrival');
    else await tab.keyboard.press('Escape');
  }
  await tab.waitForSelector('#hud');
}
export function validate(){assert.deepEqual(errors,[])}
// For isolated rendering, storage and boundary checks only. Journey runners use inputs.
export async function viewAt(tab,waypoint,offset=-20,{hour=10,yaw=null,panorama=false,pitch=.17}={}) {
  return tab.evaluate(async opts=>{
    const {byId,headingAt,routePointByDist}=await import('/shared/mountain.js');
    const {heightAt}=await import('/shared/height.js');
    const {manualV13}=await import('/shared/weather.js');
    const {player:p,room:r,state,world,localActor}=game;
    const s=byId[opts.waypoint].s+opts.offset;
    const pt=routePointByDist(s), y=heightAt(pt.x,pt.z);
    const ry=opts.yaw??headingAt(s);
    r.simSec=(((opts.hour-(6 + 1/3)+24)%24)/24)*r.front.dayLen;
    // Changing the test clock can move it backwards. Keep the snapshot and
    // last movement stamps in its time domain as well.
    r.stateStamp=Math.floor(r.simSec);
    Object.assign(p,{x:pt.x,z:pt.z,y,ry,lastStateSyncSim:r.simSec,lastMoveSim:r.simSec-5});
    r.front=manualV13(r.front,r.simSec,false,p);
    r.lastDay=r.dayAt();
    game.accept(game.snapshot(p,r),{initial:true});
    state.pos.set(pt.x,y,pt.z); state.ry=state.yaw=ry; state.pitch=opts.pitch;
    world.weather.target=world.weather.mix=0;
    game.setPanorama(opts.panorama);
    return {s,x:p.x,z:p.z,y:p.y,ry:p.ry};
  },{waypoint,offset,hour,yaw,panorama,pitch});
}

// Put the hiker beside a flowing spring with space for one refill.
export async function atCampSpring(tab) {
  await tab.evaluate(async () => {
    const { waterView, WATER_BY_ID } = await import('/shared/sites.js');
    const { player, room, world, state } = game;
    const spring = WATER_BY_ID['w-2900'];
    while (waterView(spring, room.seed).dry) room.seed++;
    const y = world.collision.surface(spring.x, spring.z);
    Object.assign(player, { x: spring.x, z: spring.z, y });
    state.pos.set(spring.x, y, spring.z);
    game.action('drink');
  });
  await tab.waitForSelector('#rescueBar[data-kind="fillWater"]');
}
