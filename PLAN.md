# 鳌太线 · 联机穿越 可玩性升级开发计划（v0.5）

> **本文档用途**：面向 AI 编程助手的**分阶段严格执行规格书**。
> **执行原则**：**一次只执行一个 Phase**。每个 Phase 完成后必须自检并通过验收清单，向用户汇报结果，等待用户确认后再进入下一个 Phase。严禁跳步或跨 Phase 修改无关代码。

---

## 全局铁律（所有 Phase 必须遵守）

1. **零依赖架构不变**：严禁新增任何 npm 依赖，严禁修改 `public/vendor/three.module.js`。
2. **地形数据格式不变**：严禁修改 `public/shared/terrain.bin` 和 `public/shared/route-data.js` 的导出结构（`ROUTE_SAMPLES` 保持 `[x, y, z, s]` 数组元组格式）。
3. **禁止 XSS**：所有玩家昵称、聊天内容、排行榜、结算信息渲染到 DOM 时，**一律使用 `textContent` 或 `document.createTextNode`**，严禁把变量拼进 `innerHTML`。
4. **显存清理**：任何从 Three.js 场景中移除的动态文字精灵（聊天气泡、离开玩家的名称牌等），必须同时释放其 `sprite.material.map.dispose()` 和 `sprite.material.dispose()`。
5. **保持协议向后兼容**：改动 WebSocket 消息后，必须同步更新 `scripts/test-client.mjs` 并确保 `node scripts/sanity.mjs` 与 `node scripts/test-client.mjs` 全部通过。
6. **最小改动范围**：每个 Phase 只能修改该 Phase「涉及文件」中列出的文件（除非验收测试明确要求更新 `scripts/test-client.mjs`）。

---

## 核心玩法升级蓝图（为什么这样改）

当前 v0.4 的核心痛点是「机制像随机惩罚、玩家没有决策博弈、联机只是互相看、新手看不懂怎么玩」。v0.5 围绕 **4 条清晰机制** 重构可玩性：

1. **天气窗口期博弈**：晴朗 → **25 秒变天预警** → 白毛风。玩家提前看到倒计时，决定「冲进下一个营地」还是「就地应急扎营/下切避风」。
2. **地形与营地策略差异**：高海拔裸露山脊（>3300m）标为「高寒风口」（掉温更快），4 个正规营地有暖光篝火与 4 倍回温庇护，野外扎营只能缓慢止跌且有冷却，不再随地按 `C` 无敌。
3. **空间引导与装备分工**：顶部方向罗盘（实时指向下一航点 / 最近营地 / 求救队友）+ 出征前 3 选 1 负重流派（轻装速穿 / 均衡常规 / 重装领队）。
4. **联机真互助**：靠近队友触发「结伴同行」抗寒加成；体温归零先进入 15 秒濒危求救，队友靠近按 `F` 可拉起继续冲线；抵达大爷海弹出完整评级结算报告。

---

## Phase 0：止血与地基修复（先修真 Bug，不加新玩法）

### 目标
修复现有代码里直接破坏体验的 Bug、安全漏洞、显存泄漏和文档错误，为后续玩法开发打稳地基。

### 涉及文件
- `public/js/main.js`
- `public/js/ui.js`
- `public/js/terrain.js`
- `public/js/player.js`
- `public/js/net.js`
- `public/js/world.js`
- `server/server.js`
- `public/index.html`
- `scripts/sanity.mjs`
- `README.md`
- `.gitignore`（新建）

### 具体实现步骤

1. **修复加入界面打不出 `w/a/s/d` 和空格（`public/js/main.js`）**
   - 在全局 `keydown` 监听开头，把 `if (e.target === ui.chatInput) return;` 改为：
     ```js
     const tag = e.target && e.target.tagName;
     if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
     ```
   - 在 `public/js/ui.js` 的 `joinName` 和 `chatInput` 的 `keydown` 监听开头都加上 `if (e.isComposing) return;`，修复中文输入法按回车误提交。
   - 在 `public/js/ui.js` 所有 HUD 按钮的 `onclick` 末尾调用 `this.blur()`（或 `e.currentTarget.blur()`），防止点击按钮后按空格/回车重复误触按钮。

2. **修复小地图路线消失（`public/js/ui.js`）**
   - `drawMinimap` 中遍历 `ROUTE_SAMPLES` 时，把 `mapX(p.x), mapY(p.z)` 改为 `mapX(p[0]), mapY(p[2])`。
   - 用 `WORLD_W` / `WORLD_D` 替代硬编码的 `2500 / 1400`：
     - `mapX = x => (x + WORLD_W / 2) / WORLD_W * (MMW - 16) + 8`
     - `mapY = z => (z + WORLD_D / 2) / WORLD_D * (MMH - 14) + 7`
   - 已访问过的航点（`visited && visited.has(wp.name)`）在小地图上画一个浅绿色外圈标识，让 `visited` 参数真正生效。

