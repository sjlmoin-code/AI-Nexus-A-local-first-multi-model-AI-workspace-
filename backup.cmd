@echo off
call "%~dp0tools\entry.cmd" backup "%~1"
exit /b %errorlevel%
