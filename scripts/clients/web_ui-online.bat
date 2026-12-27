@echo off
setlocal enabledelayedexpansion
pushd "%~dp0.."
cd ..
echo ==========================================
echo   Project Nova - Web UI
echo ==========================================

color 02

:: Set path to local Node.js if present
set "NODE_PATH=%CD%\tools\Node.js"
if exist "!NODE_PATH!" (
    echo [INFO] Using local Node.js...
    set "PATH=!NODE_PATH!;%PATH%"
)

cd "client"

:: Check whether node_modules exist
if not exist "node_modules\" (
    echo [INFO] node_modules are missing. Installing dependencies...
    call npm install
)

echo Starting Web UI with http-server...
call npm run dev

popd
pause
