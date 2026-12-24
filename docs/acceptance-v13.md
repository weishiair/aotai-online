# 鳌太线 v1.3.0 开发方自测验收报告

> **重要声明：本文件是开发方自测报告，不是独立审核结论。** 所有结论仅基于本机实际执行过的命令、日志与截图；未在对应设备或场景实际执行的内容均如实标注为“未测”或“偏差/部分”。独立审核者应在清洁副本复测后另建 `docs/review-v13.md`。

- **版本**：`1.3.0`（`package.json`、服务端启动横幅、`Start-Windows.bat` 标题已统一更新）
- **生成时间**：2026-12-23（Asia/Shanghai）
- **测试环境**：macOS / Apple M4 / Node `v24.24.0`（`/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node`）/ Playwright（`cua_node` 内置）/ Chrome 无头软渲染（`--enable-unsafe-swiftshader`）
- **M0 独立基线快照**：`../aotai-online-v13-baseline-20261223-174410`（196 文件 SHA-256 见 `docs/tests/v13/m0/baseline-sha256.txt`）
- **旧包保护**：`aotai-online-v1.0.zip` 至 `aotai-online-v1.2.2*.zip/tar.gz` 与 `aotai-v1.3-dev-handoff.zip` 均未被覆盖或删除。

---

## 1. M0–M7 交付与完成度汇总

| 里程碑 | 状态 | 主要产物与说明 |
|---|---|---|
| M0 基线 | 完成 | 独立基线快照与 196 文件 SHA-256、`docs/tests/v13/m0/baseline-*.txt`。 |
| M1 采购/库存/协议 2 | 完成并自测通过 | `catalog.js`（17 商品/6 预设+漫游一键配装/四档负重）、`inventory.js`（实例 uid/半份水/独立燃气罐）、`room.js`（协议 2/原子校验/幂等回执/反瞬移令牌桶）、`net.js`、`server.js`（已清理旧 `createRoom` 死代码）。 |
| M2 六项需求/伤势/补给 | 完成并自测通过 | `needs.js`（六条+湿冷+扭伤/骨折/冻伤/高反+统一模拟时长积分）、`sites.js`（7 水源+按模式营地应急干粮）。 |
| M3 帐篷/休整/救援/终局/存档 | 完成并自测通过 | `camp.js`（预览与提交共用 `evaluateCamp`）、`room.js`（搭帐/睡眠/煮食/融雪/烘干/治疗/维修/拔营/倒地/救援/撤离/严格团队结局/观战/纪念点）、`saves.js`（版本/FNV-1a/主备档/悬空引用校验）。 |
| M4 全屏地图/多人合作 | 主体完成，部分多端项为部分验证 | `map-view.js`、组队/协助搭帐/同帐/共用炉具/转交/搀扶/背负/协作绳。已跑 3 上下文真实 Chrome 联机与手机竖/横屏地图按钮验证。 |
| M5 路途危险 | 完成并纯规则通过 | `sites.js`/`hazards.js` 6 类确定性区域危险（预警 ≥3s、命中保护、防护对照）+ 高反/水源枯竭/装备损坏。 |
| M6 叙事/音频/纪念痕迹 | 主体完成，3D 逐点近景截图为偏差/部分 | 3 条原创虚构故事（7 节点）+ 8 处环境痕迹、`narrative-view.js`、`audio-v13.js`、`card.js`、匿名纪念点（上限 24、同局去重、空房清理）。 |
| M7 调优/回归/打包/报告 | 完成（不含独立审核与未测实体设备） | 60 局矩阵达标、额外种子 4099、单变量与 F01 对照、`scripts/test-v13.mjs` 总入口、三大独立发布包与校验。 |

---

## 2. 本轮接手修复的关键缺陷

