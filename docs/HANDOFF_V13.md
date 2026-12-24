# 鳌太线 v1.3 开发交接说明（未完成验收，非发布版）

> 生成时间：2026-12-23（Asia/Shanghai）。本文件是开发中断时的**如实交接**，不是验收通过证明，也不是独立审核结论。当前工作区没有 Git 元数据；所有改动直接落在工作区。

## 1. 一句话结论

v1.3 的**核心规则引擎、采购/库存、六项需求、帐篷/休整/救援/终局、离线存档、协议 v2 联机、地图/合作/危险/叙事/声音/纪念卡**已大量实现，并在真实 Chrome 中跑通“离线采购 → 出生 → HUD → 地图 → 营地选址预览”，联机协议测试 **217/217 通过**。但**仍有关键平衡与规则缺陷、纯规则测试失败、界面全流程与性能未系统验收、未打包、无完整 `acceptance-v13.md`**。请勿把当前工作区当作 v1.3.0 发布版。

## 2. 运行方式（本机）

本环境 `node` 不在 PATH；已可用 Node 24 位于：

```sh
NODE=/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node
# 或已复制的 /tmp/aotai-v13-node
$NODE --version   # v24.24.0
```

启动游戏：

```sh
$NODE server/server.js
# 打开终端打印的 http://localhost:8787（占用则顺延）
```

真实浏览器测试需要独立 Playwright：

```sh
PLAYWRIGHT_PATH=/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs
export PLAYWRIGHT_PATH
BOTS=0 $NODE scripts/room-test.mjs 19530 scripts/v13/smoke-browser.mjs
```

当前工作区是开发版，package 版本已标为 `1.3.0-dev.1`，服务端横幅显示 `v1.3.0-dev（开发交接版，非发布版）`。

## 3. M0–M7 完成度（开发方自评，非独立验收）

| 里程碑 | 状态 | 说明 |
|---|---|---|
| M0 基线 | **完成** | 独立快照 `../aotai-online-v13-baseline-20261223-174410`（196 个文件，26MB，排除缓存/依赖/旧压缩包）；校验清单 `docs/tests/v13/m0/baseline-sha256.txt`。旧版纯规则/浏览器/联机/回执基测日志均在 `docs/tests/v13/m0/`。 |
| M1 局状态/采购/背包/负重/协议 | **基本完成并实测** | `catalog.js` 17 件商品/6 预设/预算/四档负重；`inventory.js` 唯一实例 uid、半份水、燃气格、耐久、转移/放置/拾取；`room.js` 协议 2、`submitPurchase` 原子校验、请求幂等、反瞬移令牌桶；`net.js` 恢复令牌/旧协议停止重连；`server.js` 协议 2 房间、令牌恢复、单活连接。联机 217 项通过。 |
| M2 六项需求/湿冷/伤势/高反/补给 | **基本完成，平衡待收尾** | `needs.js` 健康/体力/饱腹/水分/精力/体温 + 湿冷 + 扭伤/骨折/冻伤/高反；按模拟时长积分；短歇上限 45、睡眠恢复；干吃/饮水/热食/水源/营地应急干粮/融雪；HUD 六条、状态提示、设备微型摘要。单变量温差对照已跑。 |
| M3 帐篷/休整/救援/终局/存档 | **主体完成，部分动作边界有缺陷** | `camp.js` 预览/提交同一 `evaluateCamp`，正规营地/背风/林地/暴露山脊/陡坡/水面/碎石/占位判断；搭帐 6s/协助 3s、移动取消、耐久 100、强风损耗与高山减半；`room.js` 睡眠/煮食/融雪/烘干/治疗/维修/拔营/入帐/离帐；倒地 90/60s、漫游 8s 送回、队友急救包施救、卫星撤离 30s、下撤/到达/失联/遇难、团队结局、观战只读、纪念点；`saves.js` 版本/校验和/主备档；离线 `fastForwardSleep`。**已知缺陷见第 6 节**。 |
| M4 地图/合作 | **实现，桌面/触屏多端全流程未验收** | `map-view.js` 约 2200 行：主线/白石支路/营地/水源/危险区/标点/纪念点/真人/队友/求救/离屏边缘箭头/同名错位/轨迹/缩放平移/双指/跟踪；`main.js` 地图打开清输入；合作含组队、搀扶、同帐邀请、共用炉具授权、绳索、背负、物资转交接受、地图标点。实际双浏览器走查未系统执行。 |
| M5 危险 | **实现，逐项实机对照待补** | `sites.js`/`hazards.js` 确定性危险计划：白毛风迷路、山脊横风、九重石海落石、暗冰、雷暴、雪坑、高反、水源枯竭、装备损坏；预警 ≥3 秒、命中保护、雪坑自救/绳索拉出、危险区地图/场景环；主入口有危险横幅、视觉效果与音效。纯规则测试与实机对照不完整。 |
| M6 叙事/声音/纪念痕迹/损耗 | **实现，实机证据待归档** | `sites.js` 三条独立虚构故事（7 节点）+8 处环境痕迹；`narrative-view.js` 原创低模场景、贴地、简化人物表现、距离 LOD、提示 sprite；`audio-v13.js` 程序化风声/脚步/心跳/篝火/帐布/灯蜂鸣/呼吸/遗物静默/远声（不模仿 SOS）；`card.js` v1.3 纪念卡；`room.js` 匿名真人纪念点（runId 去重、上限 24）、装备/灯/杖/鞋损耗；主入口已接入。未完成指定截图/时间序列与实机听感验收。 |
| M7 调优/回归/打包/报告 | **进行中，未完成** | 60 局矩阵脚本 `scripts/v13/replay-v13.mjs` 已存在，能跑（但尚未输出完整 60 行原始 JSON）；调参未收敛；未生成 `scripts/test-v13.mjs` 总入口；未跑全量回归/性能对比；未制作 v1.3 Windows/Linux 包；`docs/acceptance-v13.md` 仅状态说明。 |

