# 新地形全线补给与徒步者调整方案

基线为合并后的 `fe8e339`。在工作流指定分支开发并只做本地提交。保留现有地形二进制、素材、地图投影、每单位 8 游戏米、人物视觉 2 倍、虚构提示与高程署名。保留 7 个顺序里程碑和山脚值守站主动报平安，补给站仍可绕过。无需重烘地形或改动 `public/classic/`。

## 已查实的问题

在该提交的独立源码副本用 Node 24.24.0 检查。路线按 `mountain.js` 的 `ROUTE_KM` 为 68.511 游戏公里，34 个主地标，大爷海约 49.989、拔仙台约 50.523 公里。复测用现行数据，历史验收里程与时间仅供参考。

* 在种子 263 的沉浸局，用 `Room` 的两种 offline 配置，购入一瓶水、喝一次，分别把测试角色置于 2900 泉和营地正 x 方向的地表。经 `Room.action` 发送不同请求，距离 38 时加水 500 g、42 时加粮 200 g，各多 0.01 就拒绝且负重不变。这是定点规则检查，尚未覆盖网络传输。现有判定只算水平距离，允许分别隔 304、336 游戏米操作。调查水源和帐内雪源邻近判断另用 45，赠食小于 14。手记领粮用严格小于 42，与房间边界有差异。
* `sites.js` 以路线点加固定偏移放置 12 个水源。用 `progress.project(w)` 投影，取 `dist × ALT_SCALE`，以两点 `heightAt` 之差乘同一比例测相对高差，局部坡度取 `movement.gradient(heightAt,w.x,w.z).grade`。林间山泉距路线 50.3 游戏米、低 24.6 米、坡度 80.5%，西塬古井为 70.9 米、低 29.7 米、47.0%，石海雪窝为 72.3 米、低 19.4 米、52.7%。优先重选这三处及距路线 106.3 米的梁下背风泉。现有 `land-check.mjs` 检查偏离路线不超过 16 单位，无法证明能走过去。
* `trail-effects.js` 的水滴标记受导航开关控制，循环命中首处即退出。溪、井、桶、槽共用 spring 规则类型。`map-view.js` 将余量为零也视为枯竭。雪窝直接取水允许造新瓶，帐内融雪要求现有空位，且按暴风、高度或附近雪窝判定，未扣具体点余量。
* 玩家模式和预设来自 `catalog.js`，消耗由 `Room` 驱动 `needs.stepNeeds`。食水基准为每游戏日 65 和 90，精力还受负重、夜间、高反等影响。实际体力要连同速度、坡度和恢复逐步积分。旧 `supplies.js` 仍被背景行者及获助者引用，避免将其数值用于玩家测算。

### 基线抽查与复跑

在干净的 `fe8e339` 副本根目录执行以下命令。现有回放按种子 263、默认 06:20、主线、managed 各跑一局。表中为行程总模拟秒，包含停留。现有驾驶逻辑会切弯、远取，不能作为改后分段目标。

| 模式与配装 | 出发负重 kg | 总秒 | 实走 km | 终点水次 | 终点粮份 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 漫游 roam | 13.85 | 505 | 64.27 | 5 | 15 |
| 沉浸 light | 9.90 | 2939 | 64.13 | 3 | 6 |
| 沉浸 balanced | 13.85 | 2735 | 64.52 | 5 | 8 |
| 沉浸 heavy | 16.05 | 3992 | 64.43 | 10 | 8 |
| 极境 extreme | 13.35 | 4674 | 64.47 | 6 | 1 |

```sh
node --input-type=module <<'JS'
import {runEpisode, presetCart} from './scripts/v13/replay-v13.mjs'
import {createInventory, totalMass} from './public/shared/inventory.js'
for (const pack of ['roam','light','balanced','heavy','extreme']) {
  const mode = ['roam','extreme'].includes(pack) ? pack : 'trek'
  const r = runEpisode({mode,pack,seed:263})
  console.log(pack,totalMass(createInventory(presetCart(pack),1)),r.result,r.time,r.walkedKm,r.waterLeft,r.foodLeft)
}
JS
```

