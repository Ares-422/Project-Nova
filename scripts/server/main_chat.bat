@echo off
setlocal enabledelayedexpansion
pushd "%~dp0.."
cd ..
echo ==========================================
echo   Project Nova - Main Chat
echo ==========================================

if not exist ".venv\Scripts\activate.bat" (
    echo [ERROR] Virtual environment not found.
    pause
    exit /b 1
)

echo Activating virtual environment...
call .venv\Scripts\activate.bat

echo Starting Main Chat...
python server\main_chat.py

popd
pause
