@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
call scripts\runtime.cmd app || exit /b 3
set "ELECTRON_RUN_AS_NODE=1"
"%E%" scripts\package.js %*
set "RC=%ERRORLEVEL%"
if "%CEMONG_NO_PAUSE%"=="" pause
exit /b %RC%