3. **拆分航点实体与航点标签（`public/js/terrain.js`、`public/js/world.js`、`public/js/main.js`）**
   - `buildWaypoints()` 返回 `{ propGroup, labelGroup }`：
     - `propGroup` 放帐篷、补给箱、旗杆、大爷海湖岸与湖面（注意：大爷海湖面半径扩大到 `12`，湖岸 `RingGeometry(11.5, 15.5, 32)`，且湖面/湖岸**不开启** `castShadow`）。
     - `labelGroup` 只放 `makeTextSprite` 生成的文字标签。
   - `world.js` 将两者都加入 `scene`，并导出 `labelGroup`（替代原先隐藏整个 `waypointGroup` 的逻辑）。
   - `main.js` 中按 `L` 或点「🏷 标签」只切换 `world.labelGroup.visible`。

4. **修复 `resetRun()` 漏清状态（`public/js/main.js`）**
   - `resetRun()` 开头增加 `if (!state.joined || state.collapsed) return;`。
   - 重置以下全部状态：
     - `state.pickedSupplies.clear()`
     - `state.visited.clear()`
     - `state.lastWp = { name: START_WP.name, x: START_WP.x, z: START_WP.z }`
     - `state.finished = false`、`state.finishSec = null`
     - `state.pos.set(START_WP.x, heightAt(START_WP.x, START_WP.z), START_WP.z)`（去掉 `+ 1.05` 浮空偏移）

5. **消除人物/机器人浮空 1.05 偏移（`server/server.js`、`public/js/main.js`）**
   - `server/server.js` 中玩家初始 `sp.y + 1.05` 和机器人 `p.y + 1.05` 全部改为 `sp.y` 和 `p.y`。
   - `public/js/main.js` 中 `respawn`、`resetRun`、`init`、`onOffline`、`R` 传送里的 `+ 1.05` 全部改为直接贴地 `heightAt(x, z)` / `sp.y`。

6. **修复排行榜 XSS 与静态文件路径边界（`public/js/ui.js`、`server/server.js`）**
   - `public/js/ui.js` 的 `setLeaderboard()` 改用 `document.createElement` + `textContent` 构建 `<li>`，彻底删除 `li.innerHTML`。
   - `server/server.js` 静态文件校验改为：
     ```js
     const file = path.resolve(PUBLIC_DIR, '.' + urlPath);
     if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) { ... }
     ```

7. **修复 GPU 纹理泄漏与 `Net` 重复连接（`public/js/player.js`、`public/js/main.js`、`public/js/net.js`）**
   - 在 `public/js/player.js` 中新增工具函数 `disposeSprite(sprite)`：调用 `sprite.material?.map?.dispose()` 与 `sprite.material?.dispose()`。
   - 在 `showBubble()` 替换旧气泡、`main.js` 的 `updateBubbles()` 移除过期气泡、`removeRemote()` 移除离线玩家时（释放 `tag`、`bubble`、`tent.material`）统一调用清理。
   - 在 `public/js/net.js` 的 `connect()` 中，先清理 `clearTimeout(this.retryTimer)` 并安全关闭旧的 `this.ws`（移除旧回调后再 `close()`），再打开新连接。

8. **修复风声自动播放策略（`public/js/main.js`）**
   - 在 `ui.initUI` 的 `onJoin`、`onOffline`、`onMute` 点击回调里**同步**调用 `initWindAudio()`；并在 `initWindAudio()` 中如果 `audio.ctx.state === 'suspended'` 则调用 `audio.ctx.resume()`。

9. **修复地形网格尺寸错位、确定性植被、假断言与文档一致**
   - `public/js/terrain.js`：`PlaneGeometry(WORLD_W, WORLD_D, GRID_COLS - 1, GRID_ROWS - 1)`，相应调整 `cols = GRID_COLS`；同时用固定种子的确定性伪随机函数 `seededRand(seed)` 替换 `buildRocks`、`buildCairns`、`buildTrees`、`buildGrass` 中的 `Math.random()`，使多人看到的树和石头完全一致。
   - `scripts/sanity.mjs` 第 34 行去掉 `|| true`，改为真实断言 `worldYToAlt(17.53) === 2175`。
   - `server/server.js`：
     - `broadcast()` 开头如果 `clients.size === 0` 直接 `return`，避免无人时机器人空转编码。
     - 人数满时先发错误帧再调用 `conn.socket.end()`，不要立刻 `destroy()`。
     - 启动横幅版本改为 `v0.5` 并更新说明文案。
   - `public/index.html`：占位海拔改为 `2522 m`，里程改为 `49.0 km`。
   - `README.md`：删除已过时的「地形是程序生成 / 80 km / `route.js`」矛盾描述。
   - 新建 `.gitignore`，忽略 `.terrain-cache/`、`node_modules/`、`.DS_Store`。

