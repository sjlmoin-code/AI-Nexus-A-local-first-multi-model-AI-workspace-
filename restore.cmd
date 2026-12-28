@echo off
call "%~dp0tools\entry.cmd" restore "%~1"
exit /b %errorlevel%
