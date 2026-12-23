@echo off
cd /d "%~dp0"
set "E=%~dp0runtime\electron.exe"
if not exist "%E%" set "E=%~dp0node_modules\electron\dist\electron.exe"
echo Do not touch the mouse or keyboard until this finishes.
"%E%" scripts\input-check.js
pause
