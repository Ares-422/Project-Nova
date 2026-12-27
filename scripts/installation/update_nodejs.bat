@echo off
setlocal
pushd "%~dp0..\.."

echo ==========================================
echo   Project Nova - Package Update ^& Repair
echo ==========================================

:: Set path to local Node.js
set "NODE_PATH=%CD%\tools\Node.js"
if exist "%NODE_PATH%" (
    echo [INFO] Using local Node.js...
    set "PATH=%NODE_PATH%;%PATH%"
)

echo.
echo [1/3] Skipping npm self-update (optional)...
:: call npm install -g npm@latest

echo.
echo [2/3] Updating ^& repairing: Overlay client...
pushd "client\overlay"
call npm install
call npm update
call npm audit fix
popd

echo.
echo [3/3] Updating ^& repairing: Web client...
pushd "client"
call npm install
call npm update
call npm audit fix
popd

echo.
echo ==========================================
echo   Update and repair process finished!
echo ==========================================
popd