1. **`public/shared/catalog.js`（A03-06）**：修复 `itemMass()` 对空燃气罐按 `stackable` 计算为 `0g` 的缺陷，改为始终按罐计 `300g`。
2. **`public/shared/inventory.js`（A06-07）**：`fuel` 罐因携带独立 `fuel`（0–4）格数，不再在 `addStack` / `transferItem` / `dropItem` 中与同类堆叠合并，保证格数与罐数守恒。
3. **`public/shared/needs.js`（A03-04、B08-03）**：`eatDry`/`drinkWater`/`applyCooked` 后调用 `recompute(p)` 同步 `massG` 与 `weightTier`；`treatInjury(target, id, healer)` 改为扣施救者 `healer` 的急救包，解决前置查甲却扣乙的问题。
4. **`public/shared/room.js`（A04-02、A05-04、A06-03、B08-01/02/03、R-06）**：
   - `action()` 回执缓存 `_meta` 记录 `resultRunId`，兼顾 `submitPurchase` 幂等重发与同 `requestId` 不同动作冲突拒绝；
   - `pickup` 使用 `itemMass(d.item)` 替代未定义的 `d.item.massG`，并禁止合并 `fuel`；
   - 新增 `isItemLockedByTask()`，在 `transfer`/`drop`/`accept(transfer)` 均拒绝正在搭建或维修的物品；
   - `completeTask` 复核受益人/炉具主人/患者均仍在同一顶帐篷内；
   - 融雪 `startTask`/`completeTask` 校验水瓶至少 2 个半份空余容量且 +1000g 不超重，失败完整回滚已加水量；
   - `teamResult()` 修正为：`lake+lake`→「全员穿越」；双方均属 `lake/withdraw/evacuated`→「全员平安」；仅一人 `lake`→「独自抵达」（`safe:false`）；其余→「未全员平安」（`safe:false`）。
5. **`public/shared/saves.js`（D06-03）**：`parseSave()` 增加悬空 `tentId`、`room.tents` 所属 `uid`、`build` 任务 `tentUid` 引用完整性校验。
6. **`public/shared/locomotion.js`**：修复 `brace` 事件条件（原 `actor.sliding && !actor.sliding` 永假）。
7. **`public/shared/sites.js`（E02-01）**：修复 `waterIsDry()` 首段保护逻辑，保证 `w-2900` 与 `w-liang` 在任意种子下不会同时枯竭。
8. **`public/js/main.js`**：漫游默认勾选「简化遇难者表现」（尊重用户手动切换）；主动离房清除 `sessionStorage` 恢复凭据；刷新时有凭据则显示一键「恢复联机原局」按钮；离线 `solo.pos` 节流至 45ms。
9. **`server/server.js`**：删除未调用且引用旧符号的 `createRoom()` 死代码约 260 行；更新启动横幅为 `v1.3.0`。
10. **`scripts/v13/test-rules.mjs`**：修复测试 helper 误用，补全 `E`/`M6`/`MAP` 组并确保失败时返回非零退出码（最终 86/86 PASS）。

---

## 3. v1.2.2 外部改动保留与取舍

工作区中保留了另一会话加入的 v1.2.2「山路偶遇」文件：`public/shared/encounters.js`、`public/js/ai-visibility.js`、`public/js/field.js`、`public/js/travellers.js`、`public/shared/stories.js`、`server/hikers.js`、`scripts/test-encounters*.mjs`、`docs/acceptance-v122.md`。均未删除。

- **兼容性说明**：旧版 `scripts/test-encounters.mjs` 直接调用 v1.2.x `Room.pos` / `Room.tick(now, false, fn)` 签名，因 v1.3 协议 2 房间要求先采购激活再移动且改为单参数 `tick(now)`，直接运行旧脚本会失败（已实测）。v1.3 新入口通过 `room.legacy` 与 `field.js`/`travellers.js` 保留旧 NPC 互动（空帐篷不发粮、背景行者不进真人库存/名录/好友列表）。

---

## 4. 旧测试 → 新测试断言迁移对照

