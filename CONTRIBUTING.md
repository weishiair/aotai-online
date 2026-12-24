# 一起开发鳌太线

## 第一次启动

接受仓库邀请后，在 GitHub 仓库页面点 **Code → HTTPS** 复制地址。安装 Git 和 Node.js 24，将下面第一行的示例地址换成复制的地址。

```sh
git clone https://github.com/OWNER/aotai-online.git
cd aotai-online
node server/server.js
```

打开终端打印的本机网址，通常是 `http://localhost:8787`。用 Ctrl+C 停服。游戏启动和基础测试都不需要 `npm install`。独立包里的 Windows 运行时另行提供。

## 每个改动开一个分支

先在 Issue 或群里说清楚准备改什么，尤其是多人都要改 `public/js/main.js` 时。下面以修复手机地图为例。确认当前工作已保存并提交，再从最新的 `main` 开始。

```sh
git switch main
git pull --ff-only
git switch -c fix/mobile-map
```

完成后在项目根目录运行以下命令。把示例文件换成这次实际改过的文件。

```sh
node scripts/test-v13.mjs rules room
git status --short
git diff
git add public/js/map-view.js
git diff --cached
git commit -m "修复手机地图的触控定位"
git push -u origin fix/mobile-map
```

在 GitHub 上从该分支向 `main` 发起 Pull Request（PR），写清改了什么、如何验证、哪些还没测。界面改动附前后截图，联机或存档改动说明兼容性。请伙伴看过后再合并。下一次从更新后的 `main` 开新分支。

## 资料与交付

- [AGENTS.md](AGENTS.md) 列出了代码入口和专项测试。使用 AI 开发时，可以让它先读这份指南，再说明任务和验收条件。
- [归途版验收记录](docs/acceptance-v14.md) 包含完整实走、地形重建和 Windows 打包步骤。历史文档提到的本机快照、部分旧测试日志和发行包未随仓库提供。
- 发行压缩包可作为 GitHub Release 附件单独分享。提交前检查本地路径、网络地址、密钥、玩家存档和测试输出。
