@echo off
REM Stripe-O-Matic 9000 - Windows starter. Double-click to run.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Download the LTS version from https://nodejs.org, install it, then run this again.
  pause
  exit /b 1
)
echo Installing / updating packages...
call npm install --omit=dev --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  echo npm install failed. Check the internet connection and try again.
  pause
  exit /b 1
)
start "" http://localhost:8080
node server\server.js
pause
