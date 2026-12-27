@echo off
setlocal enabledelayedexpansion
pushd "%~dp0.."
cd ..
echo ==========================================
echo   Project Nova - LLM CLI
echo ==========================================

if not exist ".venv\Scripts\activate.bat" (
    echo [ERROR] Virtual environment not found.
    pause
    exit /b 1
)

echo Activating virtual environment...
call .venv\Scripts\activate.bat

echo Starting LLM CLI interface...
python server\process\llm_funcs\cli\llm_scr.py

popd
pause
