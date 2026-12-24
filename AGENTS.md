# 鳌太线 · AI 开发指南

本文件适用于整个仓库。先看 [README](README.md) 了解玩法，再按任务查 [归途版验收记录](docs/acceptance-v14.md)。当前主线为 v1.4.0，版本见 `package.json`。根目录的 `PLAN*.md` 和 `docs/HANDOFF_V13.md` 是历史资料，遇到冲突时核对现行代码和测试。

## 从哪里改

| 任务 | 入口和约束 |
| --- | --- |
| 页面、交互、渲染 | `public/index.html` 加载 `v13.css`、`return.css` 和 `js/main.js`。HUD 在 `public/js/hud-v13.js`，地图在 `map-view.js`，场景在 `world.js`。带 v13 的文件仍在使用。 |
| 装备、难度和生存 | `public/shared/catalog.js` 定义模式、价格、重量和版本。离线和联机都使用 `public/shared/room.js` 的 Room。共享规则保持可在 Node 和浏览器中运行，避免依赖 DOM 或浏览器存储。 |
| 联机 | 对照 `public/js/net.js`、`server/server.js` 和共享 Room 修改。由服务端校验请求，注意重复请求、断线恢复及旧局消息。变更握手时检查协议、地图和规则版本。 |
| 存档、路线和结局 | 看 `public/shared/saves.js`、`progress.js` 和 `mountain.js`。归途版到湖后继续下山，在值守站报平安才通关。`public/classic/` 为 v1.3 旧档保留，避免误改或覆盖旧存档。 |

## 启动与验证

在仓库根目录使用 Node.js 24。启动和基础测试无须安装 npm 依赖。

- `node server/server.js` 启动，访问终端打印的网址。可设 `PORT` 和 `BOTS=0`。测试存档时保持浏览器配置、主机名和端口一致。
- 改代码后运行 `node scripts/test-v13.mjs rules room`，覆盖共享规则、地形和联机。脚本名沿用 v13。
- 改平衡时加跑 `node scripts/test-v13.mjs matrix`。改界面、存档或交互时用 `node scripts/test-v13.mjs browser`，并检查桌面、窄屏和触控。浏览器测试需要 Chrome，设置 `PLAYWRIGHT_PATH` 指向 Playwright 的 `index.mjs`。
- `node scripts/test-v13.mjs all` 包含以上各组和长体验测试。完整自动实走另见验收记录。看汇总里的 `FAIL` 和 `UNTESTED`，交付时说明实测范围、失败和未测项。

## 提交前

- 先看 `git status`，保留他人改动。按 [协作说明](CONTRIBUTING.md) 分支开发，检查差异后只提交本次任务涉及的文件。测试会写入 `docs/tests/` 和截图目录，注意区分本次输出与已有验收记录。
- 保留 `public/art/`、`public/shared/*.bin` 和 `public/vendor/` 的运行资源。地形变更按验收记录中的顺序在副本中重建，检查生成差异。保留高程数据署名和虚构场景提示。
- 项目自有程序代码适用 [GPL-3.0-only](LICENSE)。引入第三方代码或素材前核对许可，更新[素材与第三方声明](THIRD_PARTY_NOTICES.md)，并检查发行包是否保留所需声明。
- 改变操作、玩法或启动方式时同步 README。发布包、缓存、私有配置、真实玩家数据和含本机信息的日志留在本地。
