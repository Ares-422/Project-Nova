@echo off
setlocal EnableDelayedExpansion

set "SERVICE_NAME=CPMI Shell"
rem %~dp0 = directory of this .bat file (project root) including the trailing backslash.
set "PROJECT_ROOT=%~dp0"
set "SERVICE_DIR=%PROJECT_ROOT%services\CPMI"
set "PYTHON_EXE=%PROJECT_ROOT%.venv\Scripts\python.exe"
set "SCRIPT=%PROJECT_ROOT%services\CPMI\main.py"

call :run_service
endlocal
exit /b !ERRORLEVEL!

:run_service
    echo.
    echo [%date% %time%] Starting %SERVICE_NAME%...
    echo -----------------------------------------------

    if not exist "%PYTHON_EXE%" (
        echo [ERROR] Python executable not found:
        echo         %PYTHON_EXE%
        exit /b 1
    )
    if not exist "%SCRIPT%" (
        echo [ERROR] Script not found:
        echo         %SCRIPT%
        exit /b 1
    )

    cd /d "%SERVICE_DIR%"
    "%PYTHON_EXE%" "%SCRIPT%"
    set "EXIT_CODE=!ERRORLEVEL!"

    echo.
    echo -----------------------------------------------
    if !EXIT_CODE! equ 0 (
        echo [%date% %time%] %SERVICE_NAME% exited cleanly.
    ) else (
        echo [%date% %time%] %SERVICE_NAME% exited with code !EXIT_CODE!.
    )
    exit /b !EXIT_CODE!
