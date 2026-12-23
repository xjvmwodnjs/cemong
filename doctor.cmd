@echo off
chcp 65001 >nul
setlocal
set "CEMONG_DOCTOR_DIR=%~dp0"
set "ELECTRON_RUN_AS_NODE="
if exist "%~dp0CEmong.exe" goto packaged
cd /d "%~dp0"
set "E=%~dp0runtime\electron.exe"
if not exist "%E%" set "E=%~dp0node_modules\electron\dist\electron.exe"
"%E%" . --doctor %*
set "RC=%ERRORLEVEL%"
goto done
:packaged
"%~dp0CEmong.exe" --doctor %*
set "RC=%ERRORLEVEL%"
:done
if "%CEMONG_NO_PAUSE%"=="" pause
exit /b %RC%
