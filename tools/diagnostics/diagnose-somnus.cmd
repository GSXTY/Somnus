@echo off
setlocal
cd /d "%~dp0..\.."
set "SOMNUS_REPO_ROOT=%CD%"
if not exist ".source-build-cache\startup-diagnostics" mkdir ".source-build-cache\startup-diagnostics"
set "ELECTRON_RUN_AS_NODE="
set "ELECTRON_ENABLE_LOGGING=1"
set "ELECTRON_LOG_FILE=%SOMNUS_REPO_ROOT%\.source-build-cache\startup-diagnostics\electron.log"
echo Starting Somnus. Please keep this window open.
"%SOMNUS_REPO_ROOT%\app\Somnus.exe" --enable-logging --log-file="%ELECTRON_LOG_FILE%" 1>"%SOMNUS_REPO_ROOT%\.source-build-cache\startup-diagnostics\stdout.log" 2>"%SOMNUS_REPO_ROOT%\.source-build-cache\startup-diagnostics\stderr.log"
set "SOMNUS_EXIT_CODE=%ERRORLEVEL%"
echo Exit code: %SOMNUS_EXIT_CODE%
>"%SOMNUS_REPO_ROOT%\.source-build-cache\startup-diagnostics\exit-code.txt" echo %SOMNUS_EXIT_CODE%
type "%SOMNUS_REPO_ROOT%\.source-build-cache\startup-diagnostics\stderr.log"
echo Logs: %SOMNUS_REPO_ROOT%\.source-build-cache\startup-diagnostics
pause
endlocal
