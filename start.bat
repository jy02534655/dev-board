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

echo [启动] 服务...
echo.

rem 后端每次运行都强制重启（先结束占用 5180 的旧进程），保证重跑即加载最新代码；
rem 旧进程未随窗口退出（start /b 残留）时也不会再连到旧服务。
echo   - 重启后端（结束旧进程并加载最新代码，127.0.0.1:5180）...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":5180 " ^| findstr /c:"LISTENING"') do (
  taskkill /F /PID %%a >nul 2>nul
)
ping -n 2 127.0.0.1 >nul
start /b "dev-board-server" /d "%~dp0server" cmd /c "npm start"

rem 桌面驱动 desktop-agent（Windows-MCP 常驻 HTTP 服务，随本窗口启停）
netstat -ano | findstr /c:":8000 " | findstr /c:"LISTENING" >nul
if %errorlevel%==0 (
  echo   - 桌面驱动 8000 已在运行，跳过重复启动
) else (
  start /b "desktop-agent-mcp" cmd /c "uvx windows-mcp serve --transport streamable-http --port 8000"
)

echo.
echo --------------------------------------------
echo   后端 API ：http://127.0.0.1:5180（每次运行强制重启，加载最新代码）
echo   前端页面 ：http://localhost:5175
echo   桌面驱动 ：http://127.0.0.1:8000/mcp（Windows-MCP，端口占用即跳过）
echo   关闭本窗口停止前端；后端/桌面驱动为后台子进程，
echo   残留时重新运行本脚本会强制重启后端。
echo --------------------------------------------
echo.

netstat -ano | findstr /c:":5175 " | findstr /c:"LISTENING" >nul
if %errorlevel%==0 (
  echo   - 前端 5175 已在运行，跳过重复启动
  echo.
  pause
) else (
  echo   - 前台启动前端（Vite，默认 5175，占用时自动顺延）...
  cd /d "%~dp0web"
  call npm run dev
  echo.
  echo 前端已退出。按任意键关闭本窗口并结束全部服务。
  pause
)
