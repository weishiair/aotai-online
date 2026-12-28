# 鳌太线 · 归途 v1.4.0 验收记录

## 先看交付内容

[Windows x64 独立包](../aotai-online-v1.4.0-windows-x64.zip) · [文件校验](tests/v14/package.txt) · [启动与操作](../README.md)

完整解压后双击 `Start-Windows.bat`。桌面准备页右上角可选 30、60、90 FPS 或不限，游戏内按 ? 也能切换。默认 60 FPS。配置只在当前浏览器和站点保留。移动端或窄屏从指南进入。

[行前采购](tests/v14/screens/prepare.jpg) · [帧率和性能报告](tests/v14/screens/guide.jpg) · [联机出生画面](tests/v14/screens/online.jpg) · [地图标点](tests/v14/screens/marks.jpg) · [队友定位](tests/v14/screens/tracking.jpg)

## 路线与关卡

[上轮地形与影像对照](terrain-evidence-v132.md)记录了原路线的问题和资料边界。[旧提案](descent-plan.md)供回顾。下列结果来自 v1.4.0 发布时的地图。当前源码的地标顺序和里程见[玩法说明](../README.md)。山体、里程、补给和下山章经过游戏化设计，不能用于现实导航。交付物不含参考视频或实景照片。

- 主线 69.637 游戏公里。拔仙台约 51.03，大爷海约 52.44，湖后约 17.19。33 个地标中 16 个需依次经过。两处岔路都能在下一个必经点汇合。到山脚值守站后可以等人或折返，按 F 或点「报平安」才结束个人行程。
- 飞机梁至九重石海的地形采样中，低于 3000 游戏米的比例从上轮约 85.8% 降至 10.23%。最低处 2848 游戏米。以半径约 600 游戏米的环形邻域为参照，路线采样点与周围平均高程之差的中位数为 161 米。
- 下山短坡 2.53 公里，坡度绝对值的第 95 百分位为 34%。林侧绕道 3.47 公里，相同指标为 22.5%。主线与两条支路的采样均未穿过湖面或发生投影跳段。四档画质双向碰撞共检查 219,464 步，沿线阻挡为零。[地形统计](tests/v14/land.json) · [碰撞检查](tests/v14/collision.json)

[大爷海](tests/v14/screens/lake.jpg) · [溪谷木桥](tests/v14/screens/bridge.jpg) · [山脚梯田](tests/v14/screens/fields.jpg) · [夜间值守站](tests/v14/screens/station.jpg) · [手机报平安](tests/v14/screens/phone-station.jpg)

## 自动实走

以下是开发期间在隔离 Chrome 中完成的正常时钟行程。测试脚本用按键、指针、界面和游戏内动作完成移动与补给，读取进度来选路。未修改位置、资源、天气、进度或时间。单人长测早于最后一轮渲染和限帧修改，双人测试于增加限帧前开始。用时取各自的行程计时，站内报平安允许在触发范围内完成。

| 行程与记录 | 房间种子 | 游戏内实走距离 | 用时 | 结果 |
|---|---:|---:|---:|---|
| [沉浸独行](tests/v14/walk/trek.json) | 97849372 | 69.20 km | 43 分 59.75 秒 | 湖边刷新续玩，报平安 |
| [极境独行](tests/v14/walk/extreme.json) | 42930744 | 70.56 km | 72 分 33 秒 | 两处绕行，报平安 |
| [双人漫游主线](tests/v14/walk/main.json) | 88641884 | 69.22 km | 7 分 51.25 秒 | 先到后观战，同队全员穿越 |
| [双人漫游支路](tests/v14/walk/alternate.json) | 88641884 | 70.56 km | 8 分 0.25 秒 | 走完两条支路，同队全员穿越 |

四份记录均访问全部 33 个地标。沉浸局在大爷海刷新前后均为 1964.25 秒。[续玩现场](tests/v14/screens/resumed.jpg) · [团队结算](tests/v14/screens/team-finish.jpg) · [纪念卡界面](tests/v14/screens/desktop-card.jpg)

## 性能与限帧

测试平台为 Apple M4、macOS、Chrome 159。未在 Windows、RTX 4060、Edge 或物理高刷屏上实测。帧间隔来自浏览器回调和主相机绘制记录，不直接反映显卡执行耗时。场景切换测试使用指定位置，浏览器及显卡缓存、并行负载都会影响耗时。