## 4. 新增与主要修改文件

完整差异清单见 [docs/tests/v13/handoff-manifest.txt](tests/v13/handoff-manifest.txt)。注意：其中 `ai-visibility.js`、`encounters.js`、`test-encounters*.mjs`、`v122-*` 文档以及 `field.js/travellers.js/stories.js/hikers.js` 的部分改动来自**同一工作区的另一会话（v1.2.2 山路偶遇）**，在本次开发期间出现，我未回退它们。

### 新增（v1.3 核心）

- `public/shared/catalog.js`：唯一生产商品表、模式配置、预设、负重档位、`derive()`。
- `public/shared/inventory.js`：实例库存与原子操作。
- `public/shared/needs.js`：六项需求、湿冷、伤势、高反、预警、热量模型。
- `public/shared/camp.js`：选址评估、帐篷损耗、任务耗时。
- `public/shared/sites.js`：水源、营地应急物资、三条故事/8 痕迹、危险区与确定性计划。
- `public/shared/hazards.js`：危险效果、命中/预警、地图数据。
- `public/shared/weather.js`（追加 v13 函数）：`v13Front/sampleV13/v13Day/v13Forecast/manualV13`。
- `public/shared/saves.js`、`public/shared/util.js`：离线存档/校验/备份、纯数据克隆。
- `public/shared/locomotion.js`：浏览器/矩阵共用的移动步进入口（目前 `main.js` 仍直接调用 `movement.js` 的 `move`，`locomotion.js` 主要被回放器使用；接手时建议统一）。
- `public/shared/room.js`：**整体重写**为 v1.3 协议 2 权威房间（约 1700 行）。
- `public/js/hud-v13.js`：v1.3 HUD/需求/罗盘/小地图/手记/结算渲染。
- `public/js/shop.js`：行前采购 UI（约 52KB）。
- `public/js/map-view.js`：全屏地图（约 107KB）。
- `public/js/narrative-view.js`：叙事场景（约 50KB）。
- `public/js/audio-v13.js`：程序化空间音频（约 33KB）。
- `public/v13.css`、`public/index.html`：全新桌面/触屏界面（约 145KB CSS / 60KB HTML）。
- `scripts/v13/test-net.mjs`：协议 v2 自测（217 项）。
- `scripts/v13/test-rules.mjs`、`helpers.mjs`：**未完成的纯规则测试**（由子代理生成，仍失败，且失败时退出码处理有问题）。
- `scripts/v13/replay-v13.mjs`：矩阵/单局回放器（基于真实 `Room` + `movement.js` + `needs.js`）。
- `scripts/v13/smoke-browser.mjs`：最小真实 Chrome 冒烟。
- `docs/HANDOFF_V13.md`（本文件）、`docs/acceptance-v13.md`（仅状态占位）。

