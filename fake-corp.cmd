@echo off
chcp 65001 >nul
cd /d "%~dp0"
call scripts\runtime.cmd tool || exit /b 3
set ELECTRON_RUN_AS_NODE=1
"%E%" scripts\fake-corp.js %*
if "%CEMONG_NO_PAUSE%"=="" pause
