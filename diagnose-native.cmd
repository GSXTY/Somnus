@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "SOMNUS_DIAG_PYTHON=%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if not exist "%SOMNUS_DIAG_PYTHON%" set "SOMNUS_DIAG_PYTHON=python"
echo Collecting a startup crash report. This can take up to 30 seconds.
echo Only a temporary test instance will be started and closed.
"%SOMNUS_DIAG_PYTHON%" "%~dp0.source-build-cache\delivery\20261121-local-update\debug-native-user.py" "%~dp0app\Somnus.exe" > "%~dp0.source-build-cache\startup-diagnostics\user-native-console.log" 2>&1
set "SOMNUS_DIAG_EXIT=%ERRORLEVEL%"
echo Diagnostic script exit: %SOMNUS_DIAG_EXIT%
echo Report saved. Return to the chat and say: done.
if not "%SOMNUS_DIAG_EXIT%"=="0" type "%~dp0.source-build-cache\startup-diagnostics\user-native-console.log"
pause
endlocal
