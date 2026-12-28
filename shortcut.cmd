@echo off
call "%~dp0tools\entry.cmd" shortcut "%~1"
exit /b %errorlevel%