### 禁止事项
- 本阶段**不要**修改天气周期逻辑，**不要**新增罗盘、装备或救援功能。

### 验收清单
- [ ] `node scripts/sanity.mjs` 全部通过（且第 34 行无 `|| true`）。
- [ ] 启动服务器后运行 `node scripts/test-client.mjs` 全部通过。
- [ ] 在加入页昵称框里输入 `wasd test 123` 和中文拼音，均可正常输入不被吞键。
- [ ] 进游戏后，右上角小地图能清晰看到灰色穿越路线。
- [ ] 点「🏷 标签」或按 `L`，文字标签隐藏，但营地帐篷和大爷海湖面依然存在。
- [ ] 在营地拿到补给后按 `K` 重跑，再次回到该营地能重新拿到补给。
- [ ] 用昵称 `<b>test</b>` 完赛后，排行榜按纯文本显示 `<b>test</b>`，不渲染加粗标签。

---

## Phase 1：修复物理公平性与规则边界（堵住逃课漏洞）

### 目标
修复「连跳爬绝壁」「走出地图」「免费无限瞬移」「随便一键关暴风雪」「机器人行为出戏」等问题，让生存与竞速规则真正成立。

### 涉及文件
- `public/js/main.js`
- `public/js/world.js`
- `public/js/ui.js`
- `server/server.js`
- `scripts/test-client.mjs`

### 具体实现步骤

1. **修复连跳绕过坡度减速与滑坠（`public/js/main.js`）**
   - 坡度计算改为用脚下**地表高度**而非人物空中高度：
     ```js
     const curGround = heightAt(state.pos.x, state.pos.z);
     const ahead = heightAt(state.pos.x + mx * 3, state.pos.z + mz * 3);
     const slope = (ahead - curGround) / 3;
     ```
   - 跳跃消耗体力：起跳瞬间扣除 `8` 点体力；体力 `< 8` 或处于 `state.lock` 时不能跳跃；空中水平速度系数 `× 0.75`。
   - 滑坠判定在地面执行，同时记录 `state.sliding = grad > 1.5`：处于滑坠状态时禁止跳跃。

2. **世界边界钳制（`public/js/main.js`）**
   - 引入 `WORLD_W, WORLD_D`（从 `/shared/route-data.js` 导入）。
   - 每次更新 `state.pos.x` / `state.pos.z` 后，钳制在 `[-WORLD_W / 2 + 20, WORLD_W / 2 - 20]` 与 `[-WORLD_D / 2 + 20, WORLD_D / 2 - 20]` 范围内。

3. **规范 `R` 键脱困与完赛计时（`public/js/main.js`）**
   - `R` 键改为「紧急脱困（回到最近已到达的航点 `state.lastWp`，而非任意最近航点，防止跨山跳坡）」，增加 **45 秒冷却**（`state.rescueCdAt`），使用后立刻 `sendPos(0)`，并提示剩余冷却时间。
   - 完赛后记录 `state.finishSec = Math.round((performance.now() - state.runStart) / 1000)`：
     - HUD 用时在 `state.finished === true` 时固定显示 `fmtTime(state.finishSec)`，不再继续增长。
     - 离线模式完赛时不显示「等待排行榜确认…」，直接提示「🎉 离线模式完成穿越！用时 X:XX」。

4. **限制联机房间随意关闭暴风雪（`server/server.js`、`public/js/main.js`、`public/js/ui.js`）**
   - 服务端新增环境变量 `ALLOW_MANUAL_WEATHER = process.env.WEATHER_CTRL === '1'`（默认 `false`，联机模式天气完全由服务端自然周期控制，保证竞速公平；需要演示时可用 `WEATHER_CTRL=1 npm start` 开启）。
   - 服务端在 `init` 消息里增加字段 `allowManualWeather: ALLOW_MANUAL_WEATHER`。
   - 客户端联机且 `allowManualWeather === false` 时，隐藏「切换暴风雪」按钮（离线模式下该按钮始终可用）。
   - 同步更新 `scripts/test-client.mjs`（若测试手动天气切换，测试说明中支持环境变量或校验默认拒绝）。

