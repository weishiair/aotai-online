// In-process websocket proxies on isolated browser contexts. Do not affect the
// player's service or storage. Every case uses the visible join controls.
import assert from 'node:assert/strict';
import {launch,open,validate} from './browser.mjs';
const browser=await launch();
const tab=()=>open(browser,{width:1280,height:720,quality:'0'});
const begin=async p=>{
  // Playwright attaches the test websocket controller at document creation.
  await p.reload();
  await p.waitForFunction(()=>window.game);
  await p.selectOption('#quality','0');
  await p.fill('#joinName','接线测试');
  await p.click('#joinBtn');
};
try{
  {
    const p=await tab();
    let calls=0;
    await p.routeWebSocket('**',ws=>{
      calls++;
      ws.onMessage(()=>{}); // connection upgrades, but room never sends init
    });
    await begin(p);
    await p.waitForFunction(()=>document.querySelector('#joinStatus').innerText.includes('超时'),null,{timeout:13000});
    assert.equal(calls,1);
    assert.equal(await p.evaluate(()=>!game.net.joined && game.net.ws===null && !game.net.retryTimer),true);
    await p.click('#offlineBtn');
    await p.waitForFunction(()=>game.run?.stage==='active' && game.state.offline);
    assert.match(await p.innerText('#netText'),/离线独行/);
    await p.close();
    console.log('PASS silent handshake times out and offline departure works');
  }
  {
    const p=await tab();
    let calls=0;
    await p.routeWebSocket('**',ws=>{
      calls++;
      ws.onMessage(()=>ws.send(JSON.stringify({t:'init',state:{},map:'old-world',protocol:2})));
    });
    await begin(p);
    await p.waitForFunction(()=>document.querySelector('#joinStatus').innerText.includes('不兼容'));
    assert.equal(await p.evaluate(()=>!game.state.joined && !game.net.retryTimer && !game.net.ws),true);
    assert.equal(calls,1);
    await p.close();
    console.log('PASS incompatible init returns to preparation without reconnecting');
  }
  {
    const p=await tab();
    let socket=null;
    await p.routeWebSocket('**',ws=>{socket=ws; ws.onMessage(()=>{});});
    await begin(p);
    await p.waitForTimeout(300);
    await p.click('#offlineBtn');
    await p.waitForFunction(()=>game.run?.stage==='active' && game.state.offline);
    socket?.send(JSON.stringify({t:'err',code:'superseded'}));
    await p.waitForTimeout(450);
    assert.equal(await p.evaluate(()=>game.state.offline && !game.net.ws && !game.net.watch && !game.net.retryTimer),true);
    await p.close();
    console.log('PASS offline cancels pending connection and ignores old packets');
  }
  {
    const p=await tab();
    let calls=0,stall=false;
    await p.routeWebSocket('**',ws=>{
      calls++;
      const server=ws.connectToServer();
      const first=calls===1;
      server.onMessage(msg=>{if (!first || !stall) ws.send(msg)});
    });
    await begin(p);
    await p.waitForFunction(()=>game.run?.stage==='active' && game.net.joined);
    const before=await p.evaluate(()=>[game.run.runId,game.state.id,game.run.receipt.totalYuan]);
    stall=true;
    await p.waitForFunction(()=>game.state.disconnected && document.getElementById('netText').innerText.includes('重连'),null,{timeout:21000});
    await p.waitForFunction(()=>game.net.joined && !game.state.disconnected && document.getElementById('netText').innerText.includes('已连接'),null,{timeout:12000});
    assert.deepEqual(await p.evaluate(()=>[game.run.runId,game.state.id,game.run.receipt.totalYuan]),before);
    assert.equal(calls,2);
    await p.close();
    console.log('PASS silent active socket resumes once, preserves identity and purchase');
  }
  validate();
} finally{await browser.close()}
