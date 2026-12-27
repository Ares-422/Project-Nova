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

:: Check whether the local libraries (three.js, VRM, font, particle VFX,
:: avatar VFX schema) are installed. Everything runs offline from
:: client\node_modules - only the installation needs the internet.
if not exist "node_modules\three\build\three.module.js" goto :install
if not exist "node_modules\@pixiv\three-vrm\lib\three-vrm.module.js" goto :install
if not exist "node_modules\@fontsource\oxanium\files\oxanium-latin-400-normal.woff2" goto :install
if not exist "node_modules\three.quarks\dist\three.quarks.esm.js" goto :install
if not exist "node_modules\zod\index.js" goto :install
goto :start

:install
echo [INFO] Libraries are missing or incomplete. Installing (one-time, internet required)...
call npm install
if %errorlevel% neq 0 (
    echo [ERROR] npm install failed. Check the internet connection.
    popd
    pause
    exit /b 1
)

:start
echo Starting Web UI with http-server...
call npm run dev

popd
pause