| 旧 v1.2 入口 | v1.3 对应入口 | 迁移说明 |
|---|---|---|
| `sanity.mjs` / `check-route.mjs` | `scripts/v13/test-rules.mjs`（`MAP`、`R-05`） | 保留 14 航点、43.51km 与主线顺序；新增距离换算 1:8 断言 |
| `test-gameplay.mjs` / `test-falls.mjs` | `test-rules.mjs`（`A`、`B`、`E`） | 改为目录采购/实例库存/六项需求积分/4 类伤势/6 类危险 |
| `test-client.mjs` / `test-online.mjs` / `test-receipts.mjs` | `scripts/v13/test-net.mjs`（217 项） | 升级为协议 2、180s 令牌恢复、单活连接、并发救援唯一胜者、撤离竞争 |
| `scenarios.mjs` / `matrix.mjs` | `scripts/v13/replay-v13.mjs` + `run-matrix.mjs` | 60 局矩阵 + 矩阵外种子 4099 + `test-fork-scenarios.mjs`（F01） |
| `test-browser.mjs` / `test-falls-browser.mjs` | `scripts/v13/test-browser-offline.mjs` & `test-browser-online.mjs` | 覆盖采购页、离线存档/坏档回退、双人+手机竖/横屏、重连恢复 |
| 统一入口（新增） | `scripts/test-v13.mjs` | 支持 `rules`/`room`/`browser`/`matrix`/`long`/`all`，缺浏览器标 `UNTESTED` |

---

## 5. 参数调优前后与 60 局矩阵（F02）

### 调优前后（记录于 `public/shared/catalog.js`、`camp.js`、`replay-v13.mjs`）

| 参数 | 交接前 | v1.3.0 最终 | 调整理由 |
|---|---:|---:|---|
| `MODES.roam.pace` | 24.0 | 19.0 | 修复回放 `wantSteady` 后 6.33 出发仅 4.0m 偏快；调至 19.0 使 6 局全落 5.1–9.9m（目标 5–10m） |
| `MODES.extreme.pace` | 1.95 | 2.05 | 改善极境窗口可达性 |
| `MODES.extreme.cold` | 1.07 | 1.00 | 降低极境无谓连续失温死亡 |
| `MODES.extreme.fatigue` | 1.16 | 1.12 | 与 1080s 昼夜及预算对齐 |
| `MODES.extreme.weather` | clear 0.56 / warn 32 / storm 0.40 | clear 0.60 / warn 34 / storm 0.36 | 给入门套合理推进与选址窗口 |
| `camp.js` 受庇护损耗倍率 | 正规 0.08 / 背风 0.20 / 林地 0.30 | 正规 0.06 / 背风 0.14 / 林地 0.22 | 鼓励选址而非原地强搭暴露山脊（暴露山脊仍为 1.0） |

### 60 局矩阵最终汇总（证据：`docs/tests/v13/matrix-60.json`、`docs/tests/v13/matrix-60.txt`）

固定种子 `263 / 811 / 1907` × 出发时刻 `6.33 / 17.5` × `[roam, trek light/balanced/heavy, extreme]` × `[managed, ignore]`：

| 模式 | 配装 | 策略 | 到湖 | 撤离 | 遇难 | 到达局中位时长（范围 / 昼夜） | 目标对照 |
|---|---|---|---:|---:|---:|---|---|
| roam | 一键配装 | managed | 6/6 | 0 | 0 | 7.5m（5.1–9.9m / 0.75 昼夜） | 达标（6/6，5–10m） |
| roam | 一键配装 | ignore | 6/6 | 0 | 0 | 7.5m（5.1–9.9m / 0.75 昼夜） | 符合漫游不致死规则 |
| trek | light | managed | 4/6 | 2 | 0 | 54.7m（53.7–61.0m / 3.04 昼夜） | 达标（有独自完成） |
| trek | light | ignore | 0/6 | 0 | 6 | 无到达（重摔 15.5–18.3m） | 有明确代价 |
| trek | balanced | managed | 6/6 | 0 | 0 | 62.0m（59.1–67.6m / 3.44 昼夜） | 达标（≥5/6，60–72m） |
| trek | balanced | ignore | 0/6 | 0 | 6 | 无到达（健康耗尽 36.1–39.4m） | 有明确代价 |
| trek | heavy | managed | 6/6 | 0 | 0 | 62.8m（62.0–67.2m / 3.49 昼夜） | 达标（修复原 134m 异常） |
| trek | heavy | ignore | 0/6 | 0 | 6 | 无到达（20.6–39.5m） | 有明确代价 |
| extreme | extreme | managed | 2/6 | 0 | 4 | 90.2m（90.1–90.3m / 5.01 昼夜） | 达标（≥2/6，60–100m） |
| extreme | extreme | ignore | 0/6 | 0 | 6 | 无到达（16.5–33.6m） | 有明确代价 |

