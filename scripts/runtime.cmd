@echo off
rem Finds the program that runs this kit and puts it in E. Used by the .cmd files in the folder above.
rem   runtime.cmd app    needs Electron
rem   runtime.cmd tool   Node 22.13 or newer on this PC is enough
set "E=%~dp0..\runtime\electron.exe"
if exist "%E%" exit /b 0
set "E=%~dp0..\node_modules\electron\dist\electron.exe"
if exist "%E%" exit /b 0
set "E="
if not "%~1"=="tool" goto none
for %%N in (node.exe) do set "E=%%~$PATH:N"
if "%E%"=="" goto none
"%E%" -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)" >nul 2>nul
if not errorlevel 1 exit /b 0
set "E="
:none
chcp 65001 >nul
type "%~dp0..\docs\RUNTIME.txt"
if "%CEMONG_NO_PAUSE%"=="" pause
exit /b 3
