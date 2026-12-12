@echo off
chcp 65001 >nul
title Holo Foil - Dev Server

rem 透過根目錄的 Vite 本機伺服器開啟，讓外部 ES module 可以正常載入。
set "PROJECT_DIR=%~dp0.."
cd /d "%PROJECT_DIR%"

where npm >nul 2>nul
if errorlevel 1 (
  echo.
  echo  [X] Node.js / npm not found. Install Node.js 18+ and run this again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo.
  echo  [1/2] First run - installing project packages...
  echo.
  call npm install
  if errorlevel 1 (
    echo.
    echo  [X] npm install failed - see messages above.
    pause
    exit /b 1
  )
)

echo.
echo  Starting local server and opening Holo Foil.
echo  Close this window to stop the server.
echo.
call npm run dev -- --open /holo-effect/
pause