### 修改

- `public/js/main.js`：**整体重写**（约 2000 行）为 v1.3 主入口。保留 Three.js 山岳/光影/岩石碰撞/远端 MotionBuffer/试穿/旧 NPC `field.js` 场景。接入采购、离线/联机、本地预测、HUD、地图、营地、手记、救援、结算、纪念卡、叙事、音频。
- `public/js/net.js`：协议 2、令牌恢复、致命错误停止重连、旧连接隔离。
- `public/js/player.js`：拆出 `setTent`（帐内/帐外共用模型），保留 `setCamping`/`setDowned` 兼容。
- `public/js/card.js`：v1.3 纪念卡（含死因/决定/余量/救援摘要/隐名）。
- `public/shared/movement.js`：保留旧 v1.2 路径；`a.v13` 时走负重/装备/约束/绳索拦截新规则，避免旧体力双重扣减。
- `public/shared/weather.js`：保留旧函数并追加 v1.3 时钟。
- `server/server.js`：新增 `createRoomV13` 协议 2 房间/恢复/隔离；**旧 `createRoom` 死代码仍保留**（未调用，内部引用旧未定义符号，建议删除清理）。`createRoomV13` 与 `getRoom` 接入。
- `README.md`：顶部加 v1.3 交接提示（下方仍是 v1.2.x 历史说明，很多已不适用）。
- `package.json`：版本 `1.3.0-dev.1`；旧 `npm test` 仍指旧脚本，未迁移。

### 保留未改

- `public/shared/mountain.js`、`route-data.js`、`progress.js`、`height.js`、地形二进制/纹理/Three.js 均未改；14 航点与分岔/两峰/拔仙台/大爷海顺序保持。
- 旧 `public/shared/supplies.js`、`survival.js`、旧 `public/js/ui.js` 仍在（新入口不使用旧 `ui.js`）；旧 v1.2.x 纯规则脚本因此可能仍可跑，但与新 `room.js` 不兼容的旧脚本会失败。
- 旧压缩包（v1.0/v1.1/v1.2/v1.2.1）均未改动；**没有生成任何 v1.3 包**。

## 5. 已验证并留存的证据

### 5.1 M0 基线（在隔离快照/当前工作区）

`docs/tests/v13/m0/`：
- `baseline-sha256.txt`（196 文件 SHA-256）、`baseline-snapshot-path.txt`
- `baseline-pure.txt`：旧 `sanity/check-route/test-gameplay/test-falls/scenarios/matrix` 通过；旧矩阵 A 133/144、B/C 144/144 到湖。
- `baseline-browser.txt`：旧桌面/手机/试穿/救援/结算/重跑 + falls-browser 通过。
- `baseline-room.txt`：旧 `test-client`、`test-online` 通过；`test-receipts` 当时因未设 `PLAYWRIGHT_PATH` 失败，`baseline-receipts.txt` 设置后通过。
- 环境：Mac mini Apple M4 10 核 / 16GB / macOS 27.2.1 / Chrome 159.0.8154.113 / Node v24.24.0 / Playwright 来自 ChatGPT.app 资源。

### 5.2 v1.3 联机协议测试：217 通过 / 0 失败 / 0 跳过

