// Responsive checks use an isolated offline session for each screen. Move to
// water and the station only for UI coverage, not as proof of completion.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {launch,open,start,viewAt,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/layout';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
const failures=[],rows=[];
try {
 // Default players never see the flight-test entry points.
 {
  const normal=await open(browser,{width:1280,height:720,quality:'0'});
  normal.setDefaultTimeout(5000);
  await start(normal,{wait:180});
  await normal.waitForTimeout(300);
  if(await normal.isVisible('#flyBtn')) failures.push(['normal','flyBtn','visible without test mode']);
  await normal.keyboard.press('o');
  await normal.waitForTimeout(150);
  if(await normal.evaluate(()=>document.body.classList.contains('fly-mode'))) failures.push(['normal','KeyO','fly mode active without test mode']);
  await normal.keyboard.press('Escape');
  await normal.waitForSelector('#pauseOverlay:not([hidden])');
  if(await normal.isVisible('#pauseFlyRow')) failures.push(['normal','pauseFlyRow','visible without test mode']);
  await normal.close();
 }
 const sizes=process.env.SIZES?.split(' ')||['320x568t','375x667t','390x844t','844x390t','667x375t','1024x768t','768x1024t','1024x768','1280x720','2560x1440'];
 for (const name of sizes) {
  const mobile=name.endsWith('t');
  const [width,height]=name.replace('t','').split('x').map(Number);
  const tab=await open(browser,{width,height,mobile,quality:'0',url:'/?test=1'});
  tab.setDefaultTimeout(5000);
  tab.on('dialog',d=>d.accept());
  const press=async s=>mobile?tab.tap(s):tab.click(s);
  const mark=(key,ok,msg)=>{if(!ok){failures.push([name,key,msg]);console.log('FAIL',name,key,msg)}};
  const take=async(key,ids=[])=>{
    await tab.waitForTimeout(260);
    const boxes=await tab.evaluate(ids=>{
      const out={};
      for(const id of ids) {
       const e=document.getElementById(id);
       if(!e)continue;
       const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
       const target=document.elementFromPoint(x,y);
       const onStage=e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&r.width*r.height>0;
       if(!onStage)continue;
       out[id]=[r.left,r.top,r.right,r.bottom].map(Math.round);
       if(e.matches('button, a, #joyBase')&&!e.contains(target))out[id].push('obstructed by '+(target?.closest('[id]')?.id||'outside'));
      }
      return out;
    },ids);
    rows.push({name,key,boxes});
    for(const [id,b] of Object.entries(boxes)){
      mark(key,b.length===4&&b[0]>=-1&&b[1]>=-1&&b[2]<=width+1&&b[3]<=height+1,id+' '+b);
    }
    if(!process.env.NO_SCREENS)await tab.screenshot({path:dir+'/'+name+'-'+key+'.jpg',quality:88});
    validate();
    return boxes;
  };
  const hud=['campBtn','supplyBtn','eatBtn','lampBtn','cairnBtn','bagBtn','moreBtn','btnMapMobile','mapBtn','needsPanel','steadyBtn','helpBtn','journalBtn','joyBase','btnJump','btnSprint','rescueBar','reportHome','centerHud','hudAlerts'];
  try{
    await tab.waitForTimeout(350);
    await take('prep',['offlineBtn','joinBtn','classicLink','shopFrameLimit','quality']);
    await start(tab,{wait:180});
    const q=await take('spawn',hud);
    if(mobile)mark('spawn',!!q.joyBase&&!!q.btnSprint&&!!q.btnJump,'Missing touch controls');
    const actionKeys=['campBtn','supplyBtn','eatBtn','lampBtn','steadyBtn','helpBtn','journalBtn'];
    for(const id of actionKeys)mark('spawn',!!q[id],id+' missing');
    mark('spawn',!!q.centerHud,'time and compass hidden');
    mark('spawn',q.needsPanel&& (q.needsPanel[2]<width*.39||q.needsPanel[1]>height*.65),'meters cover hiker');
    if(q.moreBtn) {
      await press('#moreBtn');
      await take('expanded-tools',['labelBtn','muteBtn','restartBtn','weatherBtn','flyBtn','moreBtn','steadyBtn','joyBase']);
      await press('#moreBtn');
    }
    // A keyboard shortcut can mask an unreachable flight button on touch screens.
    if (mobile) {
      if (!await tab.isVisible('#flyBtn')) await press('#moreBtn');
      await press('#flyBtn');
      assert.equal(await tab.locator('#flyJump option[value]:not([value=""])').count(),42);
      await tab.selectOption('#flyJump','pyramid');
      const flight=await take('flight',['flyJump','flyLight','flyLandBtn','flyExitBtn']);
      mark('flight',Object.keys(flight).length===4,'Incomplete flight controls');
      await tab.touchscreen.tap(width/2,height*.62);
      await tab.waitForSelector('body.panorama',{state:'attached'});
      await tab.touchscreen.tap(width/2,height*.62);
      await press('#flyExitBtn');
      await tab.waitForSelector('#flyBar',{state:'hidden'});
    }
    if (await tab.isVisible('#needsExpandBtn')) {
      await press('#needsExpandBtn');
      await tab.waitForSelector('#needsPanel.expanded');
      await take('needs',['needsPanel','needsExpandBtn']);
      await press('#needsExpandBtn');
    }
    await press(q.btnMapMobile?'#btnMapMobile':'#mapBtn');
    await tab.waitForSelector('#mapOverlay');
    await take('map',['mapClose','mapRecenter','mapZoomIn','mapZoomOut','mapReset']);
    const getZoom=()=>tab.evaluate(()=>game.mapView.getView().zoom);
    const fit=await getZoom();
    await press('#mapZoomIn');
    mark('zoom',Math.abs(await getZoom()/fit-1.25)<.0001,'unexpected zoom');
    await press('#mapReset');
    mark('fit',Math.abs(await getZoom()-1)<.0001,'did not fit after reset');
    await press('#mapClose');
    await press('#campBtn');
    await tab.waitForSelector('#campDialog[open]');
    await take('camp',['campDialogClose']);
    await press('#campDialogClose');
    await viewAt(tab,'camp2900',0);
    await tab.waitForSelector('#rescueBar');
    await take('prompt',hud);
    await viewAt(tab,'exit',-9);
    await tab.evaluate(async()=>{
      const {WAYPOINTS}=await import('/shared/mountain.js'), {visit}=await import('/shared/progress.js');
      const {player:p,room:r}=game;
      for(const w of WAYPOINTS)visit(p.progress,w,r.dayAt());
      game.accept(game.snapshot(p,r),{initial:true});
    });
    await tab.waitForSelector('#stationPrompt');
    await take('station',hud);
    await press('#reportHome');
    await tab.waitForSelector('#finishOverlay');
    await take('finish',['finishClose']);
    mark('finish',await tab.innerText('#finishTitle')==='平安出山','not home');
    console.log('Checked',name);
  } catch(e) {
    failures.push([name,e.message.slice(0,450)]);
    console.error(name,e.message.slice(0,450));
    await tab.screenshot({path:dir+'/'+name+'-error.jpg'});
  } finally {await tab.close()}
 }
} finally {await browser.close()}
fs.writeFileSync(dir+'/layout.json',JSON.stringify(rows,null,2));
validate();assert.deepEqual(failures,[]);
console.log('PASS',rows.length,'responsive states');
