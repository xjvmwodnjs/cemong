@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "E=%~dp0runtime\electron.exe"
if not exist "%E%" set "E=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%E%" set "E=node"
set ELECTRON_RUN_AS_NODE=1
"%E%" server/index.js %*
set "RC=%ERRORLEVEL%"
if "%~1%CEMONG_NO_PAUSE%"=="" pause
exit /b %RC%
