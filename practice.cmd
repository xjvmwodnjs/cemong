@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
call scripts\runtime.cmd tool || exit /b 3
set ELECTRON_RUN_AS_NODE=1
"%E%" scripts/practice.js %*
set "RC=%ERRORLEVEL%"
if "%~1%CEMONG_NO_PAUSE%"=="" pause
exit /b %RC%
