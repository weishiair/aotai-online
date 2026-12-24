@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Aotai Online v1.4.0
pushd "%~dp0" || exit /b 1
if not exist "server\server.js" goto incomplete
if not exist "public\index.html" goto incomplete
if exist "runtime\node.exe" goto portable
where node.exe >nul 2>&1 || goto missing
node.exe "server\server.js" --open
goto stopped

:portable
".\runtime\node.exe" "server\server.js" --open
:stopped
if not errorlevel 1 goto done
echo The game server could not start. See the message above.
goto failed

:incomplete
echo Extract the entire ZIP before launching the game.
goto failed

:missing
echo Use the Windows x64 portable ZIP, or install Node.js 24 from https://nodejs.org/
:failed
pause
popd
exit /b 1

:done
popd
exit /b 0
