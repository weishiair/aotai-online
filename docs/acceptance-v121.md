# 鳌太线 v1.2.1 开发与验收报告

2026 年 12 月 23 日 · macOS · Node.js 24.24.0 · Chrome 159 · Playwright

[原计划逐项验收](acceptance-v1.md) · [地形与路线](acceptance-v11.md) · [风景与画质](acceptance-v12.md) · [启动与玩法](../README.md)

## 键鼠和触屏

- 桌面默认隐藏摇杆、跳跃和疾跑。触屏笔记本初始有精确指针时采用键鼠布局。触摸后显示触控，按键、移动或点击鼠标、滚轮操作后收起并清空残留方向和疾跑。文本框内输入不触发切换。屏幕宽度只决定布局。
- 扎营、热食、头灯、路标和行程等共用功能仍可点选。宽度至少 960 像素且高度超过 500 像素的桌面显示七组键位。首次触摸共用工具栏时等点击到达后再切换布局。
- 在 Chrome 模拟带十点触控和精确指针的电脑、390×844 手机。实测手指点稳步、摇杆和疾跑同时按住、键盘接管、再次触摸、鼠标移动、滚轮与窗口缩小。实际桌面 Chrome 另从 8788 正式入口进入独行，走动并打开指南。

[桌面画面](screens/desktop-v121.jpg) · [手机画面](screens/touch-v121.jpg) · [输入和碰撞日志](tests/v121-features.txt) · [正式入口](tests/v121-live.txt)

## 岩石与落脚

- `public/js/rock-collision.js` 按 8×8 场景单位分区，复用实际几何三角形和实例变换。人物半径 0.28，地面可跨步高度 0.30，水平位移拆为最长 0.12 的子步。走路、疾跑、滑倒与滚动共用检测。斜撞时尝试沿边移动。镜头从肩部向机位检查岩面，贴得太近时暂时隐藏本地模型，离开后恢复。
- `terrain.js` 和 `world.js` 将较大的路边石放入不会随画质抽稀的批次。小碎砾保留为装饰。石顶落脚接入远端队友、脚步和手杖。下高台会触发原有的腾空和落地风险。
- 流畅档下检查 8,552 个大石及岩壁实例和 32 个湖岸实例，另有较大的路边碎石。主路和岔路中心线按不超过 0.2 单位间距检查 29,923 步，阻断 0。对 48 处实际高石做 152 次多方向接近，未发现人物中心低于支撑面，152 条相机线均收回，48 处石顶落地和起跳通过。另用已知尺寸的直壁独立验证大步撞墙、镜头距离、离开边缘和高处跌落。

[万仙阵实测](screens/rocks-v121.jpg) · [测试代码](../scripts/test-rocks.mjs) · [移动规则](../public/shared/movement.js)

## 联机与救援

`motion-buffer.js` 按发送间隔插值，远端画面保留 150 毫秒缓冲。自己操作立即响应，施救读取最近收到的位置。远方队友保留地图位置，正常人物在距离超过 220 时停止精细绘制，进入 200 内恢复，倒地求救除外。指南显示 FPS、最慢帧、最近一次往返耗时。

本机回环 WebSocket，1440×900，恒速队友每 120 毫秒发位置。每组预热后统计 240 帧，指标为一名队友屏幕中模型沿世界 X 轴的速度标准差，单位为场景单位每秒。波动越小，匀速行走越平滑。

| 场景 | 旧版 | 插值后兼容旧时间格式 | 最终版带时间戳 |
|---|---:|---:|---:|
| 一名近处队友的速度标准差 | 1.42 | 0.04 | 0.02 |
| 六名近处队友中一人的速度标准差 | 1.43 | 0.04 | 0.01 |
| 仅三名远处背景行者时每帧平均绘制调用 | 435.54 | 376.81 | 379.99 |

三次运行各组平均帧间隔均约 16.67 毫秒。最终版联机平均往返 0.34 至 0.36 毫秒。测试显示角色位移更平滑，无法据此推算真实 Wi-Fi、跨城网络或其他显卡的帧率。若整幅画面卡顿，先对比画质档位和最慢帧。若画面平稳但队友跳动，观察往返延迟是否突然增大。独立 Linux 主机可以分担房主的服务端工作，绘图仍由各玩家浏览器负责，公网链路还可能增加延迟。

