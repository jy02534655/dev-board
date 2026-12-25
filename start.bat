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

rem 数据层使用 node:sqlite，需要 Node.js 22.5+（主版本 22 或更高）
for /f "delims=" %%v in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%v"
if %NODE_MAJOR% LSS 22 (
  echo [错误] 当前 Node.js 主版本为 %NODE_MAJOR%，dev-board 需要 Node.js 22 或更高（数据层 node:sqlite）
  echo        请运行: nvm use 22.23.1   （或安装 Node.js 22+）后重新执行 start.bat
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

echo.
echo --------------------------------------------
echo   后端 API ：http://127.0.0.1:5180
echo   前端页面 ：http://localhost:5175
echo   本窗口保持运行；关闭本窗口即同时停止前后端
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
