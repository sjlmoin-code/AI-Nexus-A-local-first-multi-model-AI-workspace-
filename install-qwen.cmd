@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
echo Optional Qwen3 CPU model. Up to 667.2 MB from official sources.
echo Includes Qwen3 ^(Apache-2.0^), llama.cpp ^(MIT^) and LLVM OpenMP notices.
if not exist ".venv\Scripts\python.exe" call "setup.cmd" --no-pause
if not exist ".venv\Scripts\python.exe" exit /b 1
".venv\Scripts\python.exe" -I -X utf8 "nexus\localqwen.py" install
set "result=%errorlevel%"
if /i not "%~1"=="--no-pause" pause
exit /b %result%