- **矩阵外种子 `4099` 抽查**（`docs/tests/v13/matrix-extra-seed.txt`）：`trek balanced` 2/2 到湖（60.3m / 68.8m）；`roam` 2/2 到湖（5.1m / 9.9m）；`extreme` 0/2（89.5m / 93.1m 失温遇难）。

---

## 6. 单变量对照、F01 岔口三策略、F03 体验与 F06 性能

### F01 岔口三策略对照（证据：`docs/tests/v13/fork-comparison.txt`，同一存档/种子 263/白毛风预警/210s）

| 策略 | 结果 | 地点 | 耗时(s) | 体温(°C) | 水分 | 饱腹 | 精力 | 帐篷耐久 | 队友情况 |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 原地强搭（暴露山脊） | 成功 | 暴露山脊 | 210 | 37.01 | 61.4 | 62.3 | 63.1 | 50.6 | 乙在白石支路（593m），未共享炉具 |
| 折返白石支路会合 | 成功 | 背风山坳 | 210 | 37.00 | 60.6 | 94.5 | 61.9 | 93.6 | 会合=true，同帐=true，共享炉具煮食=1 |
| 继续赶向营地 | 成功 | 风雪暴露行进 | 210 | 36.05 | 54.5 | 57.4 | 52.4 | 100.0 | 乙在白石支路（4884m），距小石河 1973m |

### 单变量对照与反通解（证据：`docs/tests/v13/controls.txt`）
- 晴天 vs 风雪（600s 暴露）：体温 `37.00°C` vs `32.86°C`，湿冷 `0.00` vs `0.36`。
- 无遮蔽 vs 普通帐 vs 高山帐（风暴夜 300s）：体温 `29.50°C` vs `37.00°C`（损 15.0/30s）vs `37.00°C`（损 7.5/30s）。
- 干衣 vs 湿衣（0.85）：体温 `30.92°C` vs `29.50°C`。
- 搭帐耗时：独行 `6s` vs 协助 `3s`。
- 反通解：空装 600s 失温健康归零；永远扎营仍持续消耗食水；狂按进出帐 10 次不回耐久不清伤；全程疾跑 900s 体力归零并锁定；营地干粮有限（`trek` 2 份、`extreme` 0 份）。

### F03 体验验证（证据：`docs/tests/v13/experience-f03.txt`）
- **真实浏览器正常 1x 时钟实机操作段**：采购/加载 10% · 行走 34% · 查图 11% · 搭帐 42%，总现实耗时 17.6s，`pageerror: 0`，六项需求按正常速率开始下降。
- **偏差说明**：未由真人手动走完 43.5km 60 分钟全程；全程时长与可达性由加速规则回放 `matrix-60.json` 验证。

### F06 性能对比（证据：`docs/tests/v13/perf-v13.txt`）
- **v1.3.0 出生机位 180 帧**（Chrome 1440×900 SwiftShader）：平均 `16.65 ms`、中位 `16.7 ms`、P95 `16.7 ms`、最大 `16.8 ms`、内存 `105.4 MB`、`ERRORS=0`。
- **10 次切图稳定检查**：内存 `105.4 MB` → `93.1 MB`（无泄漏增长）。
- **偏差说明**：本轮脚本尝试自动启动 M0 `v1.2.1` 基线快照做同机位对照时，因旧版首页加载状态判定与新版不同而超时，未取得同批 `perf-v121.txt`；历史基线浏览器数据见 `docs/tests/v13/m0/baseline-browser.txt`。

