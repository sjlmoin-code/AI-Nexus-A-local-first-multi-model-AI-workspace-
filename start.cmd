@echo off
call "%~dp0tools\entry.cmd" start "%~1"
exit /b %errorlevel%
