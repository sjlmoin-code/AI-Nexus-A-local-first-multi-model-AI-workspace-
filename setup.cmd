@echo off
call "%~dp0tools\entry.cmd" setup "%~1"
exit /b %errorlevel%