- 脚本：`scripts/v13/test-net.mjs`（独立拉起私有端口服务，BOTS=0，不接触用户房间）。
- 最终日志：`docs/tests/v13/net-final-precheck.txt`（`通过 217，失败 0，跳过 0`，`exit=0`）。
- 覆盖：旧 protocol 1 拒绝并关闭；错图/未知模式；init 协议 2/隐私白名单（brief 无库存/回执/凭据）；三模式隔离与聊天隔离；采购六预设/超预算/超重/同槽/非法数量/幂等重发/旧局；pos 正常同步/瞬移/越界/伪造高度/高频小步限速；断线保留 180s/令牌恢复/旧连接 superseded/旧回执重放/重开旧 runId；组队/赠礼/装备邀请接受/负重守恒；并发救援唯一胜者只扣一份急救包；救援与卫星撤离竞争；撤离 30s 自动 evacuated；下撤/放弃/遇难纪念点匿名去重；错误/跨模式 token；服务重启旧 token 失效。
- 说明：这是开发方自测，不代替独立审核；当前 `room.js` 后续仅做了极少量矩阵相关改动（没有改网络字段），但**交接前未再次重跑 217 项**，接手后建议重跑。

### 5.3 真实 Chrome 离线冒烟：0 页面错误

- 日志：`docs/tests/v13/smoke-final.txt`。
- 流程：加载采购页 → 选 `trek` + 默认均衡预设 → 点离线独行 → HUD 出现 → 需求面板健康 100/体温 37.0° → 携行 13.85 kg 标准 → 按 M 打开全屏地图并截图 → Esc 关闭 → 按 C 打开营地预览显示“可搭 · 林间空地” → 0 个 pageerror/console error。
- 截图：`docs/screens/v13/smoke-trek-start.png`、`smoke-map.png`、`smoke-camp-preview.png`（仅冒烟证据，不是全部要求的截图集）。

### 5.4 纯规则测试（**未完成、不通过，仅作接手线索**）

- 脚本 `scripts/v13/test-rules.mjs`（子代理产物）未完成收尾；交接时运行日志 `docs/tests/v13/rules-handoff.txt` 显示多条 ✗，且脚本退出码处理有误（有失败仍 exit=0），**不能算测试入口**。接手后先修 runner/断言，再区分真实规则 bug 与测试 helper 误用。
- 其中看起来是真实缺陷或需要优先复核的项：
  1. `A06-03`：搭建中（尚未 deployed）的帐篷可被转交，导致原搭建者最终无帐篷；应在 `transfer` 拒绝 `p.task?.kind==='build'` 且 uid 为搭建帐篷。
  2. `B08-02`：融雪只剩 1 半份容量时，`completeTask('melt')` 先加入 1 半份水再因不足 2 半份抛错，未回滚已加的水且未扣气 → 白得半份水。必须先检查容量/先扣气或回滚已加水。
  3. `D06-03`：`parseSave` 未拒绝“悬空帐篷引用”（`tentUid` 不在库存 uid 集合）；应补引用完整性校验。
  4. `D05-04` / `D05-07`：读档后任务字段/请求序号可能未按测试预期恢复；需逐项复现确认是规则 bug 还是测试假设差异。
  5. 其他 `Cannot read properties of undefined (reading 'cart'/'qty'/'used')` 等多数是未完成测试脚本 helper 的调用错误；`B01-03` 因消耗被 clamp 到 0/100 无法比较 1.4 倍、`R-06` 团队状态名称与计划口径有歧义，需重写断言。
- 最近一次纯规则运行中 `D05-01/02/03/05/06`、`D06-01/02/04/05/06` 等通过，说明存档/备份/离线暂停/恢复基本可用。

### 5.5 60 局矩阵校准（尚未最终落盘为原始行）

`scripts/v13/replay-v13.mjs` 使用真实 `Room`、`movement.move`、`needs.stepNeeds`、`camp.evaluateCamp`、`hazards`、水源/营地物资规则；AI 只读当前状态/预报，不瞬移、不补满。最近一次**完整跑完并观测到的**结果（随后又改了野外抢修/收帐条件，但最后一次运行被中途停止，未收集完整 60 行，故以下仅作接手参考，不是最终结论）：

