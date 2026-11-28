
@echo off
title My Website Launcher

cd /d "%~dp0"

echo Starting your website...

if not exist "node_modules" (
    echo Installing required files...
    call npm install
)

start "" http://localhost:4321/

call npm run dev

pause
