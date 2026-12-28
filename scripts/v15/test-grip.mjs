// 使用 scripts/room-test.mjs 启动，脚本参数为本地端口。只用隔离浏览器，不写玩家存档。
import assert from 'node:assert/strict';
import { launch, open, start, validate } from '../v14/browser.mjs';

const browser = await launch();
try {
  const page = await open(browser);
  const result = await page.evaluate(async () => {
    const THREE = await import('/vendor/three.module.js');
    const { preloadFpViewmodel } = await import('/js/fp-assets.js');
    const { createOutdoorFpRig } = await import('/js/fp-rig.js');
    const { preloadHikerModel } = await import('/js/outfit.js');
    const { createHiker, triggerHikerItemAction, animateHiker } = await import('/js/player.js');
    await Promise.all([preloadFpViewmodel(), preloadHikerModel()]);
    const camera = new THREE.PerspectiveCamera(52,1.6,.04,9000);
    const rig = createOutdoorFpRig(camera);
    const assertNear = (a,b) => {
      if (!a || !b) throw Error('缺少握持节点');
      for (const point of [[0,0,0],[0,.04,0],[.02,0,0]]) {
        const p = new THREE.Vector3(...point);
        if (a.localToWorld(p.clone()).distanceTo(b.localToWorld(p)) > 1e-6) {
          throw Error(a.name + ' / ' + b.name + ' 握点或局部坐标轴分离');
        }
      }
    };
    for (const aspect of [1.6,390/844]) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      for (let i=0; i<120; i++) {
        rig.update(1/60, {active:true, speed:i/14, hasPoles:true, shiver:.8,
          yawDelta:.04, steady:i<30, jacketColor:i<60?'#ff7722':'#228899'});
        for (const side of ['L','R']) {
          const grip = rig.root.getObjectByName('Grip_'+side);
          assertNear(grip.getObjectByName('FP_Grip'),grip.getObjectByName('FP_Pole'));
          const center = grip.getWorldPosition(new THREE.Vector3()).project(camera);
          if (Math.abs(center.x)>1 || Math.abs(center.y)>1) throw Error('握把移出画面');
        }
      }
    }
    const hiker = createHiker('#eb6145','test');
    hiker.flatGround = true;
    const gaps = {};
    for (const [kind,name,length] of [['drink','FP_Prop_Bottle',.134],['eat','FP_Prop_Food',.117]]) {
      const ctx = {active:true,hasPoles:true};
      rig.triggerAction(kind);
      triggerHikerItemAction(hiker,kind);
      let nearest = Infinity;
      for (let frame=0; frame<130; frame++) {
        rig.update(1/60,ctx);
        animateHiker(hiker,1/60,1.3);
        const hand = rig.root.getObjectByName('FP_SupplyHand');
        if (frame===32) {
          if (!hand.visible || !hand.getObjectByName(name).visible) throw Error('道具未举起');
          assertNear(hand.getObjectByName('FP_Grip'),hand.getObjectByName(name));
        }
        const right = hiker.arms[1], item = hiker.itemPropRig?.root;
        if (item?.visible && frame>32 && frame<78) {
          if (right.stick.visible) throw Error('持物时仍在持杖');
          assertNear(right.wrist,item);
          const mouth = hiker.headGroup.localToWorld(new THREE.Vector3(0,.038,.185));
          const tip = item.getObjectByName(name).localToWorld(new THREE.Vector3(0,length,0));
          nearest = Math.min(nearest,tip.distanceTo(mouth)/hiker.body.scale.y);
        }
      }
      gaps[kind] = nearest;
      if (!hiker.arms[1].stick.visible || hiker.itemPropRig.root.visible ||
          !rig.root.getObjectByName('fpOutdoorArmR').visible) throw Error('动作结束后未恢复');
    }
    // 用真实场景和相机检查每一帧，省略像素绘制以便覆盖缩放、转头和动作中断。
    const { createTentInterior } = await import('/js/tent-interior.js');
    let scene, view;
    const viewport = { left:0, top:0, width:1280, height:800 };
    const tent = createTentInterior({
      domElement: { getBoundingClientRect: () => viewport },
      getSize: v => v.set(viewport.width, viewport.height),
      clearDepth() {},
      render(s,c) { scene = s; view = c; s.updateMatrixWorld(true); },
    });
    await tent.preload();
    const run = { tent:{tentId:'tent'}, derived:{stove:true, fuelUnits:6} };
    const frame = () => tent.render(1/60,run,{nightMix:.1});
    frame();
    const node = name => scene.getObjectByName(name);
    const pos = mesh => mesh.getWorldPosition(new THREE.Vector3());
    const pot = node('Prop_Pot'), burner = node('Interact_Stove');
    const center = pos(pot);
    if (Math.abs(center.x)>.05 || center.y>.03 || Math.abs(center.z)>.60 ||
        pos(burner).z > -1.1 || !node('Pot_Trivet')) throw Error('锅或炉头摆放错误');
    const lid = center.clone().add(new THREE.Vector3(0,.12,0));
    const hit = lid.clone().project(view);
    if (tent.pick((1+hit.x)*viewport.width/2,(1-hit.y)*viewport.height/2)?.key !== 'stove') {
      throw Error('点击锅盖无法操作炉具');
    }
    run.task = {kind:'cook'};
    frame();
    const steam = node('Pot_Steam');
    if (steam.material.opacity<=0 || pos(steam).distanceTo(lid)>.002) throw Error('蒸汽偏离锅盖');
    run.task = null;
    run.derived.stove = false;
    frame();
    if (burner.visible || steam.material.opacity>0) throw Error('无炉具时仍有锅或蒸汽');
    run.stoves = [{fuel:3}];
    frame();
    if (!burner.visible) throw Error('未显示共享炉具');

    const pose = node('FP_MapPose'), flat = node('Topo_Map'), paper = node('FP_Prop_Map');
    const hands = [node('MapHand_L'),node('MapHand_R')];
    for (const [width,height] of [[1280,800],[390,844],[844,390]]) {
      Object.assign(viewport,{width,height});
      tent.resetView();
      tent.playAction('map');
      for (let i=0;i<120;i++) {
        if (i===35) tent.rotate(42,110);
        if (i===45) tent.zoom(-1);
        frame();
        if (flat.visible === pose.visible || (i===42 && !pose.visible)) throw Error('手中和地面地图切换错误');
        if (!pose.visible) continue;
        for (const [index,hand] of hands.entries()) {
          const edge = paper.localToWorld(new THREE.Vector3(index ? .15 : -.15,-.038,0));
          if (pos(hand).distanceTo(edge)>1e-6) throw Error('持图手脱离纸边');
          const projected = edge.project(view);
          if (i===50 && (Math.abs(projected.x)>.93 || Math.abs(projected.y)>.93)) {
            throw Error('持图点超出屏幕');
          }
        }
      }
      if (pose.visible || !flat.visible) throw Error('未放回地图');
      tent.playAction('map');
      for (let i=0;i<40;i++) frame();
      tent.playAction('drink');
      frame();
      if (pose.visible || !flat.visible) throw Error('打断持图动作后场景未复原');
    }
    return gaps;
  });
  for (const gap of Object.values(result)) assert.ok(gap<.002, JSON.stringify(result));
  await page.close();
  // 从游戏中实际点击地面地图，防止透明控件拦截触控或把同一次点击传给菜单。
  for (const mobile of [false,true]) {
    const tab = await open(browser, mobile ? {width:390,height:844,mobile} : {});
    tab.on('dialog',dialog => dialog.accept());
    await start(tab,{preset:'balanced',wait:500});
    await tab.keyboard.press('c');
    await tab.click('#campBuildBtn');
    await tab.waitForSelector('#tentInteriorBar');
    await tab.waitForTimeout(1400);
    const press = (x,y) => mobile ? tab.touchscreen.tap(x,y) : tab.mouse.click(x,y);
    await press(...(mobile ? [224,668] : [799,713]));
    await tab.waitForTimeout(450);
    const title = tab.locator('#tentPropMenuTitle');
    assert.ok(await title.isVisible(), '点地图没有打开菜单');
    assert.equal(await title.textContent(), '地图与手记');
    await tab.click('#tentPropMenuClose');
    await tab.waitForTimeout(1600);
    await press(...(mobile ? [232,535] : [758,568]));
    assert.ok(await title.isVisible(), '点锅没有打开菜单');
    assert.equal(await title.textContent(), '钛锅与炉具');
    await tab.close();
  }
  validate();
  console.log('PASS first-person grip, third-person mouth contact, map, pot and recovery',result);
} finally {
  await browser.close();
}