- 漫游 `roam` managed：6/6 lake，4.1–11.4 分钟（部分超过 5–10 分钟目标；之后拟把 roam pace 调 20 并关闭漫游稳步）。
- 沉浸 `light` managed：3 lake（约 57–61 分钟）、3 evacuated（约 72 分钟）；尚未达“更稳”，需继续。
- 沉浸 `balanced` managed：6/6 lake，约 59–83 分钟，3.3–4.6 昼夜；目标“≥5/6 到达、中位 60–72 分钟”接近但中位/上限略偏长。
- 沉浸 `heavy` managed：6/6 lake，约 65–134 分钟（有一局 7.46 天异常偏长，需查回放循环/策略）。
- 极境 `extreme` managed：**0/6 lake**，全部失温倒下（约 52–86 分钟）；**未达到“至少 2/6 到达”目标**。最后调试显示极境死因：帐篷耐久归零/提前收帐后暴露、维修条件过严；已修野外抢修与收帐条件，但尚未完成复测，不保证已解决。
- 忽略需求 `ignore`：trek 各 6/6 均 died（约 36–41 分钟，健康耗尽/失温）；extreme 6/6 died（约 14–29 分钟）。说明“不吃不喝硬走”有明确代价，但极境管理策略仍不够可行。

注意：`replay-v13.mjs` 目前不写 JSON 文件；接手后应先固定 60 局列表（3 种子 263/811/1907 × 清晨 6.33/傍晚 17.5 × [roam 一键配装、trek light/balanced/heavy、extreme 入门] × [managed, ignore]，其中 roam ignore 按计划口径确认是否计入 60），输出原始行、统计到达率/中位时长/失败原因，再继续调参。

## 6. 当前真实缺陷与风险（优先处理）

### 规则/服务端
1. 搭建中帐篷可被转交（A06-03）；转交/放置/拾取与任务锁的边界需补规则测试。
2. 融雪半份容量泄漏水（B08-02）。
3. `parseSave` 缺少悬空帐篷引用校验（D06-03）；读档后任务剩余/请求序号需复核（D05-04/07）。
4. `server/server.js` 仍保留未调用的旧 `createRoom`（约 200 行），建议删除，避免误用旧 `modes/front` 未定义引用。
5. `scripts/v13/test-rules.mjs` 失败仍 exit=0，不能接入 CI；`npm test` 仍指旧 v1.2 脚本，旧脚本多数与新 `Room` 不兼容。
6. 协议测试在最终几处矩阵改动前通过；交接后重跑确认。
7. 离线 `Room.pos` 与 `tick` 使用墙钟驱动；`main.js` 离线每帧 `solo.tick(Date.now())` 又单独 `solo.pos`，需要真实浏览器长时间走查确认不会重复步进/漂移。

### 客户端/UX
1. 只实测了离线打开、HUD 基础、地图打开、营地预览；**未系统实测**：在线双浏览器采购/组队/赠礼/同帐/救援/撤离/结算、移动/滑行/滑坠动画、实际搭帐/睡眠/煮食/融雪/烘干/治疗/维修 UI、水源补水/营地领粮 UI、手记全部按钮、读档继续/坏档回退 UI、观战跟随、纪念卡导出、试穿与画质切换、极境导航默认关闭、手机竖/横屏、弱网断线重连。
2. `main.js` 很大（约 2000 行），存在潜在未覆盖分支：`action()` 准备期/重连、`handleResetToShop`、`freshResetUi`、地图 `onMark`、帐篷 `tentTarget` 选择、`ui.renderJournal` 动态委托等；需要真实交互逐项走查。
3. 漫游/极境平衡未达标（见 5.5）；`roam` 仍会被 `wantSteady` 减速（回放器策略），且节奏与目标 5–10 分钟需校准。
4. 营地选址硬性规则已放宽以便合法搭帐，但与计划“暴露山脊二次确认 / 陡坡、悬崖、碎石、水面禁止”的边界需再用真实坐标复核；`evaluateCamp` 中 `effGrade`/营地缓坡豁免的最终口径需写进验收报告。
5. 体温模型刚按“分钟”重标定，需跑完整 B01/B06/B07 单变量对照并写报告；目前只有几个手算样本。
6. `audio-v13.js` 虽由子代理在独立测试页冒烟，但本 `main.js` 内尚未做真实听感/静音/节点稳定性验证。
7. `narrative-view.js` 与旧 `field.js`（v1.2 NPC）同时存在，F 交互优先级：真人倒地 > 雪坑绳索 > 叙事 > 水源 > 旧 NPC > 拾回；需双人并发验证“真人求救不被遗物抢走”。
8. 没有完成 `docs/screens/v13/` 要求的桌面/触屏采购、状态、地图分离/重叠、同帐、夜营、危险前后、遗物远近、救援、结算截图；只有 3 张冒烟截图。

