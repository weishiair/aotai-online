# v1.2.2 山路偶遇

## 开发记录

原来小岚在计时结束后出现在领队前方约三秒路程处，沉浸难度约 20 个场景单位。背景行者走到终点还会传回塘口。现在离线和联机使用同一套选点规则。

- 房间从前方路线上找视野外、山脊后或视距外的位置。每个候选点都要避开所有还在行程中的玩家，至少相距 24 个场景单位。没有合适位置就等一秒再试，保留本次事件机会。太阳事件无需生成物体。
- 位置包附带游戏内虚拟镜头的位置、方向和视角，仅由房间用于选点。缺少视角数据或超过 650 毫秒没有更新时，保守地选远点。无需访问设备摄像头。
- 远方的小岚会迎面走来，房间和客户端按同一时间、路线和速度计算位置。远处事件根据路程延长可救援时间。三名背景行者走到两端后折返。
- 人物在距离 155 到 109 之间逐渐显现，名字在 82 到 48 之间显现。求助事件在首次接收后的 0.85 秒内平滑显示，含人物、灯光和标记。获救后的行者沿用距离过渡。真人队友的求救信号保持原规则。

## 实测

- [三档路线抽样及规则测试](tests/v122-cases.txt)覆盖 654 组路线位置与难度组合。其中 493 组能在显示范围内找到视野外或有遮挡的位置，161 组选择远处。单独验证了多人视野冲突时延后、重新选点、过期视角及两端折返。
- [双端 Chrome 联机](tests/v122-sight.txt)中桌面看前方，模拟手机回头看。两端收到同一个事件和相同坐标，首次观测距离约 161.5，两边人物都未显示。将观察者移动到附近后，确认行者沿路前进，约 0.85 秒走了 1.81 个场景单位。另用测试行者测量远近过渡及真人材质隔离。[查看走近后的画面](screens/approach-v122.jpg)
- [救援回归](tests/v122-recovery.txt)检查两类独行救助、联机起身与致谢、行走和中途加入。获救者可能走出初始区域的视距，测试将第三位观察者移到附近再比较位置。
- [浏览器回归](tests/v122-browser.txt)覆盖三档加速通关、真实键盘走至首营、触屏救援、滑坠和重跑。[协议回归](tests/v122-network.txt)覆盖并发救援、模式隔离和结算。[解压测试](tests/v122-packages.txt)在 macOS 使用 Node 24 启动两包中的服务端。

## 范围与限制

共享遮挡检测使用地形高度，不依赖植被或独立的岩石模型。快速转向和网络延迟可能让事件抵达时的视角与选点时不同，此时有短暂渐显过渡。联机实测为同机多浏览器，未在 Windows、Linux 或跨设备 Wi-Fi 上复测。

## 复测

浏览器测试须准备 Chrome 和 Playwright。可用 PLAYWRIGHT_PATH 指定 Playwright 的 index.mjs。

```sh
node scripts/test-encounters.mjs
node scripts/room-test.mjs 19404 scripts/test-encounters-browser.mjs
BOTS=0 node scripts/room-test.mjs 19402 scripts/test-recovery.mjs
node scripts/room-test.mjs 19403 scripts/test-client.mjs scripts/test-online.mjs
BOTS=0 WEATHER_CTRL=1 node scripts/room-test.mjs 19408 scripts/test-browser.mjs scripts/test-falls-browser.mjs
```