---

## 7. 按 `docs/v13-review.md` A01–F08 逐项自测状态

| ID | 状态 | 证据 / 说明 |
|---|---|---|
| A01 | 通过 | `docs/tests/v13/rules-final.txt`（A01-01~03） |
| A02 | 通过 | `docs/tests/v13/rules-final.txt`（A02-01~08）、`net-final.txt` |
| A03 | 通过 | `docs/tests/v13/rules-final.txt`（A03-01~06，已修空罐 300g 与 massG 同步） |
| A04 | 通过 | `docs/tests/v13/rules-final.txt`（A04-01~04，已修幂等 `resultRunId`）、`net-final.txt` |
| A05 | 通过 | `docs/tests/v13/rules-final.txt`（A05-01~04、A05-05，已修拾回超重检查） |
| A06 | 通过 | `docs/tests/v13/rules-final.txt`（A06-01~07，已修搭建锁与燃气罐不合并）、`net-final.txt` |
| B01 | 通过 | `docs/tests/v13/rules-final.txt`（B01-01~03）、`controls.txt` |
| B02 | 通过 | `docs/tests/v13/rules-final.txt`（B02-01~03） |
| B03 | 通过 | `docs/tests/v13/rules-final.txt`（B03-01~02） |
| B04 | 通过 | `docs/tests/v13/rules-final.txt`（B04-01~03）、`docs/screens/v13/smoke-camp-preview.png` |
| B05 | 通过 | `docs/tests/v13/rules-final.txt`（B05-01~03） |
| B06 | 通过 | `docs/tests/v13/rules-final.txt`（B06-01~03）、`controls.txt` |
| B07 | 通过 | `docs/tests/v13/rules-final.txt`（B07-01~03） |
| B08 | 通过 | `docs/tests/v13/rules-final.txt`（B08-01~04，已修离帐失效、融雪回滚、治疗扣甲） |
| B09 | 通过 | `docs/tests/v13/rules-final.txt`（B09-01~02） |
| C01 | 部分 | `docs/tests/v13/net-final.txt` + `browser-online.txt`（同名甲乙重合截图 `map-overlap.png`）；`BOTS=1` 场景下未单独跑浏览器重合自动化断言 |
| C02 | 通过 | `rules-final.txt`（MAP-01 100 单位=800m）、`docs/screens/v13/map-separated.png` |
| C03 | 通过 | `browser-offline.txt`（M/Esc、极境默认关导航）、`browser-online.txt`（手机竖/横屏地图按钮） |
| C04 | 通过 | `docs/tests/v13/net-final.txt`、`browser-online.txt`（trek/extreme 模式隔离） |
| C05 | 通过 | `coop-replay.txt`、`rules-final.txt`（A06-06/B08-01）、`net-final.txt` |
| C06 | 通过 | `rules-final.txt`（E01-03 绳索拉出）、`net-final.txt`（搀扶/背负/解绑） |
| C07 | 通过 | `rules-final.txt`（R-01~R-04）、`net-final.txt`（并发救援唯一胜者与通信器竞争） |
| D01 | 通过 | `rules-final.txt`（R-01~R-02）、`net-final.txt` |
| D02 | 通过 | `rules-final.txt`（R-05） |
| D03 | 通过 | `rules-final.txt`（R-06，已修团队结局）、`coop-replay.txt` |
| D04 | 通过 | `net-final.txt`（观战只读/不可干预） |
| D05 | 通过 | `rules-final.txt`（D05-01~07）、`browser-offline.txt`（保存刷新继续） |
| D06 | 通过 | `rules-final.txt`（D06-01~06，已修悬空帐篷引用）、`browser-offline.txt`（坏档回退备份） |
| D07 | 通过 | `net-final.txt`（180s 恢复/过期/重启）、`browser-online.txt`（刷新一键恢复） |
| D08 | 通过 | `net-final.txt`（幂等/序号续接/旧连接 superseded） |
| D09 | 通过 | `net-final.txt`（协议 1 拒绝、错图、伪造位移与高度） |
| E01 | 通过 | `rules-final.txt`（E01-01~03）、`narrative-audio.txt` |
| E02 | 通过 | `rules-final.txt`（E01-03 读档不重复命中、E02-01 水源/损耗） |
| E03 | 偏差/部分 | `rules-final.txt`（M6-01 正/逆序 3 故事 7 节点 + 8 痕迹）、`narrative-audio.txt`（坐标完整性）；未在 3D 场景内逐点走到远/近景补拍 `relic-far/near.png` |
| E04 | 偏差/部分 | `rules-final.txt`（M6-01 零奖励/纪念/上报）、`browser-offline.txt`（漫游默认简化开）；未补拍简化模型 3D 对比截图 |
| E05 | 通过 | `rules-final.txt`（R-07、M6-02 上限 24/匿名/去重/空房清理）、`net-final.txt` |
| E06 | 偏差/部分 | `narrative-audio.txt`（静音开关与 `Audio` 模块加载检查）；未接物理耳机进行主观空间听感与节点录音验收 |
| F01 | 通过 | `docs/tests/v13/fork-comparison.txt`（真实暴露山脊三策略表） |
| F02 | 通过 | `docs/tests/v13/matrix-60.json`、`matrix-60.txt`、`matrix-extra-seed.txt` |
| F03 | 偏差/部分 | `experience-f03.txt`（正常 1x 时钟浏览器体验段 17.6s）+ `matrix-60.json`（全程加速）；未真人手玩 60 分钟全程 |
| F04 | 通过 | `browser-offline.txt`、`browser-online.txt`、`narrative-audio.txt`、`docs/screens/v13/finish-card.png` |
| F05 | 通过 | `docs/screens/v13/shop-desktop.png`、`shop-mobile-portrait.png`、`shop-mobile-landscape.png`、`hud-mobile.png` |
| F06 | 偏差/部分 | `docs/tests/v13/perf-v13.txt`（180 帧 P95=16.7ms、10x 切图无增长、0 错）；未成功取得同批 `v1.2.1` 基线脚本对比数值 |
| F07 | 通过 | `docs/tests/v13/package-verify.txt`、`release-sha256.txt`（三包独立、旧包未动、源码与 Linux 清洁解压启动 HTTP 200 及端口顺延） |
| F08 | 偏差/部分 | 保留 v1.2.1 岩石碰撞、缓冲与 v1.2.2 文件；`test-encounters.mjs` 因旧 `Room` 签名已不兼容新协议 2 |