### 交付
- **没有生成 v1.3 Windows x64 / Linux 发布包，没有生成源码 zip 与 SHA-256 清单。**
- **没有完成 `docs/acceptance-v13.md` 验收报告**（现有占位文件仅声明未完成）。
- 旧 v1.2.2（外部会话加入的山路偶遇）与新 v1.3 共存，需决定保留并回归旧偶遇功能（`field.js`/`travellers.js`/`encounters.js`/`ai-visibility.js`）或明确取舍；不要覆盖旧压缩包。
- 原始 `README.md` 下半部分仍是 v1.2.x 历史说明，只有顶部交接警示。

## 7. 接手建议顺序（按投入产出）

1. **先固化可运行基线**：`node --check` 全部文件 → 重跑 `scripts/v13/test-net.mjs` → 重跑 `scripts/v13/smoke-browser.mjs`；用真实 Chrome 手动/脚本走一次离线完整循环（采购→移动→搭帐→睡眠→煮食→拆帐→水源→存档刷新继续→终局/纪念卡）。
2. **修纯规则真实缺陷**：A06-03 搭建中帐篷转交、B08-02 融雪回滚/容量、D06-03 悬空引用、D05-04/07 读档任务/序号；把 `test-rules.mjs` 改成失败非零退出，修 helper 误用，补 `scripts/test-v13.mjs` 总入口（`rules|room|browser|matrix|all`，缺 Playwright 标未测）。
3. **收尾平衡**：先修 `replay-v13.mjs` 的漫游稳定与极境策略/参数；目标漫游 6/6 5–10 分钟、trek balanced ≥5/6 且中位 60–72 分钟、extreme ≥2/6；输出 60 行 JSON + 统计 + 原始日志；保留所有失败行。别靠提前死亡压低均值。
4. **真实浏览器/联机/触屏验收**：两个独立 Chrome 上下文甲乙+第三并发，至少一触屏；走采购、组队、同帐、赠礼、救援、撤离、断线重连、旧协议拒绝、存档刷新；补截图和时间序列。
5. **危险/叙事/声音/性能**：逐项跑 M5 对照；截图三条故事节点远/近/简化；录音或至少 `NarrativeAudio.debug` 状态验证；同机位 180 帧性能对比（基线 v1.2.1 快照可作对照）、10 次切图/重开/观战/画质内存检查。
6. **打包与文档**：更新 README（按键/模式时长/存档/协议 2/已知限制），做 v1.3 源码 zip、Windows x64 便携包（复用旧包 runtime/node.exe 但不要覆盖旧包）、Linux 服务端 tar.gz，解压校验启动；写 `docs/acceptance-v13.md`（按 `docs/v13-review.md` A01–F08 逐项“通过/失败/未测/偏差”，只填实测证据）；清理调试日志/测试产物与死代码。

## 8. 关键参考

- 计划：`PLAN_V13.md`；审核清单：`docs/v13-review.md`；设计样例：`docs/v13-loadouts.json`。
- 基线快照：`docs/tests/v13/m0/baseline-snapshot-path.txt`；差异清单：`docs/tests/v13/handoff-manifest.txt`。
- 联机证据：`docs/tests/v13/net-final-precheck.txt`；冒烟：`docs/tests/v13/smoke-final.txt`；规则失败线索：`docs/tests/v13/rules-handoff.txt`。
- 测试 Node：`/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node`；Playwright：`/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs`。

## 9. 给接手者的最后提醒

- 本工作区无 Git，改动不可靠 `git diff` 查看；以 `docs/tests/v13/handoff-manifest.txt` 和独立基线快照对照。
- 不要把 `scripts/v13/test-rules.mjs` 当前的 exit=0 当成通过；查看日志中的 ✗。
- 不要动旧压缩包；不要覆盖 v1.2.2 外部会话新增文件，除非先回归确认。
- 所有计划数值仅用于虚拟游戏，不能用于真实穿越/救援/导航/医疗。
