@echo off
call "%~dp0tools\entry.cmd" logs "%~1"
exit /b %errorlevel%