5. **修复机器人行为与瞬移穿山（`server/server.js`、`public/js/main.js`）**
   - 服务端机器人增加真实感：
     - 暴风雪期间（`weather.on === true`），机器人移动速度降为 `0.45x`，且每隔一段距离有概率临时扎营（`mv = 3` 持续 12~20 秒，期间不前进），暴风雪结束后自动拔营。
     - 机器人回到起点 `b.s = 0` 时，在 `pos` 消息中附带 `tp: true`（瞬移标记）。
   - 客户端 `updateRemotes` 收到 `tp: true` 或单帧目标位移 `> 120` 单位时，**直接瞬移对齐坐标**而不做插值，彻底消除「机器人倒飞穿山」。

6. **修复雪花瞬移脱节与遍历开销（`public/js/world.js`）**
   - `updateSnow` 只遍历活跃粒子 `activeCount = Math.floor(count * m)`。
   - 回绕坐标改用取模/相对 `focus` 重映射（当 `Math.abs(arr[j] - fx) > half` 时直接重算到 `[fx - half, fx + half]`），传送后雪花立刻跟随。
   - 太阳阴影位置 `sun.target.position` 按 `4` 世界单位取整吸附（`Math.round(focus.x / 4) * 4`），大幅减轻阴影边缘闪烁。

### 禁止事项
- 不要修改 `ROUTE_SAMPLES` 或 `terrain.bin`。

### 验收清单
- [ ] 在陡坡上狂按空格连跳，无法比走路更快、也无法借跳跃无视滑坠。
- [ ] 走到地图边缘会被平稳挡住，不会走出地形板。
- [ ] 按 `R` 只能回到 `lastWp`，且 45 秒内不能重复使用。
- [ ] 联机默认启动时无法手动一键关掉暴风雪；用 `WEATHER_CTRL=1 node server/server.js` 启动时按钮恢复可见。
- [ ] 机器人跑完一圈回到塘口时，不会在天上倒飞横穿地图。

---

## Phase 2：核心玩法升级 —— 天气三段预警 + 地形风口 + 营地庇护

### 目标
建立清晰的「**观察预警 → 路线/扎营决策 → 度过风雪**」核心循环，让玩家始终明白当下发生了什么、接下来该怎么选择。

### 涉及文件
- `server/server.js`
- `public/index.html`
- `public/js/world.js`
- `public/js/terrain.js`
- `public/js/ui.js`
- `public/js/main.js`
- `scripts/test-client.mjs`

### 具体实现步骤

1. **服务端三段式天气状态机（`server/server.js`）**
   - 将原布尔值 `weather.on` 升级为三段状态机（同时保留 `on` 字段兼容旧逻辑）：
     ```js
     // phase: 'sunny' | 'warning' | 'storm'
     // sunny:   90 ~ 130 秒
     // warning: 固定 25 秒（起雾起风预警，给玩家找营地/准备扎营的时间窗口）
     // storm:   45 ~ 65 秒（白毛风）
     ```
   - 广播与 `init` 消息格式统一为：
     ```json
     { "t": "weather", "phase": "warning", "on": false, "remainSec": 25 }
     ```
     - `sunny` → `on: false`，结束后转 `warning`。
     - `warning` → `on: false`，结束后转 `storm`，进入 `warning` 时机器人喊话提醒「起雾起风了，25秒后白毛风，快找营地！」。
     - `storm` → `on: true`，结束后转 `sunny`。
   - 服务端每隔 5 秒或在状态切换时，给客户端的 `remainSec` 是准确的剩余秒数（由 `Math.max(0, Math.ceil((weather.nextAt - Date.now()) / 1000))` 算出）。

2. **客户端三段天气视觉与倒计时预警横幅（`public/js/world.js`、`public/index.html`、`public/js/ui.js`、`public/js/main.js`）**
   - `world.weather.target` 对应关系：
     - `sunny` → `0.0`
     - `warning` → `0.35`（天色开始变灰、起薄雾、零星飘雪、风声渐起）
     - `storm` → `1.0`（浓雾暴风雪）
   - 在 `public/index.html` 的 `#hud` 顶部增加预警横幅 `#weatherBanner`（平时隐藏）：
     - `warning` 时显示橙色醒目提示：`⚠️ 白毛风将在 XX 秒后袭来 —— 尽快进入营地或准备扎营 (C)`（本地每秒倒数）。
     - `storm` 时显示冰蓝色提示：`❄️ 白毛风肆虐中 · 预计还剩 XX 秒`。

