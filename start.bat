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

netstat -ano | findstr /c:":5180 " | findstr /c:"LISTENING" >nul
if %errorlevel%==0 (
  echo   - 后端 5180 已在运行，跳过重复启动
) else (
  echo   - 后台启动后端（127.0.0.1:5180）...
  start /b "dev-board-server" /d "%~dp0server" cmd /c "npm start"
)

rem 桌面驱动 desktop-agent（Windows-MCP 常驻 HTTP 服务，随本窗口启停）
netstat -ano | findstr /c:":8000 " | findstr /c:"LISTENING" >nul
if %errorlevel%==0 (
  echo   - 桌面驱动 8000 已在运行，跳过重复启动
) else (
  echo   - 后台启动桌面驱动（Windows-MCP streamable-http，127.0.0.1:8000）...
  start /b "desktop-agent-mcp" cmd /c "uvx windows-mcp serve --transport streamable-http --port 8000"
  rem 启动后汇报当前打开的 AI 客户端（进程名 + 窗口名），便于配置目标客户端
  echo   - 当前打开的 AI 客户端窗口：
  powershell -NoProfile -Command "Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object ProcessName, MainWindowTitle | Format-Table -AutoSize" 2>nul
)

echo.
echo --------------------------------------------
echo   后端 API ：http://127.0.0.1:5180
echo   前端页面 ：http://localhost:5175
echo   桌面驱动 ：http://127.0.0.1:8000/mcp（Windows-MCP，随本窗口启停）
echo   本窗口保持运行；关闭本窗口即同时停止前后端与桌面驱动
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
