@echo off
rem Somnus 体验版（可和开发版同时运行）：独立数据目录 + 独立后端端口。
rem 数据目录：%LOCALAPPDATA%\VVFLY\SomnusDemo   后端端口：8766
rem 本文件位于仓库根目录，程序在 app\ 下。
setlocal
cd /d "%~dp0"

if exist "%~dp0app\Somnus.exe" (
  start "" "%~dp0app\Somnus.exe" --user-data-dir="%LOCALAPPDATA%\VVFLY\SomnusDemo" --somnus-backend-port=8766
) else (
  echo [错误] 找不到 app\Somnus.exe
  pause
)
endlocal
