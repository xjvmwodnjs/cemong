@echo off
cd /d "%~dp0"
set "E=%~dp0runtime\electron.exe"
if not exist "%E%" set "E=%~dp0node_modules\electron\dist\electron.exe"
start "" "%E%" scripts\input-check.js
