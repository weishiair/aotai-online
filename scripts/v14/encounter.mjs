// Isolated rendering fixture. Move the observer next to the approaching
// hiker, where the first clue also competes for the interaction button.
import assert from 'node:assert/strict';
import { launch, open, start, validate, viewAt } from './browser.mjs';

const browser = await launch();
try {
  const tab = await open(browser, { width: 1280, height: 720, quality: '0' });
  tab.setDefaultTimeout(12000);
  assert.equal(await tab.inputValue('#shopFrameLimit'), '60');
  await start(tab, { mode: 'roam', wait: 500 });
  await tab.waitForFunction(() => game.player.view && game.room.wallNow() - game.player.lastPos <= 650);
  const initial = await tab.evaluate(async () => {
    const { room, player, scene } = game;
    room.advance(room.legacy.nextStorySim - room.simSec);
    await new Promise(requestAnimationFrame);
    const e = room.legacy.story;
    return {
      range: Math.hypot(e.x - player.x, e.z - player.z), walking: e.walking,
      visible: scene.getObjectByName('story-guest').visible, food: player.derived.food,
    };
  });
  assert.ok(initial.walking && initial.range > 155 && !initial.visible);
  const clue = await tab.evaluate(async () => {
    const { room, player, state } = game;
    const { routePointByDist } = await import('/shared/mountain.js');
    const { heightAt } = await import('/shared/height.js');
    const { STORY_NODE_BY_ID, nearNarrativeNode } = await import('/shared/sites.js');
    const shell = STORY_NODE_BY_ID['lamp-shell'];
    // Spawn visibility was checked above. Anchor the moving hiker near the
    // clue so a change to the route or spawn algorithm cannot separate them.
    const e = room.legacy.story;
    const target = shell.s + 1;
    e.origin = target - (room.simSec - e.startSim) * e.velocity;
    Object.assign(e, routePointByDist(target));
    const { x, z } = routePointByDist(shell.s);
    const ry = Math.atan2(e.x - x, e.z - z), y = heightAt(x, z);
    Object.assign(player, { x, y, z, ry });
    game.accept(game.snapshot(player, room), { initial: true });
    state.pos.set(x, y, z);
    state.ry = state.yaw = ry;
    state.pitch = .11;
    room.advance(.5);
    return { nearby:nearNarrativeNode(player)?.id, title:shell.title,
      hikerRange:Math.hypot(e.x-x,e.z-z), clueRange:Math.hypot(shell.x-x,shell.z-z) };
  });
  assert.equal(clue.nearby, 'lamp-shell');
  assert.ok(clue.hikerRange < clue.clueRange && clue.clueRange < 14);
  const read = () => tab.evaluate(() => {
    const e = game.room.legacy.story;
    const root = game.scene.getObjectByName(e.done ? 'rescued-' + e.id : 'story-guest');
    return {
      standing: root.visible && root.children[0].rotation.x === 0,
      labels: root.children.filter(c => c.visible && c.isSprite).length,
      food: game.player.derived.food, npc: game.player.stats.npc, x: root.position.x, z: root.position.z,
    };
  });
  await tab.waitForSelector('#rescueBar[data-kind="legacyInteract"]');
  await tab.waitForSelector('#toasts .toast', { state: 'detached' });
  const waiting = await read();
  assert.ok(waiting.standing && waiting.labels === 1);
  if (process.env.NPC_SHOT) await tab.screenshot({ path: process.env.NPC_SHOT });
  await tab.keyboard.press('f');
  await tab.waitForFunction(() => game.room.legacy.story?.done);
  await tab.waitForSelector('#rescueBar[data-kind="investigate"]');
  assert.ok((await tab.innerText('#rescueBar')).includes(clue.title));
  const thanks = await read();
  assert.ok(thanks.standing && thanks.labels === 1 && thanks.food === initial.food - 1 && thanks.npc === 1);
  assert.ok(Math.hypot(thanks.x - waiting.x, thanks.z - waiting.z) < .1);
  await tab.waitForTimeout(5300);
  const away = await read();
  assert.ok(away.standing && !away.labels && Math.hypot(away.x - waiting.x, away.z - waiting.z) > 1);
  const beamState = () => tab.evaluate(() => {
    const beam = game.scene.getObjectByName('hiker-headlamp');
    const e = game.room.legacy.story;
    const actor = game.scene.getObjectByName(e.done ? 'rescued-' + e.id : 'story-guest');
    return { spot:beam.isSpotLight, power:beam.intensity, height:beam.position.y-actor.position.y,
      drop:beam.position.y-beam.target.position.y, range:beam.position.distanceTo(beam.target.position) };
  });
  assert.equal((await beamState()).power, 0);
  await viewAt(tab, 'plane', 0, {hour:2.73});
  await tab.evaluate(async () => {
    const {room, player, state} = game;
    const {routePointByDist} = await import('/shared/mountain.js');
    const {heightAt} = await import('/shared/height.js');
    // Pick the middle of a clear interval on both sides of the ridge.
    room.front.phaseOffset += room.front.clearSec/2;
    room.legacy.lastLightNight=null;
    room.legacy.story = null;
    room.legacy.nextStorySim = room.simSec;
    room.advance(.25);
    const e = room.legacy.story;
    const {x,z} = routePointByDist(e.s-.8);
    const y = heightAt(x,z), ry = Math.atan2(e.x-x,e.z-z)+.22;
    Object.assign(player,{x,y,z,ry});
    game.accept(game.snapshot(player,room),{initial:true});
    state.pos.set(x,y,z);
    state.ry = state.yaw = ry;
    state.pitch = .13;
  });
  await tab.waitForFunction(() => game.scene.getObjectByName('hiker-headlamp').intensity > 3);
  const beam = await beamState();
  const { height, scale } = await tab.evaluate(async () => {
    const { HIKER_HEIGHT, HUMAN_SCALE } = await import('/js/player.js');
    return { height:HIKER_HEIGHT, scale:HUMAN_SCALE };
  });
  assert.equal(scale, 2 / 8);
  assert.ok(beam.spot && beam.power < 5 && beam.height > .8 * height && beam.height < height);
  assert.ok(beam.drop > .25 && beam.range > 2 && beam.range < 4);
  await tab.waitForSelector('#rescueBar[data-kind="legacyInteract"]');
  await tab.keyboard.press('f');
  await tab.waitForFunction(() => game.room.legacy.story?.done && game.scene.getObjectByName('rescued-' + game.room.legacy.story.id));
  assert.ok((await beamState()).power > 0);
  await tab.evaluate(() => { game.room.simSec += game.room.front.dayLen / 6; });
  await tab.waitForFunction(() => game.scene.getObjectByName('hiker-headlamp').intensity === 0);
  console.log('PASS night beam, donation and daylight cutoff');
  await tab.close();

  const online = await open(browser, { quality: '0' });
  await start(online, { mode: 'roam', online: true, wait: 500 });
  await online.evaluate(() => {
    const send = game.net.send.bind(game.net);
    game.net.send = packet => {
      if (packet.t === 'pos') window.cameraReport = packet.view;
      return send(packet);
    };
  });
  await online.waitForFunction(() => window.cameraReport?.length === 7 && window.cameraReport.every(Number.isFinite));
  const bots = await online.evaluate(() => [...game.remotes.values()].filter(r => r.isBot).map(r => r.t.name));
  assert.deepEqual(bots, ['徒步者', '徒步者', '徒步者']);
  validate();
  console.log('PASS standing hiker, food donation near a clue, departure and online hikers');
} finally {
  await browser.close();
}