3. **区分「高寒风口」「正规营地庇护」「野外应急扎营」（`public/js/main.js`、`public/js/ui.js`）**
   - **环境状态判定函数 `getEnvZone()`**（返回字符串标识用于物理计算和 HUD 展示）：
     - 若 `atCamp()`（距任一 `kind === 'camp'` 航点 `< 45`）：返回 `'camp'`（显示 `🛡️ 营地庇护`）。
     - 否则若 `worldYToAlt(state.pos.y) >= 3300`：返回 `'ridge'`（显示 `🌬️ 高寒风口`）。
     - 否则：返回 `'normal'`（显示 `🌲 山谷/林带`）。
   - **明确数值公式（替换旧的模糊体温数值）**：
     - 暴风雪中（`storm > 0.5`）未扎营：
       - 基础掉温：`0.042 * storm` °C/s
       - 环境系数：`'camp'` 为 `0.45`（营地背风），`'normal'` 为 `1.0`，`'ridge'` 为 `1.45`（高寒风口极危险！）
       - 动作系数：站立 `1.25`，走路 `0.85`，疾跑 `0.60`
     - 扎营时：
       - **正规营地内扎营**：回温 `+0.38` °C/s，回体力 `+28` /s（安全高效）。
       - **野外应急扎营**：
         - 晴天/预警期：回温 `+0.16` °C/s，回体力 `+14` /s。
         - 暴风雪中：回温仅 `+0.05` °C/s（勉强保命止跌，不能瞬间回满），回体力 `+8` /s。
       - 拔营后增加 **6 秒扎营冷却**（`state.campCdAt`），防止秒开秒关帐篷卡机制。
   - 在 HUD 的 `#tempText` 旁直接显示当前体温趋势箭头与环境原因，例如：`体温 35.8°C (↓高寒风口)` 或 `体温 36.4°C (↑营地扎营)`。

4. **给 4 个正规营地增加暖色篝火灯光（`public/js/terrain.js`）**
   - 在 `buildWaypoints()` 的 `isCamp` 分支中，为每个营地添加一个低矮石圈 + 橙红色发光球体（`emissive: 0xff6a00`）+ 一盏暖色 `THREE.PointLight(0xff8c3b, 35, 75, 1.5)`，并加一根细长半透明暖色光束柱（高度 35 单位，方便暴风雪里远距离辨认营地方位）。

### 禁止事项
- 不要改动 `terrain.bin` 或重新运行 `build-terrain.py`。
- 不要超过 4 盏营地 `PointLight`（避免低端显卡掉帧）。

### 验收清单
- [ ] 天气严格按 `sunny → warning (25s倒计时) → storm → sunny` 循环。
- [ ] 进入 `warning` 时屏幕上方出现倒计时预警横幅，天空开始起雾飘小雪。
- [ ] 走到 3300m 以上山脊时 HUD 显示「🌬️ 高寒风口」，走进营地显示「🛡️ 营地庇护」并能看到温暖篝火。
- [ ] 暴风雪中在营地扎营回温明显快于野外扎营，拔营后 6 秒内不能立刻重新扎营。
- [ ] `node scripts/test-client.mjs` 更新天气断言并全部通过。

---

## Phase 3：空间引导与策略选择 —— 顶部罗盘条 + 出征负重流派

### 目标
彻底解决暴风雪中迷路、不知道下一目标在哪的问题，并在开局提供有策略差异的「负重流派」选择。

### 涉及文件
- `public/index.html`
- `public/js/ui.js`
- `public/js/main.js`

### 具体实现步骤

1. **顶部方向罗盘条（`public/index.html`、`public/js/ui.js`、`public/js/main.js`）**
   - 在 `#centerHud` 上方（或内部最顶行）增加一个 `320×26` 的 `<canvas id="compass" width="320" height="26"></canvas>`。
   - 实现 `ui.drawCompass({ yaw, pos, nextWp, nearestCamp, downedTeammates })`：
     - 根据玩家相机朝向 `yaw`（水平视角范围 `±75°`），绘制刻度与 `北/东/南/西` 方位字样。
     - 计算目标点相对玩家的水平方位角差 `deltaAngle`（归一化到 `[-π, π]`），映射到罗盘 X 坐标（超出视野则贴在最左/最右边缘并画小箭头）：
       - 🔶 **下一个未访问的主线航点**（按 `WAYPOINTS` 顺序取第一个 `!state.visited.has(w.name)`）：青色菱形 + 距离（如 `飞机梁 210m`）。
       - ⛺ **最近营地**：仅在天气为 `warning`/`storm` 或体温 `< 35.5°C` 时高亮橙色显示，引导玩家避险。
       - 🆘 **求救队友**（Phase 4 接入，本阶段先预留空数组参数）：红色闪烁标记。
   - 在 `updateHUD()`（每 100~150ms）中调用 `ui.drawCompass(...)`。

