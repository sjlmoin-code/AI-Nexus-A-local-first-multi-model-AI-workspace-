@echo off
call "%~dp0tools\entry.cmd" stop "%~1"
exit /b %errorlevel%