[旧版](tests/v121-before.txt) · [兼容回放](tests/v121-after.txt) · [最终版](tests/v121-perffinal.txt) · [基准代码](../scripts/test-multiplayer-perf.mjs)

`shared/stories.js`、`shared/room.js`、`js/travellers.js` 和服务端将获救后的行程与求助事件分别同步。旅人用约 1.3 秒站起来，面向救助者致谢，约 4 秒后向前走，到下一营地或湖岸休息。在目的地停留至少 90 秒后，玩家走远才回收本地模型。真人队友获救后在原地恢复操作。

独行分别注入小岚与灯光事件，验证一次扣餐、起身、致谢、离开与重跑。在线两名玩家等待真实事件，由一人按 F 施救，第三人随后加入。事件结束后旅人已走约 20 个场景单位，三个客户端预热后位置差小于 0.05。三人并发救援、断线、重复请求、模式隔离和队员撤离另做协议回归。

[起身致谢](screens/rescued-thanks.jpg) · [自行前行](screens/rescued-walk.jpg) · [救援实测](tests/v121-features.txt) · [联机协议](tests/v121-netfinal.txt)

## 玩法与打包回归

- 三档加速时钟回放均按序经过 14 个航点并回到湖岸。风景漫游 7 分 39 秒，沉浸穿越 22 分 52 秒，极境挑战 51 分钟。实时键盘另走到首营地。双端触屏救援、滑坠重伤、稳步止滑、扎营养伤、撤离、纪念卡下载和重跑通过。连续七轮重跑后场景对象、几何和纹理数量稳定。
- 三种策略各 144 组共 432 组纯规则回放。不使用热食和扎营的 A 策略 133 组到湖，另 11 组倒地。B、C 各 144 组全到湖。结果与原矩阵逐字节相同。纯规则回放不加载 Three.js，岩石另由浏览器验证。
- Windows x64 便携包校验压缩包 CRC、启动脚本、Node.exe SHA-256 和许可文件。Linux 包需要系统 Node.js 24。两包解压后比对全部运行文件，分别在 macOS 用 Node 启动，通过延迟回执、重发、重跑旧消息、断线回退和旧地图拒绝测试。临时测试房间已关闭。正式房间 8788 重启时没有在线连接，旧内存名录随进程清空。

[浏览器回归](tests/v121-regress.txt) · [滑坠与生存](tests/v121-game.txt) · [路线及场景](tests/v121-routes.txt) · [策略矩阵](tests/v121-matrix.txt) · [打包回归](tests/v121-packages.txt)

## 已知限制

- 未在原生 Windows、Linux、实体触屏电脑或多台 Wi-Fi 设备上测试。没有发布到外部主机。Linux 包适用于可信网络的自建房间。
- 人物按脚底中心和前侧轮廓采样，岩石按顶面处理，不能钻过悬岩下方。手杖、背包和摔倒时伸出的肢体可能局部穿插。小砾石与装饰性路标未做独立刚体。客户端负责岩石碰撞，服务端没有物理反作弊。
- 远端显示缓冲增加约 150 毫秒视觉延迟，连续丢包或长时间卡帧仍会造成停顿。刷新会重新出发，房间重启不保留行程或名录。

## 复测命令

在项目根目录执行。浏览器用例需要 Chrome 和 Playwright，可通过环境变量 PLAYWRIGHT_PATH 指向本机 Playwright 的 index.mjs 文件。

```sh
node scripts/sanity.mjs && node scripts/check-route.mjs
node scripts/test-gameplay.mjs && node scripts/test-falls.mjs
node scripts/scenarios.mjs && node scripts/matrix.mjs
node scripts/room-test.mjs 19392 scripts/test-client.mjs scripts/test-online.mjs
BOTS=0 node scripts/room-test.mjs 19380 scripts/test-rocks.mjs scripts/test-input.mjs scripts/test-recovery.mjs
BOTS=0 WEATHER_CTRL=1 node scripts/room-test.mjs 19378 scripts/test-browser.mjs scripts/test-falls-browser.mjs
node scripts/room-test.mjs 19385 scripts/test-multiplayer-perf.mjs
node scripts/room-test.mjs 19386 scripts/test-receipts.mjs
```
