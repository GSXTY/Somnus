@echo off
cd /d "%~dp0"
powershell -NoProfile -File "%~dp0.source-build-cache\startup-diagnostics\collect-events.ps1"
pause
