@echo off
cd /d "%~dp0"
call scripts\runtime.cmd app || exit /b 3
start "" "%E%" . --demo %*
