@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  BPE needs Node.js 22 or newer. Install it from https://nodejs.org/
  echo.
  pause
  exit /b 1
)
node server.mjs --open
if errorlevel 1 pause
endlocal
