import fs from 'node:fs';
import {launch,open,start,viewAt,validate} from './browser.mjs';
const dir=process.env.OUT||'docs/tests/v14/views';
fs.mkdirSync(dir,{recursive:true});
const browser=await launch();
try {
 const page=await open(browser,{width:+process.env.WIDTH||1360,height:+process.env.HEIGHT||800});
 const take=async (id,ms=750)=>{
   await page.waitForTimeout(ms);validate();
   await page.screenshot({path:dir+'/'+id+'.jpg',quality:91});
   console.log(id,await page.evaluate(()=>({calls:game.renderer.info.render.calls,tri:game.renderer.info.render.triangles})));
 };
 await take('shop',900);
 await start(page,{wait:800});
 await take('spawn');
 await page.keyboard.press('m');await take('map');await page.keyboard.press('Escape');
 const views=process.env.SCENES?.split(' ')||['village:8','shed','beacon','plane','scree','plateau','summit','lake:-14','divide','shelter','forest','brook:-12','fields','exit:-18','exit:-12:20'];
 for(const line of views) {
   const [id,offs='-20',hr='10',y,pitch='.17']=line.split(':');
   await viewAt(page,id,+offs,{panorama:true,hour:+hr,yaw:y?+y:null,pitch:+pitch});
   await take(id+'_'+offs+'_'+hr);
 }
 validate();
} finally {await browser.close()}
