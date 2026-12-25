@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
if exist "%~dp0CEmong.exe" goto packaged
cd /d "%~dp0"
call scripts\runtime.cmd app || exit /b 3
start "" "%E%" . --rollback %*
exit /b 0
:packaged
start "" "%~dp0CEmong.exe" --rollback %*
exit /b 0