- 2560 × 1440 高画质，首次按 H 的 90 帧对比中，调整前着色器程序由 47 增至 60，最长间隔 1716.6 毫秒。调整后程序保持 47，最长间隔 16.8 毫秒。出生点 185 帧内 HUD 变更记录由 742 次降至 54 次。[修改前](tests/v14/before-lamp.json) · [正式源码复测](tests/v14/pacing-2.json)
- 准备页立即点击与停留 1.9 秒再点击各测一次。点击到首帧分别为 212.7 和 62.9 毫秒，开局 5 秒最慢帧为 66.7 和 50.1 毫秒。预热中的点击会显示「正在准备山景」，并保留完整等待计时。首次载入仍可能有长帧。
- 湖面倒影在靠近时分帧准备，流畅与标准档不启用镜面绘制。独立复测的 220 帧最长间隔 16.8 毫秒，切换画质和离开后资源释放通过。开发时多浏览器并跑、直接跳至湖区仍观察过约 700 毫秒的间隔，单次独立测试不能排除冷启动卡顿。[湖面采样](tests/v14/lake-entry.json)
- 30 FPS 只限制三维绘制，保留角色模拟、输入和网络更新。自动分辨率按所选目标判断掉帧。浏览器约 60 Hz 时，离线与联机限 30 分别实测 29.8 和 30.2 FPS，选择 60、90 和不限均约 60 FPS。联机同样约 2.12 秒内，30 与 60 两档均发送 19 次位置更新，分别行走 11.304 和 11.307 场景单位。另用 30 至 240 Hz 的十种模拟刷新时序验证四档调度。[实测](tests/v14/frame-limits.json) · [调度测试](../scripts/v14/test-frame-limit.mjs)
- Windows 建议先选高画质、自动渲染比例和 60 FPS。若开局仍卡，指南的「保存报告」会保留首帧、前 5 秒、最近 30 秒、帧率档位和渲染设备信息。只在本地生成，无需联网。

## 规则、联机与兼容

- 正式源码的规则和房间测试 9 组通过，包含 86 条规则、18 组路线交互和 217 项联机断言。开发副本的综合测试首轮 27 组中 26 组通过，救援测试在点击继续后过早读取了空的行程对象。修正测试等待条件后，单独重跑救援组通过，已核对救援、撤离、读档不重复消耗通信器与倒计时终局。[分次测试摘要](tests/v14/regression-results.txt)
- [界面检查](tests/v14/layout.json)覆盖 10 种尺寸共 80 个状态，含 320 × 568 触屏与 2560 × 1440 桌面。[落石](tests/v14/screens/rock-active.jpg) · [白毛风](tests/v14/screens/whiteout.jpg) · [雪坑触控](tests/v14/screens/pit-mobile.jpg) · [跨午夜](tests/v14/screens/midnight.jpg)
- [60 局模拟](tests/v14/matrix-60.json)中五种配装按补给策略各完成 6 局。无视需求的沉浸与极境组均未完成。[另 72 局](tests/v14/wide-72.json)有 69 局出山、2 局撤离、1 局遇难。规则模拟用于检查难度与可通关性，不能代表玩家胜率。
- 新房间 06:20 开局，午夜换日。联机等初始化超过 9 秒给出超时反馈，正常连接持续 16 秒无回包触发恢复。旧协议明确提示升级。v1.3 旧档从同一浏览器配置、主机名与端口的「经典旧档」继续，沿用到湖结算。归途版新存档使用独立槽位。
- 独立包从正式源码生成，复用旧包 Windows x64 Node 运行时及许可证。已验证 PE 架构、压缩包 CRC、124 个成员内容。解压后用本机 Node 启动，通过未注入测试接口的页面检查离线、开灯、地图、切档、读档、经典入口与联机连接。Windows 批处理和自带 exe 仍待实机运行。

## 复现

源码根目录使用 Node.js 24。浏览器测试需设置 PLAYWRIGHT_PATH 指向 Playwright 的 index.mjs 并安装 Chrome。服务器测试使用独立端口。完整自动实走不包含在默认测试中。

~~~sh
node scripts/test-v13.mjs rules room
node scripts/test-v13.mjs all
BOTS=0 node scripts/room-test.mjs 19638 scripts/v14/perf.mjs
BOTS=0 MODE=trek RELOAD=1 node scripts/room-test.mjs 19625 scripts/v14/walk.mjs
BOTS=0 MODE=extreme ALT=1 node scripts/room-test.mjs 19625 scripts/v14/walk.mjs
BOTS=0 MODE=roam DUAL=1 QUALITY=0 WIDTH=960 HEIGHT=640 node scripts/room-test.mjs 19626 scripts/v14/walk.mjs
~~~

地形资源已随包提供。重建当前源码的山景时，在副本中保留 `public/shared/qinling-v11.bin`、`public/shared/traverse.js` 和 `ziliao/` 里的「鳌太线地形数据_较新高程.zip」「鳌太线三维地形模型.zip」。外围山脊脚本需要 NumPy 和 Pillow，会按需缓存 Copernicus 高程瓦片。Blender 脚本读取原生高程、卫星影像以及现行主支线控制点。依次重建后核对生成差异。

~~~sh
python3 scripts/build-v11.py --foothills
blender --background --factory-startup --python-exit-code 1 --python scripts/v14/blender-terrain.py -- --ziliao ziliao
node scripts/bake-v12.mjs --v14
node scripts/v14/bake-atlas.mjs
node scripts/test-v13.mjs rules room
BOTS=0 node scripts/room-test.mjs 19628 scripts/v14/collision.mjs
~~~

打包脚本默认在项目根目录查找旧版 Windows v1.3.2 独立包，也可用 `--runtime-zip` 指定含运行时与许可证的本地包。

~~~sh
python3 scripts/v14/package-windows.py
~~~