## 执行顺序

1. **先建立可对照的测算。** 在 `scripts/v13/replay-v13.mjs` 加可选逐步记录与定点接近策略，复用 `scripts/v14/input-step.mjs` 加载 `pass-v14.bin`，经 `stepLocomotion → Room.pos → Room.tick` 和正常动作行走。新增 `scripts/v14/resupply.mjs` 输出到独立目录。先冻结驱动并在旧规则副本采基线，再对同一驱动、配装、种子、时段和选路跑新规则。旧版远取结果单列。驱动直接读点位并步行靠近，减小最后几步的前视与步长，停稳等位置确认再操作，失败记录原因与绕行代价。同步修正矩阵和 `scripts/v14/walk.mjs` 的 38/30 与 33/29 捷径，禁止瞬移补给或跳过失败。
2. **量化路段和枯水。** 按 34 个地标切 33 段，纳入每个水粮点和两条岔路的分合点。用 `routePointByDist` 按至多 1 场景单位间隔采 `surfaceHeightAt`，记录路线里程、累计升降、行进方向坡度与绝对坡度 P95。支路以自身几何长度计，另记主线投影和实际走过距离。用有序里程越界记段，避免将可选点变成门槛。逐段记录移动秒、休息和操作秒、总秒、体力/精力/水分/饱腹的入段、最低、出段和补充量、质量变化与档位、食水气余量、取领行为、低值与归零时长、伤害及结局。失败停在实际段，后续标未到达。
3. **据数据布点和调曲线。** 五套配装复用矩阵种子 263、811、1907 和两档出发时间，保留 managed 与 ignore 对照。基线 811 的 2800 溪与放羊寺槽同局干涸，1907 的药王庙干涸。另枚举固定种子 1 至 1000，调用真实 `waterIsDry`，保留西段成对保护，统计各点枯率、连续缺水段、最长可取间隔及最差种子。按是否有炉气、空瓶、负重与已用量计算可用性，特别复测轻装无炉、金字塔至石海、湖后登顶及下山。先调 `sites.js` 的位置、替代点、容量与 `catalog.js` 的应急粮，再按分段低谷和剩余量调 `needs.js`，必要时联调 `movement.js`、`mobility.js`、`inventory.js`。分批重跑以区分因素。漫游方便补给，沉浸限量且需要计划，极境无应急粮并保留负重制约。用缺水损血、剩余量、休息负担及通关对照解释取舍，不强求所有种子必胜。将前后表、原始精简数据、命令、种子、规则版本和未测项写入新的项目验收记录。
4. **统一交互与存档。** 在共享模块定义水源、营地领取点的实际操作坐标、近距阈值、地表高差限制、状态与可取量。以角色身高 0.445 单位及模型边缘为参照，先试约 1 单位的近距操作，结合漫游速度、触控停步、联机延迟实测调整。远处只给方向与距离。按最近有效目标选择，统一边界，禁止隔坡领取。由 `room.js` 使用服务端已接受的位置、实际地表和个人账本校验，拒绝无效 ID、错误状态、重复领取和超重，失败不扣库存、气或次数。保留每次饮水 500 g、每份粮 200 g 和 25 kg 上限。建议雪窝也需现有瓶位，明确区分天气或高海拔积雪与有限雪窝，依赖定点的帐内融雪须在完成时复核并扣量。保持一格气换两次饮水的完整结算。
   - `main.js` 的 F、触控、手记 J、引导，`hud-v13.js`、`trek-guide.js`、`map-view.js`、`index.html`、README 同步类型、距离、余量、下一可用点与失败原因，清除硬编码 304/336。保持救援、报平安及近线索优先级。检查 `net.js` 和 `server/server.js` 的位置与请求顺序、断线重连和旧局消息。无需另写一套联机规则。
   - 保留水源 ID、营地索引和每人每局的 `waterUsed`、`claims`。改容量时定义旧档换算，已空不刷新、余量不负、不重复扣。包版本 1.4.1、规则 1.4.2、协议 4、地图 qinling-1.5.1。规则变更同步握手校验及 `saves.js` 兼容列表，1.4.2 存档使用 7 个门控，不能混入 1.4.0/1.4.1 的旧门控迁移集合。覆盖协议 3 离线旧档与当前档。