2. **开局 3 选 1 负重配置（`public/index.html`、`public/js/ui.js`、`public/js/main.js`）**
   - 在加入界面 `#joinOverlay` 的昵称输入框下方，增加 3 个紧凑的单选卡片（默认选中「均衡常规」）：
     ```js
     export const LOADOUTS = {
       light:    { id: 'light',    label: '🏃 轻装速穿', speedMul: 1.10, startSupplies: 2, maxSupplies: 4, coldMul: 1.10, desc: '移速+10% · 补给2/上限4 · 更怕冷' },
       balanced: { id: 'balanced', label: '🎒 均衡常规', speedMul: 1.00, startSupplies: 3, maxSupplies: 6, coldMul: 1.00, desc: '标准移速 · 补给3/上限6 · 推荐' },
       heavy:    { id: 'heavy',    label: '⛺ 重装领队', speedMul: 0.92, startSupplies: 5, maxSupplies: 8, coldMul: 0.85, desc: '移速-8% · 补给5/上限8 · 抗寒+15%' },
     };
     ```
   - `onJoin(name, loadoutId)` / `onOffline(loadoutId)` 将所选配置存入 `state.loadout`：
     - 移速计算乘以 `state.loadout.speedMul`。
     - 掉温计算乘以 `state.loadout.coldMul`。
     - 初始补给和 `resetRun()` 补给设为 `state.loadout.startSupplies`；营地拾取补给时不超过 `state.loadout.maxSupplies`（HUD 显示 `🎒 补给 3/6`）。

3. **精简开局玩法说明（`public/index.html`）**
   - 在加入卡片底部把旧的操作提示替换为 3 条一眼看懂的核心规则：
     1. 沿罗盘依次穿越至「大爷海」，**起雾预警后尽快找营地**；
     2. `C` 扎营取暖、`G` 吃热食补给、**远离陡坡防滑坠**；
     3. 联机时**与队友同行可抗寒**，队友失温倒地靠近按 `F` 救援。

### 禁止事项
- 不要在罗盘绘制中创建临时 Canvas 或字体对象，复用已有 `compass` 的 2D Context。

### 验收清单
- [ ] 旋转鼠标视角时，顶部罗盘的 `北/东/南/西` 与目标图标平滑跟随旋转，方向准确（面朝目标时图标在罗盘正中）。
- [ ] 变天预警或失温时，罗盘上高亮出现最近营地的橙色图标。
- [ ] 选择「轻装速穿」进入后，初始补给为 `2/4`；选择「重装领队」进入后，初始补给为 `5/8` 且按 `K` 重跑后保持该配置。

---

## Phase 4：联机核心玩法 —— 结伴同行取暖 + 濒危倒地与队友救援

### 目标
让多人联机从「互相看模型」升级为「真正互相依赖、可以救人的合作穿越」。

### 涉及文件
- `server/server.js`
- `public/js/main.js`
- `public/js/player.js`
- `public/js/ui.js`
- `public/index.html`
- `scripts/test-client.mjs`

### 具体实现步骤

1. **扩展玩家动作状态 `mv` 与联机救援协议（`server/server.js`）**
   - `pos` 消息的 `mv` 允许值扩展为 `[0, 1, 2, 3, 4]`：
     - `0` 站立、`1` 行走、`2` 疾跑/跳、`3` 扎营中、**`4` 失温濒危倒地**。
   - 服务端新增消息处理：
     - `{ t: 'event', kind: 'down', wp }`：广播玩家进入濒危倒地（带 `id, name, x, z, wp`），限频 3 秒。
     - `{ t: 'rescue', targetId }`：限频 2 秒；校验目标连接存在且 `target.player.mv === 4`（倒地状态），且救援者与目标水平距离 `< 18` 世界单位；校验通过后：
       - 向目标发送 `{ t: 'rescued', byId: conn.id, byName: conn.player.name }`
       - 全房广播 `{ t: 'event', kind: 'rescued', targetId, targetName, byName: conn.player.name }`

