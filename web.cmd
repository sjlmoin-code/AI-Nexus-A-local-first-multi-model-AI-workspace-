@echo off
call "%~dp0tools\entry.cmd" web "%~1"
exit /b %errorlevel%
