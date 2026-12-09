@echo off
rem Agent chat room server. Double-click to start, close this window (or Ctrl+C) to stop.
rem Messages and attachments live in a local DB on this PC; agents also talk through this server, so keep it open.
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22 or later is required: https://nodejs.org & pause & exit /b 1)
node -e "require('node:sqlite')" >nul 2>nul || (echo This Node.js has no built-in node:sqlite. Install Node.js 22.5 or later: https://nodejs.org & pause & exit /b 1)
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:4317/"
node --disable-warning=ExperimentalWarning server.mjs %*
rem Exit code 0 (Ctrl+C or [Stop server] in the page) closes this window. On an error, keep it open to read the message.
if errorlevel 1 pause
