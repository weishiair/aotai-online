// 在独立测试房间内采样同一时刻的区域内外状态，无需运行游戏服务。
import { Room, snapshot } from '../../../public/shared/room.js';
import { PRESET_BY_ID } from '../../../public/shared/catalog.js';
import { initHeightField, heightAt } from '../../../public/shared/height.js';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const data = await readFile(new URL('../../../public/shared/qinling-v11.bin',import.meta.url));
await initHeightField(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
for (const kind of ['crosswind', 'ice', 'whiteout', 'rockfall']) {
  for (const [point, steady] of [['spawn', false], ['center', false], ['center', true]]) {
    const room = new Room('trek', () => {}, 0, 431, {offline: true});
    const p = room.join({id: 1, name: '测试', color:'#ffffff'}, 0);
    assert.ok(room.action(p, {action:'submitPurchase',runId:null,requestId:1,cart:PRESET_BY_ID.balanced.cart},0).ok);
    const ev = room.hazardPlan.find(h=>h.kind===kind);
    room.simSec = ev.start + ev.warningSec + 1;
    if (point === 'center') Object.assign(p,{x:ev.x,z:ev.z,y:heightAt(ev.x,ev.z)});
    p.lastMoveSim = room.simSec;
    p.motion = {steady, sprinting:false, sliding:false};
    const ctx = room.envContext(p,0.25);
    room.advancePlayer(p,0.25);
    const s = snapshot(p,room);
    assert.equal(ctx.steady, steady);
    assert.ok(s.hazardEffects);
    assert.deepEqual(s.hazardEffects, p.hazardEffects);
    const event = s.hazards.find(h=>h.kind===kind && h.phase==='active');
    assert.equal(!!event?.inside,point==='center');
    console.log('PASS',kind,point,{steady});
  }
}
