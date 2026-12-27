@echo off
setlocal enabledelayedexpansion
pushd "%~dp0.."
cd ..
echo ==========================================
echo   Project Nova - Model Overlay
echo ==========================================

color 02

set "NODE_PATH=%CD%\tools\Node.js"
if exist "!NODE_PATH!" (
    echo Using local Node.js...
    set "PATH=!NODE_PATH!;%PATH%"
) else (
    echo [INFO] Local Node.js not found, using system Node.js if available.
)

cd "client\overlay"
if not exist "node_modules" (
    echo [INFO] node_modules not found. Installing dependencies...
    call npm install
)

echo Starting overlay...
npm start

popd
pause
