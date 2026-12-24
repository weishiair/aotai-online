#!/bin/bash
# 鳌太线 · 联机原型 —— macOS 双击启动脚本
# 自动寻找可用的 Node 运行时（系统 node 或本机 Electron 应用的 Node 模式）
cd "$(dirname "$0")"

RUNTIME=""
if command -v node >/dev/null 2>&1; then
  RUNTIME="node"
else
  for app in \
    "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
    "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT" \
    "/Applications/Antigravity.app/Contents/MacOS/Antigravity" \
    "/Applications/QQ.app/Contents/MacOS/QQ"; do
    if [ -x "$app" ]; then RUNTIME="$app"; break; fi
  done
fi

if [ -z "$RUNTIME" ]; then
  echo "未找到 Node 运行时：请安装 Node.js（https://nodejs.org）后重试"
  read -p "按回车退出..."
  exit 1
fi

echo "使用运行时：$RUNTIME"
ELECTRON_RUN_AS_NODE=1 "$RUNTIME" server/server.js
read -p "服务器已停止，按回车退出..."
