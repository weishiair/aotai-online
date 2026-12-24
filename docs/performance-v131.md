# v1.3.1 进场卡顿专项复测

用户环境为 Windows、Edge、RTX 4060、2K 屏幕，画质按高档复测。本轮机器为 macOS、Apple M4、Chrome 无头模式，WebGL 报告 ANGLE Metal。**未在 Windows 4060 上测量，无法确定该机持续卡顿的唯一原因。** 本轮是性能专项，未覆盖全套 v1.3 玩法验收。

## 复现和修改

- 旧的测试先等待 30 帧。新脚本单独记录出发后的第一次主相机 render 调用耗时。v1.3.1 在采购页空闲时提前创建出生地形、编译着色器、试绘和生成小地图。耗时部分前移，未计算整个页面加载时间。如果预热被跳过或尚未完成，进场仍可能出现长帧。
- 旧版使用场景模块时漏传相机，并把以模拟秒计的 NPC 起始时刻按旧格式读取。测试固定晴天并推进至 43 秒，再正常跨过小岚出现时刻。旧版人物坐标变为 NaN，持续抛错，连续两次采样渲染帧号停在 104。新版采样帧号从 192 到 283，人物位置有效。另验 NPC 结束行走及比例切换。见[旧记录](tests/v131/early-old.log)和[新记录](tests/v131/early-new.log)。
- 删除重复的联机 init 分发与离线 tick。保留最近营地实时点光和远处辉光，减少 HUD 背景模糊。地图打开时底层主相机约每秒绘制 10 次，地图动画约 30 次，模拟和网络继续。请求高性能 WebGL 设备，实际分配由系统和浏览器决定。
- 自动模式维持当前画质，3D 像素上限为 2560×1440 的像素总数。跳过第一个采样窗口，连续两个一秒窗口均低于 52 FPS 且各至少三帧耗时超过 19 ms 时下降。持续稳定 12 个窗口后逐级恢复。支持固定原比例及 75%。同一浏览器和地址下切换比例后刷新并继续，已验证保留设置。

## 对照

Chrome 每个场景采样 180 个 requestAnimationFrame 间隔。行走按住 W，转向通过测试脚本改变相机朝向。首次渲染是 JS 调用时长，不能等同显卡完成时间、点击到可玩时间或整局帧率。各次独立运行的天气可能不同。

| 场景 | v1.3.0 | v1.3.1 |
|---|---:|---:|
| 2K 高画质，采购页等 1.6 秒，出发后首次渲染 | 207.7 ms | 9.0 ms |
| 2K 高画质，未额外等待，出发后首次渲染 | 204.1 ms | 8.8 ms |
| 2K 出生、行走、转向、开图，帧间隔 P95 | 16.7–16.8 ms | 16.7–16.8 ms |
| 2K 打开地图期间，主相机绘制次数 | 181 | 28 |
| 4K 窗口行走，帧间隔 P95 | 33.3 ms | 16.7 ms |

2K 持续帧率均接近本机 60 Hz 刷新上限。4K 的新版 3D 画面自动限至 2560×1440，旧版为原生 3840×2160，新版出生阶段仍记录到一次 83.3 ms 长帧。4K 数据体现降低渲染分辨率的效果，不应推断同等画质下帧率翻倍。

[2K 旧版](tests/v131/before.txt) · [2K 新版](tests/v131/after.txt) · [新版联机](tests/v131/afterOnline.txt) · [快速出发旧版](tests/v131/fast-19471.log) · [快速出发新版](tests/v131/fast-19472.log) · [4K 旧版](tests/v131/before4.txt) · [4K 新版](tests/v131/after4.txt)

## 回归与分发

已有测试入口中规则及房间 5 组、浏览器 4 组均正常退出。部分旧脚本会把空字段也记作 PASS，例如搭帐状态和联机人数，因此不以此证明相关玩法全部通过。新脚本明确断言移动、地图、持续渲染、NPC 事件及比例切换。复测在隔离副本执行，避免覆盖旧报告。见[规则与房间](tests/v131/rules-room-summary.txt)和[浏览器](tests/v131/browser-summary.txt)。

从根目录执行以下命令。浏览器脚本需要设置 PLAYWRIGHT_PATH，使用已安装的 Chrome，或在安装 Edge 的环境中指定 BROWSER_CHANNEL=msedge。设置 ONLINE=1 切换到联机，WIDTH 和 HEIGHT 可调整窗口，SHOP_MS=0 可测快速出发。

```sh
node scripts/v13/test-render-budget.mjs
CHECK_FIX=1 node scripts/room-test.mjs 19475 scripts/v13/test-render.mjs
ONLINE=1 node scripts/room-test.mjs 19476 scripts/v13/test-render.mjs
```

Windows x64 便携包沿用旧版 Node 运行时和许可文件。已核对 ZIP 完整性、运行时和源码逐文件一致性，在 macOS 使用本机 Node 启动[解压后的联机版本](tests/v131/windows-package-smoke.txt)。未运行 Windows 批处理或 node.exe。保留存档规则版本 1.3.0 和协议 2。

ZIP SHA-256 为 `4e6d9dbe4aa3e79d2c475008ed440e6784c8946878c1bd8f8eb8131021ab45f1`。
