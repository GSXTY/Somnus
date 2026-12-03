@echo off
rem Launch Somnus. Repair the saved window geometry first: when it points off-screen
rem (for example -25600), the window opens invisibly and looks like a failed start.
setlocal
cd /d "%~dp0"

if exist "%~dp0app\Somnus.exe" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\fix-window-state.ps1"
)

start "" "%~dp0app\Somnus.exe"
endlocal