---

## 8. 交付包、校验与复测命令

发布包与 SHA-256（详见 `docs/tests/v13/release-sha256.txt`）：
- `aotai-online-v1.3.0.zip`（清洁源码包，排除缓存/`node_modules`/旧包）
- `aotai-online-v1.3.0-windows-x64.zip`（`Aotai-v1.3.0/`，只读复用 `v1.2.2` 的 `runtime/node.exe` 与 `LICENSE.txt`）
- `aotai-online-v1.3.0-linux.tar.gz`（`Aotai-v1.3.0/` 服务端包）

复测命令：
```sh
NODE=/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node
PLAYWRIGHT_PATH=/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/playwright/index.mjs
export PLAYWRIGHT_PATH
$NODE scripts/test-v13.mjs rules room
$NODE scripts/test-v13.mjs browser
$NODE scripts/test-v13.mjs matrix
```

---

## 9. 剩余风险与未测设备

- **未测设备**：原生 Windows x64 双击 `Start-Windows.bat`、原生 Linux 主机运行、实体 iOS/Android 触屏设备、真实跨设备弱网 Wi-Fi、物理耳机主观空间音频听感。
- **未测细节**：3D 场景逐点远近遗物/简化模型特写截图、同批 `v1.2.1` 基线 180 帧自动对照、真人手玩 60 分钟正常时钟全程、`BOTS=1` 浏览器同名重合断言。
- **后续建议**：独立审核者可按 `docs/v13-review.md` 重点复核 `E03/E04/E06/F03/F06/F08` 并另建 `docs/review-v13.md`。
