@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
call scripts\runtime.cmd app || exit /b 3
set "RC=0"
set ELECTRON_RUN_AS_NODE=1
"%E%" --test --test-timeout=120000 "tests/*.test.js"
if errorlevel 1 set "RC=1"
if exist "site\tests\*.test.js" "%E%" --test --test-timeout=120000 "site/tests/*.test.js" || set "RC=1"
set ELECTRON_RUN_AS_NODE=
"%E%" . --demo --smoke %*
if errorlevel 1 set "RC=1"
if "%RC%"=="0" (echo ALL OK) else (echo SOMETHING FAILED)
if "%CEMONG_NO_PAUSE%"=="" pause
exit /b %RC%
