@echo off
setlocal

echo ==========================================
echo   Project Nova - Chatterbox Turbo TTS
echo ==========================================
color 09

set "PROJECT_ROOT=%~dp0.."
set "CHATTERBOX_DIR=%PROJECT_ROOT%\tools\chatterbox"
set "CHATTERBOX_PYTHON=%CHATTERBOX_DIR%\python_embedded\python.exe"
set "NOVA_LAUNCHER=%~dp0chatterbox_tts_server.py"

if not exist "%CHATTERBOX_PYTHON%" (
    echo [ERROR] Portable Chatterbox Python environment was not found!
    echo Expected path: %CHATTERBOX_PYTHON%
    pause
    exit /b 1
)

if not exist "%NOVA_LAUNCHER%" (
    echo [ERROR] Nova-Chatterbox launcher was not found!
    echo Expected path: %NOVA_LAUNCHER%
    pause
    exit /b 1
)

pushd "%CHATTERBOX_DIR%"
if errorlevel 1 (
    echo [ERROR] Chatterbox directory could not be opened.
    pause
    exit /b 1
)

echo Starting Chatterbox Turbo API locally on port 8004...
"%CHATTERBOX_PYTHON%" "%NOVA_LAUNCHER%"
set "SERVER_EXIT_CODE=%ERRORLEVEL%"

popd
pause
exit /b %SERVER_EXIT_CODE%
