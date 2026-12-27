@echo off
setlocal enabledelayedexpansion
pushd "%~dp0.."
cd ..
echo ==========================================
echo   Project Nova - Start full system
echo ==========================================

:: Set path to local Node.js
set "NODE_PATH=%CD%\tools\Node.js"
if exist "!NODE_PATH!" (
    echo [INFO] Using local Node.js...
    set "PATH=!NODE_PATH!;%PATH%"
)

echo.
echo [1/2] Starting Web UI (http-server)...
pushd "client"
:: Starts http-server in a new, separate window
start "Nova - Web UI" cmd /k "set PATH=!PATH! && npm run dev"
popd

echo.
echo [2/2] Starting Electron app (overlay)...
pushd "client\overlay"
:: Starts Electron in a new, separate window
start "Nova - Electron App" cmd /k "set PATH=!PATH! && npm start"
popd

echo.
echo ==========================================
echo   Both applications have been started!
echo ==========================================
echo This window can now be closed.
echo.
popd
pause
