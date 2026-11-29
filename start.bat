@echo off
rem Build if needed, then serve Bumva on http://localhost:8720 and open it.
cd /d "%~dp0"
where npm >nul 2>nul || (echo Install Node.js 22 or newer from https://nodejs.org, then run this again. & pause & exit /b 1)
if not exist node_modules call npm ci || exit /b 1
if not exist dist\index.html call npm run build || exit /b 1
start "" http://localhost:8720/
call npm run preview -- --strictPort
