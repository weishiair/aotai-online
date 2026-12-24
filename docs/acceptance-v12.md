# 鳌太线 v1.2 · 秦岭秘境验收报告

2026 年 12 月 23 日 · macOS · Node 24.24.0 · Chrome、Playwright 与本机 WebSocket

[启动与操作](../README.md) · [地形精度和来源](acceptance-v11.md) · [房间规则与协议](acceptance-v1.md)

## 飞机梁下方的山谷

旧版的两层水平云面在固定高度横穿山坡，形成了像水岸的直线。v1.2 移除了这两层几何体。标准及以上档位沿相机视线分段计算水汽和散射，雾团随海拔、风向和时间变化，坡面与林带能透过薄雾显现。流畅档保留随距离变化的远雾。下图与[旧版山谷](screens/valley-v11.jpg)采用相同路线位置和视角。

![飞机梁下望山谷](screens/valley-v12.jpg)

## 美术与渲染

- [山石和树林](../public/js/terrain.js)按高度、坡向、坡度及岩面裂隙分配积雪、苔藓和草甸。九重石海增加沿等高线排列的岩壁。[林地](screens/woods-v12.jpg)加入倒木、落叶、低矮灌木和树冠透光。[山脊](screens/cliffs-v12.jpg)和[雪峰](screens/summit-v12.jpg)采用不同的岩面着色。
- [山体光照](../public/js/alpine.js)共用随包分发的遮蔽和材质数据，新增约 3 MiB。重建两张纹理后逐项核对摘要相同。[晨光](screens/sunrise-v12.jpg)、[日落](screens/dusk-v12.jpg)、[月夜](screens/moon-v12.jpg)和[远处营火](screens/campfire-v12.jpg)使用游戏时钟。风雪临近时起伏的[云墙](screens/front-v12.jpg)随预警倒计时靠近，进入[风雪](screens/snowstorm-v12.jpg)后由近景飞雪接替。
- [大爷海](screens/lake-v12.jpg)沿用原有湖岸地形。高画质与极致在湖边使用[镜像相机](../public/js/reflection.js)，裁掉湖面下方的场景和文字标牌。水面离开视野时停止绘制倒影，远离湖区或切低档时释放纹理。近岸颜色较浅，湖心呈深蓝色。
- 按 P 进入观景时，主镜头隐藏标牌，保留风雪警报。画质可在出发页或[指南](screens/phone-quality-v12.jpg)中调整，刷新后保留选择。游戏进度仍在刷新时重置。

![从雪岸望向大爷海](screens/reflection-v12.jpg)

## 性能与测试结果

[联机行走测试](tests/v12-perf.txt)在 1440×900 桌面视口、高画质、默认背景行者配置下记录。站立与按住 W 前进各取 180 个帧间隔，中位数均为 16.7 毫秒，P95 分别为 16.8 和 16.7 毫秒，均无超过 33.5 毫秒的样本。

[同机位湖岸测试](tests/v12-scenery.txt)在 1280×768、设备像素比 1 的离线页面执行。各档预热后各取 120 个浏览器动画帧间隔，中位数约 16.7 毫秒，均未超过 33.5 毫秒。表中三角形只统计主镜头，测得的帧间隔涵盖倒影绘制。

| 画质与实拍 | 设备像素比上限 | 阴影图边长 | 雾采样次数 | 倒影图边长 | 主镜头三角形 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [流畅](screens/shore-0-v12.jpg) | 1 | 关闭 | 0 | 关闭 | 284234 |
| [标准](screens/shore-1-v12.jpg) | 1.25 | 1024 | 3 | 关闭 | 309936 |
| [高画质](screens/shore-2-v12.jpg) | 1.65 | 2048 | 6 | 384 | 342894 |
| [极致](screens/shore-3-v12.jpg) | 2 | 3072 | 12 | 768 | 360326 |

- 六次切换画质后，返回相同档位的纹理计数一致。离开湖区后倒影纹理释放。触屏模拟验证了初始档位、点选、像素比和横竖屏切换。上述场景无 WebGL 错误。
- [六个地形视点](tests/v12-mountain.txt)共抽查 6799 个三角形重心，脚下碰撞与地表网格差值小于 0.0001 个场景单位。七级分辨率未发现未配对内边或翻面。[主线](tests/v12-route.json)长约 43.51 公里，长宽高都沿用 1∶8 缩尺。
- [浏览器流程](tests/v12-browser.txt)覆盖桌面和模拟触屏双人同行、营地、救援、结算、重开、纪念卡。漫游实际按键行走至首营地。三种模式用加速时钟与自动控制沿途通过全部 14 个航点，漫游用时 7 分 39 秒，沉浸 22 分 52 秒，极境 51 分钟。连续重置 7 次，后期场景对象和渲染资源计数稳定。
- [联机回归](tests/v12-online.txt)覆盖模式隔离、赠送、库存、组队、扎营、三人并发救援和重复结算。[消息回执](tests/v12-receipts.txt)覆盖重放、旧局消息、旧地图拒绝和离线回退。[跌倒实测](tests/v12-falls.txt)覆盖极境触屏救援、沉浸止滑与养伤。[四种帧率回放](tests/v12-footing.txt)及[晴天主路回放](tests/v12-gameplay.txt)通过。

## 复测与限制

启动游戏不依赖 Playwright。下列浏览器测试需要另备 Chrome 和 Playwright，可将 PLAYWRIGHT_PATH 设为 Playwright 的 index.mjs 绝对路径。从项目根目录执行。定位和时间控制仅注入测试浏览器的临时响应。

```sh
node scripts/bake-v12.mjs
BOTS=0 node scripts/room-test.mjs 19662 scripts/test-mountain.mjs
BOTS=0 node scripts/room-test.mjs 19661 scripts/test-scenery.mjs
node scripts/room-test.mjs 19666 scripts/measure-browser.mjs
BOTS=0 WEATHER_CTRL=1 node scripts/room-test.mjs 19663 scripts/test-browser.mjs scripts/test-falls-browser.mjs
BOTS=0 node scripts/room-test.mjs 19667 scripts/test-receipts.mjs
node scripts/room-test.mjs 19665 scripts/test-client.mjs scripts/test-online.mjs
```

本次使用本机浏览器、触屏模拟和回环网络。未覆盖实体手机、跨设备弱网、长时间发热或所有显卡。帧间隔受浏览器刷新率限制，未测首次编译时的峰值开销。低档水面以天空色近似反射。远山轮廓、植被、积雪、岩壁和湖岸包含美术创作，独立景物没有逐个实体碰撞。原有高程、行走、滑坠、生存和联机规则保持不变。游戏地图不可用于现实导航。
