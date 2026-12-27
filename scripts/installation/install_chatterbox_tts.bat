@echo off
setlocal

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install_chatterbox_tts.ps1" %*
set "INSTALL_EXIT_CODE=%ERRORLEVEL%"

if not "%INSTALL_EXIT_CODE%"=="0" (
    echo.
    echo Chatterbox TTS installation failed. Review the error above.
    pause
)

exit /b %INSTALL_EXIT_CODE%
