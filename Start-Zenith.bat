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
if exist "%~dp0cloudflared.exe" goto :launch_remote
where cloudflared >nul 2>&1
if not errorlevel 1 goto :launch_remote
if exist "%USERPROFILE%\cloudflared.exe" goto :launch_remote

echo [Zenith] cloudflared.exe not found. Downloading latest release...
where curl.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] curl.exe is not available. Please download cloudflared-windows-amd64.exe
    echo manually from https://github.com/cloudflare/cloudflared/releases and place it
    echo in this folder as cloudflared.exe.
    pause
    exit /b 1
)

curl.exe -fsSL -o "%~dp0cloudflared.exe" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
if errorlevel 1 (
    if exist "%~dp0cloudflared.exe" del /f /q "%~dp0cloudflared.exe" >nul 2>&1
    echo.
    echo [ERROR] Failed to download cloudflared.exe.
    echo Check your internet connection or place cloudflared.exe in this folder manually.
    pause
    exit /b 1
)
echo [Zenith] cloudflared.exe downloaded successfully.
echo.

:launch_remote
echo [Zenith] Starting bridge, Cloudflare Tunnel, and pairing QR...
echo.
call npm run remote
if errorlevel 1 (
    echo.
    echo [Zenith] Remote launcher exited with an error.
    pause
    exit /b 1
)

endlocal
