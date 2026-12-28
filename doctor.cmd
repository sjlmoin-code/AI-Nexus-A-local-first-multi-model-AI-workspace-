@echo off
call "%~dp0tools\entry.cmd" doctor "%~1"
exit /b %errorlevel%
