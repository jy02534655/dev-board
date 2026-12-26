@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title dev-board 一键启动

echo.
echo ============================================
echo   dev-board 一键启动（单窗口）
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 node，请先安装 Node.js 22 或更高版本
  pause
  exit /b 1
)

rem 数据层使用 node:sqlite，需要 Node.js 22.5+
for /f "delims=" %%v in ('node -p "process.versions.node"') do set "NODE_VER=%%v"
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a > 22 || (a === 22 && b >= 5) ? 0 : 1)"
if errorlevel 1 (
  echo [错误] 当前 Node.js 版本为 %NODE_VER%，dev-board 需要 Node.js 22.5 或更高（数据层 node:sqlite）
  echo        请安装 Node.js 22.5+ 后重新执行 start.bat
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 npm，请检查 Node.js 安装
  pause
  exit /b 1
)

where python >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 python，资料库写入/同步与回归脚本需要 Python 3
  pause
  exit /b 1
)
python -c "import sys; sys.exit(0 if sys.version_info.major >= 3 else 1)" >nul 2>nul
if errorlevel 1 (
  echo [错误] 需要 Python 3（资料库写入/同步与回归脚本依赖）
  pause
  exit /b 1
)

if not exist "%~dp0server\node_modules" (
  echo [准备] 安装后端依赖...
  call npm --prefix "%~dp0server" install
  if errorlevel 1 ( echo [错误] 后端依赖安装失败 & pause & exit /b 1 )
)
if not exist "%~dp0web\node_modules" (
  echo [准备] 安装前端依赖...
  call npm --prefix "%~dp0web" install
  if errorlevel 1 ( echo [错误] 前端依赖安装失败 & pause & exit /b 1 )
)

rem 服务启停统一交给 Node 管理器：关闭窗口 / Ctrl+C / 前端退出 → 全部服务自动停止
node start-all.mjs
echo.
echo 全部服务已停止。按任意键关闭本窗口。
pause
