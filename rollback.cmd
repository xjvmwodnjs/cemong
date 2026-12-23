@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
if exist "%~dp0CEmong.exe" goto packaged
cd /d "%~dp0"
set "E=%~dp0runtime\electron.exe"
if not exist "%E%" set "E=%~dp0node_modules\electron\dist\electron.exe"
start "" "%E%" . --rollback %*
exit /b 0
:packaged
start "" "%~dp0CEmong.exe" --rollback %*
exit /b 0
