@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title Zenith Remote Bridge

echo ==================================================
echo   Zenith - Remote Antigravity Control Launcher
echo ==================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js ^(18+^) is not installed or not on PATH.
    echo Please install Node.js LTS from https://nodejs.org/ and run Start-Zenith.bat again.
    echo.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [Zenith] Installing Node.js dependencies...
    call npm install
    if errorlevel 1 (
        echo.
        echo [ERROR] npm install failed. Check your internet connection and try again.
        pause
        exit /b 1
    )
)

if not exist "dist\bridge.js" goto :build_project
if not exist "dist\start-remote.js" goto :build_project
goto :check_cloudflared

:build_project
echo [Zenith] Building TypeScript bridge...
call npm run build
if errorlevel 1 (
    echo.
    echo [ERROR] npm run build failed.
    pause
    exit /b 1
)

:check_cloudflared
echo [Zenith] Verifying cloudflared binary ^(SHA256 checked on download^)...
node scripts\ensure-cloudflared.mjs
if errorlevel 1 (
    echo.
    echo [ERROR] cloudflared setup/verification failed.
    pause
    exit /b 1
)

:launch_remote
echo [Zenith] Starting bridge, Cloudflare Tunnel, and single-use pairing QR...
echo.
call npm run remote
if errorlevel 1 (
    echo.
    echo [Zenith] Remote launcher exited with an error.
    pause
    exit /b 1
)

endlocal
