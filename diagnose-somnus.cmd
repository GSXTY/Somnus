@echo off
setlocal
cd /d "%~dp0"
if not exist ".source-build-cache\startup-diagnostics" mkdir ".source-build-cache\startup-diagnostics"
set "ELECTRON_RUN_AS_NODE="
set "ELECTRON_ENABLE_LOGGING=1"
set "ELECTRON_LOG_FILE=%~dp0.source-build-cache\startup-diagnostics\electron.log"
echo Starting Somnus. Please keep this window open.
"%~dp0app\Somnus.exe" --enable-logging --log-file="%ELECTRON_LOG_FILE%" 1>"%~dp0.source-build-cache\startup-diagnostics\stdout.log" 2>"%~dp0.source-build-cache\startup-diagnostics\stderr.log"
set "SOMNUS_EXIT_CODE=%ERRORLEVEL%"
echo Exit code: %SOMNUS_EXIT_CODE%
>"%~dp0.source-build-cache\startup-diagnostics\exit-code.txt" echo %SOMNUS_EXIT_CODE%
type "%~dp0.source-build-cache\startup-diagnostics\stderr.log"
echo Logs: %~dp0.source-build-cache\startup-diagnostics
pause
endlocal