2. **结伴同行 Buff & 蹭帐篷避风（`public/js/main.js`、`public/js/ui.js`）**
   - 每帧/每次 HUD 更新检查所有**真实队友**（`!String(id).startsWith('bot-')`）或机器人（为了单人也能体验，可对所有非倒地远程角色生效，优先显示真实队友名字）：
     - 若存在任意非倒地队友距离 `< 25`：`state.buddyName = 该队友名`，触发「🤝 结伴同行」：暴风雪掉温 `× 0.75`，体力恢复 `× 1.20`。
     - 若存在正在扎营（`mv === 3`）的队友距离 `< 12`：触发「🔥 蹭帐篷避风」：暴风雪掉温额外 `× 0.50`。
   - HUD 左上角 `#brand` 增加徽标 `#buddyBadge`（有队友在旁边时显示 `🤝 与 XX 同行`）。

3. **失温濒危倒地（15 秒求救窗口）与队友施救（`public/js/main.js`、`public/js/player.js`、`public/js/ui.js`、`public/index.html`）**
   - `player.js`：当 `mv === 4` 时，将角色身体倾斜倒地（`hiker.body.rotation.x = Math.PI / 2; hiker.body.position.y = 0.4;`），并在头顶显示醒目红色 `🆘 失温求救` 标记（离开倒地状态时恢复直立并销毁标记）。
   - `main.js`：
     - 体温跌至 `30°C` 时进入濒危倒地（`state.downed = true`，`state.downAt = performance.now()`），发送 `sendPos(4)` 和 `{ t: 'event', kind: 'down', wp: state.lastWp.name }`。
     - 屏幕显示倒地遮罩 `#collapseOverlay`，显示 **15 秒倒计时**：「🆘 失温濒危！等待队友救援（按 F）或 15 秒后由救援队送回 XX（按空格立即呼叫救援队）」。
     - 期间若收到 `{ t: 'rescued', byName }`：立刻解除倒地，`state.temp = 34.5`，`state.stamina = 60`，`state.tempStage = 1`，发送 `sendPos(0)`，弹窗提示「🤝 XX 及时把你拉了起来！」。
     - 若 15 秒超时或玩家按空格主动放弃等待：触发原有 `respawn()` 送回 `state.lastWp`，且 `state.rescuedByTeamCount++`（记录被救援队送回次数）。
   - **救援队友操作（`F` 键 + HUD 按钮）**：
     - 当附近 14 单位内有 `mv === 4` 的倒地队友时，屏幕中下方弹出明显提示条：`按 [F] 救援 XX（消耗 1 份补给，无补给也可免费施救）`（支持鼠标点击该提示条）。
     - 按 `F` 后发送 `{ t: 'rescue', targetId }`，若有补给扣除 1 份（让对方回温更快），自己 `state.rescueOthersCount++` 并弹 toast `🏅 你救起了 XX！`。
   - 将所有 `mv === 4` 的倒地队友坐标传给 `ui.drawCompass` 的 `downedTeammates`，在罗盘上显示红色 `🆘`。

### 禁止事项
- 不要允许玩家自己救自己（服务端必须校验 `targetId !== conn.id`）。

### 验收清单
- [ ] 开两个浏览器标签页进入同一房间，两个角色靠近 25 单位内，双方左上角均出现 `🤝 与 XX 同行`。
- [ ] 让玩家 A 失温倒地：玩家 A 进入 15 秒倒计时，玩家 B 看到玩家 A 倒在地上、头顶有 `🆘` 且罗盘指向玩家 A。
- [ ] 玩家 B 靠近玩家 A 按 `F` 施救：玩家 A 立刻原地起身回温到 34.5°C，全房收到救援播报。
- [ ] `scripts/test-client.mjs` 新增 `down` 和 `rescue` 协议测试断言，全部通过。

---

## Phase 5：完赛结算闭环 + 服务端防作弊校验 + 移动端基础适配

### 目标
补齐游戏完整闭环（关键航点校验、真实成绩、评级结算报告），并让同一局域网下的手机/平板真正可玩。

### 涉及文件
- `server/server.js`
- `public/index.html`
- `public/js/ui.js`
- `public/js/main.js`
- `scripts/test-client.mjs`

### 具体实现步骤

