@echo off
setlocal
cd /d "%~dp0"
title dev-board Launcher

echo.
echo ============================================
echo   dev-board one-click launcher
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] node not found. Install Node.js 22.5+ first.
  pause
  exit /b 1
)

rem Data layer uses node:sqlite, requires Node.js 22.5+
for /f "delims=" %%v in ('node -p "process.versions.node"') do set "NODE_VER=%%v"
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a > 22 || (a === 22 && b >= 5) ? 0 : 1)"
if errorlevel 1 (
  echo [ERROR] Node.js %NODE_VER% detected. dev-board requires Node.js 22.5+ because the data layer uses node:sqlite.
  echo        Please install Node.js 22.5+ and run this script again.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm not found. Check Node.js installation.
  pause
  exit /b 1
)

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] python not found. Python 3 is required for library writes/sync.
  pause
  exit /b 1
)
python -c "import sys; sys.exit(0 if sys.version_info.major >= 3 else 1)" >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python 3 required. Library writes, sync and regression scripts depend on it.
  pause
  exit /b 1
)

if not exist "%~dp0server\node_modules" (
  echo [SETUP] Installing server dependencies...
  call npm --prefix "%~dp0server" install
  if errorlevel 1 ( echo [ERROR] Server dependency install failed & pause & exit /b 1 )
)
if not exist "%~dp0web\node_modules" (
  echo [SETUP] Installing web dependencies...
  call npm --prefix "%~dp0web" install
  if errorlevel 1 ( echo [ERROR] Web dependency install failed & pause & exit /b 1 )
)

rem All services are managed by the Node launcher:
rem   - every run force-restarts backend / MCP / web (latest code)
rem   - closing this window / Ctrl+C / web exit stops everything
node start-all.mjs
echo.
echo All services stopped. Press any key to close this window.
pause
