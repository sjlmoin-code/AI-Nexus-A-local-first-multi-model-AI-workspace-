@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.." || exit /b 1
set "PYTHONUTF8=1"
set "NEXUS_CMD=%~1"
if "%NEXUS_CMD%"=="setup" goto setup
if not exist ".venv\Scripts\python.exe" goto setup
goto launch

:setup
python.exe -I -c "import sys;sys.exit(sys.version_info[:2]!=(3,14))" >nul 2>nul
if errorlevel 1 (
    py.exe -3.14 -I -X utf8 "tools\launch.py" setup
) else (
    python.exe -I -X utf8 "tools\launch.py" setup
)
if errorlevel 1 goto failure
if "%NEXUS_CMD%"=="setup" goto finish

:launch
if "%NEXUS_CMD%"=="start" goto gui
if "%NEXUS_CMD%"=="web" goto gui
".venv\Scripts\python.exe" -I -X utf8 "tools\launch.py" %NEXUS_CMD%
if errorlevel 1 goto failure
goto finish

:gui
start "" "%CD%\.venv\Scripts\pythonw.exe" -I -X utf8 "%CD%\tools\launch.py" %NEXUS_CMD%
if errorlevel 1 goto failure
exit /b 0

:finish
if /i not "%~2"=="--no-pause" pause
exit /b 0

:failure
echo AI Nexus encountered an error. Run doctor.cmd for details.
if /i not "%~2"=="--no-pause" pause
exit /b 1
