@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "E=%~dp0runtime\electron.exe"
if not exist "%E%" set "E=%~dp0node_modules\electron\dist\electron.exe"
set "ELECTRON_RUN_AS_NODE="
echo Do not touch the mouse or keyboard until this finishes.
"%E%" scripts\input-check.js
set "RC=%ERRORLEVEL%"
if "%CEMONG_NO_PAUSE%"=="" pause
exit /b %RC%