5. **建模与徒步者。** 为水源单列外观属性，在 `world.js` 或独立模块接入地表采样、分块加载及释放。泉池做石缘和浅水面，溪流沿坡分段并衔接 `settlements.js` 桥下溪谷，古井、东塬桶和放羊寺槽校平基底，雪窝表现积雪凹面。按状态降低水位、露出干床或留下采掘痕迹，区分自然枯竭与个人取尽。关导航仍看得到实体，水滴只作辅助。用 `world.collision.surface/resolve` 复核入口、岩石、建筑、桥面和湖岸，避免改动现有地形资源。
   - 分开检查 `server/hikers.js` 背景行者、`encounters.js` 与 `Room.updateLegacy/legacyInteract` 的行走和求助、`stories.js` 与 `travellers.js` 的获助离场。主线 `ROUTE_SAMPLES` 的 y 占位为 0，检查出生首帧和每步是否重采地表。核对 `main.js`、`field.js`、`ai-visibility.js` 的脚底贴地、速度、转向、遮挡出生、夜灯、停步及赠食距离。只在停下求助后近身赠一份，重复请求不多扣。视场景在难发现的补给点安排值守者，引导至水粮、余量和替代点，沿用个人领取逻辑，不占队员名额或抢占交互。

## 验收与交付

用 `git archive fe8e339` 与候选提交分别解到两个空临时目录，测算驱动在两边保持一致。用 Node 24 并确认子进程 PATH，设置 `PLAYWRIGHT_PATH` 为已安装 Playwright 的 `index.mjs`，使用 Chrome 和独立端口。保存、刷新、重连期间保持浏览器配置与地址一致。默认终端实际为 Node 26，已在本机找到可用的 Node 24 和 Playwright。

```sh
node -v
node scripts/test-v13.mjs rules room
node scripts/test-v13.mjs matrix
node scripts/test-v13.mjs browser
BOTS=0 MODE=trek RELOAD=1 node scripts/room-test.mjs 19625 scripts/v14/walk.mjs
BOTS=0 MODE=extreme ALT=1 node scripts/room-test.mjs 19626 scripts/v14/walk.mjs
BOTS=0 MODE=roam DUAL=1 node scripts/room-test.mjs 19627 scripts/v14/walk.mjs
```

* 扩展 `scripts/v13/test-rules.mjs`、`test-net.mjs` 和 `scripts/v14/compat.mjs`。断言原距离拒绝、新边界内外、高差、满瓶/半瓶、燃气不足、重量临界、枯竭与取尽、两人独立、重复请求幂等、刷新及断线不刷库存。校验 `matrix` 的失败原因、操作拒绝与路线，保留负面对照。
* 扩展 `land-check.mjs`、`collision.mjs`、`encounter.mjs` 及浏览器专项并接入 `scripts/test-v13.mjs`。四档画质双向检查通路。全点从路上走到触发区再返回，关闭导航，在普通第三人称留接近和操作截图，覆盖各造型、干涸、取尽、昼夜、桌面与窄屏触控。另开 BOTS=1 场景查背景行者。定点摆拍与正常时钟实走分开报告。长程实走终点需主动报平安。
* 对照每组汇总的 FAIL 和 UNTESTED，说明失败、重跑、未测范围和残余风险。只带回本次必要的测试证据，保留旧验收资料，排除本机日志和私有数据。核对差异后按工作流要求本地提交，不发布、不推送、不建 PR。