1. **服务端完赛权威校验（`server/server.js`）**
   - 在服务端为每个玩家维护：`conn.runStartAt = Date.now()`、`conn.passedCheckpoints = new Set()`、`conn.lastFinish = 0`。
   - 定义 4 个必经关键检查点索引（对应 `WAYPOINTS` 中的 `鳌山`、`飞机梁`、`东塬`、`拔仙台`）：每当收到 `pos` 时，检查玩家距离这些检查点 `< 60` 即记入 `conn.passedCheckpoints`。
   - 新增 `{ t: 'reset_run' }` 消息（客户端按 `K` 重跑时发送）：重置服务端 `conn.runStartAt = Date.now()` 与 `conn.passedCheckpoints.clear()`。
   - 收到 `{ t: 'finish' }` 时：
     - 限频 10 秒；
     - 校验玩家当前位置距终点 `大爷海` `< 55`；
     - 校验 `conn.passedCheckpoints.size >= 3`（至少经过 3 个主线关键节点，防绕图直飞）；
     - **耗时由服务端计算**：`const seconds = Math.round((Date.now() - conn.runStartAt) / 1000)`，最低下限 `30` 秒（不再信任客户端传来的 `msg.seconds`！）；
     - 校验通过才写入排行榜并广播；校验不通过时向该客户端发 `{ t: 'toast', msg: '未经过足够主线航点，本次不计入榜单' }`。
   - **注意**：在 `scripts/test-client.mjs` 中测试 `finish` 时，先发 `pos` 模拟依次经过 3 个检查点 + 到达大爷海坐标（并可让服务端支持测试用的合法最短时间或在测试里校验拒收无效 `finish` + 接收合法 `finish`）。

2. **完赛评级结算弹窗（`public/index.html`、`public/js/ui.js`、`public/js/main.js`）**
   - 新增模态面板 `#finishOverlay`，抵达大爷海后弹出（可关闭继续自由漫游，或点「再来一局」触发 `resetRun()`）：
     - 展示：完赛用时、所选负重流派、已打卡航点数（`X / 14`）、被救援队送回次数、救援队友次数。
     - 计算综合评级（纯前端确定性规则）：
       - **S 级（鳌太传奇）**：0 次被救援队送回，且打卡 ≥ 12 个航点，用时 ≤ 180 秒；
       - **A 级（雪线领队）**：被救援 ≤ 1 次，且打卡 ≥ 10 个航点（或救援队友 ≥ 1 次）；
       - **B 级（稳健驴友）**：完成穿越；
       - **C 级（绝境生还）**：被救援 ≥ 3 次。

3. **移动端触屏操控与响应式 HUD（`public/index.html`、`public/js/main.js`、`public/js/ui.js`）**
   - 添加 `@media (max-width: 768px), (pointer: coarse)` 响应式样式：
     - 缩小 `#centerHud` 宽度为 `min(300px, calc(100vw - 24px))`；
     - 移动端默认收起 `#lbCard` 和 `#chat`（在角落提供一个「💬 聊天 / 🏆 榜单」折叠开关按钮），避免遮挡整个画面；
     - 隐藏键盘快捷键文字行，保留可点击功能按钮（扎营 / 补给 / 声音 / 重跑）。
   - 在左下角添加轻量触屏虚拟方向盘（支持单指按住拖拽控制 `ix, iz` 方向，松手回中）和右下角「跳 / 疾跑」触屏按钮；仅在触屏设备（`pointer: coarse` 或检测到 `touchstart`）显示。
   - 视角拖拽使用 `pointerId` 追踪，避免左手拉摇杆、右手转视角时互相冲突。

### 禁止事项
- 不要在移动端强制锁定横屏或依赖外部触屏库，保持纯原生 Pointer Events 实现。

### 验收清单
- [ ] 在塘口直接通过控制台发 `{ t: 'finish', seconds: 60 }`，服务端拒绝入榜。
- [ ] 正常跑完到达大爷海后，弹出包含用时、打卡数、救援数与 S/A/B/C 评级的结算弹窗；点击「再来一局」彻底重置。
- [ ] 用浏览器 DevTools 切换到 iPhone 14（390×844）模拟触屏：HUD 不互相重叠，能用左下角虚拟摇杆走动、右手拖画面转视角。
- [ ] `node scripts/sanity.mjs` 与 `node scripts/test-client.mjs` 全部通过。

---

## 给用户的派活提示词模板（每次发给另一个模型）

每次只推进一个 Phase，直接复制下面这段话（改一下 Phase 编号）：

> 请先完整阅读项目根目录的 `PLAN.md`，严格遵守其中的「全局铁律」。
> **本次只执行 `PLAN.md` 中的 Phase 0**，不要提前做后续 Phase，不要修改「涉及文件」以外的文件。
> 改完后请逐项对照 Phase 0 的「验收清单」检查，并运行 `node scripts/sanity.mjs` 和 `node scripts/test-client.mjs` 验证，最后向我汇报改动摘要和每项验收结果。
