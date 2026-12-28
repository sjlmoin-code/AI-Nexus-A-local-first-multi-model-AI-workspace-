@echo off
call "%~dp0tools\entry.cmd" status "%~1"
exit /b %errorlevel%
