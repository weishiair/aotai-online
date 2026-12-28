// Isolated visual and interaction checks in the fastest rendering preset.
import assert from 'node:assert/strict';
import {launch,open,start,viewAt,validate} from './browser.mjs';

const browser = await launch();
try {
  const counts = {};
  for (const mode of ['roam','trek','extreme']) {
    const tab = await open(browser, {quality:'0',width:390,height:844,mobile:true});
    tab.setDefaultTimeout(10000);
    await start(tab, {mode,wait:500});
    await tab.waitForFunction(mode => game.world.weather.mode === mode, mode);
    const setup = await tab.evaluate(() => {
      const flags = game.scene.getObjectByName('trail-markers').children[1];
      const colors = flags.instanceColor.array;
      let blue = 0;
      for (let i=0;i<flags.count;i++) if (colors[i*3+2]>colors[i*3]) blue++;
      return {count:flags.count,blue,nav:game.state.nav};
    });
    counts[mode] = setup.count;
    assert.equal(setup.nav,mode==='roam');
    assert.ok(setup.blue>=4 && setup.count>setup.blue);

    await viewAt(tab,'scree',20);
    await tab.waitForFunction(() => game.scene.getObjectByName('narrative-lamp-gap').visible);
    const figure = await tab.evaluate(() => {
      const model = game.scene.getObjectByName('resting-recline');
      return [model.parent.visible,model.parent.parent.visible];
    });
    assert.deepEqual(figure,[mode!=='roam',true]);

    await viewAt(tab,'array',19);
    await tab.waitForSelector('#rescueBar[data-kind="investigate"]');
    await tab.tap('#rescueBar');
    await tab.waitForSelector('#incidentNote:not([hidden])');
    await tab.waitForSelector('#rescueBar[data-kind="leaveMemorial"]');
    assert.match(await tab.innerText('#incidentNote'),/2017.*暴雪/);
    assert.ok(await tab.evaluate(() => {
      const note = document.getElementById('incidentNote').getBoundingClientRect();
      return ['rescueBar','quick','ctrls'].every(id => {
        const r = document.getElementById(id).getBoundingClientRect();
        return r.top>=note.bottom || r.bottom<=note.top || r.left>=note.right || r.right<=note.left;
      });
    }));
    await tab.tap('#journalBtn');
    await tab.tap('[data-journal-tab="narrative"]');
    assert.match(await tab.innerText('#archiveCount'), /已收录 1 \/ 17/);
    await tab.tap('#entry-record-array summary');
    const source = tab.locator('#entry-record-array a');
    await source.waitFor();
    assert.equal(await source.getAttribute('href'),'https://www.chinanews.com/sh/2017/05-17/8225844.shtml');
    assert.match(await tab.innerText('#entry-record-array'),/九重石海、雷公庙和跑马梁.*推测与失温有关/);
    await tab.tap('#journalClose');
    await tab.tap('#btnMapMobile');
    assert.equal(await tab.innerText('#mapArchiveCount'), '1 / 17');
    await tab.tap('#mapArchive');
    assert.equal(await tab.locator('#incidentArchive details').count(), 1);
    assert.equal(await tab.locator('#entry-record-array').isVisible(), true);
    await tab.close();
  }
  assert.ok(counts.roam>counts.trek*2 && counts.trek>counts.extreme);
  validate();
  console.log('PASS route flags, figure visibility, memorial and journal',counts);
} finally {
  await browser.close();
}
